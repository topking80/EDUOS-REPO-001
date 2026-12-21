// OPS-07 / FIN-04: the Purchasing tab. The server and FIN-13 decide who may do
// what; this checks only school and district leaders get the tab, amounts parse
// to whole cents, the request itself is never executed or reconciled here, and
// invoice payment steps hide what FIN-13 refuses and say no money moves.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const tabsSrc = app.slice(app.indexOf("const ROLE_TABS"), app.indexOf("};", app.indexOf("const ROLE_TABS")) + 2);
const tabsForSrc = app.slice(app.indexOf("const isVP ="), app.indexOf("const roleName ="));
const tabs = me => runInNewContext(`${tabsSrc}\nconst state={me:${JSON.stringify(me)}};\n${tabsForSrc}\n;tabsFor().map(t => t[0])`, {});
const viewSrc = app.slice(app.indexOf("const purchaseBase ="), app.indexOf("// TRN-02 (0.6)"));
const { purchaseCents } = runInNewContext(`${viewSrc.slice(0, viewSrc.indexOf("VIEWS.purchasing ="))}\n;({ purchaseCents })`, {});

it("principal, vice principal and superintendent get Purchasing; other roles do not", () => {
  for (const me of [{ role: "principal" }, { role: "superintendent" }, { role: "principal", membershipRole: "vice_principal" }])
    assert.ok(tabs(me).includes("purchasing"), JSON.stringify(me));
  for (const role of ["teacher", "pupil", "parent", "nurse", "counselor", "school_secretary", "it_admin", "chief_of_staff", "driver"])
    assert.ok(!tabs({ role }).includes("purchasing"), `${role} must not get the tab`);
});

it("amounts parse to whole cents, and nothing else does", () => {
  assert.equal(purchaseCents("125"), 12500);
  assert.equal(purchaseCents(" 40.5 "), 4050);
  assert.equal(purchaseCents("0.07"), 7);
  for (const bad of ["", "1.234", "-5", "1,000", "abc", "1e3"]) assert.equal(purchaseCents(bad), null, bad);
});

it("decisions go through FIN-13 and only invoice payments are marked paid or reconciled", () => {
  assert.match(viewSrc, /\$\{controlPath\}\/decision/);
  assert.match(viewSrc, /\$\{controlPath\}\/cancel/);
  assert.doesNotMatch(viewSrc, /\$\{controlPath\}\/(execution|reconciliation)/, "the purchase request itself is never executed here");
  // Invoice vendor payments: the recorder gets no approve, the recorder or approver no reconcile.
  const pay = viewSrc.slice(viewSrc.indexOf("const invoicePayment ="), viewSrc.indexOf("const invoiceCard ="));
  assert.match(pay, /send\("execution"/);
  assert.match(pay, /send\("reconciliation"/);
  assert.match(pay, /if \(recorded\) return [^;]*another school or district leader must approve its payment/);
  assert.match(pay, /if \(recorded \|\| approved\) return [^;]*a third leader must reconcile it/);
  assert.match(viewSrc, /They don't pay the vendor, move money or contact a bank or payment provider\./);
  // The requester gets the plain-words note in place of the approve and reject buttons.
  assert.match(viewSrc, /if \(mine\) \{[\s\S]*?another school or district leader must approve it/);
});
