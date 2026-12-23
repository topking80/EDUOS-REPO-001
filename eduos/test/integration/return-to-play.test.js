// ATH-07D (db/384): return-to-play holds against the real runtime role, with local ClamAV and bucket stand-ins.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const CONDITION = /injur|concuss|illness|removed_by_coach|reason|medical/i;
// The eligibility view may say "Not medically cleared" under "reasons"; it never names a condition.
const SCREEN = /injur|concuss|illness|removed_by_coach/i;

describe("ATH-07D return-to-play holds", { skip: !PG_URL }, () => {
  let db, admin, idp, server, env, team, coachHold, concussion, failPut = false;
  const sessions = {}, actors = {}, files = new Map();
  const pdf = Buffer.from("%PDF-1.4\n%%EOF");
  const status = `/api/students/${ID.alice}/return-to-play`;
  const as = who => client(server.base, sessions[who]);
  const place = (who, reason) => as(who)("POST", status, { reason });
  const step = (who, hold, doneOn) => as(who)("POST", `/api/return-to-play/${hold}/steps`, { doneOn });
  const lift = async (who, hold, credential = "MD", body = pdf) => {
    const r = await fetch(`${server.base}/api/return-to-play/${hold}/lift`, { method: "POST", body, headers: { cookie: sessions[who].cookie,
      "content-type": "application/octet-stream", "x-csrf-token": sessions[who].csrf, "x-clinician-credential": credential } });
    return { status: r.status, ...await r.json() };
  };
  const day = async n => (await admin.query("SELECT (current_date + $1::int)::text AS d", [n])).rows[0].d;
  const count = async (q, args) => (await admin.query(q, args)).rowCount;
  const owner = async q => { // bypasses the guard trigger, as only a test may
    await admin.query("SET session_replication_role = replica");
    try { await admin.query(q); } finally { await admin.query("SET session_replication_role = DEFAULT"); }
  };
  const sql = async (who, query, args) => {
    const c = new pg.Client(db.appUrl);
    await c.connect();
    try {
      const [id, role, school, district] = actors[who];
      await c.query("SELECT set_config('app.user_id',$1,false),set_config('app.role',$2,false),set_config('app.school_id',$3,false),set_config('app.district_id',$4,false)",
        [id, role, school || "", district]);
      return (await c.query(query, args)).rows;
    } finally { await c.end(); }
  };
  const notices = async user => (await admin.query("SELECT title, body FROM notification_outbox WHERE recipient_user_id=$1 AND channel='in_app' AND kind='health' ORDER BY created_at, body", [user])).rows;
  const clam = net.createServer(sock => {
    let buf = Buffer.alloc(0);
    sock.on("data", data => {
      buf = Buffer.concat([buf, data]);
      if (buf.length >= 14 && buf.subarray(-4).equals(Buffer.alloc(4)))
        sock.end(buf.includes("infected") ? "stream: test FOUND\0" : buf.includes("down") ? "ERROR\0" : "stream: OK\0");
    });
  });
  const storage = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    if (req.method === "PUT") {
      if (failPut) res.statusCode = 500;
      else files.set(req.url, Buffer.concat(chunks));
      res.end();
    } else if (req.method === "DELETE") { files.delete(req.url); res.end(); }
    else res.end(files.get(req.url));
  });

  before(async () => {
    for (const service of [clam, storage]) await new Promise(resolve => service.listen(0, "127.0.0.1", resolve));
    db = await createDatabase();
    idp = await startIdp();
    env = baseEnv({ SESSION_CACHE_TTL_MS: "60000", OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app,
      MEDIA_S3_ENDPOINT: `http://127.0.0.1:${storage.address().port}`, MEDIA_S3_REGION: "us-east-1", MEDIA_S3_BUCKET: "test-files",
      MEDIA_S3_PATH_STYLE: "true", MEDIA_S3_ACCESS_KEY_ID: "AKTEST", MEDIA_S3_SECRET_ACCESS_KEY: crypto.randomUUID(),
      CLAMAV_HOST: "127.0.0.1", CLAMAV_PORT: String(clam.address().port) });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl);
    await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["pa", "pb", "pu", "t1", "tp", "p1", "vp1", "supt1"]) {
      const [id,,, [[d, s, role]]] = USERS[name];
      actors[name] = [id, role, ID[s], ID[d]];
      sessions[name] = await login(server.base, idp, name, { email_verified: true });
    }
    for (const [name, role, school, district = ID.d1] of [["n1", "nurse", ID.s1], ["n2", "nurse", ID.s2], ["n3", "nurse", ID.sd2, ID.d2],
      ["at", "athletic_trainer", ID.s1], ["at2", "athletic_trainer", ID.s2], ["it", "it_admin", null], ["cos", "chief_of_staff", null],
      ["ad", "teacher", ID.s1], ["c2", "teacher", ID.s1]]) {
      const email = name + "@test.edu";
      const { rows: [u] } = await admin.query("INSERT INTO users(oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$2,$3) RETURNING id", [idp.issuer, name, email]);
      await admin.query("INSERT INTO memberships(user_id,district_id,role,school_id,is_default) VALUES($1,$2,$3,$4,true)", [u.id, district, role, school]);
      actors[name] = [u.id, role, school, district];
      sessions[name] = await login(server.base, idp, name, { email, email_verified: true });
    }
    team = (await as("p1")("POST", "/api/activities", { kind: "sport", title: "Soccer", status: "published" })).body.data.id;
    const other = (await as("p1")("POST", "/api/activities", { kind: "sport", title: "Tennis", status: "published" })).body.data.id;
    for (const [activity, student] of [[team, ID.alice], [other, ID.bob]])
      await admin.query("INSERT INTO activity_roster_entries(district_id,school_id,activity_id,student_id,added_by) VALUES($1,$2,$3,$4,$5)", [ID.d1, ID.s1, activity, student, USERS.p1[0]]);
    for (const [activity, coach] of [[team, USERS.t1[0]], [other, actors.c2[0]]])
      await admin.query("INSERT INTO activity_staff(district_id,school_id,activity_id,user_id,staff_role,assigned_by) VALUES($1,$2,$3,$4,'coach',$5)", [ID.d1, ID.s1, activity, coach, USERS.p1[0]]);
    await admin.query("INSERT INTO school_athletic_directors(district_id,school_id,user_id,assigned_by) VALUES($1,$2,$3,$4)", [ID.d1, ID.s1, actors.ad[0], USERS.p1[0]]);
    await admin.query("INSERT INTO student_physical_clearances(district_id,school_id,student_id,cleared_on,expires_on,recorded_by) VALUES ($1,$2,$3,current_date-10,current_date+300,$4)",
      [ID.d1, ID.s1, ID.alice, actors.n1[0]]);
    for (let i = 1; i <= 6; i++) await admin.query("INSERT INTO attendance_events(district_id,student_id,event_date,status) VALUES ($1,$2,current_date-$3::int,'present')", [ID.d1, ID.alice, i]);
  });
  after(async () => {
    await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop();
    storage.close(); clam.close();
  });

  it("lets only the athlete's own coach mark removed from play, and shows coaches, directors and leaders only Not cleared", async () => {
    for (const [who, reason] of [["c2", "removed_by_coach"], ["t1", "injury"], ["ad", "removed_by_coach"], ["p1", "removed_by_coach"], ["n1", "removed_by_coach"], ["pa", "removed_by_coach"]])
      assert.equal((await place(who, reason)).status, 404, `${who} ${reason}`);
    assert.equal((await place("t1", "benched")).status, 400);
    const r = await place("t1", "removed_by_coach");
    assert.equal(r.status, 201, JSON.stringify(r.body));
    coachHold = r.body.data.id;
    assert.deepEqual(Object.keys(r.body.data).sort(), ["cleared", "id"]);
    assert.equal((await place("t1", "removed_by_coach")).body.error, "hold_open");
    for (const who of ["t1", "ad", "p1", "vp1", "pu"]) assert.deepEqual((await as(who)("GET", status)).body.data, { cleared: false }, who);
    const list = (await as("t1")("GET", `/api/activities/${team}/physicals`)).body.data;
    assert.equal(list.students[0].status, "not_cleared");
    assert.equal(list.summary.not_cleared, 1);
    const elig = (await as("t1")("GET", `/api/activities/${team}/eligibility`)).body.data;
    assert.deepEqual(elig.students[0].reasons, [{ rule: "physical", text: "Not medically cleared" }]);
    for (const body of [list, elig]) assert.doesNotMatch(JSON.stringify(body), SCREEN);
    for (const who of ["t1", "ad", "p1"]) assert.equal((await lift(who, coachHold)).status, 404, who);
    for (const user of [USERS.pa[0], USERS.tp[0]])
      assert.deepEqual(await notices(user), [{ title: "Sports clearance", body: "Sports clearance update for Alice. Open EduOS to see it." }]);
    assert.deepEqual(await notices(USERS.t1[0]), [], "the coach who marked is not told");
  });

  it("gives the nurse and trainer reasons and steps, logged once per read; everyone else gets 404 and nothing in direct SQL", async () => {
    const r = await place("at", "concussion");
    assert.equal(r.status, 201);
    concussion = r.body.data.id;
    assert.deepEqual((await notices(USERS.t1[0])).map(n => n.body), ["Alice is not cleared to play."]);
    const before = await count("SELECT FROM ho_read_log WHERE record_type='rtp_hold'");
    const full = (await as("n1")("GET", status)).body.data;
    assert.equal(full.cleared, false);
    assert.deepEqual(full.holds.map(h => h.reason).sort(), ["concussion", "removed_by_coach"]);
    assert.equal(full.steps.length, 5);
    assert.deepEqual(full.credentials, ["MD", "DO", "NP", "PA"]);
    assert.equal((await as("at")("GET", status)).status, 200);
    assert.equal(await count("SELECT FROM ho_read_log WHERE record_type='rtp_hold' AND rows_read=2"), before + 2);
    const family = (await as("pa")("GET", status)).body.data;
    assert.equal(family.cleared, false);
    assert.deepEqual(family.holds.map(h => h.steps.length).sort(), [0, 5]);
    assert.deepEqual(family.holds.find(h => h.steps.length).steps[0], { name: "Light aerobic activity", doneOn: null });
    assert.doesNotMatch(JSON.stringify(family), CONDITION);
    assert.equal(await count("SELECT FROM ho_read_log WHERE record_type='rtp_steps' AND user_id=$1", [USERS.pa[0]]), 1);
    for (const who of ["supt1", "tp", "c2", "it", "cos", "n2", "n3", "at2", "pb"]) {
      assert.equal((await as(who)("GET", status)).status, 404, who);
      assert.equal((await step(who, concussion, await day(-1))).status, 404, who);
      assert.equal((await as(who)("POST", `/api/return-to-play/${concussion}/note-link`, {})).status, 404, who);
    }
    for (const who of ["t1", "ad", "p1", "vp1", "pu"]) {
      assert.equal((await step(who, concussion, await day(-1))).status, 404, who);
      assert.equal((await as(who)("POST", `/api/return-to-play/${concussion}/note-link`, {})).status, 404, who);
    }
    for (const who of ["t1", "ad", "p1", "vp1", "supt1", "tp", "c2", "it", "cos", "n2", "n3", "at2", "pb", "pu"]) {
      assert.deepEqual(await sql(who, "SELECT * FROM eduos_rtp_holds($1)", [ID.alice]), [], who);
      assert.deepEqual(await sql(who, "SELECT eduos_rtp_place($1,'injury') AS id", [ID.alice]), [{ id: null }], who);
      assert.deepEqual(await sql(who, "SELECT * FROM eduos_rtp_step($1,current_date)", [concussion]), [], who);
      assert.deepEqual(await sql(who, "SELECT eduos_rtp_lift($1,'MD',NULL,NULL,NULL) AS id", [concussion]), [{ id: null }], who);
      assert.deepEqual(await sql(who, "SELECT * FROM eduos_rtp_notice_targets($1)", [concussion]), [], who);
      if (who !== "pu") assert.deepEqual(await sql(who, "SELECT * FROM eduos_rtp_family($1)", [ID.alice]), [], who);
    }
    for (const who of ["supt1", "c2", "it", "cos", "n2", "n3", "at2", "pb"])
      assert.deepEqual(await sql(who, "SELECT eduos_rtp_held($1) AS held", [ID.alice]), [{ held: null }], who);
    await assert.rejects(sql("n1", "SELECT eduos_retention_feature_rtp_holds('{}')"), /permission denied/);
    for (const table of ["ho_rtp_holds", "ho_rtp_steps", "ho_rtp_notes"])
      for (const q of ["SELECT * FROM", "DELETE FROM", "INSERT INTO", "UPDATE"])
        await assert.rejects(sql("n1", `${q} ${table}${q === "INSERT INTO" ? " DEFAULT VALUES" : q === "UPDATE" ? " SET district_id=district_id" : ""}`), /permission denied/);
  });

  it("records the district's steps in order, at most one a day, and lets the superintendent set the list", async () => {
    for (const who of ["n1", "p1"]) assert.equal((await as(who)("PUT", "/api/health/settings/return-to-play", { concussionSteps: ["A"], clearanceCredentials: ["MD"] })).status, 403, who);
    await assert.rejects(sql("n1", "SELECT eduos_rtp_save_rules(ARRAY['A'],ARRAY['MD'])"), /superintendent_required/);
    for (const bad of [{ concussionSteps: [], clearanceCredentials: ["MD"] }, { concussionSteps: ["x".repeat(81)], clearanceCredentials: ["MD"] },
      { concussionSteps: ["A"], clearanceCredentials: ["md"] }, { concussionSteps: ["A"], clearanceCredentials: ["MD", "MD"] }])
      assert.equal((await as("supt1")("PUT", "/api/health/settings/return-to-play", bad)).status, 400, JSON.stringify(bad));
    const steps = ["Light aerobic activity", "Moderate  activity", "Heavy non-contact activity", "Full-contact practice", "Return to competition"];
    const saved = await as("supt1")("PUT", "/api/health/settings/return-to-play", { concussionSteps: steps, clearanceCredentials: ["MD", "DO", "NP", "PA", "AT"] });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.data.concussionSteps[1], "Moderate activity");
    assert.deepEqual((await as("n1")("GET", "/api/health/settings")).body.data.clearanceCredentials, ["MD", "DO", "NP", "PA", "AT"]);
    assert.equal((await lift("at", concussion)).error, "retention_not_set");
    assert.equal((await as("supt1")("PUT", "/api/health/settings/physical-forms", { physicalFormRetentionDays: 30 })).status, 200);
    assert.equal((await lift("at", concussion)).error, "steps_incomplete");
    await owner(`UPDATE ho_rtp_holds SET placed_at=now()-interval '10 days' WHERE id='${concussion}'`);
    assert.equal((await step("at", coachHold, await day(-9))).status, 404, "only a concussion hold has steps");
    assert.equal((await step("t1", concussion, await day(-9))).status, 404);
    assert.equal((await step("at", concussion, await day(-20))).body.error, "invalid_step_date");
    assert.equal((await step("at", concussion, await day(2))).body.error, "invalid_step_date");
    assert.equal((await step("at", concussion, "2026-02-31")).status, 400);
    assert.deepEqual((await step("at", concussion, await day(-9))).body.data, { step: 1, total: 5 });
    for (const n of [-9, -10]) assert.equal((await step("n1", concussion, await day(n))).body.error, "one_step_a_day");
    for (const [i, n] of [-8, -7, -6, -5].entries()) assert.equal((await step(i % 2 ? "n1" : "at", concussion, await day(n))).body.data.step, i + 2);
    assert.equal((await step("at", concussion, await day(-4))).body.error, "steps_complete");
    assert.equal(await count("SELECT FROM ho_rtp_steps WHERE hold_id=$1", [concussion]), 5);
    const expected = [];
    for (const n of [-9, -8, -7, -6, -5]) expected.push(await day(n));
    assert.deepEqual((await as("pa")("GET", status)).body.data.holds.find(h => h.steps.length).steps.map(s => s.doneOn), expected, "the guardian's plain step list");
    await assert.rejects(admin.query("UPDATE ho_rtp_steps SET done_on=done_on-1"), /append_only/);
    await assert.rejects(admin.query("UPDATE ho_rtp_holds SET reason='injury' WHERE id=$1", [concussion]), /append_only/);
  });

  it("lifts only with a stored, scanned clinician's note, and never with the trainer's own note for a concussion", async () => {
    assert.equal((await lift("at", concussion, "AT")).error, "trainer_cannot_clear_concussion");
    assert.equal((await lift("at", concussion, "XY")).error, "credential_not_allowed");
    assert.equal((await lift("at", concussion, "md")).status, 400);
    for (const [body, code] of [["", 400], ["bad.pdf", 400], ["%PDF-infected", 422], ["%PDF-down", 503], [Buffer.alloc(10485761), 413]])
      assert.equal((await lift("at", concussion, "MD", body)).status, code);
    assert.equal(await count("SELECT FROM audit_events WHERE resource_type='rtp_note' AND action='blocked' AND detail IS NULL AND resource_id IS NULL"), 5);
    failPut = true;
    try { assert.equal((await lift("at", concussion)).status, 503); } finally { failPut = false; }
    assert.equal(files.size, 0);
    assert.equal(await count("SELECT FROM ho_rtp_notes"), 0);
    assert.equal(await count("SELECT FROM ho_rtp_holds WHERE lifted_at IS NULL"), 2);
    const r = await lift("at", concussion, "MD");
    assert.equal(r.status, 201, JSON.stringify(r));
    assert.equal((await lift("n1", concussion)).status, 404, "already lifted");
    assert.deepEqual((await notices(USERS.t1[0])).map(n => n.body), ["Alice is not cleared to play.", "Alice is not cleared to play."], "the coach's mark is still open");
    assert.deepEqual((await as("t1")("GET", status)).body.data, { cleared: false });
    assert.equal((await lift("n1", coachHold, "AT")).status, 201, "the district allows AT for a hold that isn't a concussion");
    assert.deepEqual((await notices(USERS.t1[0])).map(n => n.body).at(-1), "Alice is cleared to play.");
    for (const who of ["t1", "ad", "p1", "pu", "pa"]) assert.equal((await as(who)("GET", status)).body.data.cleared, true, who);
    assert.deepEqual((await as("t1")("GET", `/api/activities/${team}/eligibility`)).body.data.students[0].reasons, []);
    assert.equal((await as("t1")("GET", `/api/activities/${team}/physicals`)).body.data.students[0].status, "cleared");
    const done = (await as("n1")("GET", status)).body.data.holds.find(h => h.id === concussion);
    assert.equal(done.credential, "MD");
    assert.equal(done.steps.length, 5);
    assert.equal(files.size, 2);
  });

  it("opens the clearance note through a one-use link for the nurse and trainer only, logged", async () => {
    for (const who of ["t1", "ad", "p1", "pa", "n2", "at2"])
      assert.equal((await as(who)("POST", `/api/return-to-play/${concussion}/note-link`, {})).status, 404, who);
    const { url, expiresInSeconds } = (await as("n1")("POST", `/api/return-to-play/${concussion}/note-link`, {})).body.data;
    assert.equal(expiresInSeconds, 60);
    assert.equal((await as("at")("GET", url)).status, 404, "bound to the reader");
    const opens = await Promise.all([as("n1")("GET", url), as("n1")("GET", url)]);
    assert.deepEqual(opens.map(o => o.status).sort(), [200, 404]);
    assert.equal(opens.find(o => o.status === 200).body, pdf.toString());
    assert.equal(await count("SELECT FROM ho_read_log WHERE record_type='rtp_note'"), 1);
  });

  it("keeps everything from audit events and notices but IDs, counts and plain words", async () => {
    const events = (await admin.query("SELECT action, resource_id::text AS id, detail FROM audit_events WHERE resource_type IN ('rtp_hold','rtp_step','rtp_note')")).rows;
    assert.ok(events.length >= 10);
    for (const e of events) {
      assert.notEqual(e.id, ID.alice);
      assert.match(e.detail ?? "step=1", /^step=\d$/);
    }
    const bodies = (await admin.query("SELECT title, body FROM notification_outbox WHERE kind='health'")).rows;
    assert.ok(bodies.length >= 6);
    for (const b of bodies) assert.doesNotMatch(`${b.title} ${b.body}`, CONDITION);
  });

  it("gives a trainer at another school, an ended trainer and a restricted guardian nothing", async () => {
    const illness = (await place("n1", "illness")).body.data.id;
    await admin.query("INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by) VALUES($1,$2,$3,$4,'court_order','Court order on file',$5)",
      [ID.d1, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0]]);
    const told = (await notices(USERS.pa[0])).length;
    await place("at", "injury");
    assert.equal((await notices(USERS.pa[0])).length, told, "no notice to a restricted guardian");
    assert.equal((await notices(USERS.tp[0])).length, told + 1, "the other guardian is told");
    assert.equal((await as("pa")("GET", status)).status, 404);
    assert.deepEqual(await sql("pa", "SELECT * FROM eduos_rtp_family($1)", [ID.alice]), []);
    await admin.query("UPDATE activity_roster_entries SET status='inactive' WHERE activity_id=$1", [team]);
    assert.equal((await as("at")("GET", status)).status, 404, "a trainer reads only athletes on active rosters");
    assert.equal((await step("at", illness, await day(0))).status, 404);
    await admin.query("UPDATE activity_roster_entries SET status='active' WHERE activity_id=$1", [team]);
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [actors.at[0]]);
    assert.equal((await as("at")("GET", status)).status, 404, "cached session after membership ended");
    assert.equal((await place("at", "injury")).status, 404);
    assert.deepEqual(await sql("at", "SELECT * FROM eduos_rtp_holds($1)", [ID.alice]), []);
    for (const who of ["at2", "n2", "n3"]) assert.equal((await as(who)("GET", status)).status, 404, who);
  });

  it("purges lifted holds after the retention period, queues the note files, and stops under a legal hold", async () => {
    await owner("UPDATE ho_rtp_holds SET placed_at=placed_at-interval '40 days', lifted_at=lifted_at-interval '31 days' WHERE lifted_at IS NOT NULL");
    const notes = (await admin.query("SELECT id FROM ho_rtp_notes")).rows.map(r => `health/${ID.d1}/rtp-notes/${r.id}`);
    assert.equal(notes.length, 2);
    for (const hold of [true, false]) {
      await admin.query(`INSERT INTO district_policy_bundles(district_id,bundle_id,release_id,version,sha256,key_fingerprint,bundle,received_by)
        VALUES($1,$2,'test',$3,repeat('a',64),repeat('b',32),$4,$5)`, [ID.d1, String(hold), hold ? 1 : 2,
        { effective_from: "2000-01-01", policies: [{ id: "records.legal_hold", value: hold }] }, USERS.supt1[0]]);
      const r = await run(["src/retention.js"], { ...baseEnv(), DATABASE_URL: db.ownerUrl });
      assert.equal(r.code, 0, r.out);
      assert.equal(await count("SELECT FROM ho_rtp_holds"), hold ? 4 : 2);
      assert.equal(await count("SELECT FROM storage_deletions WHERE storage_key = ANY($1)", [notes]), hold ? 0 : 2);
    }
    assert.equal(await count("SELECT FROM ho_rtp_holds WHERE lifted_at IS NULL"), 2, "open holds stay");
    assert.equal(await count("SELECT FROM ho_rtp_steps"), 0);
  });
});
