// TRN-06 slice 1 acceptance (docs/TRN-06-TRANSPORTATION-ELIGIBILITY-REQUIREMENTS.md section 8, server lines):
// the superintendent sets the district's rules; the principal or vice principal at the learner's school, or the
// superintendent, records append-only decisions; putting a learner on a route warns or refuses per the setting;
// the "riding without current eligibility" list; nobody else reads or writes anything, in the API or direct SQL;
// and a decision never assigns or revokes a rider. Against real PostgreSQL as the runtime role.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const DRIVER = "a0000000-0000-4000-8000-0000000006a1";
const DANA = "b0000000-0000-4000-8000-0000000006d1";
const EXTRA = { "trn06-counselor": "counselor", "trn06-nurse": "nurse", "trn06-secretary": "school_secretary", "trn06-cos": "chief_of_staff", "trn06-it": "it_admin" };
const RULES = { distanceLimits: { K: 1.5, "1": 1.5, "2": 1.5, "3": 1.5, "4": 1.5, "5": 1.5 }, hazards: ["Route 9"], programs: ["Career Center"], courtesyAllowed: false, riderCheck: "warn" };

describe("TRN-06 slice 1: bus eligibility rules and decisions", { skip }, () => {
  let db, idp, server, admin, appDb, route, stop, s2Route, s2Stop, year, nextYear, lastYear;
  const s = {};
  const as = name => client(server.base, s[name]);
  const decide = (name, student, body) => as(name)("POST", `/api/transport/eligibility/students/${student}/decisions`, body);
  const decisions = (name, student) => as(name)("GET", `/api/transport/eligibility/students/${student}/decisions`);
  const assign = (name, routeId, studentId, stopId) => as(name)("POST", `/api/transport/routes/${routeId}/riders`, { studentId, stopId });
  const riderRows = async () => (await admin.query("SELECT count(*)::int AS n FROM transport_rider_assignments WHERE revoked_at IS NULL")).rows[0].n;
  const decisionRows = async () => (await admin.query("SELECT count(*)::int AS n FROM transport_eligibility_decisions")).rows[0].n;
  const asRole = async (role, user, school, sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true),set_config('app.membership_role',$3,true)", [ID.d1, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const code = c => e => [c].flat().includes(e.code);
  const OUTSIDERS = ["t1", "pa", "pu", "driver", ...Object.keys(EXTRA)];

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'trn06-driver','Driver Six','trn06-driver@test.invalid')", [DRIVER, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)", [DRIVER, ID.d1, ID.s1]);
    for (const [sub, role] of Object.entries(EXTRA)) {
      const id = (await admin.query("INSERT INTO users(oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$2,$2||'@d1.test') RETURNING id", [idp.issuer, sub])).rows[0].id;
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,$4,true)", [id, ID.d1, ["chief_of_staff", "it_admin"].includes(role) ? null : ID.s1, role]);
    }
    await admin.query("INSERT INTO students(id,district_id,school_id,local_student_number,display_name,grade_level) VALUES($1,$2,$3,'S1-TRN6-D','Dana D','2')", [DANA, ID.d1, ID.s1]);
    ({ year, next: nextYear, last: lastYear } = (await admin.query(`SELECT eduos_school_year(t) AS year, eduos_school_year((t + interval '1 year')::date) AS next,
      eduos_school_year((t - interval '1 year')::date) AS last FROM eduos_school_today($1) t`, [ID.s1])).rows[0]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "p1", "p2", "vp1", "t1", "pa", "pu"]) s[name] = await login(server.base, idp, name, { email_verified: true });
    s.driver = await login(server.base, idp, "trn06-driver", { email: "trn06-driver@test.invalid", email_verified: true });
    for (const sub of Object.keys(EXTRA)) s[sub] = await login(server.base, idp, sub, { email: `${sub}@d1.test`, email_verified: true });
    const r1 = await as("p1")("POST", "/api/transport/routes", { name: "TRN-06 route", busLabel: "Bus 6", direction: "am", driverUserId: DRIVER, stops: [{ name: "Elm Stop" }] });
    assert.equal(r1.status, 201, JSON.stringify(r1.body)); route = r1.body.data.id;
    stop = (await admin.query("SELECT id FROM transport_stops WHERE route_id=$1", [route])).rows[0].id;
    const r2 = await as("p2")("POST", "/api/transport/routes", { name: "TRN-06 S2 route", busLabel: "Bus 7", direction: "am", stops: [{ name: "Ash Stop" }] });
    s2Route = r2.body.data.id; s2Stop = (await admin.query("SELECT id FROM transport_stops WHERE route_id=$1", [s2Route])).rows[0].id;
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("a district without rules starts on warn with courtesy riders off; only the superintendent sets the rules", async () => {
    const start = await as("p1")("GET", "/api/transport/eligibility/rules");
    assert.equal(start.status, 200);
    assert.deepEqual({ ...start.body.data, updatedAt: undefined }, { distanceLimits: {}, hazards: [], programs: [], courtesyAllowed: false, riderCheck: "warn", updatedAt: undefined });
    for (const name of ["p1", "vp1", ...OUTSIDERS]) assert.equal((await as(name)("PUT", "/api/transport/eligibility/rules", RULES)).status, 404, name);
    for (const name of OUTSIDERS) assert.equal((await as(name)("GET", "/api/transport/eligibility/rules")).status, 404, name);
    assert.equal((await as("supt1")("PUT", "/api/transport/eligibility/rules", { ...RULES, lat: 1 })).body.error, "invalid_rules");
    const noCsrf = await fetch(`${server.base}/api/transport/eligibility/rules`, { method: "PUT", headers: { cookie: s.supt1.cookie, "content-type": "application/json" }, body: JSON.stringify(RULES) });
    assert.equal(noCsrf.status, 403);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM transport_eligibility_rules")).rows[0].n, 0);
    const saved = await as("supt1")("PUT", "/api/transport/eligibility/rules", RULES);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal((await as("supt1")("PUT", "/api/transport/eligibility/rules", RULES)).status, 200, "saved again: an update");
    assert.deepEqual((await as("vp1")("GET", "/api/transport/eligibility/rules")).body.data.hazards, ["Route 9"]);
    assert.deepEqual((await as("supt2")("GET", "/api/transport/eligibility/rules")).body.data.hazards, [], "another district's rules are its own");
    const audit = (await admin.query("SELECT detail FROM audit_events WHERE resource_type='transport_eligibility_rules'")).rows;
    assert.ok(audit.length === 2 && audit.every(a => !/Route 9|Career/.test(a.detail)), "counts only");
  });

  it("the principal records an eligible decision for a grade 3 learner, kept with who and when", async () => {
    const r = await decide("p1", ID.alice, { schoolYear: year, outcome: "eligible", basis: "distance", distanceMiles: 2.1 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const read = await decisions("p1", ID.alice);
    assert.equal(read.status, 200);
    assert.equal(read.body.data.eligibleNow, true);
    assert.deepEqual([read.body.data.current.basis, read.body.data.current.distanceMiles, read.body.data.current.decidedBy], ["distance", 2.1, "Principal S1"]);
    assert.ok(read.body.data.current.decidedAt);
    assert.equal((await decisions("supt1", ID.alice)).body.data.decisions.length, 1, "the superintendent reads any school");
    // The vice principal and superintendent record too, for this year or the next.
    assert.equal((await decide("vp1", ID.bob, { schoolYear: nextYear, outcome: "eligible", basis: "hazard", name: "Route 9" })).status, 201);
    assert.equal((await decide("supt1", ID.carol, { schoolYear: year, outcome: "eligible", basis: "program", name: "Career Center" })).status, 201);
    const audit = (await admin.query("SELECT detail FROM audit_events WHERE resource_type LIKE 'transport_eligibility_decision%'")).rows;
    assert.ok(audit.every(a => !/2\.1|distance|hazard|program|Route 9|Career|eligible/.test(a.detail ?? "")), "IDs, year and counts only");
  });

  it("refuses a basis the district's rules don't allow, and bad input", async () => {
    const refuse = async (body, error, student = ID.alice, status = 422) => {
      const r = await decide("p1", student, body);
      assert.deepEqual([r.status, r.body.error], [status, error], JSON.stringify(body));
    };
    await refuse({ schoolYear: year, outcome: "eligible", basis: "hazard", name: "Route 66" }, "basis_not_listed");
    await refuse({ schoolYear: year, outcome: "eligible", basis: "program", name: "Route 9" }, "basis_not_listed");
    await refuse({ schoolYear: year, outcome: "eligible", basis: "courtesy" }, "courtesy_not_allowed");
    await refuse({ schoolYear: year, outcome: "eligible", basis: "distance", distanceMiles: 1.5 }, "distance_within_limit");
    await admin.query("UPDATE students SET grade_level='9' WHERE id=$1", [DANA]);
    await refuse({ schoolYear: year, outcome: "eligible", basis: "distance", distanceMiles: 3 }, "no_limit_for_grade", DANA);
    await admin.query("UPDATE students SET grade_level='2' WHERE id=$1", [DANA]);
    await refuse({ schoolYear: lastYear, outcome: "not_eligible" }, "invalid_school_year");
    await refuse({ schoolYear: year, outcome: "eligible", basis: "distance", distanceMiles: 101 }, "invalid_distance", ID.alice, 400);
    await refuse({ schoolYear: year, outcome: "eligible", basis: "distance", distanceMiles: 3, lat: 40.1, lng: -75.2 }, "invalid_decision", ID.alice, 400);
    await refuse({ schoolYear: year, outcome: "eligible" }, "invalid_decision", ID.alice, 400);
    const noCsrf = await fetch(`${server.base}/api/transport/eligibility/students/${ID.alice}/decisions`, { method: "POST", headers: { cookie: s.p1.cookie, "content-type": "application/json" }, body: JSON.stringify({ schoolYear: year, outcome: "not_eligible" }) });
    assert.equal(noCsrf.status, 403);
    // Courtesy once the superintendent turns it on.
    await as("supt1")("PUT", "/api/transport/eligibility/rules", { ...RULES, courtesyAllowed: true });
    assert.equal((await decide("p1", DANA, { schoolYear: nextYear, outcome: "eligible", basis: "courtesy" })).status, 201);
    await as("supt1")("PUT", "/api/transport/eligibility/rules", RULES);
  });

  it("nobody else reads or writes a decision: other roles, another school, another district, the chief of staff", async () => {
    const before = await decisionRows();
    const body = { schoolYear: year, outcome: "not_eligible" };
    for (const name of OUTSIDERS) {
      assert.equal((await decisions(name, ID.alice)).status, 404, name);
      assert.equal((await decide(name, ID.alice, body)).status, 404, name);
      assert.equal((await as(name)("GET", "/api/transport/eligibility/riders-without-current")).status, 404, name);
    }
    for (const name of ["p2", "supt2"]) {
      const read = await decisions(name, ID.alice);
      assert.deepEqual([read.status, read.body.error], [404, "student_not_found"], name);
      assert.equal((await decide(name, ID.alice, body)).status, 404, name);
    }
    assert.equal((await decisions("p1", ID.carol)).status, 404, "a principal reads nothing at another school");
    assert.equal((await as("p1")("GET", `/api/transport/eligibility/riders-without-current?schoolId=${ID.s2}`)).status, 404);
    assert.equal((await as("supt2")("GET", `/api/transport/eligibility/riders-without-current?schoolId=${ID.s1}`)).status, 404);
    assert.equal(await decisionRows(), before);
  });

  it("direct SQL as the runtime role: no table access at all, and the definers give outsiders nothing", async () => {
    for (const [role, user, school] of [["principal", USERS.p1[0], ID.s1], ["superintendent", USERS.supt1[0], null], ["teacher", USERS.t1[0], ID.s1]]) {
      await assert.rejects(asRole(role, user, school, "SELECT * FROM transport_eligibility_decisions"), code("42501"), role);
      await assert.rejects(asRole(role, user, school, "SELECT * FROM transport_eligibility_rules"), code("42501"), role);
      await assert.rejects(asRole(role, user, school, "INSERT INTO transport_eligibility_decisions(district_id,school_id,student_id,school_year,outcome,decided_by) VALUES($1,$2,$3,$4,'not_eligible',$5)",
        [ID.d1, ID.s1, ID.alice, year, user]), code("42501"), role);
      await assert.rejects(asRole(role, user, school, "UPDATE transport_eligibility_decisions SET outcome='not_eligible'"), code("42501"), role);
      await assert.rejects(asRole(role, user, school, "DELETE FROM transport_eligibility_decisions"), code("42501"), role);
    }
    const nobody = [["teacher", USERS.t1[0], ID.s1], ["driver", DRIVER, ID.s1], ["parent", USERS.pa[0], ID.s1], ["pupil", USERS.pu[0], ID.s1],
      ["counselor", USERS.t1[0], ID.s1], ["nurse", USERS.t1[0], ID.s1], ["school_secretary", USERS.t1[0], ID.s1], ["chief_of_staff", USERS.t1[0], null],
      ["it_admin", USERS.t1[0], null], ["principal", USERS.p2[0], ID.s2], ["vice_principal", USERS.vp1[0], ID.s1]];
    for (const [role, user, school] of nobody) {
      assert.equal((await asRole(role, user, school, "SELECT * FROM eduos_trn_elig_history($1)", [ID.alice])).rowCount, 0, role);
      assert.equal((await asRole(role, user, school, "SELECT * FROM eduos_trn_elig_learner($1)", [ID.alice])).rowCount, 0, role);
      assert.equal((await asRole(role, user, school, "SELECT * FROM eduos_trn_elig_unmatched($1)", [ID.s1])).rowCount, 0, role);
      assert.equal((await asRole(role, user, school, "SELECT eduos_trn_elig_decide($1,$2,'not_eligible',NULL,NULL,NULL) AS id", [ID.alice, year])).rows[0].id, null, role);
      assert.equal((await asRole(role, user, school, "SELECT eduos_trn_elig_rider_check($1,$2) AS c", [ID.alice, ID.s1])).rows[0].c, null, role);
      assert.equal((await asRole(role, user, school, "SELECT * FROM eduos_trn_elig_unmatched_counts()")).rowCount, 0, role);
      await assert.rejects(asRole(role, user, school, "SELECT eduos_trn_elig_save_rules('{}','{}','{}',true,'warn')"), code("42501"), role);
    }
    for (const role of ["teacher", "driver", "parent", "counselor", "chief_of_staff", "principal"])
      assert.equal((await asRole(role, USERS.t1[0], ID.s1, "SELECT * FROM eduos_trn_elig_rules()")).rowCount, role === "principal" ? 1 : 0, role);
    // Internal helpers aren't callable at all.
    for (const fn of ["eduos_trn_elig_manager($1)", "eduos_trn_elig_current($2,$1)", "eduos_retention_feature_trn_eligibility('{}')"])
      await assert.rejects(asRole("principal", USERS.p1[0], ID.s1, `SELECT ${fn}`, fn.includes("$2") ? [ID.s1, ID.alice] : fn.includes("$1") ? [ID.s1] : []), code("42501"), fn);
  });

  it("append-only: two decisions are both kept and the latest is the answer; a decision is never changed", async () => {
    const before = await decisionRows();
    const [a, b] = await Promise.all([
      decide("p1", ID.bob, { schoolYear: year, outcome: "not_eligible", distanceMiles: 0.6 }),
      decide("vp1", ID.bob, { schoolYear: year, outcome: "eligible", basis: "hazard", name: "Route 9" })]);
    assert.deepEqual([a.status, b.status], [201, 201]);
    assert.equal(await decisionRows(), before + 2);
    const read = (await decisions("p1", ID.bob)).body.data;
    assert.equal(read.current.id, read.decisions.find(d => d.schoolYear === year).id, "the newest this year is current");
    assert.equal(read.decisions.filter(d => d.schoolYear === year).length, 2);
    // A correction is a new row.
    assert.equal((await decide("p1", ID.bob, { schoolYear: year, outcome: "eligible", basis: "distance", distanceMiles: 2 })).status, 201);
    assert.equal((await decisions("p1", ID.bob)).body.data.current.basis, "distance");
    // Even the owner can't change one (the trigger); deleting is left to the records purge and retention.
    await assert.rejects(admin.query("UPDATE transport_eligibility_decisions SET outcome='not_eligible' WHERE student_id=$1", [ID.bob]), /append_only/);
  });

  it("warn and require at rider assignment; existing riders are never changed", async () => {
    await admin.query("DELETE FROM transport_eligibility_decisions WHERE student_id=$1", [DANA]);
    const warned = await assign("p1", route, DANA, stop);
    assert.equal(warned.status, 201, JSON.stringify(warned.body));
    assert.equal(warned.body.data.warning, "no_current_eligibility");
    const clean = await assign("p1", route, ID.alice, stop);
    assert.deepEqual([clean.status, clean.body.data.warning], [201, undefined], "a current eligible decision: no warning");
    await as("supt1")("PUT", "/api/transport/eligibility/rules", { ...RULES, riderCheck: "require" });
    const ridersBefore = await riderRows();
    await as("p1")("DELETE", `/api/transport/routes/${route}/riders/${DANA}`);
    assert.equal(await riderRows(), ridersBefore - 1, "revoking is never refused");
    const refused = await assign("p1", route, DANA, stop);
    assert.deepEqual([refused.status, refused.body.error], [409, "eligibility_required"]);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM transport_rider_assignments WHERE student_id=$1 AND revoked_at IS NULL", [DANA])).rows[0].n, 0, "stores nothing");
    // The database refuses the same on direct SQL.
    await assert.rejects(asRole("principal", USERS.p1[0], ID.s1, "INSERT INTO transport_rider_assignments(district_id,school_id,route_id,stop_id,student_id,created_by) VALUES($1,$2,$3,$4,$5,$6)",
      [ID.d1, ID.s1, route, stop, DANA, USERS.p1[0]]), e => e.code === "23514" && /eligibility_required/.test(e.message));
    assert.equal(await riderRows(), ridersBefore - 1, "Alice still rides: the setting changes no existing rider");
    assert.equal((await decide("p1", DANA, { schoolYear: year, outcome: "eligible", basis: "distance", distanceMiles: 1.6 })).status, 201);
    assert.equal(await riderRows(), ridersBefore - 1, "an eligible decision never assigns a rider");
    assert.equal((await assign("p1", route, DANA, stop)).status, 201, "assignable once eligible");
    await as("supt1")("PUT", "/api/transport/eligibility/rules", RULES);
  });

  it("riding without current eligibility: last year's decision or 'not eligible' puts a rider on the list, still on the route", async () => {
    // Bob's latest this year: eligible. Make him a rider whose only decision is last year's.
    await admin.query("DELETE FROM transport_eligibility_decisions WHERE student_id=$1", [ID.bob]);
    await admin.query(`INSERT INTO transport_eligibility_decisions(district_id,school_id,student_id,school_year,outcome,basis,distance_miles,decided_by)
      VALUES($1,$2,$3,$4,'eligible','distance',2.4,$5)`, [ID.d1, ID.s1, ID.bob, lastYear, USERS.p1[0]]);
    assert.equal((await assign("p1", route, ID.bob, stop)).body.data.warning, "no_current_eligibility");
    const ridersBefore = await riderRows();
    // Dana is told "not eligible": the decision leaves her on the bus.
    assert.equal((await decide("p1", DANA, { schoolYear: year, outcome: "not_eligible", distanceMiles: 0.3 })).status, 201);
    assert.equal(await riderRows(), ridersBefore, "a 'not eligible' decision never revokes a rider");
    const list = await as("p1")("GET", "/api/transport/eligibility/riders-without-current");
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.data.riders.map(r => [r.name, r.status, r.schoolYear, r.routeId]),
      [["Bob B", "no_decision", year, route], ["Dana D", "not_eligible", year, route]]);
    assert.ok(!JSON.stringify(list.body).includes("2.4") && !JSON.stringify(list.body).includes("0.3"), "no distance on the list");
    assert.deepEqual((await as("vp1")("GET", `/api/transport/eligibility/riders-without-current?schoolId=${ID.s1}`)).body.data.riders.length, 2);
    const counts = (await as("supt1")("GET", "/api/transport/eligibility/riders-without-current")).body.data.counts;
    assert.deepEqual(counts.map(c => [c.schoolId, c.riders]).sort(), [[ID.s1, 2], [ID.s2, 0]].sort());
    assert.equal((await as("supt1")("GET", `/api/transport/eligibility/riders-without-current?schoolId=${ID.s1}`)).body.data.riders.length, 2);
    assert.deepEqual((await as("p2")("GET", "/api/transport/eligibility/riders-without-current")).body.data.riders, []);
    assert.deepEqual((await as("supt2")("GET", "/api/transport/eligibility/riders-without-current")).body.data.counts.every(c => c.riders === 0), true);
  });

  it("the driver's manifest carries exactly today's fields: no basis, distance or courtesy", async () => {
    const r = await as("driver")("GET", "/api/transport/today");
    assert.equal(r.status, 200);
    const riders = r.body.data.routes.flatMap(x => x.stops.flatMap(st => st.riders || []));
    assert.ok(riders.length >= 3);
    for (const rider of riders) assert.deepEqual(Object.keys(rider).sort(), ["at", "grade", "name", "photo", "status", "studentId"]);
    assert.ok(!/distance|basis|courtesy|eligib|Route 9/i.test(JSON.stringify(r.body)));
  });

  it("the records export gives school year, outcome and basis only; the purge and retention remove decisions", async () => {
    await admin.query("UPDATE students SET created_at=$2 WHERE id=$1", [ID.bob, "2020-01-02T03:04:12.400Z"]);
    const exp = await as("p1")("POST", `/api/students/${ID.bob}/records-export`);
    assert.equal(exp.status, 200, JSON.stringify(exp.body).slice(0, 200));
    const record = exp.body.data ?? exp.body;
    assert.deepEqual(record.transportEligibility, [{ school_year: lastYear, outcome: "eligible", basis: "distance" }]);
    // The complete export legitimately contains timestamps like ...12.400Z.
    assert.equal(record.student.created_at, "2020-01-02T03:04:12.400Z");
    assert.doesNotMatch(JSON.stringify(record), /"(?:distance_miles|distanceMiles)"\s*:/, "no distance field in the export");
    assert.ok(!Object.hasOwn(record.otherRecords || {}, "transport_eligibility_decisions"), "no raw decision table in the export");
    assert.ok(!(record.notReadableByYourRole || []).includes("transport_eligibility_decisions"));
    // Retention: a decision is kept for its school year plus RETENTION_TRANSPORT_DAYS.
    await admin.query(`INSERT INTO transport_eligibility_decisions(district_id,school_id,student_id,school_year,outcome,decided_by)
      VALUES($1,$2,$3,'2020-2021','not_eligible',$4)`, [ID.d1, ID.s1, ID.alice, USERS.p1[0]]);
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT set_config('app.district_id',$1,true)", [ID.d1]);
      const out = (await admin.query("SELECT eduos_retention_feature_trn_eligibility('{}') AS c")).rows[0].c;
      assert.deepEqual(out, { transport_eligibility_decisions: 1 });
      await admin.query("COMMIT");
    } catch (e) { await admin.query("ROLLBACK"); throw e; }
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM transport_eligibility_decisions WHERE school_year='2020-2021'")).rows[0].n, 0);
    assert.ok((await admin.query("SELECT count(*)::int AS n FROM transport_eligibility_decisions WHERE school_year=$1", [lastYear])).rows[0].n > 0, "last year's is still kept");
    // Records deletion removes the learner's decisions.
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT set_config('app.district_id',$1,true)", [ID.d1]);
      await admin.query("SELECT eduos_purge_student_body($1,true)", [DANA]);
      await admin.query("COMMIT");
    } catch (e) { await admin.query("ROLLBACK"); throw e; }
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM transport_eligibility_decisions WHERE student_id=$1", [DANA])).rows[0].n, 0);
  });
});
