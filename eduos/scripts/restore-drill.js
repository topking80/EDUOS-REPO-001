// Synthetic, trusted archives only. Never echo database errors or tool output.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, readdir, readFile, stat, statfs, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { promisify, isDeepStrictEqual } from "node:util";
import pg from "pg";

const [mode, dump, checksum, manifest, target, owner, runtime, report] = process.argv.slice(2);
const ident = name => /^[a-z_][a-z0-9_]{0,62}$/.test(name);
const quote = pg.escapeIdentifier;
const { PG_BIN, PGHOST, PGPORT, PGUSER, PGDATABASE, PGPASSWORD, PGPASSFILE,
  DRILL_MIN_FREE_BYTES, DRILL_MIN_FREE_INODES, DRILL_DATA_FREE_BYTES, DRILL_DATA_FREE_INODES } = process.env;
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

// What must stay free after the copy is the operator's decision, so there is no default.
function headroom(volumes, neededBytes) {
  return { neededBytes, minFreeBytes: Number(DRILL_MIN_FREE_BYTES), minFreeInodes: Number(DRILL_MIN_FREE_INODES), volumes,
    ok: volumes.length > 0 && volumes.every(v => v.freeBytes - neededBytes >= Number(DRILL_MIN_FREE_BYTES) &&
      // null: this filesystem has no fixed inode count (Btrfs, for example).
      (v.freeInodes === null || v.freeInodes >= Number(DRILL_MIN_FREE_INODES))) };
}

async function localVolumes(path) {
  const { bavail, bsize, files, ffree } = await statfs(path);
  return [{ freeBytes: bavail * bsize, freeInodes: files ? ffree : null }];
}

// PostgreSQL may run in a container or on another host. The operator measures that disk and says what is
// free, so the drill never runs a command on the database server.
function serverVolumes() {
  return [{ freeBytes: Number(DRILL_DATA_FREE_BYTES), freeInodes: DRILL_DATA_FREE_INODES === "none" ? null : Number(DRILL_DATA_FREE_INODES) }];
}

async function databaseBytes(db) {
  return Number((await db.query("SELECT pg_database_size(current_database())::text AS n")).rows[0].n);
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
    const { rows: [source] } = await db.query(`SELECT current_database() AS source, pg_export_snapshot() AS id,
      to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS at`);
    const bytes = await databaseBytes(db);
    if (!headroom(await localVolumes(dirname(resolve(dump))), bytes).ok) {
      console.error("Not enough free space or inodes for the dump. Nothing was written.");
      process.exitCode = 1;
      return;
    }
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
    await writeFile(manifest, JSON.stringify({ source: source.source, sha256, snapshotAt: source.at, databaseBytes: bytes, ...data, districts }), { flag: "wx" });
  } finally { await db.end(); }
}

async function verify(db, expected, check, result) {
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
  async function context(district, role = "") {
    await db.query("SELECT set_config('app.district_id',$1,false), set_config('app.role',$2,false)", [district, role]);
  }
  const districts = await check("districtIsolation", async () => {
    const { rows } = await db.query(`SELECT DISTINCT ON (district_id) district_id, school_id, id
      FROM public.students ORDER BY district_id, id`);
    requireCheck(rows.length >= 2 && rows.length === expected.districts);
    await db.query(`SET SESSION AUTHORIZATION ${quote(runtime)}`);
    await context(rows[0].district_id);
    const visible = await db.query("SELECT DISTINCT district_id FROM public.students");
    requireCheck(visible.rowCount === 1 && visible.rows[0].district_id === rows[0].district_id);
    return rows;
  });
  await check("districtTables", async () => {
    const { rows } = await db.query(`SELECT c.relname, c.relrowsecurity AND c.relforcerowsecurity AS forced,
        has_any_column_privilege(c.oid, 'SELECT') AS readable
      FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='district_id' AND NOT a.attisdropped
      WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p') ORDER BY c.relname COLLATE "C"`);
    const names = keep => rows.filter(keep).map(r => r.relname);
    const tables = names(r => r.forced && r.readable);
    // No forced table is exempt. Two policies also admit a person across districts: transferred_records (the
    // receiving family or private school) and viewer_pass_orders (the viewer). Neither person is set here,
    // so both must show nothing foreign too. Tables this can't prove are named in the report.
    result.isolation = { checked: tables.length, withRows: expected.forced.filter(t => tables.includes(t) && expected.counts[t] !== "0").length,
      runtimeCannotRead: names(r => r.forced && !r.readable), notForced: names(r => !r.forced) };
    requireCheck(tables.includes("students"));
    // Every row is foreign to at least one of two districts, so two cover rows that only one district has.
    for (const district of [districts[0].district_id, districts[1].district_id, ""]) {
      // Many policies show rows only to a role; the superintendent sees the most.
      for (const role of ["", "superintendent"]) {
        await context(district, role);
        for (const table of tables) {
          // An unreadable district_id is an error here, which fails the check.
          const foreign = await db.query(`SELECT 1 FROM public.${quote(table)}
            WHERE district_id IS DISTINCT FROM nullif($1,'')::uuid OR $1 = '' LIMIT 1`, [district]);
          if (foreign.rowCount) result.isolation.failed = table;
          requireCheck(!foreign.rowCount);
        }
      }
    }
  });
  await check("crossDistrictWrite", async () => {
    const [own, other] = districts;
    const attempt = async (sql, values) => {
      await db.query("SAVEPOINT attempt");
      try { return (await db.query(sql, values)).rowCount; }
      catch (error) { return error.code; }
      finally { await db.query("ROLLBACK TO SAVEPOINT attempt"); }
    };
    const insert = row => attempt(`INSERT INTO public.students(district_id,school_id,local_student_number,display_name)
      VALUES ($1,$2,'restore-drill-write','Restore drill')`, [row.district_id, row.school_id]);
    const rename = row => attempt("UPDATE public.students SET display_name=display_name WHERE id=$1", [row.id]);
    await db.query("BEGIN");
    await context(own.district_id);
    // The own-district writes prove that a refusal comes from the district, not from a missing grant.
    requireCheck(await insert(own) === 1 && await rename(own) === 1);
    requireCheck(await insert(other) === "42501" && await rename(other) === 0);
    requireCheck(await attempt("UPDATE public.students SET district_id=$2 WHERE id=$1", [own.id, other.district_id]) === "42501");
    await context("");
    requireCheck(await insert(own) === "42501" && await rename(own) === 0);
    await db.query("ROLLBACK");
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
    result.dumpBytes = (await stat(dump)).size;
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
      requireCheck(Number.isSafeInteger(data.databaseBytes) && data.databaseBytes > 0 &&
        /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(data.snapshotAt));
      result.snapshotAt = data.snapshotAt;
      result.sourceDatabaseBytes = data.databaseBytes;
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
      await check("headroom", async () => {
        result.headroom = headroom(serverVolumes(), expected.databaseBytes);
        requireCheck(result.headroom.ok);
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
      result.databaseBytes = await databaseBytes(db);
      await verify(db, expected, check, result);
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
    ![DRILL_MIN_FREE_BYTES, DRILL_MIN_FREE_INODES].every(n => /^[1-9]\d{0,14}$/.test(n)) ||
    mode === "restore" && !(/^\d{1,15}$/.test(DRILL_DATA_FREE_BYTES) && /^(\d{1,15}|none)$/.test(DRILL_DATA_FREE_INODES)) ||
    !(mode === "snapshot" && process.argv.length === 6 ||
      mode === "restore" && process.argv.length === 10 && [target, owner, runtime].every(ident))) {
  console.error("Set PGHOST PGPORT PGUSER PGDATABASE DRILL_MIN_FREE_BYTES DRILL_MIN_FREE_INODES, and DRILL_DATA_FREE_BYTES DRILL_DATA_FREE_INODES to restore. Use snapshot DUMP SHA256 MANIFEST or restore DUMP SHA256 MANIFEST TARGET OWNER RUNTIME REPORT");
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
