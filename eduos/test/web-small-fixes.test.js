// Audit 12 December 2026, low findings in the web app (WEBA-3 to WEBA-38, WEBB-7 to WEBB-33).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const app = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const fn = name => { const at = app.indexOf(name); assert.ok(at >= 0, name); return app.slice(at, app.indexOf("\n}\n", at) + 3); };

// Just enough of h(): options keep their value and text, a select starts on its first option.
function h(tag, attrs, ...kids) {
  const el = { tag, ...attrs, kids: kids.flat(Infinity).filter(k => k != null), addEventListener() {} };
  el.textContent = el.kids.map(k => k.textContent ?? String(k)).join("");
  if (tag === "select") { el.value = el.kids[0].value; Object.defineProperty(el, "selectedOptions", { get: () => el.kids.filter(o => o.value === el.value) }); }
  return el;
}
const find = (el, ok) => ok(el) ? el : (el.kids || []).map(k => typeof k === "object" ? find(k, ok) : null).find(Boolean) || null;
const press = (card, text) => { const b = find(card, e => e.tag === "button" && e.textContent === text); assert.ok(b, text); return b.onclick({ currentTarget: b }); };

test("a real district alert asks first, naming the message and who gets it; a drill doesn't", async () => {
  const sent = [], asked = []; let answer = null;
  const ctx = vm.createContext({ h, toast() {}, checkSafety: async () => {}, ask: async q => { asked.push(q); return answer; },
    api: { post: async (path, body) => sent.push(body) },
    state: { districtAlerts: { canSend: true, messages: [{ code: "lockout", title: "Lockout" }], schools: [{ id: "s1", name: "Maple" }] } } });
  const card = vm.runInContext(`${fn("function districtAlertSendCard")}; districtAlertSendCard()`, ctx);
  await press(card, "Send alert");
  assert.equal(asked.length, 0); assert.equal(sent[0].isDrill, true);
  find(card, e => e.id === "da-drill").value = "real";
  await press(card, "Send alert");
  assert.equal(sent.length, 1, "Cancel sends nothing");
  assert.match(asked[0].text, /Lockout.*every school in the district.*not a drill/);
  answer = true; find(card, e => e.id === "da-schools").value = "s1";
  await press(card, "Send alert");
  assert.match(asked[1].text, /Maple/);
  assert.equal(sent.length, 2); assert.equal(sent[1].isDrill, false); assert.deepEqual([...sent[1].schoolIds], ["s1"]);
});

test("a gift sent again keeps its key until the gift changes, and the button waits", async () => {
  const keys = []; let button;
  const status = { enabled: true, methods: ["card"], minCents: 100, maxCents: 100000, suggestedCents: [500], schools: [] };
  const ctx = vm.createContext({ h, crypto, toast() {}, go() {}, state: {}, money: String, safe: p => p,
    api: { get: async path => ({ data: path.endsWith("/status") ? status : path.endsWith("/mine") ? [] : null }),
      post: async (path, body) => { keys.push(body.idempotencyKey); assert.equal(button.disabled, true, "waiting"); throw new Error("offline"); } } });
  const card = await vm.runInContext(`${fn("async function donationCard")}; donationCard("parent")`, ctx);
  button = find(card, e => e.tag === "button" && e.textContent === "Give (test)");
  await press(card, "Give (test)"); await press(card, "Give (test)");
  assert.equal(button.disabled, false);
  find(card, e => e.id === "don-amt").value = 10;
  await press(card, "Give (test)");
  assert.equal(keys[0], keys[1]); assert.notEqual(keys[1], keys[2]);
});

test("refusals from the server reach the person in plain words", () => {
  assert.equal(app.includes("err?.error ==="), false, "an ApiError's code is in body.error");
  assert.match(app, /handoff_note_not_allowed: `The handoff notes can't be sent\. \$\{error\.body\?\.message/);
  assert.match(app, /catch \(e\) \{ toast\(e\.status === 404 \? "Only the school that started this conversation/);
  assert.match(fn("async function pickColleagues"), /ids\.length > 20\) return toast/);
});

test("forms offer only what the server takes from this person", () => {
  assert.match(app, /state\.me\.role === "superintendent" \? null : h\("section", \{ class: "card" \}, h\("h3", \{\}, "Submit referral"\)/);
  assert.match(app, /\.filter\(value => manager \|\| value !== "assigned"\)/);
  assert.match(app, /row\.from_user_id === state\.me\.userId \? chip\("expected", "Left by you"\)/);
  assert.match(app, /tier: Number\(planTier\.value\),\s+focusArea: planFocus\.value/);
  assert.match(app, /poolSchool\?\.value \? \{schoolIds:\[poolSchool\.value\]\}/);
  assert.match(app, /if \(!runSelect\.value \|\| !studentId\.value\) return toast\("Choose a run and a student\."\)/);
});

test("Edison's brief gives each school its own name in a district with ten or more", async () => {
  const schools = Array.from({ length: 12 }, (_, i) => ({ label: `School ${i + 1}`, name: `Name${i + 1}!` }));
  const ctx = vm.createContext({ h: (tag, a, ...kids) => { const el = h(tag, a, ...kids); el.replaceChildren = (...k) => { el.kids = k; }; return el; }, empty: String, kv: () => "",
    safe: p => p, state: { me: { role: "superintendent" } },
    api: { get: async () => ({ data: { k: 5, schools: [], briefEnabled: true } }), post: async () => ({ data: { schools, text: "School 1 rose. School 12 fell. School 99 is not ours." } }) } });
  const card = await vm.runInContext(`${fn("async function edisonCard")}; edisonCard()`, ctx);
  await press(card, "Write a brief");
  const p = find(card, e => e.tag === "p" && /rose/.test(e.textContent));
  assert.equal(p.textContent, "Name1! rose. Name12! fell. School 99 is not ours.");
});

test("emergency access can reach records older than the first page", () => {
  const view = app.slice(app.indexOf("VIEWS.emergencyrecords"), app.indexOf("// ---- STATE-01"));
  assert.match(view, /&cursor=\$\{encodeURIComponent\(next\)\}/);
  assert.match(view, /list\.append\(\.\.\.page\.items\.map\(item\)\); next = page\.nextCursor/);
});

test("an indicator with no figures for the newest year shows its last ones", () => {
  assert.match(app, /const \[cur, prev\] = ind\.byYear\.filter\(Boolean\)/);
});

test("lists and forms match what the server sends and takes", () => {
  const enrollment = readFileSync(new URL("../src/enrollment-routes.js", import.meta.url), "utf8");
  for (const code of ["document_too_large", "pdf_png_or_jpeg_only", "documents_closed_for_this_application"]) {
    assert.ok(enrollment.includes(`"${code}"`), code); assert.ok(app.includes(`${code}: "`), `${code} has words`);
  }
  assert.ok(app.includes("/api/apps?integrationType=lti13&registrationStatus=pending"), "tools waiting for approval are asked for by status");
  assert.match(app, /filter\(r => !r\.mine\)/);
  assert.match(app, /x\.mine \? h\("button", \{ class: "link", type: "button", "aria-label": `Withdraw/);
  assert.match(app, /links\/\$\{sv\}\/remove`/);
  assert.match(app, /evSchool \? \{ schoolId: evSchool\.value \}/);
  assert.match(app, /"aria-label": "Excused today"/);
});

test("the full site: an expired grant isn't current, and every button opens a tab that exists", () => {
  const bridge = readFileSync(new URL("../public/api-bridge.js", import.meta.url), "utf8");
  const src = bridge.slice(bridge.indexOf("function hasGrant"), bridge.indexOf("\n", bridge.indexOf("function hasGrant")));
  const grant = until => vm.runInNewContext(`${src}; hasGrant("schools","update")`, { data: { accessRequests: [{ status: "approved", resource: "schools", action: "update", requested_expires_at: until }] } });
  assert.equal(grant("2020-01-01T00:00:00Z"), false); assert.equal(grant("2999-01-01T00:00:00Z"), true);
  assert.equal(bridge.includes('data-tab="transport"'), false);
  assert.match(bridge, /<th>Family acknowledgment<\/th><th>Action<\/th>/);
});

test("a refused change shows plain words, never the server's code", () => {
  assert.equal(app.includes("toast(error.message ||"), false);
  assert.ok(app.includes('toast("Could not submit this item.")'));
});

test("a private-school class shows the picked day's own marks, and saves them for that day", () => {
  const view = fn("async function renderPsClass");
  assert.match(view, /shown = d; .*picks\[i\]\.value = marks\.find\(m => m\.id === l\.id\)\?\.status \|\| ""/);
  assert.match(view, /attendance", \{ day: shown,/);
});

test("a slow answer for one school never fills another school's memberships", () => {
  assert.match(fn("function associationMembershipsPanel"), /if \(box\.dataset\.school !== schoolId\) return;/);
});

test("an asset's location can be cleared, and a duty shows local times", () => {
  assert.match(app, /label: "Location", value: asset\.location \|\| "", confirm: "Save", optional: true/);
  assert.match(fn("function ask("), /if \(input && !optional && !input\.value\.trim\(\)\)/);
  assert.match(app, /\$\{fmtTime\(shift\.starts_at\)\}–\$\{fmtTime\(shift\.ends_at\)\}/);
});
