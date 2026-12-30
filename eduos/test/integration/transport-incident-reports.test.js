// TRN-05 slice 1 acceptance on real PostgreSQL: the route's assigned driver or a transport
// manager reports an operational bus incident; only the school's principal or the
// superintendent follows up and closes it; a report names no student and no location; and the
// database (db/268) refuses the same things when the runtime role writes directly.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const DRV_A = "a0000000-0000-4000-8000-0000000005a1"; // S1, assigned
const DRV_B = "a0000000-0000-4000-8000-0000000005b1"; // S1, not assigned

describe("TRN-05 transport incident reports", { skip }, () => {
  let db, idp, server, admin, appDb, sessions = {}, route, studentFirstName;
  const as = name => client(server.base, sessions[name]);
  const ago = minutes => new Date(Date.now() - minutes * 60_000).toISOString();
  const body = (extra = {}) => ({ routeId: route, kind: "breakdown", summary: "Flat tyre on the way to school; replacement bus called.", occurredAt: ago(5), ...extra });
  const report = (name, extra) => as(name)("POST", "/api/transport/incident-reports", body(extra));
  const asRole = async (role, user, school, sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true),set_config('app.membership_role',$3,true)", [ID.d1, user, role, school]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const code = c => e => [c].flat().includes(e.code);
  const refused = ["42501", "23514"]; // row security, or the guard's own 'route not found' when the route isn't visible
  const INSERT = "INSERT INTO transport_incident_reports(district_id,route_id,run_id,kind,summary,riders_on_board,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7::timestamptz) RETURNING id";
  const ins = (who, over = {}) => { const v = { route, run: null, kind: "delay", summary: "Road closed.", riders: null, at: ago(5), ...over };
    return who(INSERT, [ID.d1, v.route, v.run, v.kind, v.summary, v.riders, v.at]); };
  const asA = (sql, params) => asRole("driver", DRV_A, ID.s1, sql, params);
  const asB = (sql, params) => asRole("driver", DRV_B, ID.s1, sql, params);
  const asP1 = (sql, params) => asRole("principal", USERS.p1[0], ID.s1, sql, params);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [id, sub] of [[DRV_A, "trn05-a"], [DRV_B, "trn05-b"]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$3,$4,$5)", [id, idp.issuer, sub, `Driver ${sub}`, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)", [id, ID.d1, ID.s1]);
    }
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "p1", "p2", "vp1", "t1", "pa", "pu"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    for (const sub of ["trn05-a", "trn05-b"]) sessions[sub] = await login(server.base, idp, sub, { email: `${sub}@test.invalid`, email_verified: true });
    const r = await as("p1")("POST", "/api/transport/routes", { name: "TRN-05 route", busLabel: "Bus 5", direction: "am", driverUserId: DRV_A, stops: [{ name: "Oak Stop" }] });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    route = r.body.data.id;
    studentFirstName = (await admin.query("SELECT display_name FROM students WHERE school_id=$1 AND length(split_part(display_name,' ',1))>=3 LIMIT 1", [ID.s1])).rows[0].display_name.split(" ")[0];
  });
  afterEach(async () => {
    await admin.query("DELETE FROM transport_incident_reports; DELETE FROM transport_runs");
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("the assigned driver reports; the principal and superintendent read, follow up and close; a driver reads only their own", async () => {
    const r = await report("trn05-a", { ridersOnBoard: 12 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const d = r.body.data;
    assert.deepEqual([d.kind, d.status, d.ridersOnBoard, d.reportedBy, d.schoolId], ["breakdown", "open", 12, DRV_A, ID.s1]);
    assert.deepEqual(Object.keys(d).sort(), ["id", "kind", "occurredAt", "reportedAt", "reportedBy", "ridersOnBoard", "routeId", "schoolId", "status", "summary"], "no null keys, no student or location keys");
    const m = await report("p1", { runId: undefined, summary: "Manager noted a delay at the depot.", kind: "delay" });
    assert.equal(m.status, 201, JSON.stringify(m.body));
    assert.equal("ridersOnBoard" in m.body.data, false, "an absent rider count is omitted");
    assert.equal((await as("trn05-a")("GET", "/api/transport/incident-reports")).body.data.length, 1, "a driver sees only their own");
    assert.equal((await as("trn05-b")("GET", "/api/transport/incident-reports")).body.data.length, 0);
    for (const who of ["p1", "supt1"]) assert.equal((await as(who)("GET", "/api/transport/incident-reports?status=open")).body.data.length, 2, who);
    assert.equal((await as("p2")("GET", "/api/transport/incident-reports")).body.data.length, 0, "another school's principal sees nothing");
    const f = await as("p1")("POST", `/api/transport/incident-reports/${d.id}/follow-up`, { note: "Spoke with the depot; tyre replaced." });
    assert.deepEqual([f.status, f.body.data?.status], [200, "followed_up"], JSON.stringify(f.body));
    const c = await as("supt1")("POST", `/api/transport/incident-reports/${d.id}/close`, {});
    assert.deepEqual([c.status, c.body.data?.status], [200, "closed"], JSON.stringify(c.body));
    const row = (await admin.query("SELECT follow_up_by,closed_by FROM transport_incident_reports WHERE id=$1", [d.id])).rows[0];
    assert.deepEqual([row.follow_up_by, row.closed_by], [USERS.p1[0], USERS.supt1[0]], "the database set who");
    const audits = (await admin.query("SELECT action,detail FROM audit_events WHERE resource_type='transport_incident_report'")).rows;
    assert.ok(audits.length >= 5 && audits.every(a => !/tyre|depot|Spoke/.test(String(a.detail ?? ""))), "audit events carry ids and counts only");
  });

  it("refuses who may not, bad input, names and health words, and out-of-order steps", async () => {
    for (const who of ["t1", "pa", "pu"]) { const r = await report(who); assert.equal(r.status, 403, `${who} cannot report: ${JSON.stringify(r.body)}`); }
    assert.equal((await report("trn05-b")).status, 403, "a driver who does not drive the route");
    assert.equal((await report("p2")).status, 404, "another school's principal can't see the route");
    for (const bad of [{ kind: "fight" }, { summary: "  " }, { summary: "x".repeat(1001) }, { ridersOnBoard: -1 }, { ridersOnBoard: 1.5 }, { ridersOnBoard: 201 }, { occurredAt: "not a date" },
      { routeId: "nope" }, { runId: "nope" }, { lat: 1, lng: 2 }, { studentId: ID.alice }])
      assert.equal((await report("trn05-a", bad)).status, 400, JSON.stringify(bad));
    assert.equal((await report("trn05-a", { occurredAt: new Date(Date.now() + 3_600_000).toISOString() })).status, 400, "not in the future");
    for (const [text, kind] of [[`${studentFirstName} threw a bottle`, "student_name"], ["Child had a seizure and needed medication", "health"], ["Pupil sent for detention after a fight", "discipline"]]) {
      const r = await report("trn05-a", { summary: text });
      assert.deepEqual([r.status, r.body.error, r.body.kind], [400, "note_not_allowed", kind], text);
    }
    const ok = (await report("trn05-a")).body.data.id, step = (who, p, b = {}) => as(who)("POST", `/api/transport/incident-reports/${ok}/${p}`, b);
    assert.equal((await step("trn05-a", "follow-up", { note: "Done." })).status, 403, "a driver can't follow up");
    for (const who of ["t1", "pa"]) assert.equal((await step(who, "close")).status, 403, who);
    assert.equal((await step("p2", "follow-up", { note: "Done." })).status, 404, "another school's principal can't see the report");
    assert.equal((await step("p1", "close")).status, 409, "close before follow-up");
    assert.equal((await step("p1", "follow-up", {})).status, 400, "a follow-up needs a note");
    assert.equal((await step("p1", "follow-up", { note: `${studentFirstName} was upset` })).body.error, "note_not_allowed");
    assert.equal((await step("p1", "follow-up", { note: "Done." })).status, 200);
    assert.equal((await step("p1", "follow-up", { note: "Again." })).status, 409, "no second follow-up");
    assert.equal((await step("p1", "close", { x: 1 })).status, 400);
    assert.equal((await step("p1", "close")).status, 200);
    assert.equal((await step("p1", "close")).status, 409, "closed stays closed");
  });

  // Rows as the superuser, so the guard doesn't restamp them; `age` is minutes since the newest report.
  const seedReports = (status, count, age, summary) => admin.query(`INSERT INTO transport_incident_reports(district_id,school_id,route_id,kind,summary,occurred_at,reported_by,reported_at,status,follow_up_note,follow_up_by,follow_up_at,closed_by,closed_at)
    SELECT $1::uuid,$2::uuid,$3::uuid,'delay',$4::text,t.at,$5::uuid,t.at,$6::text,
      CASE WHEN $6::text='closed' THEN 'Done.' END, CASE WHEN $6::text='closed' THEN $7::uuid END, CASE WHEN $6::text='closed' THEN now() END,
      CASE WHEN $6::text='closed' THEN $7::uuid END, CASE WHEN $6::text='closed' THEN now() END
    FROM (SELECT now() - ($8::int + g) * interval '1 minute' AS at FROM generate_series(1,$9::int) g) t`,
  [ID.d1, ID.s1, route, summary, DRV_A, status, USERS.p1[0], age, count]);
  const readers = ["trn05-a", "p1", "supt1"];
  const page = async (who, query = "") => { const r = await as(who)("GET", `/api/transport/incident-reports${query}`); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };

  it("an old open report comes before 200 newer closed ones", async () => {
    await seedReports("closed", 200, 0, "Closed.");
    await seedReports("open", 1, 1000, "Old open.");
    for (const who of readers) {
      const first = await page(who);
      assert.deepEqual([first.data.length, first.data[0].summary, first.data[0].status, first.page.nextOffset], [200, "Old open.", "open", 200], who);
      const last = await page(who, "?offset=200");
      assert.deepEqual([last.data.length, last.page.nextOffset], [1, null], who);
      assert.deepEqual((await page(who, "?status=open")).data.map(r => r.summary), ["Old open."], who);
      const closed = await page(who, "?status=closed");
      assert.deepEqual([closed.data.length, closed.page.nextOffset, closed.data.every(r => r.status === "closed")], [200, null, true], who);
    }
  });

  it("201 open reports span two pages with none repeated or missed; other drivers and schools see none on either", async () => {
    // One shared time: only the id tie-break keeps the pages apart.
    await seedReports("open", 201, 0, "Open.");
    await admin.query("UPDATE transport_incident_reports SET reported_at=now()");
    for (const who of readers) for (const filter of ["", "status=open&"]) {
      const first = await page(who, `?${filter}`), second = await page(who, `?${filter}offset=${first.page.nextOffset}`);
      assert.deepEqual([first.data.length, second.data.length, second.page.nextOffset], [200, 1, null], who);
      assert.equal(new Set([...first.data, ...second.data].map(r => r.id)).size, 201, who);
    }
    for (const who of ["trn05-b", "p2"]) for (const query of ["", "?offset=200"]) {
      const none = await page(who, query);
      assert.deepEqual([none.data.length, none.page.nextOffset], [0, null], who + query);
    }
    assert.equal((await as("p1")("GET", "/api/transport/incident-reports?status=nope&offset=200")).status, 400);
    for (const who of ["t1", "pa", "pu"]) assert.equal((await as(who)("GET", "/api/transport/incident-reports?offset=200")).status, 403, who);
  });

  it("a vice principal acts as the school's principal here, as they already do for routes", async () => {
    assert.equal((await report("vp1")).status, 201);
  });

  it("a report's time must fit the linked run", async () => {
    const run1 = (await admin.query("INSERT INTO transport_runs(district_id,school_id,route_id,driver_user_id,service_date,started_at) VALUES($1,$2,$3,$4,eduos_school_today($2),now() - interval '30 minutes') RETURNING id", [ID.d1, ID.s1, route, DRV_A])).rows[0].id;
    assert.equal((await report("trn05-a", { runId: run1, occurredAt: ago(1) })).status, 201);
    assert.equal((await report("trn05-a", { runId: run1, occurredAt: ago(600) })).status, 400, "before the run started");
    const other = (await as("p1")("POST", "/api/transport/routes", { name: "Other", busLabel: "Bus 6", direction: "pm", driverUserId: DRV_B, stops: [{ name: "Elm" }] })).body.data.id;
    assert.equal((await report("p1", { routeId: other, runId: run1, occurredAt: ago(1) })).status, 400, "a run of another route");
  });

  it("the runtime role can do no more than the API (direct SQL)", async () => {
    await assert.rejects(() => ins(asB), code(refused), "a driver who does not drive the route");
    await assert.rejects(() => ins((s, p) => asRole("parent", USERS.pa[0], ID.s1, s, p)), code(refused));
    await assert.rejects(() => ins((s, p) => asRole("pupil", USERS.pu[0], ID.s1, s, p)), code(refused));
    await assert.rejects(() => ins((s, p) => asRole("principal", USERS.p2[0], ID.s2, s, p)), code(refused), "another school's principal");
    await assert.rejects(() => ins(asA, { at: new Date(Date.now() + 3_600_000).toISOString() }), code("23514"), "future");
    await assert.rejects(() => ins(asA, { riders: 201 }), code("23514"));
    await assert.rejects(() => ins(asA, { kind: "fight" }), code("23514"));
    await assert.rejects(() => ins(asA, { summary: "Child needed an inhaler" }), code("23514"), "screened text");
    await assert.rejects(() => asA("INSERT INTO transport_incident_reports(district_id,route_id,kind,summary,occurred_at,status) VALUES($1,$2,'delay','x',now(),'closed')", [ID.d1, route]), code("42501"), "status isn't a granted column");
    assert.equal((await ins(asA)).rowCount, 1);
    assert.equal((await ins(asP1)).rowCount, 1, "a principal may report too");
    // Existing report to act on.
    const id = (await admin.query("INSERT INTO transport_incident_reports(district_id,school_id,route_id,kind,summary,occurred_at,reported_by) VALUES($1,$2,$3,'delay','Seed.',now() - interval '1 minute',$4) RETURNING id", [ID.d1, ID.s1, route, DRV_A])).rows[0].id;
    assert.equal((await asA("UPDATE transport_incident_reports SET status='followed_up', follow_up_note='x' WHERE id=$1", [id])).rowCount, 0, "a driver can't follow up");
    assert.equal((await asRole("principal", USERS.p2[0], ID.s2, "UPDATE transport_incident_reports SET status='followed_up', follow_up_note='x' WHERE id=$1", [id])).rowCount, 0, "another school");
    await assert.rejects(() => asP1("UPDATE transport_incident_reports SET summary='changed' WHERE id=$1", [id]), code("42501"), "summary isn't a granted column");
    await assert.rejects(() => asP1("UPDATE transport_incident_reports SET follow_up_by=$2 WHERE id=$1", [id, DRV_A]), code("42501"), "who isn't a granted column");
    await assert.rejects(() => asP1("UPDATE transport_incident_reports SET status='closed' WHERE id=$1", [id]), code("23514"), "skips follow-up");
    await assert.rejects(() => asP1("UPDATE transport_incident_reports SET status='followed_up' WHERE id=$1", [id]), code("23514"), "no note");
    await assert.rejects(() => asP1("UPDATE transport_incident_reports SET status='followed_up', follow_up_note='Spoke with ' || $2 WHERE id=$1", [id, studentFirstName]), code("23514"), "screened note");
    await assert.rejects(() => asP1("DELETE FROM transport_incident_reports WHERE id=$1", [id]), code("42501"));
    const ok = await asP1("UPDATE transport_incident_reports SET status='followed_up', follow_up_note='Spoke with the depot.' WHERE id=$1 RETURNING follow_up_by, follow_up_at IS NOT NULL AS stamped", [id]);
    assert.deepEqual([ok.rows[0].follow_up_by, ok.rows[0].stamped], [USERS.p1[0], true]);
    const closed = (await admin.query("INSERT INTO transport_incident_reports(district_id,school_id,route_id,kind,summary,occurred_at,reported_by,status,follow_up_note,follow_up_by,follow_up_at,closed_by,closed_at) VALUES($1,$2,$3,'delay','Seed.',now() - interval '1 minute',$4,'closed','Done.',$5,now(),$5,now()) RETURNING id", [ID.d1, ID.s1, route, DRV_A, USERS.p1[0]])).rows[0].id;
    await assert.rejects(() => asP1("UPDATE transport_incident_reports SET status='closed' WHERE id=$1", [closed]), code("23514"), "a closed report can't be closed again");
    assert.equal((await asB("SELECT 1 FROM transport_incident_reports")).rowCount, 0, "a driver reads only their own");
    assert.equal((await asRole("parent", USERS.pa[0], ID.s1, "SELECT 1 FROM transport_incident_reports")).rowCount, 0);
  });
});
