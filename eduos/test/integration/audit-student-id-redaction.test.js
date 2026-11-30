// SEC-06 (db/198): audit events written before SEC-05 lose the student ID that
// tied a learner to a physical clearance or a Health Office emergency, and
// audit_events stays append-only.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed } from "./harness.js";

const SQL = readFile(new URL("../../db/198_redact_health_audit_student_ids.sql", import.meta.url), "utf8");

describe("legacy health audit details lose the student ID", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set" }, () => {
  let db, admin, owner;
  const ids = {};
  before(async () => {
    db = await createDatabase();
    const m = await run(["src/migrate.js"], { ...baseEnv({ OIDC_ISSUER: "http://127.0.0.1:1", EDUOS_APP_ROLE: db.names.app }), DATABASE_URL: db.ownerUrl });
    assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, "http://127.0.0.1:1");
    admin = new pg.Client(db.adminUrl); await admin.connect();
    owner = new pg.Client(db.ownerUrl); await owner.connect();
    // Rows as the API wrote them before SEC-05, plus ones that must not change.
    for (const [k, action, type, detail] of [
      ["clearance", "record", "physical_clearance", `student=${ID.alice};expires=2027-08-01`],
      ["glass", "break_glass", "ho_access_grant", `student=${ID.bob}`],
      ["roster", "roster_add", "activity_roster_entry", `activity=a1;student=${ID.alice}`],
      ["status", "view", "physical_clearance_status", "cleared=2;expiring=0"],
      ["clean", "record", "physical_clearance", "expires=2027-09-01"]]) {
      ids[k] = (await admin.query(`INSERT INTO audit_events(district_id,actor_user_id,actor_role,action,resource_type,resource_id,detail)
        VALUES($1,$2,'principal',$3,$4,'r-1',$5) RETURNING id`, [ID.d1, USERS.p1[0], action, type, detail])).rows[0].id;
    }
  });
  after(async () => { await owner?.end(); await admin?.end(); await db?.drop(); });
  const detail = async k => (await admin.query("SELECT detail FROM audit_events WHERE id=$1", [ids[k]])).rows[0].detail;

  it("removes the student ID from clearance and break-glass events, marks them, and leaves others alone", async () => {
    const before = (await admin.query("SELECT id, occurred_at, actor_user_id, action, resource_id FROM audit_events WHERE id=$1", [ids.clearance])).rows[0];
    await owner.query("BEGIN"); await owner.query(await SQL); await owner.query("COMMIT");
    assert.equal(await detail("clearance"), "expires=2027-08-01;redacted=student_id");
    assert.equal(await detail("glass"), "redacted=student_id");
    assert.equal(await detail("roster"), `activity=a1;student=${ID.alice}`, "not a health event");
    assert.equal(await detail("status"), "cleared=2;expiring=0");
    assert.equal(await detail("clean"), "expires=2027-09-01", "already clean");
    assert.deepEqual((await admin.query("SELECT id, occurred_at, actor_user_id, action, resource_id FROM audit_events WHERE id=$1", [ids.clearance])).rows[0], before);
  });

  it("running it again changes nothing", async () => {
    await owner.query("BEGIN"); await owner.query(await SQL); await owner.query("COMMIT");
    assert.equal(await detail("clearance"), "expires=2027-08-01;redacted=student_id");
    assert.equal(await detail("glass"), "redacted=student_id");
  });

  it("audit_events is append-only and forced-RLS again afterwards", async () => {
    // The superuser sees every row, so this reaches the trigger rather than an RLS-empty update.
    await assert.rejects(admin.query("UPDATE audit_events SET detail='x' WHERE id=$1", [ids.roster]), /append-only/);
    await assert.rejects(admin.query("DELETE FROM audit_events WHERE id=$1", [ids.roster]), /append-only/);
    const t = (await admin.query(`SELECT c.relrowsecurity rls, c.relforcerowsecurity force, g.tgenabled FROM pg_class c
      JOIN pg_trigger g ON g.tgrelid=c.oid AND g.tgname='audit_no_update' WHERE c.oid='public.audit_events'::regclass`)).rows[0];
    assert.deepEqual(t, { rls: true, force: true, tgenabled: "O" });
    assert.equal((await owner.query("SELECT count(*)::int n FROM audit_events")).rows[0].n, 0, "the owner is back under RLS (no district context, no rows)");
  });
});
