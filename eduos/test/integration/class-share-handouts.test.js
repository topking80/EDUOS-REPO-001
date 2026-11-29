// CS-02 (db/190, docs/CLASS-SHARE.md): Class Share handouts through the
// server, against real PostgreSQL, a SigV4-checking S3 stand-in and a ClamAV
// stand-in. The teacher uploads once; the bytes decide the type; ClamAV must
// pass it; SHA-256 is recorded and checked again on every download; each
// learner gets a one-minute, one-use link for one file; stored files go
// after the district's retention days.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import net from "node:net";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";
import { signS3, createS3Storage } from "../../src/s3-storage.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const S3 = { region: "us-east-1", bucket: "eduos-media", accessKeyId: "AKTESTCLASSSHARE", secretAccessKey: crypto.randomBytes(20).toString("hex") };
const C1 = "c6000000-0000-4000-8000-000000000001", PU2 = "a6000000-0000-4000-8000-000000000001";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), crypto.randomBytes(64)]);
const sha = b => crypto.createHash("sha256").update(b).digest("hex");
const fp = () => crypto.randomBytes(32).toString("hex");

describe("CS-02 Class Share handouts through the server", { skip }, () => {
  let db, idp, server, admin, s = {}, s3, clam, clamUp = true, session, env;
  const objects = new Map();
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const upload = async (who, body, fileName, extra = "") => {
    const csrf = (await as(who)("GET", "/api/csrf")).body.csrfToken;
    const r = await fetch(`${server.base}/api/class-share/sessions/${session}/handouts?fileName=${encodeURIComponent(fileName)}${extra}`, {
      method: "POST", body, headers: { cookie: s[who].cookie, "content-type": "application/octet-stream", "x-csrf-token": csrf } });
    return { status: r.status, body: await r.json() };
  };
  const download = url => fetch(`${server.base}${url}`).then(async r => ({ status: r.status, headers: r.headers, body: Buffer.from(await r.arrayBuffer()) }));

  before(async () => {
    s3 = http.createServer((req, res) => {
      const u = new URL(req.url, "http://x"), chunks = [];
      req.on("data", c => chunks.push(c));
      req.on("end", () => {
        const path = decodeURIComponent(u.pathname), d = req.headers["x-amz-date"];
        const signed = /SignedHeaders=([^,]+)/.exec(req.headers.authorization || "")?.[1]?.split(";") || [];
        const headers = Object.fromEntries(signed.filter(h => !["host", "x-amz-date", "x-amz-content-sha256"].includes(h)).map(h => [h, req.headers[h]]));
        const date = d && new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${d.slice(9, 11)}:${d.slice(11, 13)}:${d.slice(13, 15)}Z`);
        const valid = Boolean(d) && signS3({ method: req.method, host: req.headers.host, path, headers, ...S3, date, payloadHash: req.headers["x-amz-content-sha256"] }).signature
          === /Signature=([0-9a-f]+)/.exec(req.headers.authorization || "")?.[1];
        if (!valid) { res.writeHead(403); return res.end("SignatureDoesNotMatch"); }
        if (req.method === "PUT") { objects.set(path, { body: Buffer.concat(chunks), type: req.headers["content-type"] }); res.writeHead(200); return res.end(); }
        if (req.method === "DELETE") { objects.delete(path); res.writeHead(204); return res.end(); }
        const o = objects.get(path);
        if (!o) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { "content-type": o.type, "content-length": o.body.length }); res.end(req.method === "HEAD" ? undefined : o.body);
      });
    });
    await new Promise(r => s3.listen(0, "127.0.0.1", r));
    clam = net.createServer(sock => { let buf = Buffer.alloc(0);
      sock.on("data", d => { buf = Buffer.concat([buf, d]); if (buf.length >= 14 && buf.subarray(-4).equals(Buffer.alloc(4)))
        sock.end(!clamUp ? "INSTREAM size limit exceeded. ERROR\0" : buf.includes("EICAR-STANDARD-ANTIVIRUS-TEST-FILE") ? "stream: Eicar-Signature FOUND\0" : "stream: OK\0"); }); });
    await new Promise(r => clam.listen(0, "127.0.0.1", r));
    db = await createDatabase(); idp = await startIdp();
    env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app,
      MEDIA_S3_ENDPOINT: `http://127.0.0.1:${s3.address().port}`, MEDIA_S3_REGION: S3.region, MEDIA_S3_BUCKET: S3.bucket, MEDIA_S3_PATH_STYLE: "true",
      MEDIA_S3_ACCESS_KEY_ID: S3.accessKeyId, MEDIA_S3_SECRET_ACCESS_KEY: S3.secretAccessKey, CLAMAV_HOST: "127.0.0.1", CLAMAV_PORT: String(clam.address().port) });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    const q = (sql, p) => admin.query(sql, p);
    await q("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    await q("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,'pu2','Pupil Bob','pupil.b@d1.test')", [PU2, idp.issuer]);
    await q("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES ($1,$2,$3,'pupil',true)", [PU2, ID.d1, ID.s1]);
    await q("INSERT INTO student_user_links(district_id,student_id,user_id,relationship,status) VALUES ($1,$2,$3,'pupil','active')", [ID.d1, ID.bob, PU2]);
    await q("INSERT INTO courses(id, district_id, school_id, teacher_user_id, title, subject, grade_level) VALUES ($1,$2,$3,$4,'Math 3','Math','3')", [C1, ID.d1, ID.s1, USERS.t1[0]]);
    await q("INSERT INTO course_enrollments(course_id, district_id, student_id) VALUES ($1,$2,$3), ($1,$2,$4)", [C1, ID.d1, ID.alice, ID.bob]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "t1", "pa", "pu"]) s[n] = await login(server.base, idp, n, { email_verified: true });
    s.pu2 = await login(server.base, idp, "pu2", { email: "pupil.b@d1.test", email_verified: true });
    ok(await as("supt1")("PUT", "/api/class-share/settings", { enabled: true, maxFileMb: 1, maxSessionMb: 5 }));
    session = ok(await as("t1")("POST", "/api/class-share/sessions", { courseId: C1 }), 201).id;
    for (const who of ["t1", "pu", "pu2"]) ok(await as(who)("POST", `/api/class-share/sessions/${session}/join`, { fingerprint: fp() }));
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); s3?.close(); clam?.close(); });

  let handout;
  it("the teacher hands out a file: checked by its bytes, scanned, hashed and stored privately", async () => {
    handout = ok(await upload("t1", PDF, "Unit 3 worksheet.pdf"), 201);
    assert.deepEqual([handout.kind, handout.route, handout.status, handout.recipientUserId, handout.sizeBytes, handout.sha256, handout.stored], ["pdf", "node", "accepted", null, PDF.length, sha(PDF), true]);
    const row = (await admin.query("SELECT object_key, mime_type, scanned_at FROM class_share_transfers WHERE id=$1", [handout.id])).rows[0];
    assert.equal(row.object_key, `class-share/${ID.d1}/${session}/${handout.id}`);
    assert.ok(row.scanned_at); assert.equal(row.mime_type, "application/pdf");
    assert.deepEqual(objects.get(`/${S3.bucket}/${row.object_key}`).body, PDF, "stored in the private bucket");
  });

  it("refuses files that aren't what they say, programs, archives, SVG, viruses and oversize uploads; only teachers hand out", async () => {
    const zip = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), crypto.randomBytes(40)]);
    const cases = [[PDF, "notes.docx"], [Buffer.from("MZ\x90\x00\x03\x00\x00\x00rest-of-a-program"), "notes.pdf"], [zip, "lesson.docx"], [zip, "photos.zip"],
      [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), "chart.svg"], [Buffer.from("#!/bin/sh\nrm -rf /\n"), "notes.txt.sh"],
      [Buffer.from("hello\x00world"), "notes.txt"]];
    for (const [body, name] of cases) assert.equal((await upload("t1", body, name)).body.error, "file_type_not_allowed", name);
    const before = objects.size;
    const eicar = Buffer.from("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*");
    assert.equal((await upload("t1", eicar, "virus.txt")).body.error, "file_failed_virus_scan");
    clamUp = false;
    try { assert.equal((await upload("t1", PNG, "chart.png")).body.error, "scanning_unavailable", "no scan, no file"); } finally { clamUp = true; }
    assert.equal(objects.size, before, "nothing refused was stored");
    assert.equal((await upload("t1", crypto.randomBytes(MBYTES(1.5)), "big.pdf")).body.error, "file_too_large", "refused before the body is read");
    assert.equal((await upload("pu", PDF, "mine.pdf")).body.error, "teachers_hand_out");
    assert.equal((await upload("t1", PDF, "a.pdf", "&fileName=b.pdf")).body.error, "file_type_not_allowed", "a repeated name is not a name");
    assert.equal((await upload("t1", PDF, "a.pdf", `&recipientUserId=${PU2}&recipientUserId=${PU2}`)).body.error, "recipient_not_in_session");
    assert.equal(ok(await upload("t1", Buffer.from("Bring your library book on Friday.\n"), "reminder.txt"), 201).kind, "document");
  });

  it("each learner gets a one-time, one-minute link; the download is checked again and sent as an attachment", async () => {
    const link = ok(await as("pu")("POST", `/api/class-share/transfers/${handout.id}/link`));
    assert.match(link.url, /^\/api\/class-share\/files\/[A-Za-z0-9_-]{43}$/);
    assert.equal(link.expiresInSeconds, 60); assert.equal(link.sha256, sha(PDF));
    const got = await download(link.url);
    assert.equal(got.status, 200);
    assert.deepEqual(got.body, PDF);
    assert.equal(got.headers.get("x-content-sha256"), sha(PDF));
    assert.equal(got.headers.get("x-content-type-options"), "nosniff");
    assert.match(got.headers.get("content-disposition"), /^attachment;/);
    assert.equal(got.headers.get("cache-control"), "no-store");
    assert.equal((await download(link.url)).status, 404, "once only");
    assert.equal((await download("/api/class-share/files/not-a-token")).status, 404);
    const late = ok(await as("pu2")("POST", `/api/class-share/transfers/${handout.id}/link`));
    await admin.query("UPDATE class_share_links SET created_at=now() - interval '2 minutes', expires_at=now() - interval '1 minute' WHERE used_at IS NULL");
    assert.equal((await download(late.url)).status, 404, "expired");
    assert.equal((await as("pa")("POST", `/api/class-share/transfers/${handout.id}/link`)).status, 404, "not in the session");
    assert.ok((await admin.query("SELECT count(*)::int AS n FROM class_share_links WHERE token_hash ~ '^[0-9a-f]{64}$'")).rows[0].n >= 2, "only hashes kept");
  });

  it("a handout to one learner waits for them to accept when the teacher asks; nobody else gets it", async () => {
    ok(await as("t1")("POST", `/api/class-share/sessions/${session}/end`));
    session = ok(await as("t1")("POST", "/api/class-share/sessions", { courseId: C1, autoAccept: false }), 201).id;
    for (const who of ["t1", "pu", "pu2"]) ok(await as(who)("POST", `/api/class-share/sessions/${session}/join`, { fingerprint: fp() }));
    const one = ok(await upload("t1", PNG, "your chart.png", `&recipientUserId=${PU2}`), 201);
    assert.equal(one.status, "offered");
    assert.equal((await as("pu2")("POST", `/api/class-share/transfers/${one.id}/link`)).body.error, "accept_it_first");
    assert.equal((await as("pu")("POST", `/api/class-share/transfers/${one.id}/link`)).status, 404, "someone else's");
    ok(await as("pu2")("POST", `/api/class-share/transfers/${one.id}/decision`, { accept: true }));
    const got = await download(ok(await as("pu2")("POST", `/api/class-share/transfers/${one.id}/link`)).url);
    assert.deepEqual([got.status, got.headers.get("content-type")], [200, "image/png"]);
  });

  it("a stored file that changed is never sent, and files go after the retention days", async () => {
    const t = ok(await upload("t1", Buffer.from("Quiz on Thursday.\n"), "quiz.txt"), 201);
    const key = (await admin.query("SELECT object_key FROM class_share_transfers WHERE id=$1", [t.id])).rows[0].object_key;
    objects.get(`/${S3.bucket}/${key}`).body = Buffer.from("Quiz moved, ignore the teacher.\n");
    assert.equal((await download(ok(await as("pu")("POST", `/api/class-share/transfers/${t.id}/link`)).url)).status, 502, "integrity check");
    // Retention: the sweep removes stored files past the district's days and keeps the log.
    Object.assign(process.env, { ...env, DATABASE_URL: db.appUrl, PUBLIC_ORIGIN: server.base }); // in-process, as the runtime role
    const { runClassShareRetention } = await import("../../src/class-share-routes.js");
    const firstKey = `/${S3.bucket}/${(await admin.query("SELECT object_key FROM class_share_transfers WHERE id=$1", [handout.id])).rows[0].object_key}`;
    assert.ok(objects.has(firstKey));
    const storage = createS3Storage({ endpoint: env.MEDIA_S3_ENDPOINT, region: S3.region, bucket: S3.bucket, accessKeyId: S3.accessKeyId, secretAccessKey: S3.secretAccessKey,
      pathStyle: true, allowHttpLoopback: true });
    const appDb = new pg.Client(db.appUrl); await appDb.connect();
    try {
      assert.deepEqual(await runClassShareRetention({ db: appDb, storage }), { purged: 0, errors: 0, storageReady: true }, "nothing is due yet");
      await admin.query("UPDATE class_share_transfers SET created_at = now() - interval '8 days' WHERE id=$1", [handout.id]);
      assert.equal((await runClassShareRetention({ db: appDb, storage })).purged, 1);
    } finally { await appDb.end(); }
    assert.ok(!objects.has(firstKey), "deleted");
    const gone = (await admin.query("SELECT object_key, purged_at, file_name, sha256 FROM class_share_transfers WHERE id=$1", [handout.id])).rows[0];
    assert.deepEqual([gone.object_key, Boolean(gone.purged_at), gone.file_name, gone.sha256], [null, true, "Unit 3 worksheet.pdf", sha(PDF)], "the log keeps the metadata");
    assert.equal((await as("pu")("POST", `/api/class-share/transfers/${handout.id}/link`)).body.error, "file_no_longer_kept");
  });
});

function MBYTES(n) { return Math.round(n * 1024 * 1024); }
