// TRN-06 slice 2 acceptance (docs/TRN-06-TRANSPORTATION-ELIGIBILITY-REQUIREMENTS.md sections 7 to 9, the
// home-address lines): the linked guardian, the principal or vice principal at the learner's school and the
// superintendent give, change and read the address; replacing deletes the old row; leaving the school or
// records deletion removes it; nobody else reads or writes it, in the API or direct SQL; and it never reaches
// the driver's manifest, the records export, an audit event or a notice. Against real PostgreSQL as the runtime role.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const DRIVER = "a0000000-0000-4000-8000-0000000006a2";
const RESTRICTED = "a0000000-0000-4000-8000-0000000006a3";
const ERIN = "b0000000-0000-4000-8000-0000000006e1";
const EXTRA = { "trn06a-counselor": "counselor", "trn06a-nurse": "nurse", "trn06a-secretary": "school_secretary", "trn06a-cos": "chief_of_staff", "trn06a-it": "it_admin" };
const HOME = { street: "12 Elm Street", unit: "Apt 4", city: "Hilltop", postalCode: "05001" };
const MOVED = { street: "77 Birch Lane", city: "Hilltop", postalCode: "05002" };

describe("TRN-06 slice 2: the learner's home address, a closed record", { skip }, () => {
  let db, idp, server, admin, appDb, route, stop;
  const s = {};
  const as = name => client(server.base, s[name]);
  const put = (name, student, body) => as(name)("PUT", `/api/transport/eligibility/students/${student}/home-address`, body);
  const get = (name, student) => as(name)("GET", `/api/transport/eligibility/students/${student}/home-address`);
  const stored = async student => (await admin.query("SELECT street,unit,city,postal_code FROM transport_home_addresses WHERE student_id=$1", [student])).rows;
  const allRows = async () => (await admin.query("SELECT count(*)::int AS n FROM transport_home_addresses")).rows[0].n;
  const asRole = async (role, user, school, sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true),set_config('app.membership_role',$3,true)", [ID.d1, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const purge = async student => {
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT set_config('app.district_id',$1,true)", [ID.d1]);
      await admin.query("SELECT eduos_purge_student_body($1,true)", [student]);
      await admin.query("COMMIT");
    } catch (e) { await admin.query("ROLLBACK"); throw e; }
  };
  const code = c => e => [c].flat().includes(e.code);
  // Section 7: everyone but the guardian, the school's managers and the superintendent.
  const OUTSIDERS = ["t1", "pu", "pb", "restricted", "driver", "p2", "supt2", ...Object.keys(EXTRA)];

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [id, sub, role] of [[DRIVER, "trn06a-driver", "driver"], [RESTRICTED, "trn06a-restricted", "parent"]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$3,$3,$3||'@test.invalid')", [id, idp.issuer, sub]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,$4,true)", [id, ID.d1, ID.s1, role]);
    }
    // A second guardian of Alice under a court order. The district's custody scope stays at its default (off):
    // the address is closed to them anyway.
    await admin.query("INSERT INTO student_user_links(district_id,user_id,student_id,relationship) VALUES($1,$2,$3,'guardian')", [ID.d1, RESTRICTED, ID.alice]);
    await admin.query("INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by) VALUES($1,$2,$3,$4,'court_order','Order on file',$5)",
      [ID.d1, ID.s1, ID.alice, RESTRICTED, USERS.p1[0]]);
    for (const [sub, role] of Object.entries(EXTRA)) {
      const id = (await admin.query("INSERT INTO users(oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$2,$2||'@d1.test') RETURNING id", [idp.issuer, sub])).rows[0].id;
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,$4,true)", [id, ID.d1, ["chief_of_staff", "it_admin"].includes(role) ? null : ID.s1, role]);
    }
    await admin.query("INSERT INTO students(id,district_id,school_id,local_student_number,display_name,grade_level) VALUES($1,$2,$3,'S1-TRN6-E','Erin E','4')", [ERIN, ID.d1, ID.s1]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "p1", "p2", "vp1", "t1", "pa", "pb", "pu"]) s[name] = await login(server.base, idp, name, { email_verified: true });
    s.driver = await login(server.base, idp, "trn06a-driver", { email: "trn06a-driver@test.invalid", email_verified: true });
    s.restricted = await login(server.base, idp, "trn06a-restricted", { email: "trn06a-restricted@test.invalid", email_verified: true });
    for (const sub of Object.keys(EXTRA)) s[sub] = await login(server.base, idp, sub, { email: `${sub}@d1.test`, email_verified: true });
    const r1 = await as("p1")("POST", "/api/transport/routes", { name: "TRN-06 slice 2 route", busLabel: "Bus 8", direction: "am", driverUserId: DRIVER, stops: [{ name: "Oak Stop" }] });
    assert.equal(r1.status, 201, JSON.stringify(r1.body)); route = r1.body.data.id;
    stop = (await admin.query("SELECT id FROM transport_stops WHERE route_id=$1", [route])).rows[0].id;
    assert.equal((await as("p1")("POST", `/api/transport/routes/${route}/riders`, { studentId: ID.alice, stopId: stop })).status, 201);
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("the guardian gives the address and reads it; the school's managers and the superintendent read it", async () => {
    const none = await get("pa", ID.alice);
    assert.deepEqual([none.status, none.body.data], [200, { studentId: ID.alice, address: null }]);
    const given = await put("pa", ID.alice, { ...HOME, street: " 12 Elm Street " });
    assert.equal(given.status, 200, JSON.stringify(given.body));
    assert.deepEqual(given.body.data, { studentId: ID.alice, address: HOME, replaced: false });
    assert.equal(given.headers.get("cache-control"), "no-store");
    for (const name of ["pa", "p1", "vp1", "supt1"]) {
      const r = await get(name, ID.alice);
      assert.equal(r.status, 200, name);
      assert.deepEqual({ ...r.body.data.address, givenAt: undefined }, { ...HOME, givenAt: undefined }, name);
      assert.ok(r.body.data.address.givenAt, name);
      assert.equal(r.headers.get("cache-control"), "no-store");
    }
    assert.deepEqual(await stored(ID.alice), [{ street: "12 Elm Street", unit: "Apt 4", city: "Hilltop", postal_code: "05001" }]);
  });

  it("changing it deletes the old row at once: one current address per learner", async () => {
    const changed = await put("vp1", ID.alice, MOVED);
    assert.deepEqual([changed.status, changed.body.data.replaced], [200, true], JSON.stringify(changed.body));
    assert.deepEqual(await stored(ID.alice), [{ street: "77 Birch Lane", unit: null, city: "Hilltop", postal_code: "05002" }]);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM transport_home_addresses WHERE street='12 Elm Street'")).rows[0].n, 0, "the old address is gone");
    assert.equal((await get("pa", ID.alice)).body.data.address.street, "77 Birch Lane", "the guardian sees the change");
    // The superintendent gives one for any school; a principal for a learner of their own school.
    assert.equal((await put("supt1", ID.carol, HOME)).status, 200);
    assert.equal((await put("p2", ID.carol, MOVED)).body.data.replaced, true);
    assert.equal((await put("pb", ID.bob, HOME)).status, 200, "Bob's own guardian");
    // Two saves at once: both answer, one row is left.
    const [a, b] = await Promise.all([put("pa", ID.alice, HOME), put("p1", ID.alice, MOVED)]);
    assert.deepEqual([a.status, b.status], [200, 200]);
    assert.equal((await stored(ID.alice)).length, 1);
    assert.equal((await put("pa", ID.alice, HOME)).status, 200);
  });

  it("refuses bad input with invalid_address, without CSRF, and stores nothing", async () => {
    const before = await stored(ID.alice);
    for (const body of [{}, { ...HOME, street: "" }, { ...HOME, street: "x".repeat(121) }, { ...HOME, street: "12 Elm\nStreet" },
      { ...HOME, city: "Hill\u0007top" }, { ...HOME, street: "<img src=x>" }, { ...HOME, postalCode: "0" },
      { ...HOME, lat: 40.1, lng: -75.2 }, { ...HOME, latitude: 40.1, longitude: -75.2 }]) {
      const r = await put("pa", ID.alice, body);
      assert.deepEqual([r.status, r.body.error], [400, "invalid_address"], JSON.stringify(body));
    }
    assert.equal((await put("pa", "not-a-uuid", HOME)).status, 400);
    const noCsrf = await fetch(`${server.base}/api/transport/eligibility/students/${ID.alice}/home-address`,
      { method: "PUT", headers: { cookie: s.pa.cookie, "content-type": "application/json" }, body: JSON.stringify(MOVED) });
    assert.equal(noCsrf.status, 403);
    assert.deepEqual(await stored(ID.alice), before);
  });

  it("nobody else reads or writes it: teacher, driver, learner, another child's guardian, a restricted guardian, another school or district, other staff", async () => {
    const count = await allRows(), before = await stored(ID.alice);
    for (const name of OUTSIDERS) {
      const r = await get(name, ID.alice);
      assert.equal(r.status, 404, name);
      assert.ok(!JSON.stringify(r.body).includes("Elm"), name);
      assert.equal((await put(name, ID.alice, MOVED)).status, 404, name);
    }
    assert.equal((await get("pa", ID.bob)).status, 404, "a guardian reads nothing for another child");
    assert.equal((await put("pa", ID.bob, MOVED)).status, 404);
    assert.equal((await get("p1", ID.carol)).status, 404, "a principal reads nothing at another school");
    assert.equal((await put("p1", ID.carol, MOVED)).status, 404);
    assert.equal((await get("supt1", ID.xavier)).status, 404, "nor the superintendent in another district");
    assert.equal(await allRows(), count);
    assert.deepEqual(await stored(ID.alice), before);
  });

  it("direct SQL as the runtime role: no table access at all, and the definers give outsiders nothing", async () => {
    for (const [role, user, school] of [["principal", USERS.p1[0], ID.s1], ["superintendent", USERS.supt1[0], null], ["parent", USERS.pa[0], ID.s1], ["teacher", USERS.t1[0], ID.s1]]) {
      await assert.rejects(asRole(role, user, school, "SELECT * FROM transport_home_addresses"), code("42501"), role);
      await assert.rejects(asRole(role, user, school, "INSERT INTO transport_home_addresses(district_id,school_id,student_id,street,city,postal_code,given_by) VALUES($1,$2,$3,'1 A St','B','05001',$4)",
        [ID.d1, ID.s1, ID.alice, user]), code("42501"), role);
      await assert.rejects(asRole(role, user, school, "UPDATE transport_home_addresses SET street='1 A St'"), code("42501"), role);
      await assert.rejects(asRole(role, user, school, "DELETE FROM transport_home_addresses"), code("42501"), role);
    }
    const nobody = [["teacher", USERS.t1[0], ID.s1], ["driver", DRIVER, ID.s1], ["pupil", USERS.pu[0], ID.s1], ["parent", USERS.pb[0], ID.s1],
      ["parent", RESTRICTED, ID.s1], ["counselor", USERS.t1[0], ID.s1], ["nurse", USERS.t1[0], ID.s1], ["school_secretary", USERS.t1[0], ID.s1],
      ["chief_of_staff", USERS.t1[0], null], ["it_admin", USERS.t1[0], null], ["principal", USERS.p2[0], ID.s2], ["vice_principal", USERS.vp1[0], ID.s1],
      ["volunteer", USERS.t1[0], ID.s1], ["athletic_trainer", USERS.t1[0], ID.s1], ["sro", USERS.t1[0], ID.s1]];
    for (const [role, user, school] of nobody) {
      assert.equal((await asRole(role, user, school, "SELECT * FROM eduos_trn_addr_get($1)", [ID.alice])).rowCount, 0, `${role} ${user}`);
      assert.equal((await asRole(role, user, school, "SELECT eduos_trn_addr_set($1,'1 A St',NULL,'B','05001') AS n", [ID.alice])).rows[0].n, null, `${role} ${user}`);
    }
    assert.equal((await asRole("parent", USERS.pa[0], ID.s1, "SELECT * FROM eduos_trn_addr_get($1)", [ID.alice])).rows[0].street, "12 Elm Street", "the guardian's own read");
    // Another district's context sees nothing of this one.
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','superintendent',true)", [ID.d2, USERS.supt2[0]]);
      assert.equal((await appDb.query("SELECT * FROM eduos_trn_addr_get($1)", [ID.alice])).rowCount, 0);
    } finally { await appDb.query("ROLLBACK"); }
    for (const fn of ["eduos_trn_addr_school($1)", "eduos_trn_addr_on_leave()"])
      await assert.rejects(asRole("principal", USERS.p1[0], ID.s1, `SELECT ${fn}`, fn.includes("$1") ? [ID.alice] : []), code("42501"), fn);
    // The runtime role still can't delete outside the definer.
    assert.equal((await stored(ID.alice)).length, 1);
  });

  it("never reaches the driver's manifest, the records export, an audit event or a notice", async () => {
    const r = await as("driver")("GET", "/api/transport/today");
    assert.equal(r.status, 200);
    const riders = r.body.data.routes.flatMap(x => x.stops.flatMap(st => st.riders || []));
    assert.ok(riders.some(x => x.studentId === ID.alice));
    for (const rider of riders) assert.deepEqual(Object.keys(rider).sort(), ["at", "grade", "name", "photo", "status", "studentId"]);
    assert.ok(!/Elm|Birch|05001|05002|address/i.test(JSON.stringify(r.body)));
    for (const officer of ["p1", "supt1"]) {
      const exp = await as(officer)("POST", `/api/students/${ID.alice}/records-export`);
      assert.equal(exp.status, 200, JSON.stringify(exp.body).slice(0, 200));
      const record = exp.body.data ?? exp.body;
      assert.ok(!/Elm|Birch|05001|05002/.test(JSON.stringify(record)), `${officer}: no address in the export`);
      assert.ok(!("transport_home_addresses" in (record.otherRecords || {})));
      assert.ok(!(record.notReadableByYourRole || []).includes("transport_home_addresses"), "left out, not listed as unreadable");
    }
    const audit = (await admin.query("SELECT action,detail FROM audit_events WHERE resource_type='transport_home_address'")).rows;
    assert.ok(audit.some(a => a.action === "read") && audit.some(a => a.action === "create") && audit.some(a => a.action === "update"));
    const leaks = /Elm|Birch|Hilltop|Apt 4|05001|05002/;
    assert.ok(audit.every(a => !leaks.test(a.detail ?? "")), "IDs and counts only");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM audit_events WHERE detail ~ $1", [leaks.source])).rows[0].n, 0, "in no audit event at all");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM notification_outbox WHERE row_to_json(notification_outbox)::text ~ $1", [leaks.source])).rows[0].n, 0, "in no notice");
  });

  it("leaving the school or records deletion removes it", async () => {
    assert.equal((await put("p1", ERIN, HOME)).status, 200);
    assert.equal((await stored(ERIN)).length, 1);
    await admin.query("UPDATE students SET grade_level='5' WHERE id=$1", [ERIN]);
    assert.equal((await stored(ERIN)).length, 1, "another change keeps it");
    await admin.query("UPDATE students SET school_id=$2 WHERE id=$1", [ERIN, ID.s2]);
    assert.equal((await stored(ERIN)).length, 0, "gone when the learner's school changes");
    assert.equal((await get("p2", ERIN)).body.data.address, null, "the new school starts with none");
    assert.equal((await put("p2", ERIN, MOVED)).status, 200);
    await admin.query("UPDATE students SET records_deleted_at=now() WHERE id=$1", [ERIN]);
    assert.equal((await stored(ERIN)).length, 0, "gone when the records are marked deleted");
    assert.equal((await get("p2", ERIN)).status, 404);
    // The records purge removes it (db/203's sweep).
    assert.equal((await stored(ID.bob)).length, 1);
    await purge(ID.bob);
    assert.equal((await stored(ID.bob)).length, 0);
  });
});
