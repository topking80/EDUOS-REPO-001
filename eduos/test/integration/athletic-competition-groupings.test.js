import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const groupings = "/api/athletics/competition-groupings";
const placements = "/api/athletics/competition-placements";
const memberships = "/api/athletics/association-memberships";
const groups = "athletic_competition_groupings";
const places = "school_competition_placements";
const reason = { reason: "Published decision superseded" };
const approveSql = `UPDATE ${places} SET status='active', approved_by=$2 WHERE id=$1`;
const withdrawSql = `UPDATE ${places} SET status='withdrawn', withdrawn_by=$2, withdraw_reason=$3 WHERE id=$1`;
const retireSql = `UPDATE ${groups} SET status='retired', retired_by=$2, retire_reason=$3 WHERE id=$1`;

describe("ATH-04 competition groupings and school placements", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, membership, root, placement;
  const sessions = {};
  const as = name => client(server.base, sessions[name]);
  const uid = name => USERS[name][0];
  const post = (name, path, body) => as(name)("POST", path, body);
  const act = (name, path, id, action, body = reason) => post(name, `${path}/${id}/${action}`, body);
  const approve = (id, name = "supt1") => act(name, placements, id, "approve", {});
  const list = (name, path, filter) => as(name)("GET", `${path}?${filter}`);
  const ok = async (response, status) => {
    const r = await response;
    assert.equal(r.status, status, JSON.stringify(r.body));
    return r.body.data;
  };

  async function context(name, { role, district, school } = {}) {
    const [d, s, r] = USERS[name][3][0];
    await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true),
      set_config('app.role',$3,true), set_config('app.user_id',$4,true)`,
    [district ?? ID[d], school ?? (s ? ID[s] : ""), role ?? r, uid(name)]);
  }

  async function sql(name, query, args, options = {}) {
    await runtime.query(`BEGIN ISOLATION LEVEL ${options.isolation || "READ COMMITTED"}`);
    try {
      await context(name, options);
      return await runtime.query(query, args);
    } finally {
      await runtime.query("ROLLBACK");
    }
  }

  function groupBody(overrides) {
    const { associationRef, activityScope, effectiveFrom, effectiveTo } = membership;
    return { associationRef, activityScope, effectiveFrom, effectiveTo, groupingType: "conference",
      name: "North Conference", exclusive: true, recognitionEvidence: "Published minutes 42", ...overrides };
  }
  const group = (overrides, name = "supt1") => ok(post(name, groupings, groupBody(overrides)), 201);
  const request = (overrides, name = "vp1") => ok(post(name, placements, { ...placement, ...overrides }), 201);
  const insertGroup = (name, overrides, { district = ID.d1, by = uid(name), status = "active" } = {}, options) => {
    const b = groupBody(overrides);
    return sql(name, `INSERT INTO ${groups}
      (district_id,association_ref,grouping_type,name,parent_grouping_id,activity_scope,exclusive,effective_from,
       effective_to,recognition_evidence,recorded_by,status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [district, b.associationRef, b.groupingType,
      b.name, b.parentGroupingId, b.activityScope, b.exclusive, b.effectiveFrom, b.effectiveTo, b.recognitionEvidence, by, status], options);
  };
  const insertPlace = (name, overrides, { district = ID.d1, by = uid(name), status = "requested" } = {}) => {
    const b = { ...placement, ...overrides };
    return sql(name, `INSERT INTO ${places}
      (district_id,school_id,grouping_id,activity_id,effective_from,effective_to,basis,basis_evidence,requested_by,status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [district,b.schoolId,b.groupingId,b.activityId,b.effectiveFrom,b.effectiveTo,b.basis,b.basisEvidence,by,status]);
  };

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migration = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migration.code, 0, migration.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl);
    runtime = new pg.Client(db.appUrl);
    await admin.connect();
    await runtime.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["vp1", "p1", "p2", "t1", "pa", "pu", "supt1", "supt1b", "supt2"]) {
      sessions[name] = await login(server.base, idp, name, { email_verified: true });
      assert.equal(sessions[name].status, 303);
    }
    for (const [principal, school, director] of [["p1", ID.s1, "vp1"], ["p2", ID.s2, "p2"]]) {
      const r = await as(principal)("POST", `/api/schools/${school}/athletic-directors`, { userId: uid(director) });
      assert.equal(r.status, 201, JSON.stringify(r.body));
    }
    const sport = await as("p1")("POST", "/api/activities", { kind: "sport", title: "Basketball", status: "published" });
    assert.equal(sport.status, 201, JSON.stringify(sport.body));
    membership = { schoolId: ID.s1, associationRef: "us-tx-uil", associationName: "University Interscholastic League",
      activityScope: [sport.body.data.id], effectiveFrom: "2020-01-01", effectiveTo: "2099-06-30", membershipClass: null };
  });

  after(async () => {
    await server?.stop();
    await runtime?.end();
    await admin?.end();
    await idp?.close();
    await db?.drop();
  });

  it("records district groupings and enforces parent hierarchy in SQL", async () => {
    root = await group({ parentGroupingId: null });
    assert.equal(root.status, "active");
    assert.equal(root.recordedBy, uid("supt1"));
    assert.ok(!Object.hasOwn(root, "parentGroupingId"));
    const child = await group({ parentGroupingId: root.id, groupingType: "division" });
    assert.equal(child.parentGroupingId, root.id);
    for (const name of ["p1", "p2", "vp1", "t1", "pa", "pu"]) {
      assert.equal((await post(name, groupings, groupBody())).status, 403, name);
      await assert.rejects(insertGroup(name), { code: "42501" });
    }
    for (const activityScope of [[root.activityScope[0], root.activityScope[0]], [null], ["bad"]]) {
      await assert.rejects(insertGroup("supt1", { activityScope }), { code: "23514", constraint: "competition_grouping_scope" });
    }
    await assert.rejects(insertGroup("supt1", {}, { status: "retired" }), { code: "42501" });
    await assert.rejects(insertGroup("supt2"), { code: "42501" });
    await assert.rejects(insertGroup("p1", {}, {}, { school: "" }), { code: "42501" });
    await assert.rejects(insertGroup("supt1", {}, { by: uid("p1") }), { code: "42501" });
    await assert.rejects(insertGroup("supt1", {}, {}, { school: ID.s1 }), { code: "42501" });
    const other = await group({ activityScope: [randomUUID()] }, "supt2");
    for (const overrides of [{ parentGroupingId: root.id, associationRef: "us-ca-cif" },
      { parentGroupingId: root.id, activityScope: [randomUUID()] }, { parentGroupingId: other.id }]) {
      await assert.rejects(insertGroup("supt1", overrides), { code: "23514", constraint: "competition_grouping_parent" });
    }
    await assert.rejects(admin.query(`INSERT INTO ${groups}
      (district_id,association_ref,grouping_type,name,parent_grouping_id,activity_scope,exclusive,effective_from,effective_to,
       recognition_evidence,recorded_by)
      SELECT $1,association_ref,grouping_type,name,id,activity_scope,exclusive,effective_from,effective_to,
       recognition_evidence,recorded_by FROM ${groups} WHERE id=$2`, [ID.d1, other.id]),
    { code: "23514", constraint: "competition_grouping_parent" });
    assert.equal((await post("supt1", groupings, groupBody({ parentGroupingId: other.id }))).status, 404);
    assert.equal((await post("supt1", groupings, groupBody({ parentGroupingId: root.id,
      associationRef: "us-ca-cif" }))).status, 400);
    await assert.rejects(sql("supt1", `UPDATE ${groups} SET parent_grouping_id=$2 WHERE id=$1`,
      [root.id, child.id]), { code: "42501" });
    try {
      await admin.query(`GRANT UPDATE (parent_grouping_id), INSERT (id) ON ${groups} TO "${db.names.app}"`);
      await assert.rejects(sql("supt1", `${retireSql.replace(" WHERE", ", parent_grouping_id=$4 WHERE")}`,
        [root.id, uid("supt1"), reason.reason, child.id]), { code: "23514" });
      const self = randomUUID();
      await assert.rejects(sql("supt1", `INSERT INTO ${groups}
        (id,district_id,association_ref,grouping_type,name,parent_grouping_id,activity_scope,exclusive,effective_from,
         effective_to,recognition_evidence,recorded_by)
        VALUES ($1,$2,$3,'league','Self',$1,$4,true,$5,$6,'Published minutes',$7)`,
      [self, ID.d1, membership.associationRef, membership.activityScope, membership.effectiveFrom,
        membership.effectiveTo, uid("supt1")]), { code: "23514", constraint: "competition_grouping_parent" });
    } finally {
      await admin.query(`REVOKE UPDATE (parent_grouping_id), INSERT (id) ON ${groups} FROM "${db.names.app}"`);
    }
    const filter = `associationRef=${membership.associationRef}`;
    for (const name of ["supt1", "vp1", "p1", "p2"]) {
      assert.deepEqual(new Set((await ok(list(name, groupings, filter), 200)).map(row => row.id)), new Set([root.id, child.id]));
    }
    for (const name of ["t1", "pa", "pu"]) {
      assert.equal((await list(name, groupings, filter)).status, 403);
      assert.equal((await sql(name, `SELECT id FROM ${groups}`)).rowCount, 0);
    }
    assert.deepEqual((await ok(list("supt2", groupings, filter), 200)).map(row => row.id), [other.id]);
    assert.equal((await sql("supt2", `SELECT id FROM ${groups} WHERE id=$1`, [root.id])).rowCount, 0);
  });

  it("limits requests to the school's AD and checks grouping scope and dates", async () => {
    placement = { schoolId: ID.s1, groupingId: root.id, activityId: membership.activityScope[0],
      effectiveFrom: "2021-01-01", effectiveTo: "2099-01-01", basis: "alignment", basisEvidence: "Published alignment 42" };
    for (const [name, status] of [["p1", 403], ["t1", 403], ["pa", 403], ["pu", 403], ["p2", 404],
      ["supt1", 403], ["supt2", 404]]) {
      assert.equal((await post(name, placements, placement)).status, status, name);
      await assert.rejects(insertPlace(name), { code: "42501" });
    }
    await assert.rejects(insertPlace("vp1", {}, { by: uid("p1") }), { code: "42501" });
    await assert.rejects(insertPlace("vp1", {}, { district: ID.d2 }), { code: "42501" });
    await assert.rejects(insertPlace("vp1", {}, { status: "active" }), { code: "42501" });
    const otherSport = await ok(post("p1", "/api/activities", { kind: "sport", title: "Soccer", status: "published" }), 201);
    const outsideSchool = await ok(post("p2", "/api/activities", { kind: "sport", title: "Tennis", status: "published" }), 201);
    const club = await ok(post("p1", "/api/activities", { kind: "club", title: "Chess", status: "published" }), 201);
    const mixed = await group({ activityScope: [placement.activityId, outsideSchool.id, club.id] });
    const retired = await group();
    await ok(act("supt1", groupings, retired.id, "retire"), 200);
    for (const overrides of [{ activityId: otherSport.id }, { groupingId: mixed.id, activityId: outsideSchool.id },
      { groupingId: mixed.id, activityId: club.id }, { effectiveFrom: "2019-01-01" },
      { effectiveTo: "2100-01-01" }, { groupingId: retired.id }]) {
      assert.equal((await post("vp1", placements, { ...placement, ...overrides })).status, 400);
      await assert.rejects(insertPlace("vp1", overrides), { code: "23514" });
    }
    const args = [ID.d2, ID.s1, root.id, placement.activityId, placement.effectiveFrom, placement.effectiveTo];
    const checkSql = "SELECT eduos_competition_placement_error($1,$2,$3,$4,$5,$6,NULL) AS issue";
    assert.equal((await sql("supt1", checkSql, args)).rows[0].issue, "competition_grouping_not_found");
    // Legacy activity rows have separate district and school foreign keys.
    await admin.query("UPDATE school_activities SET district_id=$1 WHERE id=$2", [ID.d2, placement.activityId]);
    try {
      args[0] = ID.d1;
      assert.equal((await admin.query(checkSql, args)).rows[0].issue, "invalid_placement_activity");
    } finally {
      await admin.query("UPDATE school_activities SET district_id=$1 WHERE id=$2", [ID.d1, placement.activityId]);
    }
    const hidden = await group({ activityScope: [placement.activityId] }, "supt2");
    assert.equal((await post("vp1", placements, { ...placement, groupingId: hidden.id })).status, 404);
    await assert.rejects(insertPlace("vp1", { groupingId: hidden.id }),
      { code: "23514", constraint: "competition_grouping_not_found" });
    const csrf = await fetch(server.base + placements, { method: "POST", headers: { cookie: sessions.vp1.cookie,
      "content-type": "application/json" }, body: JSON.stringify(placement) });
    assert.equal(csrf.status, 403);
  });

  it("requires whole-period active membership and refuses expired approval", async () => {
    const pending = await request();
    const approveArgs = [pending.id, uid("supt1")];
    async function denied() {
      assert.equal((await approve(pending.id)).body.error, "placement_membership_required");
      await assert.rejects(sql("supt1", approveSql, approveArgs),
        { code: "23514", constraint: "placement_membership_required" });
    }
    await denied();
    const otherSport = await ok(post("p1", "/api/activities", { kind: "sport", title: "Track", status: "published" }), 201);
    const outsideSport = await ok(post("p2", "/api/activities", { kind: "sport", title: "Volleyball", status: "published" }), 201);
    const mismatches = [{ effectiveTo: "2098-01-01" }, { effectiveFrom: "2022-01-01" },
      { associationRef: "us-ca-cif" }, { activityScope: [otherSport.id] }, { schoolId: ID.s2, activityScope: [outsideSport.id] }];

    for (const mismatch of mismatches) {
      const m = await ok(post(mismatch.schoolId ? "p2" : "vp1", memberships, { ...membership, ...mismatch }), 201);
      await ok(act("supt1", memberships, m.id, "approve", { approvalEvidence: "Board minutes 42" }), 200);
      await denied();
      await ok(act(mismatch.schoolId ? "p2" : "vp1", memberships, m.id, "withdraw"), 200);
    }
    // The earlier ATH-03 membership keeps its original school when the team moves.
    const schoolTwo = await ok(post("p2", memberships, { ...membership, schoolId: ID.s2, activityScope: [outsideSport.id] }), 201);
    await ok(act("supt1", memberships, schoolTwo.id, "approve", { approvalEvidence: "Board minutes 42" }), 200);
    const otherGrouping = await group({ activityScope: [outsideSport.id] }, "supt1b");
    await admin.query("UPDATE school_activities SET school_id=$1 WHERE id=$2", [ID.s1, outsideSport.id]);
    try {
      const wrongSchool = await request({ groupingId: otherGrouping.id, activityId: outsideSport.id });
      assert.equal((await approve(wrongSchool.id)).body.error, "placement_membership_required");
      await assert.rejects(sql("supt1", approveSql, [wrongSchool.id, uid("supt1")]),
        { code: "23514", constraint: "placement_membership_required" });
    } finally {
      await admin.query("UPDATE school_activities SET school_id=$1 WHERE id=$2", [ID.s2, outsideSport.id]);
    }
    const m = await ok(post("vp1", memberships, membership), 201);
    await denied();
    await ok(act("supt1", memberships, m.id, "approve", { approvalEvidence: "Board minutes 42" }), 200);
    await admin.query("UPDATE school_activities SET school_id=$1 WHERE id=$2", [ID.s2, placement.activityId]);
    try {
      assert.equal((await approve(pending.id)).body.error, "invalid_placement_activity");
      await assert.rejects(sql("supt1", approveSql, approveArgs), { code: "23514", constraint: "invalid_placement_activity" });
    } finally {
      await admin.query("UPDATE school_activities SET school_id=$1 WHERE id=$2", [ID.s1, placement.activityId]);
    }
    const expired = await request({ effectiveTo: "2021-06-30" });
    assert.equal((await approve(expired.id)).body.error, "placement_expired");
    await assert.rejects(sql("supt1", approveSql, [expired.id, uid("supt1")]),
      { code: "23514", constraint: "placement_expired" });
    const retired = await group();
    const inRetired = await request({ groupingId: retired.id });
    await ok(act("supt1", groupings, retired.id, "retire"), 200);
    assert.equal((await approve(inRetired.id)).status, 400);
    await assert.rejects(sql("supt1", approveSql, [inRetired.id, uid("supt1")]), { code: "23514" });
    await ok(act("vp1", memberships, m.id, "withdraw"), 200);
    await denied();
    const replacement = await ok(post("vp1", memberships, membership), 201);
    await ok(act("supt1", memberships, replacement.id, "approve", { approvalEvidence: "Board minutes 42" }), 200);
  });

  it("enforces lifecycle roles, visibility, actor identity and immutable terms", async () => {
    const p = await request();
    for (const [name, status] of [["p1", 403], ["p2", 404], ["t1", 404], ["pa", 404], ["pu", 404], ["supt2", 404]]) {
      assert.equal((await approve(p.id, name)).status, status, name);
      assert.equal((await act(name, placements, p.id, "withdraw")).status, status, name);
      assert.equal((await sql(name, approveSql, [p.id, uid(name)])).rowCount, 0);
      assert.equal((await sql(name, withdrawSql, [p.id, uid(name), reason.reason])).rowCount, 0);
    }
    for (const [name, status] of [["p1", 200], ["vp1", 200], ["supt1", 200], ["p2", 404], ["supt2", 404],
      ["t1", 403], ["pa", 403], ["pu", 403]]) {
      const r = await list(name, placements, `schoolId=${ID.s1}`);
      assert.equal(r.status, status, name);
      assert.equal((await sql(name, `SELECT id FROM ${places} WHERE id=$1`, [p.id])).rowCount, Number(status === 200), name);
    }
    assert.equal((await approve(p.id, "vp1")).status, 403);
    await assert.rejects(sql("vp1", approveSql, [p.id, uid("vp1")]), { code: "42501" });
    await assert.rejects(sql("vp1", approveSql, [p.id, uid("vp1")], { role: "superintendent", school: "" }), { code: "23514" });
    await assert.rejects(sql("supt1", approveSql, [p.id, uid("p1")]), { code: "42501" });
    await assert.rejects(sql("vp1", approveSql.replace(" WHERE", ", withdrawn_by=$3 WHERE"),
      [p.id, uid("supt1"), uid("vp1")]), { code: "42501" });
    await assert.rejects(sql("vp1", `UPDATE ${places} SET status='requested', withdrawn_by=$2 WHERE id=$1`,
      [p.id, uid("vp1")]), { code: "23514" });
    assert.equal((await sql("supt1", approveSql, [p.id, uid("supt1")], { school: ID.s1 })).rowCount, 0);
    await assert.rejects(sql("supt1", `UPDATE ${places} SET effective_to='2100-01-01' WHERE id=$1`, [p.id]), { code: "42501" });
    try {
      await admin.query(`GRANT UPDATE (effective_to) ON ${places} TO "${db.names.app}"`);
      await assert.rejects(sql("supt1", approveSql.replace(" WHERE", ", effective_to='2098-01-01' WHERE"),
        [p.id, uid("supt1")]), { code: "23514" });
    } finally {
      await admin.query(`REVOKE UPDATE (effective_to) ON ${places} FROM "${db.names.app}"`);
    }
    assert.equal((await ok(approve(p.id), 200)).approvedBy, uid("supt1"));
    assert.equal((await approve(p.id)).status, 409);
    await assert.rejects(sql("supt1", approveSql, [p.id, uid("supt1")]), { code: "23514" });
    await assert.rejects(sql("vp1", withdrawSql, [p.id, uid("supt1"), reason.reason]), { code: "42501" });
    await assert.rejects(sql("supt1", withdrawSql, [p.id, uid("vp1"), reason.reason]), { code: "42501" });
    await assert.rejects(sql("vp1", withdrawSql.replace(" WHERE", ", approved_by=$4 WHERE"),
      [p.id, uid("vp1"), reason.reason, uid("supt1b")]), { code: "23514" });
    for (const value of [null, "\t \n"]) {
      assert.equal((await act("vp1", placements, p.id, "withdraw", { reason: value })).status, 400);
      await assert.rejects(sql("vp1", withdrawSql, [p.id, uid("vp1"), value]), { code: "23514" });
    }
    assert.equal((await ok(act("vp1", placements, p.id, "withdraw"), 200)).approvedBy, uid("supt1"));
    assert.equal((await act("vp1", placements, p.id, "withdraw")).status, 409);
    await assert.rejects(sql("vp1", withdrawSql, [p.id, uid("vp1"), reason.reason]), { code: "23514" });
    await assert.rejects(sql("supt1", `DELETE FROM ${places} WHERE id=$1`, [p.id]), { code: "42501" });
  });

  it("serializes concurrent exclusive approvals and permits non-exclusive or disjoint placements", async () => {
    const a = await request({ effectiveTo: "2098-01-01" });
    const alt = await group({ name: "South Conference" });
    const b = await request({ groupingId: alt.id, effectiveFrom: a.effectiveTo });
    await assert.rejects(sql("supt1", approveSql, [a.id, uid("supt1")], { isolation: "REPEATABLE READ" }), { code: "25000" });
    await runtime.query("BEGIN");
    let pending, waiting = false;
    try {
      await context("supt1");
      assert.equal((await runtime.query(approveSql, [a.id, uid("supt1")])).rowCount, 1);
      let done = false;
      pending = approve(b.id).finally(() => { done = true; });
      for (let i = 0; i < 250 && !done; i++) {
        const { rows: [lock] } = await admin.query(`SELECT EXISTS (SELECT 1 FROM pg_locks
          WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())) AS waiting`);
        if ((waiting = lock.waiting)) break;
        await setTimeout(20);
      }
      await runtime.query("COMMIT");
    } catch (error) {
      await runtime.query("ROLLBACK");
      throw error;
    }
    assert.equal((await pending).status, 409);
    assert.ok(waiting);
    await assert.rejects(sql("supt1", approveSql, [b.id, uid("supt1")]), { code: "23P01" });
    const open = await group({ exclusive: false });
    await ok(approve((await request({ groupingId: open.id })).id), 200);
    const { rows: [{ today }] } = await admin.query("SELECT current_date::text AS today");
    const future = await group({ groupingType: "region" }, "supt1b");
    const futurePlace = await request({ groupingId: future.id, effectiveFrom: "2098-01-01" });
    await ok(approve(futurePlace.id, "supt1b"), 200);
    const endsToday = await request({ groupingId: future.id, effectiveFrom: today, effectiveTo: today });
    await ok(approve(endsToday.id, "supt1b"), 200);
    const reverseTouch = await request({ groupingId: future.id, effectiveFrom: today, effectiveTo: futurePlace.effectiveFrom });
    await assert.rejects(sql("supt1", approveSql, [reverseTouch.id, uid("supt1")]), { code: "23P01" });

    const otherAssociation = await group({ associationRef: "us-ca-cif" }, "supt1b");
    const otherMembership = await ok(post("vp1", memberships, { ...membership, associationRef: otherAssociation.associationRef }), 201);
    await ok(act("supt1b", memberships, otherMembership.id, "approve", { approvalEvidence: "Board minutes 42" }), 200);
    await ok(approve((await request({ groupingId: otherAssociation.id })).id, "supt1b"), 200);

    const sport = await ok(post("p1", "/api/activities", { kind: "sport", title: "Lacrosse", status: "published" }), 201);
    const sportGrouping = await group({ activityScope: [sport.id] }, "supt1b");
    const sportMembership = await ok(post("vp1", memberships, { ...membership, activityScope: [sport.id] }), 201);
    await ok(act("supt1b", memberships, sportMembership.id, "approve", { approvalEvidence: "Board minutes 42" }), 200);
    await ok(approve((await request({ groupingId: sportGrouping.id, activityId: sport.id })).id, "supt1b"), 200);

    // Earlier placements keep their school if the district reassigns a team.
    await admin.query("UPDATE school_activities SET school_id=$1 WHERE id=$2", [ID.s2, sport.id]);
    try {
      const transferred = await ok(post("p2", memberships, { ...membership, schoolId: ID.s2, activityScope: [sport.id] }), 201);
      await ok(act("supt1b", memberships, transferred.id, "approve", { approvalEvidence: "Board minutes 42" }), 200);
      const differentSchool = await ok(post("p2", placements,
        { ...placement, schoolId: ID.s2, activityId: sport.id, groupingId: sportGrouping.id }), 201);
      await ok(approve(differentSchool.id, "supt1b"), 200);
    } finally {
      await admin.query("UPDATE school_activities SET school_id=$1 WHERE id=$2", [ID.s1, sport.id]);
    }

    await ok(approve((await request({ groupingId: alt.id, effectiveFrom: "2098-01-02" })).id), 200);
    const league = await group({ groupingType: "league" });
    await ok(approve((await request({ groupingId: league.id })).id), 200);
  });

  it("retires with an attributed reason and audits only resource IDs", async () => {
    const g = await group({}, "supt1b");
    for (const name of ["p1", "vp1", "p2", "t1", "pa", "pu", "supt2"]) {
      const status = ["p1", "vp1", "p2"].includes(name) ? 403 : 404;
      assert.equal((await act(name, groupings, g.id, "retire")).status, status);
      assert.equal((await sql(name, retireSql, [g.id, uid(name), reason.reason])).rowCount, 0);
    }
    await assert.rejects(sql("supt1", retireSql, [g.id, uid("p1"), reason.reason]), { code: "42501" });
    assert.equal((await sql("supt1", retireSql, [g.id, uid("supt1"), reason.reason], { school: ID.s1 })).rowCount, 0);
    assert.equal((await sql("p1", retireSql, [g.id, uid("p1"), reason.reason], { school: "" })).rowCount, 0);
    await assert.rejects(sql("supt1", retireSql.replace("status='retired'", "status='active'"),
      [g.id, uid("supt1"), reason.reason]), { code: "23514" });
    for (const value of [null, "\t \n"]) {
      assert.equal((await act("supt1", groupings, g.id, "retire", { reason: value })).status, 400);
      await assert.rejects(sql("supt1", retireSql, [g.id, uid("supt1"), value]), { code: "23514" });
    }
    const retired = await ok(act("supt1", groupings, g.id, "retire"), 200);
    assert.equal(retired.retireReason, reason.reason);
    assert.equal(retired.retiredBy, uid("supt1"));
    assert.equal((await act("supt1", groupings, g.id, "retire")).status, 409);
    await assert.rejects(sql("supt1", retireSql, [g.id, uid("supt1"), reason.reason]), { code: "23514" });
    await assert.rejects(sql("supt1", `DELETE FROM ${groups} WHERE id=$1`, [g.id]), { code: "42501" });
    const { rows: notes } = await admin.query(`SELECT DISTINCT action,detail FROM audit_events
      WHERE resource_type IN ('athletic_competition_grouping','school_competition_placement') ORDER BY action`);
    assert.deepEqual(notes, ["approve", "record", "request", "retire", "withdraw"].map(action => ({ action, detail: null })));
  });

  it("waits for in-flight retirement and membership withdrawal before approval", async () => {
    const g = await group({ groupingType: "section", associationRef: "us-nj-njsiaa", exclusive: false }, "supt1b");
    const m = await ok(post("vp1", memberships, { ...membership, associationRef: g.associationRef }), 201);
    await ok(act("supt1b", memberships, m.id, "approve", { approvalEvidence: "Board minutes 42" }), 200);
    const retired = await group({ parentGroupingId: g.id, associationRef: g.associationRef }, "supt1b");
    await ok(post("p1", `/api/schools/${ID.s1}/athletic-directors`, { userId: uid("t1") }), 201);
    const pendingRetired = await request({ groupingId: retired.id }, "t1");
    const pendingWithdrawn = await request({ groupingId: g.id }, "t1");
    const confirmed = await request({ groupingId: g.id }, "t1");
    await ok(approve(confirmed.id, "supt1b"), 200);
    const cases = [
      [retireSql, retired.id, pendingRetired.id, "competition_grouping_retired"],
      ["UPDATE school_association_memberships SET status='withdrawn', withdrawn_by=$2, withdraw_reason=$3 WHERE id=$1",
        m.id, pendingWithdrawn.id, "placement_membership_required"],
    ];
    for (const [query, id, placementId, issue] of cases) {
      await admin.query("BEGIN");
      let pending, waiting = false;
      try {
        await admin.query(query, [id, uid("supt1b"), reason.reason]);
        let done = false;
        pending = approve(placementId, "supt1b").finally(() => { done = true; });
        // Query from the runtime connection's peer to avoid the admin transaction's cached stats.
        for (let i = 0; i < 250 && !done; i++) {
          const { rows: [lock] } = await runtime.query(`SELECT EXISTS (SELECT 1 FROM pg_locks
            WHERE NOT granted AND locktype='transactionid' AND pid <> pg_backend_pid()) AS waiting`);
          if ((waiting = lock.waiting)) break;
          await setTimeout(20);
        }
        await admin.query("COMMIT");
      } catch (error) {
        await admin.query("ROLLBACK");
        throw error;
      }
      const r = await pending;
      assert.ok(waiting, issue);
      assert.equal(r.status, 400, JSON.stringify(r.body));
      assert.equal(r.body.error, issue);
    }
    const history = await ok(list("t1", placements, `schoolId=${ID.s1}`), 200);
    assert.equal(history.find(p => p.id === confirmed.id).status, "active");
  });

  it("refuses requester approval after switching to superintendent", async () => {
    const p = await request({}, "t1");
    const { rows: [m] } = await admin.query(`INSERT INTO memberships (user_id,district_id,role,is_default)
      VALUES ($1,$2,'superintendent',false) RETURNING id`, [uid("t1"), ID.d1]);
    const switched = await post("t1", "/api/session/membership", { membershipId: m.id });
    assert.equal(switched.status, 200, JSON.stringify(switched.body));
    sessions.t1 = { cookie: switched.headers.getSetCookie()[0].split(";")[0], csrf: switched.body.csrfToken };
    assert.equal((await approve(p.id, "t1")).status, 403);
  });

});
