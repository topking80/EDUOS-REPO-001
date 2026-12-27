// APP-09 on real PostgreSQL as the runtime role: checkout, return, renewal,
// overdue notices and family views; another school's staff, other families and
// other districts are refused through the API, and the database (db/236) holds
// the same school scope for loans, holds, borrower cards and notices.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login } from "./harness.js";

const CUSTOM = {
  lib1: ["a0000000-0000-4000-8000-0000000009a1", "lib-s1", "librarian", ID.d1, ID.s1],
  lib2: ["a0000000-0000-4000-8000-0000000009a2", "lib-s2", "librarian", ID.d1, ID.s2],
  t2: ["a0000000-0000-4000-8000-0000000009a3", "lib-teacher-s2", "teacher", ID.d1, ID.s2],
  drv: ["a0000000-0000-4000-8000-0000000009a4", "lib-driver-s1", "driver", ID.d1, ID.s1]
};
const DAY = 86400000;

describe("APP-09 library circulation", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set", concurrency: false }, () => {
  let db, idp, server, admin, owner, runtime, item1, item2;
  const sessions = {};
  const api = name => async (method, path, body, csrf = true) => {
    const r = await fetch(`${server.base}${path}`, {
      method,
      headers: { cookie: sessions[name].cookie, ...(body === undefined ? {} : { "content-type": "application/json" }), ...(csrf ? { "x-csrf-token": sessions[name].csrf } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await r.text();
    let parsed; try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
    return { status: r.status, body: parsed };
  };
  const expect = (r, status, error) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    if (error) assert.equal(r.body.error, error);
    return r.body.data;
  };
  const actor = name => {
    if (CUSTOM[name]) {
      const [userId, , role, districtId, schoolId] = CUSTOM[name];
      return { userId, role, districtId, schoolId, membershipRole: role };
    }
    const [userId, , , [[d, s, role]]] = USERS[name];
    return { userId, role: role === "vice_principal" ? "principal" : role, districtId: ID[d], schoolId: s ? ID[s] : null, membershipRole: role };
  };
  // Direct SQL as the runtime role with a signed-in person's context; always rolled back.
  const asRuntime = async (name, sql, params = [], over = {}) => {
    const a = { ...actor(name), ...over };
    await runtime.query("BEGIN");
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role',$3,true),
          set_config('app.membership_role',$4,true), set_config('app.school_id',$5,true)`,
        [a.districtId, a.userId, a.role, a.membershipRole, a.schoolId ?? ""]);
      return await runtime.query(sql, params);
    } finally { await runtime.query("ROLLBACK"); }
  };
  const rejects = (name, sql, params, codes) => assert.rejects(asRuntime(name, sql, params), e => [codes].flat().includes(e.code), `${name}: ${sql}`);
  const due = days => new Date(Date.now() + days * DAY).toISOString();
  const checkout = (name, itemId, borrowerUserId = USERS.pu[0], dueAt = due(14)) => api(name)("POST", "/api/library/loans/checkout", { itemId, borrowerUserId, dueAt });
  // An overdue loan: the API refuses a past due date, so the superuser fixture writes it.
  const overdueLoan = async (itemId = item1) => (await admin.query(`INSERT INTO library_loans(district_id, school_id, item_id, borrower_user_id, checked_out_by, checked_out_at, due_at)
      VALUES($1, $2, $3, $4, $5, now() - interval '20 days', now() - interval '3 days') RETURNING id`, [ID.d1, ID.s1, itemId, USERS.pu[0], CUSTOM.lib1[0]])).rows[0].id;

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    owner = new pg.Client(db.ownerUrl); await owner.connect();
    for (const [userId, subject, role, districtId, schoolId] of Object.values(CUSTOM)) {
      await admin.query("INSERT INTO users(id, oidc_issuer, oidc_subject, display_name, email) VALUES($1, $2, $3, $3, $4)", [userId, idp.issuer, subject, `${subject}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id, district_id, school_id, role, is_default) VALUES($1, $2, $3, $4, true)", [userId, districtId, schoolId, role]);
    }
    runtime = new pg.Client(db.appUrl); await runtime.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["lib1", "lib2", "t2", "drv", "p1", "p2", "t1", "pa", "pb", "pu", "supt1", "supt2"]) {
      const subject = CUSTOM[name]?.[1] ?? name;
      sessions[name] = await login(server.base, idp, subject, { email: `${subject}@test.invalid`, email_verified: true });
      assert.ok(sessions[name].cookie, `session for ${name}`);
    }
    const imp = async (name, schoolId, barcode) => {
      expect(await api(name)("POST", "/api/library/catalogues/import", { sourceName: "Test shelf", sourceType: "csv", schoolId,
        records: [{ title: `Book ${barcode}`, barcode, copyCount: 2, availableCount: 2 }] }), 201);
      const found = await admin.query("SELECT id, title FROM library_items WHERE school_id = $1 AND barcode = $2", [schoolId, barcode]);
      assert.equal(found.rows[0]?.title, `Book ${barcode}`); // import keeps the text, not a validation flag
      return found.rows[0].id;
    };
    item1 = await imp("p1", ID.s1, "S1-0001"); // catalogue import is a principal or district task
    item2 = await imp("p2", ID.s2, "S2-0001");
  });
  afterEach(async () => {
    await admin.query("DELETE FROM library_notice_ledger");
    await admin.query("DELETE FROM library_reservations");
    await admin.query("DELETE FROM library_loans");
    await admin.query("DELETE FROM library_borrower_cards");
    await admin.query("DELETE FROM library_reading_records");
    await admin.query("DELETE FROM student_custody_restrictions");
    await admin.query("UPDATE library_items SET reading_grade=NULL");
    await admin.query("UPDATE library_items SET available_count=copy_count");
  });
  after(async () => {
    await server?.stop(); await runtime?.end(); await owner?.end(); await admin?.end(); await idp?.close(); await db?.drop?.();
  });

  it("a librarian reads their own school's inventory and summary only; a driver reads neither", async () => {
    const inv = expect(await api("lib1")("GET", "/api/library/inventory"), 200);
    assert.deepEqual(inv.map(i => i.id), [item1]);
    const sum = expect(await api("lib1")("GET", "/api/library/summary"), 200);
    assert.equal(sum.totals.titles, 1);
    assert.deepEqual(sum.schools.map(s => s.id), [ID.s1]);
    assert.deepEqual(expect(await api("lib2")("GET", "/api/library/inventory"), 200).map(i => i.id), [item2]);
    for (const path of ["/api/library/inventory", "/api/library/summary"]) expect(await api("drv")("GET", path), 403, "library_access_forbidden");
    expect(await api("pu")("GET", "/api/library/inventory"), 403, "library_access_forbidden");
  });

  it("a scanned barcode is matched exactly, at the caller's own school only", async () => {
    const find = code => api("lib1")("GET", `/api/library/inventory?barcode=${encodeURIComponent(code)}`);
    assert.deepEqual(expect(await find("S1-0001"), 200).map(i => i.id), [item1]);
    for (const code of ["S1-000", "S1-%", "S2-0001"]) assert.deepEqual(expect(await find(code), 200), [], code);
    expect(await api("lib1")("GET", "/api/library/inventory?barcode=%20"), 400, "invalid_barcode");
  });

  it("checkout, renewal, return and overdue notices at the librarian's own school", async () => {
    const loan = expect(await checkout("lib1", item1), 201);
    assert.equal((await admin.query("SELECT available_count FROM library_items WHERE id=$1", [item1])).rows[0].available_count, 1);
    expect(await checkout("lib1", item1), 409, "borrower_already_has_this_title");
    assert.equal(expect(await api("pu")("POST", `/api/library/loans/${loan.id}/renew`, {}), 200).renewal_count, 1);
    const mine = expect(await api("pu")("GET", "/api/library/my-loans", undefined, false), 200);
    assert.deepEqual(mine.map(l => l.id), [loan.id]);
    const family = expect(await api("pa")("GET", "/api/library/family-loans", undefined, false), 200);
    assert.deepEqual(family.map(l => l.loan_id), [loan.id], "a parent sees their own child's loans");
    assert.deepEqual(expect(await api("pb")("GET", "/api/library/family-loans", undefined, false), 200), [], "not another family's");
    expect(await api("lib1")("POST", `/api/library/loans/${loan.id}/return`, {}), 200);
    assert.equal((await admin.query("SELECT available_count FROM library_items WHERE id=$1", [item1])).rows[0].available_count, 2);
    expect(await api("lib1")("POST", `/api/library/loans/${loan.id}/return`, {}), 409, "loan_already_returned");

    const late = await overdueLoan();
    assert.deepEqual(expect(await api("lib1")("GET", "/api/library/overdue", undefined, false), 200).map(l => l.id), [late]);
    assert.equal(expect(await api("lib1")("POST", "/api/library/notices/prepare-overdue", {}), 201).queued, 1);
    assert.equal(expect(await api("lib1")("POST", "/api/library/notices/prepare-overdue", {}), 201).queued, 0, "once per loan per day");
    assert.equal(expect(await api("p1")("GET", "/api/library/notices", undefined, false), 200).length, 1);
  });

  it("a renewal is refused with its reason: someone is waiting, the limit, overdue, returned, or not the caller's loan", async () => {
    const renew = (name, id) => api(name)("POST", `/api/library/loans/${id}/renew`, {});
    const loan = expect(await checkout("lib1", item1), 201);
    const hold = expect(await api("lib1")("POST", "/api/library/reservations", { itemId: item1, borrowerUserId: USERS.supt1[0] }), 201);
    for (const name of ["pu", "lib1"]) expect(await renew(name, loan.id), 409, "item_has_waiting_reservation");
    expect(await api("lib1")("POST", `/api/library/reservations/${hold.id}/status`, { status: "cancelled" }), 200);
    assert.equal(expect(await renew("lib1", loan.id), 200).renewal_count, 1);
    assert.equal(expect(await renew("pu", loan.id), 200).renewal_count, 2);
    for (const name of ["pu", "lib1"]) expect(await renew(name, loan.id), 409, "renewal_limit_reached");
    expect(await renew("lib2", loan.id), 404, "loan_not_found");
    expect(await renew("t1", loan.id), 403, "library_renewal_forbidden");
    expect(await api("lib1")("POST", `/api/library/loans/${loan.id}/return`, {}), 200);
    expect(await renew("lib1", loan.id), 409, "loan_not_renewable");
    const late = await overdueLoan();
    for (const name of ["pu", "lib1"]) expect(await renew(name, late), 409, "overdue_loan_requires_librarian");
  });

  it("another school's staff, other roles, other districts and requests without CSRF are refused", async () => {
    const loan = expect(await checkout("lib1", item1), 201);
    expect(await checkout("lib2", item1), 403, "school_scope_denied");
    for (const name of ["t1", "pa", "pu", "drv"]) expect(await checkout(name, item1), 403, "library_manager_required");
    expect(await checkout("supt2", item1), 404, "library_item_not_found");
    expect(await checkout("lib1", item2), 403, "school_scope_denied");
    expect(await api("lib1")("POST", "/api/library/loans/checkout", { itemId: item1, borrowerUserId: USERS.pu[0], dueAt: due(7) }, false), 403);
    expect(await api("lib2")("POST", `/api/library/loans/${loan.id}/return`, {}), 404, "loan_not_found"); // another school's loan is not visible
    expect(await api("supt2")("POST", `/api/library/loans/${loan.id}/return`, {}), 404, "loan_not_found");
    for (const name of ["lib2", "t2", "p2"]) assert.deepEqual(expect(await api(name)("GET", "/api/library/loans", undefined, false), 200), [], `${name} sees no other school's loans`);
    expect(await api("pa")("GET", "/api/library/loans", undefined, false), 403, "library_access_forbidden");
    expect(await api("pa")("POST", `/api/library/loans/${loan.id}/renew`, {}), 403, "library_renewal_forbidden");
    for (const dueAt of [due(-1), due(400), "tomorrow", null]) expect(await checkout("lib1", item1, USERS.pu[0], dueAt), 400, "invalid_checkout");
  });

  it("direct SQL as the runtime role: loans, holds, cards and notices stay within the school", async () => {
    const loan = expect(await checkout("lib1", item1), 201);
    expect(await api("lib1")("POST", "/api/library/reservations", { itemId: item1, borrowerUserId: USERS.supt1[0] }), 201);
    expect(await api("lib1")("POST", "/api/library/borrower-cards", { borrowerUserId: USERS.pu[0], barcode: "CARD-123" }), 201);
    await overdueLoan();
    expect(await api("lib1")("POST", "/api/library/notices/prepare-overdue", {}), 201);
    const tables = ["library_loans", "library_reservations", "library_borrower_cards", "library_notice_ledger"];
    for (const name of ["lib2", "t2", "p2", "drv", "pb"])
      for (const t of tables) assert.equal((await asRuntime(name, `SELECT id FROM ${t}`)).rowCount, 0, `${name} reads no ${t}`);
    assert.equal((await asRuntime("lib1", "SELECT id FROM library_loans", [], { schoolId: ID.s2 })).rowCount, 0, "only at the school the session is for");
    for (const name of ["lib1", "p1", "supt1"]) assert.equal((await asRuntime(name, "SELECT id FROM library_loans")).rowCount, 2, name);
    assert.equal((await asRuntime("t1", "SELECT id FROM library_loans")).rowCount, 2, "school staff read loans, as GET /api/library/loans");
    for (const name of ["t1", "pa", "pu"]) assert.equal((await asRuntime(name, "SELECT id FROM library_borrower_cards")).rowCount, 0, `${name} reads no cards`);
    for (const name of ["pa", "pu"]) assert.equal((await asRuntime(name, "SELECT id FROM library_loans")).rowCount, 2, `${name}: the child's own loans`);

    const ins = (by, itemId = item1, school = ID.s1) => ["INSERT INTO library_loans(district_id, school_id, item_id, borrower_user_id, checked_out_by, due_at) VALUES($1,$2,$3,$4,$5, now() + interval '7 days')",
      [ID.d1, school, itemId, USERS.pu[0], by]];
    assert.equal((await asRuntime("lib1", ...ins(CUSTOM.lib1[0]))).rowCount, 1, "the rules allow a valid row");
    for (const name of ["lib2", "t1", "pa", "pu", "drv"]) await rejects(name, ...ins(actor(name).userId), "42501");
    await rejects("lib1", ...ins(USERS.p1[0]), "42501");
    for (const name of ["lib2", "t1", "t2", "pa", "pb"])
      assert.equal((await asRuntime(name, "UPDATE library_loans SET returned_at=now(), status='returned' WHERE id=$1", [loan.id])).rowCount, 0, name);
    // A pupil may renew their own loan (the API's renew route) and nothing else, and not while another borrower holds the item.
    const renew = "UPDATE library_loans SET due_at=due_at + interval '14 days', renewal_count=renewal_count+1, last_renewed_at=now() WHERE id=$1";
    await rejects("pu", renew, [loan.id], "23514");
    await admin.query("UPDATE library_reservations SET status='cancelled' WHERE item_id=$1", [item1]);
    const other = (await admin.query("INSERT INTO library_loans(district_id, school_id, item_id, borrower_user_id, checked_out_by, due_at) VALUES($1,$2,$3,$4,$5, now() + interval '7 days') RETURNING id",
      [ID.d1, ID.s1, item1, USERS.t1[0], CUSTOM.lib1[0]])).rows[0].id;
    assert.equal((await asRuntime("pu", renew, [other])).rowCount, 0, "not another borrower's loan");
    assert.equal((await asRuntime("pu", "UPDATE library_loans SET due_at=due_at + interval '14 days', renewal_count=renewal_count+1, last_renewed_at=now() WHERE id=$1", [loan.id])).rowCount, 1);
    for (const set of ["returned_at=now(), status='returned'", "due_at=due_at + interval '400 days', renewal_count=renewal_count+1", "renewal_count=0", "borrower_user_id=$2"])
      await rejects("pu", `UPDATE library_loans SET ${set} WHERE id=$1`, set.includes("$2") ? [loan.id, USERS.pa[0]] : [loan.id], set.includes("$2") ? "42501" : "23514"); // borrower is not an updatable column
    await rejects("lib2", "INSERT INTO library_borrower_cards(district_id, school_id, user_id, card_hash, created_by) VALUES($1,$2,$3,'x',$4)", [ID.d1, ID.s1, USERS.pu[0], CUSTOM.lib2[0]], "42501");
    for (const t of tables) await rejects("lib1", `DELETE FROM ${t}`, [], "42501"); // nothing is deleted
    await rejects("t2", "INSERT INTO library_reservations(district_id, school_id, item_id, borrower_user_id) VALUES($1,$2,$3,$4)", [ID.d1, ID.s1, item1, USERS.pu[0]], "42501");
    await rejects("lib2", "INSERT INTO library_notice_ledger(district_id, school_id, loan_id, borrower_user_id, notice_type) VALUES($1,$2,$3,$4,'overdue_digest')", [ID.d1, ID.s1, loan.id, USERS.pu[0]], "42501");
  });

  it("holds move queued, ready, fulfilled or cancelled, only by the school's library managers", async () => {
    const place = (name, borrower) => api(name)("POST", "/api/library/reservations", { itemId: item1, borrowerUserId: borrower });
    const setStatus = (name, id, status, csrf = true) => api(name)("POST", `/api/library/reservations/${id}/status`, { status }, csrf);
    const list = (name, q = "") => api(name)("GET", `/api/library/reservations${q}`, undefined, false);
    const hold = expect(await place("t1", USERS.pu[0]), 201); // school staff, teachers included, may place a hold
    assert.deepEqual(expect(await list("lib1"), 200).map(r => [r.id, r.status]), [[hold.id, "queued"]]);
    assert.equal(expect(await list("lib1", "?status=queued"), 200).length, 1);
    assert.equal(expect(await list("supt1", "?status=ready"), 200).length, 0);
    expect(await list("lib1", "?status=lost"), 400, "invalid_reservation_status");
    for (const name of ["lib2", "t2", "p2"]) assert.deepEqual(expect(await list(name), 200), [], `${name} sees no other school's holds`);
    for (const name of ["pa", "pu", "drv"]) expect(await list(name), 403, "library_access_forbidden");

    for (const name of ["t1", "pa", "pu", "drv"]) expect(await setStatus(name, hold.id, "ready"), 403, "library_manager_required");
    for (const name of ["lib2", "supt2"]) expect(await setStatus(name, hold.id, "ready"), 404, "reservation_not_found");
    expect(await setStatus("lib1", hold.id, "ready", false), 403);
    for (const status of ["queued", "expired", "lost", null]) expect(await setStatus("lib1", hold.id, status), 400, "invalid_reservation_status");
    expect(await api("lib1")("POST", "/api/library/reservations/not-a-uuid/status", { status: "ready" }), 400, "invalid_reservation_status");
    expect(await setStatus("lib1", hold.id, "fulfilled"), 409, "invalid_reservation_transition");
    const ready = expect(await setStatus("lib1", hold.id, "ready"), 200);
    assert.equal(ready.status, "ready"); assert.ok(ready.ready_at);
    expect(await setStatus("lib1", hold.id, "ready"), 409, "invalid_reservation_transition");
    const done = expect(await setStatus("p1", hold.id, "fulfilled"), 200);
    assert.ok(done.fulfilled_at);
    expect(await setStatus("lib1", hold.id, "cancelled"), 409, "invalid_reservation_transition");
    const second = expect(await place("lib1", USERS.supt1[0]), 201);
    assert.equal(expect(await setStatus("supt1", second.id, "cancelled"), 200).status, "cancelled");

    // Direct SQL as the runtime role: the same order, only the status column, only the school's managers.
    const third = expect(await place("lib1", USERS.pu[0]), 201);
    await rejects("lib1", "UPDATE library_reservations SET status='fulfilled' WHERE id=$1", [third.id], "23514");
    await rejects("lib1", "UPDATE library_reservations SET status='queued' WHERE id=$1", [done.id], "23514");
    for (const set of ["ready_at=now()", "fulfilled_at=now()", `borrower_user_id='${USERS.pa[0]}'`, "created_at=now()"])
      await rejects("lib1", `UPDATE library_reservations SET ${set} WHERE id=$1`, [third.id], "42501");
    const direct = await asRuntime("lib1", "UPDATE library_reservations SET status='ready' WHERE id=$1 RETURNING ready_at", [third.id]);
    assert.ok(direct.rows[0].ready_at, "the database sets the ready time");
    for (const name of ["lib2", "t1", "t2", "pu", "pa", "drv"])
      assert.equal((await asRuntime(name, "UPDATE library_reservations SET status='cancelled' WHERE id=$1", [third.id])).rowCount, 0, name);
    await rejects("lib1", "INSERT INTO library_reservations(district_id, school_id, item_id, borrower_user_id, status) VALUES($1,$2,$3,$4,'ready')",
      [ID.d1, ID.s1, item1, USERS.pu[0]], "23514");
    await rejects("lib1", "INSERT INTO library_reservations(district_id, school_id, item_id, borrower_user_id, ready_at) VALUES($1,$2,$3,$4,now())",
      [ID.d1, ID.s1, item1, USERS.pu[0]], "23514");
  });

  it("the reading log: books read and their grade level, for the school, the learner and the family only", async () => {
    const today = (await asRuntime("p1", "SELECT eduos_school_today($1)::text AS d", [ID.s1])).rows[0].d;
    const daysAgo = n => new Date(Date.parse(`${today}T00:00:00Z`) - n * DAY).toISOString().slice(0, 10);
    const setGrade = (name, id, readingGrade) => api(name)("PUT", `/api/library/items/${id}/reading-grade`, { readingGrade });
    const record = (name, student, body) => api(name)("POST", `/api/library/reading/${student}`, body);
    const read = (name, student = ID.alice) => api(name)("GET", `/api/library/reading/${student}`, undefined, false);

    assert.equal(expect(await setGrade("lib1", item1, 3), 200).reading_grade, 3);
    expect(await setGrade("t1", item1, 4), 403, "library_manager_required");
    expect(await setGrade("lib2", item1, 4), 404, "library_item_not_found");
    for (const g of [13, -1, "3", 2.5]) expect(await setGrade("lib1", item1, g), 400, "invalid_reading_grade");

    const fromShelf = expect(await record("t1", ID.alice, { itemId: item1, finishedOn: today }), 201);
    assert.deepEqual([fromShelf.title, fromShelf.reading_grade, fromShelf.item_id], ["Book S1-0001", 3, item1]);
    const fromHome = expect(await record("pu", ID.alice, { title: "  A home book ", readingGrade: 5, finishedOn: daysAgo(30) }), 201);
    assert.deepEqual([fromHome.title, fromHome.reading_grade], ["A home book", 5]);
    expect(await record("lib1", ID.alice, { title: "No grade", finishedOn: daysAgo(1) }), 201);

    expect(await record("pu", ID.bob, { title: "x", finishedOn: today }), 404, "student_not_found");
    for (const name of ["pa", "drv"]) expect(await record(name, ID.alice, { title: "x", finishedOn: today }), 403, "reading_record_forbidden");
    for (const name of ["lib2", "t2", "supt2"]) expect(await record(name, ID.alice, { title: "x", finishedOn: today }), 404, "student_not_found");
    expect(await record("t1", ID.alice, { itemId: item2, finishedOn: today }), 404, "library_item_not_found");
    for (const finishedOn of [daysAgo(-1), daysAgo(400)]) expect(await record("t1", ID.alice, { title: "x", finishedOn }), 400, "invalid_finished_on");
    for (const body of [{ title: "x", finishedOn: "2026-02-30" }, { title: "x" }, { title: "", finishedOn: today }, { itemId: item1, title: "x", finishedOn: today },
      { title: "x", readingGrade: 13, finishedOn: today }, { itemId: "nope", finishedOn: today }])
      expect(await record("t1", ID.alice, body), 400, "invalid_reading_record");
    expect(await api("t1")("POST", `/api/library/reading/${ID.alice}`, { title: "x", finishedOn: today }, false), 403);

    for (const name of ["pa", "pu", "t1", "lib1", "supt1"]) {
      const got = expect(await read(name), 200);
      assert.deepEqual(Object.keys(got).sort(), ["byGrade", "records"], "what was read and counts by grade; no score");
      assert.equal(got.records.length, 3, name);
      assert.deepEqual(got.byGrade.sort((x, y) => (x.readingGrade ?? -1) - (y.readingGrade ?? -1)), [{ readingGrade: null, books: 1 }, { readingGrade: 3, books: 1 }, { readingGrade: 5, books: 1 }]);
    }
    for (const name of ["lib2", "t2", "pb", "supt2"]) expect(await read(name), 404, "student_not_found");
    expect(await read("drv"), 403, "reading_access_forbidden");
    await admin.query(`INSERT INTO student_custody_restrictions(district_id, school_id, student_id, restricted_user_id, kind, basis, set_by)
        VALUES($1, $2, $3, $4, 'court_order', 'Test order', $5)`, [ID.d1, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0]]);
    // A court order hides the reading from the parent where the school applies custody limits to the parent app.
    assert.equal(expect(await read("pa"), 200).records.length, 3, "custody limits not applied to the parent app here");
    await admin.query("INSERT INTO custody_scope_settings(district_id, school_id, parent_app, updated_by) VALUES($1, $2, true, $3)", [ID.d1, ID.s1, USERS.p1[0]]);
    try { expect(await read("pa"), 404, "student_not_found"); }
    finally { await admin.query("DELETE FROM custody_scope_settings"); await admin.query("DELETE FROM student_custody_restrictions"); }

    const voidIt = (name, id) => api(name)("POST", `/api/library/reading/records/${id}/void`, {});
    for (const name of ["pa", "pb", "lib2"]) expect(await voidIt(name, fromShelf.id), 404, "reading_record_not_found");
    expect(await voidIt("pu", fromShelf.id), 404, "reading_record_not_found"); // a learner voids only what they recorded
    assert.ok(expect(await voidIt("pu", fromHome.id), 200).voided_at);
    expect(await voidIt("t1", fromShelf.id), 200);
    expect(await voidIt("t1", fromShelf.id), 409, "reading_record_already_voided");
    assert.deepEqual(expect(await read("pa"), 200).records.map(r => r.title), ["No grade"]);

    // Direct SQL as the runtime role.
    const ins = (by, student = ID.alice, extra = "", finished = today) => [`INSERT INTO library_reading_records(district_id, school_id, student_id, title, finished_on, recorded_by${extra ? ", item_id" : ""})
      VALUES($1,$2,$3,'Direct',$4,$5${extra ? ", $6" : ""}) RETURNING title, reading_grade`, [ID.d1, ID.s1, student, finished, by, ...(extra ? [extra] : [])]];
    assert.equal((await asRuntime("t1", ...ins(USERS.t1[0]))).rowCount, 1);
    assert.deepEqual((await asRuntime("t1", ...ins(USERS.t1[0], ID.alice, item1))).rows[0], { title: "Book S1-0001", reading_grade: 3 }, "title and grade come from the book");
    for (const name of ["lib2", "t2", "pa", "pb", "drv"]) await rejects(name, ...ins(actor(name).userId), ["42501", "23514"]);
    await rejects("pu", ...ins(USERS.pu[0], ID.bob), ["42501", "23514"]);
    await rejects("t1", ...ins(USERS.p1[0]), ["42501", "23514"]);
    await rejects("t1", ...ins(USERS.t1[0], ID.alice, item2), "23514");
    await rejects("t1", ...ins(USERS.t1[0], ID.alice, "", daysAgo(-1)), "23514");
    await rejects("t1", ...ins(USERS.t1[0], ID.alice, "", daysAgo(400)), "23514");
    await rejects("t1", ...ins(USERS.t1[0], ID.carol), "23514");
    await rejects("supt1", ...ins(USERS.supt1[0], ID.carol), "23514"); // the district sees Carol, but she is not at this school
    const live = (await admin.query("SELECT id FROM library_reading_records WHERE voided_at IS NULL")).rows[0].id;
    for (const set of ["title='Changed'", "reading_grade=12", "finished_on=finished_on-1", "student_id=student_id"])
      await rejects("lib1", `UPDATE library_reading_records SET ${set} WHERE id=$1`, [live], "42501");
    await rejects("lib1", "UPDATE library_reading_records SET voided_by=$2 WHERE id=$1", [live, USERS.t1[0]], ["42501", "23514"]);
    await rejects("t1", "UPDATE library_reading_records SET voided_by=$2 WHERE id=$1", [fromShelf.id, USERS.t1[0]], "23514");
    await rejects("lib1", "DELETE FROM library_reading_records", [], "42501");
    for (const name of ["pa", "pb", "lib2", "t2", "drv"])
      assert.equal((await asRuntime(name, "UPDATE library_reading_records SET voided_by=$2 WHERE id=$1", [live, actor(name).userId])).rowCount, 0, name);
    for (const [name, count] of [["lib1", 3], ["t1", 3], ["pa", 3], ["pu", 3], ["supt1", 3], ["lib2", 0], ["t2", 0], ["pb", 0], ["drv", 0]])
      assert.equal((await asRuntime(name, "SELECT id FROM library_reading_records")).rowCount, count, name);
  });

  it("a librarian finds a learner for the reading log at their own school only, and no one else uses this search", async () => {
    const find = (name, q) => api(name)("GET", `/api/library/reading/students${q === undefined ? "" : `?q=${encodeURIComponent(q)}`}`, undefined, false);
    assert.deepEqual(expect(await find("lib1", "ali"), 200), [{ id: ID.alice, display_name: "Alice A", grade_level: "3" }], "only what the reading log needs");
    assert.deepEqual(expect(await find("lib1", "S1-"), 200).map(s => s.display_name), ["Alice A", "Bob B"], "by student number too");
    for (const q of ["Carol", "S2-", "Xavier", "%%", "__"]) assert.deepEqual(expect(await find("lib1", q), 200), [], `lib1: ${q}`);
    assert.deepEqual(expect(await find("lib2", "Carol"), 200).map(s => s.id), [ID.carol]);
    assert.deepEqual(expect(await find("lib2", "Alice"), 200), []);
    for (const q of [undefined, "", "a", " a ", "x".repeat(101)]) expect(await find("lib1", q), 400, "invalid_student_search");
    for (const name of ["t1", "t2", "p1", "supt1", "pa", "pu", "drv"]) expect(await find(name, "Alice"), 403, "librarian_required");
    const logged = await admin.query("SELECT detail FROM audit_events WHERE actor_user_id=$1 AND resource_type='student_directory' ORDER BY occurred_at DESC LIMIT 1", [CUSTOM.lib1[0]]);
    assert.match(logged.rows[0]?.detail ?? "", /^library_reading_search;count=/, "each search is in the audit log");
    // The database holds the same: as the runtime role a librarian reads only their school's students.
    assert.deepEqual((await asRuntime("lib1", "SELECT display_name FROM students ORDER BY display_name")).rows.map(r => r.display_name), ["Alice A", "Bob B"]);
    assert.deepEqual((await asRuntime("lib2", "SELECT display_name FROM students ORDER BY display_name")).rows.map(r => r.display_name), ["Carol C"]);
    // What they find, they can keep: a librarian records a book for the learner.
    const today = (await asRuntime("lib1", "SELECT eduos_school_today($1)::text AS d", [ID.s1])).rows[0].d;
    expect(await api("lib1")("POST", `/api/library/reading/${ID.alice}`, { title: "Holes", finishedOn: today }), 201);
  });

  it("overdue and due-soon notices reach the learner and their family, naming no book", async () => {
    // A court order blocks the teacher-parent (tp) from Alice's records: no notice for them.
    await admin.query(`INSERT INTO student_custody_restrictions(district_id, school_id, student_id, restricted_user_id, kind, basis, set_by)
        VALUES($1, $2, $3, $4, 'court_order', 'Test order', $5)`, [ID.d1, ID.s1, ID.alice, USERS.tp[0], USERS.p1[0]]);
    const since = (await admin.query("SELECT clock_timestamp() AS t")).rows[0].t;
    const sent = async () => (await admin.query(`SELECT recipient_user_id, channel, title, body, ref_id FROM notification_outbox
        WHERE kind='library' AND created_at >= $1 ORDER BY created_at`, [since])).rows;
    const prepare = (body = {}) => api("lib1")("POST", "/api/library/notices/prepare-overdue", body);
    const late = await overdueLoan();
    const r = expect(await prepare(), 201);
    assert.deepEqual([r.queued, r.notified, r.noticeType], [1, 2, "overdue_digest"]);
    let out = await sent();
    assert.deepEqual(new Set(out.map(n => n.recipient_user_id)), new Set([USERS.pu[0], USERS.pa[0]]), "the learner and the unblocked parent; not a blocked parent, not another family");
    for (const n of out) { assert.equal(n.ref_id, late); assert.ok(!/Book|S1-/.test(`${n.title} ${n.body ?? ""}`), "no title or barcode"); }
    assert.deepEqual([...new Set(out.filter(n => n.channel === "in_app").map(n => `${n.title}: ${n.body}`))], ["Library: A library book is overdue. Please check EduOS."]);
    assert.deepEqual(expect(await prepare(), 201), { queued: 0, notified: 0, channel: "in_app", noticeType: "overdue_digest" }, "once per loan per day");
    assert.equal((await sent()).length, out.length);

    const book = (await admin.query("INSERT INTO library_items(district_id, school_id, title, barcode, copy_count, available_count) VALUES($1,$2,'Book soon','S1-0002',1,0) RETURNING id", [ID.d1, ID.s1])).rows[0].id;
    const soon = (await admin.query(`INSERT INTO library_loans(district_id, school_id, item_id, borrower_user_id, checked_out_by, due_at)
        VALUES($1,$2,$3,$4,$5, now() + interval '1 day') RETURNING id`, [ID.d1, ID.s1, book, USERS.pu[0], CUSTOM.lib1[0]])).rows[0].id;
    assert.deepEqual([expect(await prepare({ noticeType: "due_soon" }), 201).queued, (await sent()).filter(n => n.ref_id === soon && n.channel === "in_app").map(n => n.body)[0]],
      [1, "A library book is due back soon. Please check EduOS."], "the late loan is not due soon");
    expect(await prepare({ noticeType: "lost" }), 400, "invalid_notice_type");
    for (const name of ["t1", "pa", "pu"]) expect(await api(name)("POST", "/api/library/notices/prepare-overdue", {}), 403, "library_manager_required");
    expect(await api("lib2")("POST", "/api/library/notices/prepare-overdue", { schoolId: ID.s1 }), 403, "school_scope_denied");

    // The loan-period countdown: seconds until due, negative once overdue.
    const mine = expect(await api("pu")("GET", "/api/library/my-loans", undefined, false), 200);
    assert.ok(mine.find(l => l.id === late).seconds_left < -2 * 86400);
    assert.ok(mine.find(l => l.id === soon).seconds_left > 0 && mine.find(l => l.id === soon).seconds_left <= 86400);
    assert.ok(expect(await api("pa")("GET", "/api/library/family-loans", undefined, false), 200).find(l => l.loan_id === soon).seconds_left > 0);

    // Direct SQL: only the school's library managers learn who to tell, and only for today's queued notices.
    const notice = (await admin.query("SELECT id FROM library_notice_ledger WHERE loan_id=$1", [late])).rows[0].id;
    const who = name => asRuntime(name, "SELECT * FROM eduos_library_notice_recipients($1)", [notice]);
    assert.equal((await who("lib1")).rowCount, 2);
    for (const name of ["lib2", "t1", "t2", "pa", "pu", "drv", "supt2"]) assert.equal((await who(name)).rowCount, 0, name);
    await admin.query("UPDATE library_notice_ledger SET notice_date = current_date - 1 WHERE id=$1", [notice]);
    assert.equal((await who("lib1")).rowCount, 0, "not an older notice");
  });

  it("library requests: the school's librarian or principal decides, never their own; a move involves the asker's school; the import body limit", async () => {
    const ask = (name, body) => api(name)("POST", "/api/library/requests", body);
    const decide = (name, id, status) => api(name)("POST", `/api/library/requests/${id}/status`, { status });
    const listed = async (name, id) => expect(await api(name)("GET", "/api/library/requests"), 200).some(r => r.id === id);

    // A teacher's request: their school's librarian reads and decides it; another school's librarian, a teacher and a family can't.
    const atlas = expect(await ask("t1", { requestType: "purchase", title: "Atlas", quantity: 2 }), 201);
    assert.equal(await listed("lib1", atlas.id), true);
    assert.equal(await listed("lib2", atlas.id), false, "another school's librarian doesn't read it");
    expect(await decide("lib2", atlas.id, "approved"), 403, "school_scope_denied");
    for (const name of ["t1", "t2"]) expect(await decide(name, atlas.id, "approved"), 403, "library_manager_required");
    expect(await api("pa")("GET", "/api/library/requests", undefined, false), 403, "library_access_forbidden");
    assert.equal(expect(await decide("lib1", atlas.id, "approved"), 200).status, "approved");
    // A librarian decides requests; they don't make them or import catalogues.
    expect(await ask("lib1", { requestType: "purchase", title: "Wonder" }), 403, "library_access_forbidden");
    expect(await api("lib1")("POST", "/api/library/catalogues/import", { sourceName: "x", sourceType: "csv", records: [{ title: "x" }] }), 403, "library_manager_required");

    // Nobody approves or declines their own request; moving an approved one along or cancelling it is still theirs.
    const holes = expect(await ask("p1", { requestType: "repair", title: "Holes" }), 201);
    for (const status of ["approved", "declined"]) expect(await decide("p1", holes.id, status), 403, "own_request");
    expect(await decide("lib1", holes.id, "approved"), 200);
    expect(await decide("p1", holes.id, "completed"), 200);
    const map = expect(await ask("supt1", { requestType: "purchase", title: "Map", schoolId: ID.s1 }), 201);
    expect(await decide("supt1", map.id, "declined"), 403, "own_request");
    expect(await decide("supt1", map.id, "cancelled"), 200);
    assert.equal((await admin.query("SELECT status FROM library_resource_requests WHERE id=$1", [map.id])).rows[0].status, "cancelled");

    // A school role asks to move copies only to or from its own school; the district names any two.
    const s3 = "53000000-0000-4000-8000-000000000003";
    await admin.query("INSERT INTO schools(id, district_id, name) VALUES($1, $2, 'S3')", [s3, ID.d1]);
    expect(await ask("p1", { requestType: "transfer", title: "Spare", fromSchoolId: ID.s2, toSchoolId: s3 }), 403, "school_scope_denied");
    expect(await ask("t1", { requestType: "transfer", title: "Spare", fromSchoolId: s3, toSchoolId: ID.s2 }), 403, "school_scope_denied");
    const move = expect(await ask("p1", { requestType: "transfer", title: "Spare", fromSchoolId: ID.s2, toSchoolId: ID.s1 }), 201);
    expect(await ask("supt1", { requestType: "transfer", title: "Spare", schoolId: s3, fromSchoolId: ID.s2, toSchoolId: s3 }), 201);
    assert.equal(await listed("lib2", move.id), true, "the giving school's librarian reads the move");
    expect(await decide("lib2", move.id, "approved"), 200);

    // The import takes 5,000 books in one body over the 256 KB every other route keeps; over 8 MB is 413.
    const books = Array.from({ length: 5000 }, (_, i) => ({ title: `Book ${i} ${"t".repeat(200)}`, creator: "c".repeat(100), isbn: "9780000000000" }));
    const body = { sourceName: "Big shelf", sourceType: "csv", schoolId: s3, records: books };
    assert.ok(JSON.stringify(body).length > 1024 * 1024, "the body is well over 256 KB");
    expect(await api("t1")("POST", "/api/library/catalogues/import", body), 403, "library_manager_required"); // refused before the body is read
    const { accepted, skipped, submitted } = expect(await api("supt1")("POST", "/api/library/catalogues/import", body), 201);
    assert.deepEqual({ accepted, skipped, submitted }, { accepted: 5000, skipped: 0, submitted: 5000 });
    const huge = { sourceName: "Huge", sourceType: "csv", schoolId: s3, records: [{ title: "x".repeat(8 * 1024 * 1024) }] };
    expect(await api("supt1")("POST", "/api/library/catalogues/import", huge), 413, "payload_too_large");
    expect(await ask("t1", { requestType: "purchase", title: "Atlas", note: "n".repeat(300 * 1024) }), 413, "payload_too_large");
  });
});
