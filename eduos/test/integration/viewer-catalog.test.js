// WATCH-01 slice 2: public streams and the viewer catalog, against real
// PostgreSQL as the runtime role. The district switches public streams on,
// a principal marks a stream public, and a viewer sees only the listing
// fields of published, upcoming public streams. Refusals first.
// Run: EDUOS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --test test/integration/viewer-catalog.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const cookieOf = (res, prefix) => (res.headers.getSetCookie?.() || []).map(c => c.split(";")[0]).find(c => c.startsWith(prefix) && !c.endsWith("="));
const hours = h => new Date(Date.now() + h * 3600_000).toISOString();

describe("WATCH-01 public streams and the viewer catalog", { skip }, () => {
  let db, district, google, server, admin, principal, supt, supt2, teacher, viewer;
  const as = s => client(server.base, s);

  async function viewerSession() {
    const start = await fetch(`${server.base}/auth/viewer/google/login`, { redirect: "manual" });
    const a = new URL(start.headers.get("location"));
    const code = crypto.randomBytes(12).toString("hex");
    google.codes.set(code, { sub: "cat-gran", nonce: a.searchParams.get("nonce"), email: "cat.gran@example.test", email_verified: true, name: "Gran" });
    const cb = await fetch(`${server.base}/auth/viewer/google/callback?code=${code}&state=${encodeURIComponent(a.searchParams.get("state"))}`,
      { redirect: "manual", headers: { cookie: cookieOf(start, "eduos_viewer_state_") } });
    const cookie = cookieOf(cb, "eduos_session=");
    const csrf = (await (await fetch(`${server.base}/api/csrf`, { headers: { cookie } })).json()).csrfToken;
    return { cookie, csrf };
  }
  async function event(title, { publish = true, startsIn = 24 } = {}) {
    const r = await as(principal)("POST", "/api/events", { eventKind: "concert", title, startsAt: hours(startsIn), endsAt: hours(startsIn + 2), venue: "Gym", publish });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.data.id;
  }
  const stream = (id, body, who = principal) => as(who)("PUT", `/api/events/${id}/stream`, { accessMode: "paid_pass", ...body });
  const catalog = async () => { const r = await as(viewer)("GET", "/api/viewer/events"); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.data; };

  before(async () => {
    db = await createDatabase();
    [district, google] = await Promise.all([startIdp(), startIdp()]);
    const env = baseEnv({ OIDC_ISSUER: district.issuer, EDUOS_APP_ROLE: db.names.app,
      VIEWER_GOOGLE_CLIENT_ID: "eduos-it", VIEWER_GOOGLE_CLIENT_SECRET: "g-secret", VIEWER_GOOGLE_ISSUER: google.issuer });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, district.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    [principal, supt, supt2, teacher] = await Promise.all(["p1", "supt1", "supt2", "t1"].map(s => login(server.base, district, s, { email_verified: true })));
    viewer = await viewerSession();
  });
  after(async () => { await server?.stop(); await admin?.end(); await Promise.all([district, google].map(i => i?.close())); await db?.drop?.(); });

  it("a stream can't go public until the district turns public streams on; only the district can", async () => {
    const id = await event("Winter concert");
    const refused = await stream(id, { audience: "public" });
    assert.equal(refused.status, 409); assert.equal(refused.body.error, "public_streams_not_allowed");
    for (const who of [principal, teacher]) {
      const r = await as(who)("PUT", "/api/stream-provider/public-streams", { allowed: true });
      assert.equal(r.status, 403, "only the superintendent or IT admin");
    }
    assert.equal((await as(supt)("PUT", "/api/stream-provider/public-streams", { allowed: "yes" })).status, 400);
    const on = await as(supt)("PUT", "/api/stream-provider/public-streams", { allowed: true });
    assert.equal(on.status, 200); assert.equal(on.body.data.publicStreamsAllowed, true);
    assert.equal((await as(supt)("GET", "/api/stream-provider")).body.data.publicStreamsAllowed, true);
    // District 2 is untouched.
    assert.equal((await as(supt2)("GET", "/api/stream-provider")).body.data.publicStreamsAllowed, false);
    const r = await stream(id, { audience: "public" });
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.data.audience, "public");
    assert.equal((await stream(id, { audience: "public" }, teacher)).status, 403, "a teacher can't set up a stream");
    const audit = (await admin.query("SELECT detail FROM audit_events WHERE action='settings' AND resource_type='district_stream_settings'")).rows.map(x => x.detail);
    assert.ok(audit.includes("public_streams=on"));
  });

  it("a title that names a student of the school can't go public or be renamed to one", async () => {
    const named = await event("Alice solo recital");
    const r = await stream(named, { audience: "public" });
    assert.equal(r.status, 409); assert.equal(r.body.error, "public_stream_title_names_student");
    assert.equal((await stream(named, { audience: "school" })).status, 200, "a school-only stream may keep the title");
    const id = await event("Spring band night");
    assert.equal((await stream(id, { audience: "public" })).status, 200);
    const renamed = await as(principal)("PATCH", `/api/events/${id}`, { title: "Spring band night with Bob" });
    assert.equal(renamed.status, 409); assert.equal(renamed.body.error, "public_stream_title_names_student");
    // The database refuses it too, as the runtime role with a principal's context.
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      await app.query("BEGIN");
      for (const [k, v] of Object.entries({ "app.district_id": ID.d1, "app.school_id": ID.s1, "app.role": "principal", "app.user_id": USERS.p1[0] }))
        await app.query("SELECT set_config($1, $2, true)", [k, v]);
      await assert.rejects(app.query("UPDATE event_streams SET audience='public' WHERE event_id=$1", [named]), /names a student/);
      await app.query("ROLLBACK");
    } finally { await app.end(); }
  });

  it("the viewer catalog lists only published, upcoming public streams, with the listing fields and stream-pass prices", async () => {
    const shown = await event("Fall musical");
    assert.equal((await stream(shown, { audience: "public" })).status, 200);
    for (const [name, passKind, priceCents, salesOpen] of [["Stream pass", "stream_pass", 500, true], ["Door ticket", "admission", 800, true], ["Early pass", "stream_pass", 300, false]])
      assert.equal((await as(principal)("POST", `/api/events/${shown}/ticket-types`, { name, passKind, priceCents, capacity: 100, salesOpen })).status, 201);
    const schoolOnly = await event("Staff assembly"); assert.equal((await stream(schoolOnly, { audience: "school" })).status, 200);
    const draft = await event("Draft play", { publish: false }); assert.equal((await stream(draft, { audience: "public" })).status, 200);
    const cancelled = await event("Rained out game"); assert.equal((await stream(cancelled, { audience: "public", status: "cancelled" })).status, 200);
    const past = await event("Last week's show", { startsIn: -30 }); assert.equal((await stream(past, { audience: "public" })).status, 200);

    const list = await catalog();
    const ids = list.map(e => e.eventId);
    assert.ok(ids.includes(shown));
    for (const hidden of [schoolOnly, draft, cancelled, past]) assert.ok(!ids.includes(hidden), `${hidden} must not be listed`);
    const item = list.find(e => e.eventId === shown);
    assert.deepEqual(Object.keys(item).sort(), ["access", "endsAt", "eventId", "kind", "live", "passes", "rating", "school", "startsAt", "title"]);
    assert.equal(item.school, "S1"); assert.equal(item.kind, "concert"); assert.equal(item.live, false); assert.equal(item.access, "paid_pass");
    assert.deepEqual(item.passes.map(({ ticketTypeId, ...p }) => (assert.match(ticketTypeId, /^[0-9a-f-]{36}$/), p)),
      [{ kind: "stream_pass", priceCents: 500, currency: "USD" }], "open stream passes only; no admission or closed sales, no names");
  });

  it("turning public streams off hides the district's streams; district sessions can't read the catalog", async () => {
    assert.ok((await catalog()).length > 0);
    assert.equal((await as(supt)("PUT", "/api/stream-provider/public-streams", { allowed: false })).status, 200);
    assert.deepEqual(await catalog(), []);
    assert.equal((await as(supt)("PUT", "/api/stream-provider/public-streams", { allowed: true })).status, 200);
    for (const who of [principal, supt, teacher]) {
      const r = await as(who)("GET", "/api/viewer/events");
      assert.equal(r.status, 403); assert.equal(r.body.error, "viewer_context_required");
    }
    assert.equal((await as(viewer)("GET", "/api/stream-provider")).status, 403, "a viewer reads no district setting");
  });
});
