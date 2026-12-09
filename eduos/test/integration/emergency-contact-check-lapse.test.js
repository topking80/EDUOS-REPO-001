// SAFE-08 slice 2: every stored contact source lapses prior checks without
// changing append-only checks or storing contact data in the marker.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("SAFE-08 emergency contact check lapse", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {};
  const as = name => client(server.base, sessions[name]);
  const asRole = async ([role, user, school], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const P1 = ["principal", USERS.p1[0], ID.s1], P2 = ["principal", USERS.p2[0], ID.s2];
  const check = async student => as("p1")("POST", `/api/students/${student}/emergency-contact-checks/verify`, {});
  const status = async (who, student) => as(who)("GET", `/api/students/${student}/emergency-contact-checks`);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "supt2", "pa", "pb", "t1"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("lapses a check when a custody restriction expires without a row update", async t => {
    const recorded = await check(ID.alice);
    assert.equal(recorded.status, 201);
    // A restriction lasts through its last day in the school's time zone (db/205), so
    // "yesterday" is the school's yesterday. Pick a zone whose date differs from UTC's right
    // now, so the test fails if the lapse ever goes back to the database's UTC date.
    const tz = new Date().getUTCHours() >= 10 ? "Pacific/Kiritimati" : "Pacific/Pago_Pago";
    const originalTz = (await admin.query("SELECT timezone FROM schools WHERE id=$1", [ID.s1])).rows[0].timezone;
    t.after(() => admin.query("UPDATE schools SET timezone=$2 WHERE id=$1", [ID.s1, originalTz]));
    await admin.query("UPDATE schools SET timezone=$2 WHERE id=$1", [ID.s1, tz]);
    // Seed a pre-existing restriction without firing the marker trigger.
    await admin.query("ALTER TABLE student_custody_restrictions DISABLE TRIGGER emergency_contact_marker_custody");
    try {
      await admin.query(`INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by,ends_on)
        VALUES($1,$2,$3,$4,'court_order','Historical order on file',$5,(now() AT TIME ZONE $6)::date - 1)`,
        [ID.d1, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0], tz]);
    } finally {
      await admin.query("ALTER TABLE student_custody_restrictions ENABLE TRIGGER emergency_contact_marker_custody");
    }
    // Backdate the append-only check as owner to model a check before expiry.
    await admin.query("UPDATE emergency_contact_checks SET checked_at=(((now() AT TIME ZONE $2)::date - 2)::timestamp AT TIME ZONE $2) WHERE id=$1", [recorded.body.data.id, tz]);
    const lapsed = await status("p1", ID.alice);
    assert.equal(lapsed.status, 200);
    assert.equal(lapsed.body.data.staffVerifiedLapsed, true);
    assert.equal(lapsed.body.data.staffVerifiedCurrent, false);
    // Families cannot SELECT custody rows under RLS; the timestamp-only definer
    // must still surface the automatic expiry without exposing the restriction.
    const familyLapsed = await status("pa", ID.alice);
    assert.equal(familyLapsed.status, 200);
    assert.equal(familyLapsed.body.data.staffVerifiedLapsed, true);
    assert.equal(familyLapsed.body.data.contactsChangedAt, lapsed.body.data.contactsChangedAt);
    await admin.query("DELETE FROM student_custody_restrictions WHERE student_id=$1 AND restricted_user_id=$2", [ID.alice, USERS.pa[0]]);
  });

  // db/279: expiry is decided by the school's date and midnight, never UTC's. A zone whose date
  // differs from UTC's right now is chosen, so each branch fails if the UTC date comes back.
  it("decides a custody restriction's expiry by the school's date, not UTC's", async t => {
    const ahead = new Date().getUTCHours() >= 10;
    const tz = ahead ? "Pacific/Kiritimati" : "Pacific/Pago_Pago";
    const originalTz = (await admin.query("SELECT timezone FROM schools WHERE id=$1", [ID.s1])).rows[0].timezone;
    t.after(() => admin.query("UPDATE schools SET timezone=$2 WHERE id=$1", [ID.s1, originalTz]));
    await admin.query("UPDATE schools SET timezone=$2 WHERE id=$1", [ID.s1, tz]);
    assert.equal((await check(ID.alice)).status, 201);
    // Age the marker so only a restriction's expiry can lapse the check.
    await admin.query("UPDATE emergency_contact_change_markers SET contacts_changed_at = now() - interval '10 days' WHERE student_id=$1", [ID.alice]);
    // ends_on: the school's yesterday (ahead of UTC: expired for the school, still "today" in UTC) or the
    // school's today (behind UTC: still in force for the school, already "yesterday" in UTC).
    // checked_at: before the school's midnight (ahead) or before UTC's midnight (behind).
    const endsOn = ahead ? "(now() AT TIME ZONE $2)::date - 1" : "(now() AT TIME ZONE $2)::date";
    const checkedAt = ahead ? "(((now() AT TIME ZONE $2)::date - 2)::timestamp AT TIME ZONE $2)" : "((((now() AT TIME ZONE 'UTC')::date - 1)::timestamp + interval '12 hours') AT TIME ZONE 'UTC')";
    await admin.query("ALTER TABLE student_custody_restrictions DISABLE TRIGGER emergency_contact_marker_custody");
    try {
      await admin.query(`INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by,ends_on)
        VALUES($1,$3,$4,$5,'court_order','Order on file',$6,${endsOn})`, [ID.d1, tz, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0]]);
    } finally {
      await admin.query("ALTER TABLE student_custody_restrictions ENABLE TRIGGER emergency_contact_marker_custody");
    }
    await admin.query(`UPDATE emergency_contact_checks SET checked_at=${checkedAt} WHERE student_id=$1`, ahead ? [ID.alice, tz] : [ID.alice]);
    const r = await status("p1", ID.alice);
    assert.equal(r.status, 200);
    assert.equal(r.body.data.staffVerifiedLapsed, ahead, ahead ? "expired for the school: the check lapses" : "still in force for the school: the check stays current");
    assert.equal(r.body.data.staffVerifiedCurrent, !ahead);
    await admin.query("DELETE FROM student_custody_restrictions WHERE student_id=$1 AND restricted_user_id=$2", [ID.alice, USERS.pa[0]]);
  });

  it("lapses checks for every contact source and a later check is current", async () => {
    const changes = [
      ["guardian link", () => admin.query("UPDATE student_user_links SET status='disabled' WHERE student_id=$1 AND user_id=$2 AND relationship='parent'", [ID.alice, USERS.pa[0]])],
      ["guardian link reactivation", () => admin.query("UPDATE student_user_links SET status='active' WHERE student_id=$1 AND user_id=$2 AND relationship='parent'", [ID.alice, USERS.pa[0]])],
      ["guardian display name", () => admin.query("UPDATE users SET display_name='Parent A Updated' WHERE id=$1", [USERS.pa[0]])],
      ["verified guardian phone", () => admin.query("INSERT INTO user_preferences(user_id,district_id,phone_e164,phone_verified_at) VALUES($1,$2,'+14155550123',clock_timestamp())", [USERS.pa[0], ID.d1])],
      ["verified guardian phone update", () => admin.query("UPDATE user_preferences SET phone_e164='+14155550124',phone_verified_at=clock_timestamp() WHERE user_id=$1 AND district_id=$2", [USERS.pa[0], ID.d1])],
      ["verified guardian phone removal", () => admin.query("DELETE FROM user_preferences WHERE user_id=$1 AND district_id=$2", [USERS.pa[0], ID.d1])],
      ["pickup adult insertion", () => admin.query("INSERT INTO pickup_adults(district_id,school_id,student_id,full_name,relationship,kind,status,requested_by,decided_by,decided_at) VALUES($1,$2,$3,'Pickup Adult','Aunt','authorized','approved',$4,$4,clock_timestamp())", [ID.d1, ID.s1, ID.alice, USERS.p1[0]])],
      ["pickup adult update", () => admin.query("UPDATE pickup_adults SET full_name='Pickup Adult Updated' WHERE student_id=$1", [ID.alice])],
      ["pickup adult removal", () => admin.query("DELETE FROM pickup_adults WHERE student_id=$1", [ID.alice])],
      ["pickup restriction", () => admin.query("INSERT INTO pickup_restrictions(district_id,school_id,student_id,kind,person_name,detail,created_by) VALUES($1,$2,$3,'do_not_release','Restricted Person','Court direction recorded', $4)", [ID.d1, ID.s1, ID.alice, USERS.p1[0]])],
      ["pickup restriction lift", () => admin.query("UPDATE pickup_restrictions SET status='lifted',lifted_by=$2,lifted_at=clock_timestamp() WHERE student_id=$1", [ID.alice, USERS.p1[0]])],
      ["pickup restriction removal", () => admin.query("DELETE FROM pickup_restrictions WHERE student_id=$1", [ID.alice])],
      ["student custody restriction", () => admin.query("INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by) VALUES($1,$2,$3,$4,'court_order','Order on file',$5)", [ID.d1, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0]])],
      ["custody restriction lift", () => admin.query("UPDATE student_custody_restrictions SET lifted_at=clock_timestamp(),lifted_by=$2,lift_note='Order has ended' WHERE student_id=$1 AND lifted_at IS NULL", [ID.alice, USERS.p1[0]])],
      ["custody restriction removal", () => admin.query("DELETE FROM student_custody_restrictions WHERE student_id=$1", [ID.alice])],
      ["guardian link removal", () => admin.query("DELETE FROM student_user_links WHERE student_id=$1 AND user_id=$2 AND relationship='parent'", [ID.alice, USERS.pa[0]])]
    ];
    for (const [label, change] of changes) {
      const recorded = await check(ID.alice);
      assert.equal(recorded.status, 201, `${label}: new check`);
      assert.equal((await status("p1", ID.alice)).body.data.staffVerifiedCurrent, true, `${label}: current before change`);
      await change();
      const lapsed = await status("p1", ID.alice);
      assert.equal(lapsed.status, 200, `${label}: readable`);
      assert.equal(lapsed.body.data.staffVerifiedLapsed, true, `${label}: old check lapses (${JSON.stringify(lapsed.body.data)})`);
      assert.ok(lapsed.body.data.contactsChangedAt, `${label}: timestamp returned`);
      assert.ok(lapsed.body.data.contactsChangedAt >= recorded.body.data.checkedAt, `${label}: marker timestamp follows check`);
      const renewed = await check(ID.alice);
      assert.equal(renewed.status, 201, `${label}: check after change`);
      assert.equal((await status("p1", ID.alice)).body.data.staffVerifiedCurrent, true, `${label}: later check is current`);
    }
    const response = await status("p1", ID.alice);
    assert.deepEqual(Object.keys(response.body.data).sort(), ["contactsChangedAt", "familyConfirmed", "familyConfirmedCurrent", "familyConfirmedLapsed", "staffVerified", "staffVerifiedCurrent", "staffVerifiedLapsed"].sort());
    assert.equal(response.body.data.familyConfirmed, null);
    assert.equal(response.body.data.familyConfirmedCurrent, false);
    assert.equal(response.body.data.familyConfirmedLapsed, false);
  });

  it("keeps unrelated families, schools and districts current", async () => {
    assert.equal((await as("pb")("POST", `/api/students/${ID.bob}/emergency-contact-checks/confirm`, {})).status, 201);
    assert.equal((await as("p2")("POST", `/api/students/${ID.carol}/emergency-contact-checks/verify`, {})).status, 201);
    assert.equal((await as("supt2")("POST", `/api/students/${ID.xavier}/emergency-contact-checks/verify`, {})).status, 201);
    await admin.query("UPDATE users SET display_name='Parent A Final' WHERE id=$1", [USERS.pa[0]]);
    assert.equal((await status("pb", ID.bob)).body.data.familyConfirmedCurrent, true, "another family's contact change does not lapse Bob");
    assert.equal((await status("p2", ID.carol)).body.data.staffVerifiedCurrent, true, "another school's check stays current");
    assert.equal((await as("supt2")("GET", `/api/students/${ID.xavier}/emergency-contact-checks`)).body.data.staffVerifiedCurrent, true, "another district's check stays current");
    assert.equal((await status("pb", ID.alice)).status, 404, "another family cannot read Alice's status");
    assert.equal((await status("p2", ID.alice)).status, 404, "another school's leader cannot read status");
    assert.ok([403,404].includes((await status("t1", ID.alice)).status), "teacher cannot read status");
    assert.equal((await as("supt2")("GET", `/api/students/${ID.alice}/emergency-contact-checks`)).status, 404, "another district cannot read status");
  });

  it("runtime SQL cannot forge or rewind the marker", async () => {
    for (const value of ["2000-01-01T00:00:00Z", "2999-01-01T00:00:00Z"]) {
      await assert.rejects(asRole(P1, "UPDATE emergency_contact_change_markers SET contacts_changed_at=$2 WHERE student_id=$1", [ID.alice, value]), e => e.code === "42501", `cannot set marker to ${value}`);
    }
    await assert.rejects(asRole(P1, "INSERT INTO emergency_contact_change_markers(district_id,school_id,student_id,contacts_changed_at) VALUES($1,$2,$3,clock_timestamp())", [ID.d1, ID.s1, ID.alice]), e => e.code === "42501");
    await assert.rejects(asRole(P1, "DELETE FROM emergency_contact_change_markers WHERE student_id=$1", [ID.alice]), e => e.code === "42501");
    assert.equal((await asRole(P1, "SELECT contacts_changed_at FROM emergency_contact_change_markers WHERE student_id=$1", [ID.alice])).rowCount, 1);
    // Reads as the runtime role: another school's leader, a teacher and another family see no marker.
    const marker = "SELECT 1 FROM emergency_contact_change_markers WHERE student_id=$1";
    for (const [label, who] of [["other school", P2], ["teacher", ["teacher", USERS.t1[0], ID.s1]], ["other family", ["parent", USERS.pb[0], null]]]) {
      assert.equal((await asRole(who, marker, [ID.alice])).rowCount, 0, `${label} cannot read the marker`);
    }
    // Another district's superintendent, in their own district context, sees nothing of district 1.
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','superintendent',true)", [ID.d2, USERS.supt2[0]]);
      assert.equal((await appDb.query(marker, [ID.alice])).rowCount, 0, "other district cannot read the marker");
    } finally { await appDb.query("ROLLBACK"); }
  });
});
