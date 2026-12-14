// FIN-05 slice 3: the Payables tab, the as-of date and the per-currency aging
// report. The server scopes rows; this checks the screen keeps currencies apart
// and that only school and district leaders get the tab.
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
const helperSrc = app.slice(app.indexOf("const PAYABLES_BUCKETS"), app.indexOf("VIEWS.payables ="));
const { payablesCurrencies, validPayablesAsOf, PAYABLES_TRUNCATED_NOTE } = runInNewContext(
  `${helperSrc}\n;({ payablesCurrencies, validPayablesAsOf, PAYABLES_TRUNCATED_NOTE })`, {});
const viewSrc = app.slice(app.indexOf("VIEWS.payables ="), app.indexOf("VIEWS.transport ="));

it("principal, vice principal and superintendent get the Payables tab; other roles do not", () => {
  for (const role of ["principal", "superintendent"]) {
    assert.ok(tabLine(role), `${role} has a tab list`);
    assert.match(tabLine(role), /\["payables", "Payables", "ledger"\]/, role);
  }
  const vp = tabsFor();
  assert.deepEqual(vp.slice(0, ROLE_TABS.vice_principal.length), ROLE_TABS.vice_principal);
  assert.deepEqual(vp.slice(ROLE_TABS.vice_principal.length), ROLE_TABS.principal);
  assert.ok(vp.some(t => t[0] === "payables"), "vice principal sees principal payables tab");
  for (const role of ["teacher", "pupil", "parent", "nurse", "it_admin"]) {
    assert.doesNotMatch(tabLine(role) || "", /"payables"/, `${role} must not get the tab`);
  }
});

it("the as-of date is blank or a real calendar day", () => {
  assert.equal(validPayablesAsOf(""), true, "blank means the district's today");
  assert.equal(validPayablesAsOf("2026-12-31"), true);
  for (const bad of ["2026-13-01", "2026-02-30", "not-a-date", "20261231", "2026-1-1"]) {
    assert.equal(validPayablesAsOf(bad), false, bad);
  }
});

it("totals keep every currency apart and use all four buckets", () => {
  const rows = Array.from(payablesCurrencies({
    USD: { currentCents: 4200, days31To60Cents: 2000, days61To90Cents: 2000, over90Cents: 1000, totalCents: 9200, invoiceCount: 9 },
    EUR: { currentCents: 500, days31To60Cents: 0, days61To90Cents: 0, over90Cents: 0, totalCents: 500, invoiceCount: 1 }
  }), r => ({ currency: r.currency, totalCents: r.totalCents, invoiceCount: r.invoiceCount,
    buckets: Array.from(r.buckets, b => ({ label: b.label, cents: b.cents })) }));
  assert.deepEqual(rows.map(r => r.currency), ["EUR", "USD"]);
  assert.deepEqual(rows[1].buckets.map(b => b.label), ["Current (0–30 days)", "31–60 days", "61–90 days", "Over 90 days"]);
  assert.deepEqual(rows[1].buckets.map(b => b.cents), [4200, 2000, 2000, 1000]);
  assert.equal(rows[1].totalCents, 9200);
  assert.equal(rows[1].invoiceCount, 9);
  assert.equal(payablesCurrencies(undefined).length, 0);
  assert.equal(PAYABLES_TRUNCATED_NOTE, "Showing the first 200; download the CSV for all");
});

it("the screen reads the aging report, names the cap, and exports the same as-of date", () => {
  assert.match(viewSrc, /\/api\/finance\/accounts-payable\/aging/);
  assert.match(viewSrc, /invoicesTruncated/);
  assert.match(viewSrc, /PAYABLES_TRUNCATED_NOTE/);
  assert.match(viewSrc, /aging\.csv\?asOf=\$\{encodeURIComponent\(d\.asOf\)\}/);
  assert.match(viewSrc, /"Download CSV"/);
  assert.match(viewSrc, /"As of date"/);
  assert.match(viewSrc, /e\.status === 403/);
});
