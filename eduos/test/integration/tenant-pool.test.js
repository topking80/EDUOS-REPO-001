// Exercise the actual shared pool and migrated RLS policies, not fake clients.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PG_URL, ID, USERS, baseEnv, createDatabase, run, seed } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const keys = ["district_id", "user_id", "role", "school_id", "membership_role", "session_id", "viewer_id"];
const vp = { districtId: ID.d1, userId: USERS.vp1[0], role: "principal",
  membershipRole: "vice_principal", schoolId: ID.s1, sessionId: "e1000000-0000-4000-8000-000000000001" };
const supt = { districtId: ID.d2, userId: USERS.supt2[0], role: "superintendent" };
const ownSchool = [ID.alice, ID.bob];
const otherDistrict = [ID.xavier];

async function snapshot(client, runtimeRole, expectedActor, expectedStudents) {
  const { rows: [row] } = await client.query(`SELECT pg_backend_pid() AS pid, current_user AS runtime_role,
    ${keys.map(key => `nullif(current_setting('app.${key}', true), '') AS ${key}`).join(", ")}`);
  assert.equal(row.runtime_role, runtimeRole);
  const expected = expectedActor
    ? [expectedActor.districtId, expectedActor.userId, expectedActor.role, expectedActor.schoolId || null,
      expectedActor.membershipRole || expectedActor.role, expectedActor.sessionId || null, expectedActor.viewerId || null]
    : keys.map(() => null);
  assert.deepEqual(keys.map(key => row[key]), expected, "all transaction context fields match");
  const { rows } = await client.query("SELECT id FROM students ORDER BY id");
  assert.deepEqual(rows.map(r => r.id), expectedStudents, "migrated RLS limits student rows");
  return row.pid;
}

test("AUD-06: tenant pool isolates interleaved transactions and reuses rolled-back connections safely", { skip, timeout: 120_000 }, async () => {
  let db, pool, withTenantTransaction, assertSafeRuntimeRole;
  try {
    db = await createDatabase();
    const env = baseEnv({ EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, "https://idp.test");

    Object.assign(process.env, { ...env, DATABASE_URL: db.appUrl, DATABASE_POOL_MAX: "2", DATABASE_SSL: "false" });
    ({ pool, withTenantTransaction, assertSafeRuntimeRole } = await import("../../src/db.js"));
    assert.equal(await assertSafeRuntimeRole(), db.names.app);

    const ready = Promise.withResolvers(), release = Promise.withResolvers();
    const first = withTenantTransaction(vp, async client => {
      const pid = await snapshot(client, db.names.app, vp, ownSchool);
      ready.resolve(pid);
      await release.promise;
      assert.equal(await snapshot(client, db.names.app, vp, ownSchool), pid);
      return pid;
    });
    let p1, p2;
    try {
      p1 = await Promise.race([ready.promise, first]);
      p2 = await withTenantTransaction(supt, client => snapshot(client, db.names.app, supt, otherDistrict));
      assert.notEqual(p1, p2, "the two transactions overlapped on different real backends");
    } finally {
      release.resolve();
      await first;
    }
    assert.deepEqual(pool.stats(), { total: 2, idle: 2, waiting: 0 });

    // Hold one physical backend so the abort, raw reuse and next tenants must use the other.
    const held = await pool.connect();
    try {
      const heldPid = await snapshot(held, db.names.app, null, []);
      let failedPid;
      await assert.rejects(withTenantTransaction(vp, async client => {
        failedPid = await snapshot(client, db.names.app, vp, ownSchool);
        assert.notEqual(failedPid, heldPid);
        const updated = await client.query("UPDATE students SET display_name=$1 WHERE id=$2 RETURNING display_name",
          ["Pending synthetic change", ID.alice]);
        assert.deepEqual(updated.rows, [{ display_name: "Pending synthetic change" }]);
        await client.query("SELECT 1/0");
      }), error => error.code === "22012" && error.rollbackError === undefined);
      const reused = await pool.connect();
      try {
        assert.equal(await snapshot(reused, db.names.app, null, []), failedPid,
          "the same backend is usable and unscoped after rollback");
      } finally { reused.release(); }

      assert.equal(await withTenantTransaction(supt, client =>
        snapshot(client, db.names.app, supt, otherDistrict)), failedPid);
      await withTenantTransaction(vp, async client => {
        assert.equal(await snapshot(client, db.names.app, vp, ownSchool), failedPid);
        assert.deepEqual((await client.query("SELECT display_name FROM students WHERE id=$1", [ID.alice])).rows,
          [{ display_name: "Alice A" }], "the failed transaction's write was rolled back");
      });
    } finally { held.release(); }
    assert.deepEqual(pool.stats(), { total: 2, idle: 2, waiting: 0 });
  } finally {
    await pool?.end();
    await db?.drop();
  }
});
