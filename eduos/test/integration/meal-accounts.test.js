// OPS-10 slice 3a: meal accounts (db/234, src/meal-service-routes.js). A served
// meal is charged at the school's price for the learner's category; a void
// charges it back; lunch staff and the district take deposits; the balance may
// go negative. Who may read and write is checked through the API and direct SQL.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login } from "./harness.js";

const CUSTOM = {
  ls1: ["a0000000-0000-4000-8000-000000000091", "acct-lunch-s1", "lunch_staff", ID.d1, ID.s1],
  ls2: ["a0000000-0000-4000-8000-000000000092", "acct-lunch-s2", "lunch_staff", ID.d1, ID.s2],
  chief: ["a0000000-0000-4000-8000-000000000093", "acct-chief", "chief_of_staff", ID.d1, null],
  itAdmin: ["a0000000-0000-4000-8000-000000000094", "acct-it-admin", "it_admin", ID.d1, null]
};
const ACCT = id => `/api/meal-service/accounts/${id}`;

describe("OPS-10 meal accounts", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set", concurrency: false }, () => {
  let db, idp, server, admin, owner, runtime;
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
  const read = (name, id) => api(name)("GET", ACCT(id), undefined, false);
  const deposit = (name, id, amountCents) => api(name)("POST", `${ACCT(id)}/deposits`, { amountCents });
  const correct = (name, id, amountCents) => api(name)("POST", `${ACCT(id)}/corrections`, { amountCents });
  const serve = (name, studentId, service = "lunch") => api(name)("POST", "/api/meal-service/meals", { service, studentId });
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
  const asRuntime = async (name, sql, params = []) => {
    const a = actor(name);
    await runtime.query("BEGIN");
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role',$3,true),
          set_config('app.membership_role',$4,true), set_config('app.school_id',$5,true)`,
        [a.districtId, a.userId, a.role, a.membershipRole, a.schoolId ?? ""]);
      return await runtime.query(sql, params);
    } finally { await runtime.query("ROLLBACK"); }
  };
  const rejects = (name, sql, params, codes) => assert.rejects(asRuntime(name, sql, params), e => [codes].flat().includes(e.code), `${name}: ${sql}`);
  const price = (service, category, cents) => owner.query(`INSERT INTO meal_prices(district_id, school_id, meal_service, category, price_cents, starts_on, set_by)
      VALUES($1, $2, $3, $4, $5, current_date, $6)`, [ID.d1, ID.s1, service, category, cents, USERS.supt1[0]]);
  const category = (student, cat) => owner.query(`INSERT INTO meal_eligibility(district_id, student_id, category, starts_on, recorded_by)
      VALUES($1, $2, $3, current_date, $4)`, [ID.d1, student, cat, USERS.supt1[0]]);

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
    for (const name of ["ls1", "ls2", "chief", "itAdmin", "p1", "p2", "vp1", "t1", "pa", "pb", "pu", "supt1", "supt2"]) {
      const subject = CUSTOM[name]?.[1] ?? name;
      sessions[name] = await login(server.base, idp, subject, { email: `${subject}@test.invalid`, email_verified: true });
      assert.ok(sessions[name].cookie, `session for ${name}`);
    }
  });
  afterEach(async () => {
    // Owner cleanup: the runtime role can't delete; meal rows cascade to their charges.
    await owner.query("DELETE FROM meal_service_records");
    await owner.query("DELETE FROM meal_account_entries");
    await owner.query("DELETE FROM meal_prices");
    await owner.query("DELETE FROM meal_eligibility");
    await admin.query("DELETE FROM student_custody_restrictions");
  });
  after(async () => {
    await server?.stop(); await runtime?.end(); await owner?.end(); await admin?.end(); await idp?.close(); await db?.drop?.();
  });

  it("a served meal is charged at the learner's category price, a void charges it back, and the balance may go negative", async () => {
    await price("lunch", "paid", 325); await price("lunch", "reduced", 40); await price("lunch", "free", 0);
    await category(ID.bob, "reduced");
    const since = (await admin.query("SELECT clock_timestamp() AS t")).rows[0].t;
    const aliceLunch = expect(await serve("ls1", ID.alice), 201);
    expect(await serve("ls1", ID.bob), 201);
    expect(await serve("ls1", ID.alice, "breakfast"), 201);
    let a = expect(await read("ls1", ID.alice), 200);
    assert.equal(a.balanceCents, -325, "paid lunch charged; no breakfast price set charges 0; a meal is still served");
    assert.deepEqual(a.entries.map(e => e.kind).sort(), ["charge", "charge"]);
    assert.equal(expect(await read("ls1", ID.bob), 200).balanceCents, -40, "reduced price");
    expect(await deposit("ls1", ID.alice, 1000), 201);
    expect(await deposit("supt1", ID.alice, 500), 201);
    expect(await correct("itAdmin", ID.alice, -500), 201);
    expect(await api("ls1")("POST", `/api/meal-service/meals/${aliceLunch.id}/void`, { reason: "duplicate" }), 200);
    a = expect(await read("pa", ID.alice), 200);
    assert.equal(a.balanceCents, 1000, "-325 + 1000 + 500 - 500 + 325");
    assert.deepEqual(a.entries.map(e => [e.kind, e.amountCents]).sort(),
      [["charge", -325], ["charge", 0], ["charge_void", 325], ["correction", -500], ["deposit", 1000], ["deposit", 500]].sort());
    for (const name of ["ls1", "p1", "vp1", "supt1", "itAdmin", "pa", "pu"]) assert.equal(expect(await read(name, ID.alice), 200).balanceCents, 1000, name);
    const audits = (await admin.query("SELECT action, detail FROM audit_events WHERE resource_type='meal_account' AND occurred_at >= $1", [since])).rows;
    assert.ok(audits.length >= 10 && audits.every(r => r.detail === null || /^entries=\d+$/.test(r.detail)), "IDs and counts only");
  });

  it("nobody else reads or writes: other roles, schools, districts, families, no CSRF", async () => {
    expect(await deposit("ls1", ID.alice, 100), 201);
    for (const name of ["t1", "chief"]) expect(await read(name, ID.alice), 403, "forbidden");
    for (const name of ["ls2", "p2", "pb", "supt2"]) expect(await read(name, ID.alice), 404, "learner_not_found");
    for (const name of ["p1", "vp1", "t1", "pa", "pu", "chief"]) expect(await deposit(name, ID.alice, 100), 403, "forbidden");
    for (const name of ["ls1", "p1", "t1", "pa"]) expect(await correct(name, ID.alice, 100), 403, "forbidden");
    expect(await deposit("ls2", ID.alice, 100), 404, "learner_not_found");
    expect(await deposit("ls1", ID.carol, 100), 404, "learner_not_found");
    expect(await deposit("supt2", ID.alice, 100), 404, "learner_not_found");
    expect(await api("ls1")("POST", `${ACCT(ID.alice)}/deposits`, { amountCents: 100 }, false), 403);
    assert.equal(expect(await read("supt1", ID.alice), 200).balanceCents, 100);
  });

  it("scopes account search and keeps transaction notes off family responses", async () => {
    assert.ok(expect(await api("pa")("GET", "/api/family/children"), 200).some(s => s.id === ID.alice));
    const path = `/api/meal-service/account-learners?q=Alice&schoolId=${ID.s1}`;
    for (const name of ["ls1", "p1", "vp1", "supt1", "itAdmin"])
      assert.deepEqual(expect(await api(name)("GET", path), 200).map(s => s.id), [ID.alice]);
    for (const name of ["p2", "ls2", "pa", "t1"]) expect(await api(name)("GET", path), 403);
    assert.deepEqual(expect(await api("supt2")("GET", path), 200), []);
    const post = (name, action, fields) => api(name)("POST", `${ACCT(ID.alice)}/${action}`, { amountCents: 50, ...fields });
    expect(await post("ls1", "deposits", { reason: "Wrong field" }), 400);
    expect(await post("itAdmin", "corrections", { note: "Wrong field" }), 400);
    expect(await post("ls1", "deposits", { note: "Receipt 1" }), 201);
    expect(await post("itAdmin", "corrections", { reason: "Wrong amount" }), 201);
    for (const reason of [" ", null, 1, "x".repeat(201)]) expect(await post("itAdmin", "corrections", { reason }), 400);
    await rejects("pa", "SELECT note FROM meal_account_entries", [], "42501");
    await rejects("ls1", "SELECT note FROM meal_account_entries", [], "42501");
    assert.deepEqual((await admin.query("SELECT note FROM meal_account_entries ORDER BY kind")).rows,
      [{ note: "Wrong amount" }, { note: "Receipt 1" }]);
    assert.ok(expect(await read("pa", ID.alice), 200).entries.every(e => !("note" in e) && !("reason" in e)));
  });

  it("strict amounts", async () => {
    for (const amountCents of [0, -1, 100001, 1.5, "100", null, undefined]) expect(await deposit("ls1", ID.alice, amountCents), 400, "invalid_deposit");
    for (const amountCents of [0, 100001, -100001, 2.5, "5"]) expect(await correct("supt1", ID.alice, amountCents), 400, "invalid_correction");
    expect(await api("ls1")("POST", `${ACCT(ID.alice)}/deposits`, { amountCents: 100, kind: "charge" }), 400, "invalid_deposit");
    expect(await deposit("ls1", "nope", 100), 400, "invalid_student_id");
    assert.equal((await owner.query("SELECT count(*)::int AS n FROM meal_account_entries")).rows[0].n, 0);
  });

  it("a meal that takes the balance below zero tells the learner's parents once, in neutral words", async () => {
    await price("lunch", "paid", 325); await price("breakfast", "paid", 100); await price("snack", "paid", 800);
    await price("lunch", "free", 0); await category(ID.bob, "free");
    // A court order blocks the teacher-parent (tp) from Alice's records: no notice for them.
    await owner.query(`INSERT INTO student_custody_restrictions(district_id, school_id, student_id, restricted_user_id, kind, basis, set_by)
        VALUES($1, $2, $3, $4, 'court_order', 'Test order', $5)`, [ID.d1, ID.s1, ID.alice, USERS.tp[0], USERS.p1[0]]);
    const since = (await admin.query("SELECT clock_timestamp() AS t")).rows[0].t;
    const notices = async () => (await admin.query(`SELECT recipient_user_id, channel, title, body FROM notification_outbox
        WHERE kind='meal_account' AND created_at >= $1 ORDER BY created_at`, [since])).rows;
    const lunch = expect(await serve("ls1", ID.alice), 201);
    let sent = await notices();
    assert.deepEqual([...new Set(sent.map(n => n.recipient_user_id))], [USERS.pa[0]], "the unblocked parent only: not the pupil, not a blocked parent, not another family");
    for (const n of sent) assert.ok(!/Alice|\$|\d|free|reduced|paid/i.test(`${n.title} ${n.body ?? ""}`), `neutral words: ${n.title} ${n.body}`);
    const inApp = sent.filter(n => n.channel === "in_app");
    assert.deepEqual(inApp.map(n => [n.title, n.body]), [["Meal account", "Please check your child's meal account in EduOS."]]);
    expect(await serve("ls1", ID.alice, "breakfast"), 201);
    assert.equal((await notices()).length, sent.length, "already below zero: no second notice");
    expect(await deposit("ls1", ID.alice, 1000), 201);
    expect(await serve("ls1", ID.alice, "snack"), 201);
    assert.equal((await notices()).filter(n => n.channel === "in_app").length, 2, "back above zero, then below again: a new notice");
    expect(await serve("ls1", ID.bob), 201);
    assert.ok((await notices()).every(n => n.recipient_user_id !== USERS.pb[0]), "a free meal never takes a balance below zero");
    // Only the lunch worker who served the meal, at their school, learns who to tell.
    for (const name of ["ls2", "t1", "p1", "pa", "supt1"])
      assert.equal((await asRuntime(name, "SELECT * FROM eduos_meal_balance_notice($1)", [lunch.id])).rowCount, 0, name);
  });

  it("direct SQL as the runtime role: only deposits and corrections, by the caller, never edited or deleted", async () => {
    const ins = (kind, amount, by, student = ID.alice, school = ID.s1, meal = null) => [
      "INSERT INTO meal_account_entries(district_id, school_id, student_id, kind, amount_cents, meal_record_id, recorded_by) VALUES($1,$2,$3,$4,$5,$6,$7)",
      [ID.d1, school, student, kind, amount, meal, by]];
    assert.equal((await asRuntime("ls1", ...ins("deposit", 100, CUSTOM.ls1[0]))).rowCount, 1);
    assert.equal((await asRuntime("itAdmin", ...ins("correction", -100, CUSTOM.itAdmin[0]))).rowCount, 1);
    await rejects("ls1", ...ins("deposit", 100, USERS.supt1[0]), ["42501", "23514"]);
    await rejects("ls1", ...ins("correction", 100, CUSTOM.ls1[0]), "42501");
    await rejects("ls1", ...ins("deposit", 100, CUSTOM.ls1[0], ID.carol, ID.s1), "23514");
    await rejects("ls2", ...ins("deposit", 100, CUSTOM.ls2[0]), ["42501", "23514"]); // the guard runs first and cannot see the learner
    for (const name of ["p1", "t1", "pa", "chief"]) await rejects(name, ...ins("deposit", 100, actor(name).userId), ["42501", "23514"]);
    await rejects("itAdmin", ...ins("deposit", 0, CUSTOM.itAdmin[0]), "23514");

    const meal = expect(await serve("ls1", ID.alice), 201);
    await rejects("ls1", ...ins("charge", -1, CUSTOM.ls1[0], ID.alice, ID.s1, meal.id), ["42501", "23514"]);
    await rejects("itAdmin", ...ins("charge_void", 325, CUSTOM.itAdmin[0], ID.alice, ID.s1, meal.id), ["42501", "23514"]);
    const charge = (await owner.query("SELECT id FROM meal_account_entries WHERE meal_record_id=$1", [meal.id])).rows[0].id;
    await rejects("itAdmin", "UPDATE meal_account_entries SET amount_cents=0 WHERE id=$1", [charge], "42501");
    await rejects("itAdmin", "DELETE FROM meal_account_entries WHERE id=$1", [charge], "42501");
    for (const name of ["t1", "chief", "ls2", "p2", "pb"])
      assert.equal((await asRuntime(name, "SELECT id FROM meal_account_entries")).rowCount, 0, `${name} reads nothing`);
    for (const name of ["ls1", "p1", "pa", "pu"])
      assert.equal((await asRuntime(name, "SELECT id FROM meal_account_entries WHERE id=$1", [charge])).rowCount, 1, name);
    // A second void of the same meal can't charge back twice (one charge back per meal).
    await assert.rejects(owner.query("INSERT INTO meal_account_entries(district_id, school_id, student_id, kind, amount_cents, meal_record_id, recorded_by) SELECT district_id, school_id, student_id, 'charge', 0, meal_record_id, recorded_by FROM meal_account_entries WHERE id=$1", [charge]), e => e.code === "23505");
  });
});
