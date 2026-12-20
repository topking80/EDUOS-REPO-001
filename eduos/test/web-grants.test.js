import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const slice = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));
const base = "/api/finance/grants";
const district = { role: "superintendent", userId: "u1" };
const principal = { role: "principal", schoolId: "s1", userId: "u2" };
const vp = { ...principal, membershipRole: "vice_principal" };

it("only school and district leaders inherit one Grants tab after Payables", () => {
  const state = {};
  const { tabsFor, roles } = runInNewContext(`${slice("const ROLE_TABS", "};")}};
    ${slice("const isVP =", "const roleName =")} ({ tabsFor, roles: Object.keys(ROLE_TABS) })`, { state });
  for (const role of roles) {
    state.me = role === "vice_principal" ? vp : { role };
    const ids = Array.from(tabsFor(), t => t[0]);
    const allowed = ["principal", "vice_principal", "superintendent"].includes(role);
    assert.equal(ids.filter(id => id === "grants").length, allowed ? 1 : 0, role);
    if (allowed) assert.equal(ids.indexOf("grants"), ids.indexOf("payables") + 1);
  }
});

async function screen(me, status = "draft", createdBy = "other") {
  const grant = { id: "g1", status, createdBy, remainingCents: 500, expenditures: [] };
  const state = { me, prevTab: "grants", grantId: "g1", grantsYear: "2026-27", grantsStatus: status };
  const gets = [], posts = [], forms = new Map();
  const h = (tag, attrs = {}, ...kids) => {
    if (tag === "form") forms.set(kids.at(-1).kids[0], attrs.onsubmit);
    return { tag, kids, focus() {} };
  };
  const api = {
    get: async url => { gets.push(url); return { data: url.startsWith(base + "?") ? [grant] : grant }; },
    post: async (url, body) => { posts.push([url, { ...body }]); return { data: grant }; }
  };
  const view = runInNewContext(`const VIEWS = {};
    ${slice("const validBudgetYear", "const budgetMoney")}
    ${slice("const grantBase =", "VIEWS.transport =")} VIEWS.grants`, {
    state, api, h, URLSearchParams, FormData: class { constructor(form) { return Object.entries(form.fields); } },
    empty: s => s, chip: () => "", money: String, go() {}, toast() {}, document: { getElementById() {} }
  });
  const content = JSON.stringify(await view());
  const submit = (label, fields = {}) => forms.get(label)({ preventDefault() {}, currentTarget: { fields, isConnected: true } });
  return { gets, posts, forms, content, submit };
}

it("draft writes trim text, omit blank options and scope principals to their school", async () => {
  const fields = { grantCode: " A ", title: "Arts", grantorName: "Fund", fiscalYear: "2026-27",
    startsOn: "2026-08-01", endsOn: "2027-06-30", awardedCents: "45.23", currency: "", notes: " ", reportingDueOn: "", schoolId: "" };
  for (const me of [principal, district]) {
    const s = await screen(me);
    await s.submit("Create draft", fields);
    assert.deepEqual(s.posts, [[base, { grantCode: "A", title: "Arts", grantorName: "Fund", fiscalYear: "2026-27",
      startsOn: fields.startsOn, endsOn: fields.endsOn, awardedCents: 4523, ...(me === principal ? { schoolId: "s1" } : {}) }]]);
  }
});

it("only an independent district approver can activate, and only district leaders close", async () => {
  const own = await screen(district, "draft", "u1");
  assert.match(own.content, /Another superintendent/);
  assert.ok(!own.forms.has("Activate grant"));
  for (const me of [principal, vp]) {
    assert.ok(!(await screen(me)).forms.has("Activate grant"));
    assert.ok(!(await screen(me, "active")).forms.has("Close grant"));
  }
  for (const [status, action, label] of [["draft", "activate", "Activate grant"], ["active", "close", "Close grant"]]) {
    const s = await screen(district, status);
    await s.submit(label);
    assert.deepEqual(s.posts, [[base + "/g1/" + action, {}]]);
  }
  for (const me of [{ ...district, schoolId: "s1" }, { role: "teacher" }]) assert.deepEqual((await screen(me)).gets, []);
});

it("vice principals can record only positive spending within the active balance", async () => {
  const s = await screen(vp, "active");
  assert.deepEqual(s.gets, [base + "?fiscal_year=2026-27&status=active", base + "/g1"]);
  assert.ok(!s.forms.has("Create draft"));
  for (const amountCents of ["0", "5.01", "5"]) {
    await s.submit("Record expenditure", { amountCents, category: "Art", purpose: "Paper", financialActionId: "" });
  }
  assert.deepEqual(s.posts, [[base + "/g1/expenditures", { amountCents: 500, category: "Art", purpose: "Paper" }]]);
  assert.ok(!(await screen(vp, "closed")).forms.has("Record expenditure"));
});
