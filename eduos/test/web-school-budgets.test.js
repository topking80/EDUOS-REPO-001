// FIN-02: the Budgets tab wiring and pure helpers. The API owns scope and
// state rules; this checks the screen gates by role/state and builds safe bodies.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const roleBlock = app.slice(app.indexOf("const ROLE_TABS"), app.indexOf("};", app.indexOf("const ROLE_TABS")));
const tabLine = role => roleBlock.split("\n").find(l => l.trimStart().startsWith(`${role}: [`));
const tabsSrc = app.slice(app.indexOf("const ROLE_TABS"), app.indexOf("};", app.indexOf("const ROLE_TABS")) + 2);
const tabsForSrc = app.slice(app.indexOf("const isVP ="), app.indexOf("const roleName ="));
const { tabsFor, ROLE_TABS } = runInNewContext(
  `${tabsSrc}\nconst state={me:{role:'principal',membershipRole:'vice_principal'}};\n${tabsForSrc}\n;({tabsFor,ROLE_TABS})`, {});
const helperSrc = app.slice(app.indexOf("const BUDGET_STATUS"), app.indexOf("VIEWS.budgets ="));
const money = (c, cur = "USD") => `${c < 0 ? "-" : ""}${cur === "USD" ? "$" : cur + " "}${(Math.abs(Number(c)) / 100).toFixed(2)}`;
const helpers = runInNewContext(`${helperSrc}\n;({ BUDGET_STATUS, BUDGET_ERR, budgetErr, validBudgetYear, budgetMoney, budgetState, omitNulls, budgetAvailability, BUDGET_AVAILABILITY_LIMIT })`, { encodeURIComponent, money });
const viewSrc = app.slice(app.indexOf("VIEWS.budgets ="), app.indexOf("VIEWS.payables ="));

it("principal, vice principal and superintendent get the Budgets tab; other roles do not", () => {
  for (const role of ["principal", "superintendent"]) {
    assert.ok(tabLine(role), `${role} has a tab list`);
    assert.match(tabLine(role), /\["budgets", "Budgets", "ledger"\]/, role);
  }
  const vp = tabsFor();
  assert.deepEqual(vp.slice(0, ROLE_TABS.vice_principal.length), ROLE_TABS.vice_principal);
  assert.deepEqual(vp.slice(ROLE_TABS.vice_principal.length), ROLE_TABS.principal);
  assert.ok(vp.some(t => t[0] === "budgets"), "vice principal sees principal budgets tab");
  for (const role of ["teacher", "pupil", "parent", "nurse", "it_admin"]) {
    assert.doesNotMatch(tabLine(role) || "", /"budgets"/, `${role} must not get the tab`);
  }
});

it("fiscal year validation accepts YYYY-YY and rejects bad values", () => {
  assert.equal(helpers.validBudgetYear("2026-27"), true);
  assert.equal(helpers.validBudgetYear("1999-00"), true);
  for (const bad of ["2026-28", "2026-2", "26-27", "202627", "abcd-ef", "", "2026-271"]) {
    assert.equal(helpers.validBudgetYear(bad), false, bad);
  }
});

it("state and role action gating follows the API lifecycle", () => {
  // principal/VP can edit draft and returned; not submitted/approved
  assert.match(viewSrc, /const editable = canEdit && \["draft", "returned"\]\.includes\(detail\.status\)/);
  // submit shown only to preparers (principal/VP) on draft/returned
  assert.match(viewSrc, /if \(!canEdit \|\| !\["draft", "returned"\]\.includes\(detail\.status\)\) return null;/);
  assert.match(viewSrc, /Submit budget/);
  // decision shown only to district approver on submitted, and not to the preparer/submitter
  assert.match(viewSrc, /if \(!canDecide \|\| detail\.status !== "submitted"\) return null/);
  assert.match(viewSrc, /\[detail\.preparedBy, detail\.submittedBy\]\.includes\(state\.me\?\.userId\)/);
  // canDecide requires superintendent with no schoolId
  assert.match(viewSrc, /const canDecide = isSupt && !schoolId/);
  // canEdit requires principal role
  assert.match(viewSrc, /const canEdit = isPrincipal/);
});

it("budget state text covers each status", () => {
  assert.match(helpers.budgetState("draft", "view"), /submit/i);
  assert.match(helpers.budgetState("submitted", "decide"), /approve/i);
  assert.match(helpers.budgetState("returned", "view"), /returned/i);
  assert.match(helpers.budgetState("approved", "view"), /can't be changed/i);
  // A superintendent viewing a draft must not be told to add lines or submit it.
  assert.doesNotMatch(helpers.budgetState("draft", "decide"), /add lines|submit/i);
  assert.doesNotMatch(helpers.budgetState("returned", "decide"), /add lines|submit/i);
});

it("body building omits null keys", () => {
  assert.deepEqual(JSON.stringify(helpers.omitNulls({ a: 1, b: null, c: undefined, d: "x" })), JSON.stringify({ a: 1, d: "x" }));
  assert.match(viewSrc, /omitNulls\(\{ schoolId, fiscalYear \}\)/);
  assert.match(viewSrc, /omitNulls\(\{ approve, reason: reason\.value\.trim\(\) \|\| null \}\)/);
  assert.doesNotMatch(viewSrc, /reason:\s*null\s*,?\s*\n\s*approve/);
});

it("maps every school-budget API error code the screen can receive", () => {
  const codes = [
    "school_budget_role_required", "school_budget_approver_required", "invalid_school_budget_query",
    "invalid_school_budget", "invalid_school_budget_line", "invalid_school_budget_submit",
    "invalid_school_budget_decision", "invalid_school_budget_request", "school_budget_not_found",
    "school_budget_line_not_found", "school_budget_forbidden", "school_budget_conflict", "invalid_id"
  ];
  for (const code of codes) assert.equal(typeof helpers.BUDGET_ERR[code], "string", code);
  assert.equal(helpers.budgetErr({ body: { error: "school_budget_conflict" } }, "fallback"), helpers.BUDGET_ERR.school_budget_conflict);
  assert.equal(helpers.budgetErr({ body: { error: "nope" } }, "fallback"), "fallback");
});

it("availability fetch is capped and per-line", async () => {
  const calls = [];
  const fakeApi = { get: async path => { calls.push(path); return { data: { budgetLineId: path.split("/").slice(-2, -1)[0], amountCents: 100, committedCents: 40, remainingCents: 60 } }; } };
  // run in context where api and the cap exist
  const fn = runInNewContext(`(${helpers.budgetAvailability.toString()})`, { api: fakeApi, encodeURIComponent, BUDGET_AVAILABILITY_LIMIT: helpers.BUDGET_AVAILABILITY_LIMIT });
  const lines = Array.from({ length: 65 }, (_, i) => ({ id: `l${i}` }));
  const out = await fn("b1", lines);
  assert.equal(helpers.BUDGET_AVAILABILITY_LIMIT, 20);
  assert.equal(calls.length, helpers.BUDGET_AVAILABILITY_LIMIT);
  assert.equal(out.size, helpers.BUDGET_AVAILABILITY_LIMIT);
  assert.equal(out.get("l0").remainingCents, 60);
  assert.equal(out.has("l20"), false);
  assert.equal(out.has("l64"), false);
});

it("opening and re-rendering a 60-line budget stays within the request cap and caches availability", async () => {
  const calls = [];
  const lines = Array.from({ length: 60 }, (_, i) => ({ id: `l${i}`, lineNo: i + 1, category: "Supplies", description: "Item", amountCents: 10000 }));
  const fakeApi = { get: async path => {
    calls.push(path);
    if (path === "/api/finance/school-budgets") return { data: [{ id: "b1", schoolId: "s1", fiscalYear: "2026-27", status: "draft", lineCount: 60, totalCents: 600000 }] };
    if (path === "/api/finance/school-budgets/b1") return { data: { id: "b1", schoolId: "s1", fiscalYear: "2026-27", status: "draft", lineCount: 60, totalCents: 600000, lines } };
    if (/\/availability$/.test(path)) return { data: { budgetLineId: path.split("/").slice(-2, -1)[0], amountCents: 10000, committedCents: 4000, remainingCents: 6000 } };
    if (path === "/api/schools") return { data: [{ id: "s1", name: "Maple", status: "active" }] };
    throw new Error(`unexpected ${path}`);
  } };
  const ctx = runInNewContext(`${helperSrc}\n;({ loadBudgetsData, budgetForgetLine, budgetAvailabilityNote, BUDGET_AVAILABILITY_LIMIT })`,
    { api: fakeApi, safe: async p => p, encodeURIComponent, money });
  const open = options => ctx.loadBudgetsData({ role: "superintendent", schoolId: null, fiscalYear: "", ...options });
  const data = await open({ budgetId: "b1" });
  assert.ok(calls.length <= 25, `opening a 60-line budget made ${calls.length} requests`);
  assert.equal(calls.length, 1 + 1 + ctx.BUDGET_AVAILABILITY_LIMIT + 1);
  assert.equal(data.availability.size, ctx.BUDGET_AVAILABILITY_LIMIT);
  assert.equal(data.availability.has("l20"), false);
  assert.match(ctx.budgetAvailabilityNote(lines), /first 20 lines/);
  assert.equal(ctx.budgetAvailabilityNote(lines.slice(0, 20)), null);

  const afterOpen = calls.length;
  await open({ budgetId: "b1" });
  assert.equal(calls.length, afterOpen, "a plain re-render reuses the cached list, detail and availability");

  ctx.budgetForgetLine("b1", "l3");
  await open({ budgetId: "b1" });
  const editCalls = calls.length - afterOpen;
  assert.ok(editCalls <= 10, `save and re-render made ${editCalls} requests`);
  assert.deepEqual(calls.slice(afterOpen).sort(), [
    "/api/finance/school-budgets",
    "/api/finance/school-budgets/b1",
    "/api/finance/school-budgets/b1/lines/l3/availability"
  ].sort());
});

it("load failures other than 403/404 reach go() instead of being swallowed", async () => {
  const makeView = status => {
    const state = { me: { role: "principal", schoolId: "s1", userId: "u1" }, budgetsYear: "", budgetId: null };
    const api = { get: async () => { throw Object.assign(new Error("load failed"), { status }); } };
    return runInNewContext(`${helperSrc}\n${viewSrc}\nVIEWS.budgets`, {
      state, api, safe: async p => p, encodeURIComponent, money: c => String(c),
      h: () => ({}), chip: () => ({}), stat: () => ({}), empty: () => ({}),
      toast: () => {}, go: () => {}, ask: async () => true, reasonForm: () => {}, tabsFor: () => [["me"]], VIEWS: {}
    });
  };
  // go() turns 401 into sign-in and shows retry/offline for the rest; the view must not hide them.
  await assert.rejects(makeView(401)(), e => e.status === 401);
  await assert.rejects(makeView(500)(), e => e.status === 500);
  // 403 is the one refusal the screen explains itself.
  assert.ok(Array.isArray(await makeView(403)()));
});

it("view uses idempotent-safe API calls and no browser dialogs/storage/camera", () => {
  assert.match(viewSrc, /\/api\/finance\/school-budgets/);
  assert.match(helperSrc, /\/availability/);
  assert.match(viewSrc, /reasonForm/);
  assert.match(viewSrc, /state\.budgetsYear/);
  assert.match(viewSrc, /state\.budgetId/);
  assert.doesNotMatch(viewSrc, /\bprompt\(|\bconfirm\(|\balert\(|localStorage|getUserMedia/);
  assert.doesNotMatch(viewSrc, /innerHTML/);
});
