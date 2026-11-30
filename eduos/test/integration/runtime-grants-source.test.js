// SEC-04 (2026-11-29 audit, High 3): the runtime grants template is the only
// source of the runtime role's privileges, and a role that merely happens to
// be called eduos_app keeps nothing when it isn't the runtime role.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, baseEnv, run, createDatabase } from "./harness.js";

const PRIVS = `SELECT count(*)::int AS n FROM (
    SELECT 1 FROM pg_class c CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p
      WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND has_table_privilege($1, c.oid, p)
    UNION ALL SELECT 1 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
      WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped AND has_column_privilege($1, a.attrelid, a.attnum, 'SELECT')
    UNION ALL SELECT 1 FROM pg_proc f WHERE f.pronamespace='public'::regnamespace AND has_function_privilege($1, f.oid, 'EXECUTE')
      AND NOT has_function_privilege('public', f.oid, 'EXECUTE')) x`;

describe("runtime grants come only from the template", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set" }, () => {
  let db, admin, env;
  const migrate = () => run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
  before(async () => {
    // A cluster may well have a role called eduos_app that isn't this database's runtime role.
    const c = new pg.Client(PG_URL); await c.connect();
    await c.query("CREATE ROLE eduos_app NOLOGIN NOSUPERUSER NOBYPASSRLS").catch(e => { if (e.code !== "42710" && e.code !== "23505") throw e; });
    await c.end();
    db = await createDatabase();
    env = baseEnv({ OIDC_ISSUER: "http://127.0.0.1:1", EDUOS_APP_ROLE: db.names.app });
    const m = await migrate();
    assert.equal(m.code, 0, m.out);
    assert.match(m.out, /privileges removed from eduos_app/);
    admin = new pg.Client(db.adminUrl); await admin.connect();
  });
  after(async () => { await admin?.end(); await db?.drop(); });

  it("a role named eduos_app that isn't the runtime role has nothing here", async () => {
    assert.equal((await admin.query(PRIVS, ["eduos_app"])).rows[0].n, 0);
    assert.ok((await admin.query(PRIVS, [db.names.app])).rows[0].n > 1000, "the runtime role keeps its grants");
  });

  it("a grant made outside the template is gone after the next migrate", async () => {
    await admin.query(`GRANT DELETE, TRUNCATE ON students TO ${db.names.app}`);
    await admin.query(`GRANT SELECT ON ho_visits TO ${db.names.app}`);
    const m = await migrate();
    assert.equal(m.code, 0, m.out);
    const q = (sql, ...a) => admin.query(sql, a).then(r => r.rows[0].ok);
    assert.equal(await q("SELECT has_table_privilege($1, 'students', 'DELETE') AS ok", db.names.app), false);
    assert.equal(await q("SELECT has_table_privilege($1, 'students', 'TRUNCATE') AS ok", db.names.app), false);
    assert.equal(await q("SELECT has_table_privilege($1, 'ho_visits', 'SELECT') AS ok", db.names.app), false, "Health Office stays definer-only");
    assert.equal(await q("SELECT has_table_privilege($1, 'students', 'SELECT') AS ok", db.names.app), true, "template grants are back");
  });
});
