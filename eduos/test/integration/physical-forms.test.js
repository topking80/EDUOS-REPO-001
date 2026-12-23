// ATH-07C: real runtime role, local ClamAV and private bucket stand-ins.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

describe("ATH-07C physical forms", { skip: !PG_URL }, () => {
  let db, admin, idp, server, env, form, failPut = false;
  const sessions = {}, actors = {}, files = new Map();
  const pdf = Buffer.from("%PDF-1.4\n%%EOF");
  const path = `/api/students/${ID.alice}/physical-forms`;
  const settings = "/api/health/settings/physical-forms";
  const as = who => client(server.base, sessions[who]);
  const link = who => as(who)("POST", `/api/physical-forms/${form}/link`, {});
  const upload = async (who, body = pdf, csrf = sessions[who].csrf) => {
    const r = await fetch(server.base + path, { method: "POST", body, headers: { cookie: sessions[who].cookie,
      "content-type": "application/octet-stream", "x-csrf-token": csrf, "x-clinician-credential": "NP" } });
    return { status: r.status, ...await r.json() };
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
    for (const name of ["pa","pb","pu","t1","tp","p1","vp1","supt1"]) {
      const [id,,, [[d,s,role]]] = USERS[name];
      actors[name] = [id, role, ID[s], ID[d]];
      sessions[name] = await login(server.base, idp, name, { email_verified: true });
    }
    for (const [name, role, school, district = ID.d1] of [["n1","nurse",ID.s1],["n2","nurse",ID.s2],["n3","nurse",ID.sd2,ID.d2],
      ["at","athletic_trainer",ID.s1],["at2","athletic_trainer",ID.s2],["it","it_admin",null],["cos","chief_of_staff",null],["ad","teacher",ID.s1]]) {
      const email = name + "@test.edu";
      const { rows: [u] } = await admin.query("INSERT INTO users(oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$2,$3) RETURNING id", [idp.issuer,name,email]);
      await admin.query("INSERT INTO memberships(user_id,district_id,role,school_id,is_default) VALUES($1,$2,$3,$4,true)", [u.id,district,role,school]);
      actors[name] = [u.id,role,school,district];
      sessions[name] = await login(server.base, idp, name, { email, email_verified: true });
    }
    const team = (await as("p1")("POST", "/api/activities", { kind: "sport", title: "Soccer", status: "published" })).body.data;
    await admin.query("INSERT INTO activity_roster_entries(district_id,school_id,activity_id,student_id,added_by) VALUES($1,$2,$3,$4,$5)", [ID.d1,ID.s1,team.id,ID.alice,USERS.p1[0]]);
    await admin.query("INSERT INTO activity_staff(district_id,school_id,activity_id,user_id,staff_role,assigned_by) VALUES($1,$2,$3,$4,'coach',$5)", [ID.d1,ID.s1,team.id,USERS.t1[0],USERS.p1[0]]);
    await admin.query("INSERT INTO school_athletic_directors(district_id,school_id,user_id,assigned_by) VALUES($1,$2,$3,$4)", [ID.d1,ID.s1,actors.ad[0],USERS.p1[0]]);
  });
  after(async () => {
    await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop();
    storage.close(); clam.close();
  });

  it("requires CSRF, district retention, clean bytes and successful storage", async () => {
    assert.equal((await upload("pa", pdf, "")).status, 403);
    assert.equal((await upload("pa")).error, "retention_not_set");
    const days = { physicalFormRetentionDays: 30 };
    assert.equal((await as("n1")("PUT", settings, days)).status, 403);
    await assert.rejects(sql("n1", "SELECT eduos_ho_form_retention(30)"), /superintendent_required/);
    assert.equal((await as("supt1")("PUT", settings, { physicalFormRetentionDays: 29 })).status, 400);
    await assert.rejects(sql("supt1", "SELECT eduos_ho_form_retention(29)"), /check constraint/);
    assert.equal((await as("supt1")("PUT", settings, days)).status, 200);
    for (const [body,status] of [["",400],["bad.pdf",400],["%PDF-infected",422],["%PDF-down",503],[Buffer.alloc(10485761),413]])
      assert.equal((await upload("pa",body)).status,status);
    assert.equal((await admin.query("SELECT FROM audit_events WHERE resource_type='physical_form' AND action='blocked' AND detail IS NULL")).rowCount,5);
    failPut = true;
    try { assert.equal((await upload("n1")).status,503); } finally { failPut = false; }
    assert.equal(files.size,0);
    assert.equal((await admin.query("SELECT FROM ho_physical_forms")).rowCount,0);
  });

  it("keeps the guardian form pending until staff record dates for that learner", async () => {
    const r = await upload("pa");
    assert.equal(r.status,201,JSON.stringify(r));
    form = r.data.id;
    assert.equal(r.data.waiting,true);
    assert.equal((await admin.query("SELECT FROM student_physical_clearances")).rowCount,0);
    const list = (await as("at")("GET",path)).body.data;
    assert.deepEqual(list,[{ id: form, waiting: true, credential: "NP", mimeType: "application/pdf", sizeBytes: pdf.length, scannedAt: list[0].scannedAt }]);
    const dates = { formId: form, clearedOn: "2025-01-01" };
    assert.equal((await as("n1")("POST",`/api/students/${ID.bob}/physical-clearance`,dates)).status,404);
    assert.equal((await admin.query("SELECT FROM student_physical_clearances")).rowCount,0);
    assert.equal((await as("at")("POST",`/api/students/${ID.alice}/physical-clearance`,dates)).status,201);
    assert.equal((await as("n1")("GET",path)).body.data[0].waiting,false);
    for (const [who,bytes] of [["n1",[255,216,255,0]],["at",[137,80,78,71,13,10,26,10]]])
      assert.equal((await upload(who,Buffer.from(bytes))).data.waiting,false);
    assert.equal(files.size,3);
    assert.ok(files.has(`/test-files/health/${ID.d1}/physicals/${form}`));
  });

  it("denies other roles, schools, districts and restricted parents, including direct SQL", async () => {
    await admin.query("INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by) VALUES($1,$2,$3,$4,'court_order','Court order on file',$5)",
      [ID.d1,ID.s1,ID.alice,USERS.pa[0],USERS.p1[0]]);
    for (const who of ["pa","pb","pu","t1","tp","ad","p1","vp1","supt1","it","cos","n2","n3","at2"]) {
      assert.equal((await as(who)("GET",path)).status,404,who);
      assert.equal((await upload(who)).status,404,who);
      assert.equal((await link(who)).status,404,who);
      assert.deepEqual(await sql(who,"SELECT * FROM eduos_physical_forms($1)",[ID.alice]),[]);
      assert.deepEqual(await sql(who,"SELECT * FROM eduos_add_physical_form($1,'application/pdf',10,repeat('a',64),NULL)",[ID.alice]),[]);
      assert.deepEqual(await sql(who,"SELECT eduos_physical_link($1,repeat('a',64)) AS id",[form]),[{ id: null }]);
    }
    await assert.rejects(sql("supt1", "SELECT eduos_retention_feature_physical_forms('{}')"), /permission denied/);
    for (const table of ["ho_physical_forms","ho_physical_links"])
      for (const q of ["SELECT * FROM","DELETE FROM","INSERT INTO","UPDATE"])
        await assert.rejects(sql("n1",`${q} ${table}${q === "INSERT INTO" ? " DEFAULT VALUES" : q === "UPDATE" ? " SET district_id=district_id" : ""}`), /permission denied/);
  });

  it("binds links to the reader, checks expiry and roster again, and logs exactly once", async () => {
    for (const who of ["n1","at"]) {
      const { url,expiresInSeconds } = (await link(who)).body.data;
      assert.equal(expiresInSeconds,60);
      assert.equal((await as("pa")("GET",url)).status,404);
      const opens = await Promise.all([as(who)("GET",url),as(who)("GET",url)]);
      assert.deepEqual(opens.map(r => r.status).sort(),[200,404]);
      assert.equal(opens.find(r => r.status === 200).body,pdf.toString());
    }
    const expired = (await link("at")).body.data.url;
    await admin.query("UPDATE ho_physical_links SET expires_at=now()");
    assert.equal((await as("at")("GET",expired)).status,404);
    const url = (await link("at")).body.data.url;
    await admin.query("UPDATE activity_roster_entries SET status='inactive'");
    assert.equal((await as("at")("GET",url)).status,404);
    assert.equal((await upload("at")).status,404);
    await admin.query("UPDATE activity_roster_entries SET status='active'");
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1",[actors.at[0]]);
    assert.equal((await as("at")("GET",url)).status,404,"cached session after membership ended");
    assert.equal((await link("at")).status,404);
    assert.deepEqual(await sql("at","SELECT * FROM eduos_open_physical_form($1)",[crypto.createHash("sha256").update(url.split("/").pop()).digest("hex")]),[]);
    assert.deepEqual(await sql("at","SELECT * FROM eduos_physical_forms($1)",[ID.alice]),[]);
    assert.equal((await admin.query("SELECT FROM ho_read_log WHERE record_type='physical_form' AND record_id=$1",[form])).rowCount,2);
  });

  it("fails closed if the stored bytes change", async () => {
    const key = `/test-files/health/${ID.d1}/physicals/${form}`;
    files.set(key, Buffer.alloc(pdf.length));
    const { url } = (await link("n1")).body.data;
    assert.equal((await as("n1")("GET",url)).status,503);
    assert.equal((await as("n1")("GET",url)).status,404);
    files.set(key,pdf);
  });

  it("limits each account separately", async () => {
    for (const name of ["p2","supt1b"]) sessions[name] = await login(server.base,idp,name,{ email_verified: true });
    for (let i = 0; i < 30; i++) assert.equal((await as("p2")("GET",path)).status,404);
    assert.equal((await as("p2")("GET",path)).status,429);
    assert.equal((await as("supt1b")("GET",path)).status,404);
  });

  it("rejects uploads when storage or scanning is unconfigured", async () => {
    for (const [config,error] of [[{ MEDIA_S3_BUCKET: "" },"file_storage_not_configured"],[{ CLAMAV_HOST: "" },"scanning_not_configured"]]) {
      const other = await startServer({ ...env, ...config, DATABASE_URL: db.appUrl });
      try {
        const r = await fetch(other.base + path, { method: "POST", body: pdf, headers: { cookie: sessions.n1.cookie,
          "content-type": "application/octet-stream", "x-csrf-token": sessions.n1.csrf } });
        assert.equal(r.status,503);
        assert.equal((await r.json()).error,error);
      } finally { await other.stop(); }
    }
  });

  it("honours FED-07 and queues only expired copies in the nightly sweep", async () => {
    await admin.query("UPDATE ho_physical_forms SET scanned_at=now()-interval '31 days' WHERE id=$1",[form]);
    for (const hold of [true,false]) {
      await admin.query(`INSERT INTO district_policy_bundles(district_id,bundle_id,release_id,version,sha256,key_fingerprint,bundle,received_by)
        VALUES($1,$2,'test',$3,repeat('a',64),repeat('b',32),$4,$5)`,[ID.d1,String(hold),hold ? 1 : 2,
        { effective_from: "2000-01-01", policies: [{ id: "records.legal_hold", value: hold }] },USERS.supt1[0]]);
      const r = await run(["src/retention.js"], { ...baseEnv(), DATABASE_URL: db.ownerUrl });
      assert.equal(r.code,0,r.out);
      assert.equal((await admin.query("SELECT FROM ho_physical_forms")).rowCount,hold ? 3 : 2);
      assert.equal((await admin.query("SELECT FROM storage_deletions WHERE storage_key=$1",[`health/${ID.d1}/physicals/${form}`])).rowCount,hold ? 0 : 1);
    }
    const retry = await run(["src/retention.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(retry.code,0,retry.out);
    assert.equal(files.size,2);
    assert.equal(files.has(`/test-files/health/${ID.d1}/physicals/${form}`),false);
  });
});
