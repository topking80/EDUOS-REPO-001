import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login } from "./harness.js";

describe("APP-15 substitute coverage", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set" }, () => {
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

  it("scopes pool management, validates members, and returns camelCase", async () => {
    const wide = await addPool("supt1", subIds[0], undefined);
    assert.equal(wide.status, 200, JSON.stringify(wide.body) + server.log());
    assert.equal(wide.body.data.userId, subIds[0]);
    assert.equal(Object.hasOwn(wide.body.data, "user_id"), false);

    const local = await addPool("p1", subIds[1], [ID.s1]);
    assert.equal(local.status, 200, JSON.stringify(local.body));
    const unverified = await addPool("supt1", subIds[2], [ID.s2], { clearanceVerified: false });
    assert.equal(unverified.status, 200, JSON.stringify(unverified.body));
    const crossSchoolStaff = await addPool("p1", subIds[2], [ID.s1]);
    assert.equal(crossSchoolStaff.status, 400, JSON.stringify(crossSchoolStaff.body));
    const wrongSchool = await addPool("p1", subIds[2], [ID.s2]);
    assert.equal(wrongSchool.status, 400, JSON.stringify(wrongSchool.body));
    const duplicate = await addPool("supt1", subIds[0], undefined);
    assert.equal(duplicate.status, 409, JSON.stringify(duplicate.body));

    const districtWideRow = wide.body.data.id;
    const patchWide = await api("p1")("PATCH", `/api/substitute-coverage/pool/${districtWideRow}`, { status: "inactive" });
    assert.equal(patchWide.status, 404, JSON.stringify(patchWide.body));
    const p1Pool = await api("p1")("GET", "/api/substitute-coverage/pool");
    assert.equal(p1Pool.status, 200, JSON.stringify(p1Pool.body));
    assert.ok(p1Pool.body.data.some(member => member.id === districtWideRow));
    const parent = await addPool("supt1", USERS.pa[0], null);
    assert.equal(parent.status, 400, JSON.stringify(parent.body));

    for (const name of ["t1", "pa", "pu"]) {
      const list = await api(name)("GET", "/api/substitute-coverage/pool");
      assert.equal(list.status, 403, `${name}: ${JSON.stringify(list.body)}`);
      const create = await addPool(name, subIds[0], [ID.s1]);
      assert.equal(create.status, 403, `${name}: ${JSON.stringify(create.body)}`);
    }
    const noCsrf = await api("p1")("POST", "/api/substitute-coverage/pool", {
      userId: subIds[0], coverageRoles: ["teacher"], schoolIds: [ID.s1]
    }, false);
    assert.equal(noCsrf.status, 403, JSON.stringify(noCsrf.body));
  });

  it("returns only in-scope staff names to leads and denies other roles", async () => {
    const district = await api("supt1")("GET", "/api/substitute-coverage/staff");
    assert.equal(district.status, 200, JSON.stringify(district.body));
    assert.ok(district.body.data.some(person => person.userId === subIds[0]));
    assert.ok(district.body.data.every(person => !Object.hasOwn(person, "email")));
    assert.ok(!district.body.data.some(person => person.userId === USERS.supt2[0]));
    const school = await api("p1")("GET", "/api/substitute-coverage/staff");
    assert.equal(school.status, 200, JSON.stringify(school.body));
    assert.ok(school.body.data.some(person => person.userId === subIds[0]), "district-wide pool members are visible to a school lead");
    assert.ok(!school.body.data.some(person => person.userId === subIds[2]), "a pool member limited to another school stays hidden");
    const otherSchool = await api("p2")("GET", "/api/substitute-coverage/staff");
    assert.equal(otherSchool.status, 200, JSON.stringify(otherSchool.body));
    assert.ok(otherSchool.body.data.some(person => person.userId === subIds[0]), "district-wide pool members are visible at every school");
    assert.ok(!otherSchool.body.data.some(person => person.userId === subIds[1]), "a pool member limited to S1 stays hidden from S2");
    for (const name of ["t1", "pa", "pu"]) {
      const denied = await api(name)("GET", "/api/substitute-coverage/staff");
      assert.equal(denied.status, 403, `${name}: ${JSON.stringify(denied.body)}`);
    }
  });

  it("a request sent again with its Idempotency-Key opens one shift", async () => {
    const shiftDate = date(shiftDay++);
    const body = { schoolId: ID.s1, absentUserId: USERS.t1[0], shiftDate, shiftWindow: "morning", roleNeeded: "teacher" };
    const send = (key, extra = {}) => fetch(`${server.base}/api/substitute-coverage/shifts`, { method: "POST", body: JSON.stringify({ ...body, ...extra }),
      headers: { cookie: sessions.p1.cookie, "x-csrf-token": sessions.p1.csrf, "content-type": "application/json", "idempotency-key": key } })
      .then(async r => ({ status: r.status, body: await r.json() }));
    const count = async () => (await admin.query("SELECT count(*)::int AS n FROM coverage_shifts WHERE shift_date=$1", [shiftDate])).rows[0].n;
    const key = "coverage-entry-0000001";
    const replies = await Promise.all([send(key), send(key)]);
    assert.deepEqual(replies.map(r => r.status), [200, 200], JSON.stringify(replies));
    assert.equal(replies.filter(r => r.body.data.duplicate).length, 1);
    assert.equal(await count(), 1);
    assert.equal((await send("short")).body.error, "invalid_idempotency_key");
    assert.equal(await count(), 1);
    // A refused request leaves its key free for the corrected one.
    const spare = "coverage-entry-0000002";
    assert.equal((await send(spare, { shiftDate: "2000-01-01" })).status, 400);
    const corrected = await send(spare, { shiftWindow: "afternoon" });
    assert.equal(corrected.body.data.duplicate, undefined, JSON.stringify(corrected.body));
    assert.equal(await count(), 2);
  });

  it("validates shift creation and exposes only eligible open shifts", async () => {
    const created = await makeShift("t1");
    assert.equal(created.status, 200, JSON.stringify(created.body) + server.log());
    const shiftId = created.body.data.id;
    assert.equal(created.body.data.locationLabel, "Room 4");
    const leadCreated = await makeShift("p1", { absentUserId: USERS.t1[0], handoffNotes: undefined });
    assert.equal(leadCreated.status, 200, JSON.stringify(leadCreated.body));

    const invalidCases = [
      [{ absentUserId: USERS.p1[0] }, "t1", 403],
      [{ absentUserId: USERS.t1[0], shiftDate: "2000-01-01" }, "t1", 400],
      [{ unknown: true }, "t1", 400],
      [{ shiftWindow: "custom", startTime: "12:00", endTime: "11:00" }, "t1", 400],
      [{ schoolId: ID.s2, absentUserId: USERS.t1[0] }, "p1", 400]
    ];
    for (const [overrides, actor, expected] of invalidCases) {
      const result = await makeShift(actor, overrides);
      assert.equal(result.status, expected, JSON.stringify(result.body));
    }
    for (const name of ["pa", "pu"]) {
      const denied = await makeShift(name);
      assert.equal(denied.status, 403, `${name}: ${JSON.stringify(denied.body)}`);
    }
    const noCsrf = await api("t1")("POST", "/api/substitute-coverage/shifts", {
      schoolId: ID.s1, absentUserId: USERS.t1[0], shiftDate: date(), shiftWindow: "full_day", roleNeeded: "teacher"
    }, false);
    assert.equal(noCsrf.status, 403, JSON.stringify(noCsrf.body));

    const open = await api("cov-sub-1")("GET", "/api/substitute-coverage/shifts?mode=open");
    assert.equal(open.status, 200, JSON.stringify(open.body) + server.log());
    const visible = open.body.data.find(shift => shift.id === shiftId);
    assert.ok(visible);
    for (const key of ["handoffNotes", "absentUserId", "requestedBy"]) assert.equal(Object.hasOwn(visible, key), false);
    for (const subject of ["cov-other", "t1"]) {
      const response = await api(subject)("GET", "/api/substitute-coverage/shifts?mode=open");
      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.equal(response.body.data.some(shift => shift.id === shiftId), false);
    }
    const schoolLimited = await api("cov-other")("GET", "/api/substitute-coverage/shifts?mode=open");
    assert.equal(schoolLimited.status, 200, JSON.stringify(schoolLimited.body));
    assert.equal(schoolLimited.body.data.some(shift => shift.id === shiftId), false);
  });

  it("serializes claims, blocks requester and lead claims, and hides handoffs from the loser", async () => {
    const created = await makeShift("t1");
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const id = created.body.data.id;
    const absentClaim = await api("t1")("POST", `/api/substitute-coverage/shifts/${id}/claim`, {});
    assert.equal(absentClaim.status, 409, JSON.stringify(absentClaim.body));
    const leadClaim = await api("p1")("POST", `/api/substitute-coverage/shifts/${id}/claim`, {});
    assert.equal(leadClaim.status, 409, JSON.stringify(leadClaim.body));
    const claims = await Promise.all([
      api("cov-sub-1")("POST", `/api/substitute-coverage/shifts/${id}/claim`, {}),
      api("cov-sub-2")("POST", `/api/substitute-coverage/shifts/${id}/claim`, {})
    ]);
    assert.deepEqual(claims.map(result => result.status).sort(), [200, 409]);
    const loserStatus = claims.find(result => result.status === 409);
    assert.equal(loserStatus.body.error, "shift_not_open");
    const winner = claims.find(result => result.status === 200) === claims[0] ? "cov-sub-1" : "cov-sub-2";
    const loser = winner === "cov-sub-1" ? "cov-sub-2" : "cov-sub-1";

    const winnerMine = await api(winner)("GET", "/api/substitute-coverage/shifts?mode=mine");
    assert.equal(winnerMine.status, 200, JSON.stringify(winnerMine.body));
    assert.equal(winnerMine.body.data.find(shift => shift.id === id).handoffNotes, "Generic room opening instructions");
    const loserMine = await api(loser)("GET", "/api/substitute-coverage/shifts?mode=mine");
    assert.equal(loserMine.status, 200, JSON.stringify(loserMine.body));
    assert.equal(loserMine.body.data.some(shift => shift.id === id), false);

    for (const name of ["t1", "p1"]) {
      const rejected = await api(name)("POST", `/api/substitute-coverage/shifts/${id}/claim`, {});
      assert.equal(rejected.status, 409, JSON.stringify(rejected.body));
    }
    await appDb.query("BEGIN");
    try {
      const winnerId = winner === "cov-sub-1" ? subIds[0] : subIds[1];
      await appDb.query("SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role','teacher',true), set_config('app.school_id',$3,true)", [ID.d1, winnerId, ID.s1]);
      const handoffs = await appDb.query("SELECT * FROM coverage_shift_handoffs WHERE shift_id=$1", [id]);
      const shifts = await appDb.query("SELECT * FROM coverage_shifts WHERE id=$1", [id]);
      assert.equal(handoffs.rowCount, 1);
      assert.equal(shifts.rowCount, 1);
      await appDb.query("ROLLBACK");
    } catch (error) {
      await appDb.query("ROLLBACK");
      throw error;
    }
  });

  it("assigns, cancels, releases, completes, and notifies with generic text", async () => {
    const created = await makeShift("t1");
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const id = created.body.data.id;
    const absentAssignment = await api("p1")("POST", `/api/substitute-coverage/shifts/${id}/assign`, { substituteUserId: USERS.t1[0] });
    assert.deepEqual(absentAssignment, { status: 409, body: { error: "shift_not_open_or_substitute_ineligible" } });
    const wideTarget = await makeShift("t1", { shiftDate: date(29), handoffNotes: undefined });
    assert.equal(wideTarget.status, 200, JSON.stringify(wideTarget.body));
    const wideAssignment = await api("p1")("POST", `/api/substitute-coverage/shifts/${wideTarget.body.data.id}/assign`, { substituteUserId: subIds[0] });
    assert.equal(wideAssignment.status, 200, JSON.stringify(wideAssignment.body));
    await api("p1")("POST", `/api/substitute-coverage/shifts/${wideTarget.body.data.id}/cancel`, {});
    const assigned = await api("p1")("POST", `/api/substitute-coverage/shifts/${id}/assign`, { substituteUserId: subIds[1] });
    assert.equal(assigned.status, 200, JSON.stringify(assigned.body));
    const outbox = await admin.query("SELECT kind FROM notification_outbox WHERE ref_type='coverage_shift' AND ref_id=$1 AND recipient_user_id=$2", [id, subIds[1]]);
    assert.ok(outbox.rows.some(row => row.kind === "coverage"));

    const second = await makeShift("t1", { shiftDate: date(30), handoffNotes: undefined });
    assert.equal(second.status, 200, JSON.stringify(second.body));
    const deniedAssignment = await api("p1")("POST", `/api/substitute-coverage/shifts/${second.body.data.id}/assign`, { substituteUserId: subIds[2] });
    assert.equal(deniedAssignment.status, 409, JSON.stringify(deniedAssignment.body));

    const cancelled = await api("p1")("POST", `/api/substitute-coverage/shifts/${id}/cancel`, {});
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    const cancelledNotice = await admin.query("SELECT 1 FROM notification_outbox WHERE ref_type='coverage_shift' AND ref_id=$1 AND recipient_user_id=$2", [id, subIds[1]]);
    assert.ok(cancelledNotice.rowCount > 0);

    const ownOpen = await makeShift("t1");
    assert.equal(ownOpen.status, 200, JSON.stringify(ownOpen.body));
    const requesterCancel = await api("t1")("POST", `/api/substitute-coverage/shifts/${ownOpen.body.data.id}/cancel`, {});
    assert.equal(requesterCancel.status, 200, JSON.stringify(requesterCancel.body));

    const claimedShift = await makeShift("t1", { shiftDate: date(9) });
    assert.equal(claimedShift.status, 200, JSON.stringify(claimedShift.body));
    const claim = await api("cov-sub-1")("POST", `/api/substitute-coverage/shifts/${claimedShift.body.data.id}/claim`, {});
    assert.equal(claim.status, 200, JSON.stringify(claim.body));
    const earlyDone = await api("p1")("POST", `/api/substitute-coverage/shifts/${claimedShift.body.data.id}/complete`, {});
    assert.equal(earlyDone.status, 409, JSON.stringify(earlyDone.body));
    await admin.query(
      "UPDATE coverage_shifts SET starts_at=now()-interval '2 hours', ends_at=now()-interval '1 hour' WHERE id=$1",
      [claimedShift.body.data.id]
    );
    const done = await api("p1")("POST", `/api/substitute-coverage/shifts/${claimedShift.body.data.id}/complete`, {});
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const releaseDone = await api("cov-sub-1")("POST", `/api/substitute-coverage/shifts/${claimedShift.body.data.id}/release`, {});
    assert.equal(releaseDone.status, 409, JSON.stringify(releaseDone.body));

    const releasable = await makeShift("t1", { shiftDate: date(12) });
    assert.equal(releasable.status, 200, JSON.stringify(releasable.body));
    const claimed = await api("cov-sub-1")("POST", `/api/substitute-coverage/shifts/${releasable.body.data.id}/claim`, {});
    assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
    const release = await api("cov-sub-1")("POST", `/api/substitute-coverage/shifts/${releasable.body.data.id}/release`, {});
    assert.equal(release.status, 200, JSON.stringify(release.body));
    assert.equal(release.body.data.status, "open");

    const audits = await admin.query(`
      SELECT action, resource_type, resource_id, detail
      FROM audit_events
      WHERE resource_type = 'coverage_shifts'
        AND resource_id = ANY($1::text[])
    `, [[id, ownOpen.body.data.id, claimedShift.body.data.id, releasable.body.data.id]]);
    for (const action of ["create", "claim", "assign", "cancel", "complete", "release"]) {
      assert.ok(audits.rows.some(row => row.action === action && row.resource_id), action);
    }
    for (const row of audits.rows) {
      assert.equal((row.detail || "").includes("Generic room opening instructions"), false);
      assert.equal((row.detail || "").includes("Room 4"), false);
    }
    const notices = await admin.query("SELECT title, body FROM notification_outbox WHERE kind='coverage'");
    for (const row of notices.rows) {
      const text = `${row.title} ${row.body || ""}`;
      for (const forbidden of ["Generic room opening instructions", "Room 4", USERS.t1[1]]) assert.equal(text.includes(forbidden), false);
    }

    // Created by a district lead so the s2 principal is notified as a school lead, not as the requester.
    const crossSchool = await makeShift("supt1", {
      schoolId: ID.s2,
      absentUserId: subIds[2],
      shiftDate: date(25),
      handoffNotes: undefined,
      locationLabel: undefined
    });
    assert.equal(crossSchool.status, 200, JSON.stringify(crossSchool.body));
    const crossClaim = await api("cov-sub-1")("POST", `/api/substitute-coverage/shifts/${crossSchool.body.data.id}/claim`, {});
    assert.equal(crossClaim.status, 200, JSON.stringify(crossClaim.body));
    const schoolLeadNotice = await admin.query(
      "SELECT 1 FROM notification_outbox WHERE kind='coverage' AND ref_type='coverage_shift' AND ref_id=$1 AND recipient_user_id=$2",
      [crossSchool.body.data.id, USERS.p2[0]]
    );
    assert.ok(schoolLeadNotice.rowCount > 0);
    const requesterNotice = await admin.query(
      "SELECT 1 FROM notification_outbox WHERE kind='coverage' AND ref_id=$1 AND recipient_user_id=$2",
      [crossSchool.body.data.id, USERS.supt1[0]]
    );
    assert.ok(requesterNotice.rowCount > 0);
  });

  it("enforces overlap across schools and allows non-overlapping custom windows", async () => {
    const sameDate = date(shiftDay++);
    const first = await makeShift("t1", { shiftDate: sameDate });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const claimed = await api("cov-sub-1")("POST", `/api/substitute-coverage/shifts/${first.body.data.id}/claim`, {});
    assert.deepEqual([claimed.status, claimed.body.data.status], [200, "claimed"]);

    const morning = await makeShift("p2", { schoolId: ID.s2, absentUserId: USERS.p2[0], shiftDate: sameDate, shiftWindow: "morning", handoffNotes: undefined, locationLabel: undefined });
    assert.equal(morning.status, 200, JSON.stringify(morning.body));
    const overlapClaim = await api("cov-sub-1")("POST", `/api/substitute-coverage/shifts/${morning.body.data.id}/claim`, {});
    assert.deepEqual(overlapClaim, { status: 409, body: { error: "substitute_double_booked" } });
    const stillOpen = await api("supt1")("GET", "/api/substitute-coverage/shifts?mode=all");
    assert.equal(stillOpen.body.data.find(shift => shift.id === morning.body.data.id).status, "open");

    const custom = await makeShift("p2", { schoolId: ID.s2, absentUserId: USERS.p2[0], shiftDate: sameDate, shiftWindow: "custom", startTime: "16:00", endTime: "17:00", handoffNotes: undefined, locationLabel: undefined });
    assert.equal(custom.status, 200, JSON.stringify(custom.body));
    const customClaim = await api("cov-sub-1")("POST", `/api/substitute-coverage/shifts/${custom.body.data.id}/claim`, {});
    assert.equal(customClaim.status, 200, JSON.stringify(customClaim.body));

    const assignedOverlap = await makeShift("t1", { shiftDate: sameDate, handoffNotes: undefined });
    assert.equal(assignedOverlap.status, 200, JSON.stringify(assignedOverlap.body));
    const assignResult = await api("p1")("POST", `/api/substitute-coverage/shifts/${assignedOverlap.body.data.id}/assign`, { substituteUserId: subIds[0] });
    assert.deepEqual(assignResult, { status: 409, body: { error: "substitute_double_booked" } });
  });

  it("lets only one of two concurrent overlapping claims by the same substitute win", async () => {
    for (let round = 0; round < 3; round++) {
      const sameDate = date(60 + round);
      const atS1 = await makeShift("t1", { shiftDate: sameDate, handoffNotes: undefined });
      const atS2 = await makeShift("p2", { schoolId: ID.s2, absentUserId: USERS.p2[0], shiftDate: sameDate, shiftWindow: "morning", handoffNotes: undefined, locationLabel: undefined });
      assert.deepEqual([atS1.status, atS2.status], [200, 200]);
      const claims = await Promise.all([atS1, atS2].map(shift =>
        api("cov-sub-1")("POST", `/api/substitute-coverage/shifts/${shift.body.data.id}/claim`, {})));
      assert.deepEqual(claims.map(claim => claim.status).sort(), [200, 409]);
      assert.deepEqual(claims.find(claim => claim.status === 409).body, { error: "substitute_double_booked" });
      const held = await admin.query(
        "SELECT count(*)::int AS n FROM coverage_shifts WHERE id = ANY($1) AND substitute_user_id = $2 AND status = 'claimed'",
        [[atS1.body.data.id, atS2.body.data.id], subIds[0]]);
      assert.equal(held.rows[0].n, 1);
    }
  });

  it("prevents the same substitute from being double-booked across districts", async () => {
    await admin.query(
      "INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'teacher',false),($4,$2,$3,'teacher',false)",
      [subIds[0], ID.d2, ID.sd2, USERS.t1[0]]
    );
    const pool = await addPool("supt2", subIds[0], [ID.sd2]);
    assert.equal(pool.status, 200, JSON.stringify(pool.body));

    const sameDate = date(110);
    const districtOne = await makeShift("t1", { shiftDate: sameDate, handoffNotes: undefined });
    assert.equal(districtOne.status, 200, JSON.stringify(districtOne.body));
    const firstClaim = await api("cov-sub-1")(
      "POST", `/api/substitute-coverage/shifts/${districtOne.body.data.id}/claim`, {}
    );
    assert.equal(firstClaim.status, 200, JSON.stringify(firstClaim.body));

    const districtTwo = await api("supt2")("POST", "/api/substitute-coverage/shifts", {
      schoolId: ID.sd2,
      absentUserId: USERS.t1[0],
      shiftDate: sameDate,
      shiftWindow: "full_day",
      roleNeeded: "teacher"
    });
    assert.equal(districtTwo.status, 200, JSON.stringify(districtTwo.body));

    await appDb.query("BEGIN");
    try {
      await appDb.query(
        "SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role','teacher',true), set_config('app.school_id',$3,true)",
        [ID.d2, subIds[0], ID.sd2]
      );
      await appDb.query("SAVEPOINT cross_district_overlap");
      await assert.rejects(
        appDb.query(
          "UPDATE coverage_shifts SET status='claimed', substitute_user_id=$2, claimed_at=now(), updated_at=now() WHERE id=$1 AND status='open' AND eduos_coverage_eligible($2, school_id, role_needed)",
          [districtTwo.body.data.id, subIds[0]]
        ),
        error => error.code === "23P01"
      );
      await appDb.query("ROLLBACK TO SAVEPOINT cross_district_overlap");
      const unchanged = await appDb.query(
        "SELECT status, substitute_user_id FROM coverage_shifts WHERE id=$1",
        [districtTwo.body.data.id]
      );
      assert.deepEqual(unchanged.rows, [{ status: "open", substitute_user_id: null }]);
    } finally {
      await appDb.query("ROLLBACK");
    }
  });

  it("keeps runtime writes within transition and tenant policy boundaries", async () => {
    const created = await makeShift("t1", { shiftDate: date(20) });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const id = created.body.data.id;
    const claim = await api("cov-sub-1")("POST", `/api/substitute-coverage/shifts/${id}/claim`, {});
    assert.equal(claim.status, 200, JSON.stringify(claim.body));
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role','teacher',true), set_config('app.school_id',$3,true)", [ID.d1, subIds[0], ID.s1]);
      await appDb.query("SAVEPOINT denied_update");
      await assert.rejects(appDb.query("UPDATE coverage_shifts SET status='claimed', substitute_user_id=$2 WHERE id=$1", [id, subIds[1]]), error => error.code === "42501");
      await appDb.query("ROLLBACK TO SAVEPOINT denied_update");
      await appDb.query("SAVEPOINT denied_time_edit");
      await assert.rejects(appDb.query("UPDATE coverage_shifts SET starts_at=now() WHERE id=$1", [id]), error => error.code === "42501");
      await appDb.query("ROLLBACK TO SAVEPOINT denied_time_edit");
      await appDb.query("SAVEPOINT denied_delete");
      await assert.rejects(appDb.query("DELETE FROM coverage_shifts WHERE id=$1", [id]), error => error.code === "42501");
      await appDb.query("ROLLBACK TO SAVEPOINT denied_delete");
      // Direct runtime SQL must not create a shift for a parent/pupil or forge
      // the requester, even when the caller has principal privileges.
      const starts = new Date(Date.now() + 80 * 86400000);
      const ends = new Date(starts.getTime() + 8 * 60 * 60 * 1000);
      for (const [label, absent, requester] of [
        ["non-staff absent user", USERS.pa[0], USERS.p1[0]],
        ["forged requester", USERS.t1[0], USERS.p2[0]]
      ]) {
        await appDb.query("SAVEPOINT denied_shift_insert");
        await assert.rejects(
          appDb.query(
            "INSERT INTO coverage_shifts (district_id,school_id,absent_user_id,requested_by,shift_date,shift_window,starts_at,ends_at,role_needed) VALUES ($1,$2,$3,$4,current_date+80,'custom',$5,$6,'teacher')",
            [ID.d1, ID.s1, absent, requester, starts, ends]
          ),
          error => error.code === "42501",
          label
        );
        await appDb.query("ROLLBACK TO SAVEPOINT denied_shift_insert");
      }
      await appDb.query("ROLLBACK");
    } catch (error) {
      await appDb.query("ROLLBACK");
      throw error;
    }

    const crossDistrict = await api("supt2")("GET", "/api/substitute-coverage/shifts?mode=all");
    assert.equal(crossDistrict.status, 200, JSON.stringify(crossDistrict.body));
    assert.equal(crossDistrict.body.data.some(shift => shift.id === id), false);
    const pool = await api("supt2")("GET", "/api/substitute-coverage/pool");
    assert.equal(pool.status, 200, JSON.stringify(pool.body));
    assert.equal(pool.body.data.length, 1);
    assert.equal(pool.body.data[0].userId, subIds[0]);
    const d1Shift = await makeShift("t1", { shiftDate: date(35), handoffNotes: undefined });
    assert.equal(d1Shift.status, 200, JSON.stringify(d1Shift.body));
    const crossClaim = await api("supt2")("POST", `/api/substitute-coverage/shifts/${d1Shift.body.data.id}/claim`, {});
    assert.deepEqual(crossClaim, { status: 409, body: { error: "shift_not_open" } });
    const crossAssign = await api("supt2")("POST", `/api/substitute-coverage/shifts/${d1Shift.body.data.id}/assign`, { substituteUserId: subIds[0] });
    assert.deepEqual(crossAssign, { status: 409, body: { error: "shift_not_open_or_substitute_ineligible" } });
    const crossCancel = await api("supt2")("POST", `/api/substitute-coverage/shifts/${d1Shift.body.data.id}/cancel`, {});
    assert.deepEqual(crossCancel, { status: 409, body: { error: "shift_not_cancellable" } });
    const unchanged = await admin.query("SELECT status, substitute_user_id FROM coverage_shifts WHERE id=$1", [d1Shift.body.data.id]);
    assert.deepEqual(unchanged.rows, [{ status: "open", substitute_user_id: null }]);

    const transitionOpen = await makeShift("t1", { shiftDate: date(55), handoffNotes: undefined });
    assert.equal(transitionOpen.status, 200, JSON.stringify(transitionOpen.body));
    await appDb.query("BEGIN");
    try {
      await appDb.query(
        "SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role','principal',true), set_config('app.school_id',$3,true)",
        [ID.d1, USERS.p1[0], ID.s1]
      );
      await appDb.query("SAVEPOINT invalid_complete");
      await assert.rejects(
        appDb.query(
          "UPDATE coverage_shifts SET status='completed', substitute_user_id=$2, completed_at=now() WHERE id=$1",
          [transitionOpen.body.data.id, subIds[0]]
        ),
        error => error.code === "42501"
      );
      await appDb.query("ROLLBACK TO SAVEPOINT invalid_complete");
      await appDb.query("SAVEPOINT invalid_open_assignment");
      await assert.rejects(
        appDb.query(
          "UPDATE coverage_shifts SET substitute_user_id=$2 WHERE id=$1",
          [transitionOpen.body.data.id, subIds[0]]
        ),
        error => error.code === "42501"
      );
      await appDb.query("ROLLBACK TO SAVEPOINT invalid_open_assignment");
    } finally {
      await appDb.query("ROLLBACK");
    }

    await appDb.query("BEGIN");
    try {
      await appDb.query(
        "SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role','principal',true), set_config('app.school_id',$3,true)",
        [ID.d1, USERS.p1[0], ID.s1]
      );
      await assert.rejects(
        appDb.query(
          "INSERT INTO substitute_pool_members (district_id,user_id,coverage_roles,school_ids,clearance_verified,clearance_verified_by,created_by) VALUES ($1,$2,ARRAY['teacher'],ARRAY[$3::uuid],true,$4,$4)",
          [ID.d1, subIds[2], ID.s1, USERS.p1[0]]
        ),
        error => error.code === "42501"
      );
    } finally {
      await appDb.query("ROLLBACK");
    }

    for (const table of ["substitute_pool_members", "coverage_shifts", "coverage_shift_handoffs"]) {
      await appDb.query("BEGIN");
      try {
        await appDb.query(
          "SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role','chief_of_staff',true), set_config('app.school_id',$3,true)",
          [ID.d1, USERS.supt1[0], ID.s1]
        );
        const denied = await appDb.query(`SELECT * FROM ${table}`);
        assert.equal(denied.rowCount, 0, table);
        await appDb.query("ROLLBACK");
      } catch (error) {
        await appDb.query("ROLLBACK");
        throw error;
      }
    }
  });

  it("keeps a lead's direct runtime SQL from handing a shift to an ineligible substitute", async () => {
    const created = await makeShift("supt1", { shiftDate: date(150), handoffNotes: undefined });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const unverified = await admin.query("SELECT clearance_verified FROM substitute_pool_members WHERE user_id=$1", [subIds[2]]);
    assert.deepEqual(unverified.rows, [{ clearance_verified: false }]);
    await appDb.query("BEGIN");
    try {
      await appDb.query(
        "SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role','principal',true), set_config('app.school_id',$3,true)",
        [ID.d1, USERS.p1[0], ID.s1]);
      for (const [label, sub] of [["unverified", subIds[2]], ["absent user", USERS.t1[0]], ["not in pool", USERS.p1[0]]]) {
        await appDb.query("SAVEPOINT lead_write");
        await assert.rejects(
          appDb.query("UPDATE coverage_shifts SET status='assigned', substitute_user_id=$2, assigned_by=$3, assigned_at=now() WHERE id=$1", [created.body.data.id, sub, USERS.p1[0]]),
          error => error.code === "42501", label);
        await appDb.query("ROLLBACK TO SAVEPOINT lead_write");
      }
      const allowed = await appDb.query("UPDATE coverage_shifts SET status='assigned', substitute_user_id=$2, assigned_by=$3, assigned_at=now() WHERE id=$1", [created.body.data.id, subIds[0], USERS.p1[0]]);
      assert.equal(allowed.rowCount, 1);
    } finally {
      await appDb.query("ROLLBACK");
    }
  });

  it("returns notification recipients only to the shift's current substitute in its district", async () => {
    const created = await makeShift("t1", { shiftDate: date(40), handoffNotes: undefined });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const assigned = await api("p1")("POST", `/api/substitute-coverage/shifts/${created.body.data.id}/assign`, { substituteUserId: subIds[0] });
    assert.equal(assigned.status, 200, JSON.stringify(assigned.body));
    const recipientsAs = async (district, user, role, school) => {
      await appDb.query("BEGIN");
      try {
        await appDb.query(
          "SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role',$3,true), set_config('app.school_id',$4,true)",
          [district, user, role, school ?? ""]
        );
        const result = await appDb.query("SELECT u FROM eduos_coverage_leads($1) AS u ORDER BY u", [created.body.data.id]);
        return result.rows.map(row => row.u);
      } finally {
        await appDb.query("ROLLBACK");
      }
    };
    assert.ok((await recipientsAs(ID.d1, subIds[0], "teacher", ID.s1)).includes(USERS.p1[0]));
    assert.deepEqual(await recipientsAs(ID.d1, subIds[1], "teacher", ID.s1), []);
    assert.deepEqual(await recipientsAs(ID.d1, USERS.supt1[0], "superintendent", null), []);
    assert.deepEqual(await recipientsAs(ID.d2, USERS.supt2[0], "superintendent", null), []);
    assert.deepEqual(await recipientsAs(ID.d2, subIds[0], "teacher", null), []);
  });

  it("hides and refuses claims for every ineligible pool state", async () => {
    const created = await makeShift("cov-state-test", { absentUserId: subIds[3], shiftDate: date(40), handoffNotes: undefined });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const shiftId = created.body.data.id;
    const member = await addPool("supt1b", subIds[3], [ID.s1]);
    assert.equal(member.status, 200, JSON.stringify(member.body));
    const cases = [
      [subIds[3], { status: "inactive" }],
      [subIds[3], { schoolIds: [ID.s1], clearanceVerified: false }],
      [subIds[3], { coverageRoles: ["nurse"], clearanceVerified: true }],
      [subIds[3], { coverageRoles: ["teacher"], schoolIds: [ID.s2], clearanceVerified: true }]
    ];
    const memberIds = new Map();
    const pool = await api("supt1b")("GET", "/api/substitute-coverage/pool");
    for (const member of pool.body.data) memberIds.set(member.userId, member.id);
    for (const [userId, changes] of cases) {
      const updated = await api("supt1b")("PATCH", `/api/substitute-coverage/pool/${memberIds.get(userId)}`, changes);
      assert.equal(updated.status, 200, JSON.stringify(updated.body));
      const open = await api("cov-state-test")("GET", "/api/substitute-coverage/shifts?mode=open");
      assert.equal(open.status, 200, JSON.stringify(open.body));
      assert.equal(open.body.data.some(shift => shift.id === shiftId), false);
      const claim = await api("cov-state-test")("POST", `/api/substitute-coverage/shifts/${shiftId}/claim`, {});
      assert.deepEqual(claim, { status: 409, body: { error: "shift_not_open" } });
      const unchanged = await admin.query("SELECT status, substitute_user_id FROM coverage_shifts WHERE id=$1", [shiftId]);
      assert.deepEqual(unchanged.rows, [{ status: "open", substitute_user_id: null }]);
    }
    const notMemberOpen = await api("tp")("GET", "/api/substitute-coverage/shifts?mode=open");
    assert.equal(notMemberOpen.body.data.some(shift => shift.id === shiftId), false);
    const notMemberClaim = await api("tp")("POST", `/api/substitute-coverage/shifts/${shiftId}/claim`, {});
    assert.deepEqual(notMemberClaim, { status: 409, body: { error: "shift_not_open" } });
    const d2Pool = await addPool("supt2", USERS.supt2[0], null);
    assert.equal(d2Pool.status, 200, JSON.stringify(d2Pool.body));
    const d2Open = await api("supt2")("GET", "/api/substitute-coverage/shifts?mode=open");
    assert.equal(d2Open.status, 200, JSON.stringify(d2Open.body));
    assert.equal(d2Open.body.data.some(shift => shift.id === shiftId), false);
    const d2Claim = await api("supt2")("POST", `/api/substitute-coverage/shifts/${shiftId}/claim`, {});
    assert.deepEqual(d2Claim, { status: 409, body: { error: "shift_not_open" } });
    const stillOpen = await admin.query("SELECT status, substitute_user_id FROM coverage_shifts WHERE id=$1", [shiftId]);
    assert.deepEqual(stillOpen.rows, [{ status: "open", substitute_user_id: null }]);
  });

  it("rejects custom window times that do not exist in the school zone (clock-change gap)", async () => {
    // Find the next local hour that does not exist (spring-forward) within the 180-day booking range.
    const gap = await admin.query(`
      SELECT z, d::date::text AS day, h
      FROM unnest(ARRAY['America/New_York','Europe/London','America/Santiago','Australia/Sydney']) AS z,
           generate_series(current_date + 1, current_date + 170, interval '1 day') AS d,
           generate_series(0, 21) AS h
      WHERE ((d::date + make_time(h, 15, 0)) AT TIME ZONE z) AT TIME ZONE z <> d::date + make_time(h, 15, 0)
      ORDER BY d, z LIMIT 1`);
    assert.equal(gap.rowCount, 1);
    const { z, day, h } = gap.rows[0];
    const pad = n => String(n).padStart(2, "0");
    const before = await admin.query("SELECT timezone FROM schools WHERE id=$1", [ID.s1]);
    await admin.query("UPDATE schools SET timezone=$2 WHERE id=$1", [ID.s1, z]);
    try {
      const collapsed = await makeShift("supt1", { shiftDate: day, shiftWindow: "custom", startTime: `${pad(h)}:15`, endTime: `${pad(h + 1)}:15`, handoffNotes: undefined });
      assert.deepEqual(collapsed, { status: 400, body: { error: "invalid_shift" } });
      // Still a non-empty window after the gap moves the start, so only the round-trip check catches it.
      const shortened = await makeShift("supt1", { shiftDate: day, shiftWindow: "custom", startTime: `${pad(h)}:15`, endTime: `${pad(h + 1)}:45`, handoffNotes: undefined });
      assert.deepEqual(shortened, { status: 400, body: { error: "invalid_shift" } });
      const after = await makeShift("supt1", { shiftDate: day, shiftWindow: "custom", startTime: `${pad(h + 1)}:15`, endTime: `${pad(h + 1)}:45`, handoffNotes: undefined });
      assert.equal(after.status, 200, JSON.stringify(after.body));
    } finally {
      await admin.query("UPDATE schools SET timezone=$2 WHERE id=$1", [ID.s1, before.rows[0].timezone]);
    }
  });

  it("shift times are also given on the school's own clock", async () => {
    const before = (await admin.query("SELECT timezone FROM schools WHERE id=$1", [ID.s1])).rows[0].timezone;
    await admin.query("UPDATE schools SET timezone='Pacific/Honolulu' WHERE id=$1", [ID.s1]);
    try {
      // supt1b: t1 has used up the minute's request limit by now.
      const created = await makeShift("supt1b");
      assert.equal(created.status, 200, JSON.stringify(created.body));
      const listed = await api("supt1b")("GET", "/api/substitute-coverage/shifts?mode=all");
      const shift = listed.body.data.find(x => x.id === created.body.data.id);
      assert.equal(shift.startsLocal, `${shift.shiftDate}T07:30`);
      assert.equal(shift.endsLocal, `${shift.shiftDate}T15:30`);
      assert.equal(new Date(shift.startsAt).toISOString().slice(11, 16), "17:30");
    } finally {
      await admin.query("UPDATE schools SET timezone=$2 WHERE id=$1", [ID.s1, before]);
    }
  });
});
