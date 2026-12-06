import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login } from "./harness.js";

describe("APP-15 substitute submit and handoff screening", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set" }, () => {
  let db;
  let idp;
  let server;
  let admin;
  let appDb;
  let sessions = {};
  let shiftDay = 5;
  const subIds = [
    "a0000000-0000-4000-8000-000000000020",
    "a0000000-0000-4000-8000-000000000021",
    "a0000000-0000-4000-8000-000000000022",
    "a0000000-0000-4000-8000-000000000023"
  ];
  const api = name => async (method, path, body, csrf = true) => {
    const response = await fetch(`${server.base}${path}`, {
      method,
      headers: {
        cookie: sessions[name].cookie,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(csrf ? { "x-csrf-token": sessions[name].csrf } : {})
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await response.text();
    let parsed;
    try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
    return { status: response.status, body: parsed };
  };
  const date = (days = 5) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const makeShift = (user, overrides = {}) => api(user)("POST", "/api/substitute-coverage/shifts", {
    schoolId: ID.s1,
    absentUserId: USERS.t1[0],
    shiftDate: date(shiftDay++),
    shiftWindow: "full_day",
    roleNeeded: "teacher",
    handoffNotes: "  Generic room opening instructions  ",
    locationLabel: "  Room 4  ",
    ...overrides
  });
  const addPool = (actor, userId, schoolIds, extra = {}) => api(actor)("POST", "/api/substitute-coverage/pool", {
    userId,
    coverageRoles: ["teacher"],
    ...(schoolIds === undefined || schoolIds === null ? {} : { schoolIds }),
    clearanceVerified: true,
    ...extra
  });

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migration = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migration.code, 0, migration.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl);
    await admin.connect();
    for (const [index, roleSchool] of [["cov-sub-1", ID.s1], ["cov-sub-2", ID.s1], ["cov-other", ID.s2]].entries()) {
      const [subject, school] = roleSchool;
      const userId = subIds[index];
      await admin.query(
        "INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$3,$3,$4)",
        [userId, idp.issuer, subject, `${subject}@test.invalid`]
      );
      await admin.query(
        "INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'teacher',true)",
        [userId, ID.d1, school]
      );
    }
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'cov-state-test','Coverage State Test','cov-state-test@test.invalid')", [subIds[3], idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'teacher',true)", [subIds[3], ID.d1, ID.s1]);
    appDb = new pg.Client(db.appUrl);
    await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "t1", "tp", "pa", "pu", "supt1", "supt1b", "supt2"]) {
      sessions[name] = await login(server.base, idp, name, { email_verified: true });
    }
    for (const subject of ["cov-sub-1", "cov-sub-2", "cov-other", "cov-state-test"]) {
      sessions[subject] = await login(server.base, idp, subject, { email: `${subject}@test.invalid`, email_verified: true });
    }
  });

  after(async () => {
    await server?.stop();
    await appDb?.end();
    await admin?.end();
    await idp?.close();
    await db?.drop?.();
  });

  before(async () => {
    for (const userId of subIds.slice(0, 2)) {
      const pooled = await addPool("supt1", userId, undefined);
      assert.equal(pooled.status, 200, JSON.stringify(pooled.body));
    }
  });
  // Each shift ends at its own hour so one substitute's shifts never overlap.
  let endedHours = 1;
  const ended = id => admin.query(
    "UPDATE coverage_shifts SET starts_at=now()-make_interval(hours => $2 + 1), ends_at=now()-make_interval(hours => $2) WHERE id=$1", [id, endedHours += 2]);
  const claimed = async (day, sub = "cov-sub-1") => {
    const made = await makeShift("t1", { shiftDate: date(day), handoffNotes: undefined });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const claim = await api(sub)("POST", `/api/substitute-coverage/shifts/${made.body.data.id}/claim`, {});
    assert.equal(claim.status, 200, JSON.stringify(claim.body));
    return made.body.data.id;
  };
  const submit = (who, id) => api(who)("POST", `/api/substitute-coverage/shifts/${id}/submit`, {});

  it("lets only the substitute submit a finished shift, and a lead confirm it", async () => {
    const id = await claimed(40);
    assert.equal((await submit("cov-sub-1", id)).status, 409, "not before the shift ends");
    await ended(id);
    assert.equal((await submit("cov-sub-2", id)).status, 409, "another substitute");
    assert.equal((await submit("t1", id)).status, 409, "the absent teacher");
    assert.equal((await submit("p1", id)).status, 409, "a lead who is not the substitute");
    assert.equal((await submit("cov-other", id)).status, 409, "another school's staff");
    const sent = await submit("cov-sub-1", id);
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.equal(sent.body.data.status, "submitted");
    assert.ok(sent.body.data.submittedAt);
    assert.equal((await submit("cov-sub-1", id)).status, 409, "only once");
    const release = await api("cov-sub-1")("POST", `/api/substitute-coverage/shifts/${id}/release`, {});
    assert.equal(release.status, 409, "a submitted shift can't be released");
    const notice = await admin.query("SELECT title, body FROM notification_outbox WHERE ref_type='coverage_shift' AND ref_id=$1 AND title LIKE '%confirm%'", [id]);
    assert.ok(notice.rowCount > 0);
    for (const row of notice.rows) assert.doesNotMatch(`${row.title} ${row.body}`, /student|health|iep/i);
    const other = await api("p2")("POST", `/api/substitute-coverage/shifts/${id}/complete`, {});
    assert.ok([403, 404, 409].includes(other.status), `another school's principal: ${other.status}`);
    assert.equal((await api("cov-sub-1")("POST", `/api/substitute-coverage/shifts/${id}/complete`, {})).status, 403);
    const done = await api("p1")("POST", `/api/substitute-coverage/shifts/${id}/complete`, {});
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.data.status, "completed");
    assert.ok(done.body.data.submittedAt);
  });

  it("still lets a lead complete an unsubmitted shift, and refuses direct SQL shortcuts", async () => {
    const id = await claimed(41);
    await ended(id);
    const fail = async (sql, params, codes) => {
      await appDb.query("BEGIN");
      await appDb.query("SELECT set_config('app.district_id',$1,true), set_config('app.role',$2,true), set_config('app.user_id',$3,true), set_config('app.school_id',$4,true)", [ID.d1, ...params.ctx]);
      await appDb.query("SAVEPOINT s");
      try {
        // Zero rows means the policy hid the shift from this user, which is a refusal too.
        const result = await appDb.query(sql, params.args);
        assert.equal(result.rowCount, 0, "expected a refusal");
        return;
      } catch (error) {
        if (error.code === "ERR_ASSERTION") throw error;
        assert.ok(codes.includes(error.code), `${error.code} ${error.message}`);
      } finally {
        await appDb.query("ROLLBACK");
      }
    };
    // The substitute can't mark it completed, nor submit with a forged time in the future or as someone else.
    await fail("UPDATE coverage_shifts SET status='completed', completed_at=now() WHERE id=$1", { ctx: ["teacher", subIds[0], ID.s1], args: [id] }, ["42501", "23514"]);
    await fail("UPDATE coverage_shifts SET status='submitted', submitted_at=now() WHERE id=$1", { ctx: ["teacher", subIds[1], ID.s1], args: [id] }, ["42501", "23514"]);
    await fail("UPDATE coverage_shifts SET submitted_at=now() WHERE id=$1", { ctx: ["teacher", subIds[0], ID.s1], args: [id] }, ["42501", "23514"]);
    await fail("UPDATE coverage_shifts SET status='submitted', submitted_at=now() WHERE id=$1", { ctx: ["principal", USERS.p1[0], ID.s1], args: [id] }, ["42501", "23514"]);
    const done = await api("p1")("POST", `/api/substitute-coverage/shifts/${id}/complete`, {});
    assert.equal(done.status, 200, JSON.stringify(done.body));
    // A submitted shift can't go back, and a completed one is final.
    const again = await claimed(42);
    await ended(again);
    assert.equal((await submit("cov-sub-1", again)).status, 200);
    await fail("UPDATE coverage_shifts SET status='claimed', submitted_at=NULL WHERE id=$1", { ctx: ["principal", USERS.p1[0], ID.s1], args: [again] }, ["42501", "23514"]);
    await fail("UPDATE coverage_shifts SET status='cancelled' WHERE id=$1", { ctx: ["principal", USERS.p1[0], ID.s1], args: [again] }, ["42501", "23514"]);
    // Not before it ends, and a lead can't complete or cancel with a forged submission time.
    const early = await claimed(43);
    await fail("UPDATE coverage_shifts SET status='submitted', submitted_at=now() WHERE id=$1", { ctx: ["teacher", subIds[0], ID.s1], args: [early] }, ["42501", "23514"]);
    const third = await claimed(44);
    await ended(third);
    await fail("UPDATE coverage_shifts SET status='completed', completed_at=now(), submitted_at=now() WHERE id=$1", { ctx: ["principal", USERS.p1[0], ID.s1], args: [third] }, ["42501", "23514"]);
    await fail("UPDATE coverage_shifts SET status='cancelled', cancelled_at=now(), cancelled_by=$2, submitted_at=now() WHERE id=$1", { ctx: ["principal", USERS.p1[0], ID.s1], args: [third, USERS.p1[0]] }, ["42501", "23514"]);
  });

  it("refuses handoff notes with student names or health, IEP and discipline details", async () => {
    const bad = {
      student_name: "Please check on Alice during lunch",
      health: "He needs his insulin at noon",
      iep: "Follow the IEP accommodations",
      discipline: "She is coming back from suspension"
    };
    for (const [kind, note] of Object.entries(bad)) {
      const res = await makeShift("t1", { handoffNotes: note });
      assert.equal(res.status, 400, JSON.stringify(res.body) + server.log());
      assert.equal(res.body.error, "handoff_note_not_allowed");
      assert.equal(res.body.kind, kind);
      assert.ok(res.body.message);
      assert.doesNotMatch(JSON.stringify(res.body), /Alice|insulin/);
    }
    // A student at another school does not block this school's note, and clean notes pass.
    const otherSchool = await makeShift("t1", { handoffNotes: "Carol is a common name in the lesson plan" });
    assert.equal(otherSchool.status, 200, JSON.stringify(otherSchool.body));
    const clean = await makeShift("t1", { handoffNotes: "Plans are on the desk; the key is in the office" });
    assert.equal(clean.status, 200, JSON.stringify(clean.body));
    // Direct SQL is refused too, by the same list.
    await appDb.query("BEGIN");
    await appDb.query("SELECT set_config('app.district_id',$1,true), set_config('app.role','principal',true), set_config('app.user_id',$2,true), set_config('app.school_id',$3,true)", [ID.d1, USERS.p1[0], ID.s1]);
    try {
      await appDb.query("SAVEPOINT s");
      await assert.rejects(
        appDb.query("INSERT INTO coverage_shift_handoffs (shift_id, district_id, school_id, notes, created_by) VALUES ($1,$2,$3,$4,$5)",
          [clean.body.data.id, ID.d1, ID.s1, "Bob has an allergy", USERS.p1[0]]),
        error => ["23514", "42501"].includes(error.code));
    } finally {
      await appDb.query("ROLLBACK");
    }
  });
});
