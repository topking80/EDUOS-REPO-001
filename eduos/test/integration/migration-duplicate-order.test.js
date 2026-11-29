// DB-01 (2026-11-29 audit, Medium): migration numbers 083 and 086 are each used
// twice. They can't be renamed (upgraded databases record migrations by file
// name), and test/migration-numbering.test.js stops a new duplicate. What could
// still go wrong: a database that applied a pair in the other order (merge
// order) ends up with a different schema. This builds the schema both ways and
// compares pg_dump output: the pairs are independent.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import pg from "pg";
import { PG_URL, createDatabase } from "./harness.js";

const PAIRS = [["083_commerce_refund_case_immutability.sql", "083_timeline_authorization_foundation.sql"],
  ["086_sis_scheduled_sync_foundation.sql", "086_student_history_time_capsule.sql"]];
// The same list and order as src/db.js shippedMigrations() (001-050 are in file-name order too).
const shippedMigrations = async () => (await readdir(new URL("../../db/", import.meta.url))).filter(f => /^\d{3}_[a-z0-9_]+\.sql$/.test(f)).sort();
const PG_DUMP = ["/usr/lib/postgresql/16/bin/pg_dump", "pg_dump"].find(p => { try { execFileSync(p, ["--version"]); return true; } catch { return false; } });

async function build(order) {
  const db = await createDatabase();
  const c = new pg.Client(db.ownerUrl); await c.connect();
  try {
    for (const name of order) await c.query(await readFile(new URL(`../../db/${name}`, import.meta.url), "utf8"));
  } finally { await c.end(); }
  const u = new URL(db.adminUrl);
  const schema = execFileSync(PG_DUMP, ["--schema-only", "--no-owner", "--no-privileges", "--dbname", u.toString()], { encoding: "utf8", maxBuffer: 256 << 20 })
    // Comments and pg_dump's per-run \restrict token aren't schema.
    .replace(/^--.*$/gm, "").replace(/^\\(un)?restrict .*$/gm, "").replace(/\n{2,}/g, "\n");
  return { db, schema };
}

describe("the duplicate-numbered migrations give the same schema in either order", { skip: (!PG_URL && "EDUOS_TEST_PG_URL not set") || (!PG_DUMP && "pg_dump not installed") }, () => {
  const dbs = [];
  after(async () => { for (const d of dbs) await d.drop(); });

  it("083 and 086 pairs, swapped, match the file-name order exactly", { timeout: 240000 }, async () => {
    const names = await shippedMigrations();
    for (const [a, b] of PAIRS) assert.ok(names.indexOf(a) + 1 === names.indexOf(b), `${a} then ${b} run back to back`);
    const swapped = [...names];
    for (const [a, b] of PAIRS) { const i = swapped.indexOf(a); [swapped[i], swapped[i + 1]] = [b, a]; }
    const normal = await build(names); dbs.push(normal.db);
    const other = await build(swapped); dbs.push(other.db);
    assert.ok(normal.schema.length > 100000, "the dump has the whole schema");
    assert.ok(normal.schema === other.schema, "schema differs when a duplicate pair runs in the other order");
  });
});
