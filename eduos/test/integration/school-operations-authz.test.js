// School operations work queues: the server enforces who may read, write,
// change and escalate, whatever the app shows (Phase 6 review, finding 4).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const STAFF = { it1: ["it_admin", null], nurse1: "nurse", counselor1: "counselor", maint1: "maintenance", lunch1: "lunch_staff", maint2: ["maintenance", "s2"],
  maint3: ["maintenance", "sd2", "d2"], p3: ["principal", "sd2", "d2"] };

describe("school operations authorization against real PostgreSQL", { skip }, () => {
  let itId, db, idp, server, admin, s = {}, item = {}, staffId = {};
  const as = name => client(server.base, s[name]);
  const add = (name, domain, body) => as(name)("POST", `/api/school-operations/${domain}`, { kind: "other", priority: "normal", summary: `${domain} task`, ...body });

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [sub, v] of Object.entries(STAFF)) {
      const [role, school, district = "d1"] = Array.isArray(v) ? v : [v, "s1"];
      const id = staffId[sub] = crypto.randomUUID();
      if (role === "it_admin") itId = id;
      await admin.query("INSERT INTO users(id, oidc_issuer, oidc_subject, display_name, email) VALUES ($1,$2,$3,$3,$4)", [id, idp.issuer, sub, `${sub}@d1.test`]);
      await admin.query("INSERT INTO memberships(user_id, district_id, school_id, role, is_default) VALUES ($1,$2,$3,$4,true)", [id, ID[district], school ? ID[school] : null, role]);
    }
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of [...Object.keys(STAFF), "p1", "p2", "vp1", "t1", "pa", "supt1", "supt2"]) s[name] = await login(server.base, idp, name, { email_verified: true });
    item.health = (await add("nurse1", "health_office", { kind: "supply" })).body.data.id;
    item.counseling = (await add("counselor1", "counseling", { kind: "schedule_change" })).body.data.id;
    item.facilities = (await add("maint1", "facilities", { kind: "repair", details: "Hinge on the gym door" })).body.data.id;
    for (const id of Object.values(item)) assert.ok(id);
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("filters before the active and historical caps and pages tied work without scope drift", async () => {
    const center = "/api/school-operations/command-center", queue = "/api/school-operations/facilities";
    const read = async (path, who = "p2") => {
      const r = await as(who)("GET", path);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      return r.body;
    };
    // School two starts empty. Equal timestamps and priority force the ID tie-break.
    const fixture = await admin.query(`INSERT INTO school_service_work
      (district_id,school_id,domain,kind,summary,status,priority,created_by)
      SELECT $1,$2,CASE WHEN n<=250 THEN 'meal_service' ELSE 'facilities' END,
        'other','Synthetic queue '||n,CASE WHEN n>251 THEN 'completed' ELSE 'open' END,
        CASE WHEN n=251 THEN 'normal' ELSE 'urgent' END,$3
      FROM generate_series(1,351) n RETURNING id,domain,status`, [ID.d1,ID.s2,USERS.p2[0]]);
    const ids = new Set(fixture.rows.map(r => r.id));
    try {
      const board = await read(center), history = await read(queue);
      assert.equal(board.data.work.length, 250);
      assert.equal(board.page.nextOffset, 250);
      assert.ok(board.data.work.every(r => r.domain === "meal_service"));
      assert.equal(history.data.length, 100);
      assert.equal(history.page.nextOffset, 100);
      assert.ok(history.data.every(r => r.status === "completed"));
      const filtered = await read(center + "?domain=facilities&status=open");
      assert.deepEqual(filtered.data.summary, board.data.summary);
      assert.equal(filtered.page.returned, 1);
      const active = await read(queue + "?status=active", "maint2");
      assert.equal(active.page.nextOffset, null);
      assert.deepEqual(active.data.map(r => r.id), [filtered.data.work[0].id]);
      assert.equal((await read(queue + "?status=completed")).page.returned, 100);

      for (const path of [center, queue]) {
        const seen = [];
        let offset = 0;
        do {
          const result = await read(path + "?limit=80&offset=" + offset);
          const rows = path === center ? result.data.work : result.data;
          assert.equal(result.page.returned, rows.length);
          assert.equal(result.page.offset, offset);
          seen.push(...rows.map(r => r.id));
          offset = result.page.nextOffset;
          if (offset !== null) {
            assert.equal(rows.length, 80);
            assert.equal(offset, seen.length);
          }
          assert.ok(seen.length <= 351);
        } while (offset !== null);
        const expected = fixture.rows.filter(r => path === center ? r.status === "open" : r.domain === "facilities");
        assert.equal(seen.length, expected.length);
        assert.deepEqual(new Set(seen), new Set(expected.map(r => r.id)));
        for (const who of ["p1", "supt2"]) {
          const result = await read(path + "?status=active", who);
          assert.ok((path === center ? result.data.work : result.data).every(r => !ids.has(r.id)));
        }
        for (const q of ["limit=0", "limit=251", "offset=-1", "offset=1.5", "limit=1&limit=2", "status=lost", "domain=unknown"])
          assert.equal((await as("p2")("GET", path + "?" + q)).status, 400, q);
        assert.equal((await as("t1")("GET", path + "?limit=1")).status, 403);
      }
      assert.equal((await as("maint2")("GET", center + "?domain=meal_service")).status, 403);
      assert.equal((await as("p2")("GET", center + "?status=completed")).status, 400);
      assert.equal((await as("p2")("GET", queue + "?limit=101")).status, 400);
    } finally {
      await admin.query("DELETE FROM school_service_work WHERE id=ANY($1::uuid[])", [[...ids]]);
    }
  });

  it("restricted queues can't be read by other teams, teachers or families", async () => {
    for (const [who, domain] of [["maint1", "health_office"], ["maint1", "counseling"], ["nurse1", "counseling"], ["counselor1", "health_office"],
      ["lunch1", "health_office"], ["t1", "health_office"], ["pa", "counseling"], ["t1", "facilities"]]) {
      const r = await as(who)("GET", `/api/school-operations/${domain}`);
      assert.equal(r.status, 403, `${who} read ${domain}`);
    }
    assert.equal((await as("nurse1")("GET", "/api/school-operations/health_office")).body.data.length, 1);
    for (const who of ["t1", "pa"]) assert.equal((await as(who)("GET", "/api/school-operations/command-center")).status, 403, who);
  });

  it("health and counseling items never accept free-text details, and only their team adds them", async () => {
    assert.equal((await add("nurse1", "health_office", { details: "Student X has asthma" })).status, 400);
    assert.equal((await add("counselor1", "counseling", { details: "Session notes" })).status, 400);
    assert.equal((await add("maint1", "health_office", {})).status, 403);
    assert.equal((await add("p1", "counseling", {})).status, 201, "principals file in every queue (owner decision, 6 December; db/244)");
    assert.equal((await add("t1", "facilities", { details: "Anything" })).status, 400, "a teacher's report carries no details (db/433)");
    assert.equal((await add("pa", "facilities", {})).status, 403);
  });

  it("a team changes only its own domain's items", async () => {
    const set = (who, domain, id, status) => as(who)("POST", `/api/school-operations/${domain}/${id}/status`, { status });
    assert.equal((await set("maint1", "health_office", item.health, "cancelled")).status, 403, "maintenance closing a health-office item");
    assert.equal((await set("nurse1", "facilities", item.facilities, "completed")).status, 403, "nurse closing a work order");
    assert.equal((await set("lunch1", "counseling", item.counseling, "cancelled")).status, 403);
    assert.equal((await set("t1", "facilities", item.facilities, "completed")).status, 403);
    assert.equal((await set("maint1", "facilities", item.facilities, "in_progress")).status, 200);
    assert.equal((await set("vp1", "health_office", item.health, "in_progress")).status, 200, "leads can move any domain at their school");
  });

  it("only leads escalate, and only at their own school or district", async () => {
    const esc = (who, domain, id) => as(who)("POST", `/api/school-operations/${domain}/${id}/escalate`, {});
    for (const who of ["maint1", "nurse1", "t1", "pa"]) assert.equal((await esc(who, "facilities", item.facilities)).status, 403, who);
    assert.equal((await esc("p2", "facilities", item.facilities)).status, 404, "another school's principal");
    assert.equal((await esc("supt2", "facilities", item.facilities)).status, 404, "another district");
    assert.equal((await esc("p1", "facilities", item.facilities)).status, 200);
  });

  it("nobody changes another school's or district's work", async () => {
    assert.equal((await as("maint2")("POST", `/api/school-operations/facilities/${item.facilities}/status`, { status: "cancelled" })).status, 404, "same role, other school");
    assert.equal((await as("p2")("POST", `/api/school-operations/health_office/${item.health}/status`, { status: "cancelled" })).status, 404);
    assert.equal((await as("supt2")("POST", `/api/school-operations/counseling/${item.counseling}/status`, { status: "cancelled" })).status, 404);
    assert.equal((await as("maint2")("GET", "/api/school-operations/facilities")).body.data.length, 0, "other school's queue is empty");
    const st = (await admin.query("SELECT status FROM school_service_work WHERE id=$1", [item.counseling])).rows[0].status;
    assert.equal(st, "open");
  });

  // 37.7.3 broken connections: GET/POST /api/school-operations/:domain was
  // registered first and answered "command-center", "schedules" and
  // "notification-preferences" as if they were work-queue domains (403).
  it("the command center, schedules and reminder settings are reachable, not swallowed by /:domain", async () => {
    for (const who of ["p1", "vp1", "supt1", "nurse1", "maint1"]) {
      const r = await as(who)("GET", "/api/school-operations/command-center");
      assert.equal(r.status, 200, `${who} command center: ${JSON.stringify(r.body)}`);
      assert.ok(Array.isArray(r.body.data.summary) && Array.isArray(r.body.data.work), who);
    }
    const sched = await as("p1")("GET", "/api/school-operations/schedules");
    assert.equal(sched.status, 200, JSON.stringify(sched.body));
    const made = await as("p1")("POST", "/api/school-operations/schedules", { domain: "facilities", kind: "inspection", summary: "Check fire doors", cadence: "weekly", nextRunAt: new Date(Date.now() + 86400000).toISOString() });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal((await as("t1")("GET", "/api/school-operations/schedules")).status, 403);
    const prefs = await as("p1")("GET", "/api/school-operations/notification-preferences");
    assert.equal(prefs.status, 200, JSON.stringify(prefs.body));
    assert.equal(typeof prefs.body.data.in_app_enabled, "boolean");
  });

  it("only school leads create, run and toggle their own schedules", async () => {
    const path = "/api/school-operations/schedules";
    const body = { domain: "facilities", kind: "inspection", summary: "Check doors", cadence: "weekly", nextRunAt: new Date().toISOString() };
    const other = await as("p2")("POST", path, body);
    assert.equal(other.status, 201);
    const id = other.body.data.id;
    for (const who of ["supt1", "it1"]) {
      const list = await as(who)("GET", path);
      assert.equal(list.status, 200);
      assert.ok(list.body.data.some(row => row.id === id));
      assert.equal((await as(who)("POST", path, { ...body, schoolId: ID.s2 })).status, 403);
      assert.equal((await as(who)("POST", path + "/run-due")).status, 403);
      assert.equal((await as(who)("POST", `${path}/${id}/active`, { active: false })).status, 403);
    }
    for (const who of ["p1", "vp1"]) {
      assert.equal((await as(who)("POST", path, { ...body, schoolId: ID.s2 })).status, 403);
      assert.equal((await as(who)("POST", `${path}/${id}/active`, { active: false })).status, 404);
      const own = await as(who)("POST", path, body);
      assert.equal(own.status, 201);
      const run = await as(who)("POST", path + "/run-due");
      assert.equal(run.status, 200, JSON.stringify(run.body));
      assert.equal(run.body.data.generatedCount, 1);
      assert.equal((await as(who)("POST", `${path}/${own.body.data.id}/active`, { active: false })).status, 200);
    }
    for (const [role, user, school] of [["superintendent", USERS.supt1[0], ""], ["it_admin", itId, ""],
      ["principal", USERS.p1[0], ID.s1], ["principal", USERS.vp1[0], ID.s1]]) {
      const c = new pg.Client(db.appUrl);
      await c.connect();
      try {
        await c.query("SELECT set_config('app.district_id',$1,false),set_config('app.school_id',$2,false),set_config('app.role',$3,false),set_config('app.user_id',$4,false)", [ID.d1, school, role, user]);
        assert.equal((await c.query("SELECT id FROM school_operation_schedules WHERE id=$1", [id])).rowCount, school ? 0 : 1);
        assert.equal((await c.query("SELECT id FROM school_operation_schedules WHERE id=$1 FOR UPDATE", [id])).rowCount, 0);
        assert.equal((await c.query("UPDATE school_operation_schedules SET active=false WHERE id=$1", [id])).rowCount, 0);
        await assert.rejects(c.query(`INSERT INTO school_service_work(district_id,school_id,domain,kind,summary,created_by,schedule_id)
          VALUES($1,$2,'facilities','inspection','Doors',$3,$4)`, [ID.d1, school || ID.s2, user, id]), { code: "42501" });
        await assert.rejects(c.query(`INSERT INTO school_operation_schedules(district_id,school_id,domain,kind,summary,cadence,next_run_at,created_by)
          VALUES($1,$2,'facilities','inspection','Doors','weekly',now(),$3)`, [ID.d1, ID.s2, user]), { code: "42501" });
      } finally { await c.end(); }
    }
    assert.equal((await as("p2")("POST", path + "/run-due")).body.data.generatedCount, 1);
  });

  it("the API's own run opens each due schedule's work order once, at its own school, for the leader who set it up", async () => {
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    Object.assign(process.env, env, { NODE_OPTIONS: "", DATABASE_URL: db.appUrl }); // the module reads its configuration when it loads
    const { runDueSchedules } = await import("../../src/school-operations-automation-routes.js");
    const runtime = new pg.Pool({ connectionString: db.appUrl, max: 1 }); // one connection, so a leaked setting would show
    try {
      await admin.query("UPDATE school_operation_schedules SET active=false");
      const plan = async (who, { school = ID.s1, district = ID.d1, domain = "facilities", cadence = "weekly", next, active = true }) => (await admin.query(`INSERT INTO school_operation_schedules
          (district_id,school_id,domain,kind,summary,cadence,next_run_at,created_by,active) VALUES($1,$2,$3,'inspection','Auto check',$4,$5,$6,$7) RETURNING id`,
        [district, school, domain, cadence, next, staffId[who] || USERS[who][0], active])).rows[0].id;
      const ago = days => new Date(Date.now() - days * 86400000);
      const late = await plan("p1", { next: ago(30) }), vp = await plan("vp1", { next: ago(0.01), domain: "health_office" });
      const two = await plan("p2", { school: ID.s2, next: ago(1) }), three = await plan("p3", { school: ID.sd2, district: ID.d2, next: ago(1) });
      const later = await plan("p1", { next: ago(-1) }), paused = await plan("p1", { next: ago(1), active: false });
      assert.equal((await runDueSchedules({ db: runtime })).created, 4);
      const opened = async id => (await admin.query("SELECT district_id,school_id,created_by,status,assigned_to FROM school_service_work WHERE schedule_id=$1", [id])).rows;
      for (const [id, district, school, by] of [[late, ID.d1, ID.s1, USERS.p1[0]], [vp, ID.d1, ID.s1, USERS.vp1[0]], [two, ID.d1, ID.s2, USERS.p2[0]], [three, ID.d2, ID.sd2, staffId.p3]])
        assert.deepEqual(await opened(id), [{ district_id: district, school_id: school, created_by: by, status: "open", assigned_to: null }], "one order, though a month late");
      for (const id of [later, paused]) assert.deepEqual(await opened(id), []);
      const next = (await admin.query("SELECT min(next_run_at) AS n FROM school_operation_schedules WHERE id=ANY($1)", [[late, vp, two, three]])).rows[0].n;
      assert.ok(next > new Date(), "each moves to its next turn");
      assert.equal((await runDueSchedules({ db: runtime })).created, 0, "not twice");
      const trail = (await admin.query("SELECT actor_user_id AS u,detail FROM audit_events WHERE resource_type='school_operation_schedules' AND detail LIKE '%automatic' ORDER BY detail,u")).rows;
      assert.deepEqual(trail.map(r => r.detail), Array(4).fill("generated=1; automatic"));
      assert.deepEqual(trail.map(r => r.u).sort(), [USERS.p1[0], USERS.vp1[0], USERS.p2[0], staffId.p3].sort());
      // A monthly job set for the 31st keeps to the end of a short month.
      const month = await plan("p1", { cadence: "monthly", next: new Date("2025-01-31T12:00:00Z") });
      assert.equal((await runDueSchedules({ db: runtime })).created, 1);
      assert.equal((await admin.query("SELECT next_run_at AS n FROM school_operation_schedules WHERE id=$1", [month])).rows[0].n.getUTCDate(), 28);
      // The pool goes back without the leader's settings.
      assert.equal((await runtime.query("SELECT coalesce(current_setting('app.user_id',true),'') AS u")).rows[0].u, "");
    } finally { await runtime.end(); }
  });

  it("APP-13: a facilities work order opens, is assigned within its school, and closes", async () => {
    const opened = await add("maint1", "facilities", { kind: "repair", summary: "Repair classroom cabinet" });
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    const { id, status } = opened.body.data;
    assert.equal(status, "open");
    const path = `/api/school-operations/facilities/${id}/assign`;
    const dueAt = new Date(Date.now() + 86400000).toISOString();
    const assign = (who, assignedTo) => as(who)("POST", path, { assignedTo, dueAt });
    const deny = async (who, assignee, expectedStatus, error) => {
      const r = await assign(who, assignee);
      assert.equal(r.status, expectedStatus, `${who}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.error, error, who);
    };
    for (const who of ["maint1", "nurse1", "t1", "pa"])
      await deny(who, staffId.maint1, 403, "operations_assignment_denied");
    for (const assignee of [staffId.nurse1, USERS.t1[0], staffId.maint2, staffId.maint3])
      await deny("p1", assignee, 400, "assignee_not_active_in_school");
    await deny("p2", staffId.maint2, 404, "work_item_not_found");
    await deny("p3", staffId.maint3, 404, "work_item_not_found");
    const badCsrf = await client(server.base, { ...s.p1, csrf: "wrong" })("POST", path, { assignedTo: staffId.maint1, dueAt });
    assert.equal(badCsrf.status, 403);
    assert.equal(badCsrf.body.error, "csrf_validation_failed");
    assert.deepEqual((await admin.query("SELECT status, assigned_to, due_at FROM school_service_work WHERE id=$1", [id])).rows[0],
      { status: "open", assigned_to: null, due_at: null });

    const assigned = await assign("p1", staffId.maint1);
    assert.equal(assigned.status, 200, JSON.stringify(assigned.body));
    assert.equal(assigned.body.data.id, id);
    assert.equal(assigned.body.data.assigned_to, staffId.maint1);
    assert.equal(assigned.body.data.due_at, dueAt);
    assert.equal(assigned.body.data.status, "open");
    const board = await as("maint1")("GET", "/api/school-operations/command-center");
    assert.equal(board.status, 200, JSON.stringify(board.body));
    const task = board.body.data.work.find(row => row.id === id);
    assert.equal(task?.assigned_to, staffId.maint1);
    assert.equal(task?.due_at, dueAt);
    for (const who of ["maint2", "maint3"]) {
      const other = await as(who)("GET", "/api/school-operations/command-center");
      assert.equal(other.status, 200, JSON.stringify(other.body));
      assert.ok(!other.body.data.work.some(row => row.id === id), who);
    }

    const statusPath = `/api/school-operations/facilities/${id}/status`;
    assert.equal((await as("t1")("POST", statusPath, { status: "completed" })).status, 403);
    const closed = await as("maint1")("POST", statusPath, { status: "completed" });
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    assert.equal(closed.body.data.status, "completed");
    await deny("p1", staffId.maint1, 404, "work_item_not_found");
    const queue = await as("maint1")("GET", "/api/school-operations/facilities");
    assert.equal(queue.status, 200, JSON.stringify(queue.body));
    assert.equal(queue.body.data.find(row => row.id === id)?.status, "completed");
    assert.deepEqual((await admin.query("SELECT status, assigned_to, due_at FROM school_service_work WHERE id=$1", [id])).rows[0],
      { status: "completed", assigned_to: staffId.maint1, due_at: new Date(dueAt) });
    const audit = await admin.query("SELECT actor_user_id, action, outcome FROM audit_events WHERE resource_type='school_service_work' AND resource_id=$1 AND action='assign'", [id]);
    assert.deepEqual(audit.rows, [{ actor_user_id: USERS.p1[0], action: "assign", outcome: "success" }]);
  });
});
