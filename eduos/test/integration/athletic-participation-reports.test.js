import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const path = "/api/athletics/participation-report";
const soccer = "?schoolYear=2025-2026&sportTitle=Soccer";
const hidden = { count: null, suppressed: true };
const uid = name => USERS[name][0];

describe("ATH-15 participation reports", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin;
  const sessions = {};
  const students = [];
  const get = (actor, query = soccer) => client(server.base, sessions[actor])("GET", path + query);

  async function fixture(district, school, actor, soccerCount) {
    const studentRows = await admin.query(`INSERT INTO students (district_id,school_id,local_student_number,display_name)
      SELECT $1,$2,'ATH15-' || $2::uuid || '-' || n,'Synthetic ATH15 ' || $2::uuid || ' ' || n FROM generate_series(1,11) n
      RETURNING id,display_name`, [district, school]);
    students.push(...studentRows.rows);
    const teams = {};
    for (const [title, count] of [["Soccer", soccerCount], ["Basketball", 10], ["Unregistered", 10]]) {
      const { rows: [activity] } = await admin.query(`INSERT INTO school_activities (district_id,school_id,kind,title,created_by)
        VALUES ($1,$2,'sport',$3,$4) RETURNING id`, [district, school, title, actor]);
      const { rows: [membership] } = await admin.query(`INSERT INTO school_association_memberships
        (district_id,school_id,association_ref,association_name,activity_scope,effective_from,effective_to,requested_by,
          status,approved_by,approved_at,approval_evidence)
        VALUES ($1,$2,'association','Synthetic association',ARRAY[$3::text],'2020-01-01','2030-01-01',$4,
          'active',$5,now(),'Synthetic evidence') RETURNING id`, [district, school, activity.id, actor, uid("supt1b")]);
      const { rows: [team] } = await admin.query(`INSERT INTO athletic_team_registrations
        (district_id,school_id,activity_id,association_ref,membership_id,level,effective_from,effective_to,requested_by,
          status,approved_by,approved_at,approval_evidence)
        VALUES ($1,$2,$3,'association',$4,'varsity','2025-07-01','2026-06-30',$5,
          CASE WHEN $7 THEN 'approved' ELSE 'requested' END,
          CASE WHEN $7 THEN $6::uuid END, CASE WHEN $7 THEN now() END, CASE WHEN $7 THEN 'Synthetic evidence' END)
        RETURNING id`, [district, school, activity.id, membership.id, actor, uid("supt1b"), title !== "Unregistered"]);
      teams[title] = { id: team.id, activityId: activity.id };
      await admin.query(`INSERT INTO activity_roster_entries (district_id,school_id,activity_id,student_id,added_by,status)
        SELECT $1,$2,$3,id,$4,CASE WHEN ordinal <= $6 THEN 'active' ELSE 'inactive' END
        FROM unnest($5::uuid[]) WITH ORDINALITY AS roster(id, ordinal)`,
      [district, school, activity.id, actor, studentRows.rows.map(s => s.id), count]);
    }
    return teams.Soccer;
  }

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migration = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migration.code, 0, migration.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl);
    await admin.connect();
    // The ATH-08–12 lifecycle suites exercise the write guards. Seed historical report inputs directly here.
    await admin.query("BEGIN");
    await admin.query("SET LOCAL session_replication_role = replica");
    await admin.query("UPDATE schools SET timezone='America/Los_Angeles' WHERE id=$1", [ID.s1]);
    const home = await fixture(ID.d1, ID.s1, uid("p1"), 10);
    await fixture(ID.d1, ID.s2, uid("p2"), 9);
    await fixture(ID.d2, ID.sd2, uid("supt2"), 10);
    const scope = [ID.d1, ID.s1, uid("p1"), uid("supt1")];
    await admin.query(`INSERT INTO school_athletic_directors (district_id,school_id,user_id,assigned_by)
      VALUES ($1,$2,$3,$4)`, [ID.d1, ID.s1, uid("t1"), uid("p1")]);
    const { rows: [official] } = await admin.query(`INSERT INTO athletic_officials
      (district_id,association_ref,registration_ref,display_name,activity_scope,certified_from,certified_to,certification_evidence,recorded_by)
      VALUES ($1,'association','record','Synthetic official',ARRAY[$2::text],'2025-07-01','2026-06-30','Synthetic evidence',$3)
      RETURNING id`, [ID.d1, home.activityId, uid("supt1")]);
    for (const kind of ["verified", "cancelled", "reported", "outside"]) {
      const startsAt = kind === "outside" ? "2025-07-01T01:00:00Z" : "2026-07-01T01:00:00Z";
      const { rows: [event] } = await admin.query(`INSERT INTO school_events
        (district_id,school_id,created_by,activity_id,title,starts_at,ends_at)
        VALUES ($1,$2,$3,$4,'Fixture game',$5::timestamptz,$5::timestamptz + interval '1 hour') RETURNING id`,
      [...scope.slice(0, 3), home.activityId, startsAt]);
      const { rows: [contest] } = await admin.query(`INSERT INTO athletic_contests
        (district_id,school_id,scheduled_by,event_id,host_registration_id,opponent_name,contest_kind,
          status,cancelled_by,cancelled_at,cancel_reason)
        VALUES ($1,$2,$3,$4,$5,'Visiting team','conference',
          CASE WHEN $6 THEN 'cancelled' ELSE 'scheduled' END,
          CASE WHEN $6 THEN $3::uuid END,CASE WHEN $6 THEN now() END,CASE WHEN $6 THEN 'Fixture reason' END)
        RETURNING id`, [...scope.slice(0, 3), event.id, home.id, kind === "cancelled"]);
      if (["reported", "verified"].includes(kind)) {
        await admin.query(`INSERT INTO athletic_contest_results
          (district_id,school_id,reported_by,contest_id,home_score,away_score,outcome,status,verified_by,verified_at,verification_evidence)
          VALUES ($1,$2,$3,$5,0,0,'forfeit_by_opponent',$6,CASE WHEN $6='verified' THEN $4::uuid END,
            CASE WHEN $6='verified' THEN now() END,CASE WHEN $6='verified' THEN 'Synthetic evidence' END)`,
        [...scope, contest.id, kind]);
        await admin.query(`INSERT INTO athletic_official_assignments
          (district_id,school_id,requested_by,contest_id,official_id,role,status,approved_by,approved_at)
          VALUES ($1,$2,$3,$5,$6,'referee',$7,CASE WHEN $7='approved' THEN $4::uuid END,
            CASE WHEN $7='approved' THEN now() END)`, [...scope, event.id, official.id, kind === "verified" ? "approved" : "requested"]);
      }
    }
    let qualifier = home.id;
    for (const suffix of ["", "_national"]) {
      const { rows: [championship] } = await admin.query(`INSERT INTO athletic${suffix}_championships
        (district_id,association_ref,activity_title,level,name,format,starts_on,ends_on,entry_limit,source_evidence,recorded_by)
        VALUES ($1,'association','Soccer','varsity','Fixture championship','meet','2026-06-30','2026-07-02',10,'Synthetic evidence',$2)
        RETURNING id`, [ID.d1, uid("supt1")]);
      const { rows: [entry] } = await admin.query(`INSERT INTO athletic${suffix}_championship_entries
        (district_id,school_id,entered_by,confirmed_by,championship_id,${suffix ? "state_entry_id" : "registration_id"},
          qualification_basis,status,confirmed_at,confirmation_evidence,final_placement,placed_by,placed_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'confirmed',now(),'Synthetic evidence',1,$4,now()) RETURNING id`,
      [...scope, championship.id, qualifier, suffix ? "state_finish" : "automatic_bid"]);
      qualifier = entry.id;
    }
    await admin.query("COMMIT");
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const actor of ["supt1", "supt1b", "p1", "p2", "t1", "tp", "pa", "pb", "pu", "supt2", "vp1"]) {
      sessions[actor] = await login(server.base, idp, actor, { email_verified: true });
      assert.equal(sessions[actor].status, 303);
    }
  });

  after(async () => {
    await admin?.end();
    await server?.stop();
    await idp?.close();
    await db?.drop();
  });

  function assertNoStudents(value) {
    const serialized = JSON.stringify(value);
    for (const { id, display_name } of students) {
      assert.equal(serialized.includes(id), false);
      assert.equal(serialized.includes(display_name), false);
    }
  }

  it("counts teams, distinct current roster members, contests, coverage and placements with complementary suppression", async () => {
    const response = await get("supt1");
    assert.equal(response.status, 200, server.log());
    assert.equal(response.headers.get("cache-control"), "no-store");
    const { districtId, schools, districtTotal } = response.body.data;
    const home = {
      approvedTeamRegistrations: 1, participants: { count: 10, suppressed: false },
      contestsScheduled: 2, contestsVerified: 1, contestsCancelled: 1, forfeits: 1,
      contestsWithApprovedOfficials: 1, stateEntriesConfirmed: 1, statePlacements: 1,
      nationalEntriesConfirmed: 1, nationalPlacements: 1,
    };
    assert.equal(districtId, ID.d1);
    assert.deepEqual(schools, [{ schoolId: ID.s1, ...home }, {
      schoolId: ID.s2, approvedTeamRegistrations: 1, participants: hidden,
      contestsScheduled: 0, contestsVerified: 0, contestsCancelled: 0, forfeits: 0,
      contestsWithApprovedOfficials: 0, stateEntriesConfirmed: 0, statePlacements: 0,
      nationalEntriesConfirmed: 0, nationalPlacements: 0,
    }]);
    assert.deepEqual(districtTotal, { ...home, approvedTeamRegistrations: 2, participants: hidden });
    assertNoStudents(response.body);
    const all = await get("supt1", "?from=2025-07-01&to=2026-06-30");
    assert.equal(all.status, 200);
    assert.deepEqual(all.body.data.schools.find(s => s.schoolId === ID.s1).participants, { count: 10, suppressed: false });
    assert.deepEqual(all.body.data.schools.find(s => s.schoolId === ID.s2).participants, hidden);
    assert.deepEqual(all.body.data.districtTotal.participants, hidden);
    assert.equal(all.body.data.districtTotal.approvedTeamRegistrations, 4);
    const exact = await get("supt1", soccer.replace("Soccer", "soccer"));
    assert.equal(exact.status, 200);
    assert.equal(exact.body.data.districtTotal.approvedTeamRegistrations, 0);
    assert.deepEqual(exact.body.data.districtTotal.participants, hidden);
  });

  it("limits each authorized school actor to their own school and denies other roles and districts", async () => {
    for (const actor of ["p1", "p2", "t1", "vp1"]) {
      const ownSchool = actor === "p2" ? ID.s2 : ID.s1;
      const response = await get(actor);
      assert.equal(response.status, 200);
      assert.deepEqual(response.body.data.schools.map(school => school.schoolId), [ownSchool]);
      assert.equal(response.body.data.districtTotal, undefined);
      assert.deepEqual(response.body.data.schools[0].participants, actor === "p2" ? hidden : { count: 10, suppressed: false });
      assertNoStudents(response.body);
      assert.equal((await get(actor, soccer + "&schoolId=" + (actor === "p2" ? ID.s1 : ID.s2))).status, 403);
    }
    for (const actor of ["pa", "pu", "tp"]) assert.equal((await get(actor)).status, 403);
    assert.equal((await fetch(server.base + path + soccer)).status, 401);
    assert.equal((await get("supt1", soccer + "&schoolId=" + ID.sd2)).status, 403);
    assert.equal((await get("supt2", soccer + "&schoolId=" + ID.s1)).status, 403);
    const other = await get("supt2");
    assert.equal(other.status, 200);
    assert.deepEqual(other.body.data.schools.map(school => school.schoolId), [ID.sd2]);
    assert.equal(other.body.data.districtTotal.approvedTeamRegistrations, 1);
    await admin.query("UPDATE school_athletic_directors SET revoked_at=now(),revoked_by=$2 WHERE user_id=$1", [uid("t1"), uid("p1")]);
    assert.equal((await get("t1")).status, 403);
  });

  it("returns 400 for bad input and audits only actor, scope and safe filter metadata", async () => {
    for (const query of ["", "?from=2026-02-30&to=2026-03-02", soccer + "&sportTitle=Golf",
      soccer + "&districtId=" + ID.d2, soccer + "&schoolId=wrong", soccer + "&sportTitle%5B%5D=Golf"]) {
      assert.equal((await get("p1", query)).status, 400);
    }
    const response = await get("p1");
    assert.equal(response.status, 200);
    const { rows: audits } = await admin.query(`SELECT actor_user_id,district_id,resource_id,detail FROM audit_events
      WHERE resource_type='athletic_participation_report' AND action='request' AND request_id=$1`,
    [response.headers.get("x-request-id")]);
    assert.deepEqual(audits, [{
      actor_user_id: uid("p1"), district_id: ID.d1, resource_id: ID.s1,
      detail: JSON.stringify({ from: "2025-07-01", to: "2026-06-30",
        sportTitleHash: createHash("sha256").update("Soccer").digest("hex") }),
    }]);
    assertNoStudents(audits);
    const title = students[0].display_name;
    const unknown = await get("p1", "?schoolYear=2025-2026&sportTitle=" + encodeURIComponent(title));
    assert.equal(unknown.status, 200);
    assertNoStudents(unknown.body);
    const { rows: [event] } = await admin.query("SELECT detail FROM audit_events WHERE request_id=$1",
      [unknown.headers.get("x-request-id")]);
    assertNoStudents(event);
    assert.equal(server.log().includes(title), false);
  });

  it("requires active staff membership even for a previously used session", async () => {
    assert.equal((await get("vp1")).status, 200);
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [uid("vp1")]);
    const response = await get("vp1");
    assert.ok([401, 403].includes(response.status), response.status);
  });

  it("blocks sport and date differencing of a small roster cell", async () => {
    const school = ID.s1;
    const stamp = Date.now();
    const { rows: [wrestling] } = await admin.query(`INSERT INTO school_activities (district_id,school_id,kind,title,created_by)
      VALUES ($1,$2,'sport',$3,$4) RETURNING id`, [ID.d1, school, `Wrestling ${stamp}`, uid("p1")]);
    const { rows: [membership] } = await admin.query(`INSERT INTO school_association_memberships
      (district_id,school_id,association_ref,association_name,activity_scope,effective_from,effective_to,requested_by,
        status,approved_by,approved_at,approval_evidence)
      VALUES ($1,$2,$3,'Synthetic association',ARRAY[$4::text],'2020-01-01','2030-01-01',$5,
        'active',$6,now(),'Synthetic evidence') RETURNING id`,
    [ID.d1, school, `assoc-${stamp}`, wrestling.id, uid("p1"), uid("supt1b")]);
    await admin.query(`INSERT INTO athletic_team_registrations
      (district_id,school_id,activity_id,association_ref,membership_id,level,effective_from,effective_to,requested_by,
        status,approved_by,approved_at,approval_evidence)
      VALUES ($1,$2,$3,$4,$5,'varsity','2025-07-01','2026-06-30',$6,'approved',$7,now(),'Synthetic evidence')`,
    [ID.d1, school, wrestling.id, `assoc-${stamp}`, membership.id, uid("p1"), uid("supt1b")]);
    const wrestlers = students.filter(s => s.display_name.includes(ID.s1)).slice(0, 3).map(s => s.id);
    await admin.query(`INSERT INTO activity_roster_entries (district_id,school_id,activity_id,student_id,added_by,status)
      SELECT $1,$2,$3,id,$4,'active' FROM unnest($5::uuid[]) id`, [ID.d1, school, wrestling.id, uid("p1"), wrestlers]);

    const basketball = await get("supt1", soccer + "&schoolId=" + school);
    assert.equal(basketball.status, 200);
    assert.deepEqual(basketball.body.data.schools[0].participants, { count: 10, suppressed: false });

    const wrestle = await get("supt1", `?schoolYear=2025-2026&schoolId=${school}&sportTitle=${encodeURIComponent(`Wrestling ${stamp}`)}`);
    assert.equal(wrestle.status, 200);
    assert.deepEqual(wrestle.body.data.schools[0].participants, hidden);

    const allSports = await get("supt1", "?schoolYear=2025-2026&schoolId=" + school);
    assert.equal(allSports.status, 200);
    assert.deepEqual(allSports.body.data.schools[0].participants, hidden);

    const safeAll = await get("supt2", "?from=2025-07-01&to=2026-06-30&schoolId=" + ID.sd2);
    assert.equal(safeAll.status, 200);
    assert.deepEqual(safeAll.body.data.schools[0].participants, { count: 10, suppressed: false });
  });

  it("rate limits one account without consuming another account's allowance", async () => {
    for (let i = 0; i < 30; i++) assert.equal((await get("supt1b")).status, 200);
    assert.equal((await get("supt1b")).status, 429);
    assert.equal((await get("pb")).status, 403);
  });
});
