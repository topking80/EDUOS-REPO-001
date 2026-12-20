import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import pg from "pg";
import {
  PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login
} from "./harness.js";

const CUSTOM = {
  c1: ["a0000000-0000-4000-8000-000000000031", "counselor-s1", "counselor", ID.d1, ID.s1],
  c2: ["a0000000-0000-4000-8000-000000000032", "counselor-s1-second", "counselor", ID.d1, ID.s1],
  cOther: ["a0000000-0000-4000-8000-000000000033", "counselor-s2", "counselor", ID.d1, ID.s2],
  cDistrict: ["a0000000-0000-4000-8000-000000000034", "counselor-d2", "counselor", ID.d2, ID.sd2],
  nurse: ["a0000000-0000-4000-8000-000000000035", "nurse-s1", "nurse", ID.d1, ID.s1],
  chief: ["a0000000-0000-4000-8000-000000000036", "chief-s1", "chief_of_staff", ID.d1, null],
  t2: ["a0000000-0000-4000-8000-000000000037", "teacher-s1-second", "teacher", ID.d1, ID.s1],
  pDistrict: ["a0000000-0000-4000-8000-000000000038", "principal-d2", "principal", ID.d2, ID.sd2],
  inactive: ["a0000000-0000-4000-8000-000000000039", "inactive-staff", "teacher", ID.d1, ID.s1],
  disabledCounselor: ["a0000000-0000-4000-8000-00000000003a", "disabled-counselor", "counselor", ID.d1, ID.s1],
  limiter: ["a0000000-0000-4000-8000-00000000003b", "intervention-limiter", "teacher", ID.d1, ID.s1],
  itAdmin: ["a0000000-0000-4000-8000-00000000003c", "intervention-it-admin", "it_admin", ID.d1, ID.s1]
};

describe("APP-08 / OPS-14 counselor interventions", {
  skip: !PG_URL && "EDUOS_TEST_PG_URL not set",
  concurrency: false
}, () => {
  let db;
  let idp;
  let server;
  let admin;
  let owner;
  let runtime;
  const sessions = {};
  const objects = {};
  const api = name => async (method, path, body, csrf = true) => {
    const response = await fetch(`${server.base}${path}`, {
      method,
      headers: {
        cookie: sessions[name].cookie,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(csrf ? { "x-csrf-token": sessions[name].csrf } : {})
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await response.text();
    let parsed;
    try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
    return { status: response.status, body: parsed };
  };
  const actor = name => {
    if (CUSTOM[name]) {
      const [userId, , role, districtId, schoolId] = CUSTOM[name];
      return { userId, role, districtId, schoolId, membershipRole: role };
    }
    const [userId, , , memberships] = USERS[name];
    const [districtKey, schoolKey, role] = memberships[0];
    return {
      userId,
      role: role === "vice_principal" ? "principal" : role,
      districtId: ID[districtKey],
      schoolId: schoolKey ? ID[schoolKey] : null,
      membershipRole: role
    };
  };
  const useRuntime = async (name, fn) => {
    const a = actor(name);
    await runtime.query("BEGIN");
    try {
      await runtime.query(`
        SELECT set_config('app.district_id', $1, true),
          set_config('app.user_id', $2, true),
          set_config('app.role', $3, true),
          set_config('app.membership_role', $4, true),
          set_config('app.school_id', $5, true)
      `, [a.districtId, a.userId, a.role, a.membershipRole, a.schoolId ?? ""]);
      const result = await fn();
      await runtime.query("COMMIT");
      return result;
    } catch (error) {
      await runtime.query("ROLLBACK");
      throw error;
    }
  };
  const expectSqlReject = async (name, sql, params = [], code = "42501") => useRuntime(name, async () => {
    await runtime.query("SAVEPOINT rejected_write");
    await assert.rejects(runtime.query(sql, params), error => error.code === code);
    await runtime.query("ROLLBACK TO SAVEPOINT rejected_write");
  });
  const assertApiError = async (result, status, error) => {
    assert.equal(result.status, status, JSON.stringify(result.body));
    assert.deepEqual(result.body, { error });
  };
  const referralBody = (studentId = ID.alice, extra = {}) => ({
    studentId,
    category: "academic",
    urgency: "routine",
    description: "Support requested for a course assignment.",
    ...extra
  });
  const planBody = (extra = {}) => ({
    studentId: ID.alice,
    referralId: objects.referralId,
    teamId: objects.teamId,
    leadUserId: CUSTOM.t2[0],
    tier: 2,
    focusArea: "academic",
    goals: "Build a weekly assignment routine.",
    startDate: objects.today,
    reviewDate: objects.future,
    ...extra
  });

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migration = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migration.code, 0, migration.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl);
    await admin.connect();
    // eduos_school_today() reads the school's timezone only under a district context; without one these
    // dates were UTC and disagreed with the API's school dates from UTC midnight to local midnight.
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    owner = new pg.Client(db.ownerUrl);
    await owner.connect();
    for (const [name, [userId, subject, role, districtId, schoolId]] of Object.entries(CUSTOM)) {
      await admin.query(
        "INSERT INTO users(id, oidc_issuer, oidc_subject, display_name, email) VALUES($1, $2, $3, $3, $4)",
        [userId, idp.issuer, subject, `${subject}@test.invalid`]
      );
      await admin.query(
        "INSERT INTO memberships(user_id, district_id, school_id, role, is_default) VALUES($1, $2, $3, $4, true)",
        [userId, districtId, schoolId, role]
      );
      if (name === "inactive") {
        await admin.query("UPDATE users SET status = 'disabled' WHERE id = $1", [userId]);
      }
    }
    runtime = new pg.Client(db.appUrl);
    await runtime.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of [
      "p1", "p2", "vp1", "t1", "pa", "pu", "supt1", "supt2", "c1", "c2",
      "cOther", "cDistrict", "nurse", "chief", "t2", "pDistrict",
      "disabledCounselor", "limiter", "itAdmin"
    ]) {
      const subject = CUSTOM[name]?.[1] ?? name;
      sessions[name] = await login(server.base, idp, subject, {
        email: `${subject}@test.invalid`, email_verified: true
      });
      assert.ok(sessions[name].cookie, `session for ${name}`);
    }
    await admin.query("UPDATE memberships SET status = 'disabled' WHERE user_id = $1", [CUSTOM.disabledCounselor[0]]);
    const dates = await admin.query(`
      SELECT eduos_school_today($1)::text AS today,
        (eduos_school_today($1) + 30)::text AS future,
        (eduos_school_today($1) - 1)::text AS past
    `, [ID.s1]);
    Object.assign(objects, dates.rows[0]);
  });

  after(async () => {
    await server?.stop();
    await runtime?.end();
    await owner?.end();
    await admin?.end();
    await idp?.close();
    await db?.drop?.();
  });

  it("returns only in-scope students and active staff from the people picker", async () => {
    const result = await api("c1")("GET", "/api/interventions/people", undefined, false);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.deepEqual(Object.keys(result.body.data).sort(), ["staff", "students"]);
    for (const row of result.body.data.students) {
      assert.deepEqual(Object.keys(row).sort(), row.grade == null
        ? ["displayName", "id", "schoolId"] : ["displayName", "grade", "id", "schoolId"]);
    }
    for (const row of result.body.data.staff) {
      assert.deepEqual(Object.keys(row).sort(), ["displayName", "id", "role", "schoolId"]);
    }
    assert.ok(result.body.data.students.some(row => row.id === ID.alice));
    assert.ok(!result.body.data.students.some(row => row.id === ID.carol));
    assert.ok(!result.body.data.students.some(row => row.id === ID.xavier));
    assert.ok(result.body.data.staff.some(row => row.id === CUSTOM.t2[0]));
    assert.ok(!result.body.data.staff.some(row => [CUSTOM.inactive[0], CUSTOM.chief[0]].includes(row.id)));
    for (const name of ["pa", "pu", "chief", "itAdmin"]) {
      await assertApiError(await api(name)("GET", "/api/interventions/people", undefined, false), 403, "forbidden");
    }
    const district = await api("supt1")("GET", `/api/interventions/people?schoolId=${ID.s2}`, undefined, false);
    assert.equal(district.status, 200, JSON.stringify(district.body));
    assert.ok(district.body.data.students.some(row => row.id === ID.carol));
    assert.ok(!district.body.data.students.some(row => row.id === ID.alice));
    assert.ok(!district.body.data.staff.some(row => row.schoolId === ID.sd2));
  });

  it("creates teams, returns members in camelCase, and rejects invalid members", async t => {
    let result = await api("p1")("POST", "/api/interventions/teams", {
      name: "  S1 MTSS  ", teamType: "mtss"
    });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    assert.equal(result.body.data.name, "S1 MTSS");
    assert.equal(Object.hasOwn(result.body.data, "school_id"), false);
    objects.teamId = result.body.data.id;

    const counselorTeam = await api("c1")("POST", "/api/interventions/teams", {
      name: "Counselor Support", teamType: "student_support"
    });
    assert.equal(counselorTeam.status, 201, JSON.stringify(counselorTeam.body));
    const counselorMember = await api("c1")("POST",
      `/api/interventions/teams/${counselorTeam.body.data.id}/members`, {
        userId: CUSTOM.c2[0], teamRole: "member"
      });
    assert.equal(counselorMember.status, 201, JSON.stringify(counselorMember.body));
    for (const name of ["t1", "pa", "pu"]) {
      await assertApiError(await api(name)("POST", "/api/interventions/teams", {
        name: `Denied ${name}`, teamType: "mtss"
      }), 403, "forbidden");
    }
    await assertApiError(await api("p1")("POST", "/api/interventions/teams", {
      name: "Missing CSRF", teamType: "mtss"
    }, false), 403, "csrf_validation_failed");

    const added = await api("p1")("POST", `/api/interventions/teams/${objects.teamId}/members`, {
      userId: CUSTOM.t2[0], teamRole: "lead"
    });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    assert.deepEqual(added.body.data, {
      teamId: objects.teamId, userId: CUSTOM.t2[0], teamRole: "lead", status: "active"
    });
    objects.memberId = CUSTOM.t2[0];

    for (const [label, userId] of [
      ["parent", USERS.pa[0]], ["pupil", USERS.pu[0]], ["chief of staff", CUSTOM.chief[0]],
      ["disabled user", CUSTOM.inactive[0]], ["other-school staff", CUSTOM.cOther[0]]
    ]) {
      await t.test(`rejects ${label} as a team member`, async () => {
        const invalid = await api("p1")("POST", `/api/interventions/teams/${objects.teamId}/members`, {
          userId, teamRole: "member"
        });
        await assertApiError(invalid, 400, "active_staff_required");
        await expectSqlReject("p1", `
          INSERT INTO support_team_members(team_id, district_id, school_id, user_id, team_role, added_by)
          VALUES ($1, $2, $3, $4, 'member', $5)
        `, [objects.teamId, ID.d1, ID.s1, userId, USERS.p1[0]], "42501");
      });
    }
    await admin.query(`
      INSERT INTO support_team_members(team_id, district_id, school_id, user_id, team_role, status, added_by)
      VALUES ($1, $2, $3, $4, 'member', 'inactive', $5)
    `, [objects.teamId, ID.d1, ID.s1, CUSTOM.inactive[0], USERS.p1[0]]);
    await assertApiError(await api("p1")("PATCH",
      `/api/interventions/teams/${objects.teamId}/members/${CUSTOM.inactive[0]}`, { status: "active" }),
    403, "forbidden");
    await expectSqlReject("p1", `
      UPDATE support_team_members SET status = 'active' WHERE team_id = $1 AND user_id = $2
    `, [objects.teamId, CUSTOM.inactive[0]], "42501");
    const list = await api("t2")("GET", "/api/interventions/teams");
    assert.equal(list.status, 200, JSON.stringify(list.body));
    const visible = list.body.data.find(team => team.id === objects.teamId);
    assert.deepEqual(visible.members, [
      { userId: CUSTOM.t2[0], teamRole: "lead", status: "active" },
      { userId: CUSTOM.inactive[0], teamRole: "member", status: "inactive" }
    ]);
  });

  it("enforces referral authorship, school scope, lifecycle, and assignee limits", async () => {
    let result = await api("t1")("POST", "/api/interventions/referrals", referralBody());
    assert.equal(result.status, 201, JSON.stringify(result.body));
    assert.equal(result.body.data.status, "open");
    assert.equal(result.body.data.referredBy, USERS.t1[0]);
    assert.equal(Object.hasOwn(result.body.data, "student_id"), false);
    objects.referralId = result.body.data.id;

    await assertApiError(await api("t1")("POST", "/api/interventions/referrals",
      referralBody(ID.carol)), 404, "student_not_found");
    for (const name of ["pa", "pu", "supt1"]) {
      await assertApiError(await api(name)("POST", "/api/interventions/referrals", referralBody()),
        403, "forbidden");
    }
    const visibleToAuthor = await api("t1")("GET", "/api/interventions/referrals");
    assert.ok(visibleToAuthor.body.data.some(row => row.id === objects.referralId));
    const aliceName = (await admin.query("SELECT display_name FROM students WHERE id=$1", [ID.alice])).rows[0].display_name;
    assert.equal(visibleToAuthor.body.data.find(row => row.id === objects.referralId).studentName, aliceName);
    const hiddenFromTeacher = await api("t2")("GET", "/api/interventions/referrals");
    assert.equal(hiddenFromTeacher.status, 200);
    assert.equal(hiddenFromTeacher.body.data.some(row => row.id === objects.referralId), false);

    await assertApiError(await api("p1")("PATCH", `/api/interventions/referrals/${objects.referralId}`, {
      status: "resolved", outcomeNote: "Too early"
    }), 409, "invalid_transition");
    await expectSqlReject("p1", `
      UPDATE student_referrals SET status = 'resolved', outcome_note = 'Too early'
      WHERE id = $1
    `, [objects.referralId], "23514");

    let updated = await api("c1")("PATCH", `/api/interventions/referrals/${objects.referralId}`, {
      status: "triaged"
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    updated = await api("c1")("PATCH", `/api/interventions/referrals/${objects.referralId}`, {
      status: "assigned", assignedTo: CUSTOM.t2[0], teamId: objects.teamId
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    assert.equal(updated.body.data.assignedTo, CUSTOM.t2[0]);
    const assignedNotice = await api("t2")("GET", "/api/notifications");
    assert.equal(assignedNotice.status, 200, JSON.stringify(assignedNotice.body));
    const notice = assignedNotice.body.data.items.find(item => item.ref_id === objects.referralId);
    assert.deepEqual([notice.kind, notice.title, notice.body], [
      "student_support", "A student support referral was assigned",
      "A student support referral has been assigned to you."
    ]);
    assert.equal(JSON.stringify(notice).includes("Support requested for a course assignment."), false);
    const persistedNotice = await admin.query("SELECT district_id, school_id, recipient_user_id, channel FROM notification_outbox WHERE ref_id=$1", [objects.referralId]);
    assert.deepEqual(persistedNotice.rows.map(row => [row.district_id, row.school_id, row.recipient_user_id, row.channel]), [[ID.d1, ID.s1, CUSTOM.t2[0], "in_app"]]);
    const otherNotice = await api("t1")("GET", "/api/notifications");
    assert.equal(otherNotice.body.data.items.some(item => item.ref_id === objects.referralId), false);
    updated = await api("t2")("PATCH", `/api/interventions/referrals/${objects.referralId}`, {
      status: "in_progress"
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    updated = await api("t2")("PATCH", `/api/interventions/referrals/${objects.referralId}`, {
      status: "resolved", outcomeNote: "Routine support completed."
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));

    const terminal = await api("p1")("PATCH", `/api/interventions/referrals/${objects.referralId}`, {
      status: "closed", outcomeNote: "Case closed."
    });
    assert.equal(terminal.status, 200, JSON.stringify(terminal.body));
    await assertApiError(await api("p1")("PATCH", `/api/interventions/referrals/${objects.referralId}`, {
      status: "closed", outcomeNote: "Update after close."
    }), 409, "invalid_transition");
    await expectSqlReject("p1", `
      UPDATE student_referrals SET status = 'open' WHERE id = $1
    `, [objects.referralId], "23514");
    await assertApiError(await api("p1")("PATCH", `/api/interventions/referrals/${objects.referralId}`, {
      status: "open"
    }), 409, "invalid_transition");
    await expectSqlReject("p1", `
      UPDATE student_referrals SET status = 'open' WHERE id = $1
    `, [objects.referralId], "23514");

    const declined = await api("t1")("POST", "/api/interventions/referrals", referralBody(ID.alice, {
      category: "attendance"
    }));
    assert.equal(declined.status, 201, JSON.stringify(declined.body));
    const declineResult = await api("p1")("PATCH", `/api/interventions/referrals/${declined.body.data.id}`, {
      status: "declined", outcomeNote: "Family declined the referral."
    });
    assert.equal(declineResult.status, 200, JSON.stringify(declineResult.body));
    await assertApiError(await api("p1")("PATCH", `/api/interventions/referrals/${declined.body.data.id}`, {
      status: "assigned", assignedTo: CUSTOM.t2[0]
    }), 409, "invalid_transition");
    await expectSqlReject("p1", `
      UPDATE student_referrals SET status = 'assigned', assigned_to = $2 WHERE id = $1
    `, [declined.body.data.id, CUSTOM.t2[0]], "23514");

    const noOutcome = await api("t1")("POST", "/api/interventions/referrals", referralBody(ID.alice, {
      category: "social_emotional"
    }));
    assert.equal(noOutcome.status, 201, JSON.stringify(noOutcome.body));
    for (const [status, fields] of [["triaged", {}], ["assigned", { assignedTo: CUSTOM.t2[0] }],
      ["in_progress", {}]]) {
      const step = await api("p1")("PATCH", `/api/interventions/referrals/${noOutcome.body.data.id}`, {
        status, ...fields
      });
      assert.equal(step.status, 200, JSON.stringify(step.body));
    }
    await assertApiError(await api("p1")("PATCH", `/api/interventions/referrals/${noOutcome.body.data.id}`, {
      status: "resolved"
    }), 409, "outcome_required");
    await expectSqlReject("p1", `
      UPDATE student_referrals SET status = 'resolved' WHERE id = $1
    `, [noOutcome.body.data.id], "23514");

    await expectSqlReject("p1", `
      UPDATE student_referrals SET referred_by = $2 WHERE id = $1
    `, [objects.referralId, CUSTOM.t2[0]], "42501");
    await expectSqlReject("p1", `
      UPDATE student_referrals SET student_id = $2 WHERE id = $1
    `, [objects.referralId, ID.bob], "42501");
    const assignmentCheck = await api("t1")("POST", "/api/interventions/referrals", referralBody());
    assert.equal(assignmentCheck.status, 201, JSON.stringify(assignmentCheck.body));
    for (const userId of [USERS.pa[0], USERS.pu[0], CUSTOM.cOther[0], CUSTOM.inactive[0]]) {
      await expectSqlReject("p1", `
        UPDATE student_referrals SET status = 'assigned', assigned_to = $2
        WHERE id = $1
      `, [assignmentCheck.body.data.id, userId], "42501");
    }
    await expectSqlReject("t1", `
      INSERT INTO student_referrals(
        district_id, school_id, student_id, referred_by, category, urgency, description, status
      ) VALUES ($1, $2, $3, $4, 'academic', 'routine', 'forged status', 'assigned')
    `, [ID.d1, ID.s1, ID.alice, USERS.t1[0]], "23514");
  });

  it("notifies only a newly assigned recipient, and skips self and unchanged assignees", async () => {
    const created = await api("t1")("POST", "/api/interventions/referrals", referralBody());
    const referralId = created.body.data.id;
    await api("c1")("PATCH", `/api/interventions/referrals/${referralId}`, { status: "triaged" });
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM notification_outbox WHERE ref_id=$1", [referralId])).rows[0].n, 0);
    await api("c1")("PATCH", `/api/interventions/referrals/${referralId}`, {
      status: "assigned", assignedTo: CUSTOM.t2[0]
    });
    await api("c1")("PATCH", `/api/interventions/referrals/${referralId}`, {
      status: "in_progress", assignedTo: CUSTOM.t2[0]
    });
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM notification_outbox WHERE ref_id=$1", [referralId])).rows[0].n, 1);

    const reassigned = await api("t1")("POST", "/api/interventions/referrals", referralBody());
    const reassignedId = reassigned.body.data.id;
    await api("c1")("PATCH", `/api/interventions/referrals/${reassignedId}`, { status: "triaged" });
    await api("c1")("PATCH", `/api/interventions/referrals/${reassignedId}`, {
      status: "assigned", assignedTo: CUSTOM.t2[0]
    });
    await api("c1")("PATCH", `/api/interventions/referrals/${reassignedId}`, {
      status: "in_progress", assignedTo: CUSTOM.c2[0]
    });
    const reassignmentRecipients = await admin.query(
      "SELECT recipient_user_id FROM notification_outbox WHERE ref_id=$1",
      [reassignedId]
    );
    assert.deepEqual(reassignmentRecipients.rows.map(row => row.recipient_user_id).sort(),
      [CUSTOM.c2[0], CUSTOM.t2[0]].sort());
    assert.equal((await api("t2")("GET", "/api/notifications")).body.data.items.filter(item => item.ref_id === reassignedId).length, 1,
      "the old recipient keeps the original assignment notice only");
    assert.equal((await api("c2")("GET", "/api/notifications")).body.data.items.filter(item => item.ref_id === reassignedId).length, 1,
      "the new recipient sees the reassignment notice");
    assert.equal((await api("t1")("GET", "/api/notifications")).body.data.items.some(item => item.ref_id === reassignedId), false,
      "the referrer does not receive an assignment notice");

    const self = await api("t1")("POST", "/api/interventions/referrals", referralBody());
    await api("c1")("PATCH", `/api/interventions/referrals/${self.body.data.id}`, { status: "triaged" });
    await api("c1")("PATCH", `/api/interventions/referrals/${self.body.data.id}`, {
      status: "assigned", assignedTo: CUSTOM.c1[0]
    });
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM notification_outbox WHERE ref_id=$1", [self.body.data.id])).rows[0].n, 0);
  });

  it("creates generic assignment notices for each RLS-authorized assigning role", async () => {
    for (const [assigner, recipient] of [["c1", CUSTOM.t2[0]], ["p1", CUSTOM.c2[0]], ["supt1", CUSTOM.t2[0]]]) {
      const created = await api("t1")("POST", "/api/interventions/referrals", referralBody());
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const referralId = created.body.data.id;
      const triaged = await api(assigner)("PATCH", `/api/interventions/referrals/${referralId}`, {
        status: "triaged"
      });
      assert.equal(triaged.status, 200, `${assigner}: ${JSON.stringify(triaged.body)}`);
      const assigned = await api(assigner)("PATCH", `/api/interventions/referrals/${referralId}`, {
        status: "assigned", assignedTo: recipient
      });
      assert.equal(assigned.status, 200, `${assigner}: ${JSON.stringify(assigned.body)}`);
      const notices = await admin.query(`
        SELECT recipient_user_id, title, body FROM notification_outbox WHERE ref_id=$1
      `, [referralId]);
      assert.deepEqual(notices.rows, [{
        recipient_user_id: recipient,
        title: "A student support referral was assigned",
        body: "A student support referral has been assigned to you."
      }]);
      assert.equal(JSON.stringify(notices.rows).includes("Support requested for a course assignment."), false);
    }
  });

  it("rejects assignment to staff at another school without creating a notice", async () => {
    const created = await api("t1")("POST", "/api/interventions/referrals", referralBody());
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const referralId = created.body.data.id;
    await api("c1")("PATCH", `/api/interventions/referrals/${referralId}`, { status: "triaged" });
    await assertApiError(await api("c1")("PATCH", `/api/interventions/referrals/${referralId}`, {
      status: "assigned", assignedTo: CUSTOM.cOther[0]
    }), 403, "forbidden");
    assert.equal((await admin.query(
      "SELECT count(*)::int AS n FROM notification_outbox WHERE ref_id=$1 AND recipient_user_id=$2",
      [referralId, CUSTOM.cOther[0]]
    )).rows[0].n, 0);
  });

  it("validates plan references and permits only valid plan lifecycle edits", async () => {
    let result = await api("c1")("POST", "/api/interventions/plans", planBody());
    assert.equal(result.status, 201, JSON.stringify(result.body));
    objects.planId = result.body.data.id;
    assert.equal(result.body.data.reviewDate, objects.future);

    await assertApiError(await api("c1")("POST", "/api/interventions/plans", planBody({
      startDate: objects.future, reviewDate: objects.today
    })), 400, "invalid_plan");
    await expectSqlReject("p1", `
      INSERT INTO student_support_plans(
        district_id, school_id, student_id, lead_user_id, tier, focus_area, goals,
        start_date, review_date, created_by
      ) VALUES ($1, $2, $3, $4, 1, 'academic', 'date check', $5, $6, $7)
    `, [ID.d1, ID.s1, ID.alice, CUSTOM.t2[0], objects.future, objects.today, USERS.p1[0]], "23514");

    let patched = await api("c1")("PATCH", `/api/interventions/plans/${objects.planId}`, {
      status: "active"
    });
    assert.equal(patched.status, 200, JSON.stringify(patched.body) + server.log());
    patched = await api("c1")("PATCH", `/api/interventions/plans/${objects.planId}`, {
      goals: "Updated weekly routine.", reviewDate: objects.future
    });
    assert.equal(patched.status, 200, JSON.stringify(patched.body));
    assert.equal(patched.body.data.goals, "Updated weekly routine.");
    const leadPatch = await api("t2")("PATCH", `/api/interventions/plans/${objects.planId}`, {
      goals: "Team lead update through the API."
    });
    assert.equal(leadPatch.status, 200, JSON.stringify(leadPatch.body));
    assert.equal(leadPatch.body.data.goals, "Team lead update through the API.");
    await assertApiError(await api("t2")("PATCH", `/api/interventions/plans/${objects.planId}`, {
      leadUserId: CUSTOM.c1[0]
    }), 409, "invalid_state");
    await assertApiError(await api("t2")("PATCH", `/api/interventions/plans/${objects.planId}`, {
      teamId: null
    }), 409, "invalid_state");
    const outsiderList = await api("t1")("GET", "/api/interventions/plans?studentId=" + ID.alice);
    assert.equal(outsiderList.body.data.some(plan => plan.id === objects.planId), false);
    await admin.query(`
      INSERT INTO support_team_members(team_id, district_id, school_id, user_id, team_role, added_by)
      VALUES ($1, $2, $3, $4, 'member', $5)
    `, [objects.teamId, ID.d1, ID.s1, USERS.t1[0], USERS.p1[0]]);
    await assertApiError(await api("t1")("PATCH", `/api/interventions/plans/${objects.planId}`, {
      goals: "Non-lead member update."
    }), 404, "plan_not_found");
    await useRuntime("t2", async () => {
      await runtime.query("UPDATE student_support_plans SET goals = 'Team lead update.' WHERE id = $1", [objects.planId]);
    });
    for (const [column, value, code] of [
      ["team_id", null, "23514"], ["lead_user_id", CUSTOM.c2[0], "23514"],
      ["student_id", ID.bob, "42501"]
    ]) {
      await expectSqlReject("t2", `
        UPDATE student_support_plans SET ${column} = $2 WHERE id = $1
      `, [objects.planId, value], code);
    }

    const invalidPair = await api("c1")("PATCH", `/api/interventions/plans/${objects.planId}`, {
      startDate: objects.future, reviewDate: objects.today
    });
    await assertApiError(invalidPair, 400, "invalid_review_date");
    const pastReviewPlan = await api("c1")("POST", "/api/interventions/plans", planBody({
      referralId: null, teamId: null, startDate: objects.past, reviewDate: objects.past
    }));
    assert.equal(pastReviewPlan.status, 201, JSON.stringify(pastReviewPlan.body));
    await assertApiError(await api("c1")("PATCH",
      `/api/interventions/plans/${pastReviewPlan.body.data.id}`, { status: "active" }),
    409, "invalid_review_date");
    await expectSqlReject("p1", `
      UPDATE student_support_plans SET status = 'active' WHERE id = $1
    `, [pastReviewPlan.body.data.id], "23514");

    const memberList = await api("t2")("GET", "/api/interventions/plans?studentId=" + ID.alice);
    assert.equal(memberList.status, 200, JSON.stringify(memberList.body));
    assert.ok(memberList.body.data.some(plan => plan.id === objects.planId));

    await assertApiError(await api("c1")("PATCH", `/api/interventions/plans/${objects.planId}`, {
      madeUp: true
    }), 400, "invalid_plan");
    patched = await api("c1")("PATCH", `/api/interventions/plans/${objects.planId}`, {
      status: "closed"
    });
    assert.equal(patched.status, 200, JSON.stringify(patched.body));
    await assertApiError(await api("c1")("PATCH", `/api/interventions/plans/${objects.planId}`, {
      status: "active"
    }), 409, "invalid_transition");
    await expectSqlReject("p1", `
      UPDATE student_support_plans SET status = 'active' WHERE id = $1
    `, [objects.planId], "23514");

    const draft = await api("c1")("POST", "/api/interventions/plans", planBody({
      referralId: null, teamId: null, status: "draft"
    }));
    assert.equal(draft.status, 201, JSON.stringify(draft.body));
    objects.draftPlanId = draft.body.data.id;
  });

  it("logs append-only sessions only for active plans and valid times", async () => {
    const active = await api("c1")("POST", "/api/interventions/plans", planBody({
      referralId: null, status: "active"
    }));
    assert.equal(active.status, 201, JSON.stringify(active.body));
    objects.activePlanId = active.body.data.id;
    const planList = await api("p1")("GET", "/api/interventions/plans");
    assert.equal(planList.body.data.find(plan => plan.id === objects.activePlanId).studentName,
      (await admin.query("SELECT s.display_name FROM students s JOIN student_support_plans p ON p.student_id=s.id WHERE p.id=$1",
        [objects.activePlanId])).rows[0].display_name);
    const start = new Date().toISOString();
    const valid = await api("t2")("POST", `/api/interventions/plans/${objects.activePlanId}/sessions`, {
      sessionKind: "check_in", startedAt: start, summary: "Reviewed assignment routine."
    });
    assert.equal(valid.status, 201, JSON.stringify(valid.body));
    objects.sessionId = valid.body.data.id;
    await assertApiError(await api("t2")("POST", `/api/interventions/plans/${objects.activePlanId}/sessions`, {
      sessionKind: "session", startedAt: "2026-02-30T12:00:00Z"
    }), 400, "invalid_session");
    await assertApiError(await api("t2")("POST", `/api/interventions/plans/${objects.activePlanId}/sessions`, {
      sessionKind: "session", startedAt: "2026-02-28T12:00:00Z", endedAt: "2026-02-30T13:00:00Z"
    }), 400, "invalid_session");
    await assertApiError(await api("t2")("POST",
      `/api/interventions/plans/${objects.activePlanId}/sessions`, {
        sessionKind: "session", startedAt: start, loggedBy: USERS.t1[0]
      }), 400, "invalid_session");

    const endedBeforeStarted = await api("t2")("POST", `/api/interventions/plans/${objects.activePlanId}/sessions`, {
      sessionKind: "session", startedAt: "2026-01-02T12:00:00Z", endedAt: "2026-01-02T11:00:00Z"
    });
    await assertApiError(endedBeforeStarted, 400, "invalid_session");
    const equalTimes = await api("t2")("POST", `/api/interventions/plans/${objects.activePlanId}/sessions`, {
      sessionKind: "session", startedAt: "2026-01-02T12:00:00Z", endedAt: "2026-01-02T12:00:00Z"
    });
    await assertApiError(equalTimes, 400, "invalid_session");
    const endedAfterStarted = await api("t2")("POST", `/api/interventions/plans/${objects.activePlanId}/sessions`, {
      sessionKind: "session", startedAt: "2026-01-02T12:00:00Z", endedAt: "2026-01-02T12:01:00Z"
    });
    assert.equal(endedAfterStarted.status, 201, JSON.stringify(endedAfterStarted.body));
    await expectSqlReject("t2", `
      INSERT INTO support_plan_sessions(
        district_id, school_id, student_id, plan_id, logged_by, session_kind, started_at, ended_at
      ) VALUES ($1, $2, $3, $4, $5, 'session', now(), now() - interval '1 hour')
    `, [ID.d1, ID.s1, ID.alice, objects.activePlanId, CUSTOM.t2[0]], "23514");
    await expectSqlReject("t2", `
      INSERT INTO support_plan_sessions(
        district_id, school_id, student_id, plan_id, logged_by, session_kind, started_at, ended_at
      ) VALUES ($1, $2, $3, $4, $5, 'session', now(), now())
    `, [ID.d1, ID.s1, ID.alice, objects.activePlanId, CUSTOM.t2[0]], "23514");

    const closedSession = await api("t2")("POST", `/api/interventions/plans/${objects.planId}/sessions`, {
      sessionKind: "session", startedAt: start
    });
    await assertApiError(closedSession, 409, "plan_not_active");
    await expectSqlReject("t2", `
      INSERT INTO support_plan_sessions(
        district_id, school_id, student_id, plan_id, logged_by, session_kind, started_at
      ) VALUES ($1, $2, $3, $4, $5, 'session', now())
    `, [ID.d1, ID.s1, ID.alice, objects.planId, CUSTOM.t2[0]], "42501");

    const draftSession = await api("t2")("POST", `/api/interventions/plans/${objects.draftPlanId}/sessions`, {
      sessionKind: "session", startedAt: start
    });
    await assertApiError(draftSession, 409, "plan_not_active");
    await expectSqlReject("t2", `
      INSERT INTO support_plan_sessions(
        district_id, school_id, student_id, plan_id, logged_by, session_kind, started_at
      ) VALUES ($1, $2, $3, $4, $5, 'session', now())
    `, [ID.d1, ID.s1, ID.alice, objects.draftPlanId, CUSTOM.t2[0]], "42501");

    await expectSqlReject("t2", `
      INSERT INTO support_plan_sessions(
        district_id, school_id, student_id, plan_id, logged_by, session_kind, started_at
      ) VALUES ($1, $2, $3, $4, $5, 'session', now())
    `, [ID.d1, ID.s1, ID.alice, objects.activePlanId, USERS.t1[0]], "23514");
    await assert.rejects(
      useRuntime("t2", () => runtime.query(
        "UPDATE support_plan_sessions SET summary = 'changed' WHERE id = $1", [objects.sessionId]
      )),
      error => error.code === "42501"
    );
    await assertApiError(
      await api("nurse")("GET", `/api/interventions/plans/${objects.activePlanId}/sessions`),
      404, "plan_not_found");
  });

  it("keeps confidential notes private to active same-school counselors", async t => {
    const noteText = "CONFIDENTIAL_COUNSELOR_NOTE_SENTINEL";
    const created = await api("c1")("POST", "/api/interventions/case-notes", {
      studentId: ID.alice, note: noteText, referralId: objects.referralId, planId: objects.activePlanId
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    objects.noteId = created.body.data.id;
    const secondCounselor = await api("c2")("GET", `/api/interventions/case-notes?studentId=${ID.alice}`);
    assert.equal(secondCounselor.status, 200, JSON.stringify(secondCounselor.body));
    assert.ok(secondCounselor.body.data.some(note => note.id === objects.noteId));

    const denied = ["p1", "vp1", "supt1", "t1", "t2", "nurse", "pa", "pu", "chief",
      "cOther", "cDistrict", "disabledCounselor"];
    for (const name of denied) {
      await t.test(`blocks confidential notes for ${name}`, async () => {
        await assertApiError(await api(name)("GET", `/api/interventions/case-notes?studentId=${ID.alice}`),
          name === "disabledCounselor" ? 401 : 403,
          name === "disabledCounselor" ? "invalid_session" : "forbidden");
        await useRuntime(name, async () => {
          const rows = await runtime.query("SELECT id FROM counselor_case_notes WHERE student_id = $1", [ID.alice]);
          assert.equal(rows.rowCount, 0, name);
        });
        await expectSqlReject(name, `
          INSERT INTO counselor_case_notes(
            district_id, school_id, student_id, author_user_id, note
          ) VALUES ($1, $2, $3, $4, 'not authorized')
        `, [ID.d1, ID.s1, ID.alice, actor(name).userId], "42501");
      });
    }
    await expectSqlReject("c1", `
      INSERT INTO counselor_case_notes(
        district_id, school_id, student_id, author_user_id, note
      ) VALUES ($1, $2, $3, $4, 'forged author')
    `, [ID.d1, ID.s1, ID.alice, CUSTOM.c2[0]], "42501");
    await expectSqlReject("c1", `
      UPDATE counselor_case_notes SET note = 'changed' WHERE id = $1
    `, [objects.noteId], "42501");
    await expectSqlReject("c1", `
      DELETE FROM counselor_case_notes WHERE id = $1
    `, [objects.noteId], "42501");
  });

  it("closes all six tables to chief of staff and hides rows across districts", async t => {
    for (const table of ["support_teams", "support_team_members", "student_referrals",
      "student_support_plans", "support_plan_sessions", "counselor_case_notes"]) {
      await t.test(`chief of staff sees no ${table}`, async () => {
        await useRuntime("chief", async () => {
          const result = await runtime.query(`SELECT * FROM ${table}`);
          assert.equal(result.rowCount, 0, table);
        });
      });
    }
    await expectSqlReject("chief", `
      INSERT INTO support_teams(district_id, school_id, name, team_type, created_by)
      VALUES ($1, $2, 'Chief Team', 'mtss', $3)
    `, [ID.d1, ID.s1, CUSTOM.chief[0]], "42501");

    for (const name of ["supt2", "pDistrict"]) {
      await t.test(`hides scoped records from ${name}`, async () => {
      const teams = await api(name)("GET", "/api/interventions/teams");
      assert.equal(teams.status, 200, JSON.stringify(teams.body));
      assert.equal(teams.body.data.some(team => team.id === objects.teamId), false);
      const referrals = await api(name)("GET", "/api/interventions/referrals");
      assert.equal(referrals.status, 200);
      assert.equal(referrals.body.data.some(row => row.id === objects.referralId), false);
      const plans = await api(name)("GET", "/api/interventions/plans");
      assert.equal(plans.status, 200);
      assert.equal(plans.body.data.some(plan => plan.id === objects.activePlanId), false);
      await assertApiError(await api(name)("PATCH", `/api/interventions/teams/${objects.teamId}`, {
        status: "inactive"
      }), 404, "team_not_found");
      await assertApiError(await api(name)("PATCH", `/api/interventions/referrals/${objects.referralId}`, {
        status: "closed", outcomeNote: "Closed"
      }), 404, "referral_not_found");
      await assertApiError(await api(name)("PATCH", `/api/interventions/plans/${objects.activePlanId}`, {
        status: "closed"
      }), 404, "plan_not_found");
      await assertApiError(
        await api(name)("GET", `/api/interventions/plans/${objects.activePlanId}/sessions`),
        404, "plan_not_found");
      });
    }
  });

  it("re-applies migration 220 without dropping legacy equal-length sessions", async () => {
    const sql = await readFile(new URL("../../db/220_counselor_digest.sql", import.meta.url), "utf8");
    await owner.query("ALTER TABLE support_plan_sessions DROP CONSTRAINT IF EXISTS support_plan_sessions_ended_after_start");
    const started = "2026-01-02T16:00:00Z";
    const inserted = await owner.query(`
      INSERT INTO support_plan_sessions(
        district_id, school_id, student_id, plan_id, logged_by, session_kind, started_at, ended_at
      ) VALUES ($1, $2, $3, $4, $5, 'session', $6::timestamptz, $6::timestamptz)
      RETURNING id
    `, [ID.d1, ID.s1, ID.alice, objects.activePlanId, CUSTOM.t2[0], started]);
    assert.ok(inserted.rows[0].id);
    await owner.query(sql);
    const constraint = await owner.query(`
      SELECT count(*)::int AS n FROM pg_constraint
      WHERE conrelid = 'support_plan_sessions'::regclass
        AND conname = 'support_plan_sessions_ended_after_start'
    `);
    assert.equal(constraint.rows[0].n, 1);
    const leftover = await owner.query(
      "SELECT started_at = ended_at AS equal FROM support_plan_sessions WHERE id = $1",
      [inserted.rows[0].id]
    );
    assert.equal(leftover.rows[0].equal, true);
    await expectSqlReject("t2", `
      INSERT INTO support_plan_sessions(
        district_id, school_id, student_id, plan_id, logged_by, session_kind, started_at, ended_at
      ) VALUES ($1, $2, $3, $4, $5, 'session', $6::timestamptz, $6::timestamptz)
    `, [ID.d1, ID.s1, ID.alice, objects.activePlanId, CUSTOM.t2[0], "2026-01-02T17:00:00Z"], "23514");
    await owner.query(sql);
    const again = await owner.query(`
      SELECT count(*)::int AS n FROM pg_constraint
      WHERE conrelid = 'support_plan_sessions'::regclass
        AND conname = 'support_plan_sessions_ended_after_start'
    `);
    assert.equal(again.rows[0].n, 1);
  });

  it("writes audit ids only and rate limits one isolated actor", async () => {
    for (const [resource, id] of [["intervention_people", ID.s1], ["counselor_case_notes", ID.alice]]) {
      const reads = await admin.query(`SELECT detail FROM audit_events
        WHERE action='read' AND resource_type=$1 AND resource_id=$2`, [resource, id]);
      assert.ok(reads.rowCount > 0, resource);
      for (const row of reads.rows) assert.equal(row.detail, null);
    }
    const auditRows = await admin.query(`
      SELECT action, resource_type, resource_id, detail
      FROM audit_events
      WHERE resource_type IN (
        'support_teams', 'support_team_members', 'student_referrals',
        'student_support_plans', 'support_plan_sessions', 'counselor_case_notes'
      )
    `);
    assert.ok(auditRows.rowCount > 0);
    for (const row of auditRows.rows) {
      assert.equal(row.detail, null, `${row.resource_type}:${row.action}`);
      assert.notEqual(row.resource_id, "CONFIDENTIAL_COUNSELOR_NOTE_SENTINEL");
    }

    let last;
    for (let index = 0; index < 30; index += 1) {
      last = await api("limiter")("GET", "/api/interventions/teams");
    }
    assert.equal(last.status, 200, JSON.stringify(last.body));
    const limited = await api("limiter")("GET", "/api/interventions/teams");
    assert.equal(limited.status, 429, JSON.stringify(limited.body));
  });
});
