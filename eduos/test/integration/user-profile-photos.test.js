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
import { newPassCode, normalizePassCode, hashPassCode } from "../../src/safety-model.js";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const S3 = { region: "us-east-1", accessKeyId: `TEST${crypto.randomBytes(6).toString("hex").toUpperCase()}`, secretAccessKey: crypto.randomBytes(24).toString("base64url"), bucket: "eduos-media" };

describe("PHOTO-01 slice 7a: an adult's own profile photo against real PostgreSQL", { skip }, () => {
  let db, idp, server, admin, s3, clam, s = {}, photoId, paPhoto;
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
    paPhoto = r.body.data.assetId;
    assert.equal((await photo("p1", r.body.data.assetId)).status, 302, "the leader of Alice's school");
    for (const who of ["p2", "t1", "pb", "supt1"]) assert.equal((await photo(who, r.body.data.assetId)).status, 404, who);
  });

  it("the named dismissal crew sees a guardian's photo only for a pass verified today at their school", async () => {
    const crew = { sro: ["a0000000-0000-4000-8000-0000000007c1", "photo7-sro"], sroOff: ["a0000000-0000-4000-8000-0000000007c2", "photo7-sro-unnamed"] };
    for (const [id, sub] of Object.values(crew)) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$3,$3,$4)", [id, idp.issuer, sub, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'sro',true)", [id, ID.d1, ID.s1]);
    }
    const owner = new pg.Client(db.ownerUrl); await owner.connect();
    try { await owner.query("INSERT INTO school_dismissal_crew(district_id,school_id,user_id,role,added_by) VALUES($1,$2,$3,'sro',$4)", [ID.d1, ID.s1, crew.sro[0], USERS.p1[0]]); }
    finally { await owner.end(); }
    for (const [n, [, sub]] of Object.entries(crew)) s[n] = await login(server.base, idp, sub, { email: `${sub}@test.invalid`, email_verified: true });
    const adult = (await admin.query(`INSERT INTO pickup_adults(district_id,school_id,student_id,user_id,full_name,relationship,kind,status,requested_by,decided_at)
        VALUES($1,$2,$3,$4,'Pat Parent','Parent','guardian','approved',$5,now()) RETURNING id`, [ID.d1, ID.s1, ID.alice, PA, USERS.p1[0]])).rows[0].id;
    const norm = normalizePassCode(newPassCode());
    await admin.query(`INSERT INTO pickup_tags(district_id,school_id,adult_id,code_hash,code_hint,issued_by,expires_at) VALUES($1,$2,$3,$4,$5,$6,now()+interval '1 day')`,
      [ID.d1, ID.s1, adult, hashPassCode(norm), norm.slice(-2), USERS.p1[0]]);
    assert.equal((await photo("sro", paPhoto)).status, 404, "before any pass is verified");
    assert.equal((await as("sroOff")("POST", "/api/pickup/verify", { code: norm })).status, 403, "a crew-less SRO cannot verify");
    const v = await as("sro")("POST", "/api/pickup/verify", { code: norm });
    assert.equal(v.status, 200, JSON.stringify(v.body));
    assert.equal(v.body.data.adult.photo.assetId, paPhoto, "the pass screen carries the guardian's photo");
    assert.equal((await photo("sro", paPhoto)).status, 302);
    for (const who of ["sroOff", "t1", "pb", "tp"]) assert.equal((await photo(who, paPhoto)).status, 404, who);
    // pickup_events is append-only; move its day as the superuser with the guard off, then back on
    await admin.query("ALTER TABLE pickup_events DISABLE TRIGGER USER");
    await admin.query("UPDATE pickup_events SET service_date = service_date - 1");
    assert.equal((await photo("sro", paPhoto)).status, 404, "a pass verified another day shows nothing");
    await admin.query("UPDATE pickup_events SET service_date = service_date + 1");
    await admin.query("ALTER TABLE pickup_events ENABLE TRIGGER USER");
    await admin.query("UPDATE pickup_adults SET status='revoked' WHERE id=$1", [adult]);
    assert.equal((await photo("sro", paPhoto)).status, 404, "a guardian no longer approved");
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
    const riderOf = async who => (await as(who)("GET", "/api/transport/today")).body.data.riders.find(x => x.id === ID.alice);
    assert.equal((await riderOf("pa")).driverPhoto.assetId, id, "the family transport view carries the driver's photo");
    assert.equal((await riderOf("pa")).driver_user_id, undefined, "never the driver's id");
    for (const who of ["pb", "pu", "t1", "tp", "supt1"]) assert.equal((await photo(who, id)).status, 404, `${who} is not a rider's guardian`);
    assert.equal((await photo("p1", id)).status, 302, "the school's leader");
    await admin.query("UPDATE transport_rider_assignments SET revoked_at=now() WHERE route_id=$1", [ROUTE]);
    assert.equal((await photo("pa", id)).status, 404, "her child no longer rides this bus");
    await admin.query("UPDATE transport_rider_assignments SET revoked_at=NULL WHERE route_id=$1", [ROUTE]);
    await admin.query("UPDATE transport_runs SET status='completed', completed_at=now() WHERE id=$1", [RUN]);
    assert.equal((await photo("pa", id)).status, 404, "the run has ended");
    assert.equal((await riderOf("pa")).driverPhoto, null, "no driver photo once the run has ended");
  });

  it("an adult withdraws their photo at any time and only their own", async () => {
    assert.equal((await as("p1")("POST", `/api/users/${T1}/profile-photo/withdraw`)).status, 404, "a leader cannot withdraw it");
    assert.equal((await as("t1")("POST", `/api/users/${T1}/profile-photo/withdraw`)).status, 200);
    assert.equal((await photo("p1", photoId)).status, 404, "withdrawn: the leader no longer sees it");
    assert.equal((await photo("t1", photoId)).status, 404, "nor does the owner");
    assert.equal((await status("t1", T1)).body.data.approved, null);
    assert.equal((await as("t1")("POST", `/api/users/${T1}/profile-photo/withdraw`)).status, 404, "nothing left to withdraw");
  });

  it("an adult who works in two districts keeps an approved photo in each, and neither district sees the other's", async () => {
    const TP = USERS.tp[0];
    assert.equal((await as("supt2")("PUT", "/api/student-photos/settings", { enabled: true })).status, 200);
    const other = (await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'teacher',false) RETURNING id", [TP, ID.d2, ID.sd2])).rows[0].id;
    const home = (await admin.query("SELECT id FROM memberships WHERE user_id=$1 AND district_id=$2 AND role='teacher'", [TP, ID.d1])).rows[0].id;
    const act = async id => { const r = await as("tp")("POST", "/api/session/membership", { membershipId: id }); assert.equal(r.status, 200, JSON.stringify(r.body));
      s.tp = { cookie: r.headers.getSetCookie()[0].split(";")[0], csrf: r.body.csrfToken }; };
    const add = async key => {
      const csrf = (await as("tp")("GET", "/api/csrf")).body.csrfToken;
      const r = await fetch(`${server.base}/api/users/${TP}/profile-photo?alt=${encodeURIComponent("A smiling adult")}`, {
        method: "POST", body: await png(), headers: { cookie: s.tp.cookie, "content-type": "image/png", "x-csrf-token": csrf, "idempotency-key": key } });
      const body = await r.json(); assert.equal(r.status, 201, JSON.stringify(body)); return body.data.assetId;
    };
    const first = await add("same-key-in-both");
    assert.equal((await decide("tp", TP, "approve")).status, 200);
    const waiting = await add("next-one-here");
    await act(other);
    const there = (await status("tp", TP)).body.data;
    assert.deepEqual([there.approved, there.pending], [null, null], "district 1's photos, approved or waiting, don't show in district 2");
    assert.equal((await photo("tp", first)).status, 404);
    const second = await add("same-key-in-both");
    assert.notEqual(second, first, "the same upload key in another district is another photo");
    assert.equal((await decide("tp", TP, "approve")).status, 200);
    assert.equal((await photo("p1", first)).status, 302, "district 1 keeps its approved photo");
    assert.equal((await photo("p1", second)).status, 404, "and doesn't see district 2's");
    await act(home);
    const back = (await status("tp", TP)).body.data;
    assert.deepEqual([back.approved.assetId, back.pending.assetId], [first, waiting], "the photo waiting in district 1 still waits");
    assert.equal((await as("tp")("POST", `/api/users/${TP}/profile-photo/withdraw`)).status, 200);
    await act(other);
    assert.equal((await status("tp", TP)).body.data.approved.assetId, second, "withdrawing in one district leaves the other");
    await act(home);
  });

  it("the runtime role cannot read or write the table directly", async () => {
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      await assert.rejects(app.query("SELECT * FROM user_profile_photos"), e => e.code === "42501");
      await assert.rejects(app.query("SELECT eduos_user_photo_reader($1,$2)", [T1, ID.s1]), e => e.code === "42501");
    } finally { await app.end(); }
  });
});
