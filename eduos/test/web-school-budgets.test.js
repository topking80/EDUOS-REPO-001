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
const helpers = runInNewContext(`${helperSrc}\n;({ BUDGET_STATUS, BUDGET_ERR, budgetErr, validBudgetYear, budgetMoney, budgetUse, budgetState, omitNulls, budgetAvailability, BUDGET_AVAILABILITY_LIMIT })`, { encodeURIComponent, money });
const viewSrc = app.slice(app.indexOf("VIEWS.budgets ="), app.indexOf("VIEWS.payables ="));

// A minimal DOM for rendering the budgets view in more than one test.
const budgetViewHarness = ({ state, api, reasonForm = () => {}, go = async () => {}, toasts = [] }) => {
  const nodesById = new Map();
  const h = (tag, attrs = {}, ...kids) => {
    const node = { tag, attrs, kids: kids.flat(Infinity), className: attrs.class || "", hidden: !!attrs.hidden,
      value: attrs.value ?? "", textContent: attrs.text ?? "",
      replaceChildren(...ns){ this.kids = ns.flat(Infinity); }, querySelector(sel){ return walkFind(this, n => sel === "input" ? n.tag === "input" : false); },
      focus(){ node.focused = true; } };
    if (attrs.id) nodesById.set(attrs.id, node);
    if (typeof attrs.onclick === "function") node.onclick = attrs.onclick;
    if (typeof attrs.onsubmit === "function") node.onsubmit = attrs.onsubmit;
    return node;
  };
  const walkFind = (n, pred) => { if (!n || typeof n !== "object") return null; if (pred(n)) return n; for (const k of (n.kids||[])) { const r = walkFind(k, pred); if (r) return r; } return null; };
  const walkAll = (n, pred, out=[]) => { if (!n || typeof n !== "object") return out; if (pred(n)) out.push(n); for (const k of (n.kids||[])) walkAll(k, pred, out); return out; };
  const document = { getElementById: id => nodesById.get(id) || null };
  const chip = (tone, label) => ({ tag: "chip", tone, label });
  const stat = (v, label) => ({ tag: "stat", v, label });
  const empty = t => ({ tag: "empty", t });
  const ctx = runInNewContext(`(state, api, h, toast, go, ask, reasonForm, tabsFor, VIEWS, money, encodeURIComponent, safe, MutationObserver, document, chip, stat, empty) => { ${helperSrc}\n${viewSrc}\nreturn { VIEWS, budgetCache, loadBudgetsData }; }`,
    { MutationObserver: class { constructor(fn){ this.fn=fn; } observe(){} }, document });
  const env = ctx(state, api, h, msg => toasts.push(msg), go, async () => true, reasonForm, () => [["budgets"]], {}, c => String(c), encodeURIComponent, async p => { try { return await p; } catch { return null; } }, class { constructor(fn){ this.fn=fn; } observe(){} }, document, chip, stat, empty);
  return { env, toasts, h, walkFind, walkAll };
};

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
  assert.equal(helpers.BUDGET_AVAILABILITY_LIMIT, 5);
  assert.equal(calls.length, helpers.BUDGET_AVAILABILITY_LIMIT);
  assert.equal(out.size, helpers.BUDGET_AVAILABILITY_LIMIT);
  assert.equal(out.get("l0").remainingCents, 60);
  assert.equal(out.has("l5"), false);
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
  const ctx = runInNewContext(`${helperSrc}\n;({ loadBudgetsData, budgetApplyLine, budgetCache, budgetAvailabilityNote, BUDGET_AVAILABILITY_LIMIT })`,
    { api: fakeApi, safe: async p => p, encodeURIComponent, money });
  const open = options => ctx.loadBudgetsData({ role: "superintendent", schoolId: null, fiscalYear: "", ...options });
  const data = await open({ budgetId: "b1" });
  assert.ok(calls.length <= 10, `opening a 60-line budget made ${calls.length} requests`);
  assert.equal(calls.length, 1 + 1 + ctx.BUDGET_AVAILABILITY_LIMIT + 1);
  assert.equal(data.availability.size, ctx.BUDGET_AVAILABILITY_LIMIT);
  assert.equal(data.availability.has("l5"), false);
  assert.match(ctx.budgetAvailabilityNote(lines), /first 5 lines/);
  assert.equal(ctx.budgetAvailabilityNote(lines.slice(0, 5)), null);

  const afterOpen = calls.length;
  await open({ budgetId: "b1" });
  assert.equal(calls.length, afterOpen, "a plain re-render reuses the cached list, detail and availability");

  ctx.budgetApplyLine("b1", { ...lines[3], amountCents: 12000 }, false);
  ctx.budgetCache.availability.delete("b1:l3");
  await open({ budgetId: "b1" });
  const editCalls = calls.length - afterOpen;
  assert.ok(editCalls <= 1, `save and re-render made ${editCalls} requests`);
  assert.deepEqual(calls.slice(afterOpen), [
    "/api/finance/school-budgets/b1/lines/l3/availability"
  ]);
});

it("opening three distinct 20-line budgets stays under the shared 60/min bucket", async () => {
  const calls = [];
  const linesFor = id => Array.from({ length: 20 }, (_, i) => ({ id: `${id}l${i}`, lineNo: i + 1, category: "Supplies", description: "Item", amountCents: 10000 }));
  const fakeApi = { get: async path => {
    calls.push(path);
    if (path === "/api/finance/school-budgets") return { data: ["b1", "b2", "b3"].map(id => ({ id, schoolId: "s1", fiscalYear: "2026-27", status: "draft", lineCount: 20, totalCents: 200000 })) };
    const m = /^\/api\/finance\/school-budgets\/(b[123])$/.exec(path);
    if (m) return { data: { id: m[1], schoolId: "s1", fiscalYear: "2026-27", status: "draft", lineCount: 20, totalCents: 200000, lines: linesFor(m[1]) } };
    if (/\/availability$/.test(path)) return { data: { budgetLineId: path.split("/").slice(-2, -1)[0], amountCents: 10000, committedCents: 0, remainingCents: 10000 } };
    if (path === "/api/schools") return { data: [{ id: "s1", name: "Maple", status: "active" }, { id: "s2", name: "Closed", status: "inactive" }] };
    throw new Error(`unexpected ${path}`);
  } };
  const ctx = runInNewContext(`${helperSrc}\n;({ loadBudgetsData, budgetCache, BUDGET_AVAILABILITY_LIMIT })`,
    { api: fakeApi, safe: async p => p, encodeURIComponent, money });
  for (const budgetId of ["b1", "b2", "b3"]) {
    const data = await ctx.loadBudgetsData({ role: "superintendent", schoolId: null, fiscalYear: "", budgetId });
    assert.equal(data.availability.size, ctx.BUDGET_AVAILABILITY_LIMIT, budgetId);
    assert.equal(data.availabilityFailed, false, budgetId);
  }
  assert.ok(calls.length < 60, `three 20-line budgets made ${calls.length} requests`);
  // Inactive schools stay in the list only to name historical budgets.
  assert.ok(await ctx.loadBudgetsData({ role: "superintendent", schoolId: null, fiscalYear: "" }).then(d => d.schools.some(s => s.id === "s2")), "inactive school kept for naming");
});

it("a failed availability answer is not cached, so a later render retries", async () => {
  const line = { id: "l1", lineNo: 1, category: "Supplies", description: "Paper", amountCents: 1000 };
  let fail = true;
  const fakeApi = { get: async path => {
    if (path === "/api/finance/school-budgets") return { data: [{ id: "b1", schoolId: "s1", fiscalYear: "2026-27", status: "draft", lineCount: 1, totalCents: 1000 }] };
    if (path === "/api/finance/school-budgets/b1") return { data: { id: "b1", schoolId: "s1", fiscalYear: "2026-27", status: "draft", lineCount: 1, totalCents: 1000, lines: [line] } };
    if (/\/availability$/.test(path)) { if (fail) throw new Error("429"); return { data: { budgetLineId: "l1", amountCents: 1000, committedCents: 400, remainingCents: 600 } }; }
    throw new Error(`unexpected ${path}`);
  } };
  const ctx = runInNewContext(`${helperSrc}\n;({ loadBudgetsData, budgetCache })`, { api: fakeApi, safe: async p => p, encodeURIComponent, money });
  const open = () => ctx.loadBudgetsData({ role: "principal", schoolId: "s1", fiscalYear: "", budgetId: "b1" });
  const first = await open();
  assert.equal(first.availabilityFailed, true);
  assert.equal(ctx.budgetCache.availability.has("b1:l1"), false, "a failed answer is not cached");
  fail = false;
  const second = await open();
  assert.equal(second.availabilityFailed, false, "the next render retries instead of showing the cached error");
  assert.equal(second.availability.get("l1").remainingCents, 600);
});

it("a failed schools request is not cached, so the next render retries and names the school", async () => {
  let fail = true, schoolGets = 0;
  const api = { get: async path => {
    if (path === "/api/finance/school-budgets") return { data: [{ id: "b1", schoolId: "s1", fiscalYear: "2026-27", status: "draft", lineCount: 0, totalCents: 0 }] };
    if (path === "/api/schools") { schoolGets++; if (fail) throw Object.assign(new Error("down"), { status: 503 }); return { data: [{ id: "s1", name: "Maple", status: "active" }] }; }
    throw new Error(`unexpected ${path}`);
  } };
  // safe() returns null on a non-401 failure, like the real helper.
  const safe = async (p, fallback = null) => { try { return await p; } catch (e) { if (e.status === 401) throw e; return fallback; } };
  const ctx = runInNewContext(`${helperSrc}\n;({ loadBudgetsData, budgetCache })`, { api, safe, encodeURIComponent, money });
  const open = () => ctx.loadBudgetsData({ role: "superintendent", schoolId: null, fiscalYear: "", budgetId: null });
  const first = await open();
  assert.equal(first.schools, null, "a failed read is not cached as an empty list");
  assert.equal(ctx.budgetCache.schools, null);
  fail = false;
  const second = await open();
  assert.equal(schoolGets, 2, "the failed request is retried on the next render");
  assert.equal(second.schools.find(s => s.id === "s1")?.name, "Maple");
});

it("availability requests are issued in parallel within the cap", async () => {
  let active = 0, maxActive = 0;
  const fakeApi = { get: async () => { active++; maxActive = Math.max(maxActive, active); await new Promise(r => setTimeout(r, 5)); active--; return { data: {} }; } };
  const fn = runInNewContext(`(${helpers.budgetAvailability.toString()})`, { api: fakeApi, encodeURIComponent, BUDGET_AVAILABILITY_LIMIT: helpers.BUDGET_AVAILABILITY_LIMIT });
  await fn("b1", Array.from({ length: 5 }, (_, i) => ({ id: `l${i}` })));
  assert.equal(maxActive, 5);
});

it("entering Budgets from another view forgets the cached list and detail, but in-view re-renders keep them", async () => {
  let lists = 0, details = 0;
  const api = { get: async path => {
    if (path === "/api/finance/school-budgets") { lists++; return { data: [{ id: "b1", schoolId: "s1", fiscalYear: "2026-27", status: "draft", lineCount: 1, totalCents: 1000 }] }; }
    if (path === "/api/finance/school-budgets/b1") { details++; return { data: { id: "b1", schoolId: "s1", fiscalYear: "2026-27", status: "draft", lineCount: 0, totalCents: 0, lines: [] } }; }
    if (/\/availability$/.test(path)) return { data: {} };
    throw new Error(`unexpected ${path}`);
  } };
  const state = { me: { role: "principal", schoolId: "s1", userId: "u1" }, budgetsYear: "", budgetId: "b1", prevTab: "overview" };
  const { env, walkFind } = budgetViewHarness({ state, api });
  const view = await env.VIEWS.budgets();
  assert.equal(lists, 1); assert.equal(details, 1);
  assert.ok(walkFind({ kids: view }, n => n.tag === "button" && (n.kids || []).includes("Add a line first")), "an empty budget cannot be submitted");
  assert.ok(!walkFind({ kids: view }, n => n.tag === "button" && (n.kids || []).includes("Submit budget")), "an empty budget shows no submit label");
  await env.VIEWS.budgets();
  assert.equal(lists, 2, "a genuine entry refetches the list");
  assert.equal(details, 2, "a genuine entry refetches the detail");
  state.prevTab = "budgets";
  await env.VIEWS.budgets();
  assert.equal(lists, 2, "an in-view re-render keeps the list");
  assert.equal(details, 2, "an in-view re-render keeps the detail");
});

it("re-entering Budgets from another view refetches availability; an in-view re-render keeps it", async () => {
  let availables = 0;
  const line = { id: "l1", lineNo: 1, category: "Supplies", description: "Paper", amountCents: 1000, createdBy: "u1", createdAt: "2026-01-01" };
  const api = { get: async path => {
    if (path === "/api/finance/school-budgets") return { data: [{ id: "b1", schoolId: "s1", fiscalYear: "2026-27", status: "draft", lineCount: 1, totalCents: 1000 }] };
    if (path === "/api/finance/school-budgets/b1") return { data: { id: "b1", schoolId: "s1", fiscalYear: "2026-27", status: "draft", lineCount: 1, totalCents: 1000, lines: [line] } };
    if (/\/availability$/.test(path)) { availables++; return { data: { budgetLineId: "l1", amountCents: 1000, committedCents: 0, remainingCents: 1000 } }; }
    throw new Error(`unexpected ${path}`);
  } };
  const state = { me: { role: "principal", schoolId: "s1", userId: "u1" }, budgetsYear: "", budgetId: "b1", prevTab: "overview" };
  const { env } = budgetViewHarness({ state, api });
  await env.VIEWS.budgets();
  assert.equal(availables, 1, "the first entry fetches availability");
  await env.VIEWS.budgets();
  assert.equal(availables, 2, "a genuine re-entry refetches availability");
  state.prevTab = "budgets";
  await env.VIEWS.budgets();
  assert.equal(availables, 2, "an in-view re-render keeps availability");
});

it("a failed Return for changes shows the failure in a toast after the card is replaced", async () => {
  const detail = { id: "b1", schoolId: "s1", fiscalYear: "2026-27", status: "submitted", lineCount: 0, totalCents: 0, lines: [], preparedBy: "u3", submittedBy: "u3" };
  const api = {
    get: async path => {
      if (path === "/api/finance/school-budgets") return { data: [{ id: "b1", schoolId: "s1", fiscalYear: "2026-27", status: "submitted", lineCount: 0, totalCents: 0 }] };
      if (path === "/api/finance/school-budgets/b1") return { data: detail };
      if (path === "/api/schools") return { data: [{ id: "s1", name: "Maple", status: "active" }] };
      throw new Error(`unexpected ${path}`);
    },
    post: async () => { throw Object.assign(new Error("nope"), { body: { error: "school_budget_conflict" } }); }
  };
  const state = { me: { role: "superintendent", schoolId: null, userId: "u9" }, budgetsYear: "", budgetId: "b1", prevTab: "budgets" };
  let reasonPromise;
  const reasonForm = (slot, label, onReason) => { reasonPromise = onReason("Too high"); };
  const { env, walkFind, toasts } = budgetViewHarness({ state, api, reasonForm });
  const view = await env.VIEWS.budgets();
  const returnBtn = walkFind({ kids: view }, n => n.tag === "button" && (n.kids || []).includes("Return for changes"));
  assert.ok(returnBtn, "return button rendered");
  returnBtn.onclick();
  await reasonPromise;
  assert.ok(toasts.some(t => t === "This budget changed or can't be changed in its current state."), `decision failure toast missing: ${JSON.stringify(toasts)}`);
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

it("a line save whose follow-up refresh fails with 429 keeps the saved view and shows a toast (no error page)", async () => {
  const toasts = [];
  const lines = [{ id: "l1", lineNo: 1, category: "Supplies", description: "Paper", amountCents: 1000, createdBy: "u1", createdAt: "2026-01-01" }];
  const detail = { id: "b1", schoolId: "s1", fiscalYear: "2026-27", status: "draft", lineCount: 1, totalCents: 1000, lines, preparedBy: "u1", submittedBy: null };
  let detailGets = 0, listGets = 0, failList = false;
  const api = {
    get: async path => {
      if (path === "/api/finance/school-budgets") { listGets++; if (failList) throw Object.assign(new Error("rate"), { status: 429 }); return { data: [{ id: "b1", schoolId: "s1", fiscalYear: "2026-27", status: "draft", lineCount: 1, totalCents: 1000 }] }; }
      if (path === "/api/finance/school-budgets/b1") { detailGets++; if (detailGets > 1) throw Object.assign(new Error("rate"), { status: 429 }); return { data: JSON.parse(JSON.stringify(detail)) }; }
      if (/\/availability$/.test(path)) return { data: { budgetLineId: path.split("/").slice(-2, -1)[0], amountCents: 1000, committedCents: 0, remainingCents: 1000 } };
      throw new Error(`unexpected ${path}`);
    },
    patch: async () => { failList = true; return { data: { id: "l1", lineNo: 1, category: "Supplies", description: "Paper plus", amountCents: 2000, createdBy: "u1", createdAt: "2026-01-01" } }; },
    post: async () => ({ data: {} }), del: async () => ({})
  };
  const state = { me: { role: "principal", schoolId: "s1", userId: "u1" }, budgetsYear: "", budgetId: "b1" };
  const nodesById = new Map();
  const h = (tag, attrs = {}, ...kids) => {
    const node = { tag, attrs, kids: kids.flat(Infinity), className: attrs.class || "", hidden: !!attrs.hidden,
      value: attrs.value ?? "", textContent: attrs.text ?? "",
      replaceChildren(...ns){ this.kids = ns.flat(Infinity); }, querySelector(sel){ return walkFind(this, n => sel === "input" ? n.tag === "input" : false); },
      focus(){ node.focused = true; } };
    if (attrs.id) nodesById.set(attrs.id, node);
    if (typeof attrs.onclick === "function") node.onclick = attrs.onclick;
    if (typeof attrs.onsubmit === "function") node.onsubmit = attrs.onsubmit;
    return node;
  };
  const walkFind = (n, pred) => { if (!n || typeof n !== "object") return null; if (pred(n)) return n; for (const k of (n.kids||[])) { const r = walkFind(k, pred); if (r) return r; } return null; };
  const walkAll = (n, pred, out=[]) => { if (!n || typeof n !== "object") return out; if (pred(n)) out.push(n); for (const k of (n.kids||[])) walkAll(k, pred, out); return out; };
  const main = { children: [], replaceChildren(...ns){ this.children = ns.flat(Infinity).filter(Boolean); }, querySelector(sel){ return walkFind({ kids: this.children }, n => n.tag === "h2"); }, setAttribute(){}, removeAttribute(){}, focus(){ this.focused = true; } };
  const document = { getElementById: id => id === "main" ? main : (nodesById.get(id) || null), title: "" };
  const $main = () => document.getElementById("main");
  const familyBar = () => ({ tag: "familyBar" });
  const districtAlertBanner = () => ({ tag: "districtAlertBanner" });
  const window = { scrollTo(){} };
  const chip = (tone, label) => ({ tag: "chip", tone, label });
  const stat = (v, label) => ({ tag: "stat", v, label });
  const empty = t => ({ tag: "empty", t });
  const ctx = runInNewContext(`(state, api, h, toast, go, ask, reasonForm, tabsFor, VIEWS, money, encodeURIComponent, safe, MutationObserver, document, chip, stat, empty) => { ${helperSrc}\n${viewSrc}\nreturn { VIEWS, budgetCache, loadBudgetsData }; }`,
    { MutationObserver: class { constructor(fn){ this.fn=fn; } observe(){} }, document, $main, familyBar, districtAlertBanner, window });
  const go = async () => { throw Object.assign(new Error("rate"), { status: 429 }); };
  const env = ctx(state, api, h, msg => toasts.push(msg), go, async () => true, () => {}, () => [["budgets"]], {}, c => String(c), encodeURIComponent, async p => { try { return await p; } catch { return null; } }, class { constructor(fn){ this.fn=fn; } observe(){} }, document, chip, stat, empty);
  const view = await env.VIEWS.budgets();
  // find Edit button and click it to mount the form
  const editBtn = walkFind({ kids: view }, n => n.tag === "button" && n.attrs && n.attrs.onclick && (n.kids||[]).includes("Edit"));
  assert.ok(editBtn, "edit button rendered");
  editBtn.onclick();
  // find the mounted form and submit it
  const form = walkFind({ kids: view }, n => n.tag === "form" && typeof n.onsubmit === "function" && walkFind(n, m => m.tag === "button" && (m.kids||[]).includes("Save line")));
  assert.ok(form, "edit form mounted");
  // set values on inputs inside the form
  for (const inp of walkAll(form, n => n.tag === "input")) {
    if (inp.attrs.id?.startsWith("bl-cat-")) inp.value = "Supplies";
    if (inp.attrs.id?.startsWith("bl-desc-")) inp.value = "Paper plus";
    if (inp.attrs.id?.startsWith("bl-amt-")) inp.value = "20.00";
  }
  // Another session changed the list, so the post-save refresh must refetch it.
  env.budgetCache.list = null; env.budgetCache.listKey = null;
  await form.onsubmit({ preventDefault(){} });
  assert.equal(listGets, 2, "the post-save refresh really requested the list and got the 429");
  assert.ok(toasts.some(t => /Saved\. Couldn't refresh; try again in a minute\./.test(t)), `refresh toast missing: ${JSON.stringify(toasts)}`);
  assert.ok(!toasts.some(t => /Something went wrong/i.test(t)), `error toast/page: ${JSON.stringify(toasts)}`);
  const cached = env.budgetCache.detail.get("b1");
  assert.ok(cached, "detail kept in cache");
  const line = (cached.lines || []).find(l => l.id === "l1");
  assert.ok(line, "saved line kept");
  assert.equal(line.amountCents, 2000);
});

it("a submit whose follow-up refresh fails with 429 keeps the saved view and shows the toast (no error page)", async () => {
  const toasts = [];
  const detail = { id: "b1", schoolId: "s1", fiscalYear: "2026-27", status: "draft", lineCount: 1, totalCents: 1000, lines: [{ id:"l1", lineNo:1, category:"Supplies", description:"Paper", amountCents:1000, createdBy:"u1", createdAt:"2026-01-01"}], preparedBy: "u1", submittedBy: null };
  let listGets = 0, failList = false;
  const api = {
    get: async path => {
      if (path === "/api/finance/school-budgets") { listGets++; if (failList) throw Object.assign(new Error("rate"), { status: 429 }); return { data: [{ id: "b1", schoolId: "s1", fiscalYear: "2026-27", status: "draft", lineCount: 1, totalCents: 1000 }] }; }
      if (path === "/api/finance/school-budgets/b1") return { data: JSON.parse(JSON.stringify(detail)) };
      if (/\/availability$/.test(path)) return { data: { budgetLineId: "l1", amountCents: 1000, committedCents: 0, remainingCents: 1000 } };
      throw new Error(`unexpected ${path}`);
    },
    post: async (path) => {
      if (path.endsWith("/submit")) { failList = true; return { data: { ...detail, status: "submitted", submittedBy: "u1", submittedAt: "2026-01-02" } }; }
      return { data: {} };
    },
    patch: async () => ({ data: {} }), del: async () => ({})
  };
  const state = { me: { role: "principal", schoolId: "s1", userId: "u1" }, budgetsYear: "", budgetId: "b1" };
  const nodesById = new Map();
  const h = (tag, attrs = {}, ...kids) => {
    const node = { tag, attrs, kids: kids.flat(Infinity), className: attrs.class || "", hidden: !!attrs.hidden,
      value: attrs.value ?? "", textContent: attrs.text ?? "",
      replaceChildren(...ns){ this.kids = ns.flat(Infinity); }, querySelector(){ return null; }, focus(){} };
    if (attrs.id) nodesById.set(attrs.id, node);
    if (typeof attrs.onclick === "function") node.onclick = attrs.onclick;
    if (typeof attrs.onsubmit === "function") node.onsubmit = attrs.onsubmit;
    return node;
  };
  const walkFind = (n, pred) => { if (!n || typeof n !== "object") return null; if (pred(n)) return n; for (const k of (n.kids||[])) { const r = walkFind(k, pred); if (r) return r; } return null; };
  const hasText = (n, t) => { if (!n || typeof n !== "object") return false; if (typeof n === "string") return n.includes(t); if (n.textContent === t) return true; return (n.kids||[]).some(k => hasText(k, t)); };
  const main = { children: [], replaceChildren(...ns){ this.children = ns.flat(Infinity).filter(Boolean); }, querySelector(sel){ return walkFind({ kids: this.children }, n => n.tag === "h2"); }, setAttribute(){}, removeAttribute(){}, focus(){ this.focused = true; } };
  const document = { getElementById: id => id === "main" ? main : (nodesById.get(id) || null), title: "" };
  const $main = () => document.getElementById("main");
  const familyBar = () => ({ tag: "familyBar" });
  const districtAlertBanner = () => ({ tag: "districtAlertBanner" });
  const window = { scrollTo(){} };
  const chip = (tone, label) => ({ tag: "chip", tone, label });
  const stat = (v, label) => ({ tag: "stat", v, label });
  const empty = t => ({ tag: "empty", t });
  const ctx = runInNewContext(`(state, api, h, toast, go, ask, reasonForm, tabsFor, VIEWS, money, encodeURIComponent, safe, MutationObserver, document, chip, stat, empty) => { ${helperSrc}\n${viewSrc}\nreturn { VIEWS, budgetCache, loadBudgetsData }; }`,
    { MutationObserver: class { constructor(fn){ this.fn=fn; } observe(){} }, document, $main, familyBar, districtAlertBanner, window });
  const go = async () => { throw Object.assign(new Error("rate"), { status: 429 }); };
  const env = ctx(state, api, h, msg => toasts.push(msg), go, async () => true, () => {}, () => [["budgets"]], {}, c => String(c), encodeURIComponent, async p => { try { return await p; } catch { return null; } }, class { constructor(fn){ this.fn=fn; } observe(){} }, document, chip, stat, empty);
  const view = await env.VIEWS.budgets();
  const submitBtn = walkFind({ kids: view }, n => n.tag === "button" && (n.kids||[]).includes("Submit budget"));
  assert.ok(submitBtn, "submit button rendered");
  // Another session changed the list, so the post-submit refresh must refetch it.
  env.budgetCache.list = null; env.budgetCache.listKey = null;
  await submitBtn.onclick();
  assert.equal(listGets, 2, "the post-submit refresh really requested the list and got the 429");
  assert.ok(toasts.some(t => /Saved\. Couldn't refresh; try again in a minute\./.test(t)), `refresh toast missing: ${JSON.stringify(toasts)}`);
  assert.ok(!hasText({ kids: view }, "Something went wrong"), "error page shown");
  const cached = env.budgetCache.detail.get("b1");
  assert.equal(cached.status, "submitted");
});

it("availability failure renders distinct text, not an em dash", () => {
  assert.match(viewSrc, /Couldn't load/);
  assert.match(helperSrc, /error:\s*true/);
  // the render must use the distinct failure text for availability errors
  assert.match(viewSrc, /avFailed\s*\?\s*"Couldn't load"/);
  // must not render the old bare em dash for the failed case on those cells
  // (the "—" remains only as the no-data case)
  assert.match(viewSrc, /avFailed \? "Couldn't load" : av \? budgetMoney\(av\.committedCents\) : "—"/);
});

it("a saved-line refresh that lands after the user leaves Budgets does not replace the new screen", async () => {
  const toasts = [];
  const lines = [{ id: "l1", lineNo: 1, category: "Supplies", description: "Paper", amountCents: 1000, createdBy: "u1", createdAt: "2026-01-01" }];
  const detail = { id: "b1", schoolId: "s1", fiscalYear: "2026-27", status: "draft", lineCount: 1, totalCents: 1000, lines, preparedBy: "u1", submittedBy: null };
  let leaving = false, replaceCalls = 0;
  const api = {
    get: async path => {
      if (path === "/api/finance/school-budgets") return { data: [{ id: "b1", schoolId: "s1", fiscalYear: "2026-27", status: "draft", lineCount: 1, totalCents: 1000 }] };
      if (path === "/api/finance/school-budgets/b1") return { data: JSON.parse(JSON.stringify(detail)) };
      if (/\/availability$/.test(path)) {
        // The refetch is in flight when the user opens Payables.
        if (leaving) state.tab = "payables";
        return { data: { budgetLineId: "l1", amountCents: 1000, committedCents: 0, remainingCents: 1000 } };
      }
      throw new Error(`unexpected ${path}`);
    },
    patch: async () => ({ data: { ...lines[0], description: "Paper plus", amountCents: 2000 } }),
    post: async () => ({ data: {} }), del: async () => ({})
  };
  const state = { me: { role: "principal", schoolId: "s1", userId: "u1" }, budgetsYear: "", budgetId: "b1", prevTab: "budgets", tab: "budgets" };
  const nodesById = new Map();
  const h = (tag, attrs = {}, ...kids) => {
    const node = { tag, attrs, kids: kids.flat(Infinity), className: attrs.class || "", hidden: !!attrs.hidden,
      value: attrs.value ?? "", textContent: attrs.text ?? "",
      replaceChildren(...ns){ this.kids = ns.flat(Infinity); }, querySelector(sel){ return walkFind(this, n => sel === "input" ? n.tag === "input" : false); },
      focus(){ node.focused = true; } };
    if (attrs.id) nodesById.set(attrs.id, node);
    if (typeof attrs.onclick === "function") node.onclick = attrs.onclick;
    if (typeof attrs.onsubmit === "function") node.onsubmit = attrs.onsubmit;
    return node;
  };
  const walkFind = (n, pred) => { if (!n || typeof n !== "object") return null; if (pred(n)) return n; for (const k of (n.kids||[])) { const r = walkFind(k, pred); if (r) return r; } return null; };
  const walkAll = (n, pred, out=[]) => { if (!n || typeof n !== "object") return out; if (pred(n)) out.push(n); for (const k of (n.kids||[])) walkAll(k, pred, out); return out; };
  const main = { children: [], replaceChildren(...ns){ replaceCalls++; this.children = ns.flat(Infinity).filter(Boolean); }, querySelector(){ return null; }, setAttribute(){}, removeAttribute(){}, focus(){} };
  const document = { getElementById: id => id === "main" ? main : (nodesById.get(id) || null), title: "" };
  const $main = () => document.getElementById("main");
  const familyBar = () => ({ tag: "familyBar" });
  const districtAlertBanner = () => ({ tag: "districtAlertBanner" });
  const window = { scrollTo(){} };
  const chip = (tone, label) => ({ tag: "chip", tone, label });
  const stat = (v, label) => ({ tag: "stat", v, label });
  const empty = t => ({ tag: "empty", t });
  const ctx = runInNewContext(`(state, api, h, toast, go, ask, reasonForm, tabsFor, VIEWS, money, encodeURIComponent, safe, MutationObserver, document, $main, familyBar, districtAlertBanner, window, chip, stat, empty) => { ${helperSrc}\n${viewSrc}\nreturn { VIEWS, budgetCache }; }`,
    { MutationObserver: class { constructor(fn){ this.fn=fn; } observe(){} }, document, $main, familyBar, districtAlertBanner, window });
  const env = ctx(state, api, h, msg => toasts.push(msg), async () => {}, async () => true, () => {}, () => [["budgets"]], {}, c => String(c), encodeURIComponent, async p => { try { return await p; } catch { return null; } }, class { constructor(fn){ this.fn=fn; } observe(){} }, document, $main, familyBar, districtAlertBanner, window, chip, stat, empty);
  const view = await env.VIEWS.budgets();
  const editBtn = walkFind({ kids: view }, n => n.tag === "button" && n.attrs && n.attrs.onclick && (n.kids||[]).includes("Edit"));
  assert.ok(editBtn, "edit button rendered");
  editBtn.onclick();
  const form = walkFind({ kids: view }, n => n.tag === "form" && typeof n.onsubmit === "function" && walkFind(n, m => m.tag === "button" && (m.kids||[]).includes("Save line")));
  assert.ok(form, "edit form mounted");
  for (const inp of walkAll(form, n => n.tag === "input")) {
    if (inp.attrs.id?.startsWith("bl-cat-")) inp.value = "Supplies";
    if (inp.attrs.id?.startsWith("bl-desc-")) inp.value = "Paper plus";
    if (inp.attrs.id?.startsWith("bl-amt-")) inp.value = "20.00";
  }
  leaving = true;
  await form.onsubmit({ preventDefault(){} });
  assert.equal(state.tab, "payables", "the save landed after the user switched tabs");
  assert.equal(replaceCalls, 0, "the late refresh must not replace the Payables screen");
  assert.ok(!toasts.includes("Line saved."), `the saved toast must stay on Budgets: ${JSON.stringify(toasts)}`);
});

it("OPS-15: only a district superintendent gets the district report, read from its data envelope", async () => {
  const school = { schoolId: "s1", schoolName: "Lincoln", budgetedCents: 125050, committedCents: 0, invoicedCents: 0,
    remainingCents: 125050, budgetStatusCounts: { draft: 0, submitted: 0, approved: 1, returned: 0 } };
  const render = async me => {
    const asked = [];
    const api = { get: async path => { asked.push(path); return path.includes("district-budget-report")
      ? { data: { fiscalYear: "2026-27", schools: [school], districtTotal: school } } : { data: [] }; } };
    const { env, walkAll } = budgetViewHarness({ state: { me, budgetsYear: "2026-27", budgetId: null, prevTab: "budgets" }, api });
    const view = await env.VIEWS.budgets();
    const text = walkAll({ kids: view }, () => true).flatMap(n => (n.kids || []).filter(k => typeof k === "string"));
    return { asked: asked.filter(p => p.includes("district-budget-report")), text };
  };
  const district = await render({ role: "superintendent", schoolId: null, userId: "u1" });
  assert.deepEqual(district.asked, ["/api/finance/district-budget-report?fiscalYear=2026-27"]);
  for (const cell of ["Lincoln", "125050", "1 approved", "District total"])
    assert.ok(district.text.some(t => t.includes(cell)), `${cell} in ${JSON.stringify(district.text)}`);
  for (const me of [{ role: "principal", schoolId: "s1", userId: "u2" }, { role: "superintendent", schoolId: "s1", userId: "u3" }])
    assert.deepEqual((await render(me)).asked, [], `${me.role} of one school must not ask`);
});

it("OPS-15: budget against spending gives the share used and flags over budget in plain words", () => {
  const use = (budgetedCents, committedCents) => ({ ...helpers.budgetUse({ budgetedCents, committedCents }) });
  assert.deepEqual(use(100000, 40000), { used: "40%", check: "Within budget", over: false });
  assert.deepEqual(use(100000, 99999), { used: "99%", check: "Within budget", over: false }, "never rounds up to full");
  assert.deepEqual(use(100000, 100000), { used: "100%", check: "Within budget", over: false });
  assert.deepEqual(use(100000, 100001), { used: "100%", check: "Over budget by $0.01", over: true });
  assert.deepEqual(use(100000, 250000), { used: "250%", check: "Over budget by $1500.00", over: true });
  assert.deepEqual(use(100000, 1), { used: "Less than 1%", check: "Within budget", over: false });
  assert.deepEqual(use(0, 0), { used: "No approved budget", check: "No approved budget", over: false });
  assert.deepEqual(use(0, 500), { used: "No approved budget", check: "Over budget by $5.00", over: true });
});

it("OPS-15: the district report shows used, the budget check and how many schools are over", async () => {
  const row = (schoolId, schoolName, budgetedCents, committedCents) => ({ schoolId, schoolName, budgetedCents, committedCents,
    invoicedCents: 0, remainingCents: budgetedCents - committedCents, budgetStatusCounts: { draft: 0, submitted: 0, approved: 1, returned: 0 } });
  const schools = [row("s1", "Lincoln", 100000, 40000), row("s2", "Maple", 50000, 60000)];
  const api = { get: async path => path.includes("district-budget-report")
    ? { data: { fiscalYear: "2026-27", schools, districtTotal: row(null, null, 150000, 100000) } } : { data: [] } };
  const { env, walkAll } = budgetViewHarness({ state: { me: { role: "superintendent", schoolId: null, userId: "u1" }, budgetsYear: "2026-27", budgetId: null, prevTab: "budgets" }, api });
  const view = await env.VIEWS.budgets();
  const nodes = walkAll({ kids: view }, () => true);
  const text = nodes.flatMap(n => (n.kids || []).filter(k => typeof k === "string"));
  for (const cell of ["Used", "Budget check", "40%", "Within budget", "120%", "66%", "1 school is over budget.", "Committed is purchases on approved budgets"])
    assert.ok(text.some(t => t === cell || (cell.length > 20 && t.startsWith(cell))), `${cell} in ${JSON.stringify(text)}`);
  assert.deepEqual(nodes.filter(n => n.tag === "chip" && n.tone === "absent").map(n => n.label), ["Over budget by 10000"], "the harness money() prints raw cents");
});
