import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Audit 12 December 2026: a vice principal's staff credentials panel asked for the
// principal-only access review, got a 403, and showed "temporarily unavailable".
const app = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const panel = app.slice(app.indexOf("async function staffCredentialPanel()"), app.indexOf("VIEWS.staffing = async"));

test("a vice principal's credentials panel skips the access review and the add form", () => {
  assert.match(panel, /const canAdd = canManage && state\.me\?\.membershipRole !== "vice_principal";/);
  assert.match(panel, /if \(canAdd\) requests\.push\(api\.get\("\/api\/access-reviews"\)\);/);
  assert.equal((panel.match(/\/api\/access-reviews/g) || []).length, 1);
  assert.match(panel, /canAdd \? h\("div", \{ class: "stack" \}, h\("h3", \{\}, "Add credential"\), addForm\)/);
  // Renew and end stay with every lead, a vice principal included (the server allows them).
  assert.match(panel, /const renew = canManage \?/);
  assert.match(panel, /const end = canManage \?/);
});
