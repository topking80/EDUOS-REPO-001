// PHOTO-01 slice 7a: an adult's own profile photo against real PostgreSQL as the runtime role, a mock S3
// bucket and a mock clamd. The owner adds and confirms it; the school's leader, and a rider's family for the
// assigned driver on an active run, see it; the owner withdraws it any time. Display only: nothing here
// compares or identifies faces.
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

describe("PHOTO-01 slice 7a: an adult's own profile photo against real PostgreSQL", { skip }, () => {
  let db, idp, server, admin, s3, clam, s = {}, photoId;
  const objects = new Map();
  const as = name => client(server.base, s[name]);
  const png = () => sharp({ create: { width: 200, height: 200, channels: 3, background: "#8a5" } }).png().toBuffer();
  const upload = async (who, user, body, alt = "A smiling adult in a green shirt") => {
    const csrf = (await as(who)("GET", "/api/csrf")).body.csrfToken;
    const r = await fetch(`${server.base}/api/users/${user}/profile-photo?alt=${encodeURIComponent(alt)}`, {
      method: "POST", body, headers: { cookie: s[who].cookie, "content-type": "image/png", "x-csrf-token": csrf } });
    return { status: r.status, body: await r.json() };
  };
  const photo = async (who, id) => fetch(`${server.base}/api/history/photos/${id}`, { headers: { cookie: s[who].cookie }, redirect: "manual" });
  const status = (who, user) => as(who)("GET", `/api/users/${user}/profile-photo`);
  const decide = (who, user, decision) => as(who)("POST", `/api/users/${user}/profile-photo/decision`, { decision });
  const T1 = USERS.t1[0], PA = USERS.pa[0], DRIVER = "a0000000-0000-4000-8000-0000000007d1";
  const ROUTE = "c0000000-0000-4000-8000-0000000007a1", STOP = "c0000000-0000-4000-8000-0000000007a2", RUN = "c0000000-0000-4000-8000-0000000007a3";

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
    for (const name of ["t1", "p1", "p2", "supt1", "supt2", "pa", "pb", "pu", "tp"]) s[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); s3?.close(); clam?.close(); });

  it("off until the district turns photos on; no one uploads for another person", async () => {
    assert.equal((await upload("t1", T1, await png())).body.error, "photos_not_enabled");
    assert.equal((await as("supt1")("PUT", "/api/student-photos/settings", { enabled: true })).status, 200);
    for (const [who, user] of [["t1", PA], ["pa", T1], ["p1", T1], ["supt1", T1]]) assert.notEqual((await upload(who, user, await png())).status, 201, `${who} for ${user}`);
    assert.equal((await upload("pu", USERS.pu[0], await png())).status, 404, "a student has their own table");
  });

  it("a teacher adds their own photo; it is private until they confirm it", async () => {
    const r = await upload("t1", T1, await png());
    assert.equal(r.status, 201, JSON.stringify(r.body));
    photoId = r.body.data.assetId;
    assert.equal((await photo("t1", photoId)).status, 302, "the owner sees their pending photo");
    for (const who of ["p1", "p2", "pa", "supt1", "tp"]) assert.equal((await photo(who, photoId)).status, 404, `${who} before confirming`);
    assert.equal((await status("t1", T1)).body.data.pending.assetId, photoId);
    assert.equal((await status("p1", T1)).status, 404, "a leader sees nothing pending");
  });

  it("only the owner confirms; then only their school's leader sees it", async () => {
    for (const who of ["p1", "pa", "supt1"]) assert.notEqual((await decide(who, T1, "approve")).status, 200, who);
    assert.equal((await decide("t1", T1, "approve")).status, 200);
    assert.equal((await photo("p1", photoId)).status, 302, "the school's principal");
    assert.equal((await status("p1", T1)).body.data.approved.assetId, photoId);
    for (const who of ["p2", "pa", "pb", "pu", "supt1", "supt2", "tp"]) assert.equal((await photo(who, photoId)).status, 404, `${who} must not see a teacher's photo`);
    assert.equal((await status("p2", T1)).status, 404, "another school's principal");
  });

  it("a guardian's photo shows to the leader of a school their child attends, not to another school", async () => {
    const r = await upload("pa", PA, await png(), "A parent in a blue coat");
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await decide("pa", PA, "approve")).status, 200);
    assert.equal((await photo("p1", r.body.data.assetId)).status, 302, "the leader of Alice's school");
    for (const who of ["p2", "t1", "pb", "supt1"]) assert.equal((await photo(who, r.body.data.assetId)).status, 404, who);
  });

  it("a driver's photo shows to a rider's family only while the driver's run is in progress", async () => {
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'photo7-driver','Driver Seven','photo7-driver@test.invalid')", [DRIVER, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)", [DRIVER, ID.d1, ID.s1]);
    s.driver = await login(server.base, idp, "photo7-driver", { email: "photo7-driver@test.invalid", email_verified: true });
    const r = await upload("driver", DRIVER, await png(), "The bus driver wearing a cap");
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await decide("driver", DRIVER, "approve")).status, 200);
    const id = r.body.data.assetId;
    await admin.query("INSERT INTO transport_routes(id,district_id,school_id,name,bus_label,direction,driver_user_id,created_by) VALUES($1,$2,$3,'Seven','Bus 7','pm',$4,$5)", [ROUTE, ID.d1, ID.s1, DRIVER, USERS.p1[0]]);
    await admin.query("INSERT INTO transport_stops(id,district_id,school_id,route_id,seq,name,is_school) VALUES($1,$2,$3,$4,1,'School',true)", [STOP, ID.d1, ID.s1, ROUTE]);
    await admin.query("INSERT INTO transport_rider_assignments(district_id,school_id,route_id,stop_id,student_id,created_by) VALUES($1,$2,$3,$4,$5,$6)", [ID.d1, ID.s1, ROUTE, STOP, ID.alice, USERS.p1[0]]);
    assert.equal((await photo("pa", id)).status, 404, "no run yet");
    await admin.query("INSERT INTO transport_runs(id,district_id,school_id,route_id,service_date,driver_user_id,status) VALUES($1,$2,$3,$4,eduos_school_today($3),$5,'in_progress')", [RUN, ID.d1, ID.s1, ROUTE, DRIVER]);
    assert.equal((await photo("pa", id)).status, 302, "Alice's guardian, run in progress");
    for (const who of ["pb", "pu", "t1", "tp", "supt1"]) assert.equal((await photo(who, id)).status, 404, `${who} is not a rider's guardian`);
    assert.equal((await photo("p1", id)).status, 302, "the school's leader");
    await admin.query("UPDATE transport_rider_assignments SET revoked_at=now() WHERE route_id=$1", [ROUTE]);
    assert.equal((await photo("pa", id)).status, 404, "her child no longer rides this bus");
    await admin.query("UPDATE transport_rider_assignments SET revoked_at=NULL WHERE route_id=$1", [ROUTE]);
    await admin.query("UPDATE transport_runs SET status='completed', completed_at=now() WHERE id=$1", [RUN]);
    assert.equal((await photo("pa", id)).status, 404, "the run has ended");
  });

  it("an adult withdraws their photo at any time and only their own", async () => {
    assert.equal((await as("p1")("POST", `/api/users/${T1}/profile-photo/withdraw`)).status, 404, "a leader cannot withdraw it");
    assert.equal((await as("t1")("POST", `/api/users/${T1}/profile-photo/withdraw`)).status, 200);
    assert.equal((await photo("p1", photoId)).status, 404, "withdrawn: the leader no longer sees it");
    assert.equal((await photo("t1", photoId)).status, 404, "nor does the owner");
    assert.equal((await status("t1", T1)).body.data.approved, null);
    assert.equal((await as("t1")("POST", `/api/users/${T1}/profile-photo/withdraw`)).status, 404, "nothing left to withdraw");
  });

  it("the runtime role cannot read or write the table directly", async () => {
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      await assert.rejects(app.query("SELECT * FROM user_profile_photos"), e => e.code === "42501");
      await assert.rejects(app.query("SELECT eduos_user_photo_reader($1,$2)", [T1, ID.s1]), e => e.code === "42501");
    } finally { await app.end(); }
  });
});
