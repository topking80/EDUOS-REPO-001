// DIST-LINKS 03 (db/336): the federal district list from Master Control's signed file,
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
});
