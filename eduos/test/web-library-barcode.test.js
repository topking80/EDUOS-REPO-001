import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInThisContext } from "node:vm";

// Audit 12 December 2026, WEBB-12 and the web half of FLT-10: barcodes were looked up only in the
// first 2,000 titles of the inventory list, and check-in returned the first loan of a title with two copies out.
const app = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const fn = name => { const start = app.indexOf(`async function ${name}(`); return app.slice(start, app.indexOf("\n}\n", start) + 2); };
const load = (deps) => runInThisContext(`(function (${Object.keys(deps)}) {${fn("libraryItemByBarcode")}${fn("libraryLoanToReturn")}return { libraryItemByBarcode, libraryLoanToReturn }; })`)(...Object.values(deps));
const safe = async p => { try { return await p; } catch { return null; } };

test("no barcode is looked up in the client's inventory copy any more", () => {
  assert.doesNotMatch(app, /inventory\.find\(x ?=> ?x\.barcode/);
  assert.equal((app.match(/await libraryItemByBarcode\(/g) || []).length, 4);
  assert.match(app, /await safe\(libraryItemByBarcode\(/);
});

test("a barcode is asked of the server and matched exactly", async () => {
  const asked = [];
  const api = { get: async path => { asked.push(path); return { data: [{ id: "i1", barcode: "39/1" }, { id: "i2", barcode: "39/10" }] }; } };
  const { libraryItemByBarcode } = load({ api, ask: null, safe });
  assert.equal((await libraryItemByBarcode("39/1")).id, "i1");
  assert.deepEqual(asked, ["/api/library/inventory?barcode=39%2F1"]);
  assert.equal(await libraryItemByBarcode(""), null);
});

test("with two copies out, the returning student's card picks the loan", async () => {
  const loans = [{ id: "l1", item_id: "i1", borrower_user_id: "ann" }, { id: "l2", item_id: "i1", borrower_user_id: "ben" }, { id: "l3", item_id: "i9" }];
  const item = { id: "i1", title: "Holes" };
  let answer = "CARD-BEN", asks = 0;
  const api = { post: async (path, body) => { assert.equal(path, "/api/library/borrower-cards/lookup"); return { data: { borrowerUserId: body.barcode === "CARD-BEN" ? "ben" : null } }; } };
  const { libraryLoanToReturn } = load({ api, ask: async () => { asks++; return answer; }, safe });
  assert.equal((await libraryLoanToReturn(item, loans)).id, "l2");
  answer = null; assert.equal(await libraryLoanToReturn(item, loans), null, "cancelled");
  answer = "CARD-NOBODY"; assert.equal(await libraryLoanToReturn(item, loans), null, "no loan for that card");
  const before = asks;
  assert.equal((await libraryLoanToReturn({ id: "i9" }, loans)).id, "l3", "one copy out: no question");
  assert.equal(await libraryLoanToReturn({ id: "i5" }, loans), undefined, "none out");
  assert.equal(asks, before);
});
