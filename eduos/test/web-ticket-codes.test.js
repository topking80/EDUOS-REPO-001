// Audit 12 Dec (WEBB-27): a family that paid can always get its ticket codes back in the web app.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const app = fs.readFileSync("public/app/app.js", "utf8");
const between = (from, to) => { const at = app.indexOf(from); assert.ok(at > 0, from); return app.slice(at, app.indexOf(to, at + from.length)); };

it("a paid ticket order keeps its key for this tab, by payment id", () => {
  const buy = between("const buy = async (ev, t, qty)", "const KIND_LBL");
  assert.match(buy, /idempotencyKey: key,/);
  assert.match(buy, /if \(r\.payment\) tkSave\(r\.payment\.id, \{ eventId: ev\.id, ticketTypeId: t\.id, quantity: qty, key \}\)/);
  assert.doesNotMatch(app, /localStorage/);
});

it("a payment already settled (the processor's webhook came first) offers the codes, from the return page and the pay panel", () => {
  const settled = between("function cmSettled", "\n}\n");
  assert.match(settled, /payment_not_confirmable/);
  assert.match(settled, /e\.body\.status !== "succeeded"/);
  assert.match(settled, /"Show my codes"/);
  assert.match(between("function cmResume", "\n}\n"), /cmSettled\(out, ret\.id, e\)/);
  assert.match(between("function payPanel", "\n}\n"), /cmSettled\(out, pay\.id, e\)/);
  assert.match(between("async function tkCodes", "\n}\n"), /idempotencyKey: o\.key/);
});
