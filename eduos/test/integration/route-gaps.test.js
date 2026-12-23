// Routes from docs/ROUTE-TEST-GAPS-2026-12-07.md that no test requested. Each
// has its positive case, who must not get in, and a malformed id (400, never
// 500). Rows that only set the scene are inserted directly.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const NIL = "00000000-0000-4000-8000-000000000000";

describe("routes that had no test", { skip }, () => {
  let db, idp, server, admin, s = {};
  const as = name => client(server.base, s[name]);
  const one = async (sql, params) => (await admin.query(sql, params)).rows[0];
  const uid = name => USERS[name][0];
  const refused = async (names, method, path, body, status = 403) => {
    for (const who of names) {
      const r = await as(who)(method, path, body);
      assert.equal(r.status, status, `${who} ${method} ${path}: ${JSON.stringify(r.body)}`);
    }
  };

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    // Twilio Verify answered inside the server process: every code is approved.
    const twilio = "data:text/javascript,const real=fetch;globalThis.fetch=(u,o)=>String(u).startsWith('https://verify.twilio.com/')?Promise.resolve(Response.json({status:'approved'})):real(u,o)";
    const env = baseEnv({ NODE_OPTIONS: `--import "${twilio}"`, TWILIO_ACCOUNT_SID: "AC0", TWILIO_AUTH_TOKEN: "t", TWILIO_VERIFY_SERVICE_SID: "VA0", OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, WEBHOOK_SIGNING_KEY: "w".repeat(40) });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "p1", "p2", "vp1", "t1", "pa", "pb", "pu"]) s[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("staff handoffs: only the named recipient in that school acknowledges, and bad input is 400", async () => {
    const post = (who, body) => as(who)("POST", "/api/staff-workspace/handoffs", body);
    await refused(["pa", "pu"], "POST", "/api/staff-workspace/handoffs", { summary: "x" });
    assert.equal((await post("t1", { summary: "" })).status, 400);
    assert.equal((await post("t1", { summary: "x", domain: "counseling" })).status, 400, "sensitive domains are refused");
    assert.equal((await post("t1", { summary: "x", toUserId: "not-a-uuid" })).status, 400);
    assert.equal((await post("t1", { summary: "x", toUserId: uid("p2") })).status, 400, "another school's staff");
    const made = await post("t1", { summary: "Gym door sticks", toUserId: uid("p1") });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const path = `/api/staff-workspace/handoffs/${made.body.data.id}/acknowledge`;
    assert.equal((await as("p1")("POST", "/api/staff-workspace/handoffs/not-a-uuid/acknowledge", {})).status, 400);
    await refused(["pa"], "POST", path, {});
    await refused(["t1", "p2", "vp1", "supt2"], "POST", path, {}, 404);
    assert.equal((await as("p1")("POST", path, {})).status, 200);
    const first = (await one("SELECT acknowledged_at AS at FROM school_staff_handoffs WHERE id=$1", [made.body.data.id])).at;
    assert.equal((await as("p1")("POST", path, {})).status, 404, "already acknowledged");
    assert.deepEqual((await one("SELECT acknowledged_at AS at FROM school_staff_handoffs WHERE id=$1", [made.body.data.id])).at, first, "the first acknowledgement time stands");
  });

  it("staff announcements: school leads publish to their own school; a bad expiry is 400", async () => {
    const path = "/api/staff-workspace/announcements";
    await refused(["t1", "pa", "supt1"], "POST", path, { title: "a", body: "b" });
    assert.equal((await as("p1")("POST", path, { title: "a" })).status, 400);
    assert.equal((await as("p1")("POST", path, { title: "a", body: "b", expiresAt: "next week" })).status, 400);
    const r = await as("p1")("POST", path, { title: "Fire drill", body: "Friday", audience: "everyone" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.data.audience, "all_staff");
    assert.equal((await one("SELECT school_id FROM school_staff_announcements WHERE id=$1", [r.body.data.id])).school_id, ID.s1);
  });

  it("an operation schedule is paused only by a lead of its own school", async () => {
    const id = (await one(`INSERT INTO school_operation_schedules(district_id,school_id,domain,kind,summary,cadence,next_run_at,created_by)
      VALUES($1,$2,'facilities','inspection','Weekly walk','weekly',now()+interval '1 day',$3) RETURNING id`, [ID.d1, ID.s1, uid("p1")])).id;
    const path = `/api/school-operations/schedules/${id}/active`;
    await refused(["t1", "pa", "supt1"], "POST", path, { active: false });
    await refused(["p2"], "POST", path, { active: false }, 404);
    assert.equal((await as("p1")("POST", path, { active: "no" })).status, 400);
    assert.equal((await as("p1")("POST", "/api/school-operations/schedules/not-a-uuid/active", { active: false })).status, 400);
    assert.equal((await one("SELECT active FROM school_operation_schedules WHERE id=$1", [id])).active, true);
    assert.equal((await as("p1")("POST", path, { active: false })).status, 200);
    assert.equal((await one("SELECT active FROM school_operation_schedules WHERE id=$1", [id])).active, false);
  });

  it("due-work notices go once, in app, to the school's leads, and only a lead dispatches them", async () => {
    await admin.query(`INSERT INTO school_service_work(district_id,school_id,domain,kind,summary,created_by,due_at)
      VALUES($1,$2,'health_office','visit','PRIVATE summary',$3,now()-interval '1 hour')`, [ID.d1, ID.s1, uid("p1")]);
    const path = "/api/school-operations/notifications/dispatch-due";
    await refused(["t1", "pa"], "POST", path, {});
    assert.equal((await as("p2")("POST", path, {})).body.data.checked, 0, "another school sees none of it");
    const first = await as("p1")("POST", path, {});
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.data.created, 2, "principal and vice principal");
    assert.equal((await as("p1")("POST", path, {})).body.data.created, 0, "not twice");
    const bodies = (await admin.query("SELECT title,body FROM notification_outbox WHERE kind='school_operations'")).rows;
    assert.ok(!JSON.stringify(bodies).includes("PRIVATE"), "no work detail in the notice");
  });

  it("library policy: staff read their school's, managers set it, and a bad school id is 400", async () => {
    await refused(["pa", "pu"], "GET", "/api/library/policy");
    assert.equal((await as("t1")("GET", "/api/library/policy")).body.data.defaults, true);
    await refused(["t1", "pa"], "PUT", "/api/library/policy", { loanDays: 7 });
    assert.equal((await as("p1")("PUT", "/api/library/policy", { loanDays: 0 })).status, 400);
    await refused(["p1"], "PUT", "/api/library/policy", { schoolId: ID.s2, loanDays: 7 });
    await refused(["p1"], "GET", `/api/library/policy?schoolId=${ID.s2}`, undefined, 200); // a school role is always read at its own school
    assert.equal((await as("supt1")("GET", "/api/library/policy?schoolId=not-a-uuid")).status, 400);
    assert.equal((await as("supt1")("PUT", "/api/library/policy", { schoolId: "not-a-uuid" })).status, 400);
    assert.equal((await as("supt2")("PUT", "/api/library/policy", { schoolId: ID.s1 })).status, 400, "another district's school");
    assert.equal((await as("p1")("PUT", "/api/library/policy", { loanDays: 7 })).status, 200);
    assert.equal((await as("t1")("GET", "/api/library/policy")).body.data.loan_days, 7);
    assert.equal((await as("p2")("GET", "/api/library/policy")).body.data.defaults, true);
  });

  it("library requests and intelligence stay inside the school and district", async () => {
    const id = (await one(`INSERT INTO library_resource_requests(district_id,school_id,request_type,title,requested_by) VALUES($1,$2,'purchase','Atlas',$3) RETURNING id`, [ID.d1, ID.s1, uid("p1")])).id;
    const path = `/api/library/requests/${id}/status`;
    await refused(["t1", "pa"], "POST", path, { status: "approved" });
    await refused(["p2"], "POST", path, { status: "approved" });
    await refused(["supt2"], "POST", path, { status: "approved" }, 404);
    assert.equal((await as("p1")("POST", path, { status: "lost" })).status, 400);
    assert.equal((await as("p1")("POST", "/api/library/requests/not-a-uuid/status", { status: "approved" })).status, 400);
    assert.equal((await as("p1")("POST", path, { status: "approved" })).status, 200);

    await admin.query(`INSERT INTO library_items(district_id,school_id,isbn,title,copy_count,available_count) VALUES
      ($1,$2,'9780000000001','Spare',3,3),($1,$3,'9780000000001','Spare',1,0)`, [ID.d1, ID.s2, ID.s1]);
    for (const view of ["overview", "recommendations"]) await refused(["pa", "pu"], "GET", `/api/library/intelligence/${view}`);
    const mine = (await as("p1")("GET", "/api/library/intelligence/overview")).body.data;
    assert.deepEqual(mine.schools.map(x => x.id), [ID.s1]);
    assert.equal(mine.totals.title_records, 1);
    assert.equal((await as("p1")("GET", "/api/library/intelligence/recommendations")).body.data.transferCandidates.length, 1);
    assert.equal((await as("p2")("GET", "/api/library/intelligence/recommendations")).body.data.transferCandidates.length, 0, "S2 is not the school that ran out");
    assert.equal((await as("supt2")("GET", "/api/library/intelligence/overview")).body.data.totals.title_records, 0);
  });

  it("apps: the directory, usage and licence changes are scoped by district and school", async () => {
    const app = (await one(`INSERT INTO apps(district_id,owner_school_id,name,vendor,launch_url,integration_type,created_by) VALUES($1,$2,'Maps','V','https://example.test','link',$3) RETURNING id`, [ID.d1, ID.s1, uid("p1")])).id;
    const licence = (await one(`INSERT INTO app_licenses(district_id,app_id,seat_limit,starts_on,created_by) VALUES($1,$2,10,current_date,$3) RETURNING id`, [ID.d1, app, uid("p1")])).id;
    const dir = (await as("supt2")("GET", "/api/schools/directory")).body.data;
    assert.deepEqual(dir.map(x => x.id), [ID.sd2], "only the caller's district");
    await refused(["pa", "pu"], "GET", "/api/apps-usage");
    assert.equal((await as("supt1")("GET", "/api/apps-usage")).body.data.find(x => x.id === app).seatsLicensed, 10);
    assert.equal((await as("supt2")("GET", "/api/apps-usage")).body.data.length, 0);
    const path = `/api/apps/${app}/licenses/${licence}`;
    await refused(["t1", "pa", "p2"], "PATCH", path, { seatLimit: 1 });
    await refused(["supt2"], "PATCH", path, { seatLimit: 1 }, 404);
    assert.equal((await as("p1")("PATCH", path, {})).status, 400);
    assert.equal((await as("p1")("PATCH", path, { endsOn: "2000-01-01" })).status, 400, "ends before it starts");
    assert.equal((await as("p1")("PATCH", path, { seatLimit: 25 })).status, 200);
    assert.equal((await one("SELECT seat_limit FROM app_licenses WHERE id=$1", [licence])).seat_limit, 25);
  });

  it("notification preferences are a person's own, and SMS needs a verified phone", async () => {
    const path = "/api/me/notification-preferences";
    assert.equal((await as("pa")("PUT", path, { emailEnabled: "yes" })).status, 400);
    assert.equal((await as("pa")("PUT", path, { userId: uid("pb"), emailEnabled: true })).status, 400);
    assert.equal((await as("pa")("PUT", path, { smsEnabled: true })).status, 409);
    assert.equal((await as("pa")("PUT", path, { emailEnabled: true })).status, 200);
    assert.equal((await as("pa")("GET", path)).body.data.emailEnabled, true);
    assert.equal((await as("pb")("GET", path)).body.data.emailEnabled, false, "another family's is untouched");
    const checked = await as("pa")("POST", "/api/me/phone-verification/check", { phoneE164: "+15555550123", code: "123456" });
    assert.equal(checked.status, 200, JSON.stringify(checked.body));
    assert.equal((await as("pa")("PUT", path, { smsEnabled: true })).status, 200, "SMS once the phone is verified");
    const trail = (await admin.query("SELECT action,detail FROM audit_events WHERE resource_type='notification_preference' AND actor_user_id=$1", [uid("pa")])).rows;
    assert.equal(trail.length, 3);
    assert.ok(!JSON.stringify(trail).includes("5555550123"), "only the last four digits are logged");
  });

  it("the learning approvals queue is for school leads", async () => {
    await refused(["t1", "pa", "pu"], "GET", "/api/learning/approvals");
    const r = await as("p1")("GET", "/api/learning/approvals");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(Object.keys(r.body.data ?? r.body).sort(), ["lessons", "sources"]);
  });

  it("club approvals list only a family's own child", async () => {
    const club = (await one(`INSERT INTO school_activities(district_id,school_id,kind,title,created_by) VALUES($1,$2,'club','Chess',$3) RETURNING id`, [ID.d1, ID.s1, uid("p1")])).id;
    await admin.query(`INSERT INTO activity_memberships(district_id,school_id,activity_id,user_id,status) VALUES($1,$2,$3,$4,'pending')`, [ID.d1, ID.s1, club, uid("pu")]);
    await refused(["t1", "p1"], "GET", "/api/my/club-approvals");
    const list = async who => { const r = await as(who)("GET", "/api/my/club-approvals"); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.data ?? r.body; };
    assert.deepEqual((await list("pa")).map(x => x.student_name), ["Alice A"]);
    assert.equal((await list("pu")).length, 1);
    assert.equal((await list("pb")).length, 0, "another family");
  });

  it("arrival reconciliation and branding scopes refuse families and show only the caller's schools", async () => {
    await refused(["t1", "pa", "pu"], "GET", "/api/arrival/reconciliation");
    assert.equal((await as("p1")("GET", "/api/arrival/reconciliation")).status, 200);
    await refused(["t1", "pa"], "GET", "/api/branding/scopes");
    assert.deepEqual((await as("p1")("GET", "/api/branding/scopes")).body.data.map(x => x.scope), [ID.s1]);
    assert.deepEqual((await as("supt2")("GET", "/api/branding/scopes")).body.data.map(x => x.scope), ["district", ID.sd2]);
  });

  it("a bell schedule, coaching plan, announcement and Christie session end only for who may", async () => {
    const bell = (await one(`INSERT INTO school_bell_schedules(district_id,school_id,name,created_by) VALUES($1,$2,'Regular',$3) RETURNING id`, [ID.d1, ID.s1, uid("p1")])).id;
    let path = `/api/schools/bell-schedules/${bell}/archive`;
    await refused(["t1", "pa"], "POST", path, {});
    await refused(["p2", "supt2"], "POST", path, {}, 404);
    assert.equal((await as("p1")("POST", "/api/schools/bell-schedules/x/archive", {})).status, 400);
    assert.equal((await as("p1")("POST", path, {})).status, 200);
    assert.equal((await as("p1")("POST", path, {})).status, 404, "already archived");

    const plan = (await one(`INSERT INTO coaching_plans(district_id,owner_user_id,kind,title,sport,level,body) VALUES($1,$2,'practice','Warm up','track','ms','{}') RETURNING id`, [ID.d1, uid("t1")])).id;
    path = `/api/coaching/plans/${plan}/archive`;
    await refused(["pa"], "POST", path, {});
    await refused(["supt2"], "POST", path, {});
    assert.equal((await one("SELECT archived_at FROM coaching_plans WHERE id=$1", [plan])).archived_at, null);
    assert.equal((await as("t1")("POST", "/api/coaching/plans/x/archive", {})).status, 400);
    assert.equal((await as("t1")("POST", path, {})).status, 200);

    const note = (await one(`INSERT INTO comms_announcements(district_id,school_id,scope,title,body,audience,author_user_id) VALUES($1,$2,'school','Hi','There','{parent}',$3) RETURNING id`, [ID.d1, ID.s1, uid("p1")])).id;
    path = `/api/comms/announcements/${note}/remove`;
    await refused(["pa"], "POST", path, { reason: "wrong" });
    await refused(["p2", "supt2"], "POST", path, { reason: "wrong" }, 404);
    assert.equal((await as("p1")("POST", path, {})).status, 400);
    assert.equal((await as("p1")("POST", path, { reason: "wrong date" })).status, 200);

    assert.equal((await as("pu")("POST", "/api/christie/sessions/x/end", {})).status, 400);
    await refused(["pu"], "POST", `/api/christie/sessions/${NIL}/end`, {}, 404);
  });
});
