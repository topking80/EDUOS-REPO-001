// SEC-02 (migration 195, 2026-11-29 audit): the runtime role can't read stored
// provider secrets. It can write them; only the definers read one record's
// ciphertext, in the caller's own district, just before the API decrypts it.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed } from "./harness.js";

const SECRETS = [["commerce_provider_accounts", "secrets_enc"], ["district_stream_settings", "secrets_enc"],
  ["integration_connectors", "client_secret_enc"], ["integration_canvas_oauth_grants", "access_token_enc"],
  ["integration_canvas_oauth_grants", "refresh_token_enc"], ["sports_connectors", "secret_enc"]];

describe("sealed provider secrets", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set" }, () => {
  let db, admin, app;
  before(async () => {
    db = await createDatabase();
    const env = baseEnv({ OIDC_ISSUER: "http://127.0.0.1:1", EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, "http://127.0.0.1:1");
    admin = new pg.Client(db.adminUrl); await admin.connect();
    app = new pg.Client(db.appUrl); await app.connect();
    for (const [id, d, s] of [["e1000000-0000-4000-8000-000000000001", ID.d1, ID.s1], ["e2000000-0000-4000-8000-000000000002", ID.d2, ID.sd2]])
      await admin.query(`INSERT INTO sports_connectors(id,district_id,school_id,service,base_url,secret_enc,key_hint,send_roster,status,requested_by,decided_by)
        VALUES($1,$2,$3,'maxpreps','https://example.test',$4,'abcd',true,'approved',$5,$6)`, [id, d, s, `sealed-${d}`, USERS.p1[0], USERS.supt1[0]]);
  });
  after(async () => { await app?.end(); await admin?.end(); await db?.drop(); });

  const asApp = async (district, fn) => {
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.district_id', $1, true), set_config('app.user_id', $2, true), set_config('app.role', 'it_admin', true)", [district ?? "", USERS.supt1[0]]);
      return await fn();
    } finally { await app.query("ROLLBACK"); }
  };

  it("the runtime role can't SELECT any secret column, but can still read the rest and write the secret", async () => {
    for (const [t, col] of SECRETS) {
      assert.equal((await admin.query("SELECT has_column_privilege($1, $2, $3, 'SELECT') AS ok", [db.names.app, t, col])).rows[0].ok, false, `${t}.${col}`);
      assert.equal((await admin.query("SELECT has_column_privilege($1, $2, $3, 'INSERT') AS ok", [db.names.app, t, col])).rows[0].ok, true, `${t}.${col} stays writable`);
      assert.equal((await admin.query("SELECT has_any_column_privilege($1, $2, 'SELECT') AS ok", [db.names.app, t])).rows[0].ok, true, `${t} other columns readable`);
    }
    for (const q of ["SELECT secret_enc FROM sports_connectors", "SELECT * FROM commerce_provider_accounts", "SELECT refresh_token_enc FROM integration_canvas_oauth_grants"])
      await asApp(ID.d1, () => assert.rejects(app.query(q), { code: "42501" }, q));
    await asApp(ID.d1, async () => assert.equal((await app.query("SELECT key_hint FROM sports_connectors")).rowCount, 1));
  });

  it("no column that looks like a stored secret is readable (catches a new one)", async () => {
    // Resolve columns through pg_catalog OIDs rather than constructing relation
    // names from information_schema rows. This avoids search_path-dependent
    // resolution (including accidental public.pg_authid lookups) and keeps the
    // privilege assertion scoped strictly to real public-schema relations.
    const r = await admin.query(`SELECT c.relname||'.'||a.attname AS c
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
      WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f')
        AND a.attnum > 0 AND NOT a.attisdropped
        AND a.attname ~* '(secret|_enc$|access_token|refresh_token|api_key|password)'
        AND a.attname !~* '(hash|_set_at$|_fields$|_hint$)'
        AND has_column_privilege($1, c.oid, a.attname, 'SELECT')
      ORDER BY c.relname, a.attname`, [db.names.app]);
    assert.deepEqual(r.rows.map(x => x.c), []);
  });

  it("a definer returns only the caller's own district's record, and needs a session context", async () => {
    const read = id => app.query("SELECT eduos_sports_connector_secret($1) AS s", [id]).then(r => r.rows[0].s);
    await asApp(ID.d1, async () => {
      assert.equal(await read("e1000000-0000-4000-8000-000000000001"), `sealed-${ID.d1}`);
      assert.equal(await read("e2000000-0000-4000-8000-000000000002"), null, "another district's secret");
    });
    await asApp(null, () => assert.rejects(read("e1000000-0000-4000-8000-000000000001"), { code: "42501" }));
    await admin.query("UPDATE sports_connectors SET status='paused' WHERE id='e1000000-0000-4000-8000-000000000001'");
    await asApp(ID.d1, async () => assert.equal(await read("e1000000-0000-4000-8000-000000000001"), null, "only an approved connector's key"));
    for (const f of ["eduos_integration_connector_secret(uuid)", "eduos_canvas_grant_tokens(uuid)", "eduos_sports_connector_secret(uuid)"])
      assert.equal((await admin.query("SELECT has_function_privilege('public', $1, 'EXECUTE') AS ok", [f])).rows[0].ok, false, `${f} not PUBLIC`);
  });
});
