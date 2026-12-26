// Ponytail audit #1 and #2: lockdown status changes that land at the same time
// run one after the other (one wins, the other gets 409 and sends nothing), and
// the car-line / roll-call limits count per staff account, not per school IP.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const LIMIT = 5;

describe("safety status races and per-account car-line / roll-call limits", { skip }, () => {
  let db, idp, server, admin; const s = {};
  const as = name => client(server.base, s[name]);
  const status = async id => (await admin.query("SELECT status FROM safety_incidents WHERE id=$1", [id])).rows[0].status;
  const notices = async id => (await admin.query("SELECT count(*)::int AS n, count(DISTINCT (recipient_user_id, channel, title))::int AS uniq FROM notification_outbox WHERE ref_id=$1", [id])).rows[0];
  const start = async () => { const r = await as("t1")("POST", "/api/safety/incidents", { kind: "lockdown", isDrill: true }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.data.id; };
  const codes = rs => rs.map(r => r.status).sort();

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl, PICKUP_VERIFY_RATE_LIMIT_PER_MIN: String(LIMIT), SAFETY_RATE_LIMIT_PER_MIN: "60" });
    for (const n of ["p1", "t1", "vp1"]) s[n] = await login(server.base, idp, n, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("confirm and cancel at the same time: one wins, the other gets 409, alerts match the final state", async () => {
    for (let round = 0; round < 3; round++) {
      const id = await start();
      const [confirm, cancel] = await Promise.all([as("t1")("POST", `/api/safety/incidents/${id}/confirm`, { kind: "lockdown", isDrill: true }),
        as("p1")("POST", `/api/safety/incidents/${id}/cancel`)]);
      assert.deepEqual(codes([confirm, cancel]), [200, 409], `${confirm.status} ${cancel.status}`);
      const n = await notices(id);
      if (confirm.status === 200) {
        assert.equal(await status(id), "active");
        assert.ok(n.n > 0 && n.n === n.uniq, JSON.stringify(n));
        assert.equal((await as("p1")("POST", `/api/safety/incidents/${id}/all-clear`, { kind: "lockdown" })).status, 200);
      } else {
        assert.equal(await status(id), "cancelled");
        assert.equal(n.n, 0, "a cancelled start alerts nobody");
      }
    }
  });

  it("two confirms at the same time alert everyone once", async () => {
    const id = await start();
    const rs = await Promise.all([as("t1")("POST", `/api/safety/incidents/${id}/confirm`, { kind: "lockdown", isDrill: true }),
      as("p1")("POST", `/api/safety/incidents/${id}/confirm`, { kind: "lockdown", isDrill: true })]);
    assert.deepEqual(codes(rs), [200, 409]);
    assert.equal(await status(id), "active");
    const n = await notices(id);
    assert.ok(n.n > 0 && n.n === n.uniq, `duplicate alerts: ${JSON.stringify(n)}`);

    // All clear and reunification together: a closed incident never reopens.
    const [clear, reunify] = await Promise.all([as("p1")("POST", `/api/safety/incidents/${id}/all-clear`, { kind: "lockdown" }),
      as("vp1")("POST", `/api/safety/incidents/${id}/reunification`, { point: "Gym" })]);
    assert.equal(clear.status, 200, JSON.stringify(clear.body));
    assert.ok([200, 409].includes(reunify.status), JSON.stringify(reunify.body));
    assert.equal(await status(id), "closed");
    assert.equal((await as("p1")("POST", `/api/safety/incidents/${id}/reunification`, { point: "Gym" })).status, 409);
  });

  it("pick-up verify: two staff on the same IP each get their own allowance", async () => {
    const hit = who => as(who)("POST", "/api/pickup/verify", { code: "ZZZZZ-ZZZZZ" });
    let st = 0, n = 0;
    while (st !== 429 && n++ < LIMIT + 3) st = (await hit("t1")).status;
    assert.equal(st, 429); assert.equal(n, LIMIT + 1, `cut off after ${n}`);
    assert.notEqual((await hit("p1")).status, 429, "the principal on the same Wi-Fi is not blocked");
    assert.equal((await hit("t1")).status, 429);
  });

  it("roll call: one teacher's limit does not block the principal on the same IP", async () => {
    const id = "00000000-0000-4000-8000-000000000000";
    const hit = who => as(who)("POST", `/api/safety/incidents/${id}/rollcall`, { entries: [] });
    let st = 0, n = 0;
    while (st !== 429 && n++ < 70) st = (await hit("t1")).status;
    assert.equal(st, 429, `still ${st} after ${n}`);
    assert.notEqual((await hit("p1")).status, 429);
  });
});
