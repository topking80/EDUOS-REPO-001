// PHOTO-01 slice 1: student profile photos against real PostgreSQL as the runtime role, a mock
// S3 bucket and a mock clamd. Off until the superintendent turns it on; the school's leader adds a
// photo; a linked guardian approves it; only then does anyone besides the school's leader and that
// guardian see it. Display only: nothing here compares or identifies faces.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import net from "node:net";
import pg from "pg";
import sharp from "sharp";
import { signS3 } from "../../src/s3-storage.js";
import { PG_URL, ID, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const S3 = { region: "us-east-1", accessKeyId: `TEST${crypto.randomBytes(6).toString("hex").toUpperCase()}`, secretAccessKey: crypto.randomBytes(24).toString("base64url"), bucket: "eduos-media" };

describe("PHOTO-01 student profile photos against real PostgreSQL", { skip }, () => {
  let db, idp, server, admin, s3, clam, s = {}, photoId;
  const objects = new Map();
  const as = name => client(server.base, s[name]);
  const png = () => sharp({ create: { width: 200, height: 200, channels: 3, background: "#58a" } }).png().toBuffer();
  const upload = async (who, student, body, alt = "Alice smiling in a blue shirt") => {
    const csrf = (await as(who)("GET", "/api/csrf")).body.csrfToken;
    const r = await fetch(`${server.base}/api/students/${student}/profile-photo?alt=${encodeURIComponent(alt)}`, {
      method: "POST", body, headers: { cookie: s[who].cookie, "content-type": "image/png", "x-csrf-token": csrf } });
    return { status: r.status, body: await r.json() };
  };
  const photo = async (who, id) => fetch(`${server.base}/api/history/photos/${id}`, { headers: { cookie: s[who].cookie }, redirect: "manual" });
  const status = async (who, student = ID.alice) => (await as(who)("GET", `/api/students/${student}/profile-photo`));

  before(async () => {
    s3 = http.createServer((req, res) => {
      const u = new URL(req.url, "http://x"), chunks = [];
      req.on("data", c => chunks.push(c));
      req.on("end", () => {
        const path = decodeURIComponent(u.pathname), q = Object.fromEntries(u.searchParams);
        let valid = false;
        if (q["X-Amz-Signature"]) {
          const { "X-Amz-Signature": sig, "X-Amz-Algorithm": _a, "X-Amz-Credential": _c, "X-Amz-Date": d, "X-Amz-Expires": exp, "X-Amz-SignedHeaders": _sh, ...rest } = q;
          const date = new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${d.slice(9, 11)}:${d.slice(11, 13)}:${d.slice(13, 15)}Z`);
          valid = signS3({ method: req.method, host: req.headers.host, path, query: rest, ...S3, date, presign: Number(exp) }).signature === sig;
        } else if (req.headers.authorization) {
          const d = req.headers["x-amz-date"], signed = /SignedHeaders=([^,]+)/.exec(req.headers.authorization)[1].split(";");
          const headers = Object.fromEntries(signed.filter(h => !["host", "x-amz-date", "x-amz-content-sha256"].includes(h)).map(h => [h, req.headers[h]]));
          const date = new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${d.slice(9, 11)}:${d.slice(11, 13)}:${d.slice(13, 15)}Z`);
          valid = signS3({ method: req.method, host: req.headers.host, path, headers, ...S3, date, payloadHash: req.headers["x-amz-content-sha256"] }).signature === /Signature=([0-9a-f]+)/.exec(req.headers.authorization)[1];
        }
        if (!valid) { res.writeHead(403); return res.end("SignatureDoesNotMatch"); }
        if (req.method === "PUT") { objects.set(path, { body: Buffer.concat(chunks), type: req.headers["content-type"] }); res.writeHead(200); return res.end(); }
        const o = objects.get(path);
        if (!o) { res.writeHead(404); return res.end(); }
        if (req.method === "DELETE") { objects.delete(path); res.writeHead(204); return res.end(); }
        res.writeHead(200, { "content-type": o.type, "content-length": o.body.length }); res.end(req.method === "HEAD" ? undefined : o.body);
      });
    });
    await new Promise(r => s3.listen(0, "127.0.0.1", r));
    clam = net.createServer(sock => { let buf = Buffer.alloc(0);
      sock.on("data", d => { buf = Buffer.concat([buf, d]); if (buf.length >= 14 && buf.subarray(-4).equals(Buffer.alloc(4))) sock.end("stream: OK\0"); }); });
    await new Promise(r => clam.listen(0, "127.0.0.1", r));
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app,
      MEDIA_S3_ENDPOINT: `http://127.0.0.1:${s3.address().port}`, MEDIA_S3_REGION: S3.region, MEDIA_S3_BUCKET: S3.bucket, MEDIA_S3_PATH_STYLE: "true",
      MEDIA_S3_ACCESS_KEY_ID: S3.accessKeyId, MEDIA_S3_SECRET_ACCESS_KEY: S3.secretAccessKey, CLAMAV_HOST: "127.0.0.1", CLAMAV_PORT: String(clam.address().port) });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["t1", "p1", "p2", "supt1", "supt2", "pa", "pb", "pu"]) s[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); s3?.close(); clam?.close(); });

  it("off until the superintendent turns it on; nobody else can", async () => {
    assert.equal((await upload("p1", ID.alice, await png())).body.error, "photos_not_enabled");
    for (const who of ["p1", "t1", "pa"]) assert.equal((await as(who)("PUT", "/api/student-photos/settings", { enabled: true })).status, 403, who);
    // another district's superintendent sets only their own district's switch
    assert.equal((await as("supt2")("PUT", "/api/student-photos/settings", { enabled: true })).status, 200);
    assert.equal((await upload("p1", ID.alice, await png())).body.error, "photos_not_enabled", "district 2's switch does not enable district 1");
    assert.equal((await as("supt1")("PUT", "/api/student-photos/settings", { enabled: true })).status, 200);
  });

  it("only the student's school leader uploads; teachers, other schools and families cannot", async () => {
    for (const who of ["t1", "pa", "pb", "pu", "supt1"]) assert.notEqual((await upload(who, ID.alice, await png())).status, 201, who);
    assert.notEqual((await upload("p2", ID.alice, await png())).status, 201, "another school's principal");
    const r = await upload("p1", ID.alice, await png());
    assert.equal(r.status, 201, JSON.stringify(r.body));
    photoId = r.body.data.assetId;
    assert.equal(objects.size, 1, "only the processed copy is stored");
  });

  it("a pending photo is seen only by the school leader and a linked guardian", async () => {
    assert.equal((await photo("p1", photoId)).status, 302);
    assert.equal((await photo("pa", photoId)).status, 302);
    for (const who of ["t1", "pb", "pu", "supt1", "supt2", "p2"]) assert.equal((await photo(who, photoId)).status, 404, `${who} before approval`);
    const st = (await status("pa")).body.data;
    assert.equal(st.pending.assetId, photoId); assert.equal(st.canDecide, true); assert.equal(st.approved, null);
    assert.equal((await status("pb")).body.data?.pending ?? null, null, "another child's parent sees nothing pending");
  });

  it("only a linked guardian decides; approving shows the photo to those allowed to see the student", async () => {
    for (const who of ["p1", "t1", "pb", "pu", "supt1"]) assert.notEqual((await as(who)("POST", `/api/students/${ID.alice}/profile-photo/decision`, { decision: "approve" })).status, 200, who);
    assert.equal((await as("pa")("POST", `/api/students/${ID.alice}/profile-photo/decision`, { decision: "approve" })).status, 200);
    assert.equal((await photo("pa", photoId)).status, 302);
    assert.equal((await photo("pb", photoId)).status, 404, "an unrelated parent still cannot see it");
    assert.equal((await photo("supt2", photoId)).status, 404, "another district cannot see it");
    assert.equal((await status("pa")).body.data.approved.assetId, photoId);
  });

  it("a replacement stays pending, and the old approved photo shows until the guardian approves the new one", async () => {
    const r = await upload("p1", ID.alice, await png(), "Alice in a red jacket");
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const st = (await status("pa")).body.data;
    assert.equal(st.approved.assetId, photoId); assert.equal(st.pending.assetId, r.body.data.assetId);
    assert.equal((await as("pa")("POST", `/api/students/${ID.alice}/profile-photo/decision`, { decision: "reject" })).status, 200);
    assert.equal((await status("pa")).body.data.approved.assetId, photoId, "rejecting keeps the approved photo");
  });

  it("the assigned driver sees a rider's photo only while that route's run is in progress", async () => {
    const mk = async (id, sub) => {
      await admin.query("INSERT INTO users(id, oidc_issuer, oidc_subject, display_name, email) VALUES($1,$2,$3,$3,$4)", [id, idp.issuer, sub, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id, district_id, school_id, role, is_default) VALUES($1,$2,$3,'driver',true)", [id, ID.d1, ID.s1]);
      s[sub] = await login(server.base, idp, sub, { email_verified: true });
    };
    const D1 = "a0000000-0000-4000-8000-0000000000d1", D2 = "a0000000-0000-4000-8000-0000000000d2";
    await mk(D1, "photo-driver"); await mk(D2, "other-driver");
    const route = (await admin.query(`INSERT INTO transport_routes(district_id, school_id, name, bus_label, direction, driver_user_id, created_by)
        VALUES($1,$2,'Photo route','Bus 4','am',$3,$3) RETURNING id`, [ID.d1, ID.s1, D1])).rows[0].id;
    const stop = (await admin.query(`INSERT INTO transport_stops(district_id, school_id, route_id, seq, name, is_school) VALUES($1,$2,$3,1,'Corner',false) RETURNING id`, [ID.d1, ID.s1, route])).rows[0].id;
    await admin.query(`INSERT INTO transport_rider_assignments(district_id, school_id, route_id, stop_id, student_id, created_by) VALUES($1,$2,$3,$4,$5,$6)`, [ID.d1, ID.s1, route, stop, ID.alice, D1]);
    const otherRoute = (await admin.query(`INSERT INTO transport_routes(district_id, school_id, name, bus_label, direction, driver_user_id, created_by)
        VALUES($1,$2,'Other route','Bus 9','am',$3,$3) RETURNING id`, [ID.d1, ID.s1, D2])).rows[0].id;
    await admin.query(`INSERT INTO transport_stops(district_id, school_id, route_id, seq, name, is_school) VALUES($1,$2,$3,1,'Elsewhere',false)`, [ID.d1, ID.s1, otherRoute]);
    await admin.query(`INSERT INTO transport_runs(district_id, school_id, route_id, service_date, driver_user_id, status)
        VALUES($1,$2,$3,eduos_school_today($2),$4,'in_progress')`, [ID.d1, ID.s1, otherRoute, D2]);
    const approved = (await status("pa")).body.data.approved.assetId;
    // no run yet: nothing is shown to the driver
    assert.equal((await photo("photo-driver", approved)).status, 404, "before the run starts");
    assert.equal((await photo("other-driver", approved)).status, 404, "a driver of another in-progress route");
    const runId = (await admin.query(`INSERT INTO transport_runs(district_id, school_id, route_id, service_date, driver_user_id, status)
        VALUES($1,$2,$3,eduos_school_today($2),$4,'in_progress') RETURNING id`, [ID.d1, ID.s1, route, D1])).rows[0].id;
    assert.equal((await photo("photo-driver", approved)).status, 302, "during the run");
    const manifest = (await as("photo-driver")("GET", "/api/transport/today")).body.data;
    assert.equal(manifest.routes[0].stops[0].riders[0].photo.assetId, approved);
    assert.equal((await photo("other-driver", approved)).status, 404, "a driver of another route");
    // Each limit on "their own active run, today" on its own, then back.
    const during = async (change, undo, why) => {
      await admin.query(change); assert.equal((await photo("photo-driver", approved)).status, 404, why);
      await admin.query(undo); assert.equal((await photo("photo-driver", approved)).status, 302, `${why}: put back`);
    };
    await during(`UPDATE transport_runs SET service_date=service_date-1 WHERE id='${runId}'`, `UPDATE transport_runs SET service_date=service_date+1 WHERE id='${runId}'`, "a run left open from yesterday");
    await during(`UPDATE transport_runs SET driver_user_id='${D2}' WHERE id='${runId}'`, `UPDATE transport_runs SET driver_user_id='${D1}' WHERE id='${runId}'`, "someone else is driving this run");
    await during(`UPDATE transport_rider_assignments SET revoked_at=now() WHERE route_id='${route}'`, `UPDATE transport_rider_assignments SET revoked_at=NULL WHERE route_id='${route}'`, "the rider was taken off the route");
    await admin.query("UPDATE transport_runs SET status='completed', completed_at=now() WHERE id=$1", [runId]);
    assert.equal((await photo("photo-driver", approved)).status, 404, "after the run ends");
    assert.equal((await as("photo-driver")("GET", "/api/transport/today")).body.data.routes[0].stops[0].riders[0].photo, null);
  });

  it("a named crew member sees the photo of a learner in today's pick-up queue, and only then", async () => {
    const CREW = "a0000000-0000-4000-8000-0000000000c1", OTHER = "a0000000-0000-4000-8000-0000000000c2";
    for (const [id, sub] of [[CREW, "photo-secretary"], [OTHER, "photo-secretary-unnamed"]]) {
      await admin.query("INSERT INTO users(id, oidc_issuer, oidc_subject, display_name, email) VALUES($1,$2,$3,$3,$4)", [id, idp.issuer, sub, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id, district_id, school_id, role, is_default) VALUES($1,$2,$3,'school_secretary',true)", [id, ID.d1, ID.s1]);
      s[sub] = await login(server.base, idp, sub, { email_verified: true });
    }
    const approved = (await status("pa")).body.data.approved.assetId;
    assert.equal((await as("p1")("POST", "/api/dismissal-crew", { userId: CREW, role: "school_secretary" })).status, 201);
    assert.equal((await photo("photo-secretary", approved)).status, 404, "no pick-up event today yet");
    await admin.query(`INSERT INTO pickup_events(district_id, school_id, student_id, event, recorded_by, service_date)
        VALUES($1,$2,$3,'verified',$4,eduos_school_today($2))`, [ID.d1, ID.s1, ID.alice, CREW]);
    assert.equal((await photo("photo-secretary", approved)).status, 302, "learner is in today's queue");
    assert.equal((await photo("photo-secretary-unnamed", approved)).status, 404, "a secretary not named on the crew");
    const queue = await as("photo-secretary")("GET", "/api/pickup/queue");
    assert.equal(queue.body.data.waiting[0].photo.assetId, approved);

    const runtime = new pg.Client(db.appUrl);
    await runtime.connect();
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,false), set_config('app.school_id',$2,false),
        set_config('app.role','school_secretary',false), set_config('app.membership_role','school_secretary',false)`, [ID.d1, ID.s1]);
      for (const user of [CREW, OTHER]) {
        await runtime.query("SELECT set_config('app.user_id',$1,false)", [user]);
        const photos = await runtime.query("SELECT asset_id FROM eduos_student_photos_for(ARRAY[$1::uuid])", [ID.alice]);
        assert.deepEqual(photos.rows, user === CREW ? [{ asset_id: approved }] : []);
      }
    } finally { await runtime.end(); }
  });
  it("district and school restrictions: the stricter rule wins, families are unaffected, and only the right leader sets them", async () => {
    const approved = (await status("pa")).body.data.approved.assetId;
    const put = (who, body) => as(who)("PUT", "/api/student-photos/restrictions", body);
    assert.equal((await photo("photo-secretary", approved)).status, 302, "open before any restriction");
    // the superintendent restricts the pick-up queue district-wide
    assert.equal((await put("supt1", { place: "pickup", on: true })).status, 200);
    assert.equal((await photo("photo-secretary", approved)).status, 404, "district restriction hides it from the crew");
    assert.equal((await photo("pa", approved)).status, 302, "the family still sees their child");
    // a school-level restriction as well: lifting the district one leaves the school's in force
    assert.equal((await put("p1", { place: "pickup", on: true })).status, 200);
    assert.equal((await put("supt1", { place: "pickup", on: false })).status, 200);
    assert.equal((await photo("photo-secretary", approved)).status, 404, "the school's own restriction still applies");
    assert.equal((await put("p1", { place: "pickup", on: false })).status, 200);
    assert.equal((await photo("photo-secretary", approved)).status, 302, "open again once both are lifted");
    // who may set what
    assert.equal((await put("p2", { place: "pickup", on: true, schoolId: ID.s1 })).status, 403, "another school's principal");
    assert.equal((await put("p1", { place: "pickup", on: true, schoolId: ID.s2 })).status, 403, "a principal sets only their own school");
    assert.equal((await put("supt2", { place: "pickup", on: true, schoolId: ID.s1 })).status, 403, "another district's superintendent");
    for (const who of ["t1", "pa", "pu"]) assert.equal((await put(who, { place: "pickup", on: true })).status, 403, who);
    assert.equal((await put("supt1", { place: "faces", on: true })).status, 400, "unknown place");
    assert.equal((await photo("photo-secretary", approved)).status, 302, "none of the refused calls changed anything");
    // taking a new photo
    assert.equal((await put("p1", { place: "capture", on: true })).status, 200);
    assert.equal((await upload("p1", ID.alice, await png())).body.error, "photos_restricted");
    assert.equal((await put("p1", { place: "capture", on: false })).status, 200);
    // leaders read the list
    assert.equal((await as("supt1")("GET", "/api/student-photos/restrictions")).status, 200);
    assert.equal((await as("t1")("GET", "/api/student-photos/restrictions")).status, 403);
  });
  it("a family can withdraw the photo; staff stop seeing it, except while an emergency is active", async () => {
    const approved = (await status("pa")).body.data.approved.assetId;
    const wd = (who, withdrawn) => as(who)("PUT", `/api/students/${ID.alice}/profile-photo/withdrawal`, { withdrawn });
    assert.equal((await photo("photo-secretary", approved)).status, 302, "visible before withdrawal");
    assert.equal((await as("pa")("GET", `/api/students/${ID.alice}/profile-photo/withdrawal`)).body.data.withdrawn, false);
    // only a linked guardian withdraws
    for (const who of ["pb", "pu", "t1", "p1", "supt1"]) assert.equal((await wd(who, true)).status, 404, `${who} cannot withdraw`);
    assert.equal((await wd("pa", "yes")).status, 400, "withdrawn must be a boolean");
    assert.equal((await photo("photo-secretary", approved)).status, 302, "refused calls changed nothing");
    assert.equal((await wd("pa", true)).status, 200);
    assert.equal((await as("pa")("GET", `/api/students/${ID.alice}/profile-photo/withdrawal`)).body.data.withdrawn, true);
    assert.equal((await as("p1")("GET", `/api/students/${ID.alice}/profile-photo/withdrawal`)).body.data.withdrawn, true, "the school's leader can see it");
    assert.equal((await as("pb")("GET", `/api/students/${ID.alice}/profile-photo/withdrawal`)).status, 404, "an unrelated family cannot ask");
    assert.equal((await photo("photo-secretary", approved)).status, 404, "staff no longer see it");
    assert.equal((await photo("pa", approved)).status, 302, "the family still sees their child");
    // a drill is not an emergency; a live alert is
    const drill = (await as("supt1")("POST", "/api/district-alerts", { code: "intruder", isDrill: true })).body.data.id;
    assert.equal((await photo("photo-secretary", approved)).status, 404, "a drill does not lift the withdrawal");
    const live = (await as("supt1")("POST", "/api/district-alerts", { code: "intruder", isDrill: false })).body.data.id;
    assert.equal((await photo("photo-secretary", approved)).status, 302, "an active emergency keeps the photo visible to staff");
    // the same alert lifts a place restriction for identification, but a new photo is still not taken
    assert.equal((await as("supt1")("PUT", "/api/student-photos/restrictions", { place: "pickup", on: true })).status, 200);
    assert.equal((await photo("photo-secretary", approved)).status, 302, "restricted place still shows it during an emergency");
    assert.equal((await as("supt1")("PUT", "/api/student-photos/restrictions", { place: "capture", on: true })).status, 200);
    assert.equal((await upload("p1", ID.alice, await png())).body.error, "photos_restricted", "capture stays restricted");
    assert.equal((await as("supt1")("PUT", "/api/student-photos/restrictions", { place: "capture", on: false })).status, 200);
    // the alert ends: the withdrawal and the restriction take effect again
    assert.equal((await as("supt1")("POST", `/api/district-alerts/${live}/clear`, {})).status, 200);
    assert.equal((await photo("photo-secretary", approved)).status, 404, "withdrawal takes effect when the alert ends");
    assert.equal((await as("supt1")("PUT", "/api/student-photos/restrictions", { place: "pickup", on: false })).status, 200);
    assert.equal((await photo("photo-secretary", approved)).status, 404, "still withdrawn after the restriction is lifted");
    assert.equal((await as("supt1")("POST", `/api/district-alerts/${drill}/clear`, {})).status, 200);
    assert.equal((await wd("pa", false)).status, 200);
    assert.equal((await photo("photo-secretary", approved)).status, 302, "restored");
  });

  it("an alert past its expiry stops lifting a withdrawal, a live one still does", async () => {
    const approved = (await status("pa")).body.data.approved.assetId;
    const wd = (who, on) => as(who)("PUT", `/api/students/${ID.alice}/profile-photo/withdrawal`, { withdrawn: on });
    assert.equal((await wd("pa", true)).status, 200);
    assert.equal((await photo("photo-secretary", approved)).status, 404, "withdrawn, no alert");
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const weather = (await as("supt1")("POST", "/api/district-alerts", { code: "weather", isDrill: false, expiresAt })).body.data.id;
    assert.equal((await photo("photo-secretary", approved)).status, 302, "a live weather alert lifts the withdrawal");
    // Nothing marks an alert cleared when it expires, so age it in place (the triggers stay off for this one transaction).
    const age = async set => { await admin.query("BEGIN"); await admin.query("SET LOCAL session_replication_role = replica"); await admin.query(`UPDATE district_safety_alerts SET ${set} WHERE id=$1`, [weather]); await admin.query("COMMIT"); };
    await age("started_at = now() - interval '2 hours', expires_at = now() - interval '1 minute'");
    assert.equal((await photo("photo-secretary", approved)).status, 404, "an expired alert no longer lifts it, though its status is still active");
    await age("status = 'cleared', cleared_by = started_by, cleared_at = clock_timestamp()");
    assert.equal((await wd("pa", false)).status, 200);
  });

  it("two guardians withdrawing at the same moment both succeed", async () => {
    await admin.query("DELETE FROM student_photo_withdrawals WHERE student_id=$1", [ID.alice]);
    const guardian = "a0000000-0000-4000-8000-000000000006";
    const open = async () => {
      const c = new pg.Client(db.appUrl); await c.connect();
      await c.query(`SELECT set_config('app.district_id',$1,false), set_config('app.school_id',$2,false), set_config('app.role','parent',false),
        set_config('app.membership_role','parent',false), set_config('app.user_id',$3,false)`, [ID.d1, ID.s1, guardian]);
      return c;
    };
    const [first, second] = [await open(), await open()];
    try {
      await first.query("BEGIN");
      assert.equal((await first.query("SELECT eduos_student_photo_withdraw($1, true) AS ok", [ID.alice])).rows[0].ok, true);
      await second.query("BEGIN");
      const late = second.query("SELECT eduos_student_photo_withdraw($1, true) AS ok", [ID.alice]).then(r => ({ ok: r.rows[0].ok }), e => ({ error: e.code }));
      // wait until the second call is stuck behind the first one's uncommitted row
      for (let i = 0; i < 100; i++) {
        if ((await admin.query("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND state = 'active'")).rowCount) break;
        await new Promise(r => setTimeout(r, 50));
      }
      await first.query("COMMIT");
      assert.deepEqual(await late, { ok: true }, "the second withdrawal updates the row instead of failing on the primary key");
      await second.query("COMMIT");
    } finally { await first.end(); await second.end(); }
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM student_photo_withdrawals WHERE student_id=$1", [ID.alice])).rows[0].n, 1);
    await admin.query("DELETE FROM student_photo_withdrawals WHERE student_id=$1", [ID.alice]);
  });

  it("the runtime role cannot read or write a photo's file record directly, other media is unaffected", async () => {
    const approved = (await status("pa")).body.data.approved.assetId;
    // an ordinary (activity) media row needs its activity asset first
    const club = (await as("p1")("POST", "/api/activities", { kind: "club", title: "Photo test club", status: "published" })).body.data;
    const other = (await admin.query(`INSERT INTO activity_media_assets(district_id,school_id,activity_id,media_kind,storage_key,mime_type,byte_size,uploaded_by)
      VALUES($1,$2,$3,'image','k/1.jpg','image/jpeg',1000,'a0000000-0000-4000-8000-000000000003') RETURNING id`, [ID.d1, ID.s1, club.id])).rows[0].id;
    await admin.query(`INSERT INTO private_media_objects(asset_id,district_id,school_id,storage_key,media_kind,mime_type,byte_size)
      VALUES ($1,$2,$3,'activity/other','image','image/jpeg',10)`, [other, ID.d1, ID.s1]);
    const runtime = new pg.Client(db.appUrl); await runtime.connect();
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,false), set_config('app.school_id',$2,false), set_config('app.role','principal',false),
        set_config('app.membership_role','principal',false)`, [ID.d1, ID.s1]);
      const count = id => runtime.query("SELECT count(*)::int AS n FROM private_media_objects WHERE asset_id=$1", [id]).then(r => r.rows[0].n);
      assert.equal(await count(other), 1, "an ordinary media row is still visible");
      assert.equal((await runtime.query("UPDATE private_media_objects SET byte_size = 11 WHERE asset_id=$1", [other])).rowCount, 1, "and writable");
      assert.equal(await count(approved), 0, "a profile photo's record is hidden from the runtime role");
      assert.equal((await runtime.query("UPDATE private_media_objects SET scan_status = 'blocked' WHERE asset_id=$1", [approved])).rowCount, 0);
      await assert.rejects(runtime.query(`INSERT INTO private_media_objects(asset_id,district_id,school_id,storage_key,media_kind,mime_type,byte_size,purpose)
        VALUES ($1,$2,$3,'profile/x','image','image/jpeg',10,'profile')`, [crypto.randomUUID(), ID.d1, ID.s1]), { code: "42501" });
    } finally { await runtime.end(); }
    assert.equal((await admin.query("SELECT scan_status FROM private_media_objects WHERE asset_id=$1", [approved])).rows[0].scan_status, "clean", "the record was not changed");
    await admin.query("DELETE FROM private_media_objects WHERE asset_id=$1", [other]);
    await admin.query("DELETE FROM activity_media_assets WHERE id=$1", [other]);
  });
});
