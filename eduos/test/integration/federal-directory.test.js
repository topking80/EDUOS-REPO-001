// DIST-LINKS 03 (db/338): the federal district list from Master Control's signed file,
// against real PostgreSQL as the runtime role. The superintendent loads a signed release;
// IT reads its status; everyone signed in searches one state's districts; only https
// websites are kept; a changed, wrong-key or older file is refused; another district
// holds nothing; and on direct SQL only the superintendent's load function writes.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { bundleKeys } from "../../src/federation/policy-bundle.js";
import { DIRECTORY_FORMAT, signDirectory } from "../../src/federation/district-directory.js";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const PATH = "/api/district/federal-directory";

describe("DIST-LINKS 03 federal district list", { skip, concurrency: false }, () => {
  const mc = bundleKeys(crypto.randomBytes(24).toString("hex"));
  const rogue = bundleKeys(crypto.randomBytes(24).toString("hex"));
  let db, idp, server, appDb, s = {};
  const as = name => client(server.base, s[name]);
  const expect = (r, status, error) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    if (error) assert.equal(r.body.error, error);
    return r.body.data;
  };
  // 30 Tennessee agencies (so a page of 25 has a next page) and one in Ohio.
  const tn = Array.from({ length: 30 }, (_, i) => ({ nces_lea_id: String(4700000 + i), jurisdiction: "TN", name: `District ${String(i).padStart(2, "0")}`, city: "Nashville",
    website: i === 0 ? "https://www.d00.example.org/" : i === 1 ? "http://www.d01.example.org/" : i === 2 ? "www.d02.example.org" : null }));
  const records = [...tn, { nces_lea_id: "4700100", jurisdiction: "TN", name: "Knox County Schools", city: "Knoxville", website: "https://www.knoxschools.org/" },
    { nces_lea_id: "3900001", jurisdiction: "OH", name: "Columbus City Schools", city: "Columbus", website: "https://www.ccsoh.us/" }];
  const file = (year = "2024-2025", issued = "2026-12-19T12:00:00Z", recs = records, keys = mc, id = crypto.randomUUID()) => signDirectory({ format: DIRECTORY_FORMAT, issued_at: issued,
    release: { id, reporting_year: year, source_url: "https://nces.ed.gov/ccd/files.asp", source_sha256: "b".repeat(64) }, records: recs }, keys);

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, MC_POLICY_PUBLIC_KEY: mc.public });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "p1", "pa"]) s[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await idp?.close(); await db?.drop(); });

  it("shows nothing until a release is loaded", async () => {
    const empty = expect(await as("pa")("GET", "/api/directory/districts?state=TN"), 200);
    assert.deepEqual(empty, { release: null, records: [], nextOffset: null });
    const status = expect(await as("supt1")("GET", PATH), 200);
    assert.equal(status.configured, true);
    assert.equal(status.release, null);
  });

  it("only the superintendent loads a file, and only one signed by Master Control's key", async () => {
    expect(await as("p1")("POST", PATH, file()), 403, "forbidden");
    expect(await as("pa")("POST", PATH, file()), 403, "forbidden");
    expect(await as("pa")("GET", PATH), 403, "forbidden");
    expect(await as("supt1")("POST", PATH, file("2024-2025", undefined, records, rogue)), 400, "wrong_key");
    const changed = structuredClone(file()); changed.records[0].website = "https://evil.example.org/";
    expect(await as("supt1")("POST", PATH, changed), 400, "altered");
    expect(await as("supt1")("POST", PATH, { format: "eduos-policy-bundle-1" }), 400, "not_a_district_directory");
  });

  it("loads a release and keeps only https websites the list published", async () => {
    const first = file();
    const loaded = expect(await as("supt1")("POST", PATH, first), 201);
    assert.equal(loaded.reportingYear, "2024-2025");
    assert.equal(loaded.recordCount, 32);
    assert.equal(loaded.linked, 3, "only the three https websites are kept");
    assert.equal(expect(await as("supt1")("POST", PATH, first), 200).existing, true, "the same release again changes nothing");

    const page1 = expect(await as("pa")("GET", "/api/directory/districts?state=tn"), 200);
    assert.equal(page1.release.reportingYear, "2024-2025");
    assert.equal(page1.records.length, 25);
    assert.equal(page1.nextOffset, 25);
    assert.deepEqual(page1.records.slice(0, 3).map(r => [r.name, r.website]),
      [["District 00", "https://www.d00.example.org/"], ["District 01", null], ["District 02", null]]);
    const page2 = expect(await as("pa")("GET", "/api/directory/districts?state=TN&offset=25"), 200);
    assert.equal(page2.records.length, 6);
    assert.equal(page2.nextOffset, null);
    const knox = expect(await as("p1")("GET", "/api/directory/districts?state=TN&q=knox"), 200);
    assert.deepEqual(knox.records, [{ ncesId: "4700100", name: "Knox County Schools", city: "Knoxville", website: "https://www.knoxschools.org/" }]);
    const ohio = expect(await as("pa")("GET", "/api/directory/districts?state=OH"), 200);
    assert.deepEqual(ohio.records.map(r => r.name), ["Columbus City Schools"]);
  });

  it("refuses an older release and replaces the list with a newer one", async () => {
    expect(await as("supt1")("POST", PATH, file("2023-2024")), 409, "older_than_held");
    const newer = expect(await as("supt1")("POST", PATH, file("2025-2026", "2027-09-01T12:00:00Z", records.slice(-2))), 201);
    assert.equal(newer.recordCount, 2);
    const tnNow = expect(await as("pa")("GET", "/api/directory/districts?state=TN"), 200);
    assert.deepEqual(tnNow.records.map(r => r.name), ["Knox County Schools"]);
    assert.equal(tnNow.release.reportingYear, "2025-2026");
  });

  it("refuses bad searches", async () => {
    for (const q of ["state=ZZ", "state=TN&offset=7", "state=TN&offset=-25", "state=TN&offset=5025", `state=TN&q=${"a".repeat(121)}`, ""])
      expect(await as("pa")("GET", `/api/directory/districts?${q}`), 400, "invalid_query");
  });

  it("another district holds none of it", async () => {
    assert.equal(expect(await as("supt2")("GET", "/api/directory/districts?state=TN"), 200).release, null);
    assert.equal(expect(await as("supt2")("GET", PATH), 200).release, null);
  });

  it("on direct SQL, only the superintendent's load function writes", async () => {
    const asRole = async (role, user, school, sql, params = []) => {
      await appDb.query("BEGIN");
      try {
        await appDb.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)`, [ID.d1, user, role, school ?? ""]);
        return await appDb.query(sql, params);
      } finally { await appDb.query("ROLLBACK"); }
    };
    const rel = JSON.stringify({ release_id: crypto.randomUUID(), reporting_year: "2030-2031", source_url: "https://x.example/", source_sha256: "c".repeat(64), file_sha256: "d".repeat(64),
      key_fingerprint: "e".repeat(32), issued_at: "2030-01-01T00:00:00Z" });
    await assert.rejects(asRole("principal", USERS.p1[0], ID.s1, "SELECT eduos_load_federal_directory($1::jsonb, '[]'::jsonb)", [rel]), /only the superintendent/);
    await assert.rejects(asRole("parent", USERS.pa[0], ID.s1, "SELECT eduos_load_federal_directory($1::jsonb, '[]'::jsonb)", [rel]), /only the superintendent/);
    await assert.rejects(asRole("superintendent", USERS.supt1[0], null, "INSERT INTO federal_directory_districts(district_id,release_row,nces_lea_id,jurisdiction,name) SELECT $1,id,'4799999','TN','Fake' FROM federal_directory_releases LIMIT 1", [ID.d1]), /permission denied/);
    await assert.rejects(asRole("superintendent", USERS.supt1[0], null, "DELETE FROM federal_directory_districts"), /permission denied/);
    await assert.rejects(asRole("superintendent", USERS.supt1[0], null, "UPDATE federal_directory_districts SET website='https://evil.example/'"), /permission denied/);
  });

  it("serializes overlapping signed uploads and keeps directory metadata and rows consistent", { timeout: 60000 }, async () => {
    const olderRecords = [{ nces_lea_id: "4700001", jurisdiction: "TN", name: "Earlier synthetic district" }];
    const newerRecords = [{ nces_lea_id: "4700002", jurisdiction: "TN", name: "Latest synthetic district" }];
    const olderId = crypto.randomUUID();
    const olderFile = file("2026-2027", "2027-10-01T12:00:00Z", olderRecords, mc, olderId);
    const newerFile = file("2027-2028", "2028-10-01T12:00:00Z", newerRecords);
    const admin = new pg.Client(db.adminUrl);
    await admin.connect();
    const waitFor = async (condition, label) => {
      for (let i = 0; i < 100; i++) {
        if (await condition()) return;
        await new Promise(r => setTimeout(r, 50));
      }
      assert.fail(label);
    };
    let older, newer, reader, foreign, newerDone = false, readerDone = false, foreignDone = false;
    try {
      // A diagnostic-only trigger in the disposable database pauses the older upload at its insert.
      await admin.query(`CREATE FUNCTION test_pause_directory_load() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.release_id = '${olderId}'::uuid THEN PERFORM pg_advisory_xact_lock(314159265); END IF; RETURN NEW; END $$`);
      await admin.query("CREATE TRIGGER test_pause_directory_load BEFORE INSERT ON federal_directory_releases FOR EACH ROW EXECUTE FUNCTION test_pause_directory_load()");
      await admin.query("SELECT pg_advisory_lock(314159265)");
      older = as("supt1")("POST", PATH, olderFile);
      const blocked = async fragment => (await admin.query(`SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND application_name = 'eduos-api' AND wait_event_type = 'Lock'
          AND wait_event = 'advisory' AND strpos(query, $1) > 0`, [fragment])).rows[0].n > 0;
      await waitFor(() => blocked("eduos_load_federal_directory"), "older upload did not reach the insert barrier");
      newer = as("supt1")("POST", PATH, newerFile).then(r => { newerDone = true; return r; });
      await waitFor(async () => newerDone || await blocked("pg_advisory_xact_lock("), "newer upload neither finished nor waited for the district lock");
      reader = as("pa")("GET", "/api/directory/districts?state=TN").then(r => { readerDone = true; return r; });
      await waitFor(async () => readerDone || await blocked("pg_advisory_xact_lock_shared("), "reader neither finished nor waited for a consistent release");
      const newerWaited = !newerDone, readerWaited = !readerDone;
      foreign = as("supt2")("GET", "/api/directory/districts?state=TN").then(r => { foreignDone = true; return r; });
      await waitFor(() => foreignDone, "a different district's read must not wait for this district's promotion");
      assert.equal(expect(await foreign, 200).release, null);
      await admin.query("SELECT pg_advisory_unlock(314159265)");
      const [first, second, page] = await Promise.all([older, newer, reader]);
      expect(first, 201); expect(second, 201);
      const active = expect(await as("pa")("GET", "/api/directory/districts?state=TN"), 200);
      assert.equal(active.release.reportingYear, "2027-2028");
      assert.deepEqual(active.records.map(r => r.name), ["Latest synthetic district"], "the older release must not remove the newest records");
      assert.equal(newerWaited, true, "same-district promotions serialize");
      assert.equal(readerWaited, true, "the reader cannot split metadata and rows across a promotion");
      const observed = expect(page, 200);
      const expectedName = observed.release.reportingYear === "2026-2027" ? "Earlier synthetic district" : "Latest synthetic district";
      assert.ok(["2026-2027", "2027-2028"].includes(observed.release.reportingYear));
      assert.deepEqual(observed.records.map(r => r.name), [expectedName]);
      expect(await as("supt1")("POST", PATH, olderFile), 409, "older_than_held");
      assert.equal(expect(await as("supt1")("POST", PATH, newerFile), 200).existing, true);
      assert.equal(expect(await as("supt1")("GET", PATH), 200).release.recordCount, 1);
      assert.equal(expect(await as("supt2")("GET", PATH), 200).release, null);
    } finally {
      await admin.query("SELECT pg_advisory_unlock_all()").catch(() => {});
      await Promise.allSettled([older, newer, reader, foreign].filter(Boolean));
      await admin.query("DROP TRIGGER IF EXISTS test_pause_directory_load ON federal_directory_releases");
      await admin.query("DROP FUNCTION IF EXISTS test_pause_directory_load()");
      await admin.end();
    }
  });

  it("rechecks release order inside the load function and treats a repeated held release as a no-op", async () => {
    const newest = file("2028-2029", "2029-10-01T12:00:00Z", [{ nces_lea_id: "4700003", jurisdiction: "TN", name: "Held synthetic district" }]);
    const loaded = expect(await as("supt1")("POST", PATH, newest), 201);
    const call = async (releaseId, year, issued, commit = false) => {
      await appDb.query("BEGIN");
      let committed = false;
      try {
        await appDb.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','superintendent',true),set_config('app.school_id','',true)`, [ID.d1, USERS.supt1[0]]);
        const result = await appDb.query("SELECT eduos_load_federal_directory($1::jsonb, $2::jsonb) AS id", [JSON.stringify({ release_id: releaseId,
          reporting_year: year, source_url: "https://example.org/", source_sha256: "c".repeat(64), file_sha256: "d".repeat(64), key_fingerprint: "e".repeat(32), issued_at: issued }),
          JSON.stringify([{ nces_lea_id: "4700009", jurisdiction: "TN", name: "Do not replace held rows" }])]);
        if (commit) {
          const { rows: [existing] } = await appDb.query("SELECT id FROM federal_directory_releases WHERE release_id=$1", [releaseId]);
          assert.equal(result.rows[0].id, existing.id);
          await appDb.query("COMMIT");
          committed = true;
        }
        return result;
      } finally { if (!committed) await appDb.query("ROLLBACK"); }
    };
    await assert.rejects(call(crypto.randomUUID(), "2027-2028", "2028-10-01T12:00:00Z"), { code: "22023", message: "older_than_held" });
    await assert.rejects(call(crypto.randomUUID(), "2028-2029", "2029-09-01T12:00:00Z"), { code: "22023", message: "older_than_held" });
    const repeated = await call(loaded.releaseId, "2028-2029", "2029-10-01T12:00:00Z", true);
    assert.ok(repeated.rows[0].id, "a repeated current release returns its existing row");
    const held = expect(await as("pa")("GET", "/api/directory/districts?state=TN"), 200);
    assert.deepEqual(held.records.map(r => r.name), ["Held synthetic district"]);
  });

  it("two concurrent submissions of the same signed release commit exactly once", async () => {
    const id = crypto.randomUUID();
    const same = file("2029-2030", "2030-10-01T12:00:00Z", [{ nces_lea_id: "4700004", jurisdiction: "TN", name: "One synthetic district" }], mc, id);
    const replies = await Promise.all([as("supt1")("POST", PATH, same), as("supt1")("POST", PATH, same)]);
    assert.deepEqual(replies.map(r => r.status).sort(), [200, 201]);
    assert.deepEqual(replies.map(r => r.body.data.existing).sort(), [false, true]);
    const held = expect(await as("supt1")("GET", PATH), 200).release;
    assert.equal(held.releaseId, id);
    assert.equal(held.recordCount, 1);
    assert.deepEqual(expect(await as("pa")("GET", "/api/directory/districts?state=TN"), 200).records.map(r => r.name), ["One synthetic district"]);
    await appDb.query("BEGIN");
    try {
      await appDb.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','superintendent',true)`, [ID.d1, USERS.supt1[0]]);
      const { rows: [count] } = await appDb.query("SELECT count(*)::int AS n FROM federal_directory_releases WHERE release_id=$1", [id]);
      assert.equal(count.n, 1);
      const { rows: [auditCount] } = await appDb.query(`SELECT count(*)::int AS n FROM audit_events a
        JOIN federal_directory_releases r ON r.id::text=a.resource_id AND r.district_id=a.district_id
        WHERE r.release_id=$1 AND a.action='receive' AND a.resource_type='federal_directory'`, [id]);
      assert.equal(auditCount.n, 1);
    } finally { await appDb.query("ROLLBACK"); }
  });
});
