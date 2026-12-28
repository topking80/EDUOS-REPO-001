// VISIT-01 slice 5 (db/419, src/visitor-routes.js): the image of a visitor's ID. The desk adds it, only the people the
// principal chose open it, every view is audited, and the file goes with the visit. Local ClamAV and bucket stand-ins.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import net from "node:net";
import pg from "pg";
import sharp from "sharp";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const CUSTOM = {
  sec1: ["a0000000-0000-4000-8000-0000000000b1", "image-secretary", "school_secretary", ID.s1],
  sro1: ["a0000000-0000-4000-8000-0000000000b2", "image-sro", "sro", ID.s1],
  coun1: ["a0000000-0000-4000-8000-0000000000b3", "image-counselor", "counselor", ID.s1],
  sro2: ["a0000000-0000-4000-8000-0000000000b4", "image-sro-s2", "sro", ID.s2],
  chief: ["a0000000-0000-4000-8000-0000000000b5", "image-chief", "chief_of_staff", null]
};

describe("VISIT-01 ID images", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set", concurrency: false }, () => {
  let db, idp, server, env, admin, owner, runtime;
  const s = {};
  const call = (who, method, path, body) => client(server.base, s[who])(method, path, body);
  const expect = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.body)); if (error) assert.equal(r.body.error, error); return r.body?.data; };
  const signIn = async (visitorName, extra = {}, who = "sec1") => expect(await call(who, "POST", "/api/visitors",
    { requestId: randomUUID(), visitorName, visitorType: "other", reason: "meeting", destination: "front_office", idType: "state_id", ...extra }), 201);
  const as = async (who, fn) => {
    const [userId, , role, schoolId] = CUSTOM[who];
    await runtime.query("BEGIN");
    try {
      await runtime.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.membership_role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, userId, role, schoolId ?? ""]);
      return await fn(runtime);
    } finally { await runtime.query("ROLLBACK"); }
  };

  const files = new Map(); let failPut = false, loseAnswer = false, picture;
  const clam = net.createServer(sock => { let buf = Buffer.alloc(0); sock.on("data", d => { buf = Buffer.concat([buf, d]);
    if (buf.length >= 14 && buf.subarray(-4).equals(Buffer.alloc(4))) sock.end(buf.includes("infected") ? "stream: test FOUND\0" : buf.includes("scannerdown") ? "ERROR\0" : "stream: OK\0"); }); });
  const bucket = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    if (req.method === "PUT") { if (failPut || loseAnswer) res.statusCode = 500; if (!failPut) files.set(req.url, Buffer.concat(chunks)); return res.end(); }
    if (req.method === "DELETE") { files.delete(req.url); return res.end(); }
    res.end(files.get(req.url));
  });
  const upload = async (who, id, body = picture, type = "image/jpeg", csrf = s[who].csrf) => {
    const r = await fetch(`${server.base}/api/visitors/${id}/id-image`, { method: "POST", body, headers: { cookie: s[who].cookie, "content-type": type, "x-csrf-token": csrf } });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const open = (who, id) => fetch(`${server.base}/api/visitors/${id}/id-image`, { headers: { cookie: s[who].cookie } });

  before(async () => {
    for (const x of [clam, bucket]) await new Promise(r => x.listen(0, "127.0.0.1", r));
    picture = await sharp({ create: { width: 40, height: 25, channels: 3, background: "#557799" } }).withMetadata({ exif: { IFD0: { Copyright: "secret-place" } } }).jpeg().toBuffer();
    db = await createDatabase(); idp = await startIdp();
    env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, MEDIA_S3_ENDPOINT: `http://127.0.0.1:${bucket.address().port}`, MEDIA_S3_REGION: "us-east-1", MEDIA_S3_BUCKET: "test-files",
      MEDIA_S3_PATH_STYLE: "true", MEDIA_S3_ACCESS_KEY_ID: "AKTEST", MEDIA_S3_SECRET_ACCESS_KEY: randomUUID(), CLAMAV_HOST: "127.0.0.1", CLAMAV_PORT: String(clam.address().port) });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    owner = new pg.Client(db.ownerUrl); await owner.connect();
    runtime = new pg.Client(db.appUrl); await runtime.connect();
    for (const [userId, subject, role, schoolId] of Object.values(CUSTOM)) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$3,$3,$4)", [userId, idp.issuer, subject, `${subject}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,$4,true)", [userId, ID.d1, schoolId, role]);
    }
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of [...Object.keys(CUSTOM), "p1", "p2", "vp1", "t1", "pa", "pu", "supt1", "supt2"]) {
      const subject = CUSTOM[n]?.[1] ?? n;
      s[n] = await login(server.base, idp, subject, { email: `${subject}@test.invalid`, email_verified: true });
    }
    expect(await call("p1", "POST", "/api/visitors/staff", { userId: CUSTOM.sec1[0] }), 201);
  });
  after(async () => { await runtime?.end(); await owner?.end(); await admin?.end(); await server?.stop(); await idp?.close(); await db?.drop(); clam.close(); bucket.close(); });

  it("the desk adds one image; it is scanned, stripped of hidden data and stored privately", async () => {
    const v = await signIn("Ida Card");
    assert.equal(v.hasIdImage, false);
    for (const [body, type, status, error] of [[picture, "application/pdf", 415], [Buffer.from("not a picture"), "image/jpeg", 422, "not_a_valid_image"], [Buffer.from("infected"), "image/jpeg", 422, "file_failed_virus_scan"],
      [Buffer.from("scannerdown"), "image/jpeg", 503, "scanning_unavailable"], [picture, "image/png", 422]]) expect(await upload("sec1", v.id, body, type), status, error);
    assert.equal((await upload("sec1", v.id, picture, "image/jpeg", "")).status, 403);
    failPut = true; try { expect(await upload("sec1", v.id), 503, "storage_unavailable"); } finally { failPut = false; }
    assert.equal(files.size, 0);
    const twice = await Promise.all([upload("sec1", v.id), upload("sec1", v.id)]);
    assert.deepEqual(twice.map(r => r.status).sort(), [201, 409]);
    assert.equal(files.size, 1);
    const [[key, stored]] = [...files];
    assert.ok(key.includes(`visitors/${ID.d1}/${v.id}`)); assert.ok(!stored.includes("secret-place"));
    assert.equal(expect(await call("sec1", "GET", "/api/visitors"), 200).onSite.find(x => x.id === v.id).hasIdImage, true);
    const none = await signIn("Nona Shown", { idType: "none" });
    expect(await upload("sec1", none.id), 409, "no_id_shown");
  });

  it("only the principal and the people the principal chose open one, and every view is recorded", async () => {
    const v = await signIn("Vi Ewer");
    for (const who of ["coun1", "sro1", "t1", "pa", "pu", "chief", "supt1", "supt2"]) assert.equal((await upload(who, v.id)).status, 403, who);
    for (const who of ["p2"]) assert.equal((await upload(who, v.id)).status, 404, "another school's visit");
    expect(await upload("sec1", v.id), 201);
    for (const who of ["sec1", "sro1", "coun1", "t1", "pa", "pu", "chief", "supt1", "supt2", "sro2"]) {
      assert.equal((await open(who, v.id)).status, 403, who);
      expect(await call(who, "GET", "/api/visitors/id-images"), 403);
    }
    assert.equal((await open("p2", v.id)).status, 404);
    await as("sec1", c => assert.rejects(c.query("SELECT 1 FROM school_visit_id_images"), { code: "42501" }));
    const r = await open("p1", v.id);
    assert.equal(r.status, 200); assert.equal(r.headers.get("content-type"), "image/jpeg"); assert.match(r.headers.get("cache-control"), /no-store/);
    assert.equal((await sharp(Buffer.from(await r.arrayBuffer())).metadata()).width, 40);
    const named = expect(await call("p1", "POST", "/api/visitors/staff", { userId: CUSTOM.coun1[0], duty: "id_viewer" }), 201);
    assert.equal(expect(await call("coun1", "GET", "/api/visitors/me"), 200).viewsIds, true);
    assert.ok(expect(await call("coun1", "GET", "/api/visitors/id-images"), 200).some(x => x.id === v.id && x.visitorName === "Vi Ewer"));
    assert.equal((await open("coun1", v.id)).status, 200);
    expect(await call("p1", "POST", `/api/visitors/staff/${named.id}/remove`, {}), 200);
    assert.equal((await open("coun1", v.id)).status, 403);
    const seen = (await admin.query("SELECT actor_user_id, detail FROM audit_events WHERE resource_type='visitor_id_image' AND action='view' AND resource_id=$1", [v.id])).rows;
    assert.deepEqual(seen.map(x => x.actor_user_id).sort(), [USERS.p1[0], CUSTOM.coun1[0]].sort());
    assert.ok(seen.every(x => !x.detail));
  });

  const past60Days = async id => {
    await owner.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    await owner.query("UPDATE school_visits SET signed_in_at=now()-interval '61 days', service_date=current_date-61 WHERE id=$1", [id]);
    const r = await run(["src/retention.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(r.code, 0, r.out);
  };
  const stored = id => [...files.keys()].filter(k => k.toLowerCase().includes(id));

  it("the file goes when the visit's 60 days are over", async () => {
    const v = await signIn("Olden Days");
    expect(await upload("sec1", v.id), 201);
    const before = files.size;
    await past60Days(v.id);
    assert.equal((await admin.query("SELECT 1 FROM school_visit_id_images WHERE visit_id=$1", [v.id])).rowCount, 0);
    assert.deepEqual(stored(v.id), []); assert.equal(files.size, before - 1);
  });

  it("an id sent in capitals is the same file, so it opens and is deleted", async () => {
    const v = await signIn("Cap Itals");
    expect(await upload("sec1", v.id.toUpperCase()), 201);
    assert.ok(stored(v.id)[0].includes(v.id));
    assert.equal((await open("p1", v.id)).status, 200);
    assert.equal((await open("p1", v.id.toUpperCase())).status, 200);
    await past60Days(v.id);
    assert.deepEqual(stored(v.id), []);
  });

  it("a file kept by storage although the upload failed still goes with the visit, and nobody can open it", async () => {
    const v = await signIn("Lost Answer");
    loseAnswer = true; try { expect(await upload("sec1", v.id), 503, "storage_unavailable"); } finally { loseAnswer = false; }
    assert.equal(stored(v.id).length, 1);
    assert.equal((await open("p1", v.id)).status, 404);
    await past60Days(v.id);
    assert.deepEqual(stored(v.id), []);
  });
});
