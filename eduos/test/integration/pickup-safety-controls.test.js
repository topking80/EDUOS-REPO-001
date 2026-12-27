// Pick-up and SafetyOS controls that had no route-level test: revoking an adult,
// cancelling an early dismissal, lifting a restriction, refusing a release,
// the principal's accountability board, cancelling a pending incident and the
// reunification manifest. Each has the positive case and who must not get in.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const NIL = "00000000-0000-4000-8000-000000000000";

describe("pick-up and safety controls", { skip }, () => {
  let db, idp, server, admin, s = {};
  const as = name => client(server.base, s[name]);
  const audit = async (action, type) => (await admin.query("SELECT count(*)::int AS n FROM audit_events WHERE action=$1 AND resource_type=$2", [action, type])).rows[0].n;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, WEBHOOK_SIGNING_KEY: "w".repeat(40) });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "t1", "pa", "pb"]) s[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("a family revokes a pick-up adult; another family, a teacher and a bad id cannot", async () => {
    const adult = (await as("pa")("POST", "/api/pickup/adults", { studentId: ID.alice, fullName: "Ruth Grandma", relationship: "Grandparent" })).body.data.id;
    assert.equal((await as("pa")("POST", "/api/pickup/adults/not-a-uuid/revoke", {})).status, 400);
    assert.equal((await as("t1")("POST", `/api/pickup/adults/${adult}/revoke`, {})).status, 403, "a teacher cannot revoke");
    assert.equal((await as("pb")("POST", `/api/pickup/adults/${adult}/revoke`, {})).status, 404, "another family cannot see the adult");
    assert.equal((await admin.query("SELECT status FROM pickup_adults WHERE id=$1", [adult])).rows[0].status, "pending", "nothing changed so far");
    const done = await as("pa")("POST", `/api/pickup/adults/${adult}/revoke`, {});
    assert.equal(done.status, 200); assert.equal(done.body.data.status, "revoked");
    assert.equal((await admin.query("SELECT status FROM pickup_adults WHERE id=$1", [adult])).rows[0].status, "revoked");
    assert.equal((await as("pa")("POST", `/api/pickup/adults/${adult}/revoke`, {})).status, 404, "already revoked");
    assert.equal(await audit("revoke", "pickup_adult"), 1);
  });

  it("a family cancels an early dismissal; others cannot, and it cannot be cancelled twice", async () => {
    const adult = (await as("p1")("POST", "/api/pickup/adults", { studentId: ID.alice, fullName: "Victor Uncle", relationship: "Uncle" })).body.data.id;
    const today = (await admin.query("SELECT (now() AT TIME ZONE 'America/New_York')::date::text AS d")).rows[0].d;
    const ed = (await as("pa")("POST", "/api/pickup/early-dismissals", { studentId: ID.alice, adultId: adult, date: today, time: "13:30", reason: "Dentist" })).body.data.id;
    assert.equal((await as("pa")("POST", "/api/pickup/early-dismissals/not-a-uuid/cancel", {})).status, 400);
    assert.equal((await as("t1")("POST", `/api/pickup/early-dismissals/${ed}/cancel`, {})).status, 403, "a teacher cannot cancel a family's request");
    assert.equal((await as("pb")("POST", `/api/pickup/early-dismissals/${ed}/cancel`, {})).status, 404, "another family cannot see it");
    assert.equal((await admin.query("SELECT status FROM pickup_early_dismissals WHERE id=$1", [ed])).rows[0].status, "requested");
    assert.equal((await as("pa")("POST", `/api/pickup/early-dismissals/${ed}/cancel`, {})).status, 200);
    assert.equal((await admin.query("SELECT status FROM pickup_early_dismissals WHERE id=$1", [ed])).rows[0].status, "cancelled");
    assert.equal((await as("pa")("POST", `/api/pickup/early-dismissals/${ed}/cancel`, {})).status, 404, "already cancelled");
    const told = (await admin.query("SELECT u.email,n.body FROM notification_outbox n JOIN users u ON u.id=n.recipient_user_id WHERE n.title='Early dismissal cancelled'")).rows;
    assert.ok(told.some(n => n.email === USERS.p1[2]), "the principal is told");
    assert.ok(!told.some(n => [USERS.p2[2], USERS.t1[2], USERS.pb[2]].includes(n.email)), "nobody outside the school's leads is told");
    assert.ok(told.every(n => !/Alice|Dentist|Victor/.test(n.body)), "the notice names no learner, reason or adult");
  });

  it("a principal lifts a restriction; families, teachers and another school's principal cannot", async () => {
    const r = (await as("p1")("POST", "/api/pickup/restrictions", { studentId: ID.alice, kind: "do_not_release", personName: "victor uncle", detail: "Court order 2026-114." })).body.data.id;
    assert.equal((await as("p1")("POST", "/api/pickup/restrictions/not-a-uuid/lift", {})).status, 400);
    for (const who of ["pa", "t1"]) assert.equal((await as(who)("POST", `/api/pickup/restrictions/${r}/lift`, {})).status, 403, who);
    assert.equal((await as("p2")("POST", `/api/pickup/restrictions/${r}/lift`, {})).status, 404, "another school's principal cannot see it");
    assert.equal((await admin.query("SELECT status FROM pickup_restrictions WHERE id=$1", [r])).rows[0].status, "active", "still active after every refusal");
    assert.equal((await as("p1")("POST", `/api/pickup/restrictions/${r}/lift`, {})).status, 200);
    assert.equal((await admin.query("SELECT status FROM pickup_restrictions WHERE id=$1", [r])).rows[0].status, "lifted");
    assert.equal((await as("p1")("POST", `/api/pickup/restrictions/${r}/lift`, {})).status, 404, "already lifted");
    assert.equal(await audit("lift", "pickup_restriction"), 1);
  });

  it("staff refuse a release with a written reason; families cannot, and the refusal is logged", async () => {
    const adult = (await as("p1")("POST", "/api/pickup/adults", { studentId: ID.alice, fullName: "Ruth Grandma", relationship: "Grandparent" })).body.data.id;
    const code = (await as("pa")("POST", "/api/pickup/tags", { adultId: adult })).body.data.code;
    assert.equal((await as("pa")("POST", "/api/pickup/deny", { code, reason: "No." })).status, 403, "a family cannot refuse a release");
    assert.equal((await as("t1")("POST", "/api/pickup/deny", { code })).status, 400, "a reason is required");
    assert.equal((await as("t1")("POST", "/api/pickup/deny", { code: "ZZZZZ-ZZZZZ", reason: "Not on the list." })).status, 404, "an unknown pass");
    const before = (await admin.query("SELECT count(*)::int AS n FROM pickup_events WHERE event='denied'")).rows[0].n;
    const done = await as("t1")("POST", "/api/pickup/deny", { code, reason: "Adult did not match the photo." });
    assert.equal(done.status, 200, JSON.stringify(done.body)); assert.equal(done.body.data.denied, 1);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM pickup_events WHERE event='denied'")).rows[0].n, before + 1);
    assert.equal(await audit("deny", "pickup_tag"), 1);
    const note = (await admin.query("SELECT title,body FROM notification_outbox WHERE kind='pickup' AND title LIKE 'Pick-up refused%'")).rows;
    assert.ok(note.length >= 1); for (const n of note) assert.doesNotMatch(`${n.title} ${n.body}`, /Alice|Ruth|photo|custody|court/i, "the notice names no one");
  });

  it("only a principal or the district reads the accountability board, scoped to a school", async () => {
    for (const who of ["pa", "t1"]) assert.equal((await as(who)("GET", "/api/pickup/accountability")).status, 403, who);
    const mine = await as("p1")("GET", "/api/pickup/accountability");
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.equal((await as("p1")("GET", `/api/pickup/accountability?schoolId=${ID.s2}`)).status, 200, "a principal always gets their own school");
    assert.equal((await as("p2")("GET", "/api/pickup/accountability")).status, 200);
    assert.ok((await audit("read", "pickup_accountability")) >= 2, "each read is audited");
  });

  it("a pending incident can be cancelled once; others cannot cancel it; a live one cannot be cancelled", async () => {
    const start = async () => (await as("t1")("POST", "/api/safety/incidents", { kind: "lockdown", isDrill: true })).body.data;
    const pending = await start();
    assert.equal(pending.status, "pending");
    assert.equal((await as("p1")("POST", "/api/safety/incidents/not-a-uuid/cancel", {})).status, 400);
    assert.equal((await as("p1")("POST", `/api/safety/incidents/${NIL}/cancel`, {})).status, 404);
    for (const who of ["pa", "pb"]) assert.equal((await as(who)("POST", `/api/safety/incidents/${pending.id}/cancel`, {})).status, 403, who);
    assert.equal((await as("p2")("POST", `/api/safety/incidents/${pending.id}/cancel`, {})).status, 404, "another school's principal cannot see it");
    assert.equal((await admin.query("SELECT status FROM safety_incidents WHERE id=$1", [pending.id])).rows[0].status, "pending");
    assert.equal((await as("t1")("POST", `/api/safety/incidents/${pending.id}/cancel`, {})).status, 200);
    assert.equal((await admin.query("SELECT status FROM safety_incidents WHERE id=$1", [pending.id])).rows[0].status, "cancelled");
    assert.equal((await as("t1")("POST", `/api/safety/incidents/${pending.id}/cancel`, {})).status, 409, "only a pending incident can be cancelled");
    const live = await start();
    assert.equal((await as("t1")("POST", `/api/safety/incidents/${live.id}/confirm`, { kind: "lockdown", isDrill: true })).status, 200);
    assert.equal((await as("t1")("POST", `/api/safety/incidents/${live.id}/cancel`, {})).status, 409, "a live incident is ended with an all-clear, not cancelled");
    assert.equal((await admin.query("SELECT status FROM safety_incidents WHERE id=$1", [live.id])).rows[0].status, "active");
    assert.equal((await as("p1")("POST", `/api/safety/incidents/${live.id}/all-clear`, { kind: "lockdown" })).status, 200, "end it so the next test can start one");
  });

  it("the reunification manifest is for school leads, and only once reunification has begun", async () => {
    const inc = (await as("t1")("POST", "/api/safety/incidents", { kind: "lockdown", isDrill: true })).body.data;
    assert.equal((await as("t1")("POST", `/api/safety/incidents/${inc.id}/confirm`, { kind: "lockdown", isDrill: true })).status, 200);
    assert.equal((await as("p1")("GET", "/api/safety/incidents/not-a-uuid/reunification-manifest")).status, 400);
    assert.equal((await as("p1")("GET", `/api/safety/incidents/${NIL}/reunification-manifest`)).status, 404);
    assert.equal((await as("p1")("GET", `/api/safety/incidents/${inc.id}/reunification-manifest`)).status, 409, "not in reunification yet");
    assert.equal((await as("p1")("POST", `/api/safety/incidents/${inc.id}/reunification`, { point: "Gym" })).status, 200);
    for (const who of ["pa", "pb", "t1"]) assert.equal((await as(who)("GET", `/api/safety/incidents/${inc.id}/reunification-manifest`)).status, 403, who);
    assert.equal((await as("p2")("GET", `/api/safety/incidents/${inc.id}/reunification-manifest`)).status, 404, "another school's principal");
    const ok = await as("p1")("GET", `/api/safety/incidents/${inc.id}/reunification-manifest`);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  });
});
