import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";


const path = "/api/athletics/team-registrations";
const membershipPath = "/api/athletics/association-memberships";
const evidence = { approvalEvidence: "District approval recorded" };
const reason = { reason: "School withdrew entry" };
const approveSql = `UPDATE athletic_team_registrations SET status='approved', approved_by=$2,
  approval_evidence=$3 WHERE id=$1`;
const withdrawSql = `UPDATE athletic_team_registrations SET status='withdrawn', withdrawn_by=$2,
  withdraw_reason=$3 WHERE id=$1`;
const insertSql = `INSERT INTO athletic_team_registrations
  (district_id,school_id,activity_id,association_ref,membership_id,placement_id,head_coach_id,
    level,effective_from,effective_to,requested_by)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`;

describe("ATH-09 team registrations", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, sport, otherSport, otherSchoolSport, otherDistrictSport, club, membership;
  const sessions = {};
  const uid = name => USERS[name][0];
  const as = name => client(server.base, sessions[name]);
  const post = (name, url, body) => as(name)("POST", url, body);
  const action = (name, id, verb, body) => post(name, `${path}/${id}/${verb}`, body);
  const approve = (id, name = "supt1") => action(name, id, "approve", evidence);
  const ok = async (promise, status) => {
    const r = await promise;
    assert.equal(r.status, status, JSON.stringify(r.body));
    return r.body.data;
  };

  async function context(connection, name, { role, school } = {}) {
    const [d, s, r] = USERS[name][3][0];
    await connection.query(`SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true),
      set_config('app.role',$3,true), set_config('app.user_id',$4,true)`,
    [ID[d], school ?? (s ? ID[s] : ""), role ?? r, uid(name)]);
  }

  async function sql(name, query, args, options) {
    await runtime.query(`BEGIN ISOLATION LEVEL ${options?.isolation ?? "READ COMMITTED"}`);
    try {
      await context(runtime, name, options);
      return await runtime.query(query, args);
    } finally {
      await runtime.query("ROLLBACK");
    }
  }

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migration = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migration.code, 0, migration.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl);
    runtime = new pg.Client(db.appUrl);
    await admin.connect();
    await runtime.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["vp1", "p1", "p2", "t1", "pa", "pu", "supt1", "supt1b", "supt2", "pb", "tp"]) {
      sessions[name] = await login(server.base, idp, name, { email_verified: true });
      assert.equal(sessions[name].status, 303);
    }
    for (const [principal, school, director] of [["p1", ID.s1, "vp1"], ["p2", ID.s2, "p2"]]) {
      await ok(post(principal, `/api/schools/${school}/athletic-directors`, { userId: uid(director) }), 201);
    }
    const activity = async (name, title, kind = "sport", schoolId) => (await ok(post(name, "/api/activities",
      { kind, title, status: "published", schoolId }), 201)).id;
    sport = await activity("p1", "Basketball");
    otherSport = await activity("p1", "Track");
    club = await activity("p1", "Chess club", "club");
    otherSchoolSport = await activity("p2", "Volleyball");
    otherDistrictSport = await activity("supt2", "Basketball", "sport", ID.sd2);
    await ok(post("p1", `/api/activities/${sport}/staff`, { userId: uid("t1"), staffRole: "coach" }), 201);
    membership = await createMembership("us-tx-uil");
  });

  after(async () => {
    await server?.stop();
    await runtime?.end();
    await admin?.end();
    await idp?.close();
    await db?.drop();
  });

  async function createMembership(associationRef, overrides = {}, active = true, name = "vp1") {
    const m = await ok(post(name, membershipPath, { schoolId: ID.s1, associationRef,
      associationName: "Athletic Association", activityScope: [sport], effectiveFrom: "2000-01-01",
      effectiveTo: "2099-12-31", ...overrides }), 201);
    if (active) await ok(post("supt1", `${membershipPath}/${m.id}/approve`, evidence), 200);
    return m;
  }

  const body = overrides => ({ activityId: sport, associationRef: membership.associationRef, membershipId: membership.id,
    level: "varsity", effectiveFrom: "2090-01-01", effectiveTo: "2090-06-30", ...overrides });
  const request = (overrides, name = "p1") => ok(post(name, path, body(overrides)), 201);
  function args(name, overrides, school = ID.s1, district = ID.d1, by = uid(name)) {
    const b = body(overrides);
    return [district, school, b.activityId, b.associationRef, b.membershipId, b.placementId, b.headCoachId,
      b.level, b.effectiveFrom, b.effectiveTo, by];
  }
  const insert = (name, overrides, school, district, by) => sql(name, insertSql, args(name, overrides, school, district, by));
  async function waitForLock(connection) {
    for (let attempt = 0; attempt < 50; attempt++) {
      const lock = await admin.query("SELECT 1 FROM pg_locks WHERE pid=$1 AND NOT granted", [connection.processID]);
      if (lock.rowCount) return;
      await setTimeout(10);
    }
    assert.fail("Expected the concurrent transaction to wait for a lock");
  }

  const directApprove = (id, name = "supt1", by = uid(name), opts) => sql(name, approveSql,
    [id, by, evidence.approvalEvidence], opts);

  it("requests, lists, approves and withdraws with a reason and IDs-only audits", async () => {
    const r = await request({ headCoachId: uid("t1"), placementId: null });
    assert.equal(r.requestedBy, uid("p1"));
    assert.equal(r.status, "requested");
    assert.equal(r.headCoachId, uid("t1"));
    assert.equal(Object.hasOwn(r, "placementId"), false);
    assert.deepEqual(await ok(as("vp1")("GET", `${path}?activityId=${sport}&status=requested`), 200), [r]);
    assert.deepEqual(await ok(as("supt1")("GET", `${path}?status=approved`), 200), []);
    for (const badEvidence of [null, " ", "x".repeat(501)]) {
      assert.equal((await action("supt1", r.id, "approve", { approvalEvidence: badEvidence })).status, 400);
      await assert.rejects(sql("supt1", approveSql, [r.id, uid("supt1"), badEvidence]), { code: "23514" });
    }
    const approved = await ok(approve(r.id), 200);
    assert.equal((await approve(r.id)).status, 409);
    await assert.rejects(directApprove(r.id), { code: "23514" });
    assert.equal(approved.approvedBy, uid("supt1"));
    assert.equal(approved.approvalEvidence, evidence.approvalEvidence);
    assert.equal((await action("vp1", r.id, "withdraw", {})).status, 400);
    await assert.rejects(sql("p1", withdrawSql, [r.id, uid("p1"), null]), { code: "23514" });
    await assert.rejects(sql("p1", withdrawSql, [r.id, uid("p1"), "   "]), { code: "23514" });
    await assert.rejects(sql("p1", withdrawSql, [r.id, uid("p1"), "x".repeat(501)]), { code: "23514" });
    const withdrawn = await ok(action("vp1", r.id, "withdraw", reason), 200);
    assert.equal(withdrawn.approvedBy, uid("supt1"));
    assert.equal(withdrawn.withdrawReason, reason.reason);
    await assert.rejects(sql("p1", withdrawSql, [r.id, uid("p1"), reason.reason]), { code: "23514" });
    assert.equal((await approve(r.id)).status, 409);
    await assert.rejects(directApprove(r.id), { code: "23514" });
    const audit = await admin.query(`SELECT action, detail FROM audit_events
      WHERE resource_type='athletic_team_registration' AND resource_id=$1 ORDER BY occurred_at`, [r.id]);
    assert.deepEqual(audit.rows, ["request", "approve", "withdraw"].map(action => ({ action, detail: null })));
    await request({}, "vp1");
  });

  it("rechecks the head coach when approving a request", async () => {
    const headCoachId = uid("t1");
    const r = await request({ headCoachId, level: "freshman" });
    await ok(post("p1", `/api/activities/${sport}/staff/${headCoachId}/end`, {}), 200);
    await ok(approve(r.id), 404);
    await assert.rejects(directApprove(r.id), { code: "23514", constraint: "team_registration_coach_not_found" });
    await ok(action("p1", r.id, "withdraw", reason), 200);
  });

  it("serializes inclusive overlap and permits adjacent periods and different levels", async () => {
    const boundary = { effectiveFrom: "2090-06-30", effectiveTo: "2090-07-01" };
    for (const overlap of [boundary, { effectiveFrom: "2089-12-01", effectiveTo: "2090-01-01" }]) {
      assert.equal((await post("p1", path, body(overlap))).status, 409);
      await assert.rejects(insert("p1", overlap), { code: "23P01" });
    }
    await request({ effectiveFrom: "2090-07-01", effectiveTo: "2090-07-01" });
    await request({ level: "junior_varsity" });
    const otherTeam = await createMembership(membership.associationRef, { activityScope: [otherSport] });
    await request({ activityId: otherSport, membershipId: otherTeam.id });
    await assert.rejects(admin.query("UPDATE school_activities SET school_id=$2 WHERE id=$1",
      [otherSport, ID.s2]), { code: "23503", table: "athletic_team_registrations" });
    const otherAssociation = await createMembership("another-association");
    await request({ membershipId: otherAssociation.id, associationRef: otherAssociation.associationRef });
    const distinct = { level: "freshman" };
    await assert.rejects(sql("p1", insertSql, args("p1", distinct), { isolation: "REPEATABLE READ" }), { code: "25000" });

    const concurrent = new pg.Client(db.appUrl);
    await concurrent.connect();
    let pending;
    try {
      await runtime.query("BEGIN");
      await context(runtime, "p1");
      await runtime.query(insertSql, args("p1", distinct));
      pending = concurrent.query("BEGIN").then(() => context(concurrent, "vp1"))
        .then(() => concurrent.query(insertSql, args("vp1", distinct)));
      const rejected = assert.rejects(pending, { code: "23P01" });
      rejected.catch(() => {});
      await waitForLock(concurrent);
      await runtime.query("COMMIT");
      await rejected;
    } finally {
      await runtime.query("ROLLBACK");
      await pending?.catch(() => {});
      await concurrent.end();
    }
  });

  it("requires active membership with the matching association, scope and full season", async () => {
    const cases = [
      [await createMembership("inactive", {}, false), {}],
      [await createMembership("too-late", { effectiveFrom: "2090-01-02" }), {}],
      [await createMembership("too-short", { effectiveTo: "2090-06-29" }), {}],
      [await createMembership("outside-scope", { activityScope: [otherSport] }), {}],
      [membership, { associationRef: "wrong-association" }],
    ];
    const withdrawn = await createMembership("withdrawn-membership");
    await ok(post("supt1", `${membershipPath}/${withdrawn.id}/withdraw`, reason), 200);
    cases.push([withdrawn, {}]);
    for (const [m, overrides] of cases) {
      const b = { membershipId: m.id, associationRef: m.associationRef, ...overrides };
      assert.equal((await post("vp1", path, body(b))).status, 400);
      await assert.rejects(insert("vp1", b), { code: "23514", constraint: "team_registration_membership_required" });
    }
  });

  it("rechecks membership and season on approval", async () => {
    const m = await createMembership("approval-membership");
    const r = await request({ membershipId: m.id, associationRef: m.associationRef });
    const rejected = async () => {
      assert.equal((await approve(r.id)).status, 400);
      await assert.rejects(directApprove(r.id), { code: "23514", constraint: "team_registration_membership_required" });
    };
    // Simulate upstream changes that ATH-03 itself prevents on an existing membership.
    await admin.query("ALTER TABLE school_association_memberships DISABLE TRIGGER association_membership_update_guard");
    try {
      for (const [change, restore] of [
        ["status='requested', approved_by=NULL, approved_at=NULL, approval_evidence=NULL",
          "status='active', approved_by=$2, approved_at=now(), approval_evidence='District approval'"],
        ["effective_from='2090-01-02'", "effective_from='2000-01-01'"],
        ["effective_to='2090-06-29'", "effective_to='2099-12-31'"],
        ["activity_scope=ARRAY[$2::text]", "activity_scope=ARRAY[$2::text]"],
      ]) {
        await admin.query(`UPDATE school_association_memberships SET ${change} WHERE id=$1`,
          change.includes("$2") ? [m.id, otherSport] : [m.id]);
        await rejected();
        await admin.query(`UPDATE school_association_memberships SET ${restore} WHERE id=$1`,
          restore.includes("$2") ? [m.id, restore.includes("scope") ? sport : uid("supt1")] : [m.id]);
      }
    } finally {
      await admin.query("ALTER TABLE school_association_memberships ENABLE TRIGGER association_membership_update_guard");
    }
    await ok(post("supt1", `${membershipPath}/${m.id}/withdraw`, reason), 200);
    await rejected();
    const expired = await request({ effectiveFrom: "2001-01-01", effectiveTo: "2001-06-30" });
    assert.equal((await approve(expired.id)).status, 400);
    await assert.rejects(directApprove(expired.id), { code: "23514", constraint: "team_registration_expired" });
  });

  it("scopes activities, memberships, placements and coaches", async () => {
    for (const activityId of [otherSchoolSport, otherDistrictSport, club]) {
      assert.equal((await post("vp1", path, body({ activityId }))).status, 404);
      await assert.rejects(insert("vp1", { activityId }), { code: "23514", constraint: "team_registration_activity_not_found" });
    }
    // District scope can see both schools, so exercise the explicit reference checks with that scope too.
    const referenceIssue = async overrides => {
      const b = body(overrides);
      const { rows: [result] } = await sql("supt1",
        "SELECT eduos_team_registration_error($1,$2,$3,$4,$5,$6,$7,$8,$9) AS issue",
        [ID.d1, ID.s1, b.activityId, b.associationRef, b.membershipId, b.placementId, b.headCoachId,
          b.effectiveFrom, b.effectiveTo]);
      return result.issue;
    };
    assert.equal(await referenceIssue({ activityId: otherSchoolSport }), "team_registration_activity_not_found");
    const foreignMember = await createMembership("second-school", { schoolId: ID.s2, activityScope: [otherSchoolSport] }, true, "p2");
    const wrongMembership = { membershipId: foreignMember.id, associationRef: foreignMember.associationRef };
    assert.equal((await post("vp1", path, body(wrongMembership))).status, 404);
    assert.equal(await referenceIssue(wrongMembership), "team_registration_membership_not_found");
    await assert.rejects(insert("vp1", wrongMembership), { code: "23514", constraint: "team_registration_membership_not_found" });
    const grouping = async associationRef => (await ok(post("supt1", "/api/athletics/competition-groupings", {
      associationRef, groupingType: "league", name: "District league", activityScope: [sport, otherSport, otherSchoolSport],
      exclusive: false, effectiveFrom: "2089-01-01", effectiveTo: "2092-01-01", recognitionEvidence: "District record",
    }), 201)).id;
    const place = async (name, schoolId, activityId, groupingId) => (await ok(post(name,
      "/api/athletics/competition-placements", { schoolId, activityId, groupingId, effectiveFrom: "2090-01-01",
        effectiveTo: "2090-06-30", basis: "alignment", basisEvidence: "District record" }), 201)).id;
    const matching = await grouping(membership.associationRef);
    const other = await grouping("other-league");
    const reason = { reason: "Placement withdrawn for testing" };
    const placementId = await place("vp1", ID.s1, sport, matching);
    assert.equal((await post("vp1", path, body({ placementId, level: "middle_school" }))).status, 404);
    await assert.rejects(insert("vp1", { placementId, level: "middle_school" }),
      { code: "23514", constraint: "team_registration_placement_not_found" });
    assert.equal((await post("supt1", `/api/athletics/competition-placements/${placementId}/approve`, {})).status, 200);
    const placed = await request({ placementId, level: "middle_school" }, "vp1");
    assert.equal(placed.placementId, placementId);

    const withdrawnPlacement = await place("vp1", ID.s1, sport, matching);
    await ok(post("supt1", `/api/athletics/competition-placements/${withdrawnPlacement}/approve`, {}), 200);
    await ok(post("vp1", `/api/athletics/competition-placements/${withdrawnPlacement}/withdraw`, reason), 200);
    const retiredGrouping = await grouping(membership.associationRef);
    const retiredPlacement = await place("vp1", ID.s1, sport, retiredGrouping);
    await ok(post("supt1", `/api/athletics/competition-placements/${retiredPlacement}/approve`, {}), 200);
    await ok(post("supt1", `/api/athletics/competition-groupings/${retiredGrouping}/retire`, reason), 200);
    const shortPlacement = (await ok(post("vp1",
      "/api/athletics/competition-placements", { schoolId: ID.s1, activityId: sport, groupingId: matching, effectiveFrom: "2090-01-01",
        effectiveTo: "2090-03-01", basis: "alignment", basisEvidence: "District record" }), 201)).id;
    await ok(post("supt1", `/api/athletics/competition-placements/${shortPlacement}/approve`, {}), 200);

    for (const wrongPlacement of [await place("p2", ID.s2, otherSchoolSport, matching), await place("vp1", ID.s1, sport, other),
      await place("vp1", ID.s1, otherSport, matching), withdrawnPlacement, retiredPlacement, shortPlacement]) {
      assert.equal((await post("vp1", path, body({ placementId: wrongPlacement }))).status, 404);
      await assert.rejects(insert("vp1", { placementId: wrongPlacement }),
        { code: "23514", constraint: "team_registration_placement_not_found" });
    }
    const headCoachId = uid("supt2");
    assert.equal((await post("vp1", path, body({ headCoachId }))).status, 404);
    await assert.rejects(insert("vp1", { headCoachId }), { code: "23514", constraint: "team_registration_coach_not_found" });
  });

  it("restricts readers and lifecycle actors and preserves immutable fields", async () => {
    const r = await request({ effectiveFrom: "2096-01-01", effectiveTo: "2096-06-30" });
    for (const name of ["t1", "pa", "pu", "p2", "supt2"]) {
      assert.equal((await as(name)("GET", `${path}?activityId=${sport}`)).status, ["p2", "supt2"].includes(name) ? 404 : 403);
      assert.equal((await approve(r.id, name)).status, ["p2", "supt2"].includes(name) ? 404 : 403);
      assert.equal((await sql(name, "SELECT id FROM athletic_team_registrations WHERE id=$1", [r.id])).rowCount, 0);
      assert.equal((await directApprove(r.id, name)).rowCount, 0);
    }
    for (const name of ["t1", "pa", "pu", "supt1b"]) {
      assert.equal((await post(name, path, body())).status, 403);
      await assert.rejects(insert(name), { code: "42501" });
    }
    assert.equal((await post("p2", path, body())).status, 404);
    assert.equal((await post("supt2", path, body())).status, 403);
    await assert.rejects(insert("supt2"), { code: "42501" });
    await assert.rejects(insert("p2"), { code: "42501" });
    await assert.rejects(insert("p1", {}, ID.s1, ID.d1, uid("vp1")), { code: "42501" });
    await assert.rejects(insert("p1", {}, ID.sd2, ID.d2), { code: "42501" });
    assert.equal((await approve(r.id, "vp1")).status, 403);
    await assert.rejects(directApprove(r.id, "vp1"), { code: "42501" });
    await assert.rejects(directApprove(r.id, "supt1", uid("supt1b")), { code: "42501" });
    assert.equal((await directApprove(r.id, "supt1", uid("supt1"), { school: ID.s1 })).rowCount, 0);
    await assert.rejects(sql("vp1", withdrawSql, [r.id, uid("p1"), reason.reason]), { code: "42501" });
    await assert.rejects(directApprove(r.id, "p1", uid("p1"), { role: "superintendent", school: "" }), { code: "23514" });
    const { rows: [membershipProfile] } = await admin.query(`INSERT INTO memberships(user_id,district_id,role,is_default)
      VALUES ($1,$2,'superintendent',false) RETURNING id`, [uid("p1"), ID.d1]);
    const switched = await post("p1", "/api/session/membership", { membershipId: membershipProfile.id });
    assert.equal(switched.status, 200, JSON.stringify(switched.body));
    const districtClient = client(server.base, { cookie: switched.headers.getSetCookie()[0].split(";")[0],
      csrf: switched.body.csrfToken });
    assert.equal((await districtClient("POST", `${path}/${r.id}/approve`, evidence)).status, 403);
    await assert.rejects(sql("p1", "UPDATE athletic_team_registrations SET level='freshman' WHERE id=$1", [r.id]),
      { code: "42501" });
    await assert.rejects(sql("p1", "DELETE FROM athletic_team_registrations WHERE id=$1", [r.id]), { code: "42501" });
    await admin.query(`GRANT UPDATE (level) ON athletic_team_registrations TO ${db.names.app}`);
    try {
      await assert.rejects(sql("p1", `UPDATE athletic_team_registrations SET level='freshman', status='withdrawn',
        withdrawn_by=$2, withdraw_reason=$3 WHERE id=$1`, [r.id, uid("p1"), reason.reason]), { code: "23514" });
    } finally {
      await admin.query(`REVOKE UPDATE (level) ON athletic_team_registrations FROM ${db.names.app}`);
    }
    await ok(approve(r.id, "supt1b"), 200);
    await assert.rejects(sql("p1", `UPDATE athletic_team_registrations SET status='withdrawn', withdrawn_by=$2,
      withdraw_reason='Archived entry', approval_evidence='Changed evidence' WHERE id=$1`, [r.id, uid("p1")]), { code: "23514" });
  });

  it("waits for concurrent membership withdrawal before approving", async () => {
    const m = await createMembership("withdrawal-race");
    const r = await request({ membershipId: m.id, associationRef: m.associationRef }, "vp1");
    const concurrent = new pg.Client(db.appUrl);
    await concurrent.connect();
    let checked;
    try {
      await runtime.query("BEGIN");
      await context(runtime, "supt1");
      await runtime.query(`UPDATE school_association_memberships SET status='withdrawn',
        withdrawn_by=$2, withdraw_reason=$3 WHERE id=$1`, [m.id, uid("supt1"), reason.reason]);
      checked = assert.rejects(concurrent.query("BEGIN").then(() => context(concurrent, "supt1b"))
        .then(() => concurrent.query(approveSql, [r.id, uid("supt1b"), evidence.approvalEvidence])),
      { code: "23514", constraint: "team_registration_membership_required" });
      checked.catch(() => {});
      await waitForLock(concurrent);
      await runtime.query("COMMIT");
      await checked;
    } finally {
      await runtime.query("ROLLBACK");
      await checked?.catch(() => {});
      await concurrent.end();
    }
  });

  it("rejects malformed filters and actions and requires CSRF on every write", async () => {
    const { rows: [r] } = await admin.query("SELECT id FROM athletic_team_registrations WHERE status='requested' LIMIT 1");
    for (const filter of ["activityId=bad", "status=active", "status=requested&status=approved", "extra=1"]) {
      assert.equal((await as("supt1")("GET", `${path}?${filter}`)).status, 400);
    }
    assert.equal((await action("supt1", r.id, "approve", { ...evidence, actorId: uid("supt1") })).status, 400);
    assert.equal((await action("vp1", "bad", "withdraw", reason)).status, 400);
    for (const [name, url, payload] of [["vp1", path, body()],
      ["supt1", `${path}/${r.id}/approve`, evidence], ["vp1", `${path}/${r.id}/withdraw`, reason]]) {
      const denied = await client(server.base, { ...sessions[name], csrf: "invalid" })("POST", url, payload);
      assert.deepEqual([denied.status, denied.body.error], [403, "csrf_validation_failed"]);
    }
  });

  it("applies the rate limit per authenticated account", async () => {
    for (let i = 0; i < 30; i++) assert.equal((await as("pb")("GET", path)).status, 403);
    assert.equal((await as("pb")("GET", path)).status, 429);
    assert.equal((await as("tp")("GET", path)).status, 403);
  });
});
