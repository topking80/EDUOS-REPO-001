// CS-03 (db/191, docs/CLASS-SHARE.md): learner-to-learner Class Share
// through the school node, against real PostgreSQL, a SigV4-checking S3
// stand-in and a ClamAV stand-in. Only when the district allows it and the
// teacher turned it on; one named classmate; the file goes up, is checked by
// its bytes and scanned; the classmate accepts, declines or reports it; the
// teacher sees it all, reviews a reported file, removes, pauses and ends.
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

describe("CS-03 Class Share: learner to learner through the node", { skip }, () => {
  let db, idp, server, admin, s = {}, s3, clam, clamUp = true, session, env;
  const objects = new Map();
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const upload = async (who, body, fileName, extra = "", kind = "shares") => {
    const csrf = (await as(who)("GET", "/api/csrf")).body.csrfToken;
    const r = await fetch(`${server.base}/api/class-share/sessions/${session}/${kind}?fileName=${encodeURIComponent(fileName)}${extra}`, {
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

  const to = id => `&recipientUserId=${id}`;
  const link = who => async t => (await as(who)("POST", `/api/class-share/transfers/${t}/link`));

  it("needs the district's allowance and the teacher's switch", async () => {
    assert.equal((await upload("pu", PDF, "notes.pdf", to(PU2))).body.error, "student_sharing_off", "the district hasn't allowed it");
    ok(await as("supt1")("PUT", "/api/class-share/settings", { peerSharingAllowed: true }));
    ok(await as("t1")("POST", `/api/class-share/sessions/${session}/end`));
    session = ok(await as("t1")("POST", "/api/class-share/sessions", { courseId: C1 }), 201).id;
    for (const who of ["t1", "pu", "pu2"]) ok(await as(who)("POST", `/api/class-share/sessions/${session}/join`, { fingerprint: fp() }));
    assert.equal((await upload("pu", PDF, "notes.pdf", to(PU2))).body.error, "student_sharing_off", "the teacher didn't turn it on");
    ok(await as("t1")("POST", `/api/class-share/sessions/${session}/end`));
    session = ok(await as("t1")("POST", "/api/class-share/sessions", { courseId: C1, peerSharing: true }), 201).id;
    for (const who of ["t1", "pu", "pu2"]) ok(await as(who)("POST", `/api/class-share/sessions/${session}/join`, { fingerprint: fp() }));
  });

  let drawing;
  it("a learner sends one classmate a file: checked, scanned, stored; it waits for them", async () => {
    assert.equal((await upload("pu", PDF, "notes.pdf")).body.error, "recipient_not_in_session", "one named classmate, never the class");
    assert.equal((await upload("pu", PDF, "notes.pdf", to(USERS.pu[0]))).body.error, "recipient_not_in_session", "not themselves");
    assert.equal((await upload("pu", PDF, "notes.pdf", to(USERS.t1[0]))).body.error, "recipient_not_in_session", "a classmate, not the teacher");
    assert.equal((await upload("pu", PDF, "notes.docx", to(PU2))).body.error, "file_type_not_allowed");
    const eicar = Buffer.from("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*");
    const before = objects.size;
    assert.equal((await upload("pu", eicar, "joke.txt", to(PU2))).body.error, "file_failed_virus_scan");
    assert.equal(objects.size, before, "nothing infected is kept");
    assert.equal((await upload("t1", PDF, "notes.pdf", to(PU2))).body.error, "not_in_this_session", "teachers hand out instead");
    drawing = ok(await upload("pu", PNG, "my drawing.png", to(PU2)), 201);
    assert.deepEqual([drawing.route, drawing.status, drawing.recipientUserId, drawing.stored, drawing.sha256], ["node", "offered", PU2, true, sha(PNG)]);
    assert.equal((await link("pu2")(drawing.id)).body.error, "accept_it_first");
    assert.equal((await link("pu")(drawing.id)).status, 409, "the sender doesn't download it back");
    const log = ok(await as("t1")("GET", `/api/class-share/sessions/${session}/transfers`));
    assert.ok(log.some(t => t.id === drawing.id), "the teacher sees every file");
    ok(await as("pu2")("POST", `/api/class-share/transfers/${drawing.id}/decision`, { accept: true }));
    const got = await download(ok(await link("pu2")(drawing.id)).url);
    assert.deepEqual([got.status, got.headers.get("x-content-sha256")], [200, sha(PNG)]);
  });

  it("a paused learner can't send, and the district switching sharing off applies at once", async () => {
    ok(await as("t1")("POST", `/api/class-share/sessions/${session}/members/${USERS.pu[0]}/pause`));
    assert.equal((await upload("pu", PDF, "notes.pdf", to(PU2))).body.error, "your_sending_is_paused");
    ok(await as("t1")("POST", `/api/class-share/sessions/${session}/members/${USERS.pu[0]}/resume`));
    ok(await as("supt1")("PUT", "/api/class-share/settings", { peerSharingAllowed: false }));
    assert.equal((await upload("pu", PDF, "notes.pdf", to(PU2))).body.error, "student_sharing_off");
    ok(await as("supt1")("PUT", "/api/class-share/settings", { peerSharingAllowed: true }));
    assert.equal((await upload("pu", PDF, "notes.pdf", to(PU2))).body.error, "student_sharing_off", "allowing it again doesn't switch an open session back on");
    ok(await as("t1")("POST", `/api/class-share/sessions/${session}/end`));
    session = ok(await as("t1")("POST", "/api/class-share/sessions", { courseId: C1, peerSharing: true }), 201).id;
    for (const who of ["t1", "pu", "pu2"]) ok(await as(who)("POST", `/api/class-share/sessions/${session}/join`, { fingerprint: fp() }));
  });

  it("Report: the recipient reports it, can't open it, and the teacher is told and reviews it", async () => {
    const x = ok(await upload("pu", Buffer.from("you are not invited to my party\n"), "party.txt", to(PU2)), 201);
    assert.equal((await as("pu")("POST", `/api/class-share/transfers/${x.id}/report`, { reason: "Not my file" })).status, 404, "only the recipient reports");
    assert.equal((await as("pu2")("POST", `/api/class-share/transfers/${x.id}/report`, { reason: "x" })).body.error, "reason_3_to_500_characters");
    const r = ok(await as("pu2")("POST", `/api/class-share/transfers/${x.id}/report`, { reason: "It's mean about me" }));
    assert.equal(r.status, "reported");
    assert.equal(r.report.reason, "It's mean about me");
    assert.equal((await as("pu2")("POST", `/api/class-share/transfers/${x.id}/report`, { reason: "again please" })).body.error, "already_decided");
    assert.equal((await link("pu2")(x.id)).body.error, "file_not_available", "the reporter can't open it");
    const senderView = ok(await as("pu")("GET", `/api/class-share/sessions/${session}/transfers`)).find(t => t.id === x.id);
    assert.deepEqual([senderView.status, senderView.report], ["reported", null], "the sender sees it was reported, not who said what");
    const note = (await admin.query("SELECT recipient_user_id, kind, ref_id FROM notification_outbox WHERE ref_type='class_share_transfer' AND ref_id=$1", [x.id])).rows;
    assert.deepEqual(note.map(n => [n.recipient_user_id, n.kind]), [[USERS.t1[0], "moderation"]], "the teacher is told");
    const teacherView = ok(await as("t1")("GET", `/api/class-share/sessions/${session}/transfers`)).find(t => t.id === x.id);
    assert.equal(teacherView.report.reason, "It's mean about me");
    const review = ok(await link("t1")(x.id));
    const got = await download(review.url);
    assert.deepEqual([got.status, got.body.toString()], [200, "you are not invited to my party\n"], "the teacher can review it");
    // Handouts from the teacher aren't reported through here.
    const h = ok(await upload("t1", PDF, "rules.pdf", "", "handouts"), 201);
    assert.equal((await as("pu2")("POST", `/api/class-share/transfers/${h.id}/report`, { reason: "I don't like it" })).status, 404, "not sent to them");
    const h2 = ok(await upload("t1", PDF, "yours.pdf", to(PU2), "handouts"), 201);
    assert.equal((await as("pu2")("POST", `/api/class-share/transfers/${h2.id}/report`, { reason: "I don't like it" })).body.error, "report_classmates_files_only");
    // Reports can't be changed or deleted, even by the teacher.
    await assert.rejects(admin.query(`SET ROLE ${db.names.app}; UPDATE class_share_reports SET reason='edited'`), /permission denied/);
    await admin.query("RESET ROLE");
    // The teacher removes it: the stored copy goes at once.
    const key = (await admin.query("SELECT object_key FROM class_share_transfers WHERE id=$1", [x.id])).rows[0].object_key;
    assert.equal(ok(await as("t1")("POST", `/api/class-share/transfers/${x.id}/decision`, { remove: true })).status, "removed");
    assert.ok(!objects.has(`/${S3.bucket}/${key}`), "deleted from storage");
    assert.equal((await link("t1")(x.id)).status, 410);
  });

  it("a teacher can remove an accepted file; declined files are deleted at the next sweep", async () => {
    const keyOf = async id => (await admin.query("SELECT object_key FROM class_share_transfers WHERE id=$1", [id])).rows[0].object_key;
    const accepted = ok(await upload("pu", PNG, "chart.png", to(PU2)), 201);
    ok(await as("pu2")("POST", `/api/class-share/transfers/${accepted.id}/decision`, { accept: true }));
    const k1 = await keyOf(accepted.id);
    ok(await as("t1")("POST", `/api/class-share/transfers/${accepted.id}/decision`, { remove: true }));
    assert.ok(!objects.has(`/${S3.bucket}/${k1}`));
    const declined = ok(await upload("pu2", PNG, "chart2.png", to(USERS.pu[0])), 201);
    ok(await as("pu")("POST", `/api/class-share/transfers/${declined.id}/decision`, { accept: false }));
    const k2 = await keyOf(declined.id);
    assert.ok(objects.has(`/${S3.bucket}/${k2}`));
    Object.assign(process.env, { ...env, DATABASE_URL: db.appUrl, PUBLIC_ORIGIN: server.base });
    const { runClassShareRetention } = await import("../../src/class-share-routes.js");
    const storage = createS3Storage({ endpoint: env.MEDIA_S3_ENDPOINT, region: S3.region, bucket: S3.bucket, accessKeyId: S3.accessKeyId, secretAccessKey: S3.secretAccessKey,
      pathStyle: true, allowHttpLoopback: true });
    const appDb = new pg.Client(db.appUrl); await appDb.connect();
    try { assert.ok((await runClassShareRetention({ db: appDb, storage })).purged >= 1); } finally { await appDb.end(); }
    assert.ok(!objects.has(`/${S3.bucket}/${k2}`), "a declined file doesn't wait for the retention days");
    assert.ok(objects.has(`/${S3.bucket}/${(await admin.query("SELECT object_key FROM class_share_transfers WHERE status='accepted' AND object_key IS NOT NULL LIMIT 1")).rows[0].object_key}`), "accepted files keep their days");
  });
});
