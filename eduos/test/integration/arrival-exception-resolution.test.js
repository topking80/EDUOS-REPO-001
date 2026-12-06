// A resolved arrival exception keeps the note the manager wrote (it once kept
// the word "true"), and a missing, blank, non-text or over-long note is a 400.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("arrival exception resolution notes", { skip, concurrency: false }, () => {
  let db, idp, server, admin, sessions = {};
  const as = name => client(server.base, sessions[name]);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "t1", "pa"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("stores the written note, trimmed, and refuses a bad one", async () => {
    // A handoff the school received, so only the note is in question.
    const h = (await admin.query(`INSERT INTO arrival_handoffs(district_id,school_id,student_id,method,status,initiated_by,received_by,received_at)
      VALUES($1,$2,$3,'walk_in','received',$4,$4,now()) RETURNING id`, [ID.d1, ID.s1, ID.alice, USERS.p1[0]])).rows[0].id;
    const url = `/api/arrival/exceptions/${h}/handoff_awaiting_receipt/resolve`;
    for (const note of [undefined, "", "   ", 5, true, { text: "x" }, "x".repeat(1001)])
      assert.equal((await as("p1")("POST", url, { note })).status, 400, JSON.stringify(note)?.slice(0, 30));
    assert.equal((await as("t1")("POST", url, { note: "Teacher note" })).status, 403);
    assert.equal((await as("p2")("POST", url, { note: "Other school" })).status, 404, "another school's principal can't see it");
    assert.equal((await admin.query("SELECT count(*)::int n FROM arrival_exception_resolutions")).rows[0].n, 0, "refused requests leave nothing");

    const res = await as("p1")("POST", url, { note: "  Parent confirmed drop-off by phone.  " });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.resolution_note, "Parent confirmed drop-off by phone.");
    const stored = (await admin.query("SELECT resolution_note, status FROM arrival_exception_resolutions WHERE handoff_id=$1", [h])).rows[0];
    assert.deepEqual([stored.resolution_note, stored.status], ["Parent confirmed drop-off by phone.", "resolved"]);
    const event = (await admin.query("SELECT detail FROM arrival_exception_resolution_events WHERE event='resolved'")).rows[0].detail;
    assert.deepEqual(event, { note: "Parent confirmed drop-off by phone." }, "the history keeps the note too");
  });
});
