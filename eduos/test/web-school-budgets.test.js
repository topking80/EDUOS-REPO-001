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
const helpers = runInNewContext(`${helperSrc}\n;({ BUDGET_STATUS, BUDGET_ERR, budgetErr, validBudgetYear, budgetMoney, budgetState, omitNulls, budgetAvailability })`, { encodeURIComponent, money });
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
  // decision shown only to district approver on submitted
  assert.match(viewSrc, /if \(!canDecide \|\| detail\.status !== "submitted"\) return null/);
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
  const fakeApi = { get: async path => { calls.push(path); return { data: { budgetLineId: path.split("/").pop(), amountCents: 100, committedCents: 40, remainingCents: 60 } }; } };
  // run in context where api exists
  const fn = runInNewContext(`(${helpers.budgetAvailability.toString()})`, { api: fakeApi, encodeURIComponent });
  const lines = Array.from({ length: 65 }, (_, i) => ({ id: `l${i}` }));
  const out = await fn("b1", lines);
  assert.equal(calls.length, 60);
  assert.equal(out.get("l0").remainingCents, 60);
  assert.equal(out.has("l64"), false);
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
