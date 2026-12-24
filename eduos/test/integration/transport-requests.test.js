// TRN-06 slice 3 acceptance (docs/TRN-06-TRANSPORTATION-ELIGIBILITY-REQUIREMENTS.md sections 7 to 9, the request
// and second-look lines): the guardian asks for the bus with the home address (kept in slice 2's closed record),
// the program and a note, and sees "Received"; the school's managers see it waiting; their decision answers it in
// plain words; one open request per child per year; one second look per "not eligible" decision, decided only by
// the superintendent, whose answer stands; nobody else reads or writes anything, in the API or direct SQL; a decision
// never adds or removes a rider; notices and audit rows carry no sensitive words. Real PostgreSQL as the runtime role.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const DRIVER = "a0000000-0000-4000-8000-0000000006b2";
const RESTRICTED = "a0000000-0000-4000-8000-0000000006b3";
const FERN = "b0000000-0000-4000-8000-0000000006f1";
const EXTRA = { "trn06r-counselor": "counselor", "trn06r-nurse": "nurse", "trn06r-secretary": "school_secretary", "trn06r-cos": "chief_of_staff", "trn06r-it": "it_admin" };
const RULES = { distanceLimits: { K: 1.5, "1": 1.5, "2": 1.5, "3": 1.5, "4": 1.5, "5": 1.5 }, hazards: ["Route 9"], programs: ["Career Center"], courtesyAllowed: false, riderCheck: "warn" };
const HOME = { street: "12 Elm Street", unit: "Apt 4", city: "Hilltop", postalCode: "05001" };
const NOTE = "Our walk crosses the quarry road.";
// What must never reach a notice or an audit row: the address, a note, a named basis or a distance.
const LEAKS = /Elm|Hilltop|Apt 4|05001|quarry|sidewalk|Sleet|Career|Route 9|2\.1|0\.4|0\.9/;

describe("TRN-06 slice 3: guardian requests and the one second look", { skip }, () => {
  let db, idp, server, admin, appDb, route, stop, year, nextYear, lastYear;
  const s = {};
  const as = name => client(server.base, s[name]);
  const ask = (name, student, body) => as(name)("POST", `/api/transport/eligibility/students/${student}/requests`, body);
  const view = (name, student) => as(name)("GET", `/api/transport/eligibility/students/${student}/requests`);
  const waiting = (name, q = "") => as(name)("GET", `/api/transport/eligibility/requests${q}`);
  const decide = (name, student, body) => as(name)("POST", `/api/transport/eligibility/students/${student}/decisions`, body);
  const secondLook = (name, student, decision, body = { note: "Please look again: the road has no sidewalk." }) =>
    as(name)("POST", `/api/transport/eligibility/students/${student}/decisions/${decision}/second-look`, body);
  const answer = (name, look, body) => as(name)("POST", `/api/transport/eligibility/second-looks/${look}/answer`, body);
  const count = async table => (await admin.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;
  const riders = () => count("transport_rider_assignments WHERE revoked_at IS NULL");
  const inbox = async (user, title) => (await admin.query("SELECT count(*)::int AS n FROM notification_outbox WHERE recipient_user_id=$1 AND channel='in_app' AND title=$2", [user, title])).rows[0].n;
  const asRole = async (role, user, school, sql, params = [], district = ID.d1) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true),set_config('app.membership_role',$3,true)", [district, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const asOwner = async (sql, params = []) => {
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT set_config('app.district_id',$1,true)", [ID.d1]);
      const r = await admin.query(sql, params);
      await admin.query("COMMIT");
      return r;
    } catch (e) { await admin.query("ROLLBACK"); throw e; }
  };
  const code = c => e => [c].flat().includes(e.code);
  const requestBody = (extra = {}) => ({ schoolYear: year, address: HOME, ...extra });
  const NEW_REQUEST = "A new bus request is waiting.";
  const SECOND_LOOK = "A bus decision is waiting for a second look.";
  const update = first => `There's an update on your bus request for ${first}. Open EduOS to see it.`;
  // Section 7: everyone but the guardian, the school's managers and the superintendent.
  const OUTSIDERS = ["t1", "pu", "pb", "restricted", "driver", "p2", "supt2", ...Object.keys(EXTRA)];

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [id, sub, role] of [[DRIVER, "trn06r-driver", "driver"], [RESTRICTED, "trn06r-restricted", "parent"]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$3,$3,$3||'@test.invalid')", [id, idp.issuer, sub]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,$4,true)", [id, ID.d1, ID.s1, role]);
    }
    // A second guardian of Alice under a court order: they ask, read and hear nothing.
    await admin.query("INSERT INTO student_user_links(district_id,user_id,student_id,relationship) VALUES($1,$2,$3,'guardian')", [ID.d1, RESTRICTED, ID.alice]);
    await admin.query("INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by) VALUES($1,$2,$3,$4,'court_order','Order on file',$5)",
      [ID.d1, ID.s1, ID.alice, RESTRICTED, USERS.p1[0]]);
    for (const [sub, role] of Object.entries(EXTRA)) {
      const id = (await admin.query("INSERT INTO users(oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$2,$2||'@d1.test') RETURNING id", [idp.issuer, sub])).rows[0].id;
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,$4,true)", [id, ID.d1, ["chief_of_staff", "it_admin"].includes(role) ? null : ID.s1, role]);
    }
    await admin.query("INSERT INTO students(id,district_id,school_id,local_student_number,display_name,grade_level) VALUES($1,$2,$3,'S1-TRN6-F','Fern F','4')", [FERN, ID.d1, ID.s1]);
    ({ year, next: nextYear, last: lastYear } = (await admin.query(`SELECT eduos_school_year(t) AS year, eduos_school_year((t + interval '1 year')::date) AS next,
      eduos_school_year((t - interval '1 year')::date) AS last FROM eduos_school_today($1) t`, [ID.s1])).rows[0]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt1b", "supt2", "p1", "p2", "vp1", "t1", "pa", "pb", "pu"]) s[name] = await login(server.base, idp, name, { email_verified: true });
    s.driver = await login(server.base, idp, "trn06r-driver", { email: "trn06r-driver@test.invalid", email_verified: true });
    s.restricted = await login(server.base, idp, "trn06r-restricted", { email: "trn06r-restricted@test.invalid", email_verified: true });
    for (const sub of Object.keys(EXTRA)) s[sub] = await login(server.base, idp, sub, { email: `${sub}@d1.test`, email_verified: true });
    assert.equal((await as("supt1")("PUT", "/api/transport/eligibility/rules", RULES)).status, 200);
    const r1 = await as("p1")("POST", "/api/transport/routes", { name: "TRN-06 slice 3 route", busLabel: "Bus 9", direction: "am", driverUserId: DRIVER, stops: [{ name: "Ash Stop" }] });
    assert.equal(r1.status, 201, JSON.stringify(r1.body)); route = r1.body.data.id;
    stop = (await admin.query("SELECT id FROM transport_stops WHERE route_id=$1", [route])).rows[0].id;
    assert.equal((await as("p1")("POST", `/api/transport/routes/${route}/riders`, { studentId: ID.alice, stopId: stop })).status, 201);
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("the guardian asks with the address, a program and a note, sees Received, and the school's managers see it waiting", async () => {
    const r = await ask("pa", ID.alice, requestBody({ program: "Career Center", note: ` ${NOTE} ` }));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual({ ...r.body.data, id: undefined }, { id: undefined, studentId: ID.alice, schoolYear: year, program: "Career Center", note: NOTE, status: "received", words: "Received" });
    assert.equal(r.headers.get("cache-control"), "no-store");
    const mine = await view("pa", ID.alice);
    assert.equal(mine.status, 200);
    assert.equal(mine.headers.get("cache-control"), "no-store");
    assert.deepEqual(mine.body.data.requests.map(x => [x.status, x.words, x.answer, x.enteredBySchool, x.secondLookAllowed]), [["received", "Received", null, false, false]]);
    // The address went into slice 2's closed record; the request keeps no copy.
    assert.deepEqual((await admin.query("SELECT street,city FROM transport_home_addresses WHERE student_id=$1", [ID.alice])).rows, [{ street: "12 Elm Street", city: "Hilltop" }]);
    assert.equal((await as("pa")("GET", `/api/transport/eligibility/students/${ID.alice}/home-address`)).body.data.address.street, "12 Elm Street");
    const cols = (await admin.query("SELECT column_name FROM information_schema.columns WHERE table_name LIKE 'transport_eligibility_%' AND table_name NOT IN ('transport_eligibility_rules','transport_eligibility_decisions')")).rows.map(c => c.column_name);
    assert.ok(!cols.some(c => /street|city|postal|unit|address|lat|lng|latitude|longitude|location/.test(c)), cols.join());
    for (const name of ["p1", "vp1", "supt1"]) {
      const list = await waiting(name);
      assert.equal(list.status, 200, name);
      assert.deepEqual(list.body.data.requests.map(x => [x.studentId, x.name, x.schoolYear, x.program, x.note, x.status]),
        [[ID.alice, "Alice A", year, "Career Center", NOTE, "received"]], name);
      assert.ok(!JSON.stringify(list.body).includes("Elm"), "the list carries no address");
    }
    assert.equal((await waiting("supt1", `?schoolId=${ID.s1}`)).body.data.requests.length, 1);
    assert.deepEqual((await waiting("p2")).body.data.requests, [], "another school's principal sees nothing");
    assert.deepEqual((await waiting("supt2")).body.data.requests, [], "nor another district");
    assert.equal((await view("p1", ID.alice)).body.data.requests.length, 1, "the school's managers read the learner's requests too");
    // Neutral notices to the school's principal and vice principal, never the guardian or another school.
    assert.deepEqual([await inbox(USERS.p1[0], NEW_REQUEST), await inbox(USERS.vp1[0], NEW_REQUEST), await inbox(USERS.p2[0], NEW_REQUEST), await inbox(USERS.pa[0], NEW_REQUEST)], [1, 1, 0, 0]);
  });

  it("one open request per child per school year, also when two arrive at once", async () => {
    assert.deepEqual([(await ask("pa", ID.alice, requestBody())).status, (await ask("pa", ID.alice, requestBody())).body.error], [409, "request_open"]);
    const [a, b] = await Promise.all([ask("pb", ID.bob, requestBody()), ask("pb", ID.bob, requestBody())]);
    assert.deepEqual([a.status, b.status].sort(), [201, 409]);
    assert.equal(await count(`transport_eligibility_requests WHERE student_id='${ID.bob}' AND school_year='${year}'`), 1);
    assert.equal((await ask("pa", ID.alice, requestBody({ schoolYear: nextYear }))).status, 201, "next year is its own request");
  });

  it("the manager's decision answers it in plain words, with a neutral notice; no rider changes", async () => {
    const ridersBefore = await riders();
    const d = await decide("p1", ID.alice, { schoolYear: year, outcome: "eligible", basis: "distance", distanceMiles: 2.1 });
    assert.equal(d.status, 201, JSON.stringify(d.body));
    const req = (await view("pa", ID.alice)).body.data.requests.find(x => x.schoolYear === year);
    assert.deepEqual([req.status, req.words, req.answer.decisionId, req.answer.distanceMiles, req.secondLookAllowed],
      ["answered", "Eligible for the bus: lives more than 1.5 miles from school.", d.body.data.id, 2.1, false]);
    assert.deepEqual((await waiting("p1")).body.data.requests.map(x => [x.studentId, x.schoolYear]).sort(),
      [[ID.alice, nextYear], [ID.bob, year]].sort(), "answered requests leave the waiting list");
    assert.equal(await inbox(USERS.pa[0], update("Alice")), 1);
    assert.equal(await inbox(USERS.tp[0], update("Alice")), 1, "every linked guardian");
    assert.equal(await count(`notification_outbox WHERE recipient_user_id='${RESTRICTED}'`), 0, "never the guardian under a custody restriction");
    assert.equal(await riders(), ridersBefore, "an eligible decision never assigns a rider");
    // A decision for a learner with no request sends nothing; a new request may follow an answer.
    assert.equal((await decide("p1", FERN, { schoolYear: year, outcome: "not_eligible" })).status, 201);
    assert.equal(await count("notification_outbox WHERE title LIKE '%Fern%'"), 0);
    assert.equal((await ask("pa", ID.alice, requestBody())).status, 201, "asking again after an answer");
    assert.equal((await decide("vp1", ID.alice, { schoolYear: year, outcome: "eligible", basis: "program", name: "Career Center" })).status, 201);
    assert.equal((await view("pa", ID.alice)).body.data.requests[0].words, "Eligible for the bus: attends the Career Center.");
  });

  it("the school enters a paper request, marked as entered by the school", async () => {
    const r = await ask("vp1", FERN, requestBody({ address: { ...HOME, street: "9 Sleet Road" } }));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await view("p1", FERN)).body.data.requests[0].enteredBySchool, true);
    assert.deepEqual([await inbox(USERS.p1[0], NEW_REQUEST), await inbox(USERS.vp1[0], NEW_REQUEST)], [5, 4], "the other managers hear of it, not the one who entered it");
    assert.equal((await as("supt1")("POST", `/api/transport/eligibility/students/${ID.carol}/requests`, requestBody({ address: { ...HOME, street: "3 Sleet Road" } }))).status, 201, "the superintendent at any school");
  });

  it("one second look per 'not eligible' decision, asked by the guardian; only the superintendent decides it, and the answer stands", async () => {
    const ridersBefore = await riders();
    const no = await decide("p1", ID.bob, { schoolYear: year, outcome: "not_eligible", distanceMiles: 0.4 });
    assert.equal(no.status, 201);
    const req = (await view("pb", ID.bob)).body.data.requests[0];
    assert.deepEqual([req.words, req.answer.distanceMiles, req.secondLookAllowed], ["Not eligible for the bus.", 0.4, true]);
    assert.equal(await inbox(USERS.pb[0], update("Bob")), 1);
    // Managers and everyone but the child's guardian can't ask.
    for (const name of ["p1", "vp1", "supt1", "pa", "restricted", "t1", "pu", "driver"])
      assert.equal((await secondLook(name, ID.bob, no.body.data.id)).status, 404, name);
    assert.deepEqual([(await secondLook("pb", ID.bob, no.body.data.id, {})).status, (await secondLook("pb", ID.bob, no.body.data.id, { note: "x".repeat(501) })).body.error], [400, "invalid_note"]);
    const look = await secondLook("pb", ID.bob, no.body.data.id);
    assert.equal(look.status, 201, JSON.stringify(look.body));
    assert.deepEqual([look.body.data.status, look.body.data.words], ["received", "Received"]);
    assert.deepEqual((await secondLook("pb", ID.bob, no.body.data.id)).body.error, "second_look_taken", "once per decision");
    assert.equal((await view("pb", ID.bob)).body.data.requests[0].secondLookAllowed, false);
    assert.deepEqual([await inbox(USERS.supt1[0], SECOND_LOOK), await inbox(USERS.supt1b[0], SECOND_LOOK), await inbox(USERS.supt2[0], SECOND_LOOK), await inbox(USERS.p1[0], SECOND_LOOK)], [1, 1, 0, 0]);
    const list = await as("supt1")("GET", "/api/transport/eligibility/second-looks");
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.data.secondLooks.map(x => [x.id, x.studentId, x.decisionId, x.schoolYear, x.distanceMiles, x.note]),
      [[look.body.data.id, ID.bob, no.body.data.id, year, 0.4, "Please look again: the road has no sidewalk."]]);
    assert.ok(list.body.data.secondLooks[0].schoolName);
    assert.deepEqual((await as("supt2")("GET", "/api/transport/eligibility/second-looks")).body.data.secondLooks, []);
    const body = { schoolYear: year, outcome: "eligible", basis: "hazard", name: "Route 9" };
    for (const name of ["p1", "vp1", "p2", "pb", "t1", "driver", ...Object.keys(EXTRA)]) {
      assert.equal((await as(name)("GET", "/api/transport/eligibility/second-looks")).status, 404, name);
      assert.equal((await answer(name, look.body.data.id, body)).status, 404, name);
    }
    assert.equal((await answer("supt2", look.body.data.id, body)).status, 404, "another district's superintendent");
    assert.deepEqual([(await answer("supt1", look.body.data.id, { ...body, schoolYear: nextYear })).body.error], ["invalid_school_year"], "the reviewed decision's year");
    assert.deepEqual([(await answer("supt1", look.body.data.id, { ...body, name: "Route 66" })).body.error], ["basis_not_listed"], "slice 1's checks hold");
    const decided = await answer("supt1", look.body.data.id, body);
    assert.equal(decided.status, 201, JSON.stringify(decided.body));
    assert.deepEqual((await answer("supt1b", look.body.data.id, { schoolYear: year, outcome: "not_eligible" })).body.error, "second_look_answered", "the answer stands");
    const mine = (await view("pb", ID.bob)).body.data;
    assert.deepEqual([mine.secondLooks[0].status, mine.secondLooks[0].words, mine.secondLooks[0].answer.decisionId],
      ["answered", "Eligible for the bus: the walk crosses Route 9.", decided.body.data.decisionId]);
    assert.equal(mine.requests[0].answer.decisionId, decided.body.data.decisionId, "the answer is the request's answer now");
    assert.equal(await inbox(USERS.pb[0], update("Bob")), 2);
    assert.deepEqual((await as("supt1")("GET", "/api/transport/eligibility/second-looks")).body.data.secondLooks, []);
    // No second look at an eligible decision, a replaced one, or the superintendent's own answer.
    assert.deepEqual([(await secondLook("pb", ID.bob, decided.body.data.decisionId)).body.error], ["not_eligible_only"]);
    assert.equal((await ask("pa", ID.alice, requestBody({ schoolYear: nextYear }))).body.error, "request_open");
    const a1 = await decide("p1", ID.alice, { schoolYear: nextYear, outcome: "not_eligible" });
    const a2 = await decide("p1", ID.alice, { schoolYear: nextYear, outcome: "not_eligible", distanceMiles: 0.9 });
    assert.deepEqual([(await secondLook("pa", ID.alice, a1.body.data.id)).body.error], ["decision_replaced"]);
    const look2 = await secondLook("pa", ID.alice, a2.body.data.id);
    assert.equal(look2.status, 201);
    const upheld = await answer("supt1", look2.body.data.id, { schoolYear: nextYear, outcome: "not_eligible" });
    assert.equal(upheld.status, 201);
    assert.deepEqual([(await secondLook("pa", ID.alice, upheld.body.data.decisionId)).body.error], ["answer_stands"]);
    assert.equal((await view("pa", ID.alice)).body.data.secondLooks[0].words, "Not eligible for the bus.");
    assert.equal(await riders(), ridersBefore, "no decision, second look or answer adds or removes a rider");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM transport_rider_assignments WHERE student_id=$1 AND revoked_at IS NULL", [ID.alice])).rows[0].n, 1, "Alice still rides after 'not eligible'");
  });

  it("refuses bad input, without CSRF, and stores nothing", async () => {
    const before = await count("transport_eligibility_requests");
    for (const [body, error, status = 400] of [
      [{}, "invalid_school_year"], [requestBody({ schoolYear: "2026-2028" }), "invalid_school_year"], [requestBody({ schoolYear: lastYear }), "invalid_school_year", 422],
      [requestBody({ address: { ...HOME, street: "" } }), "invalid_address"], [requestBody({ address: { ...HOME, street: "12 Elm\nStreet" } }), "invalid_address"],
      [requestBody({ address: { ...HOME, lat: 40.1, lng: -75.2 } }), "invalid_address"], [{ schoolYear: year }, "invalid_address"],
      [requestBody({ lat: 40.1, lng: -75.2 }), "invalid_request"], [requestBody({ note: "x".repeat(501) }), "invalid_request"], [requestBody({ note: "a\u0007b" }), "invalid_request"],
      [requestBody({ program: "x".repeat(81) }), "invalid_request"], [requestBody({ program: "Arts Academy" }), "program_not_listed", 422]]) {
      const mine = await ask("pa", ID.alice, body);
      assert.deepEqual([mine.status, mine.body.error], [status, error], JSON.stringify(body));
    }
    assert.equal((await ask("pa", "not-a-uuid", requestBody())).status, 400);
    const noCsrf = await fetch(`${server.base}/api/transport/eligibility/students/${ID.alice}/requests`,
      { method: "POST", headers: { cookie: s.pa.cookie, "content-type": "application/json" }, body: JSON.stringify(requestBody()) });
    assert.equal(noCsrf.status, 403);
    assert.equal(await count("transport_eligibility_requests"), before);
  });

  it("nobody else reads or writes a request: another family, a restricted guardian, teachers, drivers, learners, another school or district, other staff", async () => {
    const before = await count("transport_eligibility_requests");
    for (const name of OUTSIDERS.filter(n => n !== "pb")) {
      const r = await view(name, ID.alice);
      assert.equal(r.status, 404, name);
      assert.ok(!JSON.stringify(r.body).includes("quarry"), name);
      assert.equal((await ask(name, ID.alice, requestBody({ schoolYear: nextYear }))).status, 404, name);
    }
    for (const name of ["t1", "pa", "pu", "restricted", "driver", ...Object.keys(EXTRA)])
      assert.equal((await waiting(name)).status, 404, name);
    assert.equal((await view("pb", ID.alice)).status, 404, "another family");
    assert.equal((await view("pa", ID.bob)).status, 404);
    assert.equal((await ask("pa", ID.bob, requestBody({ schoolYear: nextYear }))).status, 404);
    assert.equal((await view("p1", ID.carol)).status, 404, "a principal reads nothing at another school");
    assert.equal((await waiting("p1", `?schoolId=${ID.s2}`)).status, 404);
    assert.equal((await view("supt1", ID.xavier)).status, 404, "nor the superintendent in another district");
    assert.equal(await count("transport_eligibility_requests"), before);
  });

  it("direct SQL as the runtime role: no table access at all, and the definers give outsiders nothing", async () => {
    const tables = ["transport_eligibility_requests", "transport_eligibility_second_looks", "transport_eligibility_second_look_answers"];
    for (const [role, user, school] of [["principal", USERS.p1[0], ID.s1], ["superintendent", USERS.supt1[0], null], ["parent", USERS.pa[0], ID.s1], ["teacher", USERS.t1[0], ID.s1]])
      for (const t of tables) {
        await assert.rejects(asRole(role, user, school, `SELECT * FROM ${t}`), code("42501"), `${role} ${t}`);
        await assert.rejects(asRole(role, user, school, `UPDATE ${t} SET district_id=district_id`), code("42501"), `${role} ${t}`);
        await assert.rejects(asRole(role, user, school, `DELETE FROM ${t}`), code("42501"), `${role} ${t}`);
      }
    await assert.rejects(asRole("parent", USERS.pa[0], ID.s1, "INSERT INTO transport_eligibility_requests(district_id,school_id,student_id,school_year,entered_by_school,requested_by) VALUES($1,$2,$3,$4,false,$5)",
      [ID.d1, ID.s1, ID.alice, nextYear, USERS.pa[0]]), code("42501"));
    const decision = (await admin.query("SELECT id FROM transport_eligibility_decisions WHERE student_id=$1 ORDER BY decided_at DESC LIMIT 1", [ID.alice])).rows[0].id;
    const look = (await admin.query("SELECT id FROM transport_eligibility_second_looks LIMIT 1")).rows[0].id;
    const nobody = [["teacher", USERS.t1[0], ID.s1], ["driver", DRIVER, ID.s1], ["pupil", USERS.pu[0], ID.s1], ["parent", USERS.pb[0], ID.s1],
      ["parent", RESTRICTED, ID.s1], ["counselor", USERS.t1[0], ID.s1], ["nurse", USERS.t1[0], ID.s1], ["school_secretary", USERS.t1[0], ID.s1],
      ["chief_of_staff", USERS.t1[0], null], ["it_admin", USERS.t1[0], null], ["principal", USERS.p2[0], ID.s2], ["vice_principal", USERS.vp1[0], ID.s1]];
    for (const [role, user, school] of nobody) {
      const who = `${role} ${user}`;
      assert.equal((await asRole(role, user, school, "SELECT eduos_trn_req_can($1) AS ok", [ID.alice])).rows[0].ok, false, who);
      assert.equal((await asRole(role, user, school, "SELECT * FROM eduos_trn_req_list($1)", [ID.alice])).rowCount, 0, who);
      assert.equal((await asRole(role, user, school, "SELECT * FROM eduos_trn_second_look_list($1)", [ID.alice])).rowCount, 0, who);
      assert.equal((await asRole(role, user, school, "SELECT * FROM eduos_trn_req_open($1)", [ID.s1])).rowCount, 0, who);
      assert.equal((await asRole(role, user, school, "SELECT * FROM eduos_trn_req_open(NULL) WHERE school_id=$1", [ID.s1])).rowCount, 0, who);
      assert.equal((await asRole(role, user, school, "SELECT * FROM eduos_trn_req_notice($1)", [decision])).rowCount, 0, who);
      assert.equal((await asRole(role, user, school, "SELECT * FROM eduos_trn_second_look_open()")).rowCount, 0, who);
      assert.equal((await asRole(role, user, school, "SELECT * FROM eduos_trn_req_file($1,$2,NULL,NULL,'1 A St',NULL,'B','05001')", [ID.alice, nextYear])).rowCount, 0, who);
      assert.equal((await asRole(role, user, school, "SELECT * FROM eduos_trn_second_look_ask($1,$2,'again')", [ID.alice, decision])).rowCount, 0, who);
      assert.equal((await asRole(role, user, school, "SELECT * FROM eduos_trn_second_look_answer($1,$2,'not_eligible',NULL,NULL,NULL)", [look, year])).rowCount, 0, who);
    }
    // Only the guardian asks a second look: the school's principal and the superintendent can't, even in SQL.
    const notEligible = (await admin.query("SELECT id FROM transport_eligibility_decisions WHERE student_id=$1 AND outcome='not_eligible' AND school_year=$2 ORDER BY decided_at DESC LIMIT 1", [ID.alice, nextYear])).rows[0].id;
    for (const [role, user, school] of [["principal", USERS.p1[0], ID.s1], ["superintendent", USERS.supt1[0], null]])
      assert.equal((await asRole(role, user, school, "SELECT * FROM eduos_trn_second_look_ask($1,$2,'again')", [ID.alice, notEligible])).rowCount, 0, role);
    // Only the superintendent decides a second look; a principal of the school gets nothing either.
    assert.equal((await asRole("principal", USERS.p1[0], ID.s1, "SELECT * FROM eduos_trn_second_look_answer($1,$2,'not_eligible',NULL,NULL,NULL)", [look, year])).rowCount, 0);
    assert.equal((await asRole("principal", USERS.p1[0], ID.s1, "SELECT * FROM eduos_trn_second_look_open()")).rowCount, 0);
    // Another district's superintendent sees nothing of this one.
    assert.equal((await asRole("superintendent", USERS.supt2[0], null, "SELECT * FROM eduos_trn_req_list($1)", [ID.alice], ID.d2)).rowCount, 0);
    assert.equal((await asRole("superintendent", USERS.supt2[0], null, "SELECT * FROM eduos_trn_req_open(NULL)", [], ID.d2)).rowCount, 0);
    assert.equal((await asRole("superintendent", USERS.supt2[0], null, "SELECT * FROM eduos_trn_second_look_open()", [], ID.d2)).rowCount, 0);
    // Internal helpers aren't callable at all.
    for (const [fn, params] of [["eduos_trn_req_answer($1,$2,$3,$4,now())", [ID.d1, ID.alice, ID.s1, year]], ["eduos_trn_req_guardians($1)", [ID.alice]],
      ["eduos_trn_req_staff($1)", [ID.s1]], ["eduos_retention_feature_trn_requests('{}')", []]])
      await assert.rejects(asRole("principal", USERS.p1[0], ID.s1, `SELECT ${fn}`, params), code("42501"), fn);
    // The guardian's own read, for contrast.
    assert.ok((await asRole("parent", USERS.pa[0], ID.s1, "SELECT * FROM eduos_trn_req_list($1)", [ID.alice])).rowCount > 0);
  });

  it("notices, audit rows and the driver's manifest carry no address, note, basis or distance", async () => {
    const notices = (await admin.query("SELECT title,body FROM notification_outbox WHERE ref_type='transport_eligibility'")).rows;
    assert.ok(notices.length >= 6);
    assert.ok(notices.every(n => !LEAKS.test(n.title) && !/eligib|distance|hazard|program/i.test(n.title) && n.body === null), JSON.stringify(notices));
    assert.deepEqual([...new Set(notices.map(n => n.title))].sort(), [NEW_REQUEST, SECOND_LOOK, update("Alice"), update("Bob")].sort());
    const audit = (await admin.query("SELECT detail FROM audit_events WHERE resource_type LIKE 'transport_eligibility%' OR resource_type='transport_home_address'")).rows;
    assert.ok(audit.length > 0 && audit.every(a => !LEAKS.test(a.detail ?? "")), JSON.stringify(audit.filter(a => LEAKS.test(a.detail ?? ""))));
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM audit_events WHERE detail ~ $1", [LEAKS.source])).rows[0].n, 0, "in no audit event at all");
    const r = await as("driver")("GET", "/api/transport/today");
    assert.equal(r.status, 200);
    const manifest = r.body.data.routes.flatMap(x => x.stops.flatMap(st => st.riders || []));
    assert.ok(manifest.some(x => x.studentId === ID.alice));
    for (const rider of manifest) assert.deepEqual(Object.keys(rider).sort(), ["at", "grade", "name", "photo", "status", "studentId"]);
    assert.ok(!/request|second|quarry|Elm|eligib/i.test(JSON.stringify(r.body)));
  });

  it("the records export gives year and program only; the purge and retention remove requests and second looks", async () => {
    const exp = await as("p1")("POST", `/api/students/${ID.bob}/records-export`);
    assert.equal(exp.status, 200, JSON.stringify(exp.body).slice(0, 200));
    const record = exp.body.data ?? exp.body;
    assert.deepEqual(record.transportBusRequests.map(x => [x.school_year, x.program]), [[year, null]]);
    assert.deepEqual(record.transportSecondLooks.map(x => [x.school_year, x.answered]), [[year, true]]);
    assert.ok(!/sidewalk|quarry/.test(JSON.stringify(record)), "no note in the export");
    for (const t of ["transport_eligibility_requests", "transport_eligibility_second_looks"]) {
      assert.ok(!(record.notReadableByYourRole || []).includes(t), t);
      assert.ok(!(t in (record.otherRecords || {})), t);
    }
    // Retention: kept for the school year plus RETENTION_TRANSPORT_DAYS.
    await admin.query(`INSERT INTO transport_eligibility_requests(district_id,school_id,student_id,school_year,entered_by_school,requested_by)
      VALUES($1,$2,$3,'2020-2021',false,$4)`, [ID.d1, ID.s1, ID.alice, USERS.pa[0]]);
    assert.deepEqual((await asOwner("SELECT eduos_retention_feature_trn_requests('{}') AS c")).rows[0].c, { transport_eligibility_requests: 1 });
    assert.ok(await count(`transport_eligibility_requests WHERE student_id='${ID.alice}'`) > 0, "this year's are kept");
    // A second look goes with its decision (db/386's retention deletes old decisions).
    const old = (await admin.query(`INSERT INTO transport_eligibility_decisions(district_id,school_id,student_id,school_year,outcome,decided_by)
      VALUES($1,$2,$3,'2020-2021','not_eligible',$4) RETURNING id`, [ID.d1, ID.s1, ID.alice, USERS.p1[0]])).rows[0].id;
    await admin.query("INSERT INTO transport_eligibility_second_looks(district_id,school_id,student_id,decision_id,note,asked_by) VALUES($1,$2,$3,$4,'old',$5)", [ID.d1, ID.s1, ID.alice, old, USERS.pa[0]]);
    await asOwner("SELECT eduos_retention_feature_trn_eligibility('{}')");
    assert.equal(await count(`transport_eligibility_second_looks WHERE decision_id='${old}'`), 0);
    // Append-only: even the owner can't change a request, a second look or an answer.
    for (const t of ["transport_eligibility_requests", "transport_eligibility_second_looks", "transport_eligibility_second_look_answers"])
      await assert.rejects(admin.query(`UPDATE ${t} SET district_id=district_id`), /append_only/, t);
    // Records deletion removes the learner's requests, second looks and answers.
    assert.ok(await count(`transport_eligibility_second_looks WHERE student_id='${ID.bob}'`) === 1);
    await asOwner("SELECT eduos_purge_student_body($1,true)", [ID.bob]);
    for (const t of ["transport_eligibility_requests", "transport_eligibility_second_looks"])
      assert.equal(await count(`${t} WHERE student_id='${ID.bob}'`), 0, t);
    assert.equal(await count("transport_eligibility_second_look_answers a WHERE NOT EXISTS (SELECT 1 FROM transport_eligibility_second_looks x WHERE x.id=a.second_look_id)"), 0);
  });
});
