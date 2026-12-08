// Clubs & sports controls that had no route-level test: recording and
// publishing a game result, who reads results, who lists the media for an
// activity or an event, and the school lead's media moderation. Each has its
// positive case and who must not get in (a family, a pupil, a coach of another
// activity, another school's principal), with a check that nothing changed.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const NIL = "00000000-0000-4000-8000-000000000000";

describe("clubs & sports result and media controls", { skip }, () => {
  let db, idp, server, admin, s = {}, team, club, game, meeting, future, assetA, assetB;
  const as = name => client(server.base, s[name]);
  const one = async (sql, params) => (await admin.query(sql, params)).rows[0];
  const event = async (activityId, title, offsetHours) => (await admin.query(
    `INSERT INTO school_events(district_id,school_id,activity_id,title,starts_at,ends_at,status,created_by)
     VALUES($1,$2,$3,$4,now()+make_interval(hours=>$5::int),now()+make_interval(hours=>$5::int+2),'published',$6) RETURNING id`,
    [ID.d1, ID.s1, activityId, title, offsetHours, USERS.p1[0]])).rows[0].id;
  const asset = async (col, id) => (await admin.query(
    `INSERT INTO activity_media_assets(district_id,school_id,${col},media_kind,storage_key,mime_type,byte_size,uploaded_by)
     VALUES($1,$2,$3,'image',$4,'image/jpeg',1000,$5) RETURNING id`, [ID.d1, ID.s1, id, `k/${col}-${id}.jpg`, USERS.p1[0]])).rows[0].id;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "t1", "pa", "pb", "pu", "supt1"]) s[name] = await login(server.base, idp, name, { email_verified: true });
    team = (await as("p1")("POST", "/api/activities", { kind: "sport", title: "Falcons Soccer", status: "published" })).body.data;
    club = (await as("p1")("POST", "/api/activities", { kind: "club", title: "Robotics Club", status: "published" })).body.data;
    assert.equal((await as("p1")("POST", `/api/activities/${team.id}/staff`, { userId: USERS.t1[0], staffRole: "coach" })).status, 201);
    assert.equal((await as("pu")("POST", `/api/activities/${team.id}/join`)).status, 201);
    game = await event(team.id, "Home game", -3);
    meeting = await event(club.id, "Build night", -3);
    future = await event(team.id, "Away game", 72);
    assetA = await asset("activity_id", team.id);
    assetB = await asset("event_id", game);
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  const result = (who, id, body) => as(who)("POST", `/api/events/${id}/result`, body);
  const good = { opponent: "Eagles", homeScore: 3, awayScore: 1, summary: "A good win." };

  it("the coach records a draft result; only a school lead publishes; the coach cannot overwrite a published one", async () => {
    for (const bad of [{ ...good, opponent: "" }, { ...good, homeScore: -1 }, { ...good, awayScore: 1.5 }, { ...good, homeScore: 1000 }, { ...good, summary: "x".repeat(1501) }])
      assert.equal((await result("t1", game, bad)).status, 400, JSON.stringify(bad));
    assert.equal((await result("t1", "not-a-uuid", good)).status, 400);
    for (const who of ["pa", "pu"]) assert.ok([403, 404].includes((await result(who, game, good)).status), `${who} cannot record`);
    assert.equal((await result("p2", game, good)).status, 404, "another school's principal cannot see the event");
    assert.equal((await result("t1", future, good)).status, 409, "the game has not been played");
    assert.equal((await result("t1", meeting, good)).status, 403, "a coach of another activity cannot record");
    assert.equal((await result("p1", meeting, good)).status, 400, "a club meeting has no score");
    assert.equal((await result("t1", NIL, good)).status, 404);
    assert.equal((await one("SELECT count(*)::int AS n FROM activity_event_results")).n, 0, "nothing saved after every refusal");

    const draft = await result("t1", game, { ...good, publish: true });
    assert.equal(draft.status, 201, JSON.stringify(draft.body));
    assert.equal(draft.body.data.status, "draft", "a coach asking to publish still saves a draft");
    assert.equal((await as("pa")("GET", `/api/activities/${team.id}/results`)).body.data.length, 0, "a draft is not shown to families");

    const pub = await result("p1", game, { ...good, homeScore: 4, publish: true });
    assert.equal(pub.status, 201, JSON.stringify(pub.body)); assert.equal(pub.body.data.status, "published");
    assert.equal((await one("SELECT count(*)::int AS n FROM audit_events WHERE action='publish_result'")).n, 1);
    assert.equal((await result("t1", game, { ...good, homeScore: 0 })).status, 403, "a coach cannot overwrite a published result");
    assert.equal((await one("SELECT home_score FROM activity_event_results WHERE event_id=$1", [game])).home_score, 4);
  });

  it("families read published results only, for a published activity in their school", async () => {
    assert.equal((await as("pa")("GET", "/api/activities/not-a-uuid/results")).status, 400);
    assert.equal((await as("pa")("GET", `/api/activities/${NIL}/results`)).status, 404);
    assert.equal((await as("p2")("GET", `/api/activities/${team.id}/results`)).status, 404, "another school's principal");
    const list = await as("pa")("GET", `/api/activities/${team.id}/results`);
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.equal(list.body.data.length, 1); assert.equal(list.body.data[0].home_score, 4); assert.equal(list.body.data[0].opponent, "Eagles");
    assert.equal((await as("pu")("GET", `/api/activities/${team.id}/results`)).body.data.length, 1, "a pupil reads the same list");
  });

  it("only school leads and the activity's own staff list its media; families and pupils cannot", async () => {
    for (const who of ["pa", "pb", "pu"]) {
      assert.equal((await as(who)("GET", `/api/activities/${team.id}/media`)).status, 403, `${who}: activity media`);
      assert.equal((await as(who)("GET", `/api/events/${game}/media`)).status, 403, `${who}: event media`);
    }
    assert.equal((await as("t1")("GET", `/api/activities/${club.id}/media`)).status, 403, "a coach of another activity");
    assert.equal((await as("t1")("GET", `/api/events/${meeting}/media`)).status, 403, "a coach of another activity's event");
    assert.equal((await as("p2")("GET", `/api/activities/${team.id}/media`)).status, 404, "another school's principal");
    assert.equal((await as("p2")("GET", `/api/events/${game}/media`)).status, 404);
    assert.equal((await as("p1")("GET", "/api/activities/not-a-uuid/media")).status, 400);
    assert.equal((await as("p1")("GET", "/api/events/not-a-uuid/media")).status, 400);
    assert.equal((await as("p1")("GET", `/api/events/${NIL}/media`)).status, 404);
    for (const [who, path, id] of [["t1", `/api/activities/${team.id}/media`, assetA], ["p1", `/api/activities/${team.id}/media`, assetA], ["t1", `/api/events/${game}/media`, assetB], ["p1", `/api/events/${game}/media`, assetB]]) {
      const r = await as(who)("GET", path);
      assert.equal(r.status, 200, `${who} ${path}: ${JSON.stringify(r.body)}`);
      const row = r.body.data.find(x => x.id === id);
      assert.ok(row, `${who} sees ${id}`); assert.equal(row.participant_count, 0); assert.equal(row.moderation_status, "pending");
      assert.equal(row.storage_key, undefined, "the storage key is never listed");
    }
  });

  it("a school lead moderates media; an asset cannot be approved without every guardian's consent; others cannot", async () => {
    const mod = (who, id, body) => as(who)("PATCH", `/api/media/${id}/moderation`, body);
    for (const who of ["t1", "pa", "pu"]) assert.equal((await mod(who, assetA, { status: "approved" })).status, 403, `${who} is not a school lead`);
    assert.equal((await mod("p1", "not-a-uuid", { status: "approved" })).status, 400);
    assert.equal((await mod("p1", assetA, { status: "published" })).status, 400, "only approved or rejected");
    assert.equal((await mod("p1", NIL, { status: "rejected" })).status, 404);
    assert.equal((await mod("p2", assetA, { status: "rejected" })).status, 404, "another school's principal cannot see it");
    assert.equal((await mod("p1", assetA, { status: "approved" })).status, 409, "no participants and no consent: refused");
    assert.equal((await one("SELECT moderation_status FROM activity_media_assets WHERE id=$1", [assetA])).moderation_status, "pending", "unchanged after every refusal");
    const rej = await mod("p1", assetA, { status: "rejected" });
    assert.equal(rej.status, 200, JSON.stringify(rej.body));
    assert.equal(rej.body.data.moderation_status, "rejected"); assert.equal(rej.body.data.publicationEnabled, false, "nothing is published");
    assert.equal((await one("SELECT moderation_status FROM activity_media_assets WHERE id=$1", [assetA])).moderation_status, "rejected");
    assert.equal((await one("SELECT count(*)::int AS n FROM audit_events WHERE action='reject_media' AND resource_id=$1", [assetA])).n, 1);
  });
});
