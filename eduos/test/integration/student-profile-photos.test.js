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
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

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

  // ---- slice 2 (db/281): the driver's active run, and district and school restrictions ----
  const DRIVER = "a0000000-0000-4000-8000-0000000005d1", DRIVER2 = "a0000000-0000-4000-8000-0000000005d2";
  const ROUTE = "c0000000-0000-4000-8000-0000000005a1", STOP = "c0000000-0000-4000-8000-0000000005a2", RUN = "c0000000-0000-4000-8000-0000000005a3";
  const restrict = (who, body) => as(who)("PUT", "/api/student-photos/restrictions", body);
  const manifestPhoto = async who => {
    const r = await as(who)("GET", "/api/transport/today");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.data.routes.flatMap(x => x.stops.flatMap(st => st.riders || [])).find(x => x.studentId === ID.alice)?.photo ?? null;
  };

  it("the assigned driver sees the photo only on their own in-progress run today", async () => {
    for (const [id, sub] of [[DRIVER, "photo-driver"], [DRIVER2, "photo-driver2"]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$3,$3,$4)", [id, idp.issuer, sub, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)", [id, ID.d1, ID.s1]);
      s[sub] = await login(server.base, idp, sub, { email: `${sub}@test.invalid`, email_verified: true });
    }
    await admin.query(`INSERT INTO transport_routes(id,district_id,school_id,name,bus_label,direction,driver_user_id,created_by) VALUES($1,$2,$3,'Photo route','Bus 5','pm',$4,$5)`,
      [ROUTE, ID.d1, ID.s1, DRIVER, USERS.p1[0]]);
    await admin.query("INSERT INTO transport_stops(id,district_id,school_id,route_id,seq,name,is_school) VALUES($1,$2,$3,$4,1,'School',true)", [STOP, ID.d1, ID.s1, ROUTE]);
    await admin.query("INSERT INTO transport_rider_assignments(district_id,school_id,route_id,stop_id,student_id,created_by) VALUES($1,$2,$3,$4,$5,$6)", [ID.d1, ID.s1, ROUTE, STOP, ID.alice, USERS.p1[0]]);
    assert.equal((await photo("photo-driver", photoId)).status, 404, "no run yet");
    await admin.query("INSERT INTO transport_runs(id,district_id,school_id,route_id,service_date,driver_user_id,status) VALUES($1,$2,$3,$4,eduos_school_today($3),$5,'in_progress')", [RUN, ID.d1, ID.s1, ROUTE, DRIVER]);
    assert.equal((await photo("photo-driver", photoId)).status, 302, "the assigned driver, run in progress");
    assert.equal((await manifestPhoto("photo-driver"))?.assetId, photoId, "the manifest carries the photo");
    assert.equal((await photo("photo-driver2", photoId)).status, 404, "another bus's driver");
    assert.equal(await manifestPhoto("photo-driver2"), null);
    // another rider stays on the bus: Alice alone being taken off the route hides her photo from the driver
    await admin.query("INSERT INTO transport_rider_assignments(district_id,school_id,route_id,stop_id,student_id,created_by) VALUES($1,$2,$3,$4,$5,$6)", [ID.d1, ID.s1, ROUTE, STOP, ID.bob, USERS.p1[0]]);
    await admin.query("UPDATE transport_rider_assignments SET revoked_at=now() WHERE route_id=$1 AND student_id=$2", [ROUTE, ID.alice]);
    assert.equal((await photo("photo-driver", photoId)).status, 404, "a rider taken off the route, with the run still carrying others");
    await admin.query("UPDATE transport_rider_assignments SET revoked_at=NULL WHERE route_id=$1 AND student_id=$2", [ROUTE, ID.alice]);
    // a run left in progress from yesterday gives nothing
    await admin.query("UPDATE transport_runs SET driver_user_id=$2, service_date=eduos_school_today(school_id)-1 WHERE id=$1", [RUN, DRIVER2]);
    assert.equal((await photo("photo-driver2", photoId)).status, 404, "an old run");
    // the run's driver must also be the route's driver (a run row changed directly in SQL)
    await admin.query("UPDATE transport_runs SET service_date=eduos_school_today(school_id) WHERE id=$1", [RUN]);
    assert.equal((await photo("photo-driver2", photoId)).status, 404, "run driver is not the route's driver");
    assert.equal((await photo("photo-driver", photoId)).status, 404, "nor is the route's driver on a run another driver holds");
    await admin.query("UPDATE transport_runs SET driver_user_id=$2 WHERE id=$1", [RUN, DRIVER]);
    await admin.query("UPDATE transport_runs SET status='completed', completed_at=now() WHERE id=$1", [RUN]);
    assert.equal((await photo("photo-driver", photoId)).status, 404, "the run has ended");
    assert.equal(await manifestPhoto("photo-driver"), null);
    await admin.query("UPDATE transport_runs SET status='in_progress', completed_at=NULL WHERE id=$1", [RUN]);
    assert.equal((await photo("photo-driver", photoId)).status, 302);
  });

  it("only the superintendent sets the district's rule and a principal their own school's", async () => {
    // t1 teaches Alice from here on (the roll's reader); a teacher with no class of hers never sees the photo.
    const COURSE = "c0000000-0000-4000-8000-0000000005c1";
    assert.equal((await photo("t1", photoId)).status, 404, "a teacher who does not teach her");
    await admin.query("INSERT INTO courses(id,district_id,school_id,teacher_user_id,title,subject,grade_level) VALUES($1,$2,$3,$4,'Math 3','Math','3')", [COURSE, ID.d1, ID.s1, USERS.t1[0]]);
    await admin.query("INSERT INTO course_enrollments(course_id,district_id,student_id) VALUES($1,$2,$3)", [COURSE, ID.d1, ID.alice]);
    for (const who of ["t1", "pa", "pu", "photo-driver"]) {
      assert.equal((await restrict(who, { roll: true, run: true })).status, 403, who);
      assert.equal((await as(who)("GET", "/api/student-photos/restrictions")).status, 403, who);
    }
    assert.equal((await restrict("supt1", { roll: "yes", run: false })).status, 400);
    assert.equal((await restrict("p1", { roll: true })).status, 400);
    assert.equal((await restrict("supt1", { roll: false, run: false })).status, 200);
    // a principal sets only their own school's rule; another school's rule never reaches school 1
    assert.equal((await restrict("p2", { roll: true, run: true })).status, 200);
    assert.equal((await photo("t1", photoId)).status, 302, "school 2's rule does not hide school 1's roll");
    assert.equal((await photo("photo-driver", photoId)).status, 302);
    assert.equal((await restrict("p2", { roll: false, run: false })).status, 200);
    assert.deepEqual((await as("p1")("GET", "/api/student-photos/restrictions")).body.data, { district: { roll: false, run: false }, school: null });
  });

  it("a restriction hides the photo from the roll and the run; the stricter of district and school wins", async () => {
    assert.equal((await photo("t1", photoId)).status, 302);
    // the school restricts the roll only
    assert.equal((await restrict("p1", { roll: true, run: false })).status, 200);
    assert.equal((await photo("t1", photoId)).status, 404, "teacher: school hides the roll");
    assert.equal((await photo("photo-driver", photoId)).status, 302, "the run is not restricted");
    // the district restricts the run; the school's own rule stays
    assert.equal((await restrict("supt1", { roll: false, run: true })).status, 200);
    assert.equal((await photo("photo-driver", photoId)).status, 404, "driver: district hides the run");
    assert.equal(await manifestPhoto("photo-driver"), null);
    assert.equal((await photo("t1", photoId)).status, 404);
    // the school lifting its rule does not lift the district's
    assert.equal((await restrict("p1", { roll: false, run: false })).status, 200);
    assert.equal((await photo("t1", photoId)).status, 302, "roll: nobody restricts it now");
    assert.equal((await photo("photo-driver", photoId)).status, 404, "run: the district still restricts it");
    // the school's leader and the family keep seeing it under every restriction
    assert.equal((await restrict("supt1", { roll: true, run: true })).status, 200);
    for (const who of ["p1", "pa"]) assert.equal((await photo(who, photoId)).status, 302, who);
    assert.equal((await status("pa")).body.data.approved.assetId, photoId);
    assert.equal((await restrict("supt1", { roll: false, run: false })).status, 200);
    assert.equal((await photo("photo-driver", photoId)).status, 302);
  });

  it("the runtime role cannot read or write restrictions directly", async () => {
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      await assert.rejects(app.query("SELECT * FROM student_photo_restrictions"), e => e.code === "42501");
      await assert.rejects(app.query("INSERT INTO student_photo_restrictions(district_id,restrict_roll,set_by) VALUES($1,true,$2)", [ID.d1, USERS.p1[0]]), e => e.code === "42501");
      await assert.rejects(app.query("SELECT eduos_student_photo_surface_ok($1,'roll')", [ID.s1]), e => e.code === "42501");
    } finally { await app.end(); }
  });
});
