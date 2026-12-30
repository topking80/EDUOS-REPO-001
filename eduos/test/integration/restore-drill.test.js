import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, baseEnv, createDatabase, run, seed } from "./harness.js";

test("synthetic restore rehearsal rejects unsafe inputs and verifies a new copy", { skip: !PG_URL }, async t => {
  const db = await createDatabase();
  const dir = await mkdtemp(join(tmpdir(), "eduos-drill-"));
  const admin = new pg.Client(PG_URL);
  await admin.connect();
  const { db: source, owner, app } = db.names;
  const target = source + "_copy";
  let created = false;
  t.after(async () => {
    try {
      if (created) await admin.query(`DROP DATABASE ${pg.escapeIdentifier(target)}`);
    } finally {
      await admin.end();
      await rm(dir, { recursive: true });
      await db.drop();
    }
  });
  const url = new URL(PG_URL);
  const env = baseEnv({ PGHOST: url.hostname, PGPORT: url.port || "5432", PGUSER: url.username,
    PGPASSWORD: decodeURIComponent(url.password) || randomUUID(), PGDATABASE: url.pathname.slice(1) || "postgres",
    PG_BIN: process.env.PG_BIN, EDUOS_APP_ROLE: app,
    DRILL_MIN_FREE_BYTES: "1", DRILL_MIN_FREE_INODES: "1",
    DRILL_DATA_FREE_BYTES: "9".repeat(15), DRILL_DATA_FREE_INODES: "none" });
  const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
  assert.equal(migrated.code, 0, migrated.out);
  await seed(db.adminUrl, env.OIDC_ISSUER);
  const script = "scripts/restore-drill.js";
  const [dump, sha, manifest, bad] = ["dump", "sha", "manifest", "bad"].map(name => join(dir, name));
  for (const low of [{ DRILL_MIN_FREE_BYTES: "9".repeat(15) }, { DRILL_MIN_FREE_INODES: "9".repeat(15) }]) {
    const refused = await run([script, "snapshot", dump, sha, manifest], { ...env, ...low, PGDATABASE: source });
    assert.equal(refused.code, 1, refused.out);
    assert.match(refused.out, /Not enough free space or inodes/);
  }
  for (const unset of [{ DRILL_MIN_FREE_BYTES: "" }, { DRILL_MIN_FREE_INODES: "0" }]) {
    assert.equal((await run([script, "snapshot", dump, sha, manifest], { ...env, ...unset, PGDATABASE: source })).code, 2);
  }
  assert.deepEqual(await readdir(dir), [], "nothing is written without headroom");
  const snapshot = await run([script, "snapshot", dump, sha, manifest], { ...env, PGDATABASE: source });
  assert.equal(snapshot.code, 0, snapshot.out);
  async function drill(name, archive, sum, database, failure, extra = {}) {
    const report = join(dir, name);
    const { code, out } = await run([script, "restore", archive, sum, manifest, database, owner, app, report], { ...env, ...extra });
    const json = await readFile(report, "utf8");
    const result = JSON.parse(json);
    if (result.created && database === target) created = true;
    for (const secret of [env.PGPASSWORD, env.PGHOST, "postgres://", "postgresql://", source]) {
      assert.ok(!(json + out).includes(secret), "output must omit connection details");
    }
    assert.equal(code, failure ? 1 : 0, json);
    assert.equal(result.ok, !failure);
    assert.equal(result.created, !failure || ["constraints", "grants", "districtTables", "crossDistrictWrite"].includes(failure));
    if (failure === "districtArchive") assert.match(result.afterRestore, /npm run mc:after-restore before serving/);
    if (failure) {
      assert.equal(result.checks[failure].ok, false);
      if (!created) assert.equal((await admin.query("SELECT 1 FROM pg_database WHERE datname=$1", [target])).rowCount, 0);
    } else {
      assert.equal(result.afterRestore, "not applicable (Master Control only)");
      for (const key of ["checksum", "archive", "restore", "migrations", "counts", "constraints", "indexes", "forcedRls", "grants", "districtIsolation", "headroom", "districtTables", "crossDistrictWrite"]) {
        assert.ok(result.checks[key].ok && result.checks[key].ms >= 0, key);
      }
      assert.equal(result.dumpBytes, (await stat(archive)).size);
      assert.ok(result.databaseBytes > 0 && result.sourceDatabaseBytes > 0);
      assert.ok(Math.abs(Date.now() - Date.parse(result.snapshotAt)) < 3_600_000, result.snapshotAt);
      assert.ok(result.isolation.checked >= 300 && result.isolation.withRows >= 3, "district tables are compared");
      assert.ok(result.isolation.notForced.includes("memberships"), "tables outside forced row security are named");
      assert.ok(result.isolation.runtimeCannotRead.includes("viewer_pass_orders"));
    }
    return result;
  }
  await drill("missing", bad, sha, target, "dump");
  const bytes = await readFile(dump);
  await writeFile(bad, bytes.subarray(0, 100));
  await drill("truncated", bad, sha, target, "checksum");
  bytes[bytes.length - 1] ^= 1;
  await writeFile(bad, bytes);
  await drill("altered", bad, sha, target, "checksum");
  await writeFile(bad, "0".repeat(64));
  await drill("wrong", dump, bad, target, "checksum");
  const matching = join(dir, "matching");
  await writeFile(matching, createHash("sha256").update(await readFile(bad)).digest("hex"));
  await drill("unreadable", bad, matching, target, "archive");
  await drill("same", dump, sha, source, "differentSource");
  await drill("lowBytes", dump, sha, target, "headroom", { DRILL_MIN_FREE_BYTES: "9".repeat(15) });
  await drill("lowInodes", dump, sha, target, "headroom", { DRILL_MIN_FREE_INODES: "9".repeat(15), DRILL_DATA_FREE_INODES: "10" });
  await drill("fullServerDisk", dump, sha, target, "headroom", { DRILL_DATA_FREE_BYTES: "1" });
  for (const unmeasured of [{ DRILL_DATA_FREE_BYTES: "" }, { DRILL_DATA_FREE_INODES: "-" }]) {
    const refused = await run([script, "restore", dump, sha, manifest, target, owner, app, join(dir, "unmeasured")], { ...env, ...unmeasured });
    assert.equal(refused.code, 2, refused.out);
  }
  const original = await readFile(manifest, "utf8");
  const expected = JSON.parse(original);
  const deferred = expected.constraints.filter(c => !c.convalidated);
  assert.ok(deferred.some(c => c.conname === "ps_line_verification_time"));
  await writeFile(manifest, JSON.stringify({ ...expected, systemId: String(BigInt(expected.systemId) + 1n) }));
  await drill("otherCluster", dump, sha, source, "createNewDatabase");
  await writeFile(manifest, JSON.stringify({ ...expected, districts: 1 }));
  await drill("unprovable", dump, sha, target, "populatedDistricts");
  await writeFile(manifest, original);
  assert.equal((await run([script, "restore", dump, sha, manifest, target + ";", owner, app, bad], env)).code, 2);
  const sourceDb = new pg.Client(db.adminUrl);
  await sourceDb.connect();
  try {
    deferred[0].convalidated = true;
    await writeFile(manifest, JSON.stringify(expected));
    await drill("changedConstraint", dump, sha, target, "constraints");
    await admin.query(`DROP DATABASE ${pg.escapeIdentifier(target)}`);
    created = false;

    await sourceDb.query(`REVOKE SELECT ON schema_migrations FROM ${pg.escapeIdentifier(app)}`);
    const revoked = await run([script, "snapshot", dump + "acl", sha + "acl", manifest + "acl"], { ...env, PGDATABASE: source });
    assert.equal(revoked.code, 0, revoked.out);
    await writeFile(manifest, await readFile(manifest + "acl"));
    await drill("missingGrant", dump + "acl", sha + "acl", target, "grants");
    url.pathname = "/" + target;
    const partial = new pg.Client(url.toString());
    await partial.connect();
    try {
      const result = await partial.query("SELECT has_table_privilege($1,'schema_migrations','SELECT') AS ok", [app]);
      assert.equal(result.rows[0].ok, false);
    } finally { await partial.end(); }
    await admin.query(`DROP DATABASE ${pg.escapeIdentifier(target)}`);
    created = false;
    await writeFile(manifest, original);
    await sourceDb.query(`GRANT SELECT ON schema_migrations TO ${pg.escapeIdentifier(app)}`);
    // Each extra policy widens one thing; the students read check alone would pass all of them.
    for (const [name, policy, failure, table] of [
      ["foreignRead", "ON schools FOR SELECT USING (eduos_ctx_district() IS NOT NULL)", "districtTables", "schools"],
      ["noContext", "ON schools FOR SELECT USING (eduos_ctx_district() IS NULL)", "districtTables", "schools"],
      ["byRole", "ON assignments FOR SELECT USING (eduos_ctx_role() = 'superintendent')", "districtTables", "assignments"],
      ["foreignWrite", "ON students FOR INSERT WITH CHECK (true)", "crossDistrictWrite"]
    ]) {
      await sourceDb.query(`CREATE POLICY drill_leak ${policy}`);
      const leaky = await run([script, "snapshot", dump + name, sha + name, manifest + name], { ...env, PGDATABASE: source });
      assert.equal(leaky.code, 0, leaky.out);
      await sourceDb.query(`DROP POLICY drill_leak ON ${policy.split(" ")[1]}`);
      await writeFile(manifest, await readFile(manifest + name));
      const result = await drill(name, dump + name, sha + name, target, failure);
      assert.equal(result.isolation.failed, table);
      await admin.query(`DROP DATABASE ${pg.escapeIdentifier(target)}`);
      created = false;
    }
    await writeFile(manifest, original);
    await sourceDb.query("CREATE SCHEMA master_control");
    const mc = await run([script, "snapshot", dump + "mc", sha + "mc", manifest + "mc"], { ...env, PGDATABASE: source });
    assert.equal(mc.code, 0, mc.out);
    await drill("master", dump + "mc", sha + "mc", target, "districtArchive");
  } finally { await sourceDb.end(); }
  await drill("success", dump, sha, target);
  url.pathname = "/" + target;
  const copy = new pg.Client(url.toString());
  await copy.connect();
  try {
    const remaining = await copy.query("SELECT conname FROM pg_constraint WHERE connamespace='public'::regnamespace AND NOT convalidated");
    assert.deepEqual(remaining.rows.map(r => r.conname).sort(), deferred.map(c => c.conname).sort());
    await copy.query("CREATE TABLE marker AS SELECT 42 AS value");
    await drill("existing", dump, sha, target, "createNewDatabase");
    assert.deepEqual((await copy.query("SELECT * FROM marker")).rows, [{ value: 42 }]);
  } finally { await copy.end(); }
});
