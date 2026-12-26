// FIN-04: a purchase request encumbers one approved school budget line, and
// slice 2 requires that link before a school purchase order is issued.
// Verified against PostgreSQL as the non-owner runtime role and through the
// authenticated API, including a concurrent link race that must not overspend.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
describe("FIN-04 purchase budget lines", { skip }, () => {
  let db, idp, server, admin, runtime, env, s = {}, budget, line = {}, vendor;
  const P1 = "a0000000-0000-4000-8000-000000000003";
  const as = name => client(server.base, s[name]);
  const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.body)); return r.body.data; };
  const runtimeAs = async (districtId, userId, role, schoolId, fn) => {
    await runtime.query("BEGIN");
    try {
      await runtime.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true),set_config('app.membership_role',$3,true)",
        [districtId, userId, role, schoolId]);
      return await fn();
    } finally { await runtime.query("ROLLBACK"); }
  };
  const R = "/api/purchasing/requests", B = "/api/finance/school-budgets", F = "/api/finance/controls",
    V = "/api/purchasing/vendors";
  const payload = (amountCents, idempotencyKey) => ({ schoolId: ID.s1, title: "Budgeted classroom purchase",
    justification: "Consumable supplies for the classroom.", amountCents, currency: "USD", idempotencyKey });
  const newRequest = async (amountCents, key) => ok(await as("p1")("POST", R, payload(amountCents, key)), 201);
  const link = async (who, requestId, budgetLineId) =>
    as(who)("POST", `${R}/${requestId}/budget-line`, { budgetLineId });
  const availability = async (budgetLineId) =>
    ok(await as("p1")("GET", `${B}/${budget.id}/lines/${budgetLineId}/availability`));
  const addLine = async (lineNo, amountCents) =>
    ok(await as("p1")("POST", `${B}/${budget.id}/lines`, { lineNo, category: "instruction",
      description: `Line ${lineNo}`, amountCents }), 201);
  // Slice-2 fixtures: a request with a selected vendor, its captured quote and
  // its approved FIN-13 action, so a purchase order can be attempted.
  const newVendorRequest = async (amountCents, key) => ok(await as("p1")("POST", R,
    { schoolId: ID.s1, title: `Budgeted order ${key}`, vendorId: vendor.id,
      justification: "Approved purchase that needs an encumbered budget line.",
      amountCents, currency: "USD", idempotencyKey: key }), 201);
  const quote = async (request, tag) => ok(await as("p1")("POST", `${R}/${request.id}/quote`,
    { lineItems: [{ description: `Goods ${tag}`, quantity: 1, unitPriceCents: request.amountCents }] }), 201);
  const approve = async request =>
    ok(await as("supt1")("POST", `${F}/${request.financialControlId}/decision`, { approve: true }));
  const issue = (who, request, idempotencyKey) =>
    as(who)("POST", `${R}/${request.id}/purchase-order`, { idempotencyKey });

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    runtime = new pg.Client(db.appUrl); await runtime.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const who of ["supt1", "supt1b", "p1", "p2", "vp1", "t1", "pa", "pu", "supt2"]) s[who] = await login(server.base, idp, who);

    budget = ok(await as("p1")("POST", B, { schoolId: ID.s1, fiscalYear: "2025-26" }), 201);
    line.one = await addLine(1, 100000);
    line.two = await addLine(2, 50000);
    line.three = await addLine(3, 100000);
    line.four = await addLine(4, 100000);
    line.five = await addLine(5, 100000);
    line.six = await addLine(6, 100000);
    line.seven = await addLine(7, 100000);
    line.eight = await addLine(8, 100000);
    line.nine = await addLine(9, 100000);
    line.ten = await addLine(10, 100000);
    line.eleven = await addLine(11, 100000);
    line.twelve = await addLine(12, 100000);
    ok(await as("p1")("POST", `${B}/${budget.id}/submit`, {}));
    ok(await as("supt1")("POST", `${B}/${budget.id}/decision`, { approve: true }));
    vendor = ok(await as("p1")("POST", V, { name: "FIN-04 Slice 2 Vendor" }), 201);
  });
  after(async () => {
    await server?.stop(); await runtime?.end(); await admin?.end(); await idp?.close(); await db?.drop();
  });

  it("links a submitted request to an approved same-school line within the remaining amount", async () => {
    const big = await newRequest(60000, "fin04-link-within-000001");
    const linked = ok(await link("p1", big.id, line.one.id), 201);
    assert.equal(linked.requestId, big.id);
    assert.equal(linked.budgetLineId, line.one.id);
    assert.equal(linked.linkedBy, "a0000000-0000-4000-8000-000000000003");

    assert.deepEqual(await availability(line.one.id),
      { budgetLineId: line.one.id, amountCents: 100000, committedCents: 60000, remainingCents: 40000 });
    assert.equal((await link("p1", big.id, line.two.id)).status, 409, "a request links to one budget line only");

    const rest = await newRequest(40000, "fin04-link-within-000002");
    ok(await link("p1", rest.id, line.one.id), 201);
    assert.deepEqual(await availability(line.one.id),
      { budgetLineId: line.one.id, amountCents: 100000, committedCents: 100000, remainingCents: 0 });
  });

  it("refuses a purchase larger than the remaining line, through the API and direct SQL", async () => {
    const tooBig = await newRequest(60000, "fin04-over-remaining-0001");
    assert.equal((await link("p1", tooBig.id, line.two.id)).status, 409,
      "60000 exceeds the 50000 line");

    await runtimeAs(ID.d1, "a0000000-0000-4000-8000-000000000003", "principal", ID.s1, async () => {
      await assert.rejects(runtime.query("SELECT eduos_purchase_budget_link($1,$2)", [tooBig.id, line.two.id]),
        e => e.code === "23514", "direct SQL refuses the over-budget link");
    });
    assert.equal((await availability(line.two.id)).remainingCents, 50000, "the refused link encumbers nothing");
  });

  it("serializes concurrent links so the line cannot be overspent", async () => {
    const a = await newRequest(60000, "fin04-concurrent-link-0001");
    const b = await newRequest(60000, "fin04-concurrent-link-0002");
    const results = await Promise.all([link("p1", a.id, line.three.id), link("p1", b.id, line.three.id)]);
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409],
      `one 60000 link wins the 100000 line and the other is refused: ${JSON.stringify(results.map(r => [r.status, r.body]))}`);
    assert.deepEqual(await availability(line.three.id),
      { budgetLineId: line.three.id, amountCents: 100000, committedCents: 60000, remainingCents: 40000 });
  });

  it("keeps an approved purchase against its line and still refuses an over-remaining link", async () => {
    const encumbered = await newRequest(40000, "fin04-approved-committed-001");
    ok(await link("p1", encumbered.id, line.five.id), 201);
    assert.equal((await availability(line.five.id)).committedCents, 40000);

    ok(await as("supt1")("POST", `${F}/${encumbered.financialControlId}/decision`, { approve: true }));
    assert.deepEqual(await availability(line.five.id),
      { budgetLineId: line.five.id, amountCents: 100000, committedCents: 40000, remainingCents: 60000 },
      "an approved purchase still counts against the line");

    const tooBig = await newRequest(70000, "fin04-approved-committed-002");
    assert.equal((await link("p1", tooBig.id, line.five.id)).status, 409,
      "70000 exceeds the 60000 remaining after approval");
    assert.equal((await availability(line.five.id)).remainingCents, 60000);
  });

  it("refuses a raw insert into budget links from the runtime role", async () => {
    const request = await newRequest(10000, "fin04-raw-insert-000001");
    await runtimeAs(ID.d1, "a0000000-0000-4000-8000-000000000003", "principal", ID.s1, async () => {
      await assert.rejects(runtime.query(
        "INSERT INTO purchase_request_budget_lines (district_id, request_id, budget_line_id, linked_by) VALUES ($1,$2,$3,$4)",
        [ID.d1, request.id, line.five.id, "a0000000-0000-4000-8000-000000000003"]),
      e => e.code === "42501", "the runtime role cannot insert a link directly");
    });
  });

  it("refuses non-initiators, another school, another district, parents and pupils", async () => {
    const request = await newRequest(10000, "fin04-role-negatives-0001");
    assert.equal((await link("supt1", request.id, line.four.id)).status, 403, "a finance peer is not the initiator");
    assert.equal((await link("vp1", request.id, line.four.id)).status, 403, "a same-school vice principal is not the initiator");
    assert.equal((await link("p2", request.id, line.four.id)).status, 403, "another school cannot link");
    assert.equal((await link("supt2", request.id, line.four.id)).status, 403, "another district cannot link");
    for (const who of ["t1", "pa", "pu"]) {
      assert.equal((await link(who, request.id, line.four.id)).status, 403, `${who} has no purchasing role`);
    }

    for (const [userId, role, school, district] of [
      ["a0000000-0000-4000-8000-000000000001", "superintendent", "", ID.d1],
      ["a0000000-0000-4000-8000-000000000004", "principal", ID.s2, ID.d1],
      ["a0000000-0000-4000-8000-000000000008", "superintendent", "", ID.d2],
      ["a0000000-0000-4000-8000-000000000006", "parent", ID.s1, ID.d1],
      ["a0000000-0000-4000-8000-000000000007", "pupil", ID.s1, ID.d1]
    ]) {
      await runtimeAs(district, userId, role, school, async () => {
        await assert.rejects(runtime.query("SELECT eduos_purchase_budget_link($1,$2)", [request.id, line.four.id]),
          e => e.code === "42501", "direct SQL refuses a caller who is not the initiator");
      });
    }
    assert.equal((await availability(line.four.id)).remainingCents, 100000, "nothing was encumbered");

    // A district superintendent may initiate a school-level request, so only the
    // same-school rule stops it encumbering another school's approved line.
    const s2budget = ok(await as("p2")("POST", B, { schoolId: ID.s2, fiscalYear: "2025-26" }), 201);
    const s2line = ok(await as("p2")("POST", `${B}/${s2budget.id}/lines`,
      { lineNo: 1, category: "instruction", description: "S2 line", amountCents: 100000 }), 201);
    ok(await as("p2")("POST", `${B}/${s2budget.id}/submit`, {}));
    ok(await as("supt1")("POST", `${B}/${s2budget.id}/decision`, { approve: true }));
    const cross = ok(await as("supt1")("POST", R, payload(10000, "fin04-cross-school-000001")), 201);
    assert.equal((await link("supt1", cross.id, s2line.id)).status, 403, "a request cannot use another school's budget line");
    const districtWide = ok(await as("supt1")("POST", R, { ...payload(10000, "fin04-district-request-01"), schoolId: undefined }), 201);
    assert.equal(districtWide.schoolId, null, "the request is district-level");
    assert.equal((await link("supt1", districtWide.id, line.four.id)).status, 403, "a district-level request is refused");
  });

  it("shows the linked budget line on the request read to its school and district only", async () => {
    const request = await newRequest(10000, "fin04-read-linked-000001");
    const unlinked = await newRequest(10000, "fin04-read-unlinked-0001");
    ok(await link("p1", request.id, line.twelve.id), 201);
    const expected = { id: line.twelve.id, lineNo: 12, category: "instruction", amountCents: 100000 };
    for (const who of ["p1", "vp1", "supt1"]) {
      assert.deepEqual(ok(await as(who)("GET", `${R}/${request.id}`)).budgetLine, expected, `${who} sees the linked line`);
      const listed = ok(await as(who)("GET", R));
      assert.deepEqual(listed.find(r => r.id === request.id)?.budgetLine, expected, `${who} sees it in the list`);
      assert.equal("budgetLine" in listed.find(r => r.id === unlinked.id), false, "an unlinked request has none");
    }
    for (const who of ["p2", "supt2"]) {
      assert.equal((await as(who)("GET", `${R}/${request.id}`)).status, 404, `${who} cannot read the request`);
      const listed = ok(await as(who)("GET", R));
      assert.equal(listed.some(r => r.id === request.id || r.budgetLine?.id === line.twelve.id), false,
        `${who} sees neither the request nor its line`);
    }
    for (const who of ["t1", "pa", "pu"]) {
      assert.equal((await as(who)("GET", `${R}/${request.id}`)).status, 403, `${who} has no purchasing role`);
      assert.equal((await as(who)("GET", R)).status, 403, `${who} gets no list`);
    }
  });

  it("refuses line availability to a same-school teacher and parent and to another school's principal", async () => {
    const url = `${B}/${budget.id}/lines/${line.four.id}/availability`;
    assert.equal((await as("t1")("GET", url)).status, 403, "a same-school teacher is not a budget reader");
    assert.equal((await as("pa")("GET", url)).status, 403, "a same-school parent is not a budget reader");
    assert.equal((await as("p2")("GET", url)).status, 404, "another school's principal cannot see the line");
  });

  it("refuses a line on an unapproved budget and a request whose action can no longer be linked", async () => {
    const draft = ok(await as("p1")("POST", B, { schoolId: ID.s1, fiscalYear: "2030-31" }), 201);
    const draftLine = ok(await as("p1")("POST", `${B}/${draft.id}/lines`,
      { lineNo: 1, category: "instruction", description: "Draft line", amountCents: 100000 }), 201);
    const forDraft = await newRequest(10000, "fin04-unapproved-budget-0001");
    assert.equal((await link("p1", forDraft.id, draftLine.id)).status, 403, "a draft budget is not approved");

    // Slice 2 opens the link window to 'approved' so a legacy request is not
    // stranded; a decided-against action is still closed.
    const decided = await newRequest(10000, "fin04-action-not-submitted-01");
    ok(await as("supt1")("POST", `${F}/${decided.financialControlId}/decision`,
      { approve: false, reason: "Purchase withdrawn" }));
    assert.equal((await link("p1", decided.id, line.four.id)).status, 403, "the action was rejected");
  });

  it("frees a rejected purchase's amount and keeps every link immutable", async () => {
    const rejected = await newRequest(60000, "fin04-reject-frees-000001");
    ok(await link("p1", rejected.id, line.six.id), 201);
    assert.equal((await availability(line.six.id)).committedCents, 60000);

    ok(await as("supt1")("POST", `${F}/${rejected.financialControlId}/decision`,
      { approve: false, reason: "Purchase withdrawn" }));
    assert.equal((await availability(line.six.id)).committedCents, 0, "a rejected request frees its amount");

    const replacement = await newRequest(90000, "fin04-reject-frees-000002");
    ok(await link("p1", replacement.id, line.six.id), 201);
    assert.equal((await availability(line.six.id)).remainingCents, 10000);

    const rls = (await admin.query(
      "SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname='purchase_request_budget_lines' AND relkind='r'")).rows;
    assert.equal(rls.length, 1); assert.equal(rls[0].relrowsecurity, true); assert.equal(rls[0].relforcerowsecurity, true);

    await assert.rejects(runtime.query("UPDATE purchase_request_budget_lines SET budget_line_id=$2 WHERE request_id=$1",
      [rejected.id, line.four.id]), e => e.code === "42501");
    await assert.rejects(runtime.query("DELETE FROM purchase_request_budget_lines WHERE request_id=$1", [rejected.id]),
      e => e.code === "42501");
    await assert.rejects(admin.query("UPDATE purchase_request_budget_lines SET budget_line_id=$2 WHERE request_id=$1",
      [rejected.id, line.four.id]), e => e.code === "23514");
    await assert.rejects(admin.query("DELETE FROM purchase_request_budget_lines WHERE request_id=$1", [rejected.id]),
      e => e.code === "23514");
  });

  it("refuses a school purchase order without a budget line, then issues it once linked", async () => {
    const request = await newVendorRequest(20000, "fin04s2-po-unlinked-00001");
    const captured = await quote(request, "unlinked");
    await approve(request);

    const refused = await issue("p1", request, "fin04s2-po-unlinked-key01");
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal(refused.body.error, "purchase_order_requires_budget_line");

    await runtimeAs(ID.d1, P1, "principal", ID.s1, async () => {
      await assert.rejects(runtime.query(`INSERT INTO purchase_orders
        (district_id,request_id,quote_id,financial_control_id,vendor_id,order_number,currency,total_cents,idempotency_key)
        VALUES ($1,$2,$3,$4,$5,'pending',$6,$7,$8)`,
        [ID.d1, request.id, captured.id, request.financialControlId, vendor.id,
          request.currency, request.amountCents, "fin04s2-po-direct-key001"]),
      e => e.code === "23514", "direct SQL refuses a school order without a budget line");
    });

    ok(await link("p1", request.id, line.seven.id), 201);
    const order = ok(await issue("p1", request, "fin04s2-po-unlinked-key02"), 201);
    assert.match(order.orderNumber, /^PO-[A-F0-9]{12}$/);
    assert.equal(order.requestId, request.id);
    assert.equal(order.quoteId, captured.id);
    assert.equal(order.totalCents, 20000);
  });

  it("issues a district-level purchase order without a budget line", async () => {
    const request = ok(await as("supt1")("POST", R, { schoolId: undefined, title: "District-wide purchase",
      vendorId: vendor.id, justification: "District purchase with no school budget to encumber.",
      amountCents: 15000, currency: "USD", idempotencyKey: "fin04s2-district-po-0001" }), 201);
    assert.equal(request.schoolId, null, "the request is district-level");
    const captured = ok(await as("supt1")("POST", `${R}/${request.id}/quote`,
      { lineItems: [{ description: "District goods", quantity: 1, unitPriceCents: 15000 }] }), 201);
    ok(await as("supt1b")("POST", `${F}/${request.financialControlId}/decision`, { approve: true }));
    const order = ok(await as("supt1")("POST", `${R}/${request.id}/purchase-order`,
      { idempotencyKey: "fin04s2-district-po-key01" }), 201);
    assert.match(order.orderNumber, /^PO-[A-F0-9]{12}$/);
    assert.equal(order.quoteId, captured.id);
    assert.equal((await link("supt1", request.id, line.eight.id)).status, 403,
      "a district-level request cannot encumber a school line");
  });

  it("links an approved request that has no order yet and then issues it", async () => {
    const request = await newVendorRequest(25000, "fin04s2-approved-link-0001");
    const captured = await quote(request, "approved-link");
    await approve(request);
    assert.equal((await issue("p1", request, "fin04s2-approved-link-key1")).status, 409,
      "an approved request still needs its budget line");
    ok(await link("p1", request.id, line.nine.id), 201);
    const order = ok(await issue("p1", request, "fin04s2-approved-link-key2"), 201);
    assert.equal(order.quoteId, captured.id);
    assert.equal(order.totalCents, 25000);
  });

  it("refuses a budget link once the purchase order exists", async () => {
    // A school request that already has an order but no link is the shape that
    // existed before db/323, so the order is written with the guard switched off.
    const legacy = await newVendorRequest(30000, "fin04s2-legacy-po-000001");
    const legacyQuote = await quote(legacy, "legacy");
    await approve(legacy);
    await admin.query("ALTER TABLE purchase_orders DISABLE TRIGGER purchase_orders_guard");
    try {
      await admin.query(`INSERT INTO purchase_orders
        (district_id,request_id,quote_id,financial_control_id,vendor_id,order_number,currency,total_cents,idempotency_key,issued_by)
        VALUES ($1,$2,$3,$4,$5,'PO-0123456789AB',$6,$7,$8,$9)`,
        [ID.d1, legacy.id, legacyQuote.id, legacy.financialControlId, vendor.id,
          legacy.currency, legacy.amountCents, "fin04s2-legacy-po-key001", P1]);
    } finally {
      await admin.query("ALTER TABLE purchase_orders ENABLE TRIGGER purchase_orders_guard");
    }

    assert.equal((await link("p1", legacy.id, line.ten.id)).status, 409,
      "a request that already has an order is never linked");
    await runtimeAs(ID.d1, P1, "principal", ID.s1, async () => {
      await assert.rejects(runtime.query("SELECT eduos_purchase_budget_link($1,$2)", [legacy.id, line.ten.id]),
        e => e.code === "23514", "direct SQL refuses a link once the order exists");
    });
    assert.equal((await availability(line.ten.id)).remainingCents, 100000, "nothing was encumbered");
  });

  it("still enforces the remaining line when linking an approved request", async () => {
    const first = await newVendorRequest(60000, "fin04s2-approved-ceiling-01");
    await approve(first);
    ok(await link("p1", first.id, line.eleven.id), 201);
    assert.deepEqual(await availability(line.eleven.id),
      { budgetLineId: line.eleven.id, amountCents: 100000, committedCents: 60000, remainingCents: 40000 });

    const second = await newVendorRequest(70000, "fin04s2-approved-ceiling-02");
    await approve(second);
    assert.equal((await link("p1", second.id, line.eleven.id)).status, 409,
      "70000 exceeds the 40000 still available after the approved link");
    assert.equal((await availability(line.eleven.id)).remainingCents, 40000,
      "the refused link encumbers nothing");
  });
});
