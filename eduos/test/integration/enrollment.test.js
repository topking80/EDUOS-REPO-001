// 37.6.0 enrollment funnel against real PostgreSQL (runtime role): a family
// applies, uploads a document, the principal reviews, offers within capacity,
// waitlists the next family, the family accepts, and enrollment creates the
// student and the guardian link. Scope, the status machine, document checks
// and the FERPA purge are checked along the way. A ClamAV stand-in checks
// that every document is scanned before it is stored (fails closed).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import net from "node:net";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const YEAR = "2027-28";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
// Passes the PDF magic-byte check, so only ClamAV can stop it.
const EICAR_PDF = Buffer.from("%PDF-1.4\nX5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*\n%%EOF\n");
const sha = b => crypto.createHash("sha256").update(b).digest("hex");

describe("37.6.0 enrollment funnel against real PostgreSQL", { skip }, () => {
  let db, idp, server, admin, s = {}, appA, appB, clam, clamUp = true, env;
  const scanned = [];
  const as = name => client(server.base, s[name]);
  const upload = (who, id, body, type = "application/pdf", kind = "proof_of_residence") => fetch(`${server.base}/api/enrollment/applications/${id}/documents?kind=${kind}&filename=lease.pdf`, {
    method: "POST", headers: { cookie: s[who].cookie, "x-csrf-token": s[who].csrf, "content-type": type }, body }).then(async r => ({ status: r.status, body: await r.json().catch(() => null) }));

  before(async () => {
    clam = net.createServer(sock => { let buf = Buffer.alloc(0);
      sock.on("data", d => { buf = Buffer.concat([buf, d]); if (buf.length >= 14 && buf.subarray(-4).equals(Buffer.alloc(4))) {
        scanned.push(buf);
        sock.end(!clamUp ? "INSTREAM size limit exceeded. ERROR\0" : buf.includes("EICAR-STANDARD-ANTIVIRUS-TEST-FILE") ? "stream: Eicar-Signature FOUND\0" : "stream: OK\0"); } }); });
    await new Promise(r => clam.listen(0, "127.0.0.1", r));
    db = await createDatabase();
    idp = await startIdp();
    env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, CLAMAV_HOST: "127.0.0.1", CLAMAV_PORT: String(clam.address().port) });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "t1", "pa", "pb", "pu", "supt1", "supt2"]) s[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); clam?.close(); });

  it("only families apply and only school leaders run the board", async () => {
    assert.equal((await as("pa")("GET", "/api/enrollment/options")).status, 200);
    for (const who of ["t1", "pu"]) assert.equal((await as(who)("POST", "/api/enrollment/applications", {})).status, 403, who);
    for (const who of ["t1", "pa", "pu"]) assert.equal((await as(who)("GET", "/api/enrollment/board")).status, 403, who);
    assert.equal((await as("p1")("PUT", "/api/enrollment/capacity", { schoolYear: YEAR, gradeLevel: "K", seats: 1 })).status, 200);
  });

  it("a family applies, uploads a checked document and sends it to review; others can't see it", async () => {
    const r = await as("pa")("POST", "/api/enrollment/applications", { schoolId: ID.s1, schoolYear: YEAR, gradeLevel: "K", childFirstName: "Zoe", childLastName: "Applicant", childBirthDate: "2022-03-04" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    appA = r.body.data.id;
    assert.equal(r.body.data.status, "applied");
    // Not a PDF despite the header; too large; wrong kind.
    assert.equal((await upload("pa", appA, Buffer.from("<html>hi</html>xxxx"))).status, 415);
    assert.equal((await upload("pa", appA, PDF, "application/pdf", "selfie")).status, 400);
    assert.equal((await upload("pa", appA, Buffer.concat([PDF, Buffer.alloc(2 * 1024 * 1024)]))).status, 413);
    assert.equal((await upload("pb", appA, PDF)).status, 404, "another family");
    const up = await upload("pa", appA, PDF);
    assert.equal(up.status, 201, JSON.stringify(up.body));
    assert.ok(scanned.some(b => b.includes(PDF)), "ClamAV scanned the document before it was stored");
    assert.equal(up.body.data.filename, "lease.pdf");
    const doc = await fetch(`${server.base}/api/enrollment/documents/${up.body.data.id}`, { headers: { cookie: s.p1.cookie } });
    assert.equal(doc.status, 200);
    assert.equal(doc.headers.get("content-security-policy"), "default-src 'none'; sandbox");
    assert.deepEqual(Buffer.from(await doc.arrayBuffer()), PDF);
    for (const who of ["pb", "p2", "t1"]) assert.equal((await fetch(`${server.base}/api/enrollment/documents/${up.body.data.id}`, { headers: { cookie: s[who].cookie } })).status, who === "t1" ? 403 : 404, who);
    assert.equal((await as("pb")("GET", `/api/enrollment/applications/${appA}`)).status, 404);
    assert.equal((await as("p2")("GET", `/api/enrollment/applications/${appA}`)).status, 404, "other school's principal");
    assert.equal((await as("supt2")("GET", `/api/enrollment/applications/${appA}`)).status, 404, "other district");
    const mine = await as("pa")("GET", "/api/enrollment/mine");
    assert.equal(mine.body.data.applications[0].files.length, 1);
    assert.equal((await as("pb")("GET", "/api/enrollment/mine")).body.data.applications.length, 0);
  });

  it("ClamAV must pass every document: infected or unscanned files are never stored", async () => {
    const stored = async b => (await admin.query("SELECT count(*)::int AS n FROM enrollment_documents WHERE sha256=$1", [sha(b)])).rows[0].n;
    const blocked = async () => (await admin.query("SELECT count(*)::int AS n FROM audit_events WHERE action='blocked' AND resource_type='enrollment_document' AND outcome='failure'")).rows[0].n;
    const infected = await upload("pa", appA, EICAR_PDF);
    assert.equal(infected.status, 422, JSON.stringify(infected.body));
    assert.equal(infected.body.error, "file_failed_virus_scan");
    assert.equal(await stored(EICAR_PDF), 0, "the infected file was not stored");
    assert.equal(await blocked(), 1, "the refusal is audited");
    clamUp = false;
    const other = Buffer.concat([PDF, Buffer.from("% unscanned\n")]);
    try {
      const down = await upload("pa", appA, other);
      assert.equal(down.status, 503, JSON.stringify(down.body));
      assert.equal(down.body.error, "scanning_unavailable");
    } finally { clamUp = true; }
    assert.equal(await stored(other), 0, "no scan, no file");
    assert.equal(await blocked(), 2);
    // A server with no ClamAV configured refuses documents instead of storing them unscanned.
    const bare = await startServer({ ...env, CLAMAV_HOST: "", DATABASE_URL: db.appUrl });
    try {
      const pa = await login(bare.base, idp, "pa", { email_verified: true });
      const r = await fetch(`${bare.base}/api/enrollment/applications/${appA}/documents?kind=other&filename=note.pdf`, {
        method: "POST", headers: { cookie: pa.cookie, "x-csrf-token": pa.csrf, "content-type": "application/pdf" }, body: other });
      assert.equal(r.status, 503);
      assert.equal((await r.json()).error, "scanning_not_configured");
    } finally { await bare.stop(); }
    assert.equal(await stored(other), 0);
    assert.equal((await as("pa")("GET", "/api/enrollment/mine")).body.data.applications[0].files.length, 1);
  });

  it("documents stored before scanning are scanned before anyone opens them (fails closed)", async () => {
    // Rows written before uploads were scanned have no scanned_at. Insert them as the owner, as they stand after the migration.
    let n = 0;
    const old = async (body = Buffer.concat([PDF, Buffer.from(`% stored before scanning ${++n}\n`)])) => (await admin.query(
      `INSERT INTO enrollment_documents(district_id,school_id,application_id,kind,filename,mime,bytes,sha256,content,uploaded_by)
       SELECT district_id,school_id,id,'other','old.pdf','application/pdf',$2,$3,$4,$5 FROM enrollment_applications WHERE id=$1 RETURNING id`,
      [appA, body.byteLength, sha(body), body, USERS.pa[0]])).rows[0].id;
    const row = async id => (await admin.query("SELECT status,review_note,reviewed_at,scanned_at,sha256,content FROM enrollment_documents WHERE id=$1", [id])).rows[0];
    const open = (who, id, base = server.base, sess = s[who]) => fetch(`${base}/api/enrollment/documents/${id}`, { headers: { cookie: sess.cookie } })
      .then(async r => ({ status: r.status, type: r.headers.get("content-type"), body: Buffer.from(await r.arrayBuffer()) }));
    const scansOf = body => scanned.filter(b => b.includes(body)).length;

    // A new upload is marked scanned when it is stored.
    assert.ok((await admin.query("SELECT scanned_at FROM enrollment_documents WHERE sha256=$1", [sha(PDF)])).rows[0].scanned_at, "new uploads carry scanned_at");

    // Clean old document: scanned, marked, then served; the next open doesn't scan again.
    const clean = await old(), cleanBody = (await row(clean)).content;
    assert.equal((await row(clean)).scanned_at, null);
    const first = await open("p1", clean);
    assert.equal(first.status, 200);
    assert.deepEqual(first.body, cleanBody);
    assert.equal(scansOf(cleanBody), 1, "scanned before it was served");
    assert.ok((await row(clean)).scanned_at, "marked scanned");
    assert.equal((await open("p1", clean)).status, 200);
    assert.equal(scansOf(cleanBody), 1, "a scanned document is not scanned again");

    // Nobody outside the application gets it, and nobody outside it triggers a scan.
    const unscanned = await old(), unscannedBody = (await row(unscanned)).content;
    for (const who of ["pb", "p2", "supt2", "t1", "pu"]) assert.equal((await open(who, unscanned)).status, ["t1", "pu"].includes(who) ? 403 : 404, who);
    assert.equal(scansOf(unscannedBody), 0, "no scan for callers who can't see it");
    assert.equal((await row(unscanned)).scanned_at, null);

    // Infected old document: refused with the upload's code, audited, left exactly as it was.
    const bad = await old(EICAR_PDF), before = await row(bad);
    const refused = await open("p1", bad);
    assert.equal(refused.status, 422);
    assert.equal(JSON.parse(refused.body).error, "file_failed_virus_scan");
    assert.deepEqual(await row(bad), before, "file, review status and scanned_at unchanged");
    const audited = await admin.query("SELECT outcome FROM audit_events WHERE action='blocked' AND resource_type='enrollment_document' AND resource_id=$1", [bad]);
    assert.deepEqual(audited.rows.map(r => r.outcome), ["failure"], "the refusal is audited");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM audit_events WHERE action='download' AND resource_id=$1", [bad])).rows[0].n, 0, "no download recorded");
    assert.equal((await open("pa", bad)).status, 422, "the family can't open it either");

    // ClamAV unreachable: stays closed and unchanged, then opens once a scan passes.
    clamUp = false;
    try {
      const down = await open("p1", unscanned);
      assert.equal(down.status, 503);
      assert.equal(JSON.parse(down.body).error, "scanning_unavailable");
    } finally { clamUp = true; }
    assert.equal((await row(unscanned)).scanned_at, null, "unchanged while ClamAV is down");

    // No ClamAV configured: closed, unchanged.
    const bare = await startServer({ ...env, CLAMAV_HOST: "", DATABASE_URL: db.appUrl });
    try {
      const p1 = await login(bare.base, idp, "p1", { email_verified: true });
      const r = await open("p1", unscanned, bare.base, p1);
      assert.equal(r.status, 503);
      assert.equal(JSON.parse(r.body).error, "scanning_not_configured");
      assert.equal((await open("p1", clean, bare.base, p1)).status, 200, "a scanned document still opens without ClamAV");
    } finally { await bare.stop(); }
    assert.equal((await row(unscanned)).scanned_at, null, "unchanged without ClamAV");

    const after = await open("p1", unscanned);
    assert.equal(after.status, 200);
    assert.deepEqual(after.body, unscannedBody);
    assert.ok((await row(unscanned)).scanned_at, "opens and is marked once a scan passes");

    // The family's own old document is scanned before it opens; only school leaders can mark it scanned.
    const fam = await old(), famBody = (await row(fam)).content;
    assert.equal((await open("pa", fam)).status, 200);
    assert.equal(scansOf(famBody), 1);
    assert.equal((await row(fam)).scanned_at, null, "a family can't set scanned_at");
  });

  it("the status machine: families can't offer themselves a seat; staff move it through review", async () => {
    assert.equal((await as("pa")("POST", `/api/enrollment/applications/${appA}/status`, { to: "offered" })).status, 409);
    assert.equal((await as("p1")("POST", `/api/enrollment/applications/${appA}/status`, { to: "enrolled" })).status, 400);
    assert.equal((await as("p1")("POST", `/api/enrollment/applications/${appA}/status`, { to: "review" })).status, 200);
    // The SQL trigger refuses a jump the API would never send.
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      await app.query("BEGIN");
      for (const [k, v] of [["app.district_id", ID.d1], ["app.user_id", USERS.pa[0]], ["app.role", "parent"], ["app.school_id", ID.s1]]) await app.query("SELECT set_config($1,$2,true)", [k, v]);
      await assert.rejects(app.query("UPDATE enrollment_applications SET status='accepted' WHERE id=$1", [appA]), /not allowed/);
      await app.query("ROLLBACK");
    } finally { await app.end(); }
    assert.equal((await as("p1")("POST", `/api/enrollment/applications/${appA}/status`, { to: "offered" })).status, 200);
  });

  it("capacity: the next family is waitlisted when seats run out", async () => {
    const r = await as("pb")("POST", "/api/enrollment/applications", { schoolId: ID.s1, schoolYear: YEAR, gradeLevel: "K", childFirstName: "Yan", childLastName: "Second" });
    appB = r.body.data.id;
    await as("p1")("POST", `/api/enrollment/applications/${appB}/status`, { to: "review" });
    const full = await as("p1")("POST", `/api/enrollment/applications/${appB}/status`, { to: "offered" });
    assert.equal(full.status, 409);
    assert.equal(full.body.error, "no_seats_left_use_waitlist");
    assert.equal((await as("p1")("POST", `/api/enrollment/applications/${appB}/status`, { to: "waitlisted" })).status, 200);
    const mine = (await as("pb")("GET", "/api/enrollment/mine")).body.data.applications[0];
    assert.equal(mine.waitlistPosition, 1);
    const board = (await as("p1")("GET", `/api/enrollment/board?year=${YEAR}`)).body.data;
    assert.deepEqual(board.capacity.map(c => [c.grade, c.seats, c.committed, c.waitlisted, c.full]), [["K", 1, 1, 1, true]]);
    assert.equal((await as("p2")("GET", `/api/enrollment/board?year=${YEAR}`)).body.data.columns.flatMap(c => c.items).length, 0, "S2 principal sees no S1 applications");
  });

  it("the family accepts and enrollment creates the student and the guardian link", async () => {
    assert.equal((await as("p1")("POST", `/api/enrollment/applications/${appA}/enroll`, {})).status, 409, "not accepted yet");
    assert.equal((await as("pa")("POST", `/api/enrollment/applications/${appA}/status`, { to: "accepted" })).status, 200);
    const e = await as("p1")("POST", `/api/enrollment/applications/${appA}/enroll`, {});
    assert.equal(e.status, 200, JSON.stringify(e.body));
    assert.match(e.body.data.studentNumber, /^ENR-2027-[0-9A-F]{8}$/);
    assert.equal(e.body.data.guardianLinked, true);
    const stu = await admin.query("SELECT display_name, grade_level, school_id FROM students WHERE id=$1", [e.body.data.studentId]);
    assert.deepEqual(stu.rows[0], { display_name: "Zoe Applicant", grade_level: "K", school_id: ID.s1 });
    const link = await admin.query("SELECT relationship FROM student_user_links WHERE student_id=$1 AND user_id=$2", [e.body.data.studentId, USERS.pa[0]]);
    assert.equal(link.rows[0].relationship, "guardian");
    const n = await admin.query("SELECT count(*)::int AS n FROM notification_outbox WHERE kind='enrollment' AND recipient_user_id=$1", [USERS.pa[0]]);
    assert.ok(n.rows[0].n >= 2);
    const events = await admin.query("SELECT to_status FROM enrollment_events WHERE application_id=$1 ORDER BY at", [appA]);
    assert.deepEqual(events.rows.map(r => r.to_status), ["applied", "review", "offered", "accepted", "enrolled"]);
    await assert.rejects(admin.query("UPDATE enrollment_events SET note='x' WHERE application_id=$1", [appA]));
    // FERPA purge removes the application, history and documents.
    await admin.query("BEGIN"); await admin.query(`SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true),
        set_config('app.role','superintendent',true), set_config('app.school_id','',true)`, [ID.d1, USERS.supt1[0]]);
    const out = (await admin.query("SELECT eduos_purge_student($1) AS j", [e.body.data.studentId])).rows[0].j;
    await admin.query("COMMIT");
    assert.equal(out.enrollment_applications, 1);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM enrollment_documents WHERE application_id=$1", [appA])).rows[0].n, 0);
  });

  it("retention: the feature function runs from the retention job and removes closed applications", async () => {
    const w = await as("pb")("POST", `/api/enrollment/applications/${appB}/status`, { to: "withdrawn" });
    assert.equal(w.status, 200, JSON.stringify(w.body));
    await admin.query("ALTER TABLE enrollment_applications DISABLE TRIGGER enrollment_applications_guard");
    await admin.query("UPDATE enrollment_applications SET updated_at=now()-interval '400 days' WHERE id=$1", [appB]);
    await admin.query("ALTER TABLE enrollment_applications ENABLE TRIGGER enrollment_applications_guard");
    const r = await run(["src/retention.js"], { ...baseEnv(), DATABASE_URL: db.ownerUrl });
    assert.equal(r.code, 0, r.out);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM enrollment_applications WHERE id=$1", [appB])).rows[0].n, 0);
  });

  it("the office records an inquiry and reviews a document; families, teachers and other schools cannot", async () => {
    const fresh = await startServer({ ...env, DATABASE_URL: db.appUrl }); // the enrollment rate limit is per server
    const sessions = {};
    for (const who of ["pa", "t1", "pu", "p1", "p2", "supt1", "supt2"]) sessions[who] = await login(fresh.base, idp, who, { email_verified: true });
    const as = who => client(fresh.base, sessions[who]);
    const inquiry = { schoolId: ID.s2, schoolYear: YEAR, gradeLevel: "2", childFirstName: "Ivy", childLastName: "Inquirer", guardianName: "Gail" };
    for (const who of ["pa", "t1", "pu"]) assert.equal((await as(who)("POST", "/api/enrollment/inquiries", inquiry)).status, 403, who);
    assert.equal((await as("p1")("POST", "/api/enrollment/inquiries", { ...inquiry, guardianEmail: "nope" })).status, 400);
    assert.equal((await as("supt1")("POST", "/api/enrollment/inquiries", { ...inquiry, schoolId: "x" })).status, 400);
    const foreign = await as("supt2")("POST", "/api/enrollment/inquiries", inquiry);
    assert.ok(foreign.status >= 400 && foreign.status < 500, `another district's school: ${foreign.status} ${JSON.stringify(foreign.body)}`);
    const made = await as("p1")("POST", "/api/enrollment/inquiries", inquiry);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal((await admin.query("SELECT school_id FROM enrollment_applications WHERE id=$1", [made.body.data.id])).rows[0].school_id, ID.s1, "a principal records it for their own school");

    const doc = (await admin.query(`INSERT INTO enrollment_documents(district_id,school_id,application_id,kind,filename,mime,bytes,sha256,content,uploaded_by,scanned_at)
      SELECT district_id,school_id,id,'other','r.pdf','application/pdf',$2,$3,$4,$5,now() FROM enrollment_applications WHERE id=$1 RETURNING id`, [made.body.data.id, PDF.byteLength, sha(PDF), PDF, USERS.pa[0]])).rows[0].id;
    const path = `/api/enrollment/documents/${doc}/review`;
    for (const who of ["pa", "t1"]) assert.equal((await as(who)("POST", path, { status: "verified" })).status, 403, who);
    for (const who of ["p2", "supt2"]) assert.equal((await as(who)("POST", path, { status: "verified" })).status, 404, who);
    assert.equal((await as("p1")("POST", path, { status: "maybe" })).status, 400);
    assert.equal((await as("p1")("POST", "/api/enrollment/documents/x/review", { status: "verified" })).status, 400);
    assert.equal((await as("p1")("POST", path, { status: "verified" })).status, 200);
    assert.equal((await admin.query("SELECT status FROM enrollment_documents WHERE id=$1", [doc])).rows[0].status, "verified");
    await fresh.stop();
  });
});
