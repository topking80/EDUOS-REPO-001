// Synthetic, trusted archives only. Never echo database errors or tool output.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, readdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify, isDeepStrictEqual } from "node:util";
import pg from "pg";

const [mode, dump, checksum, manifest, target, owner, runtime, report] = process.argv.slice(2);
const ident = name => /^[a-z_][a-z0-9_]{0,62}$/.test(name);
const quote = pg.escapeIdentifier;
const { PG_BIN, PGHOST, PGPORT, PGUSER, PGDATABASE, PGPASSWORD, PGPASSFILE } = process.env;
const env = { PATH: process.env.PATH, PGHOST, PGPORT, PGUSER, PGDATABASE, PGPASSWORD, PGPASSFILE };
const tool = (name, args) => promisify(execFile)(PG_BIN ? resolve(PG_BIN, name) : name,
  ["--no-password", ...args], { env, maxBuffer: 16 * 1024 * 1024 });

function requireCheck(ok) {
  if (!ok) throw new Error("check failed");
}

async function connect(database) {
  const client = new pg.Client({ database });
  await client.connect();
  return client;
}

async function digest() {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(dump)) hash.update(chunk);
  return hash.digest("hex");
}

async function inventory(db) {
  const { rows } = await db.query(`SELECT relname, relrowsecurity AND relforcerowsecurity AS forced
    FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p') ORDER BY relname COLLATE "C"`);
  const counts = Object.create(null);
  for (const { relname } of rows) {
    counts[relname] = (await db.query(`SELECT count(*) FROM public.${quote(relname)}`)).rows[0].count;
  }
  return { counts, forced: rows.filter(r => r.forced).map(r => r.relname) };
}

async function systemId(db) {
  return (await db.query("SELECT system_identifier::text FROM pg_control_system()")).rows[0].system_identifier;
}

async function constraints(db) {
  return (await db.query(`SELECT c.relname, conname, convalidated
    FROM pg_constraint k LEFT JOIN pg_class c ON c.oid=k.conrelid
    WHERE k.connamespace='public'::regnamespace
    ORDER BY c.relname COLLATE "C", conname COLLATE "C", convalidated`)).rows;
}

async function snapshot() {
  const db = await connect(PGDATABASE);
  try {
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await db.query("SET LOCAL row_security = off");
    const { rows: [source] } = await db.query("SELECT current_database() AS source, pg_export_snapshot() AS id");
    const data = await inventory(db);
    data.systemId = await systemId(db);
    data.constraints = await constraints(db);
    const districts = data.counts.students === undefined ? 0 :
      (await db.query("SELECT count(DISTINCT district_id)::int AS n FROM public.students")).rows[0].n;
    await (await open(dump, "wx")).close();
    await tool("pg_dump", ["-Fc", "--snapshot", source.id, "-f", resolve(dump)]);
    await db.query("COMMIT");
    const sha256 = await digest();
    await writeFile(checksum, sha256 + "\n", { flag: "wx" });
    await writeFile(manifest, JSON.stringify({ source: source.source, sha256, ...data, districts }), { flag: "wx" });
  } finally { await db.end(); }
}

async function verify(db, expected, check) {
  await check("migrations", async () => {
    const { rows } = await db.query("SELECT name FROM public.schema_migrations");
    const shipped = (await readdir(new URL("../db/", import.meta.url)))
      .filter(f => /^\d{3}_[a-z0-9_]+\.sql$/.test(f)).sort();
    requireCheck(isDeepStrictEqual(rows.map(r => r.name).sort(), shipped));
  });
  const actual = await check("counts", async () => {
    const data = await inventory(db);
    requireCheck(isDeepStrictEqual({ ...data.counts }, expected.counts));
    return data;
  });
  await check("forcedRls", () => requireCheck(actual.forced.includes("students") &&
    isDeepStrictEqual(actual.forced, expected.forced)));
  await check("constraints", async () => {
    requireCheck(isDeepStrictEqual(await constraints(db), expected.constraints));
  });
  await check("indexes", async () => {
    requireCheck(!(await db.query("SELECT 1 FROM pg_index WHERE NOT indisvalid")).rowCount);
  });
  await check("grants", async () => {
    // Compare restored runtime ACLs with the release template, ignoring ACL order.
    const privileges = async role => (await db.query(`WITH objects AS (
      SELECT 'relation' AS kind, oid, relacl AS acl FROM pg_class WHERE relnamespace='public'::regnamespace
      UNION ALL SELECT 'function', oid, proacl FROM pg_proc WHERE pronamespace='public'::regnamespace
      UNION ALL SELECT 'column:' || attnum, attrelid, attacl FROM pg_attribute WHERE attacl IS NOT NULL
    ) SELECT kind, oid, privilege_type, is_grantable FROM objects, aclexplode(acl)
      WHERE grantee=to_regrole($1) ORDER BY 1,2,3,4`, [role])).rows;
    if (runtime !== "eduos_app") requireCheck((await privileges("eduos_app")).length === 0);
    const restored = await privileges(runtime);
    await db.query(`BEGIN; SET LOCAL ROLE ${quote(owner)}`);
    const template = await readFile(new URL("../db/runtime_grants.template.sql", import.meta.url), "utf8");
    // Match migrate.js substitutions without loading API configuration.
    await db.query(template.replace(/\beduos_app\b/g, runtime).replace(/\bDATABASE eduos\b/g, `DATABASE ${target}`));
    await db.query("RESET ROLE");
    requireCheck(isDeepStrictEqual(restored, await privileges(runtime)));
    await db.query("ROLLBACK");
    const { rows: [tables] } = await db.query(`SELECT has_database_privilege($1, current_database(), 'CONNECT')
      AND has_schema_privilege($1,'public','USAGE') AND has_table_privilege($1,'students','SELECT')
      AND has_table_privilege($1,'schema_migrations','SELECT') AND NOT has_table_privilege($1,'students','DELETE') AS ok`, [runtime]);
    requireCheck(tables.ok);
  });
  await check("districtIsolation", async () => {
    const { rows } = await db.query("SELECT DISTINCT district_id FROM public.students");
    requireCheck(rows.length >= 2 && rows.length === expected.districts);
    await db.query(`SET SESSION AUTHORIZATION ${quote(runtime)}`);
    await db.query("SELECT set_config('app.district_id',$1,false)", [rows[0].district_id]);
    const visible = await db.query("SELECT DISTINCT district_id FROM public.students");
    requireCheck(visible.rowCount === 1 && visible.rows[0].district_id === rows[0].district_id);
  });
}

async function restore() {
  const file = await open(report, "wx");
  const result = { ok: false, created: false, checks: {} };
  const start = performance.now();
  async function check(name, run) {
    const entry = result.checks[name] = { ok: false };
    const before = performance.now();
    try {
      const value = await run();
      entry.ok = true;
      return value;
    } finally { entry.ms = Math.round(performance.now() - before); }
  }
  try {
    const hash = await check("dump", digest);
    await check("checksum", async () => requireCheck(hash === (await readFile(checksum, "utf8")).trim()));
    const list = await check("archive", () => tool("pg_restore", ["-Fc", "--list", resolve(dump)]));
    const master = / SCHEMA - master_control | TABLE master_control /.test(list.stdout);
    result.afterRestore = master ? "Run npm run mc:after-restore before serving" : "not applicable (Master Control only)";
    await check("districtArchive", () => requireCheck(!master));
    const expected = await check("manifest", async () => {
      const data = JSON.parse(await readFile(manifest, "utf8"));
      requireCheck(data.sha256 === hash && typeof data.source === "string" && ident(data.source));
      requireCheck(typeof data.systemId === "string" && /^\d+$/.test(data.systemId) && Array.isArray(data.constraints));
      requireCheck(Number.isSafeInteger(data.districts) && Array.isArray(data.forced) &&
        typeof data.counts?.students === "string" && typeof data.counts.schema_migrations === "string");
      return data;
    });
    await check("populatedDistricts", () => requireCheck(expected.districts >= 2));
    const admin = await check("connect", () => connect(PGDATABASE));
    try {
      await check("differentSource", async () =>
        requireCheck(expected.source !== target || expected.systemId !== await systemId(admin)));
      await check("roles", async () => {
        const roles = await admin.query(`SELECT 1 FROM pg_roles WHERE rolname IN ($1,$2)
          AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls AND NOT pg_has_role($2, $1, 'MEMBER')`, [owner, runtime]);
        requireCheck(roles.rowCount === 2);
      });
      await check("createNewDatabase", async () => {
        await admin.query(`CREATE DATABASE ${quote(target)} OWNER ${quote(owner)} TEMPLATE template0`);
        result.created = true;
      });
    } finally { await admin.end(); }
    const db = await check("target", () => connect(target));
    try {
      await check("empty", async () => requireCheck(!(await db.query(`SELECT 1 FROM pg_class c JOIN pg_namespace n
        ON n.oid=c.relnamespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema'`)).rowCount));
      await check("restore", () => tool("pg_restore", ["--exit-on-error", "--no-owner", "--role", owner, "-d", target, resolve(dump)]));
      await verify(db, expected, check);
    } finally { await db.end(); }
    result.ok = true;
  } catch {
    const failed = Object.keys(result.checks).at(-1);
    console.error(`Rehearsal failed at ${failed}. Never reuse a partial database.`);
    process.exitCode = 1;
  } finally {
    result.ms = Math.round(performance.now() - start);
    await file.writeFile(JSON.stringify(result) + "\n");
    await file.close();
  }
}

process.umask(0o077);
if (!PGHOST || PGHOST.includes(",") || !/^\d{1,5}$/.test(PGPORT) || !PGUSER || !PGDATABASE || !ident(PGDATABASE) ||
    !(mode === "snapshot" && process.argv.length === 6 ||
      mode === "restore" && process.argv.length === 10 && [target, owner, runtime].every(ident))) {
  console.error("Set PGHOST PGPORT PGUSER PGDATABASE. Use snapshot DUMP SHA256 MANIFEST or restore DUMP SHA256 MANIFEST TARGET OWNER RUNTIME REPORT");
  process.exitCode = 2;
} else {
  try {
    if (mode === "snapshot") await snapshot();
    else await restore();
  } catch {
    console.error("Rehearsal failed. Check connection settings, inputs and output paths.");
    process.exitCode = 1;
  }
}
