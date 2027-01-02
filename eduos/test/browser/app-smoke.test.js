// Browser smoke test for the web app at /app/: loads the real index.html and
// app.js in headless Chrome (driven over the DevTools protocol with Node's own
// WebSocket, no extra dependencies) against a small mock API, signed in as each
// role, and checks every tab renders without an uncaught error.
//
// 37.4.0 shipped an app.js that threw while loading (an undefined view), so
// /app/ never got past "Loading EduOS..." for anyone; nothing in CI opened it.
//
// Skips when Chrome isn't installed, unless EDUOS_REQUIRE_BROWSER=1 (set in CI).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { CHROME, startChrome, Page } from "./cdp.js";
import { METHODS, PROCESSORS } from "../../src/commerce/catalog.js";
import { prepareSchoolMorningBrief } from "../../src/school-morning-brief.js";

const APP_DIR = new URL("../../public/app/", import.meta.url);
const ui = fs.readFileSync(new URL("app.js", APP_DIR), "utf8");

const required = process.env.EDUOS_REQUIRE_BROWSER === "1";

// CMP-02: axe-core scan of every screen. axe-core is not a project dependency
// (CI installs a pinned copy, as it does playwright-core); EDUOS_AXE_PATH points
// at its axe.min.js. Required in CI (EDUOS_REQUIRE_AXE=1).
const AXE_PATH = process.env.EDUOS_AXE_PATH && fs.existsSync(process.env.EDUOS_AXE_PATH) ? process.env.EDUOS_AXE_PATH : null;
const AXE_SOURCE = AXE_PATH ? fs.readFileSync(AXE_PATH, "utf8") : null;
// UI-03: the widths every screen is checked at (Hallmark's lint set): small phones to a wide desktop.
const WIDTHS = [320, 360, 375, 414, 768, 1024, 1280, 1440, 1920];
// WCAG 2.0, 2.1 and 2.2, levels A and AA.
export const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];
// Keyboard focus, for checks axe can't make: every focusable control shows a
// focus indicator (WCAG 2.4.7) and isn't hidden behind the sticky header or the
// fixed tab bar when focused (2.4.11). One real Tab press puts Chrome in
// keyboard mode, so focus() then matches :focus-visible as a Tab would.
async function focusScan(page, label, out) {
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  const found = await page.eval(`(() => {
    const sel = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex]:not([tabindex="-1"])';
    const els = [...document.querySelectorAll(sel)].filter(e => !e.disabled && !e.closest("[inert], dialog:not([open])") && e.getClientRects().length && getComputedStyle(e).visibility !== "hidden");
    const bad = [];
    const name = e => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + " " + JSON.stringify((e.getAttribute("aria-label") || e.textContent || e.name || "").trim().slice(0, 30));
    for (const e of els.slice(0, 80)) {
      if (e.classList.contains("skip")) continue;
      e.focus();
      if (document.activeElement !== e) continue;
      const cs = getComputedStyle(e);
      const ring = (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow && cs.boxShadow !== "none");
      if (!ring) bad.push({ id: "focus-visible", node: name(e) });
      const r = e.getBoundingClientRect();
      const pts = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 2, r.top + 2], [r.right - 2, r.bottom - 2]]
        .filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
      const seen = pts.some(([x, y]) => { const hit = document.elementFromPoint(x, y); return hit && (hit === e || e.contains(hit) || hit.contains(e) || (e.labels && [...e.labels].some(l => l.contains(hit)))); });
      if (!seen) bad.push({ id: "focus-obscured", node: name(e) + " at y=" + Math.round(r.top) + ".." + Math.round(r.bottom) + " of " + innerHeight });
    }
    // The app moves focus to <main tabindex="-1"> after each screen change, for screen readers;
    // that region shows no ring (app.css), or the whole screen is outlined after every tab change.
    const main = document.getElementById("main");
    if (main) { main.focus(); const ms = getComputedStyle(main); if (ms.outlineStyle !== "none" && parseFloat(ms.outlineWidth) > 0) bad.push({ id: "focus-main-ring", node: "main#main" }); }
    document.activeElement?.blur?.();
    scrollTo(0, 0);
    return bad;
  })()`);
  if (!Array.isArray(found)) throw new Error(`focus check did not run on ${label}`);
  const groups = {};
  for (const b of found) (groups[b.id] ||= []).push(b.node);
  for (const [id, nodes] of Object.entries(groups)) out.push({ screen: label, id, impact: "serious",
    help: id === "focus-visible" ? "Focused control has no visible focus indicator (WCAG 2.4.7)" : id === "focus-main-ring" ? "The main region is outlined when the app moves focus to it" : "Focused control is hidden behind fixed or sticky content (WCAG 2.4.11)", nodes: nodes.slice(0, 4) });
}

// UI-03 (informed by Hallmark's lint widths): no sideways scrolling and every bottom
// tab reachable at each width, from 320 CSS px (WCAG 1.4.10) to a 1920 px desktop.
async function layoutScan(page, label, out) {
  for (const width of WIDTHS) {
    await page.send("Emulation.setDeviceMetricsOverride", { width, height: width < 768 ? 800 : 1000, deviceScaleFactor: 1, mobile: width < 768 });
    const overflow = await page.eval(`(() => { const w = document.documentElement.clientWidth;
      const wide = [...document.querySelectorAll("#main *")].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.right > w + 1 && getComputedStyle(e).position !== "fixed"
        && !e.closest("table, pre, [data-scroll-x]") && ![...document.querySelectorAll("#main *")].some(p => p !== e && p.contains(e) && ["auto","scroll","hidden"].includes(getComputedStyle(p).overflowX)); });
      return document.documentElement.scrollWidth > w + 1 ? wide.slice(0, 3).map(e => e.tagName.toLowerCase() + (e.className ? "." + String(e.className).split(" ")[0] : "") + " " + Math.round(e.getBoundingClientRect().right) + "px") : []; })()`);
    const lostTabs = await page.eval(`[...document.querySelectorAll("#tabs a")].filter(a => { const r = a.getBoundingClientRect(), nav = a.parentElement;
      return (r.right > innerWidth + 1 || r.left < -1) && !(nav.scrollWidth > nav.clientWidth && ["auto", "scroll"].includes(getComputedStyle(nav).overflowX)); }).map(a => a.textContent)`);
    if (lostTabs?.length) out.push({ screen: `${label} (${width}px)`, id: "tabs-off-screen", impact: "serious", help: "Bottom tabs are off the screen and can't be reached", nodes: lostTabs });
    if (overflow?.length) out.push({ screen: `${label} (${width}px)`, id: "reflow", impact: "serious", help: `Content needs sideways scrolling at ${width} CSS px (WCAG 1.4.10)`, nodes: overflow });
  }
  await page.send("Emulation.clearDeviceMetricsOverride");
}
// UI-03: with "reduce motion" asked for, nothing on the screen animates or transitions (WCAG 2.3.3).
async function motionScan(page, label, out) {
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  const moving = await page.eval(`[...document.querySelectorAll("body *")].filter(e => { const c = getComputedStyle(e);
      const secs = v => Math.max(...v.split(",").map(x => parseFloat(x) * (x.trim().endsWith("ms") ? 0.001 : 1) || 0));
      return (c.animationName !== "none" && secs(c.animationDuration) > 0.01) || secs(c.transitionDuration) > 0.01; })
    .slice(0, 3).map(e => e.tagName.toLowerCase() + (e.className ? "." + String(e.className).split(" ")[0] : ""))`);
  if (moving?.length) out.push({ screen: label, id: "reduced-motion", impact: "serious", help: "Something still moves when reduced motion is asked for (WCAG 2.3.3)", nodes: moving });
  await page.send("Emulation.setEmulatedMedia", { features: [] });
}
// A value written into code that runs in the page: JSON, with the characters that could end a script or a line escaped.
const UNSAFE = { "<": "\\u003C", ">": "\\u003E", "/": "\\u002F", "\u2028": "\\u2028", "\u2029": "\\u2029" };
const jsLiteral = v => JSON.stringify(v).replace(/[<>/\u2028\u2029]/g, c => UNSAFE[c]);
// Fill the inline reason form whose input has this label, then submit it.
const confirmJs = (label, text) => `(() => { const i = document.querySelector(${jsLiteral(`input[aria-label="${label}"]`)}); i.value = ${jsLiteral(text)}; i.form.querySelector("button[type=submit]").click(); })()`;

async function axeScan(page, label, out) {
  assert.ok(AXE_SOURCE || process.env.EDUOS_REQUIRE_AXE !== "1", "EDUOS_REQUIRE_AXE=1 but axe-core was not found (set EDUOS_AXE_PATH)");
  if (!AXE_SOURCE) return;
  if (!(await page.eval("Boolean(window.axe)"))) await page.send("Runtime.evaluate", { expression: AXE_SOURCE });
  const found = await page.eval(`window.axe.run(document, { runOnly: { type: "tag", values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ["violations"] })
    .then(r => r.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map(n => n.target.join(" ") + " :: " + (n.html || "").slice(0, 120)) })))`);
  if (!Array.isArray(found)) throw new Error(`axe did not run on ${label}: ${JSON.stringify(found)}`);
  out.scanned = (out.scanned || 0) + 1;
  for (const v of found) out.push({ screen: label, ...v });
}

// Role -> tab ids, read from ROLE_TABS so new tabs are covered automatically.
const roleTabs = (() => {
  const block = ui.slice(ui.indexOf("const ROLE_TABS"), ui.indexOf("};", ui.indexOf("const ROLE_TABS")));
  const out = {};
  for (const m of block.matchAll(/^\s*(\w+):\s*\[(.*)\],?\s*$/gm)) out[m[1]] = [...m[2].matchAll(/\["(\w+)", "/g)].map(x => x[1]);
  // A vice principal sees the principal screens (db/121); those run under
  // "principal" already, so here: their own queue and selected principal screens.
  out.vice_principal = [...out.vice_principal, "overview", "history", "schoolnotices", "payables", "budgets", "grants", "purchasing", "facilities"];
  return out;
})();

const TYPES = { ".png": "image/png", ".vtt": "text/vtt", ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".mp4": "video/mp4", ".wav": "audio/wav", ".webmanifest": "application/manifest+json" };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

// LTI-02: when set, the course list holds one course whose assignment has a tool link.
let withCourse = false;
// ATH-03: when set, the teacher is the athletic director and the school has two association memberships.
let ath03 = false, membershipSent = [];
// ATH-04: when set (with ath03), the school has a conference grouping and two team placements.
let ath04 = false, placementSent = [];
// ATH-05: when set (with ath03), the team has a rulebook edition with one proposed local change.
let ath05 = false, rulebookSent = [];
// ATH-08: when set (with ath03), the district has one official, asked for on tomorrow's game.
let ath08 = false, officialSent = [];
// ATH-09: when set (with ath03 and ath04), the school has one team registration waiting for approval.
let ath09 = false, teamRegSent = [];
// ATH-10: when set (with ath03), the school has an approved registration and one game with a reported score.
let ath10 = false, contestSent = [];
// ATH-11: when set (with ath03 and ath10), the district has an upcoming state championship with one entry.
let ath11 = false, champSent = [];
// ATH-12: when set (with ath03, ath10 and ath11), the district has an upcoming national championship with one entry.
let ath12 = false;
// ATH-15: when set (with ath03), the participation report has one school with a hidden participant count.
let ath15 = false;
// LRN-02: when set, the district has a published state standard set with one proposed mapping.
let lrn02 = false, standardsSent = [];
// LRN-01: when set (with lrn02), one catalog resource has a proposed alignment and teaches a state standard.
let lrn01 = false, alignSent = [];
// LRN-03: when set (with withCourse), Math 3 follows one approved state set, another waits for approval, and the superintendent can manage it.
let lrn03 = false, courseAlignSent = [];
// LRN-05: when set (with withCourse), the bank has a draft and an approved question, and Math 3 has a quiz.
let lrn05 = false, bankSent = [];
// LRN-06 slice 2: when set, Math 3 has two groups (Alice A in "Extra practice", "Extension" empty) and a draft quiz with a version
// for "Extra practice", which Alice and her family read as the quiz's own instructions. lrn06Trail lists every role that asked for groups.
let lrn06 = false, lrn06Sent = [], lrn06Trail = [];
// LRN-12: when set, the district has a draft and a published workforce credential, and the published one has a live and a voided record.
let lrn12 = false, wfcSent = [];
// LRN-13: when set, the district has a draft and a published continuing education activity, and the teacher has credits.
let lrn13 = false, ceSent = [];
// OPS-07 / FIN-04: when set, the school has three purchase requests: one the smoke user (u1) asked for, one another
// leader asked for, and one approved with a quote whose purchase order the server refuses for want of a budget line.
let ops07 = false, purchaseSent = [];
// TRN-01: when set, the school has an active route with three stops (one has a rider) and a retired route.
let trn01 = false, routeEditSent = [];
// TRN-ETA slice A: when set, rt1 has an open run (run-eta). The driver's own run read carries trnetaPresets (null leaves it out,
// as the server does for a substitute); trnetaSub makes the driver rt1's substitute; trnetaRefuse answers a preset save with that status.
let trneta = false, trnetaPresets = null, trnetaSub = false, trnetaRefuse = 0, trnetaSent = [];
// TRN-06 slice 4: when set, the district warns (trn06Check "warn") or refuses ("require") a rider without a current decision; Alice A (st1)
// has a waiting request and no decision, Bob B (st2) rides North with a "not eligible" one and a second look. trn06Trail lists each eligibility read.
let trn06 = false, trn06Sent = [], trn06Trail = [], trn06Check = "warn";
// OPS-08: when set, the school has supply requests (waiting, approved, declined; one at another school), one live and one
// taken-back vice principal right, a report minimum of 8, and purchase requests to link. ops08Trail lists each read.
// APP-15: one finished shift, as src/substitute-coverage-routes.js answers it: { status, sent, refuse }.
let app15 = null;
// When set, the district's officer rules as saved, and each save.
let officerRules = null;
// When set, the school has one shift and one daily checklist, and writes to either are listed.
let staffPlan = null;
// When set, the school has one unread post to staff; staffNews lists each request about announcements and conversations.
let staffNews = null;
let ops08 = false, ops08Sent = [], ops08Trail = [];
// APP-14: when set, the access-review routes answer from arv14Staff (Maple's staff in each standing, one waiting proposal
// at each school) and arv14Windows; arv14Conflict makes the next standing change answer 409 as if another leader got there first.
let arv14 = false, arv14Sent = [], arv14Trail = [], arv14Conflict = false, arv14Lost = false, arv14Staff = [], arv14Windows = [];
// SAFE-06 / pick-up: when set, the district has one safety lead (Vera Vice) and three principals or vice principals who could be one
// (Pat Principal listed twice, as one is at two schools; Owen Oak's membership has just ended, so naming him is refused), and Maple
// has today's pick-ups. saf01Sent lists every write, saf01Trail every leads or ledger request, as "role METHOD path?query".
let saf01 = false, saf01Sent = [], saf01Trail = [], saf01Leads = [];
// LIB-01: when set, the library services answer as their routes do for each role: requests (two waiting, one approved move, one
// declined; one at another school), the borrowing rules, intelligence and catalogue import. lib01Trail lists each request.
let lib01 = false, lib01Sent = [], lib01Trail = [], lib01Policy = null;
// HSP-10 slice 2: when set, the private-school session is hsp10Who (admin, hr, teacher or guardian) against the employee records
// API in hsp10Data (reset with hsp10Reset). hsp10Sent lists every write, hsp10Trail every request, as "who METHOD path".
let hsp10 = false, hsp10Who = "admin", hsp10Sent = [], hsp10Trail = [], hsp10Data = null;
// HSP-10 reminders: GET /api/private-school/notices answers hsp10Data.notices for hsp10Who (only their own, as row security does);
// psnSent lists each mark-read, psnTrail every notices request.
let psnSent = [], psnTrail = [];
const HSP10 = { admin: { id: "pm1", userId: "u1", role: "school_admin", name: "Smoke Test" }, hr: { id: "pm2", userId: "u2", role: "registrar", name: "Rita Registrar" },
  teacher: { id: "pm3", userId: "u3", role: "teacher", name: "Terry Teacher" }, guardian: { id: "pm4", userId: "u4", role: "guardian", name: "Gwen Lin" } };
const hsp10Day = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const hsp10Reset = () => {
  const cred = (id, kind, status, by, x = {}) => ({ id, kind, issuer: null, reference: null, issuedOn: null, expiresOn: null, status, decidedAt: status === "submitted" ? null : "2026-12-01T15:00:00Z", by, ...x });
  const notice = (id, readAt = null) => ({ id, title: "Please check EduOS", body: "Open EduOS to see an item that needs attention.", refType: "employee_credential", refId: "pc4",
    createdAt: "2026-12-20T15:00:00Z", readAt });
  hsp10Data = { hr: false, n: 10, notices: { pm1: [notice("pn1")], pm2: [], pm3: [notice("pn3"), notice("pn2", "2026-12-21T15:00:00Z")], pm4: [] },
    staff: [{ membershipId: "pm1", name: "Smoke Test", role: "school_admin" }, { membershipId: "pm2", name: "Rita Registrar", role: "registrar" }, { membershipId: "pm3", name: "Terry Teacher", role: "teacher" }],
    records: { pm1: { credentials: [], contracts: [], steps: [] },
      pm2: { credentials: [cred("pc4", "cpr", "approved", "pm1", { expiresOn: hsp10Day(-5) }), cred("pc5", "first_aid", "submitted", "pm2", { expiresOn: hsp10Day(300) })], contracts: [], steps: [] },
      pm3: { credentials: [cred("pc1", "teaching_license", "approved", "pm1", { issuer: "State Board", reference: "TL-4410", issuedOn: "2024-08-01", expiresOn: "2099-07-31" }),
        cred("pc2", "first_aid", "submitted", "pm3", { issuer: "Red Cross", expiresOn: hsp10Day(400) }), cred("pc3", "cpr", "approved", "pm1", { expiresOn: hsp10Day(20) })],
        contracts: [{ id: "pk1", kind: "employment", startsOn: "2024-08-01", endsOn: null, signedOn: "2024-07-20" }], steps: [{ phase: "onboarding", step: "contract_signed", doneAt: "2024-08-01T15:00:00Z" }] } } };
};
// AUD-01: when set, GET /api/homeschool/audit and /api/private-school/audit answer AUD01_TRAILS as the routes do (newest
// first; in the private school, school administrators read every entry and anyone else only their own, by hsp10Who's user
// id), or 403 when aud01Deny is set. Unset, both answer 404. aud01Trail lists each read as "role path". The signed-in
// person is u1 ("Smoke Test"); u9 is another person with the same name, whose entry must keep the name.
let aud01 = false, aud01Deny = false, aud01Trail = [];
const AUD01_TRAILS = (() => {
  const at = n => new Date(Date.UTC(2026, 11, 20, 15) - n * 3600_000).toISOString();
  const e = (n, action, resourceType, detail, by, role, byUserId) => ({ action, resourceType, resourceId: `rid-${n}`, detail, at: at(n), by, byUserId, role });
  return {
    home: [e(0, "unrelate", "family_learner_relationship", "Tutoring ended in June", "Smoke Test", "owner", "u1"),
      e(1, "delete", "family_learner", JSON.stringify({ reason: "Moved to a district school", tables: 4 }), "Smoke Test", "owner", "u1"),
      e(2, "record", "family_attendance", "learner=l1;day=2026-12-18;minutes=240;kind=present", "Tutor Tess", "co_educator", "u5"),
      e(3, "mystery_action", "family_widget", "secret=42", "Tutor Tess", "co_educator", "u5"),
      e(4, "accept", "family_invitation", "learners=1", "Tutor Tess", "co_educator", "u5"),
      e(5, "invite", "family_invitation", "role=co_educator;learners=1", "Smoke Test", "owner", "u9"),
      ...Array.from({ length: 8 }, (_, i) => e(6 + i, "create", "family_event", "learner=l1", "Smoke Test", "owner", "u1"))],
    school: [e(0, "link", "private_school_guardian_link", "learner=pl1", "Rita Registrar", "registrar", "u2"),
      e(1, "withdraw", "private_school_learner", "Family moved away", "Smoke Test", "school_admin", "u1"),
      e(2, "revoke", "private_school_membership", "links=1;sessions=2", "Smoke Test", "school_admin", "u1"),
      e(3, "accept", "private_school_invitation", "learners=1", "Gwen Lin", "guardian", "u4"),
      e(4, "register", "private_school", null, "Smoke Test", "school_admin", "u1")] };
})();
// AUD-01: when aud01 is set, GET /api/homeschool/relationships and /api/private-school/guardian-links answer AUD01_ACCESS
// (as the routes do: no user or learner ids), and their revokes answer 200; unset, all answer 404. aud01Access lists each
// call as "role METHOD path body".
let aud01Access = [];
const AUD01_ACCESS = {
  home: [{ id: "hr1", adultName: "Gwen Ortiz", learnerName: "Alice Ortiz", relationship: "parent", authority: "view", since: "2026-11-02T15:00:00Z" },
    { id: "hr2", adultName: "Tutor Tess", learnerName: "Alice Ortiz", relationship: "co_educator", authority: "educational", since: "2026-11-05T15:00:00Z" }],
  school: [{ id: "gl1", adultName: "Gwen Lin", learnerName: "Ava Lin", relationship: "parent", authority: "full", since: "2026-09-01T15:00:00Z" }] };
// NTF-01: when set, the notification settings answer from ntf01Data (reset with ntf01Reset) as the API does: texts need a verified
// phone, 123456 is the right code, noTexts answers 503 as when verification isn't set up, and bus notices are a parent's only.
// ntf01Sent lists every write, ntf01Trail every request, as "role METHOD path".
let ntf01 = false, ntf01Sent = [], ntf01Trail = [], ntf01Data = null;
const NTF01_PATHS = ["/api/me/notification-preferences", "/api/me/phone-verification/start", "/api/me/phone-verification/check",
  "/api/school-operations/notification-preferences", "/api/transport/arrival-alerts/preference"];
const ntf01Reset = () => { ntf01Data = { mine: { emailEnabled: false, emailConsentedAt: null, phoneE164: null, phoneVerifiedAt: null, smsEnabled: false, smsConsentedAt: null },
  ops: { in_app_enabled: true, due_soon_enabled: true, overdue_enabled: true, escalation_enabled: true }, bus: true, noTexts: false }; };
const TRN06_YEAR = (() => { const d = new Date(), y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1; return `${y}-${y + 1}`; })();
// LRN-08: when set, Alice A has an active support plan with one active progress measure (two values) and one retired measure.
let lrn08 = false, pmSent = [];
// LRN-10: when set, the district has a published and a draft program of study; the published one has an active concentrator and a withdrawn participant.
let lrn10 = false, cteSent = [], cteQueries = [];
// LRN-09: when set, the district has a published and a draft reading program, and the published one has two results.
let lrn09 = false, readingProgramSent = [];
// LRN-11: when set, the district has a published and a draft readiness milestone; the published one has a record.
let lrn11 = false, readinessSent = [], readinessQueries = [];
// ATH-14: when set (with ath03), the dashboard's officials and eligibility reads answer.
let ath14 = false, dashSent = [];
// ATH-14: when set (with ath03), the school has an open challenge, another district has one on the board, and one game is agreed
// (slice 3: the other school shared its roster as name and eligible).
let ath14b = false, xdSent = [], physSent = [];
// ATH-14 slice 2: with ath14b, "host" or "other" makes xg1 a scheduled game on that side; the other side's is already overseen by UIL.
// Slice 3: the other side's is a playoff game; the host's is one once marked so. UIL's assigned official reaches both sides.
let xdOversight = null;
// ATH-14 part C: when set, the nurse has a game away (xg2) and a treated athlete to log, the host has two cards on xg1 and a
// trainer to assign, the district has a sports slip and a guardian has one to sign. mcTrail lists who asked for any of it.
let ath14c = false, mcSent = [], mcTrail = [];
// ATH-14 state associations: when set, the district sees a pending association (one vouch, not ours), an active one it proposed
// and is linked to (slice 2), and another active one it isn't linked to.
let ath14sa = false, saSent = [];
// ATH-13 sanctions (slice 1): when set, the district has a recorded fine on S1 and a coach's suspension. The superintendent
// and the principal read both, a coach only their own suspension, and a teacher who isn't named reads none.
let ath13 = false;
const AT13_FINE = { sanctionRef: "sn1", associationId: "sa2", associationName: "University Interscholastic League", status: "in_force", version: 1, kind: "fine", targetKind: "school",
  schoolName: "Maple Elementary", teamSport: null, teamLevel: null, coachName: null, reasonCode: "administrative", summary: "Late entry forms for the region meet.",
  startsOn: null, endsOn: null, games: null, fineAmountCents: 25000, fineDueOn: "2099-02-01", fineStatus: "unpaid", gameOn: null, gameOpponent: null, appealBy: "2099-01-31",
  receivedAt: "2026-12-20T15:00:00Z", updatedAt: "2026-12-20T15:00:00Z", history: [{ version: 1, change: "issued", note: null, receivedAt: "2026-12-20T15:00:00Z" }], resultCorrection: null };
const AT13_SUSPENSION = { ...AT13_FINE, sanctionRef: "sn2", kind: "coach_suspension", targetKind: "coach", teamSport: "Falcons Soccer", teamLevel: "varsity", coachName: "Casey Coach",
  reasonCode: "conduct", summary: "Conduct toward an official.", fineAmountCents: null, fineDueOn: null, fineStatus: null, startsOn: "2099-02-01", games: 2 };
// ATH-13 appeals (slice 2): the suspension has an open appeal with a hearing date; the superintendent and the principal may
// appeal the fine and withdraw the suspension's appeal; the coach reads their own appeal with no button.
const AT13_APPEAL = { appealRef: "ap1", version: 1, status: "open", grounds: "The official's report names another coach.", hearingOn: "2099-03-08", decision: null,
  filedAt: "2026-12-21T15:00:00Z", updatedAt: "2026-12-22T15:00:00Z", history: [{ direction: "sent", change: "filed", note: null, hearingOn: null, decision: null, at: "2026-12-21T15:00:00Z" },
    { direction: "received", change: "hearing_set", note: null, hearingOn: "2099-03-08", decision: null, at: "2026-12-22T15:00:00Z" }] };
let at13Sent = [];
const ath13Notices = role => role === "superintendent" || role === "principal"
  ? [{ ...AT13_FINE, appeals: [], canAppeal: true, canWithdraw: true }, { ...AT13_SUSPENSION, appeals: [AT13_APPEAL], canAppeal: false, canWithdraw: true }]
  : role === "coach" ? [{ ...AT13_SUSPENSION, appeals: [AT13_APPEAL], canAppeal: false, canWithdraw: false }] : [];
const MC_ANA = "a1111111-0000-4000-8000-000000000001", MC_BEN = "b2222222-0000-4000-8000-000000000002", MC_CARA = "c3333333-0000-4000-8000-000000000003";
const MC_TRAINER = "d4444444-0000-4000-8000-000000000004", SS_ID = "5a000001-0000-4000-8000-000000000005", SS_CHILD = "c1000001-0000-4000-8000-000000000006",
  SS_PROOF = "5f000001-0000-4000-8000-000000000007";
// FIN-02: the district budget screen reads the school list; most screens don't ask for it.
let withSchools = false;
// UI-02: the school theme the app receives; the light pass switches its appearance.
let appearance = "dark", themeFixture = null;
const BRAND = (role) => ({ data: { school: { id: "s1", name: "Maple" }, districtName: "Riverside", mascot: null, publicKey: null,
  branding: { primary: "#1f4e79", secondary: "#2f6f73", accent: "#f2b134", font: "system", appAppearance: appearance, mascotUploadId: null,
    tiles: { preset: "bold", base: { shape: "square", bg: "cycle", glyphMode: "color", glyphColor: "auto", labelColor: "auto", badge: false }, overrides: {} } },
  // db/187: the pupil screens run with reading spacing and Read aloud on, so axe and the 320px reflow check cover them.
  preferences: { ...(role === "pupil" ? { theme: "school", reduceMotion: false, textSize: "standard", readingSpacing: true, readAloud: true } : { theme: "school", reduceMotion: false }),
    ...(themeFixture ? { selectedTheme: themeFixture.forced || themeFixture.selected } : {}) },
  ...(themeFixture ? { themePolicy: { allowed: themeFixture.allowed, forced: themeFixture.forced } } : {}) } });
let translationSent = [], mockSchool = "s1", switches = [], copies = [], draftSaves = [], planSaves = [], commandsSent = [], pairedRoom = false, checkins = [], attendanceSent = [], remoteJoins = [], adultStudent = false, liveLockdown = false, liveStatus = "active", roomReports = [], sosCaps = false, libraryNotices = [], readingSent = [], facilitySent = [], partsSent = [], eccSent = [], linksEnded = [], inquiriesSent = [], inquirySchools = false, familyDocs = null, syncSchedule = null, syncSent = [];
// SAFE-10: every drill and plan request, and what the drill and plan writes sent.
const safetyTrail = [], safetySent = [];
function mockApi(role, pathname, failWebhookLoads = false) {
  const now = new Date().toISOString();
  // OPS-08: a real server answers 404 for a supply path it has no answer for (or before OPS-08 is deployed), never an empty list.
  if (pathname.startsWith("/api/school-supplies")) return null;
  // LIB-01: likewise for the library services the LIB-01 block answers.
  if (/^\/api\/library\/(requests|policy|intelligence|catalogues)(\/|$)/.test(pathname)) return null;
  // TEACH-04: today's classes and one plan (any date).
  if (pathname === "/api/class-plans") return { data: [{ course_id: "k1", title: "Math 3", subject: "Math", grade_level: "3", plan_id: "pl1", status: "ready", version: 2, blocks: 4, minutes: 35 },
    { course_id: "k2", title: "Reading 3", subject: "Reading", grade_level: "3", plan_id: null, status: null, version: null, blocks: 0, minutes: 0 }] };
  if (/^\/api\/class-plans\/k1\/\d{4}-\d{2}-\d{2}$/.test(pathname)) return { data: { course: { id: "k1", title: "Math 3", subject: "Math", grade_level: "3" }, date: pathname.slice(-10),
    plan: { id: "pl1", title: "Fractions", status: "ready", version: 2, minutes: 35, updatedBy: "Smoke Test", updatedAt: now, blocks: [
      { kind: "warmup", prompt: "Which is bigger, 1/2 or 3/8?", minutes: 5, note: "SECRET-NOTE" },
      { kind: "lesson", lessonId: "ls1", minutes: 20, note: null, lesson: { id: "ls1", title: "Fraction strips", objective: "Show halves", content: "Fold strips.\nCompare.", status: "published", approved: true } },
      { kind: "timer", label: "Pair work", minutes: 2, note: null },
      { kind: "link", label: "Fraction game", url: "https://example.org/fractions", minutes: 8, note: null }] },
    choices: { lessons: [{ id: "ls1", title: "Fraction strips", unit_seq: 1, seq: 1 }], assignments: [] } } };
  if (ath14) switch (pathname) {
    case "/api/athletics/official-assignments": return { data: [{ id: "oa1", contestId: "e1", officialId: "o1", role: "referee", status: "approved" }, { id: "oa2", contestId: "e1", officialId: "o2", role: "line", status: "requested" }] };
    case "/api/activities/a1/eligibility": return { data: { policy: { minCoursePercent: 70, minAttendancePercent: 90, windowDays: 30 }, note: "Computed now from district rules. Not stored, not a score.", students: [
      { studentId: "st1", name: "Alice A", grade: "8", status: "eligible", reasons: [], warnings: [{ rule: "physical", text: "Physical expires on 3 Mar 2027" }] },
      { studentId: "st2", name: "Ben B", grade: "8", status: "not_eligible", reasons: [{ rule: "attendance", text: "Attendance below the district minimum in the last 30 days" }], warnings: [] }] } };
  }
  if (lrn09) switch (pathname) {
    case "/api/learning/reading-programs": return { data: [
      { id: "rp1", name: "Phonics Check", screener_name: "Letter Sounds", grade_min: "K", grade_max: "3", status: "published" },
      { id: "rp2", name: "Fluency Screen", screener_name: "Oral Reading", grade_min: "1", grade_max: "5", status: "draft" }] };
    case "/api/learning/reading-programs/rp1": return { data: { id: "rp1", name: "Phonics Check", screener_name: "Letter Sounds", grade_min: "K", grade_max: "3", status: "published", bands: [
      { id: "b1", label: "Needs support", min_score: "0", max_score: "40" }, { id: "b2", label: "On benchmark", min_score: "40", max_score: "100" }] } };
    case "/api/learning/reading-programs/rp2": return { data: { id: "rp2", name: "Fluency Screen", screener_name: "Oral Reading", grade_min: "1", grade_max: "5", status: "draft", bands: [] } };
    case "/api/learning/reading-programs/rp1/results": return { data: [
      { id: "rr1", student_id: "st1", program_id: "rp1", band_id: "b2", score: "52", screening_window: "fall", school_year: "2026-2027", administered_on: "2026-09-15" },
      { id: "rr2", student_id: "st2", program_id: "rp1", band_id: "b1", score: "31", screening_window: "fall", school_year: "2026-2027", administered_on: "2026-09-14",
        voided_at: now, void_reason: "Wrong student" }] };
    case "/api/interventions/people": return { data: { students: [{ id: "st1", displayName: "Alice A", schoolId: "s1", grade: "2" }, { id: "st2", displayName: "Ben B", schoolId: "s1", grade: "3" }], staff: [] } };
  }
  if (lrn11) switch (pathname) {
    case "/api/interventions/people": return { data: { students: [{ id: "st1", displayName: "Alice A", schoolId: "s1", grade: "11" }, { id: "st2", displayName: "Ben B", schoolId: "s1", grade: "12" }], staff: [] } };
    case "/api/schools": return { data: [{ id: "s1", name: "Maple", status: "active" }, { id: "s2", name: "Oak", status: "active" }] };
    case "/api/learning/readiness-milestones": return { data: [
      { id: "rm1", code: "fafsa_completed", category: "financial_aid", label: "Completed the FAFSA", grade_min: "11", grade_max: "12", status: "published" },
      { id: "rm2", code: "career_fair_attended", category: "career_exploration", label: "Attended a career fair", grade_min: "9", grade_max: "12", status: "draft" }] };
    case "/api/learning/readiness-milestones/rm1/records": return { data: [
      { id: "rr1", student_id: "st1", school_id: "s1", milestone_id: "rm1", school_year: "2026-2027", completed_on: "2026-10-02" },
      { id: "rr0", student_id: "st2", school_id: "s1", milestone_id: "rm1", school_year: "2026-2027", completed_on: "2026-09-20", voided_at: now, void_reason: "duplicate" }] };
  }
  if (lrn12) switch (pathname) {
    case "/api/interventions/people": return { data: { students: [{ id: "st1", displayName: "Alice A", schoolId: "s1" }, { id: "st2", displayName: "Ben B", schoolId: "s1" }], staff: [] } };
    case "/api/learning/workforce-credentials": return { data: [
      { id: "wc1", district_id: "d1", credential_code: "osha_10_general_industry", category: "safety", label: "OSHA 10-Hour General Industry", status: "published" },
      { id: "wc2", district_id: "d1", credential_code: "comptia_a_plus", category: "information_technology", label: "CompTIA A+", status: "draft" }] };
    case "/api/learning/workforce-credentials/wc1/attainments": return { data: [
      { id: "sa1", school_id: "s1", student_id: "st1", credential_id: "wc1", school_year: "2026-2027", earned_on: "2026-10-01", verification_code: "certificate_viewed" },
      { id: "sa0", school_id: "s1", student_id: "st2", credential_id: "wc1", school_year: "2026-2027", earned_on: "2026-09-01", verification_code: "issuer_report_received", voided_at: now, void_reason_code: "wrong_credential" }] };
  }
  if (lrn08) switch (pathname) {
    case "/api/interventions/people": return { data: { students: [{ id: "st1", displayName: "Alice A", schoolId: "s1" }, { id: "st2", displayName: "Ben B", schoolId: "s1" }], staff: [] } };
    case "/api/interventions/plans": return { data: [{ id: "p8", schoolId: "s1", studentId: "st1", studentName: "Alice A", leadUserId: "u-lead", tier: 2, focusArea: "academic",
      goals: "Read grade-level passages aloud.", startDate: "2026-09-01", reviewDate: "2027-01-15", status: "active", createdAt: now, updatedAt: now }] };
    // The server decides who reads progress: a teacher who isn't the plan's lead or on its team gets a 404.
    case "/api/interventions/plans/p8/measures": return role === "teacher" ? null : { data: [
      { id: "m1", plan_id: "p8", student_id: "st1", name: "Words read correctly", unit: "words per minute", baseline: 42, target: 70, direction: "increase", status: "active", created_at: now,
        points: [{ id: "pt1", measure_id: "m1", observed_on: "2026-10-01", value: 48, recorded_at: now }, { id: "pt2", measure_id: "m1", observed_on: "2026-11-01", value: 55, note: "Read the passage twice", recorded_at: now }],
        summary: { points_count: 2, latest_value: 55, met_target: false } },
      { id: "m0", plan_id: "p8", student_id: "st1", name: "Reading errors", unit: "errors per passage", baseline: 9, target: 3, direction: "decrease", status: "retired", created_at: now,
        retired_at: "2026-09-30T15:00:00Z", retired_by: "u1", retire_reason: "Duplicate of the reading measure", points: [], summary: { points_count: 0, met_target: false } }] };
  }
  if (lrn10) switch (pathname) {
    case "/api/interventions/people": return { data: { students: [{ id: "st1", displayName: "Alice A", schoolId: "s1", grade: "11" }, { id: "st2", displayName: "Ben B", schoolId: "s1", grade: "12" }], staff: [] } };
    case "/api/schools": return { data: [{ id: "s1", name: "Maple", status: "active" }, { id: "s2", name: "Oak", status: "active" }] };
    case "/api/learning/courses": return { data: { courses: [{ id: "k1", title: "Metals I" }, { id: "k2", title: "Welding II" }] } };
    case "/api/learning/cte-programs": return { data: [
      { id: "cp1", district_id: "d1", title: "Health Science Pathway", career_cluster: "healthcare_human_services", cip_code: "51.0000", status: "published" },
      { id: "cp2", district_id: "d1", title: "Welding Technology", career_cluster: "advanced_manufacturing", description: "Shop safety through certified welds.", status: "draft" }] };
    case "/api/learning/cte-programs/cp2": return { data: { id: "cp2", title: "Welding Technology", career_cluster: "advanced_manufacturing", status: "draft",
      courses: [{ program_id: "cp2", course_id: "k1", sequence_position: 1, course_role: "introductory" }] } };
    case "/api/learning/cte-programs/cp1/participants": return { data: [
      { id: "pp1", program_id: "cp1", school_id: "s1", student_id: "st1", status: "active", started_on: "2026-09-01", courses_completed: 2, is_concentrator: true },
      { id: "pp0", program_id: "cp1", school_id: "s1", student_id: "st2", status: "withdrawn", started_on: "2026-08-20", end_reason: "Moved to another program", courses_completed: 0, is_concentrator: false }] };
  }
  if (ops07) {
    const pr = (id, title, requestedBy, controlStatus) => ({ id, schoolId: "s1", requestedBy, title, vendorName: "Maple Supplies", vendorId: "v1",
      justification: "Worn out", amountCents: 12500, currency: "USD", financialControlId: `fc-${id}`, controlStatus, createdAt: now });
    const list = [pr("pr1", "Classroom chairs", "u1", "submitted"), pr("pr2", "Science kits", "u9", "submitted"), pr("pr3", "Library shelves", "u9", "approved"),
      { ...pr("pr4", "Art supplies", "u1", "approved"), budgetLine: { id: "bl3", lineNo: 3, category: "instruction", amountCents: 400000 } },
      { ...pr("pr5", "Gym mats", "u9", "approved"), amountCents: 50000, budgetLine: { id: "bl4", lineNo: 4, category: "athletics", amountCents: 900000 } }];
    const one = list.find(r => pathname === `/api/purchasing/requests/${r.id}`);
    if (one) return { data: one };
    if (pathname === "/api/purchasing/requests/pr5/purchase-order") return { data: { id: "po5", orderNumber: "PO-0000000005AB", requestId: "pr5", quoteId: "q5", vendorId: "v1",
      financialControlId: "fc-pr5", currency: "USD", totalCents: 50000, issuedBy: "u9", issuedAt: now, lineItems: [
        { position: 1, description: "Tumbling mat", quantity: 4, unitPriceCents: 10000, lineTotalCents: 40000 }, { position: 2, description: "Mat cart", quantity: 1, unitPriceCents: 10000, lineTotalCents: 10000 }] } };
    if (pathname === "/api/purchasing/requests/pr5/receipts") return { data: { purchaseOrderId: "po5", currency: "USD", totalCents: 50000, receivedCents: 20000, receipts: [
      { id: "gr1", purchaseOrderId: "po5", position: 1, quantity: 2, amountCents: 20000, recordedBy: "u1", recordedAt: now, reversalOf: null, reason: null },
      { id: "gr2", purchaseOrderId: "po5", position: 2, quantity: 1, amountCents: 10000, recordedBy: "u1", recordedAt: now, reversalOf: null, reason: null },
      { id: "gr3", purchaseOrderId: "po5", position: 2, quantity: -1, amountCents: -10000, recordedBy: "u1", recordedAt: now, reversalOf: "gr2", reason: "Wrong order" }] } };
    if (pathname === "/api/purchasing/requests/pr5/invoices") {
      const inv = (n, controlStatus, receivedBy, approvedBy) => ({ id: `i${n}`, purchaseOrderId: "po5", invoiceNumber: `INV-${n}`, amountCents: n < 5 ? 10000 : 5000, currency: "USD",
        receivedBy, receivedAt: now, financialControlId: `fc-i${n}`, controlStatus, matchStatus: n < 3 ? "matched" : n === 3 ? "partly_received" : "not_received", ...(approvedBy ? { approvedBy } : {}) });
      // The smoke user recorded INV-1 and approved INV-4, so neither offers them the next step.
      return { data: { purchaseOrderId: "po5", orderNumber: "PO-0000000005AB", currency: "USD", totalCents: 50000, invoicedCents: 50000, remainingCents: 0,
        invoices: [inv(1, "submitted", "u1"), inv(2, "submitted", "u9"), inv(3, "approved", "u9", "u8"), inv(4, "executed", "u9", "u1"), inv(5, "executed", "u9", "u8"), inv(6, "submitted", "u9")] } };
    }
    if (pathname === "/api/purchasing/requests/pr3/quote") return { data: { id: "q3", requestId: "pr3", vendorId: "v1", currency: "USD", totalCents: 12500, capturedAt: now,
      lineItems: [{ position: 1, description: "Shelf", quantity: 5, unitPriceCents: 2500, lineTotalCents: 12500 }] } };
    if (/^\/api\/purchasing\/requests\/pr\d\/(quote|purchase-order)$/.test(pathname)) return null;
    switch (pathname) {
      case "/api/purchasing/requests": return { data: list };
      case "/api/purchasing/vendors": return { data: [{ id: "v1", name: "Maple Supplies", status: "active" }, { id: "v2", name: "Old Vendor", status: "suspended" }] };
    }
  }
  if (trn06) {
    const manager = ["principal", "superintendent"].includes(role), family = role === "parent";
    const received = { id: "rq1", schoolYear: TRN06_YEAR, program: null, note: "Our walk crosses the quarry road.", enteredBySchool: false, requestedAt: now, status: "received", words: "Received", answer: null, secondLookAllowed: false };
    const no = { decisionId: "d9", outcome: "not_eligible", basis: null, name: null, distanceMiles: 0.4, decidedAt: now, words: "Not eligible for the bus." };
    switch (pathname) {
      case "/api/transport/eligibility/rules": return manager ? { data: { distanceLimits: { K: 1.5, 1: 1.5, 2: 1.5, 3: 1.5, 4: 1.5, 5: 1.5 }, hazards: ["Route 9"], programs: ["Career Center"],
        courtesyAllowed: false, riderCheck: "warn", updatedAt: now } } : null;
      case "/api/transport/eligibility/requests": return manager ? { data: { schoolId: role === "principal" ? "s1" : null, requests: [{ id: "rq1", studentId: "st1", name: "Alice A", grade: "3",
        schoolId: "s1", schoolYear: TRN06_YEAR, program: null, note: "Our walk crosses the quarry road.", enteredBySchool: false, requestedAt: now, status: "received" }] } } : null;
      case "/api/transport/eligibility/second-looks": return role === "superintendent" ? { data: { secondLooks: [{ id: "sl1", studentId: "st2", name: "Bob B", grade: "4", schoolId: "s1",
        schoolName: "Maple", decisionId: "d2", schoolYear: TRN06_YEAR, distanceMiles: 0.4, note: "The road has no sidewalk.", askedAt: now }] } } : null;
      case "/api/transport/eligibility/students/st1/decisions": return manager ? { data: { studentId: "st1", schoolId: "s1", schoolYear: TRN06_YEAR, current: null, eligibleNow: false, decisions: [] } } : null;
      case "/api/transport/eligibility/students/st1/home-address": return manager ? { data: { studentId: "st1", address: { street: "12 Elm Street", unit: null, city: "Hilltop", postalCode: "05001", givenAt: now } } } : null;
      case "/api/transport/eligibility/students/st1/requests": return manager ? { data: { studentId: "st1", requests: [received], secondLooks: [] } } : null;
      // The guardian's own child: next year's request waits; this year's is answered "not eligible" and may have one second look.
      // Ben A (c2) gets 404, as for a guardian under a custody restriction.
      case "/api/transport/eligibility/students/c1/requests": return family ? { data: { studentId: "c1", requests: [{ ...received, id: "rq8", schoolYear: `${Number(TRN06_YEAR.slice(0, 4)) + 1}-${Number(TRN06_YEAR.slice(0, 4)) + 2}`, note: null },
        { ...received, id: "rq9", note: null, status: "answered", words: no.words, answer: no, secondLookAllowed: true }], secondLooks: [] } } : null;
      case "/api/transport/eligibility/students/c1/home-address": return family ? { data: { studentId: "c1", address: { street: "12 Elm Street", unit: "Apt 4", city: "Hilltop", postalCode: "05001", givenAt: now } } } : null;
      case "/api/my/sports-clearance": return role === "pupil" ? { data: [{ status: "expiring", clearedOn: "2026-01-05", expiresOn: "2027-01-05" }] } : null;
      case "/api/transport/routes": return manager ? { data: [{ id: "rt1", name: "North", bus_label: "Bus 12", direction: "am", school_id: "s1", driver_user_id: null, driver_name: null, status: "active", stops: [
        { id: "sp1", seq: 1, name: "Oak St", time: "07:10", is_school: false, riders: [{ studentId: "st2", name: "Bob B", grade: "4", status: "expected", at: null }] },
        { id: "sp2", seq: 2, name: "Elm Ave", time: null, is_school: false, riders: [] }] }] } : null;
    }
  }
  // A real server answers 404 for a bus eligibility path it has no answer for (not this account's, or TRN-06 not deployed), never an empty list.
  if (pathname.startsWith("/api/transport/eligibility/")) return null;
  if (trneta) switch (pathname) {
    case "/api/transport/substitute-handoffs": return { data: trnetaSub ? [{ id: "h1", route_id: "rt1", service_date: "2026-12-22", substitute_user_id: "u-driver", status: "active" }] : [] };
    case "/api/transport/today": return { data: { routes: [{ id: "rt1", name: "North", bus_label: "Bus 12", direction: "am", school_id: "s1", school_name: "Maple", stops: [],
      run: { id: "run-eta", route_id: "rt1", status: "in_progress", started_at: now, completed_at: null, ...(role === "driver" && trnetaPresets ? { arrivalAlertMinutes: trnetaPresets } : {}) },
      counts: { onBoard: 0, expected: 0, alighted: 0, notRiding: 0 } }] } };
  }
  if (trn01) switch (pathname) {
    case "/api/substitute-coverage/shifts": return { data: ["s1", "s2"].map(schoolId => ({
      id: "shift-" + schoolId, schoolId, roleNeeded: "bus_driver", status: "assigned", shiftDate: "2026-12-22", shiftWindow: "full_day", substituteUserId: "u-driver"
    })) };
    case "/api/transport/routes": return { data: [
      { id: "rt1", name: "North", bus_label: "Bus 12", direction: "am", school_id: "s1", driver_user_id: null, driver_name: null, status: "active", stops: [
        { id: "sp1", seq: 1, name: "Oak St", time: "07:10", is_school: false, lat: 40.71234, lng: -74.00561, riders: [{ studentId: "st1", name: "Alice A", grade: "3", status: "expected", at: null }] },
        { id: "sp2", seq: 2, name: "Elm Ave", time: null, is_school: false, lat: null, lng: null, riders: [] },
        { id: "sp3", seq: 3, name: "Maple School", time: "07:45", is_school: true, lat: null, lng: null, riders: [] }] },
      { id: "rt0", name: "Old South", bus_label: "Bus 3", direction: "pm", school_id: "s1", driver_user_id: null, driver_name: null, status: "retired", stops: [] }] };
    case "/api/schools": return { data: [{ id: "s1", name: "Maple", status: "active" }, { id: "s2", name: "Oak", status: "active" }] };
    case "/api/transport/routes/rt1/history": return { data: [
      { id: "c3", kind: "stop_edited", stopId: "sp1", changes: { location: "set" }, changedAt: now, changedBy: "Smoke Test" },
      { id: "c2", kind: "stops_reordered", stopId: "sp2", changes: { position: { from: 3, to: 2 } }, changedAt: now, changedBy: "Smoke Test" },
      { id: "c1", kind: "route_edited", stopId: null, changes: { name: { from: "Northside", to: "North" } }, comment: "Matches the new subdivision", changedAt: now, changedBy: "Smoke Test" }] };
  }
  if (lrn13) switch (pathname) {
    case "/api/staff/continuing-education/me": return { data: { totals: [{ school_year: "2026-2027", credit_type: "contact_hours", credit_type_label: "Contact hours", credit_amount: "3" }], completions: [
      { id: "cc0", staff_user_id: "u1", completed_on: "2026-09-12", credit_type: "contact_hours", credit_type_label: "Contact hours", credit_amount: "3", verification_code: "attendance_roster_verified", verification_label: "Attendance roster verified" },
      { id: "cc9", staff_user_id: "u1", completed_on: "2026-08-20", credit_type: "contact_hours", credit_type_label: "Contact hours", credit_amount: "1", verification_code: "certificate_viewed", verification_label: "Certificate viewed",
        voided_at: now, void_reason_code: "duplicate_record", void_reason_label: "Duplicate record" }] } };
    case "/api/staff/continuing-education/activities": return { data: [
      { id: "ce1", topic_code: "literacy_instruction", topic_label: "Literacy instruction", credit_type: "contact_hours", credit_type_label: "Contact hours", credit_amount: "3", delivery_code: "in_person", delivery_label: "In person", provider_code: "district", provider_label: "District", status: "published" },
      { id: "ce2", topic_code: "mandated_reporter_training", topic_label: "Mandated reporter training", credit_type: "contact_hours", credit_type_label: "Contact hours", credit_amount: "2", delivery_code: "online_self_paced", delivery_label: "Self-paced online", provider_code: "state_education_agency", provider_label: "State education agency", status: "draft" }] };
    case "/api/staff/continuing-education/activities/ce1/completions": return { data: [
      { id: "cc1", staff_user_id: "u-teacher", activity_id: "ce1", completed_on: "2026-09-12", credit_type: "contact_hours", credit_amount: "3", verification_code: "attendance_roster_verified", verification_label: "Attendance roster verified" }] };
  }
  if (lrn06) {
    if (pathname === "/api/learning/courses/k1/groups") {
      lrn06Trail.push(role);
      return role === "teacher" ? { data: { courseId: "k1", canPlace: true, groups: [
        { id: "g1", name: "Extra practice", archivedAt: null, createdAt: now, members: [{ studentId: "st1", name: "Alice A" }] },
        { id: "g2", name: "Extension", archivedAt: null, createdAt: now, members: [] }] } } : null;
    }
    const learner = role === "pupil" || role === "parent";
    const quiz = { id: "qz6", courseId: "k1", lessonId: null, title: "Fractions quiz", kind: "quiz", category: "Quizzes", points: 2, dueAt: null, status: learner ? "published" : "draft",
      rubric: null, maxAttempts: 1, retakePolicy: "highest", timeLimitMinutes: null, standards: [], canManage: !learner, itemCount: 1 };
    switch (pathname) {
      case "/api/learning/courses": return { data: { courses: [{ id: "k1", title: "Math 3", subject: "Math", gradeLevel: "3", term: "Fall", teacher: "Teacher S1", teacher_name: "Teacher S1", status: "active",
        students: 2, lessons: 0, grade: null, mastery: { average: 0, mastered: 0, total: 0 } }] } };
      case "/api/learning/courses/k1": return { data: { id: "k1", title: "Math 3", subject: "Math", gradeLevel: "3", term: "Fall", teacher: "Teacher S1", canManage: role === "teacher", standards: [], units: [],
        assignments: [{ id: "qz6", lesson_id: null, title: "Fractions quiz", kind: "quiz", category: "Quizzes", points: 2, due_at: null, status: quiz.status, max_attempts: 1, time_limit_minutes: null }],
        ...(learner ? { learner: { id: "st1", name: "Alice A" }, grade: null, mastery: { mastered: 0, total: 0 } }
          : { students: [{ student_id: "st1", display_name: "Alice A", grade_level: "3" }, { student_id: "st2", display_name: "Ben B", grade_level: "3" }] }) } };
      case "/api/learning/progress": return { data: { children: [{ id: "st1", name: "Alice A" }], learner: { id: "st1", name: "Alice A", grade: "3" }, fundFootnote: null, accommodations: null,
        courses: [{ id: "k1", title: "Math 3", subject: "Math", term: "Fall", teacher: "Teacher S1", grade: null, mastery: { mastered: 0, total: 0, average: 0 }, standards: [], recent: [],
          work: [{ id: "qz6", title: "Fractions quiz", kind: "quiz", category: "Quizzes", points: 2, dueAt: now, status: "not_started", earned: null, feedback: null, missing: false, counted: false,
            attempts: 0, maxAttempts: 1, retakePolicy: "highest", canRetake: false }] }],
        finalGrades: [], credentials: [], practice: [] } };
      // The server sends a learner and their family only their own version's instructions and due date, never a group.
      case "/api/learning/assignments/qz6": return learner
        ? { data: { ...quiz, instructions: "Use the fraction strips.", dueAt: now, attempts: [], accommodations: { extraTimePct: 0, readAloud: false }, effectiveMinutes: null } }
        : { data: { ...quiz, instructions: "Cut the shape in half.", items: [{ id: "i0", seq: 1, kind: "numeric", prompt: "Half of 6?", choices: null, points: 2, standardId: null, answerKey: { value: 3 } }],
          versions: [{ id: "v1", groupId: "g1", groupName: "Extra practice", instructions: "Use the fraction strips.", dueAt: null, updatedAt: now, ownQuestions: true,
            items: [{ id: "i1", seq: 1, kind: "mc", prompt: "Half of 4?", choices: ["1", "2"], points: 2, standardId: null, answerKey: { index: 1 } }] }], submissions: [] } };
    }
  }
  if (lrn05) switch (pathname) {
    case "/api/assessment-bank/items": return { data: [
      { id: "q1", subject: "Math", grade_level: "3", kind: "numeric", prompt: "What is 6 × 7?", points: 1, answer_key: { value: 42 }, status: "draft", authored_by: "u9", authored_at: now },
      { id: "q2", subject: "Math", grade_level: "3", kind: "mc", prompt: "Which fraction is bigger?", choices: ["1/2", "1/3"], points: 2, answer_key: { index: 0 }, status: "approved", authored_by: "u7", authored_at: now }] };
    case "/api/learning/courses/k1": return { data: { id: "k1", title: "Math 3", subject: "Math", gradeLevel: "3", term: "Fall", teacher: "Teacher S1", canManage: role === "teacher",
      standards: [], units: [], assignments: [{ id: "qz1", title: "Fractions quiz", kind: "quiz", points: 10, due_at: null, status: "published" }], students: [] } };
  }
  if (withCourse) switch (pathname) {
    case "/api/learning/courses": return { data: { courses: [{ id: "k1", title: "Math 3", subject: "Math", gradeLevel: "3", term: "Fall", teacher: "Teacher S1", teacher_name: "Teacher S1", status: "active", grade: null, mastery: { average: 0, mastered: 0, total: 0 } }] } };
    case "/api/learning/courses/k1": return { data: { id: "k1", title: "Math 3", subject: "Math", gradeLevel: "3", term: "Fall", teacher: "Teacher S1", canManage: role === "teacher" || (lrn03 && role === "superintendent"),
      standards: [], units: [], assignments: [{ id: "as1", title: "Fractions week", kind: "work", points: 10, due_at: null, status: "published" }],
      ...(role === "teacher" ? { students: [] } : { learner: { id: "st1", name: "Alice" }, grade: null, mastery: { mastered: 0, total: 0 } }) } };
    case "/api/lti/content-links": return { data: [{ id: "cl1", assignmentId: "as1", appId: "app1", appName: "Practice Tool", title: "Fractions practice", description: "", canRemove: role === "teacher", gradesCapable: true, gradesEnabled: true }] };
    case "/api/lti/scores": return { data: [{ id: "sc1", studentName: "Alice A", appName: "Practice Tool", scoreGiven: 8, scoreMaximum: 10, status: "pending", gradebookScore: null }] };
    case "/api/my/apps": return { data: [{ id: "app1", name: "Practice Tool", integrationType: "lti13", deepLinking: true }] };
    case "/api/lti/course-sharing": return { data: { canManage: role === "teacher", shared: [{ appId: "app1", appName: "Practice Tool", enabledBy: "Teacher S1", enabledAt: now }],
      candidates: role === "teacher" ? [{ appId: "app1", appName: "Practice Tool" }] : [] } };
  }
  if (lrn02) switch (pathname) {
    case "/api/learning/state-standard-sets": return { data: [{ id: "ss1", state_code: "TX", subject: "Math", title: "TEKS Math", version: "2025", adopted_on: "2025-01-01", status: "published",
      source_url: "https://example.org/teks" }] };
    case "/api/learning/state-standard-sets/ss1": return { data: { id: "ss1", status: "published", standards: [{ id: "st1", code: "3.4A", grade_level: "3", description: "Multiply within 100." },
      { id: "st2", code: "3.4B", grade_level: "3", description: "Divide within 100." }] } };
    case "/api/learning/state-standard-sets/ss1/mappings": return { data: [{ id: "m1", learning_standard_id: "ls1", state_standard_id: "st1", relation: "exact", status: "proposed", proposed_by: "u9", proposed_at: now }] };
    case "/api/learning/state-standard-sets/ss1/coverage": return { data: { set_id: "ss1", standards: [], covered: 0, uncovered: 2 } };
    case "/api/learning/standards": return { data: [{ id: "ls1", code: "D.3.1", subject: "Math", grade_level: "3", description: "Multiply facts" }] };
  }
  if (lrn03) switch (pathname) {
    case "/api/learning/state-standard-sets": return { data: ["ss1", "ss2", "ss3"].map((id, i) => ({ id, state_code: "TX", subject: "Math", title: ["TEKS Math", "TEKS Algebra", "TEKS Geometry"][i], version: "2025", status: "published" })) };
    case "/api/learning/courses/k1/curriculum-alignments": return { data: [
      { id: "ca1", course_id: "k1", state_standard_set_id: "ss1", status: "approved", proposed_by: "u7", approved_by: "u9", proposed_at: now, note: "District adoption" },
      { id: "ca2", course_id: "k1", state_standard_set_id: "ss2", status: "proposed", proposed_by: "u9", proposed_at: now }] };
    case "/api/learning/courses/k1/curriculum-coverage": return { data: { course_id: "k1", sets: [{ alignment_id: "ca1", state_standard_set_id: "ss1", totals: { standards: 2, covered: 1, gaps: 1 }, standards: [
      { id: "st1", code: "3.4A", grade_level: "3", description: "Multiply within 100.", covered: true, lesson_count: 2, assignment_count: 1 },
      { id: "st2", code: "3.4B", grade_level: "3", description: "Divide within 100.", covered: false, lesson_count: 0, assignment_count: 0 }] }] } };
  }
  if (lrn01) switch (pathname) {
    case "/api/resources/lr1/alignments": return { data: [{ id: "al1", resource_id: "lr1", learning_standard_id: "ls9", standard_code: "D.2.9", standard_description: "Add fractions",
      status: "proposed", proposed_by: "u9", proposed_at: now, note: "Chapter 2" }] };
    case "/api/state-standards/st1/resources": return { data: [{ id: "lr1", title: "Fractions picture book", type: "ebook", source: { name: "Open Library", url: "https://example.org/f" },
      license: { name: "CC BY 4.0" }, grades: ["2", "4"], subjects: ["Math"], audience: "everyone", version: "1", status: "published" }] };
  }
  if (ath15 && pathname === "/api/athletics/participation-report") {
    const c = n => ({ participants: { count: n, suppressed: n === null }, approvedTeamRegistrations: 3, contestsScheduled: 12, contestsVerified: 9, forfeits: 1, contestsCancelled: 2,
      contestsWithApprovedOfficials: 10, stateEntriesConfirmed: 1, statePlacements: 1, nationalEntriesConfirmed: 0, nationalPlacements: 0 });
    return { data: { districtId: "d1", schools: [{ schoolId: "s1", ...c(role === "superintendent" ? null : 41) }], ...(role === "superintendent" ? { districtTotal: c(null) } : {}) } };
  }
  if (ath12) switch (pathname) {
    case "/api/athletics/national-championships": return { data: [{ id: "nc1", associationRef: "us-nfhs", activityTitle: "Soccer", level: "varsity", name: "National Soccer Finals", format: "single_elimination",
      startsOn: "2099-05-01", endsOn: "2099-05-05", entryLimit: 8, sourceEvidence: "Governing body notice", status: "published", recordedBy: "u8", recordedAt: now }] };
    case "/api/athletics/national-championships/nc1/entries": return { data: [{ id: "ne1", championshipId: "nc1", schoolId: "s1", stateEntryId: "ce1", qualificationBasis: "state_finish",
      status: "entered", enteredBy: "u9", enteredAt: now }] };
    case "/api/athletics/championships/ch1/entries": return { data: [{ id: "ce1", championshipId: "ch1", schoolId: "s1", registrationId: "tr1", qualificationBasis: "automatic_bid",
      status: "confirmed", enteredBy: "u9", enteredAt: now, confirmedBy: "u8", confirmedAt: now, confirmationEvidence: "UIL list", finalPlacement: 1 }] };
  }
  if (ath11) switch (pathname) {
    case "/api/athletics/championships": return { data: [{ id: "ch1", associationRef: "us-tx-uil", activityTitle: "Soccer", level: "varsity", name: "UIL State Soccer", format: "single_elimination",
      startsOn: "2099-04-01", endsOn: "2099-04-10", entryLimit: 16, sourceEvidence: "UIL bracket notice", status: "published", recordedBy: "u8", recordedAt: now }] };
    case "/api/athletics/championships/ch1/entries": return { data: [{ id: "ce1", championshipId: "ch1", schoolId: "s1", registrationId: "tr1", qualificationBasis: "automatic_bid",
      status: "entered", enteredBy: "u9", enteredAt: now, seed: 2 }] };
  }
  if (ath10) switch (pathname) {
    case "/api/athletics/team-registrations": return { data: [{ id: "tr1", schoolId: "s1", activityId: "a1", associationRef: "us-tx-uil", membershipId: "am1", level: "varsity",
      effectiveFrom: "2026-08-01", effectiveTo: "2099-06-30", status: "approved", requestedBy: "u9", requestedAt: now, approvedBy: "u8", approvedAt: now, approvalEvidence: "UIL 55" }] };
    case "/api/athletics/contests": return { data: [{ id: "c1", schoolId: "s1", eventId: "e1", hostRegistrationId: "tr1", opponentName: "Hawks", contestKind: "conference", status: "scheduled",
      scheduledBy: "u9", scheduledAt: now, results: [{ id: "r1", contestId: "c1", homeScore: 3, awayScore: 1, outcome: "final", status: "reported", reportedBy: "u9", reportedAt: now }] }] };
  }
  // ATH-14 part C: medical action cards for traveling teams and the district sports slip. Each card carries an extra
  // clinicalText the API never sends, so the screens are shown never to print a field outside the four.
  if (ath14c && /medical-cards|\/trainer$|sports-slips/.test(pathname)) mcTrail.push(`${role} ${pathname}`);
  if (ath14c) {
    const sent = p => mcSent.some(x => x.path === p), soon = new Date(Date.now() + 864e5).toISOString();
    const game = (id, side) => ({ id, side, sport: "Falcons Soccer", level: "varsity", otherSchoolName: "Lakeside High", otherDistrictName: "Lakeside", startsAt: soon, expiresAt: null });
    const card = (id, athleteName, conditionName, whatToDo, medicineLocation, whoToCall) => ({ id, athleteName, conditionName, whatToDo, medicineLocation, whoToCall,
      clinicalText: "CLINICAL-SECRET diagnosis", receivedAt: now, expiresAt: soon, treatedAt: sent(`/api/athletics/medical-cards/${id}/treated`) ? now : null,
      treatedBy: sent(`/api/athletics/medical-cards/${id}/treated`) ? "Smoke Test" : null });
    const slip = { id: SS_ID, version: 1, seasonName: "Fall 2099", startsOn: "2099-08-01", endsOn: "2099-11-30", statementSha256: "b".repeat(64),
      statement: "When your child travels to a game in another district, their action card goes to the host school's athletic director and trainer." };
    switch (pathname) {
      case "/api/athletics/medical-cards/games": return { data: role === "nurse" ? [game("xg2", "send")] : role === "athletic_trainer" ? [game("xg1", "receive")] : [] };
      case "/api/athletics/medical-cards/home": return { data: role !== "athletic_trainer" ? [] : [{ id: "hc1", studentId: MC_ANA, athleteName: "Gia Hart", teams: ["Falcons Soccer"],
        conditionName: "Peanut allergy", whatToDo: "Use her EpiPen and call 911.", medicineLocation: "Front office", whoToCall: null, updatedAt: now, clinicalText: "CLINICAL-SECRET diagnosis" }] };
      case "/api/athletics/medical-cards/follow-ups": return { data: role !== "nurse" || sent("/api/athletics/medical-cards/mc9/log-updated") ? []
        : [{ id: "mc9", studentId: MC_ANA, athleteName: "Ana Ruiz", gameId: "xg2", otherSchoolName: "Lakeside High", startsAt: now, treatedAt: now }] };
      case "/api/athletics/cross-district-games/xg2/medical-cards/athletes": return { data: [
        { studentId: MC_ANA, name: "Ana Ruiz", slipSigned: true, cards: 1, sentAt: sent("/api/athletics/cross-district-games/xg2/medical-cards") ? now : null, treatedAt: null },
        { studentId: MC_BEN, name: "Ben Okafor", slipSigned: false, cards: 1, sentAt: null, treatedAt: null },
        { studentId: MC_CARA, name: "Cara Lin", slipSigned: true, cards: 0, sentAt: null, treatedAt: null }] };
      case "/api/athletics/cross-district-games/xg1/medical-cards": return { data: [
        card("mc1", "Dee Park", "Asthma", "Two puffs of her inhaler, then sit her down.", "Team bag", "Coach Lee, 555-0102"),
        card("mc2", "Eli Moss", "Bee sting allergy", "Use the EpiPen in the outer thigh and call 911.", "Coach's kit", null)] };
      case "/api/athletics/cross-district-games/xg1/trainer": return { data: { candidates: [{ id: MC_TRAINER, name: "Tess Trainer" }],
        trainer: mcSent.some(x => x.path === "/api/athletics/cross-district-games/xg1/trainer" && x.trainerId) ? { id: MC_TRAINER, name: "Tess Trainer" } : null } };
      case "/api/district/sports-slips": return { data: [{ ...slip, status: "open", createdAt: now, closedAt: null, granted: 3, declined: 1 }] };
      case "/api/family/sports-slips": return { data: [{ ...slip, studentId: SS_CHILD, studentName: "Alice A", decision: null, signedName: null, signedAt: null, signedByMe: false }] };
    }
  }
  if (ath13 && pathname === "/api/athletics/association-notices") return { data: ath13Notices(role) };
  if (ath14sa && pathname === "/api/district/associations") return { data: [
    { id: "sa1", name: "Florida High School Athletic Association", shortName: "FHSAA", state: "FL", status: "pending", vouches: 1, vouchedByUs: false, proposedByUs: false },
    { id: "sa2", name: "University Interscholastic League", shortName: "UIL", state: "TX", status: "active", vouches: 3, vouchedByUs: true, proposedByUs: true },
    { id: "sa4", name: "Arkansas Activities Association", shortName: "AAA", state: "AR", status: "active", vouches: 3, vouchedByUs: false, proposedByUs: false }] };
  if (ath14sa && pathname === "/api/district/association-links") return { data: [
    { associationId: "sa2", name: "University Interscholastic League", shortName: "UIL", state: "TX", linkedAt: "2026-12-01T15:00:00Z" }] };
  if (ath14b) switch (pathname) {
    case "/api/athletics/team-registrations": return { data: [{ id: "tr2", schoolId: "s1", activityId: "a1", associationRef: "us-tx-uil", membershipId: "am1", level: "varsity",
      effectiveFrom: "2026-08-01", effectiveTo: "2099-06-30", status: "approved", requestedBy: "u9", requestedAt: now, approvedBy: "u8", approvedAt: now, approvalEvidence: "UIL 55" }] };
    case "/api/athletics/challenges": return { data: { enabled: true, signingReady: true, director: role === "teacher", challenges: [{ id: "ch1", schoolId: "s1", schoolName: "Maple", activityId: "a1",
      sport: "Falcons Soccer", registrationId: "tr2", level: "varsity", associationRef: "us-tx-uil", genderDivision: "girls", groupingName: "District 12-4A", windowFrom: "2099-01-04", windowTo: "2099-01-31",
      homeAway: "home", note: "Saturdays preferred", contact: { email: "ad@maple.test" }, status: "open", reasonCode: null, postedAt: now, closedAt: null, sha256: "a".repeat(64) }] } };
    case "/api/athletics/challenge-board": return { data: { enabled: true, challenges: [{ id: "cb1", districtId: "d9", districtName: "Lakeside", schoolName: "Lakeside High", sport: "Soccer",
      level: "varsity", associationRef: "us-tx-uil", genderDivision: "girls", groupingName: null, windowFrom: "2099-02-01", windowTo: "2099-02-28", homeAway: "either", note: null,
      contact: { phone: "555-0100" }, postedAt: now }] } };
    case "/api/athletics/cross-district-games": return { data: [{ id: "xg1", schoolId: "s1", schoolName: "Maple", sport: "Falcons Soccer", activityId: "a1", registrationId: "tr2", level: "varsity",
      posted: true, otherDistrictName: "Lakeside", otherSchoolName: "Lakeside High", otherContact: { email: "ad@lake.test" }, ownContact: { email: "ad@maple.test" }, isHost: xdOversight !== "other",
      proposedStartsAt: new Date(Date.now() + 864e5).toISOString(), status: xdOversight ? "scheduled" : "proposed", reasonCode: null, confirmedAt: now, otherConfirmedAt: now,
      approvedAt: role === "superintendent" ? null : now, otherApprovedAt: now, contestId: null, createdAt: now }] };
    case "/api/athletics/cross-district-games/xg1/oversight": {
      const choices = [{ associationId: "sa2", name: "University Interscholastic League", shortName: "UIL" }, { associationId: "sa5", name: "Texas Association of Private and Parochial Schools", shortName: "TAPPS" }];
      const marked = xdSent.find(x => x.path === "/api/athletics/cross-district-games/xg1/oversight");
      return { data: xdOversight === "other" ? { overseenBy: choices[0], playoff: true, choices: [] }
        : { overseenBy: marked ? choices.find(c => c.associationId === marked.associationId) || null : null, playoff: marked?.playoff === true, choices } };
    }
    case "/api/athletics/cross-district-games/xg1/association-officials": return { data: [{ name: "Dana Cole", role: "referee", assignedAt: now }] };
    case "/api/athletics/cross-district-games/xg1/roster": return { data: { shared: true, canShare: true, asOf: now,
      athletes: [{ name: "Ana Ruiz", eligible: true }, { name: "Ben Okafor", eligible: false }] } };
    case "/api/sports/eligibility-policy": return role === "superintendent" ? { data: { minCoursePercent: 60, minAttendancePercent: 90, windowDays: 30, minRecords: 5,
      physicalRule: "block", physicalDays: 365, set: false, updatedAt: null } } : undefined;
    case "/api/district/athletic-exchange": return { data: { configured: false, enabled: false, stateModel: null, closedRetentionDays: null, stateRuleReference: null, shareEligibility: false, changedAt: null,
      signingReady: true, keyFingerprint: "0123456789abcdef0123456789abcdef", stateModels: ["signed_exchange", "shared_table"] } };
  }
  if (ath09) switch (pathname) {
    case "/api/athletics/team-registrations": return { data: [{ id: "tr1", schoolId: "s1", activityId: "a1", associationRef: "us-tx-uil", membershipId: "am1", level: "varsity",
      effectiveFrom: "2026-08-01", effectiveTo: "2027-06-30", status: "requested", requestedBy: "u9", requestedAt: now }] };
  }
  if (ath08) switch (pathname) {
    case "/api/athletics/officials": return { data: [{ id: "o1", associationRef: "us-tx-uil", registrationRef: "R-100", displayName: "Pat Official", activityScope: ["a1"],
      certifiedFrom: "2026-01-01", certifiedTo: "2099-12-31", certificationEvidence: "UIL registry", recordedBy: "u8", recordedAt: now, status: "active" }] };
    case "/api/athletics/official-assignments": return { data: [{ id: "oa1", schoolId: "s1", contestId: "e1", officialId: "o1", role: "referee", status: "requested", requestedBy: "u9", requestedAt: now }] };
  }
  if (ath05) switch (pathname) {
    case "/api/athletics/rulebooks": return { data: [{ id: "rb1", activityId: "a1", associationRef: "us-tx-uil", seasonLabel: "2026-27", effectiveFrom: "2026-08-01", effectiveTo: "2099-06-30",
      title: "Soccer Rules", editionLabel: "2026 edition", publisherUrl: "https://example.org/soccer", recordedBy: "u8", recordedAt: now, status: "active" }] };
    case "/api/athletics/rule-modifications": return { data: [{ id: "rm1", rulebookId: "rb1", sectionRef: "Rule 4-2", summary: "Shin guards optional in practice", rationale: "Heat policy",
      proposedBy: "u9", proposedAt: now, status: "proposed" }] };
  }
  if (ath04) switch (pathname) {
    case "/api/athletics/association-memberships": return { data: [{ id: "am1", schoolId: "s1", associationRef: "us-tx-uil", associationName: "University Interscholastic League", activityScope: ["a1"],
      effectiveFrom: "2026-08-01", effectiveTo: "2099-06-30", status: "active", requestedBy: "u9", requestedAt: now, approvedBy: "u8", approvedAt: now, approvalEvidence: "Board minutes 42" }] };
    case "/api/athletics/competition-groupings": return { data: [{ id: "g1", associationRef: "us-tx-uil", groupingType: "district", name: "District 12-4A", activityScope: ["a1"], exclusive: true,
      effectiveFrom: "2026-08-01", effectiveTo: "2099-06-30", recognitionEvidence: "UIL alignment 2026", status: "active", recordedBy: "u8", recordedAt: now }] };
    case "/api/athletics/competition-placements": return { data: [
      { id: "p1", schoolId: "s1", groupingId: "g1", activityId: "a1", effectiveFrom: "2026-08-01", effectiveTo: "2027-06-30", basis: "alignment", basisEvidence: "UIL letter 7", status: "requested", requestedBy: "u9", requestedAt: now },
      { id: "p2", schoolId: "s1", groupingId: "g1", activityId: "a1", effectiveFrom: "2025-08-01", effectiveTo: "2026-06-30", basis: "conference_vote", basisEvidence: "Vote of 3 May", status: "active", requestedBy: "u9", requestedAt: now, approvedBy: "u8", approvedAt: now }] };
  }
  if (ath03) switch (pathname) {
    case "/api/sports/my-roles": return { data: { athleticDirector: role === "teacher", coachOf: [] } };
    case "/api/schools": return { data: [{ id: "s1", name: "Maple", school_level: "elementary", status: "active" }] };
    case "/api/athletics/association-memberships": return { data: [
      { id: "am1", schoolId: "s1", associationRef: "us-tx-uil", associationName: "University Interscholastic League", activityScope: ["a1"], effectiveFrom: "2026-08-01", effectiveTo: "2027-06-30",
        status: "requested", requestedBy: "u9", requestedAt: now, membershipClass: "4A" },
      { id: "am2", schoolId: "s1", associationRef: "us-tx-tapps", associationName: "Texas Private Schools Association", activityScope: ["a1"], effectiveFrom: "2025-08-01", effectiveTo: "2026-06-30",
        status: "active", requestedBy: "u9", requestedAt: now, approvedBy: "u8", approvedAt: now, approvalEvidence: "Board minutes 42" }] };
  }
  if (withSchools) switch (pathname) {
    case "/api/schools": return { data: [{ id: "s1", name: "Maple", school_level: "elementary", status: "active" }] };
  }
  const budgetAvail = /^\/api\/finance\/school-budgets\/[^/]+\/lines\/[^/]+\/availability$/.exec(pathname);
  if (budgetAvail) return { data: { budgetLineId: pathname.split("/").slice(-2, -1)[0], amountCents: 100000, committedCents: 40000, remainingCents: 60000 } };
  switch (pathname) {
    case "/api/branding/current": return BRAND(role);
    // UI-01: the Apps view for leaders.
    case "/api/lti/grade-approvals": return { data: { policy: { enabled: true, teacherReviewRequired: true }, canApprove: role === "principal",
      approvals: [{ id: "g1", appId: "app1", appName: "Practice Tool", schoolId: "s1", schoolName: "Maple", approvedBy: "Pat Principal", approvedAt: now, scores30d: 3 }],
      candidates: role === "principal" ? [{ appId: "app2", appName: "Quiz Maker" }] : [] } };
    case "/api/apps": return { data: [{ id: "app3", name: "New LTI Tool", vendor: "Tool Co", integrationType: "lti13", registrationStatus: "pending" }] };
    case "/api/app-requests": return { data: [{ id: "r1", status: "pending" }] };
    case "/api/my/apps": return { data: [{ id: "a1", name: "Reading Room", category: "Reading", integrationType: "link" }, { id: "a2", name: "MathQuest", category: "Math", integrationType: "lti13" }] };
    case "/api/me": if (role === "private_school") return { userId: hsp10 ? HSP10[hsp10Who].userId : "u1", displayName: "Smoke Test", role: "private_school_member", membershipRole: "private_school_member", districtId: null, schoolId: null,
        tenantKind: "private_school", privateSchoolId: "ps1", privateSchoolRole: hsp10 ? HSP10[hsp10Who].role : "school_admin", privateSchoolStatus: "active" };
      return role === "homeschool" ? { userId: "u1", displayName: "Smoke Test", role: "family_member", membershipRole: "family_member", districtId: null, schoolId: null,
        tenantKind: "homeschool_family", familyId: "f1", familyRole: "owner" }
      : { userId: "u1", displayName: "Smoke Test", role: role === "vice_principal" ? "principal" : role, membershipRole: role, districtId: "d1", schoolId: mockSchool, memberships: [] };
    // HSP-03: an independent private school (school administrator).
    case "/api/private-school/me": return { data: { school: { id: "ps1", legalName: "Hillside Academy, Inc.", displayName: "Hillside Academy", status: "active", timeZone: "America/Chicago",
      websiteDomain: "hillside.example", domainVerified: true, branding: {} }, role: hsp10 ? HSP10[hsp10Who].role : "school_admin", campus: null, displayName: hsp10 ? HSP10[hsp10Who].name : "Smoke Test",
      learnersYouCanSee: 1, campuses: 1 } };
    case "/api/private-school/learners": return { data: [{ id: "pl1", campusId: "pc1", displayName: "Ava Lin", gradeLevel: "4", localNumber: "H-001", enrollmentStatus: "enrolled" }] };
    case "/api/private-school/campuses": return { data: [{ id: "pc1", name: "Main Campus", city: "Austin", status: "active" }] };
    case "/api/private-school/members": return { data: { members: [{ id: "pm1", role: "school_admin", name: "Smoke Test", you: true }, { id: "pm2", role: "registrar", name: "Rita Registrar", you: false }], invitations: [] } };
    case "/api/private-school/calendar": return { data: [{ id: "pe1", title: "First day of term", kind: "term_start", audience: "everyone", startsAt: now, endsAt: now }] };
    // HSP-04: admissions, classes, report cards and the week.
    case "/api/private-school/admissions": return { data: [{ id: "pa1", campusId: "pc1", kind: "new", applicantName: "Cy Park", gradeLevel: "4", schoolYear: "2027-2028", status: "under_review",
      waitlistPosition: null, documents: [{ label: "Birth certificate", received: true }, { label: "Records", received: false }], next: ["offered", "waitlisted", "not_offered", "withdrawn"] }] };
    case "/api/private-school/classes": return { data: [{ id: "pk1", campusId: "pc1", name: "Math 4", schoolYear: "2026-2027", term: "Fall", teacher: "Teacher S1", status: "active", size: 18 }] };
    case "/api/private-school/report-cards": return { data: [{ id: "prc1", learnerId: "pl1", learner: "Ava Lin", schoolYear: "2026-2027", term: "Fall", status: "draft", lines: [] }] };
    // HSP-06 part 2: compliance planning.
    case "/api/homeschool/compliance": return { data: { schoolYear: "2026-2027", disclaimer: "Requirements differ by place and change. This is a planning aid, not legal advice.", canAdopt: true, canCheck: true,
      profile: { id: "cp1", label: "Example plan (2026.1)", custom: false, retentionYears: 3, provenance: "From the platform's template, last reviewed 2026-11-01 by Reviewer.",
        template: { authority: { name: "Example Department of Education", url: "https://example.org" }, sources: [{ title: "Example statute", url: "https://example.org/s" }], retired: false } },
      instruction: { required: { days: 180 }, progress: [{ learnerId: "l1", learner: "Mia", days: 42, hours: 168, daysMet: false }] }, subjects: ["Reading"],
      deadlines: [{ key: "notice", label: "Notice of intent", due: "2026-08-15", status: "done", flag: null }],
      documents: [{ key: "att", label: "Attendance record", perLearner: [{ learnerId: "l1", learner: "Mia", status: "to_do" }] }], assessments: [] } };
    case "/api/private-school/compliance": return { data: { schoolYear: "2026-2027", disclaimer: "Requirements differ by place and change. This is a planning aid, not legal advice.", canAdopt: true, profile: null } };
    case "/api/private-school/compliance/templates": return { data: [] };
    // HSP-07 part 2: reading lists and school messages.
    case "/api/homeschool/learners/l1/reading": return { data: { canEdit: true, totals: { finishedThisSchoolYear: 3, reading: 1, minutes: 600 },
      books: [{ id: "b1", title: "Charlotte's Web", author: "E. B. White", status: "reading", minutes: 90 }, { id: "b2", title: "Holes", author: "Louis Sachar", status: "finished", finishedOn: "2026-11-01", minutes: 300 }] } };
    case "/api/private-school/messages": return { data: [{ id: "t1", subject: "Math homework", status: "open", learner: "Ava Lin", learnerId: "pl1", lastAt: now, unread: 2, participant: true }] };
    case "/api/private-school/messages/contacts": return { data: [{ membershipId: "pm2", name: "Rita Registrar", role: "registrar" }] };
    // HSP-07: co-ops.
    case "/api/homeschool/coops": return { data: [{ id: "k1", name: "Creek Co-op", role: "organizer", families: 3 }] };
    case "/api/homeschool/coop-attendance": return { data: [{ id: "ca1", present: true, learnerId: "l1", name: "Mia", session: "Science lab", coop: "Creek Co-op", startsAt: now, minutes: 120, logged: false }] };
    // HSP-06: learner transfers.
    case "/api/homeschool/transfers": return { data: [{ id: "x1", direction: "sent", learner: "Mia", from: "Ortiz Homeschool", to: "Hillside Academy", purpose: "enrollment", sections: ["courses", "work"],
      status: "accepted", items: 4, sourceLearnerId: "l1", preparedAt: now }] };
    case "/api/homeschool/learners/l1/transferred-records": return { data: [] };
    case "/api/private-school/transfers": return { data: [{ id: "x2", direction: "received", learner: "Mia Ortiz", from: "Ortiz Homeschool", to: "Hillside Academy", purpose: "enrollment",
      sections: ["courses", "attendance"], status: "accepted", items: 3, receiverLearnerId: "pl1", preparedAt: now }] };
    // HSP-05: billing for finance and the school admin.
    case "/api/private-school/billing/accounts": return { data: [{ id: "pba1", name: "Lin family", payer: "Gwen Lin", status: "active", balanceCents: 555000 }] };
    case "/api/private-school/billing/learners": return { data: [{ id: "pl1", displayName: "Ava Lin", enrolled: true }] };
    case "/api/private-school/billing/invoices": return { data: [{ id: "pbi1", accountId: "pba1", account: "Lin family", number: "INV-2026-0001", title: "Fall tuition", status: "issued", dueOn: "2027-09-01",
      totalCents: 1155000, paidCents: 600000, refundedCents: 0, balanceCents: 555000, lines: [{ id: "pbl1", kind: "tuition", description: "Fall tuition", learner: "Ava Lin", amountCents: 1200000, needsApproval: false, approved: false, needsVerification: false, verified: false },
        { id: "pbl2", kind: "aid", description: "Sibling discount", learner: null, amountCents: -45000, needsApproval: false, approved: true, needsVerification: false, verified: true }],
      payments: [{ id: "pbp1", amountCents: 600000, method: "check", reference: "Check 1001", receivedOn: "2026-11-20", receiptNumber: "RCT-2026-0001" }],
      refunds: [{ id: "pbr1", paymentId: "pbp1", amountCents: 25000, reason: "Activity cancelled", status: "requested" }] },
      { id: "pbi2", accountId: "pba1", account: "Lin family", number: null, title: "Spring tuition", status: "draft", totalCents: 1000, paidCents: 0, refundedCents: 0, balanceCents: 1000,
        lines: [{ id: "pbl3", kind: "discount", description: "Early payment", amountCents: -100, needsApproval: true, approved: false, needsVerification: true, verified: false }], payments: [], refunds: [] }] };
    case "/api/private-school/billing/providers": return { data: [{ id: "pbv1", provider: "square", label: "Square (front office)", accountReference: "sq-1", status: "proposed", verified: false }] };
    case "/api/private-school/billing/reconciliations": return { data: [{ id: "pbc1", from: "2026-11-01", to: "2026-11-20", totals: { receivedCents: 600000, refundedCents: 0, netCents: 600000 }, preparedBy: "Fran Finance", signedOffBy: null }] };
    case "/api/private-school/schedule": return { data: [{ classId: "pk1", name: "Math 4", weekday: 1, starts: "09:00", ends: "09:50", room: "12" }] };
    // HSP-01: a homeschool family session (owner).
    case "/api/homeschool/me": return { data: { family: { id: "f1", name: "Ortiz Homeschool", timeZone: "America/Chicago", jurisdiction: "US-TX" }, role: "owner", displayName: "Smoke Test",
      learners: [{ id: "l1", displayName: "Mia", gradeBand: "3", status: "active", authority: "full", upcomingThisWeek: 2 }], familyEventsThisWeek: 1 } };
    // HSP-02: one learner's plan, attendance and work.
    case "/api/homeschool/learners/l1/plan": return { data: { learner: { id: "l1", displayName: "Mia", gradeBand: "3", authority: "full" }, canTeach: true,
      courses: [{ id: "c1", title: "Algebra I", subject: "Math", schoolYear: "2026-2027", status: "active", finalGrade: null, credits: null }],
      goals: [{ id: "g1", courseId: "c1", text: "Two-step equations", status: "open" }] } };
    // SAFE-06: one active district alert, so axe sees the banner on every role's screens.
    case "/api/district-alerts": return { data: { canSend: false, alerts: [{ id: "da1", code: "weather", title: "Weather alert", isDrill: false, startedAt: now, message: "Weather in the area. Follow staff directions." }] } };
    // HSP-04 slice 3a: outside learning sites a school's principal approved.
    case "/api/school-sites": return { data: [{ id: "ss1", schoolId: "s1", title: "Fraction games", url: "https://www.ixl.com/math", status: "approved", proposedAt: now, provider: "IXL" },
      { id: "ss2", schoolId: "s1", title: "Reading practice", url: "https://www.abcmouse.com", status: "proposed", proposedAt: now, notes: "For grades 1 and 2" }] };
    // HSP-04: outside sites and a syllabus.
    case "/api/homeschool/learners/l1/syllabus": return { data: { canTeach: true, resources: [{ id: "r1", learnerId: "l1", title: "Algebra videos", url: "https://www.khanacademy.org/math/algebra", provider: "Khan Academy", notes: null }],
      items: [{ id: "i1", courseId: "c1", resourceId: "r1", position: 1, title: "Chapter 1 quiz", kind: "test", dueOn: "2026-12-01", points: 20, notes: null, status: "planned", grade: null },
        { id: "i2", courseId: "c1", resourceId: null, position: 2, title: "Lab report", kind: "project", dueOn: null, points: null, notes: null, status: "graded", grade: { workId: "w2", doneOn: "2026-11-30", score: 9, maxScore: 10, gradeLabel: null } }] } };
    case "/api/homeschool/learners/l1/attendance": return { data: { totals: { instructionalDays: 12, absentDays: 1, minutes: 2880, hours: 48, minutesByKind: {} },
      sessions: [{ id: "a1", day: "2026-11-25", minutes: 240, kind: "instruction", courseId: "c1", voided: false }] } };
    case "/api/homeschool/learners/l1/work": return { data: [{ id: "w1", courseId: "c1", title: "Unit 1 test", kind: "test", doneOn: "2026-11-24", score: 18, maxScore: 20, provenance: "parent_entered", voided: false }] };
    case "/api/homeschool/calendar": return { data: [{ id: "e1", learnerId: "l1", title: "Fractions", kind: "lesson", startsAt: now, endsAt: now, allDay: false, cancelled: false }] };
    case "/api/homeschool/learners": return { data: [{ id: "l1", displayName: "Mia", gradeBand: "3", status: "active", authority: "full" }, { id: "l2", displayName: "Theo", gradeBand: "12", status: "archived", authority: "full" }] };
    case "/api/homeschool/members": return { data: { members: [{ id: "m1", role: "owner", name: "Smoke Test", you: true }, { id: "m2", role: "co_educator", name: "Tutor Tess", you: false }], invitations: [] } };
    case "/api/session/contexts": return { data: { current: role === "homeschool" ? { kind: "homeschool_family", membershipId: "m1" }
      : role === "private_school" && hsp10 ? { kind: "private_school", membershipId: HSP10[hsp10Who].id } : { kind: "district" },
      contexts: [{ kind: "district", membershipId: "dm1", label: "Lakeside ISD · Maple", role: "parent" }, { kind: "homeschool_family", membershipId: "m1", label: "Ortiz Homeschool", role: "owner" }] } };
    case "/api/session": return { csrfToken: "smoke" };
    case "/api/safety/status": return { data: { incidents: liveLockdown ? [{ id: "inc1", schoolId: "s1", schoolName: "Maple", kind: "lockdown", label: "Lockdown", isDrill: true, status: liveStatus,
        startedAt: now, message: "Lock doors, lights off, out of sight.", audience: "staff", instructions: null }] : [], canInitiate: sosCaps, canLead: sosCaps,
        weather: sosCaps ? [{ id: "w1", schoolId: "s1", school: "Maple", event: "Tornado Warning", level: "warning", hazard: "tornado", hazardLabel: "Tornado warning", suggestedKind: "shelter",
          headline: "Tornado Warning issued until 8:15PM", instruction: "TAKE COVER NOW!", expires: now, prompt: true }] : [] } };
    // SAFE-10: the drill schedule (one with a drill run to complete it, one overdue), counts and school plans.
    case "/api/admin/sro-policy": return { data: { allowedSchoolIds: null, allSchoolsAllowed: true, requireSuperintendentApproval: false, updatedAt: null } };
    case "/api/safety/drills": return { data: [
      { id: "dr1", schoolId: "s1", kind: "lockdown", scheduledFor: "2099-01-15", status: "scheduled", incidentId: null, createdAt: "2026-01-01T00:00:00.000Z", endedAt: null },
      { id: "dr2", schoolId: "s1", kind: "hold", scheduledFor: "2026-01-02", status: "scheduled", incidentId: null, createdAt: "2026-01-01T00:00:00.000Z", endedAt: null },
      { id: "dr3", schoolId: "s1", kind: "evacuate", scheduledFor: "2026-02-01", status: "completed", incidentId: "inc8", createdAt: "2026-01-01T00:00:00.000Z", endedAt: now }] };
    case "/api/safety/incidents": return { data: [{ id: "inc9", schoolId: "s1", schoolName: "Maple", kind: "lockdown", label: "Lockdown", isDrill: true, status: "closed", startedAt: now, closedAt: now, debrief: null }] };
    case "/api/safety/drills/report": return { data: { from: "2026-01-01", to: "2026-12-31", completed: [{ schoolId: "s1", schoolName: "Maple", kind: "evacuate", completed: 2, lastOn: "2026-02-01" }],
      overdue: [{ schoolId: "s1", kind: "hold", overdue: 1 }] } };
    case "/api/safety/plans": return { data: [{ id: "pl-l2", schoolId: "s1", kind: "lockdown", version: 2, title: "Lockdown at Maple", body: "Lock the door.\nLights off, out of sight.", createdAt: now, approved: false },
      { id: "pl-e1", schoolId: "s1", kind: "evacuate", version: 1, title: "Evacuate to the field", body: "Leave by the nearest exit.", createdAt: now, approved: true, approvedAt: now, approvedBy: "u2" }] };
    case "/api/safety/weather": return { data: { enabled: true, running: true, canToggle: false, schools: [{ id: "s1", name: "Maple", lat: 39.7393, lon: -104.9903 }],
        alerts: [{ id: "w2", school: "Maple", event: "Wind Advisory", level: "advisory", prompt: false, expires: now }] } };
    // SAFE-01: room status.
    case "/api/safety/incidents/inc1/my-room": return { data: { incidentId: "inc1", live: true, rooms: [{ id: "r12", name: "Room 12", building: "North", kind: "classroom" }, { id: "r14", name: "Room 14", building: "North", kind: "classroom" }],
        suggestedRoomId: "r12", last: null } };
    case "/api/safety/incidents/inc1/rooms": return { data: { incident: { id: "inc1", kind: "lockdown", label: "Lockdown", isDrill: true, status: "active", schoolName: "Maple" },
        totals: { rooms: 2, reported: 1, secured: 0, not_secured: 0, needs_help: 1, moved: 0, students: 2, adults: 1, waiting: 1 },
        rooms: [{ roomId: "r12", name: "Room 12", building: "North", report: { status: "needs_help", need: "medical", students: 2, adults: 1, note: "Asthma", by: "Teacher S1", at: now } },
          { roomId: "r14", name: "Room 14", building: "North", report: null }] } };
    case "/api/safety/incidents/inc1/displays": return { data: { total: 3, switched: 2, devices: [{ id: "d1", name: "Front board", kind: "display", room: "Room 14", lastSeenAt: now, switched: false },
        { id: "d2", name: "Door kiosk", kind: "kiosk", room: "Room 12", lastSeenAt: now, switched: true }, { id: "d3", name: "Cart A", kind: "student_device", room: "Room 12", lastSeenAt: now, switched: true }] } };
    case "/api/safety/shelter-areas": return { data: { schoolId: "s1", canEdit: true, hazards: [{ key: "tornado", label: "Tornado warning" }, { key: "lightning", label: "Lightning" }],
        defaults: { tornado: { id: "a1", area: "Gym hallway", route: null, setBy: "Principal S1", setAt: now } },
        rooms: [{ id: "r12", name: "Room 12", building: "North", areas: { tornado: { id: "a2", area: "Interior hallway B", route: null, setBy: "Principal S1", setAt: now } } }, { id: "r14", name: "Room 14", building: "North", areas: {} }] } };
    case "/api/safety/incidents/inc1/rollcall": return { data: { incident: {}, learners: [{ studentId: "c9", name: "Alice A", grade: "3", status: null, note: null }], extras: [], submittedAt: null } };
    case "/api/safety/incidents/inc1/sro-status": return { data: { incident: {}, updates: [] } };
    case "/api/safety/incidents/inc1/sro-assignment": return { data: { incident: {}, officers: [], timeline: [] } };
    case "/api/safety/incidents/inc1/reunification-manifest": return { data: { incident: {}, summary: { enrolled: 3, accountedFor: 2, missing: 1, injured: 0, awaitingRollcall: 1, released: 1, awaitingGuardianRelease: 2 },
        learners: [{ studentId: "c1", name: "Alice A", grade: "3", rollcallStatus: "present", eligibleGuardians: 2, releasedAt: now, releasedTo: "Pat Parent" },
          { studentId: "c2", name: "Ben A", grade: "7", rollcallStatus: "missing", eligibleGuardians: 0, releasedAt: null, releasedTo: null },
          { studentId: "c3", name: "Cleo C", grade: "3", rollcallStatus: null, eligibleGuardians: 1, releasedAt: null, releasedTo: null }] } };
    case "/api/safety/incidents/inc1/board": return { data: { totals: { enrolled: 2, accounted: 1, present: 1, missing: 0, injured: 0, unaccounted: 1, extra: 0, released: 0 },
        missing: [], injured: [], teachers: [{ name: "Teacher S1", roster: 2, submittedAt: null }], unaccounted: [{ name: "Ben A", grade: "3" }], events: [] } };
    // TRN-09: counts only, and only for safety leads (the API refuses everyone else).
    case "/api/safety/incidents/inc1/transport-accountability": return ["principal", "vice_principal", "superintendent"].includes(role) ? { data: { incidentId: "inc1", schoolId: "s1",
        runs: [{ routeId: "rt1", routeName: "North", busLabel: "Bus 12", direction: "pm", counts: { riders: 4, boarded: 2, alighted: 1, notRiding: 0, onBoard: 2, expected: 1 } }] } } : null;
    // APP-02: one booked appointment, and one open time a guardian or teacher sees.
    case "/api/appointments": {
      const slot = { startsAt: "2030-01-08T20:00:00Z", endsAt: "2030-01-08T20:15:00Z", place: "Room 12", timezone: "America/New_York", school: "Maple", teacher: "Teacher One" };
      return { data: [{ ...slot, timeId: "at1", bookingId: "ab1", status: "booked", studentId: "c1", student: "Alice A", guardian: "Parent One" },
        ...(role === "teacher" ? [{ ...slot, timeId: "at2", bookingId: null, status: "open", studentId: null, student: null, guardian: null }] : [])] };
    }
    case "/api/appointments/open": return { data: [{ timeId: "at3", teacher: "Teacher Two", startsAt: "2030-01-09T20:00:00Z", endsAt: "2030-01-09T20:15:00Z", place: "Phone", timezone: "America/New_York" }] };
    case "/api/home": if (role === "parent") return { data: { children: [{ id: "c1", display_name: "Alice A", grade_level: "3", school_id: "s1", school_name: "Maple", absences_30d: 0, due_7d: 0, overdue: 0, to_acknowledge: 0 },
      { id: "c2", display_name: "Ben A", grade_level: "7", school_id: "s2", school_name: "Oak Middle", absences_30d: 1, due_7d: 2, overdue: 0, to_acknowledge: 0 }] } };
      return { data: { school_name: "Maple", students: 4, absent_today: 1, open_cases: 0, overdue_follow_ups: 0, pending_invitations: 0, schools: 1, urgent_cases: 0, absences_7d: 1 } };
    // TEACH-01: the district teacher network.
    case "/api/network/colleagues": return { data: { schools: [{ id: "s1", name: "Maple" }, { id: "s2", name: "Oak Middle" }],
      colleagues: [{ user_id: "u7", name: "Teacher Two", roles: ["teacher"], schools: [{ id: "s2", name: "Oak Middle" }] }, { user_id: "u8", name: "Principal P", roles: ["principal"], schools: [{ id: "s1", name: "Maple" }] }] } };
    case "/api/network/groups": return { data: [{ id: "g1", name: "Grade 4 math", description: "Fractions and decimals", members: 6, joined: true, started_at_school: "Oak Middle", started_by: "Teacher Two", last_message_at: now },
      { id: "g2", name: "Science fair", description: null, members: 3, joined: false, started_at_school: "Maple", started_by: "Principal P", last_message_at: now }] };
    // TEACH-02: the shared materials library.
    case "/api/materials": return { data: [{ id: "m1", kind: "lesson", title: "Fraction strips", subject: "Math", grade_level: "4", summary: "Hands-on start", version: 1, status: "shared", updated_at: now, author: "Teacher Two", school: "Oak Middle", mine: false, copies: 3, lessons: 1 },
      { id: "m2", kind: "unit", title: "Fractions", subject: "Math", grade_level: "4", summary: null, version: 2, status: "shared", updated_at: now, author: "Smoke Test", school: "Maple", mine: true, copies: 0, lessons: 2 }] };
    case "/api/materials/m1": return { data: { id: "m1", kind: "lesson", title: "Fraction strips", subject: "Math", grade_level: "4", summary: "Hands-on start", version: 1, status: "shared", author: "Teacher Two", school: "Oak Middle", mine: false, copies: 3,
      body: { title: "Fraction strips", objective: "Show equivalent fractions", content: "Fold strips.\nCompare lengths.", standards: [{ id: "sd1", code: "4.NF.A.1", description: "Equivalent fractions" }], sources: [] } } };
    // TEACH-03: co-written drafts.
    case "/api/drafts": return { data: [{ id: "d1", kind: "lesson", title: "Fraction strips", subject: "Math", grade_level: "4", version: 3, updated_at: now, updated_by: "Teacher Two", with_names: "Teacher Two" }] };
    case "/api/drafts/d1": return { data: { id: "d1", kind: "lesson", title: "Fraction strips", subject: "Math", gradeLevel: "4", version: 3, updatedAt: now, updatedBy: "Teacher Two",
      body: { title: "Fraction strips", objective: "Show halves", content: "Fold strips.", standards: [{ id: "sd1", code: "4.NF.A.1", description: "" }], sources: [] },
      editors: [{ user_id: "u1", name: "Smoke Test", school: "Maple" }, { user_id: "u7", name: "Teacher Two", school: "Oak Middle" }],
      revisions: [{ version: 3, edited_by: "Teacher Two", edited_at: now, merged: true }, { version: 2, edited_by: "Smoke Test", edited_at: now, merged: false }] } };
    // UI-04: a family with children at two schools and an account at each.
    case "/api/family/children": return { data: [{ id: "c1", display_name: "Alice A", grade_level: "3", school_id: "s1", school_name: "Maple", relationship: "parent" },
      { id: "c2", display_name: "Ben A", grade_level: "7", school_id: "s2", school_name: "Oak Middle", relationship: "parent" }] };
    case "/api/memberships": return { data: [{ id: "00000000-0000-4000-8000-0000000a0001", role: "parent", district_id: "d1", district_name: "Riverside", school_id: "s1", school_name: "Maple", current: role === "parent" && mockSchool === "s1" },
      { id: "00000000-0000-4000-8000-0000000a0002", role: "parent", district_id: "d1", district_name: "Riverside", school_id: "s2", school_name: "Oak Middle", current: role === "parent" && mockSchool === "s2" },
      // UI-05: a profile in another district.
      { id: "00000000-0000-4000-8000-0000000a0003", role: "teacher", district_id: "d2", district_name: "Hill County", school_id: "s9", school_name: "Hill Primary", current: false }] };
    case "/api/attendance": return { data: [{ id: "e1", event_date: today(), status: "absent", display_name: "Bob B" }] };
    case "/api/attendance/day": return { data: { date: today(), counts: { present: 3, absent: 1, tardy: 0, excused: 0 }, exceptions: [{ student_id: "s1", status: "absent", display_name: "Bob B" }] } };
    case "/api/school-operations/command-center": return { data: { summary: [], work: [{ id: "w1", domain: "facilities", kind: "repair", status: "open", priority: "high", summary: "Gym door", escalation_level: 0, created_at: now }] } };
    case "/api/facilities/assets": return { data: [] };
    // APP-13 (1.3): one inspection that opened a work order; one facilities schedule and one health office schedule (not shown).
    case "/api/facilities/inspections": return { data: [{ id: "fi1", school_id: "s1", area: "Gym", result: "needs_work", note: "Loose floor board", inspected_on: today(), work_id: "w1", created_at: now }] };
    // APP-13 (1.4): one low part; one maintenance staff member at the school.
    case "/api/facilities/parts": return { data: [{ id: "fp1", school_id: "s1", name: "Furnace filter", unit: "each", reorder_at: 4, on_hand: 3, low: true, created_at: now }] };
    case "/api/substitute-coverage/staff": return { data: [{ userId: "u7", displayName: "Sam Fix", role: "maintenance", schoolId: "s1" }, { userId: "u9", displayName: "Tess Teacher", role: "teacher", schoolId: "s1" }] };
    case "/api/school-operations/schedules": return { data: [
      { id: "ps1", school_id: "s1", domain: "facilities", kind: "repair", summary: "Change HVAC filters", priority: "normal", cadence: "monthly", next_run_at: now, active: true, created_at: now },
      { id: "ps2", school_id: "s1", domain: "health_office", kind: "supply", summary: "Restock first-aid kits", priority: "normal", cadence: "weekly", next_run_at: now, active: true, created_at: now }] };
    case "/api/staff-workspace": return { data: {
      tasks: role === "teacher" ? [{ id: "tk1", domain: "library", kind: "follow_up", status: "open", priority: "high", summary: "Reshelve overnight returns", due_at: null, assigned_to: "u1" }] : [],
      checklists: role === "teacher" ? [
        { id: "cl1", title: "Morning Library Check", domain: "library", cadence: "daily", item_id: "cli1", label: "Unlock media cart", position: 0, completed_at: null },
        { id: "cl2", title: "Transport sweep", domain: "transport", cadence: "daily", item_id: "cli2", label: "Confirm bus 12 arrival board", position: 0, completed_at: null }
      ] : [],
      handoffs: role === "teacher" ? [{ id: "sh1", domain: "library", summary: "Cart ready", next_action: "Shelve returns", from_user_id: "u8", to_user_id: "u1", acknowledged_at: null, created_at: now }] : [],
      announcements: []
    } };
    case "/api/arrival/today": return { data: role === "teacher" ? [
      { id: "ah1", student_id: "c1", display_name: "Alice A", grade_level: "3", method: "bus", status: "pending", initiated_at: now }
    ] : [] };
    case "/api/access-reviews": return { data: { staff: role === "principal" || role === "superintendent" || role === "it_admin" ? [
      { membership_id: "m1", user_id: "u-teacher", display_name: "Teacher S1", role: "teacher", school_id: "s1", membership_status: "active" }
    ] : [], windows: [] } };
    case "/api/employee-checklists": return { data: [] };
    case "/api/staff-management": return { data: { absences: [], shifts: role === "teacher" ? [
      { id: "shift1", staff_user_id: "u1", display_name: "Smoke Test", shift_date: today(), starts_at: "08:00", ends_at: "09:00", department: "library", assignment: "Morning library check-in", status: "scheduled" }
    ] : [], coverage: [], staffing: [] } };
    case "/api/transport/substitute-handoffs": return { data: [{ id: "h1", route_id: "rt1", service_date: "2026-12-22", substitute_user_id: "u-driver", status: "active" }] };
    case "/api/transport/today": return { data: { routes: role === "driver" || role === "superintendent" ? [
      { id: "rt1", name: "North", bus_label: "Bus 12", direction: "am", school_id: "s1", school_name: "Maple", stops: [], counts: { onBoard: 0, expected: 12, alighted: 0, notRiding: 2 } }
    ] : [], riders: role === "teacher" ? [
      { display_name: "Alice A", bus_label: "Bus 12", route_name: "North", direction: "am", stop_name: "Oak St", status: "boarded" }
    ] : [] } };
    // TRN-02 (0.6): driver assignment and weekly plans for principals and the superintendent.
    case "/api/transport/routes": return { data: [{ id: "rt1", name: "North", bus_label: "Bus 12", direction: "am", school_id: "s1", driver_user_id: "u-driver", driver_name: "Dana Driver", status: "active", stops: [] }] };
    case "/api/transport/driver-schedules": return { data: [{ id: "ds1", school_id: "s1", route_id: "rt1", route_name: "North", bus_label: "Bus 12", weekday: 1, direction: "am",
      driver_user_id: "u-driver", status: "proposed", proposed_by: "u1", proposed_at: now, decided_by: null, decided_at: null }] };
    case "/api/users": return { data: [{ id: "u-driver", displayName: "Dana Driver", status: "active", memberships: [{ id: "m-driver", role: "driver", schoolId: "s1", status: "active" }] }], page: { limit: 1000, offset: 0, nextOffset: null } };
    // TRN-05 (4.3): bus incident reports; leaders follow up an open report and close a followed-up one.
    case "/api/transport/incident-reports": return { data: [
      { id: "ti1", schoolId: "s1", routeId: "rt1", kind: "breakdown", summary: "Flat tyre on the way in", ridersOnBoard: 14, occurredAt: now, reportedBy: "u-driver", reportedAt: now, status: "open" },
      { id: "ti2", schoolId: "s1", routeId: "rt1", kind: "delay", summary: "Road works on Oak St", occurredAt: now, reportedBy: "u-driver", reportedAt: now, status: "followed_up", followUpNote: "Families told", followUpAt: now }] };
    // TRN-08 (0.9): the dismissal and transport crew; crew roles are named in this mock.
    case "/api/dismissal-crew": return { data: { crew: [{ id: "dc1", schoolId: "s1", userId: "u-sro", role: "sro", addedBy: "u1", addedAt: now, displayName: "Sam Officer" }],
      eligible: role === "principal" ? [{ userId: "u-couns", role: "counselor", displayName: "Casey Counselor" }] : [] } };
    // VISIT-01: the visitor desk. A test with its own data sets state.visitors.
    case "/api/visitors/me": return { data: { worksDesk: role === "principal", namesStaff: role === "principal", keepsList: role === "principal", decides: role === "principal", readsRoster: role === "principal", viewsIds: role === "principal" } };
    case "/api/visitors": return { data: { suspended: false, badge: "none", onSite: [], waiting: [], left: [] } };
    case "/api/visitors/checks": case "/api/visitors/no-entry": case "/api/visitors/warnings": case "/api/visitors/id-images": case "/api/visitors/tablets": return { data: [] };
    case "/api/visitors/state-lists": return { data: { canChange: role === "superintendent", running: true, lists: [{ state: "GA", name: "Georgia", agency: "Georgia Bureau of Investigation", enabled: true, loadedAt: "2026-12-01T09:00:00Z", entries: 4, problem: "unreachable" }] } };
    case "/api/visitors/staff": return { data: { staff: [], eligible: [] } };
    case "/api/safety/incidents/inc1/visitors": return { data: { canMark: role !== "superintendent", visitors: [], totals: { visitors: 0, accounted: 0, notFound: 0, left: 0, unmarked: 0 } } };
    case "/api/dismissal-crew/me": return { data: { onCrew: ["sro", "counselor", "school_secretary"].includes(role) } };
    case "/api/christie/path": return { data: { learner: { grade: "4" }, skills: [], activeSessionId: null } };
    case "/api/christie/copilot": return { data: { suggestions: [], note: "", bySkill: [] } };
    case "/api/learning/courses": return { data: { courses: [] } };
    case "/api/pickup/family": return { data: { children: [] } };
    case "/api/pickup/queue": return { data: { incident: null, waiting: role === "teacher" ? [
      { name: "Bob B", grade: "3" }
    ] : [], released: [], blocked: 0, denied: 0, earlyDismissals: [] } };
    case "/api/learning/review": return { data: { attempts: [] } };
    // Student app Phase C: a learner's grades and progress.
    case "/api/learning/progress": return role !== "pupil" ? { data: { children: [] } } : { data: { learner: { id: "c1", name: "Alice A", grade: "3" }, fundFootnote: null, corrections: 1, accommodations: { extraTimePct: 25, readAloud: false },
      courses: [{ id: "k1", title: "Math 3", subject: "Math", term: "Fall", teacher: "Teacher S1", missing: 1, grade: { percent: 88, letter: "B", categories: [{ name: "Classwork", weight: 40, percent: 90, used: true }, { name: "Quizzes", weight: 60, percent: null, used: false }] },
        mastery: { mastered: 1, total: 2, average: 70 }, standards: [{ id: "st1", code: "4.NF.A.1", description: "Summary: equivalent fractions", mastery: 84, level: "mastered" }], recent: [],
        counts: { graded: 1, waiting: 1, inProgress: 0, missing: 1, notStarted: 0 },
        work: [{ id: "w1", title: "Poster", kind: "work", category: "Classwork", points: 4, dueAt: now, status: "graded", earned: 4, feedback: "Lovely poster.", missing: false, counted: true },
          { id: "w2", title: "Reading log", kind: "work", category: "Classwork", points: 10, dueAt: now, status: "not_started", earned: null, feedback: null, missing: true, counted: false },
          { id: "q1", title: "Fractions quiz", kind: "quiz", category: "Quizzes", points: 5, dueAt: null, status: "needs_review", earned: null, feedback: null, missing: false, counted: false, attempts: 1, maxAttempts: 2, retakePolicy: "highest", canRetake: true }] }],
      finalGrades: [{ id: "f2", course_id: "k0", course: "Math 2", term: "Spring", course_status: "archived", percent: 88, letter: "B", posted_at: now, reason: "Late work policy applied after review.", supersedes: "f1", edal_entry_id: null, replaced_letter: "A", replaced_percent: 92 }],
      records: { reading: [{ on: "2025-09-10", band: "At benchmark", window: "fall", program: "Early reading", screener: "Synthetic screener", schoolYear: "2025-2026" }],
        careerPrograms: [{ title: "Welding", status: "active", cluster: "advanced_manufacturing", startedOn: "2025-09-01", coursesCompleted: 1 }], readiness: [{ on: "2025-10-02", label: "Attended a career fair" }],
        industryCredentials: [{ on: "2025-11-03", label: "CPR, First Aid and AED", expiresOn: "2027-11-03" }] },
      credentials: [], practice: [{ skillId: "sk1", title: "Skip counting", subject: "Math", estimate: 62, attempts: 4 }] } };
    case "/api/notifications": return ["nurse", "athletic_trainer"].includes(role) // ATH-07: the 30-day expiry notice
      ? { data: { unread: 1, items: [{ id: "n1", kind: "health", title: "Sports clearance", body: "Gia's sports physical expires on 12 Aug 2027.", ref_type: "sports_clearance", created_at: now, read_at: null }] } }
      : { data: { unread: 0, items: [] } };
    case "/api/ai/status": return { data: { provider: "local", budget: { district: { used: 100, cap: 200000 }, you: { used: 50, cap: 20000 } },
      usecases: [{ id: "lesson_draft", label: "Lesson draft", enabled: true, input: { min: 3, max: 500 } }, { id: "ops_brief", label: "Operations brief", enabled: true, input: null }] } };
    case "/api/edison/trends": return { data: { scope: "school", days: 10, k: 5, withheld: 1, briefEnabled: true, schools: [{ label: "School 1", schoolId: "s1", name: "Maple", today: today(), enrolled: 120,
      attendance: [{ date: today(), total: 120, counts: { present: 100, absent: 12, tardy: 8 }, suppressed: [] }, { date: today(), total: null, counts: {}, suppressed: ["present"] }],
      transport: { date: today(), riders: 40, counts: { boarded: 35, no_checkin: 5 }, suppressed: [] } }] } };
    case "/api/ai/policy": return { data: { canEdit: role === "superintendent", provider: "local", usage30d: [{ usecase: "lesson_draft", calls: 4, tokens: 1800 }],
      policy: { enabled_usecases: ["lesson_draft"], daily_token_cap: 200000, user_daily_token_cap: 20000 },
      usecases: [{ id: "lesson_draft", label: "Lesson draft", roles: ["teacher"] }, { id: "ops_brief", label: "Operations brief", roles: ["principal"] }] } };
    case "/api/edge/updates": return { data: { canApprove: ["superintendent", "it_admin"].includes(role),
      policy: { require_approval: true, min_canaries: 2, soak_hours: 24 }, fleet: [{ version: "45.20261110.3.0", cohort: "canary", devices: 2 }],
      releases: [{ id: "r1", version: "45.20261117.3.0", stage: "canary", approved_at: now, approved_by_name: "Supt",
        gate: { ready: false, blockers: ["1 of 2 canaries healthy on it"], soaked: 0, required: 2, soakHours: 24 } },
        { id: "r0", version: "45.20261110.3.0", stage: "promoted", approved_at: now, promoted_at: now, approved_by_name: "Supt", promoted_by_name: "IT" }] } };
    // FED-06: the district's exchange gateway side.
    case "/api/district/exchange": return { data: { configured: true, publicKey: "TEST-PUBLIC-KEY", fingerprint: "1a".repeat(16),
      datasets: { enrollment_by_grade: { name: "Enrollment by school and grade" }, sports_participation: { name: "Students on sports rosters, by school" } },
      purposes: { state_reporting: "Required state reporting" }, minCellFloor: 5, defaultMinCell: 10, termsKeyConfigured: true } };
    // FED-05: a policy bundle received from Master Control.
    case "/api/district/policy-bundles": { const b = { id: "pbr1", bundleId: "pb-1", releaseId: "rel-1", version: 2, kind: "release", issuedAt: now, effectiveFrom: now,
      issuer: "Texas Education Agency", receivedAt: now, receivedBy: "Supt One", policies: [{ id: "security.mfa.required_for_staff", value: true, locked_by: "ps-1" }, { id: "ui.default_locale", value: "en-US", locked_by: null }] };
      return { data: { configured: true, fingerprint: "0f".repeat(16), latest: b, bundles: [b, { ...b, id: "pbr0", version: 1 }] } }; }
    // SPORT-05: one athletic association agreement, read once.
    case "/api/district/athletic-associations": return { data: { signingConfigured: true, fingerprint: "ab".repeat(16), agreements: [{ id: "ag1", associationRef: "uil-tx",
      associationName: "University Interscholastic League", purpose: "eligibility_verification", legalBasis: "UIL Constitution", effectiveFrom: now, effectiveTo: now, status: "active",
      inForce: true, consents: 12, reads: [{ action: "read", outcome: "allowed", reason: null, at: now }] }] } };
    // FED-07: the jurisdiction rules in force, under a state legal hold.
    case "/api/district/jurisdiction-rules": return { data: { bundleVersion: 2, jurisdictionId: "US-TX", effectiveFrom: now, auditYears: 7, closedCaseYears: 0, safetyYears: 5, historyYears: 10,
      legalHold: true, consentRequired: true, residency: { scope: "in_state", status: "met", declaredLocation: "US-TX", jurisdictionId: "US-TX" } } };
    case "/api/integrations/connectors": return { data: { enabled: true, schools: [{ id: "s1", name: "Maple" }],
      teachers: [{ id: "u7", name: "Teacher S1", email: "t1@d1.test", school: "Maple" }], connectors: [
      { id: "c1", kind: "oneroster", name: "District SIS", baseUrl: "https://sis.example.org/ims/oneroster/rostering/v1p2", status: "active", updatedBy: "IT", approvedBy: "Supt", canApprove: false, lastSyncAt: now, lastSyncStatus: "completed", schoolMap: [],
        dataScope: ["students", "class_rosters"], staffMap: [] },
      { id: "c2", kind: "edfi", name: "State Ed-Fi", baseUrl: "https://edfi.example.org/api/data", status: "pending_approval", updatedBy: "IT", canApprove: true, schoolMap: [] }] } };
    case "/api/integrations/connectors/c1/schedule": return { data: syncSchedule };
    // SIS-04: a preview with class rosters and one unmatched teacher.
    case "/api/integrations/connectors/c1/sync": return { data: { runId: "r1", mode: "preview", rejected: [{ externalId: "u-x", reason: "student_not_imported" }],
      externalSchools: [], counts: { studentsFetched: 3, toImport: 2, notMapped: 0, rejected: 1,
        rosters: { sectionsFetched: 4, sectionsNotMapped: 0, enrollmentsFetched: 20, teachersUnmatched: 1, rosterLinks: 15, toAdd: 12, toRemove: 1, keptManual: 2 } },
      unmatchedTeachers: [{ externalId: "tch-2", reason: "no_matching_eduos_teacher", name: "New Hire", email: "new.hire@d1.test" }] } };
    // 37.7.0 commerce (sandbox) screens.
    // COACH-01: a team the teacher coaches; the coach workspace; its staff list.
    case "/api/students/s1/physical-forms": return { data: [{ id: "f1", waiting: true, scannedAt: "2026-12-01T12:00:00Z" }] };
    // ATH-07 slice 4: the nurse's and trainer's hold list, and a guardian's plain step list.
    case "/api/students/s1/return-to-play": return { data: { cleared: false, credentials: ["MD", "DO", "NP", "PA"],
      steps: ["Light aerobic activity", "Moderate activity", "Heavy non-contact activity", "Full-contact practice", "Return to competition"],
      holds: [{ id: "h1", reason: "concussion", placedAt: "2026-12-18T15:00:00Z", placedBy: "Nora Nurse", liftedAt: null, liftedBy: null, credential: null,
        steps: [{ stepNo: 1, name: "Light aerobic activity", doneOn: "2026-12-20" }] }] } };
    case "/api/students/c1/return-to-play": return { data: { cleared: false, holds: [{ placedOn: "2026-12-18",
      steps: [{ name: "Light aerobic activity", doneOn: "2026-12-20" }, { name: "Moderate activity", doneOn: null }] }] } };
    case "/api/sports/physical-teams": return { data: [{ id: "a1", title: "Falcons Soccer" }] };
    case "/api/activities/a1/physicals": return { data: { students: [{ studentId: "s1", name: "Gia Hart", status: "missing" }], summary: { missing: 1 } } };
    case "/api/schools/s1/athletic-directors": return { data: { directors: [], candidates: [{ userId: "u9", name: "Tess Teacher", role: "teacher" }] } };
    // OPS-11: the server's own field names, so the card can't drift from them.
    case "/api/programs": return { data: [{ id: "pg1", school_id: "s1", title: "Homework club", days: ["mon", "wed"], starts_at: "15:00", ends_at: "16:30", capacity: 20, enrolled: 1, status: "published" },
      { id: "pg2", school_id: "s1", title: "Early birds", days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], starts_at: "07:00", ends_at: "08:00", capacity: 10, enrolled: 0, status: "published" }] };
    case "/api/programs/pg1/enrollments": return { data: [{ id: "pe1", student_id: "c1", display_name: "Alice A", status: "requested" }] };
    case "/api/activity-alerts": return { data: [{ id: "al1", studentName: "Alice A", activityTitle: "Homework club" }] };
    case "/api/volunteers": return { data: [{ id: "vc1", userId: "vu1", name: "Val Helper", expiresOn: "2099-06-30", expired: false, adultIdSeen: true },
      { id: "vc2", userId: "vu2", name: "Olive Early", expiresOn: "2099-06-30", expired: false, adultIdSeen: false }] };
    case "/api/volunteers/my-activities": return { data: [{ activityId: "pg1", title: "Homework club", kind: "program", meetsToday: true }] };
    case "/api/field-trips": return { data: [{ id: "t1", school_id: "s1", title: "Museum day", destination: "City Museum", trip_date: "2099-03-04", departs_at: "09:00", returns_at: "14:00", status: "approved", granted: 0, asked: 1, declined: 0 }] };
    case "/api/field-trips/t1/permissions": return { data: [{ id: "tp1", student_id: "c1", display_name: "Alice A", status: "asked" }] };
    case "/api/field-trips/t1/buses": return { data: [{ route_id: "r1", name: "North", bus_label: "Bus 12", direction: "am", linked: true }, { route_id: "r2", name: "South", bus_label: "Bus 14", direction: "pm", linked: false }] };
    case "/api/activities": return { data: [{ id: "a1", school_id: "s1", schoolId: "s1", kind: "sport", title: "Falcons Soccer", description: "", grade_min: null, grade_max: null, meeting_details: "Mon/Wed 3:30", status: "published", member_count: 2, school_name: "Maple", ...(role === "pupil" ? { myStatus: "active" } : {}) }] };
    // Student app Phase D: a learner's own loans for the Today card.
    // APP-09 (1.2a, 1.2b): the desk's holds, overdue books and the notices sent.
    case "/api/library/reservations": return { data: [{ id: "rs1", item_id: "i1", title: "Holes", status: "queued", created_at: now }, { id: "rs2", item_id: "i2", title: "Wonder", status: "ready", created_at: now, ready_at: now }] };
    case "/api/library/overdue": return { data: [{ id: "ol1", title: "Matilda", barcode: "3900009", due_at: now }] };
    case "/api/library/notices": return { data: [{ id: "nt1", notice_type: "overdue_digest", notice_date: today(), title: "Matilda" }] };
    // APP-09 (1.2c): a learner's reading log; u1 (the signed-in user) added Holes, someone else added Wonder.
    case "/api/library/reading/students": return { data: [{ id: "c9", display_name: "Alice A", grade_level: "10" }] }; // the librarian's search: no school or number
    case "/api/library/reading/c9": return { data: { records: [{ id: "rr1", item_id: "i1", title: "Holes", reading_grade: 4, finished_on: today(), recorded_by: "u1", recorded_at: now },
      { id: "rr2", item_id: null, title: "Wonder", reading_grade: null, finished_on: today(), recorded_by: "u9", recorded_at: now }], byGrade: [{ readingGrade: 4, books: 1 }, { readingGrade: null, books: 1 }] } };
    case "/api/library/my-loans": return { data: role === "pupil" ? [{ id: "ln1", title: "Charlotte's Web", due_at: now, returned_at: null, overdue: true, status: "checked_out" }] : [] };
    case "/api/sports/my-roles": return { data: { athleticDirector: false, coachOf: role === "teacher" || role === "coach" ? ["a1"] : [] } };
    case "/api/activities/a1/staff": return { data: [{ user_id: "u7", name: "Teacher Two", staff_role: "coach", home_school: "Oak Middle", visiting: true }] };
    case "/api/coach/teams": return { data: { teams: [{ id: "a1", kind: "sport", title: "Falcons Soccer", role: "coach", meetingDetails: "Mon/Wed 3:30", status: "published",
        events: [{ id: "e1", title: "Home game", starts_at: new Date(Date.now() + 864e5).toISOString(), venue: "Field" }], results: [{ title: "Opener", starts_at: now, opponent: "Hawks", home_score: 2, away_score: 1, status: "published" }],
        slip: { id: "sl1", title: "Away trip", granted: 1, declined: 0, pending: 1 },
        roster: [{ studentId: "c1", name: "Alice A", grade: "3", jersey: 9, eligibility: "eligible", slip: "granted" }, { studentId: "c2", name: "Bob B", grade: "3", jersey: null, eligibility: "not_enough_records", slip: "pending" }] }],
      elsewhere: role === "coach" ? [] : [{ membership_id: "00000000-0000-4000-8000-0000000a0009", school_id: "s9", school: "Hill Primary" }] } };
    // COACH-02: a coach's plans and the coaching library.
    case "/api/coaching/plans": return { data: [{ id: "cp1", kind: "practice", title: "Tuesday practice", sport: "Soccer", level: "JV", teamId: "a1", version: 2, minutes: 15, items: 2, adaptedFrom: null, updatedAt: now }] };
    case "/api/coaching/plans/cp1": return { data: { id: "cp1", kind: "practice", title: "Tuesday practice", sport: "Soccer", level: "JV", teamId: "a1", version: 2, minutes: 15, items: 2, adaptedFrom: null, updatedAt: now,
      body: { summary: "Possession day", items: [{ kind: "drill", title: "Rondo 5v2", minutes: 10, description: "Keep-away", equipment: "8 cones" }, { kind: "play", title: "Corner: near post", minutes: 5, description: "", equipment: "" }] } } };
    case "/api/coaching/library": return { data: [{ id: "sm9", kind: "playbook", title: "Set pieces", sport: "Soccer", level: "Var", summary: "Corners and free kicks", version: 1, updated_at: now, author: "Teacher Two", school: "Oak Middle", mine: false, copies: 4,
      body: { summary: null, items: [{ kind: "play", title: "Near-post corner", minutes: null, description: "Runner to the near post", equipment: "" }] } }] };
    // Teacher Dashboard (Phase 1): unified command center summary.
    case "/api/teacher/dashboard": return { data: {
      school: { id: "s1", name: "Maple", timezone: "America/New_York" },
      date: "2026-11-25",
      overview: {
        students: 20, attendanceMarkedToday: 18, absences7d: 2, myOpenCases: 1, coursesCount: 1,
        courses: [{ id: "co1", title: "Grade 4 Math", subject: "Math", gradeLevel: "4", students: 20, toReview: 1, toGrade: 2, planId: "cp1", planStatus: "ready", planTitle: "Fractions", planBlocks: 3 }],
        scheduleToday: [{ slotId: "tt1", roomId: "rm1", room: "Room 101", starts: "08:00", ends: "09:00", label: "Math 3", courseId: "co1", course: "Grade 4 Math", now: true }],
        upcomingShifts: [{ id: "sh1", shift_date: "2026-11-25", starts_at: now, ends_at: now, department: "library", assignment: "Morning library check-in", status: "scheduled" }],
        upcomingEvents: [{ id: "ev1", title: "Science Showcase", starts_at: new Date(Date.now() + 864e5).toISOString(), ends_at: new Date(Date.now() + 900e5).toISOString(), venue: "Gym", status: "published" }]
      },
      classroom: { assignedRooms: 1, connectedRooms: 1, checkinsToday: 1, rooms: [{ id: "rm1", name: "Room 101", kind: "classroom", now: true, deviceCount: 2, paired: true, controller: "My phone" }] },
      transportation: { busRidersCount: 1, busRiders: [{ studentId: "c1", displayName: "Alice A", busLabel: "Bus 12", routeName: "North", direction: "am", stopName: "Oak St", status: "boarded" }], arrivalsTotal: 1, arrivalsPending: 1, busArrivalsPending: 1, carArrivalsPending: 0, pickupWaitingCount: 1, pendingArrivals: [{ id: "ah1", studentId: "c1", displayName: "Alice A", gradeLevel: "3", method: "bus", status: "pending", initiatedAt: now }] },
      duties: [
        { domain: "library", label: "Library / media center", shiftsToday: 1, checklistsTotal: 2, checklistsCompleted: 1, openTasks: 1 },
        { domain: "meal_service", label: "Lunchroom", shiftsToday: 0, checklistsTotal: 1, checklistsCompleted: 1, openTasks: 0 },
        { domain: "transport", label: "Transport", shiftsToday: 0, checklistsTotal: 1, checklistsCompleted: 0, openTasks: 1 },
        { domain: "general", label: "General staff", shiftsToday: 0, checklistsTotal: 1, checklistsCompleted: 0, openTasks: 0 }
      ],
      workQueue: {
        toGrade: 2, quizzesToReview: 1, openAssignments: 3, draftAssignments: 1, tutoringFlagged: 1, historyDrafts: 1, openTasks: 2, incompleteChecklists: 3, pendingHandoffs: 1, unplannedCourses: 0,
        items: [{ kind: "grading", title: "Grade submitted work", detail: "2 submission(s) waiting", count: 2, target: "grading", priority: "high" }],
        checklistItems: [{ itemId: "cli1", checklistId: "cl1", title: "Morning Library Check", label: "Unlock media cart", domain: "library" }]
      },
      connections: { unreadMessages: 2, pendingHandoffsCount: 1, recentHandoffs: [{ id: "h1", domain: "library", summary: "Cart ready", next_action: "Shelve returns", acknowledged_at: null, created_at: now }], recentAnnouncements: [{ id: "sa1", title: "Staff briefing", body: "Meet at 8:00 AM", scope: "school", created_at: now, author_name: "Pat Principal" }] },
      alerts: { unreadNotifications: 1, notifications: [{ id: "n1", kind: "announcement", title: "Bus 12 delayed 5m", body: "Updated arrival time", created_at: now, read_at: null }], safetyIncidents: [], urgentTasksCount: 0, urgentTasks: [], pendingArrivalsCount: 1, weatherPassOn: true, weatherAdvisories: [{ id: "wx1", event: "Winter Weather Advisory", level: "advisory", headline: "Snow expected this afternoon", expires: now }] }
    } };
    // DEV-01: rooms and the classroom device registry.
    case "/api/rooms": return { data: [{ id: "rm1", schoolId: "s1", school: "Maple", name: "Room 101", building: "Main", capacity: 28, devices: [{ id: "dv1", kind: "display", name: "Front board" }] }] };
    case "/api/devices": return { data: [
      { id: "dv2", schoolId: "s1", school: "Maple", kind: "student_device", name: "Cart A", maker: null, model: null, serial: null, capabilities: ["lock", "unlock", "open_link", "focus"], status: "pending", roomId: null, room: null, requestedBy: "Principal S1", requestedAt: now },
      { id: "dv1", schoolId: "s1", school: "Maple", kind: "display", name: "Front board", maker: "Acme", model: "B75", serial: "SN-1", capabilities: ["show", "blank", "volume"], status: "approved", roomId: "rm1", room: "Room 101", requestedBy: "Principal S1", requestedAt: now, decidedBy: "District IT", decidedAt: now, note: "On the list" }] };
    case "/api/devices/dv1/events": return { data: [{ event: "requested", detail: "show,blank,volume", at: now, by: "Principal S1" }, { event: "approved", detail: null, at: now, by: "District IT" }, { event: "placed", detail: "Room 101", at: now, by: "Principal S1" }] };
    // DEV-02: the room timetable and pairing.
    case "/api/my/rooms": return { data: [{ id: "rm1", name: "Room 101", now: true, slots: [{ id: "tt1", roomId: "rm1", teacherId: "u1", teacher: "Smoke Test", weekdays: [1, 2, 3, 4, 5], starts: "08:00", ends: "09:00", label: "Math 3" }],
      devices: [{ id: "dv1", kind: "display", name: "Front board", capabilities: ["show", "blank", "volume"] }, { id: "dv2", kind: "student_device", name: "Cart A", capabilities: ["lock", "unlock", "open_link", "focus"] }],
      pairing: pairedRoom ? { id: "pp1", roomId: "rm1", room: "Room 101", controller: "My phone", pairedAt: now, until: new Date(Date.now() + 36e5).toISOString() } : null }] };
    case "/api/rooms/rm1/commands": return { data: commandsSent.map((c, i) => ({ id: `c${i}`, deviceId: c.deviceId, device: c.deviceId === "dv1" ? "Front board" : "Cart A", capability: c.capability, args: c.args,
      status: i === 0 ? "done" : "delivered", by: "Smoke Test", createdAt: now, finishedAt: null, result: null })).reverse() };
    case "/api/rooms/rm1/timetable": return { data: [{ id: "tt1", roomId: "rm1", teacherId: "u1", teacher: "Teacher S1", weekdays: [1, 2, 3, 4, 5], starts: "08:00", ends: "09:00", label: "Math 3" }] };
    case "/api/rooms/rm1/teachers": return { data: [{ id: "u1", name: "Teacher S1" }, { id: "u2", name: "Teacher Two" }] };
    case "/api/pairings": return { data: [{ id: "pp1", roomId: "rm1", room: "Room 101", teacherId: "u1", teacher: "Teacher S1", controller: "My phone", pairedAt: now, until: new Date(Date.now() + 36e5).toISOString(), via: "Front board" }] };
    // SPORTS-01: MaxPreps and Hudl.
    case "/api/activities/a1/links": return { data: [{ service: "maxpreps", name: "MaxPreps", url: "https://www.maxpreps.com/x/falcons-soccer/" }] };
    case "/api/activities/a1/exports": return { data: { team: "Falcons Soccer", services: { maxpreps: { included: 1, withheld: 1 }, hudl: { included: 0, withheld: 2 } }, log: [] } };
    case "/api/family/sports-sharing": return { data: [{ studentId: "c1", name: "Ava Lee", teams: ["Falcons Soccer"], maxpreps: { since: now, by: "Smoke Test" }, hudl: null }] };
    // TC-05: history privacy controls.
    case "/api/history/sharing": return { data: role === "pupil" ? { holdsOwnRights: adultStudent, transition: adultStudent ? { basis: "age_18", effectiveOn: "2026-11-01" } : null,
        guardians: adultStudent ? [{ id: "u1", name: "Smoke Parent" }] : [], grants: adultStudent ? [{ id: "g1", grantee: "Smoke Parent", classifications: ["official_record"], expiresAt: new Date(Date.now() + 864e6).toISOString(), active: true }] : [] }
      : { grantsToMe: [], holdsOwnRights: [] } };
    case "/api/students": return { data: [{ id: "c9", local_student_number: "S1-A", display_name: "Alice A", grade_level: "10", school_id: "s1", school_name: "Maple" }] };
    case "/api/students/c9/history-privacy": return { data: { student: { id: "c9", name: "Alice A" }, guardians: [{ id: "u1", name: "Parent A", restricted: false }, { id: "u2", name: "Parent Two", restricted: true }],
      restrictions: [{ id: "r1", person: "Parent Two", kind: "court_order", basis: "Order 2026-114", documentRef: null, setBy: "Principal S1", setAt: now, endsOn: null, liftedAt: null }],
      transition: null, grants: [], emergency: [{ id: "e1", person: "Counselor S1", role: "counselor", reason: "Student in crisis; safety plan needed", openedAt: now, expiresAt: now, closed: true, reviewed: false }] } };
    // TC-02: a family memory with a document (familyDocs holds what the pages sent).
    case "/api/history/media-policy": return familyDocs ? { data: { imagesEnabled: false, maxImageBytes: 10485760, maxPerEntry: 6, maxBytesPerStudent: 262144000, documentsEnabled: true, maxDocumentBytes: 1048576,
      maxDocumentsPerContribution: 5, storageReady: true, documentStorageReady: true, canEdit: role === "superintendent" } } : { data: {} };
    case "/api/family/children/c1/history-contributions": case "/api/history-contributions": return { data: familyDocs ? [{ id: "fc1", student_id: "c1", student_name: "Alice A", guardian_name: "Parent A",
      title: "First recital", body: "She played twice.", status: "submitted", occurred_at: now, created_at: now, photos: [], documents: [{ id: "d1", fileName: "Program.txt", bytes: 120, href: "/api/history/documents/d1" }] }] : [] };
    case "/api/enrollment/board": return { data: { year: "2027-28", years: ["2027-28"], capacity: [], columns: [{ id: "inquiry", label: "Inquiry", items: [] }] } };
    case "/api/health/students/c9/reads": return { data: [{ user: "Nurse One", role: "nurse", recordType: "care_plans", rows: 1, readAt: now }] };
    case "/api/students/c9/guardians": return { data: [{ userId: "u1", name: "Parent A", relationship: "parent", status: linksEnded.length ? "disabled" : "active",
      disabledAt: linksEnded.length ? now : null, disabledReason: linksEnded[0]?.reason || null }] };
    // I18N-01: translation setup, for the school and for the person.
    case "/api/students/c9/translation": return { data: { languages: ["es", "zh-Hans", "tl", "vi"], people: [{ userId: "u1", name: "Parent A", relationship: "parent",
      enabled: false, language: null, version: 0, turnedOffByThem: false }] } };
    case "/api/me/translation": return { data: [{ studentId: "c1", student: "Ava Lee", enabled: true, language: "es" }] };
    case "/api/students/c9/history-transfers": return { data: { signingReady: true, keyFingerprint: "TEST-FP", transfers: [
      { id: "tr1", receivingDistrict: "Lakeside Unified", basis: "enrollment_request", note: "Request dated Nov 20", includeFamily: true, familyDecision: "approved", status: "ready",
        requestedBy: "Principal S1", createdAt: now, readyAt: now, items: 4, downloads: 1 }] } };
    // TC-06b: a transfer file received from another district, waiting to be checked.
    // TC-06c: online delivery between districts on this deployment.
    case "/api/history-delivery/settings": return { data: { accepting: true } };
    case "/api/history-delivery/directory": return { data: [{ id: "d2", name: "Lakeside Unified" }] };
    // Student app Phase B: the day planner.
    case "/api/learning/schedule": return { data: { student: { id: "c1", name: "Alice A" }, timezone: "America/New_York", today: "2027-03-08", from: "2027-03-08", to: "2027-03-14",
      updatedAt: now, generatedAt: now, days: [
        { date: "2027-03-08", weekday: 1, calendar: null, classes: [{ courseId: "k1", title: "Math 3", subject: "Math", teacher: "Teacher S1", period: "Period 1", starts: "09:00", ends: "09:50", room: "Room 202", status: "changed", note: "Library visit" }],
          events: [{ id: "ev1", title: "Robotics build night", activity: "Robotics", kind: "club", venue: "Room 101", starts: "18:00", ends: "20:00", endsNextDay: false, status: "published" }] },
        { date: "2027-03-10", weekday: 3, calendar: { kind: "no_school", label: "Teacher workday" }, classes: [], events: [] }] } };
    case "/api/courses/k1/meetings": return { data: { course: { id: "k1", title: "Math 3" }, rooms: [{ id: "rm1", name: "Room 101" }],
      meetings: [{ id: "mt1", weekdays: [1, 3, 5], starts: "09:00", ends: "09:50", periodLabel: "Period 1", roomId: "rm1", room: "Room 101", effectiveFrom: "2027-01-04", effectiveUntil: null }],
      changes: [{ id: "chg1", day: "2027-03-08", kind: "cancelled", roomId: null, room: null, starts: null, ends: null, studentNote: "No math today", staffNote: "Sub unavailable" }] } };
    case "/api/school-calendar": return { data: [{ id: "cd1", day: "2027-03-10", kind: "no_school", label: "Teacher workday", bellScheduleId: null, bellSchedule: null }] };
    // LRH-01: the digital learning-resource catalog.
    case "/api/resources/catalog": return { data: { notice: "Metadata only for now.", resources: [
      { id: "lr1", title: "Fractions picture book", type: "ebook", source: { name: "Open Library", url: "https://example.org/f" }, license: { name: "CC BY 4.0", url: null, status: "approved" },
        grades: ["2", "4"], subjects: ["Math"], audience: "everyone", version: "1", status: "published", yours: false, missing: [] },
      { id: "lr2", title: "Evacuation procedures", type: "pdf", source: { name: "State OEM", url: "https://example.org/e" }, license: { name: "Public domain", url: null, status: "unreviewed" },
        grades: ["k", "12"], subjects: [], audience: "emergency_staff", version: "2026", status: "draft", yours: false, missing: ["licence approval"] },
      { id: "lr3", title: "The Bill of Rights: A Transcription", type: "reference", source: { name: "National Archives" },
        license: { name: "Rights not stated (link only)", status: "unreviewed" }, grades: ["k", "12"], subjects: ["Social studies"], audience: "everyone",
        version: "Checked 2026-12-23", status: "draft", yours: true, missing: ["licence approval", "checksum"],
        provenance: { source: "National Archives", checked: "2026-12-23", use: "link_only", rights: "none on the page", rightsUrl: "http://example.org/unsafe" } }],
      collections: [{ id: "lk1", name: "Grade 3 math", description: null, reviewBy: "2027-06-30", status: "draft", items: ["lr1"], schools: 0 }] } };
    case "/api/resource-collections/available": return { data: [{ id: "lk1", name: "Grade 3 math", description: "Picture books", reviewBy: null, items: 1, selected: false }] };
    case "/api/resources": return { data: [{ id: "lr1", title: "Fractions picture book", type: "ebook", source: { name: "Open Library", url: "https://example.org/f" }, license: { name: "CC BY 4.0", url: null },
      grades: ["2", "4"], subjects: ["Math"], audience: "everyone", version: "1", status: "published" },
      { id: "lr4", title: "Archive images", type: "reference", source: { name: "National Archives", url: "https://example.org/images" },
        license: { name: "Public domain" }, grades: ["k", "12"], audience: "everyone", status: "published",
        provenance: { source: "National Archives", checked: "2026-12-23", use: "redistributable", rights: "Credit <em>Archives</em>", rightsUrl: "https://example.org/rights" } }] };
    // HSP-06 part 3: districts in the learner transfer workflow.
    case "/api/transfers/settings": return { data: { enabled: true } };
    case "/api/transfers": return { data: [] };
    case "/api/history-imports": return { data: [{ id: "hi1", status: "received", from: { district: "Lakeside Unified", school: "Elm School" }, student: { name: "Alice A" },
      localStudent: null, items: 3, receivedAt: now }] };
    case "/api/history-imports/hi1": return { data: { id: "hi1", status: "received", olderSignature: true, from: { district: "Lakeside Unified", school: "Elm School", districtId: "x" }, addressedTo: "Maple District",
      basis: "enrollment_request", basisNote: "Request dated Nov 20", includesFamily: false, student: { name: "Alice A", number: "L-1", grade: "10" }, localStudent: null,
      fingerprint: "TEST-SENDER-FP", packagedAt: now, items: [{ pos: 1, title: "Report card", kind: "official_record", type: "event", body: "", occurredAt: now, decision: "pending" }], receivedBy: "Supt One", receivedAt: now, confirmedBy: null,
      candidates: [{ id: "c9", name: "Alice A", number: "S1-A", grade: "10", school: "Maple", sameName: true, sameNumber: false }], knownFingerprints: [],
      accepted: 0, rejected: 0 } };
    case "/api/family/history-transfers": return { data: [{ id: "tr2", studentId: "c1", studentName: "Alice A", school: "Maple", receivingDistrict: "Lakeside Unified",
      basis: "enrollment_request", note: "Request dated Nov 20", createdAt: now }] };
    case "/api/students/c9/history-access-log": return { data: [{ who: "Teacher S1", access: "teacher", action: "view_history", items: 3, at: now }] };
    case "/api/history/emergency-access": return { data: [{ id: "e1", person: "Counselor S1", role: "counselor", student: "Alice A", school: "Maple", reason: "Student in crisis; safety plan needed", openedAt: now, expiresAt: now }] };
    // RANK-01: the U.S. News indicators.
    case "/api/rankings/indicators": return { data: { note: "EduOS tracks your own figures; it doesn't compute or predict a rank.",
      indicators: [["college_readiness", "College readiness", 30], ["curriculum_breadth", "College curriculum breadth", 10], ["assessment_proficiency", "State assessment proficiency", 20],
        ["assessment_performance", "State assessment performance", 20], ["underserved_performance", "Underserved student performance", 10], ["graduation_rate", "Graduation rate", 10]]
        .map(([key, name, weight]) => ({ key, name, weight, about: `${name}.`, fields: key === "graduation_rate" ? [{ key: "rate", label: "Four-year graduation rate, %" }] : [{ key: "x", label: "Figure" }] })),
      published: { key: "published_rank", name: "Published U.S. News result", about: "For the record.", fields: [{ key: "nationalRank", label: "National rank" }] } } };
    case "/api/rankings/schools": return { data: { year: "2024-25", years: ["2024-25"], schools: [{ id: "s1", name: "Maple", entered: 2, verified: 1, weightCovered: 40,
      missing: ["curriculum_breadth", "assessment_proficiency", "assessment_performance", "underserved_performance"] }] } };
    case "/api/rankings/schools/s1": return { data: { id: "s1", name: "Maple", years: ["2024-25", "2023-24"], changesKept: 1, indicators: ["college_readiness", "curriculum_breadth",
      "assessment_proficiency", "assessment_performance", "underserved_performance", "graduation_rate", "published_rank"].map(key => ({ key, name: key, weight: key === "published_rank" ? null : 10,
        byYear: key === "graduation_rate" ? [{ id: "re1", year: "2024-25", indicator: key, values: { rate: 91.4 }, shown: { "Graduation rate": 91.4 }, sourceUrl: "https://example.gov/rc", sourceNote: "State report card",
          enteredBy: "Principal S1", enteredAt: now, verifiedBy: null }, { id: "re0", year: "2023-24", indicator: key, values: { rate: 89 }, shown: { "Graduation rate": 89 }, sourceNote: "State report card", enteredBy: "Principal S1" }] : [null, null] })) } };
    // SPORTS-02: connectors.
    case "/api/activities/a1/film": return { data: [{ title: "Home opener: full game", url: "https://www.hudl.com/video/3/123", event: "Home opener" }] };
    case "/api/activities/a1/connectors": return { data: { connectors: [{ service: "hudl", name: "Hudl", status: "approved", externalTeamId: "team-123", sendRoster: true, sendSchedule: true, pullResults: true, pullFilm: true }],
      runs: [{ service: "hudl", action: "send_roster", ok: true, count: 1, withheld: 1, message: null, at: now, by: "Smoke Test" }],
      waiting: [{ id: "in1", service: "hudl", event: "Home opener", date: "2026-09-05", opponent: "Central", homeScore: 3, awayScore: 1, teamStats: { shots: 12 } }],
      film: [{ id: "fl1", title: "Home opener: full game", url: "https://www.hudl.com/video/3/123", hidden: false }] } };
    case "/api/sports/connectors": return { data: [{ id: "cn1", schoolId: "s1", school: "Maple", service: "hudl", name: "Hudl", baseUrl: "https://api.hudl.com/partner", keyHint: "…6789",
      sendRoster: true, sendSchedule: true, pullResults: true, pullFilm: true, status: role === "it_admin" ? "pending" : "approved", requestedBy: "Principal S1", requestedAt: now }] };
    // TEACH-06: approved storage.
    case "/api/storage/devices": return { data: [{ id: "sd1", owner: "Teacher S1", ownerId: "u1", name: "Blue drive", kind: "usb_drive", serial: "SN-42", status: role === "teacher" ? "approved" : "pending", requestedAt: now }] };
    case "/api/storage/settings": return { data: { cloudEnabled: true, retentionDays: 365 } };
    case "/api/portfolio/cloud": return { data: [] };
    case "/api/storage/offloads": return { data: [{ owner: "Teacher S1", target: "device", device: "Blue drive", items: 2, at: now, sha256: "a".repeat(64) }] };
    // OPS-16: operations counts; only school leaders and the superintendent are answered.
    case "/api/operations-analytics": return ["principal", "superintendent"].includes(role) ? { data: [
      { schoolId: "s1", schoolName: "Maple", domain: "facilities", open: 3, inProgress: 1, completedLast30Days: 4, highPriorityOpen: 2, oldestOpenDays: 9 },
      { schoolId: "s1", schoolName: "Maple", domain: "library_checkouts", weeks: [{ weekStart: "2026-12-14", checkouts: 7 }, { weekStart: "2026-11-30", checkouts: 5 }] },
      { schoolId: "s1", schoolName: "Maple", domain: "meal_service", open: 0, inProgress: 0, completedLast30Days: 1, highPriorityOpen: 0 },
      { schoolId: "s1", schoolName: "Maple", domain: "supply_requests", open: 5, inProgress: 2, completedLast30Days: 0, oldestOpenDays: 3 },
      ...(role === "superintendent" ? [{ schoolId: "s2", schoolName: "Oak", domain: "facilities", open: 1, inProgress: 0, completedLast30Days: 0, highPriorityOpen: 0, oldestOpenDays: 1 }] : [])] } : null;
    // FIN-05: open vendor invoices by age; only school leaders and the superintendent are answered.
    case "/api/finance/accounts-payable/aging": return ["principal", "superintendent"].includes(role) ? { data: {
      asOf: today(), totals: { USD: { currentCents: 4200, days31To60Cents: 2000, days61To90Cents: 2000, over90Cents: 1000, totalCents: 9200, invoiceCount: 2 } },
      vendors: [{ vendorId: "v1", vendorName: "Maple Supplies", totals: { USD: { currentCents: 4200, days31To60Cents: 2000, days61To90Cents: 2000, over90Cents: 1000, totalCents: 9200, invoiceCount: 2 } } }],
      schools: [{ schoolId: "s1", schoolName: "Maple", totals: { USD: { currentCents: 4200, days31To60Cents: 2000, days61To90Cents: 2000, over90Cents: 1000, totalCents: 9200, invoiceCount: 2 } } }],
      invoices: [{ invoiceId: "i1", invoiceNumber: "INV-1001", purchaseOrderId: "po1", purchaseOrderNumber: "PO-1001", vendorId: "v1", vendorName: "Maple Supplies",
        schoolId: "s1", schoolName: "Maple", amountCents: 4200, currency: "USD", receivedAt: now, ageDays: 12, bucket: "current", paymentStatus: "submitted" }],
      invoicesTruncated: false } } : null;
    case "/api/finance/grants": return { data: [{ id: "g1", grantCode: "ART-1", title: "Art supplies",
      grantorName: "Arts fund", fiscalYear: "2026-27", status: "active", currency: "USD", awardedCents: 50000,
      spentCents: 10000, remainingCents: 40000, startsOn: "2026-09-01", endsOn: "2027-06-30" }] };
    // FIN-02: school budgets. The detail is submitted for the superintendent, so
    // the decision card is exercised; the principal sees it as an editable draft.
    case "/api/finance/school-budgets": return ["principal", "superintendent"].includes(role) ? { data: [
      { id: "sb1", schoolId: "s1", fiscalYear: "2026-27", status: role === "superintendent" ? "submitted" : "draft", totalCents: 125000, lineCount: 2 },
      { id: "sb2", schoolId: "s1", fiscalYear: "2026-27", status: "draft", totalCents: 50000, lineCount: 1 }
    ] } : null;
    // OPS-15: budget against spending; Maple is over budget, Oak is within it.
    case "/api/finance/district-budget-report": return role === "superintendent" ? { data: { fiscalYear: "2026-27", schools: [
      { schoolId: "s1", schoolName: "Maple", budgetedCents: 125000, committedCents: 130000, invoicedCents: 90000, remainingCents: -5000,
        budgetStatusCounts: { draft: 0, submitted: 0, approved: 1, returned: 0 } },
      { schoolId: "s2", schoolName: "Oak", budgetedCents: 50000, committedCents: 10000, invoicedCents: 0, remainingCents: 40000,
        budgetStatusCounts: { draft: 0, submitted: 0, approved: 1, returned: 0 } }],
      districtTotal: { budgetedCents: 175000, committedCents: 140000, invoicedCents: 90000, remainingCents: 35000 } } } : null;
    case "/api/finance/school-budgets/sb1": return ["principal", "superintendent"].includes(role) ? { data: {
      id: "sb1", schoolId: "s1", fiscalYear: "2026-27", status: role === "superintendent" ? "submitted" : "draft",
      totalCents: 125000, lineCount: 2, preparedBy: "u3", preparedAt: now,
      ...(role === "superintendent" ? { submittedBy: "u3", submittedAt: now } : {}),
      lines: [{ id: "bl1", lineNo: 1, category: "Supplies", description: "Paper and pencils", amountCents: 100000 },
        { id: "bl2", lineNo: 2, category: "Library", description: "New books", amountCents: 25000 }] } } : null;
    // TEACH-05: the portable teacher profile.
    case "/api/portfolio/preview": return { data: { items: [{ id: "u1", kind: "unit", title: "Fractions", approval: { by: "Principal S1", at: "2026-10-01", district: "Riverside" }, rights: null, schoolKeepsCopy: true },
      { id: "cp1", kind: "coaching_plan", title: "Tuesday practice", approval: null, rights: { type: "copyright" }, schoolKeepsCopy: false }], licenses: 1, excluded: [{ kind: "unit", title: "Class stories", reason: "may_mention_students" }] } };
    case "/api/portfolio/claims": return { data: role === "teacher" ? [] : [{ id: "cl1", owner: "Teacher S1", itemKind: "unit", itemId: "u1", title: "Fractions", claimType: "copyright", registration: "TX0009999999",
      evidenceUrl: "https://publicrecords.copyright.gov/x", statement: "Registered before joining.", status: "pending", createdAt: now }] };
    case "/api/portfolio/packages": return { data: [{ id: "pk1", issuedAt: now, items: 2, district: "Hill County", sha256: "a".repeat(64), signed: true, olderSignature: true, withdrawn: false, fromHere: false },
      { id: "pk2", issuedAt: now, items: 1, district: "Riverside", sha256: "b".repeat(64), signed: true, olderSignature: false, withdrawn: false, fromHere: true }] };
    case "/api/portfolio/imports": return { data: [{ id: "im1", owner: "Teacher S1", ownerId: "u1", fromDistrict: "Hill County", signed: true, status: "pending", createdAt: now, licenses: [{ stateCode: "TX" }],
      items: [{ index: 0, kind: "unit", title: "Fractions", approval: { by: "Ms Lee", at: "2026-01-01", district: "Hill County" }, rights: null, decision: null }] }] };
    case "/api/portfolio/library": return { data: [{ id: "lb1", kind: "lesson", title: "Halves", body: {}, origin: "Hill County", priorApproval: { by: "Ms Lee" }, rights: null, approvedBy: "Supt One", approvedAt: now }] };
    // ROOM-02: remote lessons (students get the link only from Join).
    case "/api/my/remote-lessons": return { data: [{ id: "rl1", courseId: "k1", course: "Math 3", date: now.slice(0, 10), starts: "08:00", ends: "09:00", provider: "Zoom", lessonId: "ls1", lesson: "Fraction strips",
      note: "Have your workbook ready", today: true, open: true, joined: false, ...(role === "teacher" ? { joinUrl: "https://zoom.us/j/123" } : {}) }] };
    // ROOM-01: today's roll for a room.
    case "/api/rooms/rm1/roll": return { data: { id: "rm1", name: "Room 101", kind: "classroom", date: now.slice(0, 10), unscheduled: [], periods: [{ id: "tt1", starts: "08:00", ends: "09:00", class: "Math 3", course: "Math 3", courseId: "k1", teacher: "Smoke Test", now: true,
      roster: [{ studentId: "c1", name: "Alice A", checkedInAt: now, method: "display_qr", attendance: null }, { studentId: "c2", name: "Bob B", checkedInAt: now, method: "door_qr", attendance: null },
        { studentId: "c3", name: "Cara C", checkedInAt: null, method: null, attendance: "absent" }], others: [{ name: "Ms Aide", kind: "staff", at: now, method: "display_qr" }] }] } };
    // DIST-LINKS: the district's and schools' own official pages.
    // DIST-LINKS 03: the federal district list (one state's page, whichever state is asked).
    case "/api/directory/districts": return { data: { release: { reportingYear: "2024-2025" }, nextOffset: null, records: [
      { ncesId: "4800001", name: "Austin ISD", city: "Austin", website: "https://www.austinisd.org/" }, { ncesId: "4800002", name: "Plainview ISD", city: "Plainview", website: null }] } };
    case "/api/district/federal-directory": return { data: { configured: true, release: { releaseId: "r1", reportingYear: "2024-2025", recordCount: 19000, loadedAt: now, loadedBy: "Supt One" } } };
    case "/api/district/pages": return { data: { kinds: { home: "Home page", calendar: "Calendar", athletics: "Athletics", board: "Board meetings", enrollment: "Enrollment", report_card: "Report card", other: "Other page" },
      district: { name: "Maple ISD", stateCode: "TX", canEdit: role === "superintendent", links: [{ id: "dl1", kind: "home", title: "Home page", url: "https://www.maple.example/", schoolId: null, addedBy: "Supt One", addedAt: "2026-12-01T12:00:00Z" }] },
      schools: [{ id: "s1", name: "Maple", mine: role !== "superintendent", canEdit: role === "superintendent", links: [] }] } };
    // STATE-01: the state index and licenses.
    case "/api/states": return { data: { districtState: "TX", categories: {}, states: [["TX", "Texas"], ["OH", "Ohio"]].map(([code, name]) => ({ code, name, counts: { licensing: 0, athletics: 1, agency: 1, records: 0 }, complete: false })) } };
    case "/api/states/TX": return { data: { code: "TX", name: "Texas", districtToday: "2026-11-25", sections: [
      { key: "licensing", label: "Educator licensing", entries: [{ id: "se1", category: "licensing", title: "Certificate lookup", url: "https://example.org/lookup", description: "Look up a certificate", source: "https://example.org/", checked: "2026-11-20", from: "district", addedBy: "Supt One" }] },
      { key: "athletics", label: "Athletics", entries: [{ category: "athletics", title: "NFHS", url: "https://nfhs.org/about", source: "https://nfhs.org/about", checked: "2026-11-22", from: "national" }] },
      { key: "agency", label: "Education agency & school data", entries: [] }, { key: "records", label: "Student records rules", entries: [] }] } };
    case "/api/states/CA": return { data: { code: "CA", name: "California", sections: [
      { key: "agency", label: "Education agency & school data", entries: [{ category: "agency", title: "California School Directory", url: "https://example.org/directory", source: "https://example.org/", checked: "2026-12-17", from: "eduos" }] }] } };
    case "/api/licenses/mine": return { data: [{ id: "l1", stateCode: "TX", state: "Texas", number: "TX-1", type: "Standard Teaching", endorsements: "Math 7-12", issuedOn: "2022-07-01", expiresOn: "2027-01-01", daysLeft: 40, status: "verified", verifiedBy: "Supt One", note: "Checked" }] };
    case "/api/licenses": return { data: [{ id: "l1", userId: "u1", name: "Teacher S1", stateCode: "TX", state: "Texas", number: "TX-1", type: "Standard Teaching", endorsements: null, issuedOn: null, expiresOn: "2027-01-01", daysLeft: 40, status: "self_reported" }] };
    case "/api/events": return { data: [{ id: "e1", activity_id: "a1", school_id: "s1", title: "Friday Night Football", starts_at: new Date(Date.now() + 864e5).toISOString(),
      ends_at: new Date(Date.now() + 9e7).toISOString(), venue: "Main field", status: "published", school_name: "Maple" }] };
    case "/api/commerce/status": return { data: { provider: "sandbox", enabled: true, live: false, sandbox: false, canPay: ["parent", "superintendent"].includes(role),
      canManageProviders: ["superintendent", "it_admin"].includes(role), note: "Test mode: payments go to the processor's test system. No real money moves.", defaultMethod: "paypal",
      methods: [{ method: "paypal", label: "PayPal", processor: "paypal", mode: "test", default: true }, { method: "sandbox", label: "Sandbox (test checkout)", processor: "sandbox", mode: "test", default: false }],
      settings: { enabled: true, networkFeeBps: 300, salesTaxBps: 0, split: { schoolBps: 8500, districtBps: 1000, stateBps: 500 }, stateFundLabel: "State education fund",
        marketplaceFeeBps: 500, holdMinutes: 10, updatedAt: now } } };
    case "/api/commerce/shop": return { data: { events: [{ id: "e1", title: "Friday Night Football", startsAt: now, venue: "Main field", school: "Maple",
      ticketTypes: [{ id: "t1", name: "Adult", priceCents: 1000, currency: "USD", available: 3 }, { id: "t2", name: "Student", priceCents: 0, currency: "USD", available: 0 }] }] } };
    case "/api/commerce/my": return { data: { payments: [{ id: "p1", purpose: "event_tickets", status: "succeeded", amountCents: 2000, currency: "USD", title: "Friday Night Football",
      quantity: 2, createdAt: now, receipts: [{ id: "r1", kind: "payment", number: "R-20261117-ABCDEF0123", amountCents: 2000, issuedAt: now }] }] } };
    case "/api/commerce/refund-requests": return { data: [
      { id: "rr1", paymentId: "p9", title: "Spring musical", payer: "Gran", amountCents: 700, currency: "USD", requestedBy: "Teacher S1", requestedAt: now, canConfirm: true, mine: false },
      { id: "rr2", paymentId: "p8", title: "Friday Night Football", payer: "Parent B", amountCents: 1000, currency: "USD", requestedBy: "Me", requestedAt: now, canConfirm: false, mine: true }] };
    case "/api/commerce/refund-delegates": return { data: [{ userId: "u7", name: "Sam Secretary", namedAt: now, expiresAt: now }] };
    case "/api/commerce/report": return { data: { scope: role === "principal" ? "school" : "district",
      totals: { gross: 2000, processing_fee: 88, network_fee: 60, school_share: 1574, district_share: 185, state_share: 93 },
      bySchool: [{ id: "s1", name: "Maple", totals: { gross: 2000, school_share: 1574 } }, { id: "s2", name: "Oak", totals: { gross: 1000, school_share: 787 } }],
      payments: [{ id: "p1", purpose: "event_tickets", status: "succeeded", amountCents: 2000, currency: "USD", payer: "Parent A", title: "Friday Night Football", quantity: 2, createdAt: now, refundable: true }] } };
    case "/api/commerce/marketplace": return { data: { marketplaceFeeBps: 500, licenses: [
      { feeEventId: "f1", approvedAt: now, listingId: "l1", name: "Math Garden", vendor: "MathCo", unitPriceCents: 1250, priceUnit: "seat", seatLimit: 30, purchase: null },
      { feeEventId: "f2", approvedAt: now, listingId: "l2", name: "Read Along", vendor: "ReadCo", unitPriceCents: null, priceUnit: "flat", seatLimit: null, purchase: { id: "m1", status: "paid", total_cents: 5000, quantity: 1 } }] } };
    // 37.8.0 district webhook operations.
    case "/api/commerce/providers/webhook-refund-cases": if (failWebhookLoads) return null; return { data: { refundCases: [{ id: "rf1", processor: "paypal", captureRef: "CAPTURE-123", amountCents: 1250, currency: "USD", reasonCode: "hold_expired", openedAt: now }] } };
    case "/api/commerce/providers/webhook-dead-letters": if (failWebhookLoads) return null; return { data: { deadLetters: [{ id: "dl1", processor: "square", providerEventId: "evt-123", eventType: "payment.updated", attempts: 20, errorCode: "provider_unreachable", receivedAt: now }] } };
    // 37.7.1 district payment setup, built from the real catalog.
    case "/api/commerce/providers": return { data: { liveSwitch: false, secretsKeyConfigured: true, btcpayAllowedHosts: [],
      setup: { enabledMethods: ["paypal", "sandbox"], defaultMethod: "paypal", cardProcessor: "square", updatedAt: now },
      processors: Object.fromEntries(["paypal", "square", "btcpay"].map(p => { const spec = PROCESSORS[p], plain = spec.fields.filter(f => !f.secret), sec = spec.fields.filter(f => f.secret);
        return [p, { processor: p, label: spec.label, description: spec.description, fields: spec.fields, enabled: p === "paypal", mode: "test", status: p === "paypal" ? "test" : "not_set_up",
          config: Object.fromEntries(plain.map(f => [f.key, p === "paypal" && f.key === "clientId" ? "AbcDef1234567890" : null])),
          secretsSet: Object.fromEntries(sec.map(f => [f.key, p === "paypal"])), missing: [], fee: spec.defaultFee,
          lastTest: p === "paypal" ? { at: now, ok: true, detail: "token_ok" } : null, updatedAt: now }]; })),
      methods: Object.values(METHODS).map(m => ({ id: m.id, label: m.label, description: m.description, processors: m.processors, setupProcessor: m.setupProcessor, checkout: !m.methodless,
        signup: m.signup || null, developer: m.developer || null, docs: m.docs || [], notes: m.notes || [], otherLinks: m.otherLinks || [], adapter: m.adapter, comingReason: m.comingReason || null })) } };
    // TC-03 teacher contributions: one item in each state the screens handle.
    case "/api/rosters": return { data: [{ teacher_user_id: "u1", teacher_name: "Smoke Test", student_id: "c1", student_name: "Alice A", school_id: "s1" }], page: { limit: 500, offset: 0, nextOffset: null } };
    case "/api/teacher/history-items": return { data: [
      { id: "h1", studentId: "c1", studentName: "Alice A", entryType: "project", title: "Volcano project", body: "Built a model.", occurredAt: now, status: "draft", updatedAt: now,
        decisions: [{ decision: "submitted", reasonCode: null, note: null, by: "teacher", at: now }, { decision: "changes_requested", reasonCode: "needs_edits", note: "Add the date.", by: "school_lead", at: now }],
        photos: [{ id: "a1", alt: "Volcano model erupting", caption: "Science fair" }] },
      { id: "h2", studentId: "c1", studentName: "Alice A", entryType: "achievement", title: "Spelling bee", body: "", occurredAt: now, status: "published", updatedAt: now, decisions: [] }] };
    // TC-04 portfolio.
    case "/api/history/portfolio": return { data: { student: { id: "c1", name: "Alice A" }, nextCursor: "next",
      items: [{ id: "p1", entryType: "project", kind: "teacher_artifact", title: "Volcano project", body: "Built a model.", occurredAt: now, schoolYear: "2026-27", source: "teacher", authorName: "Teacher S1",
        photos: [{ id: "a1", alt: "Volcano model erupting", caption: "Science fair", width: 800, height: 600 }] },
        { id: "p2", entryType: "event", kind: "family_memory", title: "Family day", body: "", occurredAt: "2025-09-10T12:00:00Z", schoolYear: "2025-26", source: "guardian", authorName: "Parent A" }],
      facets: { years: ["2026-27", "2025-26"], types: ["event", "project"], kinds: ["family_memory", "teacher_artifact"], total: 2 } } };
    case "/api/history-review": return { data: [{ id: "h3", studentId: "c1", studentName: "Alice A", entryType: "project", title: "Science fair", body: "Second place.", occurredAt: now, status: "submitted", authorName: "Teacher S1", updatedAt: now, decisions: [] }] };
    // Time Capsules: one invitation, one released to me, one draft of mine, one milestone to confirm.
    case "/api/history/capsules": return { data: [
      { id: "cap1", studentId: "c1", studentName: "Alice A", title: "For Alice at 18", status: "draft", releaseKind: "scheduled", releaseAt: "2034-06-01T13:00:00Z", mine: true },
      { id: "cap2", studentId: "c1", studentName: "Alice A", title: "Kindergarten memories", status: "released", releaseKind: "milestone", milestone: "grade_5_completion", mine: false }] };
    case "/api/history/capsule-invitations": return { data: [{ capsuleId: "cap3", studentId: "c1", studentName: "Alice A", from: "Grandma Rose", status: "scheduled",
      releaseKind: "scheduled", releaseAt: "2030-01-01T00:00:00Z", consent: "pending" }] };
    case "/api/history/capsule-milestones": return { data: role === "principal" ? [{ capsuleId: "cap4", studentId: "c1", studentName: "Alice A", from: "Parent A",
      milestone: "graduation", sealedAt: now, accepted: 1 }] : [] };
    case "/api/history/capsules/cap1": return { data: { id: "cap1", studentId: "c1", studentName: "Alice A", title: "For Alice at 18", message: "Open when you're grown.",
      status: "draft", releaseKind: "scheduled", releaseAt: "2034-06-01T13:00:00Z", mine: true,
      items: [{ position: 0, entryId: "e1", withheld: false, entryType: "reflection", kind: "family_memory", title: "The day you were born", body: "So happy.", occurredAt: now,
        photos: [{ id: "a3", alt: "Newborn Alice", caption: "" }] }],
      photos: [{ id: "a4", alt: "Our family on the porch", caption: "Spring 2026" }],
      recipients: [{ userId: "u9", name: "Pupil A", type: "student", consent: "pending" }], events: [] } };
    case "/api/history/capsules/cap1/candidates": return { data: [{ id: "e2", title: "First day of school", entryType: "event", kind: "family_memory", occurredAt: now }] };
    case "/api/history/capsule-recipient-options": return { data: [{ userId: "u9", name: "Pupil A", type: "student" }, { userId: "u1", name: "Smoke Test", type: "guardian" }] };
    // TC-11: the family storage dashboard.
    case "/api/history/storage": return { data: { student: { id: "c1", name: "Alice A" }, limits: { photosAllowed: true, maxPhotoBytes: 10485760, maxPhotosPerItem: 6, maxBytesPerStudent: 262144000, types: ["image/jpeg"], setBy: "district" },
      usage: { usedBytes: 26214400, percent: 10, photos: 14, inLongTermStorage: 3, roomForAnotherPhoto: true }, items: { inHistory: 9, waitingForReview: 1, drafts: 0 },
      ...(role === "parent" ? { myContributions: { waiting: 1, accepted: 4, declined: 1, withdrawn: 0 } } : {}),
      capsules: [{ id: "cap1", title: "For Alice at 18", status: "scheduled", opens: { on: now } }],
      retention: { recordsScheduleRef: "Board policy 8310", text: "Official school records are kept by the district under its records schedule." },
      export: { allowed: true, href: "/api/history/export?studentId=c1" }, guidance: ["JPEG, PNG and WebP photos are accepted."],
      donations: { changeStorage: false, text: "Donations never change this limit." } } };
    // TC-09: preservation gifts (sandbox only).
    case "/api/donations/status": return { data: { enabled: true, districtEnabled: true, canGive: role !== "pupil", sandboxOnly: true, minCents: 500, maxCents: 50000,
      suggestedCents: [1000, 2500], schools: [{ id: "s1", name: "Maple" }], methods: [{ method: "sandbox", label: "Sandbox", available: true, default: true }],
      statement: "Gifts are voluntary. They never change storage limits, what is kept, or anything a student gets.", changesStorage: false } };
    case "/api/donations/mine": return { data: [{ id: "g1", status: "succeeded", amountCents: 2500, currency: "USD", designation: { schoolId: "s1", name: "Maple" }, acknowledgement: { id: "a1", number: "GIFT-2026-000001" } }] };
    case "/api/donations/settings": return { data: { enabled: true, minCents: 500, maxCents: 50000, suggestedCents: [1000, 2500], acknowledgementText: "Thank you for your voluntary gift.", taxWordingEnabled: false, taxWording: null } };
    case "/api/donations": return { data: { totals: { gifts: 3, grossCents: 7500, feesCents: 400, netCents: 7100 }, sandboxOnly: true,
      gifts: [{ id: "g2", status: "succeeded", amountCents: 2500, processingFeeCents: 103, donor: "Parent A", acknowledgement: { id: "a2", number: "GIFT-2026-000002" }, refundNotice: null }] } };
    // TC-10: gift accounts (superintendent; reviewers are named staff).
    case "/api/donations/finance/access": return { data: { finance: role === "superintendent" } };
    case "/api/donations/reconciliation": return { data: { gifts: 3, grossCents: 7500, feesCents: 400, refunds: 1, refundedCents: 1000, netCents: 6100, ledgerNetCents: 6100,
      ledgerLines: 7, matched: true, discrepancies: [], canSignOff: true, signOffBlocked: null, sandboxOnly: true } };
    case "/api/donations/reconciliations": return { data: [{ id: "r1", periodStart: "2026-10-01", periodEnd: "2026-10-31", matched: true, reconciledBy: "Supt One" }] };
    case "/api/donations/finance/reviewers": return { data: { reviewers: [{ userId: "u7", name: "Pat Finance" }], history: [], staff: [{ id: "u7", name: "Pat Finance" }, { id: "u8", name: "Sam Office" }], rules: [] } };
    // TC-12: the preservation fund.
    case "/api/preservation-fund": return { data: { fundName: "Student history preservation fund", purpose: "Keeping student histories safe for every student.",
      eligibleCategories: [{ key: "storage", label: "Storage" }, { key: "backup", label: "Backups" }], allocationRules: "Unrestricted gifts pay district-wide costs.",
      governanceText: "The finance committee reviews requests.", refundPolicy: "Ask the district office within 30 days.", approvalRule: "Every payment needs three approvals, all required: the principal of the school it's for and two district administrators. None of them can be the person who asked for it, and each confirms they have no conflict of interest.", approvalsRequired: 3, collecting: true, paused: null,
      limits: "The fund pays only for district-wide preservation. It can't buy any student more storage or any kind of preferential access.",
      summary: { shown: true, givenCents: 8500, feesCents: 400, spentCents: 3000, spentByCategory: { storage: 3000 } }, sandboxOnly: true } };
    case "/api/preservation-fund/settings": return { data: { enabled: true, collectionPaused: false, disbursementPaused: false, pauseReason: null, fundName: "Student history preservation fund",
      purpose: "Keeping student histories safe for every student.", eligibleCategories: ["storage", "backup"], allocationRules: null, governanceText: null, refundPolicy: null,
      approvalRule: "Every payment needs three approvals, all required: the principal of the school it's for and two district administrators. None of them can be the person who asked for it, and each confirms they have no conflict of interest.", approvalsRequired: 3, publicReport: false, gradeCardFootnote: true, reportMinDonors: 5, categories: { storage: "Storage", backup: "Backups", archival_media: "Archival media" },
      governance: { records: [{ id: "gr1", kind: "legal", reference: "Counsel memo 12", approvedOn: "2026-11-01", recordedBy: "Supt One" }, { id: "gr2", kind: "finance", reference: "Finance committee minutes", approvedOn: "2026-11-02", recordedBy: "Supt One" }], missing: ["governance"] } } };
    case "/api/preservation-fund/report": return { data: { settings: { enabled: true, approvalRule: "Every payment needs three approvals, all required: the principal of the school it's for and two district administrators. None of them can be the person who asked for it, and each confirms they have no conflict of interest.", approvalsRequired: 3, disbursementPaused: false, eligibleCategories: ["storage", "backup"] }, me: "u1",
      schools: [{ id: "s1", name: "Lincoln Elementary" }],
      categories: { storage: "Storage", backup: "Backups" }, sandboxOnly: true,
      balances: [{ source: { unrestricted: true, name: "Unrestricted" }, giftsNetCents: 7100, paidCents: 3000, availableCents: 4100 }],
      disbursements: [{ id: "fd1", status: "pending", category: "storage", categoryLabel: "Storage", description: "Archive storage for the year", payee: "Example Storage Co", amountCents: 3000,
        school: { schoolId: "s1", name: "Lincoln Elementary" }, panel: { principal: 0, principalNeeded: 1, districtAdmins: 0, districtAdminsNeeded: 2 },
        requestedBy: "Pat Finance", requestedById: "u7", votes: [] },
        { id: "fd2", status: "approved", category: "backup", categoryLabel: "Backups", description: "Offsite backup copies", payee: "Backup Co", amountCents: 1000,
        school: { schoolId: "s1", name: "Lincoln Elementary" }, panel: { principal: 1, principalNeeded: 1, districtAdmins: 2, districtAdminsNeeded: 2 },
        requestedBy: "Pat Finance", requestedById: "u7", votes: [{ voter: "Lee Principal", voterId: "u3", seat: "school_principal", seatLabel: "Principal", decision: "approve" },
          { voter: "Supt Two", voterId: "u2", seat: "district_admin", seatLabel: "District administrator", decision: "approve" },
          { voter: "Ira Admin", voterId: "u9", seat: "district_admin", seatLabel: "District administrator", decision: "approve" }] }] } };
    case "/api/preservation-fund/approvals": return { data: { rule: "Every payment needs three approvals, all required: the principal of the school it's for and two district administrators. None of them can be the person who asked for it, and each confirms they have no conflict of interest.", me: "u1", sandboxOnly: true,
      waiting: [{ id: "fd1", status: "pending", category: "storage", categoryLabel: "Storage", description: "Archive storage for the year", payee: "Example Storage Co", amountCents: 3000,
        school: { schoolId: "s1", name: "Lincoln Elementary" }, panel: { principal: 0, principalNeeded: 1, districtAdmins: 0, districtAdminsNeeded: 2 },
        requestedBy: "Pat Finance", requestedById: "u7", votes: [], mySeat: "district_admin" }] } };
    // TC-08: preservation and legal holds.
    case "/api/history/preservation": return { data: { policy: { verifyEveryDays: 90, archiveAfterDays: null, capacityAlertPercent: 80, recordsScheduleRef: "" },
      canEdit: role === "superintendent", storageReady: true, archiveStorageClass: null, maxBytesPerStudent: 262144000, lastCheckedAt: now, donationsAffectLimits: false,
      schools: [{ schoolId: "s1", school: "Maple", studentsWithMedia: 12, usedBytes: 52428800, archiveBytes: 0, nearLimit: 1, atLimit: 0, activeHolds: 1, integrity: { unverified: 0, ok: 40, mismatch: 1, missing: 0 } }],
      problems: [{ kind: "mismatch", school: "Maple", at: now, text: "A photo at Maple failed its integrity check" }] } };
    case "/api/history/legal-holds": return { data: [{ id: "lh1", student: { id: "c9", name: "Alice A" }, school: "Maple", reason: "Records request in litigation", matterRef: "Case 26-CV-0142", placedBy: "Principal S1", placedAt: now }] };
    case "/api/students/c9/legal-holds": return { data: { student: { id: "c9", name: "Alice A" }, onHold: true, canRelease: role === "superintendent",
      holds: [{ id: "lh1", reason: "Records request in litigation", matterRef: "Case 26-CV-0142", placedBy: "Principal S1", placedAt: now, releasedAt: null }] } };
    // db/188 schedule reminders.
    case "/api/schedule-reminders/me": return { data: { offered: true, on: false, quietStart: "20:00", quietEnd: "07:00" } };
    case "/api/languages": return { data: { base: "en", languages: [{ tag: "en", name: "English", nativeName: "English", status: "complete", dir: "ltr", safetyText: true }, { tag: "es", name: "Spanish", nativeName: "Español", status: "partial", dir: "ltr", safetyText: false }] } };
    case "/api/me/language": return { data: { language: "en", using: "en", safetyUses: "en" } };
    case "/api/schedule-reminders/settings": return { data: { enabled: true, quietStart: "20:00", quietEnd: "07:00" } };
    // Student app Phase D: the learner's own attendance.
    case "/api/learning/attendance": return { data: { studentId: "c1", name: "Alice A", today: now.slice(0, 10), days: 30, todayStatus: "present",
      counts: { present: 17, tardy: 1, absent: 1, excused: 1, other: 0, marked: 20 },
      marks: [{ date: now.slice(0, 10), status: "present" }, { date: "2026-11-20", status: "tardy" }, { date: "2026-11-19", status: "absent" }] } };
    // COS-01: the Chief of Staff's overview and tracker (counts only; staff owners).
    case "/api/cos/overview": {
      const overview = { generatedAt: now, followups: { open: 2, overdue: 1, dueThisWeek: 1, doneThisWeek: 0 },
        district: { waiting: { access_request: { count: 1, oldestDays: 3 } } },
        schools: [{ schoolId: "11111111-1111-4111-8111-111111111111", name: "Maple", day: now.slice(0, 10), attendance: { marked: 120, present: 112, absent: 6, tardy: null },
          activeSafetyIncidents: 1, openServiceWork: 3, coverageNeeded: 1, openReferrals: 0, activeSupportPlans: 0, waiting: { app_request: { count: 2, oldestDays: 5 } } },
          { schoolId: "22222222-2222-4222-8222-222222222222", name: "Oak", day: now.slice(0, 10), attendance: { marked: null, present: null, absent: null, tardy: null },
            activeSafetyIncidents: 0, openServiceWork: 0, coverageNeeded: 0, openReferrals: 0, activeSupportPlans: 0, waiting: {} }] };
      return { data: { ...overview, morningBrief: prepareSchoolMorningBrief(overview) } };
    }
    case "/api/cos/staff": return { data: [{ userId: "u-t1", name: "Teacher S1", role: "teacher", schoolId: "s1", schoolName: "Maple" }] };
    case "/api/cos/followups": return { data: [
      { id: "f1", title: "Send the volunteer schedule to the board", detail: "Due before Friday's meeting.", schoolId: "s1", schoolName: "Maple", ownerUserId: "u-t1", ownerName: "Teacher S1",
        dueOn: "2026-12-04", status: "open", closeNote: null, createdAt: now, updatedAt: now, closedAt: null, overdue: true },
      { id: "f2", title: "Confirm the bus contract renewal", detail: null, schoolId: null, schoolName: null, ownerUserId: "u-t1", ownerName: "Teacher S1",
        dueOn: null, status: "in_progress", closeNote: null, createdAt: now, updatedAt: now, closedAt: null, overdue: false }] };
    // CS-01 Class Share: one open session on the teacher's course, and the district's rules.
    case "/api/class-share/course-session": return { data: { id: "css1", courseId: "k1", course: "Math 3", status: "open", peerSharing: true, autoAccept: true, openedAt: now, expiresAt: now, endedAt: null, endReason: null } };
    case "/api/class-share/sessions/css1": return { data: { session: { id: "css1", courseId: "k1", course: "Math 3", status: "open", peerSharing: true, expiresAt: now }, manager: true,
      limits: { maxFileMb: 25, maxSessionMb: 200, allowedKinds: ["pdf"], usedBytes: 2097152 }, me: { opaqueId: "0".repeat(32), role: "teacher", sendPaused: false, deviceRegistered: true },
      members: [{ userId: "u-t1", name: "Teacher S1", role: "teacher", opaqueId: "1".repeat(32), fingerprint: "a".repeat(64), sendPaused: false },
        { userId: "u-c1", name: "Alice A", role: "student", opaqueId: "2".repeat(32), fingerprint: "b".repeat(64), sendPaused: false }] } };
    case "/api/class-share/sessions/css1/transfers": return { data: [{ id: "x1", sender: "Teacher S1", senderUserId: "u-t1", recipient: null, recipientUserId: null, fileName: "Unit 3 worksheet.pdf",
      kind: "pdf", sizeBytes: 2097152, sha256: "c".repeat(64), route: "node", status: "accepted", createdAt: now, decidedAt: now, stored: true },
      // CS-03: a classmate's file the teacher sees reported (with the reason), and one the pupil received.
      { id: "x2", sender: "Alice A", senderUserId: "u-c1", recipient: "Smoke Test", recipientUserId: "u1", fileName: "party.txt", kind: "document", sizeBytes: 40, sha256: "d".repeat(64),
        route: "node", status: role === "pupil" ? "accepted" : "reported", createdAt: now, decidedAt: now, stored: true, report: role === "pupil" ? null : { reason: "It's mean about me", at: now } }] };
    // CS-02: the pupil sees the open session for their class and the handout to download.
    case "/api/class-share/my-sessions": return { data: [{ id: "css1", courseId: "k1", course: "Math 3", expiresAt: now, peerSharing: true, joined: true }] };
    // db/213: district location and clock status.
    case "/api/admin/district-place": return ["superintendent", "it_admin"].includes(role) ? { data: { location: null, timeZone: null, needsSetup: true, clock: { server: "pool.ntp.org", ok: false, offsetMs: 45000, checkedAt: now, summary: "The clock is 45.0 s behind pool.ntp.org." } } } : null;
    case "/api/class-share/settings": return { data: { enabled: true, peerSharingAllowed: false, retentionDays: 7, maxFileMb: 25, maxSessionMb: 200, allowedKinds: ["document", "image", "pdf", "audio", "video"] } };
    // HO-01: Health Office visits for the nurse, the family view, a course's status and the district setting.
    case "/api/health/settings": return { data: { retentionSet: true, visitRetentionDays: 3650, notifyGuardians: "every_visit", staffSharingNeedsGuardian: true, learnerSeesCard: false,
      breakGlassMinutes: 30, reasonCategories: ["illness", "injury", "medication", "scheduled_care", "check_up", "other"] } };
    case "/api/health/visits": return { data: { day: now.slice(0, 10), visits: [
      { id: "hv1", studentId: "c1", student: "Alice A", grade: "3", arrivedAt: now, reasonCategory: "illness", outcome: null, leftAt: null, nurse: "Nurse One" },
      { id: "hv2", studentId: "c2", student: "Bob B", grade: "3", arrivedAt: now, reasonCategory: "injury", outcome: "returned_to_class", leftAt: now, nurse: "Nurse One" }] } };
    case "/api/health/family/visits": return { data: [{ id: "hv2", arrivedAt: now, reasonCategory: "injury", careGiven: "Ice pack", familyNote: "Bumped knee at recess.",
      outcome: "returned_to_class", leftAt: now, nurse: "Nurse One", school: "Maple" }] };
    case "/api/health/courses/k1/status": return { data: [{ studentId: "c1", student: "Alice A", since: now }] };
    // HO-02: action cards (what to do, never the clinical text) and the family's care plans.
    case "/api/health/courses/k1/cards": case "/api/health/school/cards": case "/api/health/my-cards": return { data: [{ id: "cp1", studentId: "c1", student: "Alice A",
      planType: "allergy", conditionName: "Severe peanut allergy", whatToDo: "Use her EpiPen in the outer thigh, call 911, then the nurse.", medicineLocation: "Nurse's office", whoToCall: "911, then the nurse", updatedAt: now }] };
    // HO-03: emergency access: the class's learners, the review queue and the family's log.
    case "/api/health/courses/k1/learners": return { data: [{ id: "c1", name: "Alice A" }] };
    case "/api/health/emergency-access": return { data: [{ id: "g1", studentId: "c1", student: "Alice A", openedBy: "Teacher S1", role: "teacher", reason: "Trouble breathing in class",
      openedAt: now, expiresAt: now, reviewedBy: null, reviewedAt: null, reviewNote: null, openerUses30d: 3 }] };
    case "/api/health/family/emergency-access": return { data: [{ openedBy: "Teacher S1", role: "teacher", reason: "Trouble breathing in class", openedAt: now, reviewed: true }] };
    // NTF-01: a person's own notification settings: nothing on and no phone yet; reminder defaults; a parent's bus notices (the API refuses anyone else).
    case "/api/me/notification-preferences": return { data: { emailEnabled: false, emailConsentedAt: null, phoneE164: null, phoneVerifiedAt: null, smsEnabled: false, smsConsentedAt: null } };
    case "/api/school-operations/notification-preferences": return { data: { in_app_enabled: true, due_soon_enabled: true, overdue_enabled: true, escalation_enabled: true } };
    case "/api/transport/arrival-alerts/preference": return role === "parent" ? { data: { enabled: true } } : null;
    case "/api/health/family/care-plans": return { data: [{ id: "cp1", planType: "allergy", status: "active", clinicalText: "Confirmed by her allergist.", conditionName: "Severe peanut allergy",
      whatToDo: "Use her EpiPen in the outer thigh, call 911, then the nurse.", medicineLocation: "Nurse's office", whoToCall: "911", reviewBy: null, sharedWithStaff: false, approvedBy: null, approvedAt: null, updatedAt: now }] };
    default:
      if (pathname.startsWith("/api/node/")) return null; // no local node: 404
      // SAFE-08: emergency contact checks, times only. Alice (c9) has a verification the contacts' change lapsed.
      // Only school leaders and a linked family member get an answer; the API gives everyone else a 404.
      if (/^\/api\/students\/[^/]+\/emergency-contact-checks$/.test(pathname)) {
        if (!["principal", "superintendent", "parent"].includes(role)) return null;
        const did = k => eccSent.some(x => x.path === `${pathname}/${k}`), alice = pathname.includes("/c9/");
        return { data: { staffVerified: did("verify") ? now : alice ? "2026-11-02T15:00:00Z" : null, familyConfirmed: did("confirm") ? now : alice ? "2026-11-20T15:00:00Z" : null,
          contactsChangedAt: alice ? "2026-11-10T15:00:00Z" : null, staffVerifiedCurrent: did("verify"), familyConfirmedCurrent: did("confirm") || alice,
          staffVerifiedLapsed: alice && !did("verify"), familyConfirmedLapsed: false } };
      }
      if (/^\/api\/family\/children\/[^/]+\/history-items\/pending$/.test(pathname))
        return { data: [{ id: "h4", studentId: "c1", entryType: "project", title: "Volcano project", body: "Built a model.", occurredAt: now, status: "approved", authorName: "Teacher S1", updatedAt: now }] };
      return { data: [] };
  }
}

function startServer() {
  const state = { role: "parent", calendarRequests: [], calendarError: false, endpointOps: { issued: 0, revoked: 0, urls: [] } };
  const server = http.createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url, "http://x");
    // OPS-06: the same asset tag at two schools; state.assetSchools counts who read the school list.
    if (state.assetSchools && req.method === "GET" && (pathname === "/api/facilities/assets" || pathname === "/api/schools")) {
      res.setHeader("Content-Type", "application/json");
      if (pathname === "/api/schools") {
        state.assetSchools.push(state.role);
        return res.end(JSON.stringify({ data: [{ id: "s1", name: "Maple", status: "active" }, { id: "s2", name: "Oak", status: "active" }] }));
      }
      const cart = { name: "Projector cart", tag: "AV-1", category: "audio_visual", condition: "good", status: "in_service" };
      return res.end(JSON.stringify({ data: [{ ...cart, id: "a1", school_id: "s1" }, ...(state.role === "maintenance" ? [] : [{ ...cart, id: "a2", school_id: "s2" }])], nextOffset: null }));
    }
    if (pathname === "/api/facilities/assets" && req.method === "GET" && state.role === "maintenance") {
      res.setHeader("Content-Type","application/json");
      const later = searchParams.get("offset") === "50";
      if (later && !state.assetRetry) {
        state.assetRetry = true;
        res.statusCode = 400;
        return res.end("{}");
      }
      const item = { name:"Projector", category:"other", condition:"good", status:"in_service" };
      return res.end(JSON.stringify(later
        ? {data:[{...item,id:"last",tag:"Final",status:"in_repair"}],nextOffset:null}
        : {data:Array.from({length:50},(_,id)=>({...item,id:String(id),tag:"T"+id,status:"retired"})),nextOffset:50}));
    }
    // UI-EDOS-THEMES-01: the district's theme policy, refused for other roles the way the API refuses it.
    const tt = state.themeTest;
    if (tt && pathname === "/api/district/theme-policy") {
      const json = (status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
      const district = ["superintendent", "it_admin"].includes(state.role);
      if (req.method === "GET") { tt.policyReads.push(state.role); return district ? json(200, { data: tt.policy }) : json(403, { error: "district_administrator_required" }); }
      let raw = ""; req.on("data", c => { raw += c; });
      return req.on("end", () => {
        const body = JSON.parse(raw || "{}");
        tt.policyPuts.push({ role: state.role, body });
        if (!district) return json(403, { error: "district_administrator_required" });
        tt.policy = { allowed: body.allowed, forced: body.forced };
        return json(200, { data: tt.policy });
      });
    }
    // SAFE-06: one of the school-notice cards' two reads fails (state.noticeFail names it).
    if (state.noticeFail && (pathname === "/api/school-safety-notices" || pathname === "/api/district-alerts")) {
      const failed = pathname === state.noticeFail;
      res.writeHead(failed ? 503 : 200, { "content-type": "application/json" });
      return res.end(JSON.stringify(failed ? { error: "unavailable" } : pathname === "/api/district-alerts"
        ? { data: { alerts: [], canSend: false, peerSchools: [{ id: "s2", name: "Oak" }], schoolMessages: [], fixedMessages: [{ code: "weather", title: "Severe weather" }] } }
        : { data: { notices: [{ id: "n1", createdAt: "2026-12-01T15:00:00Z", message: "Your school received an administrative notice." }], sent: [] } }));
    }
    // OPS-11: one program's fee, or a failed read of it (state.feeCase).
    const feeRead = state.feeCase && /^\/api\/programs\/pg1\/(fee|waivers)$/.exec(pathname)?.[1];
    if (feeRead) {
      const code = state.feeCase === `${feeRead} fails` ? 503 : state.feeCase === "unset" && feeRead === "fee" ? 404 : 200;
      res.writeHead(code, { "content-type": "application/json" });
      return res.end(JSON.stringify(code === 503 ? { error: "unavailable" } : code === 404 ? { error: "fee_not_set" } : feeRead === "fee" ? { data: { amountCents: 5000 } }
        : { data: [{ studentId: "c1", name: "Alice A", waivedCents: 2000, owedCents: 3000 }, { studentId: "c9", name: "Not Mine", waivedCents: 100, owedCents: 4900 }] }));
    }
    // OPS-11 drop-off and pick-up: a program that meets every day, its roll, and the pass check (state.moveCase).
    if (state.moveCase) {
      const reply = (code, data) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(code < 400 ? { data } : { error: data })); };
      if (pathname === "/api/programs") return reply(200, [{ id: "pg1", school_id: "s1", title: "Homework club", days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], starts_at: "15:00", ends_at: "16:30", capacity: 20, enrolled: 2, status: "published" }]);
      if (pathname === "/api/activities/pg1/roll") return reply(200, { date: "2026-12-01", learners: [{ studentId: "c1", name: "Alice A", status: "present" }, { studentId: "c2", name: "Ben B" }] });
      if (pathname === "/api/activities/pg1/missing-alerts") return reply(200, { alerts: [] });
      if (pathname === "/api/activities/pg1/movements") return reply(200, { date: "2026-12-01", movements: [] });
      if (pathname === "/api/pickup/verify") {
        if (state.moveCase === "forbidden") return reply(403, "forbidden");
        const adult = { name: "Gran A", relationship: "Grandmother", kind: "authorized", photo: { assetId: "ad1", alt: "Gran A in a red hat" } };
        return reply(200, state.moveCase === "blocked" ? { blocked: true, instructions: "Send the adult to the office.", adult, students: [] }
          : { adult, students: [{ studentId: "c1", name: "Alice A", eligible: true, custodyOrder: true, flagDetail: "Fridays only" }, { studentId: "c2", name: "Ben B", eligible: true }] });
      }
    }
    // HSP-03b school groups: one group where the person only reads and one they manage (state.psGroups).
    if (state.psGroups && pathname.startsWith("/api/private-school/operators")) {
      const reply = data => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data })); };
      if (pathname === "/api/private-school/operators") return reply([{ operator_id: "op1", role: "operator_owner", operator_name: "Northstar" }, { operator_id: "op2", role: "group_auditor", operator_name: "Audit Group" }]);
      // Only an owner's screen may ask for people or change them (state.psGroups.people: what was sent).
      if (pathname.endsWith("/people")) return reply({ people: [{ membershipId: "m1", name: "Ona Owner", email: "ona@north.test", role: "operator_owner" },
        { membershipId: "m2", name: "Gil Admin", email: "gil@north.test", role: "group_admin" }], invitations: [{ id: "i1", email: "new@north.test", role: "group_auditor", expiresAt: "2030-01-01T00:00:00Z" }] });
      if (/\/(invitations|people)(\/|$)/.test(pathname)) {
        let body = ""; req.on("data", c => { body += c; }); req.on("end", () => { state.psGroups.people.push([req.method, pathname, body && JSON.parse(body)]);
          reply({ link: "/app/#/private-school-group-invite/abc", note: "Shown once. They accept it signed in with that email." }); });
        return;
      }
      if (req.method === "DELETE") { state.psGroups.removed.push(pathname); return reply({ ended: true }); }
      return reply([{ school_id: "ps1", school_name: "Hillside Academy", school_status: "active" }]);
    }
    // HSP-01 and HSP-03: a family's or school's own name, and deleting a learner's records (state.ownWrites: what was sent).
    if (state.ownWrites && ["POST", "PATCH"].includes(req.method) && /^\/api\/(homeschool|private-school)\/(family|school|learners\/\w+\/records-delete)$/.test(pathname)) {
      let body = ""; req.on("data", c => { body += c; }); req.on("end", () => { state.ownWrites.push([req.method, pathname, JSON.parse(body)]);
        res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: { deleted: true } })); });
      return;
    }
    // OPS-11: a changed program schedule (state.schedules: what was sent; state.scheduleRefusal: the error to answer with).
    if (state.schedules && req.method === "PATCH" && pathname === "/api/programs/pg1/schedule") {
      let body = ""; req.on("data", c => { body += c; }); req.on("end", () => { state.schedules.push(JSON.parse(body));
        res.writeHead(state.scheduleRefusal ? 409 : 200, { "content-type": "application/json" }); res.end(JSON.stringify(state.scheduleRefusal ? { error: state.scheduleRefusal } : { data: {} })); });
      return;
    }
    // The emergency roster (state.roster: the visitors; state.marks: what was sent).
    if (state.roster && pathname.startsWith("/api/safety/incidents/inc1/visitors")) {
      const reply = (code, data) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify({ data })); }, v = state.roster;
      if (req.method === "POST") { let body = ""; req.on("data", c => { body += c; }); req.on("end", () => {
        const { status } = JSON.parse(body); state.marks.push([pathname, status]);
        Object.assign(v.find(x => pathname.includes(`/${x.id}/`)), { mark: status, markedBy: "Smoke Test", markedAt: "2026-12-01T15:10:00Z" }); reply(201, {}); }); return; }
      return reply(200, { canMark: state.role !== "superintendent", visitors: v, totals: { visitors: v.length, accounted: v.filter(x => x.mark === "accounted").length, notFound: 0, left: 0, unmarked: v.filter(x => !x.mark).length } });
    }
    // The image of a visitor's ID: a 1x1 picture back, and what was sent.
    if (state.visitors && /^\/api\/visitors\/[^/]+\/id-image$/.test(pathname)) {
      const v = state.visitors, x = v.visits.find(y => pathname.includes(`/${y.id}/`));
      if (req.method === "POST") { let bytes = 0; req.on("data", c => { bytes += c.length; }); req.on("end", () => { v.sent.push([pathname, req.headers["content-type"], bytes]); x.hasIdImage = true; res.writeHead(201, { "content-type": "application/json" }); res.end('{"data":{}}'); }); return; }
      res.writeHead(200, { "content-type": "image/png" }); return res.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
    }
    // The visitor desk (state.visitors: { suspended, desk, visits, staff, sent }).
    if (state.visitors && pathname.startsWith("/api/visitors")) {
      const v = state.visitors, lead = ["principal", "vice_principal"].includes(state.role);
      const reply = (code, data) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
      if (req.method !== "GET") { let body = ""; req.on("data", c => { body += c; }); req.on("end", () => {
        const sent = JSON.parse(body); v.sent.push([pathname, sent]);
        if (pathname === "/api/visitors/tablets") { v.tablets = [{ id: "vt1", madeBy: "Smoke Test", madeAt: "2026-12-01T15:00:00Z", pairedAt: null }]; return reply(201, { data: { id: "vt1", code: "ABCDE23456", expiresAt: "2026-12-01T15:10:00Z" } }); }
        if (pathname.endsWith("/id-check")) Object.assign(v.visits.find(x => pathname.includes(`/${x.id}/`)), { idType: sent.idType, hostName: sent.hostUserId ? "Tess Teacher" : null });
        else if (pathname === "/api/visitors/settings") v.badge = sent.badge;
        else if (pathname === "/api/visitors/no-entry") v.list.push({ id: "ne1", personName: sent.personName, otherNames: sent.otherNames || [], addedBy: "Smoke Test", addedAt: "2026-12-01T15:00:00Z" });
        else if (pathname.endsWith("/decision")) Object.assign(v.visits.find(x => pathname.includes(`/${x.id}/`)), { officeCheck: sent.admit ? "admitted" : "refused", decidedBy: "Smoke Test", decidedAt: "2026-12-01T15:05:00Z" });
        else if (pathname === "/api/visitors") v.visits.unshift({ officeCheck: v.list.some(e => e.personName === sent.visitorName) ? "waiting" : "clear", id: `v${v.visits.length + 1}`, visitorName: sent.visitorName, visitorType: sent.visitorType, reason: sent.reason, destination: sent.destination, hostName: sent.hostUserId ? "Tess Teacher" : null, idType: sent.idType, signedInAt: "2026-12-01T15:00:00Z", signedInBy: "Smoke Test", signedOutAt: null, signedOutBy: null, earlierDay: false });
        else if (pathname.endsWith("/sign-out")) Object.assign(v.visits.find(x => pathname.includes(`/${x.id}/`)), { signedOutAt: "2026-12-01T16:00:00Z", signedOutBy: "Smoke Test" });
        else if (pathname === "/api/visitors/staff") { v.staff.push({ id: "vs1", userId: sent.userId, duty: sent.duty, displayName: "Sam Secretary" }); }
        else v.staff.length = 0;
        reply(201, { data: pathname === "/api/visitors" ? v.visits[0] : {} }); }); return; }
      if (pathname === "/api/visitors/me") return reply(200, { data: { worksDesk: lead || v.desk, namesStaff: lead, keepsList: lead || state.role === "sro", decides: lead || state.role === "sro", readsRoster: lead || v.desk || state.role === "sro", viewsIds: lead } });
      if (pathname === "/api/visitors/tablets") return reply(200, { data: v.tablets || [] });
      if (pathname === "/api/visitors/id-images") return reply(200, { data: v.visits.filter(x => x.hasIdImage) });
      if (pathname === "/api/visitors/no-entry") return reply(200, { data: v.list });
      if (pathname === "/api/visitors/warnings") return reply(200, { data: v.visits.filter(x => x.warnings).map(x => ({ ...x })) });
      if (pathname === "/api/visitors/checks") return reply(200, { data: v.visits.filter(x => x.officeCheck !== "clear").map(x => ({ ...x, matches: [{ personName: "Robert Marchetti", otherNames: ["Rocco Bell"] }], stateMatches: [{ state: "Georgia", personName: "MARCHETTI, ROBERT", birthYear: 1961 }] })) });
      if (pathname === "/api/visitors/state-lists") return reply(200, { data: { canChange: false, running: true, lists: [{ state: "GA", name: "Georgia", agency: "Georgia Bureau of Investigation", enabled: true, loadedAt: "2026-12-01T09:00:00Z", entries: 4, problem: null }] } });
      if (pathname === "/api/visitors/hosts") return reply(200, { data: [{ userId: "u-t1", displayName: "Tess Teacher" }] });
      if (pathname === "/api/visitors/staff") return reply(200, { data: { staff: v.staff, eligible: v.staff.length ? [] : [{ userId: "u-sec", displayName: "Sam Secretary" }] } });
      return reply(200, { data: { suspended: v.suspended, badge: v.badge || "none", idImages: v.idImages === true, onSite: v.visits.filter(x => !x.signedOutAt && ["clear", "admitted"].includes(x.officeCheck)), waiting: v.visits.filter(x => !x.signedOutAt && ["waiting", "refused"].includes(x.officeCheck)), left: v.visits.filter(x => x.signedOutAt) } });
    }
    // Assigning a school officer to a live alert, and the officer's answer (state.assignment: the timeline; state.assignSent: what was sent).
    if (state.assignment && /^\/api\/safety\/incidents\/inc1\/sro-assignment/.test(pathname)) {
      const reply = (code, data) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify({ data })); };
      if (req.method === "POST") { let body = ""; req.on("data", c => { body += c; }); req.on("end", () => {
        const sent = JSON.parse(body); state.assignSent.push([pathname, sent]);
        state.assignment.push({ type: pathname.endsWith("-response") ? "sro_assignment_response" : "sro_assignment", sroUserId: "o2", at: "2026-12-01T12:00:00Z", ...sent }); reply(201, {}); }); return; }
      return reply(200, { incident: {}, officers: state.role === "sro" ? [] : [{ userId: "o1", name: "Officer Diaz" }, { userId: "o2", name: "Officer Lee" }], timeline: state.assignment });
    }
    // Issued credentials and revoking one (state.credentials; state.revokes: what was sent).
    if (state.credentials && /^\/api\/learning\/(approvals|credentials)/.test(pathname)) {
      const reply = data => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data })); };
      if (req.method === "POST") { let body = ""; req.on("data", c => { body += c; }); req.on("end", () => { state.revokes.push([pathname, JSON.parse(body)]);
        state.credentials.find(c => pathname.includes(`/${c.id}/`)).revoked_at = "2026-12-02T12:00:00Z"; reply({ revoked: true }); }); return; }
      return reply(pathname === "/api/learning/approvals" ? { sources: [], lessons: [] } : state.credentials);
    }
    // Christie practice skills (state.skills; state.skillWrites: what was sent).
    if (state.skills && /^\/api\/christie\/skills/.test(pathname)) {
      const reply = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      if (req.method === "GET") return reply(200, { data: state.skills });
      let body = ""; req.on("data", c => { body += c; }); req.on("end", () => {
        state.skillWrites.push([pathname, JSON.parse(body || "{}")]);
        const [, id, action] = /skills\/(\w+)\/(approve|retire)$/.exec(pathname) || [];
        if (action === "approve") state.skills.find(k => k.id === id).status = "approved";
        if (action === "retire") state.skills = state.skills.filter(k => k.id !== id);
        reply(200, { data: {} });
      });
      return;
    }
    // Library loans and renewing one (state.renewals: the paths sent; state.renewRefusal: the error to answer with).
    if (state.renewals && /^\/api\/library\/(my-loans|loans)/.test(pathname)) {
      const reply = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      if (req.method === "POST") { state.renewals.push(pathname); return state.renewRefusal ? reply(409, { error: state.renewRefusal }) : reply(200, { data: { id: "ln1", due_at: "2030-03-18T12:00:00Z", renewal_count: 1 } }); }
      const loan = (id, title, more = {}) => ({ id, item_id: id, title, due_at: "2030-03-04T12:00:00Z", returned_at: null, overdue: false, status: "checked_out", ...more });
      return reply(200, { data: [loan("ln1", "Holes"), loan("ln2", "Wonder", { overdue: true }), loan("ln3", "Hatchet", { returned_at: "2026-12-01T12:00:00Z", status: "returned" })] });
    }
    // Pick-up: a family's early dismissals, and cancelling one (state.earlyDismissals).
    if (state.earlyDismissals && pathname.startsWith("/api/pickup/")) {
      const reply = data => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data })); };
      if (pathname === "/api/pickup/family") return reply({ children: [{ id: "c1", display_name: "Alice A", school_name: "Maple", log: [], earlyDismissals: state.earlyDismissals,
        adults: [{ id: "a1", full_name: "Pat Parent", relationship: "Parent", kind: "guardian", status: "approved", is_me: true }] }] });
      const id = req.method === "POST" && /^\/api\/pickup\/early-dismissals\/(\w+)\/cancel$/.exec(pathname)?.[1];
      if (id) { state.earlyDismissals.find(e => e.id === id).status = "cancelled"; return reply({ status: "cancelled" }); }
    }
    // Well-being: a learner's check-in when the send fails (state.checkinFails).
    if (state.checkinFails && pathname.startsWith("/api/wellbeing/")) {
      res.writeHead(req.method === "POST" ? 503 : 200, { "content-type": "application/json" });
      return res.end(JSON.stringify(req.method === "POST" ? { error: "unavailable" } : { data: { allowed: true, moods: ["okay", "low"], needs: ["sleep"], recent: [], privacy: "Only school counselors read check-ins.",
        crisis: { title: "You don't have to handle this alone", lines: ["Call or text 988."], tel: "tel:988", sms: "sms:988" } } }));
    }
    // PHOTO-01: a person's own photo (state.myPhoto; its sent list keeps what they did).
    if (state.myPhoto && state.role === "parent" && ["/api/notifications", "/api/transport/today"].includes(pathname)) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ data: pathname === "/api/notifications"
        ? { unread: 1, items: [{ id: "np1", kind: "system", title: "Please check EduOS", body: "Open EduOS to review an item.", ref_type: "user_photo_missing", created_at: new Date().toISOString(), read_at: null }] }
        : { riders: [{ id: "c1", display_name: "Alice A", bus_label: "Bus 12", route_name: "North", direction: "am", stop_name: "Oak St", status: "boarded", events: [], driverPhoto: { assetId: "dr1", alt: "Dana in a blue jacket" } }] } }));
    }
    if (state.myPhoto && (pathname === "/api/student-photos/settings" || pathname === "/api/users/u1/profile-photo" || pathname.startsWith("/api/users/u1/profile-photo/"))) {
      const reply = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      const mine = state.myPhoto;
      if (pathname.endsWith("/settings")) return reply(200, { data: { enabled: mine.enabled, storageReady: true, canEdit: false } });
      if (req.method === "GET") return reply(200, { data: { userId: "u1", approved: mine.approved, pending: mine.pending, canUpload: state.role !== "pupil", canWithdraw: Boolean(mine.approved) } });
      let body = ""; req.on("data", c => { body += c; }); req.on("end", () => {
        const step = pathname.split("/").pop();
        mine.sent.push([step, step === "profile-photo" ? searchParams.get("alt") : JSON.parse(body || "{}").decision]);
        if (step === "profile-photo") mine.pending = { assetId: "me2", alt: searchParams.get("alt") };
        else { if (step === "decision" && JSON.parse(body).decision === "approve") mine.approved = mine.pending; if (step === "withdraw") mine.approved = null; mine.pending = null; }
        reply(step === "profile-photo" ? 201 : 200, { data: {} });
      });
      return;
    }
    // PHOTO-01: the photo rules, and a guardian's withdrawal (state.photo).
    if (state.photo && /student-photos|profile-photo/.test(pathname)) {
      const reply = data => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data })); };
      if (req.method === "PUT") { let body = ""; req.on("data", c => { body += c; }); req.on("end", () => { state.photo.puts.push([pathname, JSON.parse(body)]); reply({}); }); return; }
      if (pathname === "/api/student-photos/settings") return reply({ enabled: true, storageReady: true, canEdit: state.role === "superintendent" });
      if (pathname === "/api/student-photos/restrictions") return reply({ places: ["roll", "run", "pickup", "capture"], restrictions: [{ schoolId: null, place: "run" }, { schoolId: "s1", place: "roll" }] });
      if (pathname.endsWith("/withdrawal")) return reply({ withdrawn: state.photo.withdrawn });
      return reply({ approved: { assetId: "ph1", alt: "Alice" }, canDecide: false });
    }
    // APP-02: the family picker can still show a child whose per-view records no longer include them.
    if (state.childFilter && state.role === "parent" && req.method === "GET") {
      const f = state.childFilter, all = mockApi("parent", "/api/home").data.children;
      const children = all.filter(k => f.visible.includes(k.id));
      const childRequest = /^\/api\/(?:family\/children\/(c[12])\/summary|library\/reading\/(c[12])|transport\/eligibility\/students\/(c[12])\/(?:requests|home-address))$/.exec(pathname);
      const healthRead = pathname.startsWith("/api/health/family/");
      const id = childRequest?.slice(1).find(Boolean) || (healthRead ? searchParams.get("studentId") : null);
      if (id) f.reads.push({ path: pathname, id });
      let body;
      if (pathname === "/api/home") body = { data: { children } };
      else if (pathname === "/api/pickup/family") body = { data: { children: children.map(k => ({ ...k, adults: [], earlyDismissals: [], log: [] })) } };
      else if (pathname === "/api/transport/today") body = { data: { routes: [], riders: children.map(k => ({ ...k,
        bus_label: "Test bus", route_name: "Test route", direction: "am", stop_name: "Test stop", status: "expected", events: [] })) } };
      else if (pathname === "/api/students") body = { data: children };
      else if (pathname === "/api/library/family-loans") body = { data: children.map(k => ({
        id: `loan-${k.id}`, student_id: k.id, student_name: k.display_name, title: `Test loan ${k.id}`, due_at: "2026-12-25T12:00:00Z", returned_at: null, overdue: false })) };
      else if (id && !f.visible.includes(id)) body = null;
      else if (pathname.startsWith("/api/library/reading/c")) body = { data: { records: [], byGrade: [] } };
      else if (pathname.startsWith("/api/transport/eligibility/students/c") && pathname.endsWith("/requests")) body = { data: { requests: [], secondLooks: [] } };
      else if (pathname.startsWith("/api/transport/eligibility/students/c") && pathname.endsWith("/home-address")) body = { data: { address: null } };
      else if (pathname.startsWith("/api/family/children/") && pathname.endsWith("/summary")) body = { attendance: [] };
      else if (healthRead) body = { data: [] };
      if (body !== undefined) {
        res.writeHead(body ? 200 : 404, { "content-type": "application/json", "cache-control": "no-store" });
        return res.end(JSON.stringify(body || { error: "not_found" }));
      }
    }
    // LRN-04: dedicated synthetic course and unit fixtures, with a request log for the UI journey.
    if (state.lrn04 && pathname === "/api/me" && state.role === "superintendent") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return res.end(JSON.stringify({ ...mockApi(state.role, pathname), userId: "u3", schoolId: null }));
    }
    if (state.lrn04 && (pathname === "/api/learning/courses" || pathname === "/api/learning/courses/k1"
        || pathname === "/api/learning/curriculum-settings" || pathname === "/api/learning/courses/k1/curriculum-units"
        || pathname.startsWith("/api/learning/courses/k1/curriculum-units/") || pathname.startsWith("/api/learning/curriculum-units/"))) {
      const { role } = state;
      const courseList = pathname === "/api/learning/courses";
      const courseDetail = pathname === "/api/learning/courses/k1";
      const settings = pathname === "/api/learning/curriculum-settings";
      const units = pathname === "/api/learning/courses/k1/curriculum-units";
      const staff = ["teacher", "principal", "superintendent"].includes(role);
      const teacher = role === "teacher";
      state.lrn04.requests.push({ role, method: req.method, path: pathname });
      const permitted = req.method === "GET" && (courseList || (staff && (courseDetail || settings || units)));
      const course = { id: "k1", title: "Math 3", subject: "Math", gradeLevel: "3", term: "Fall",
        students: 2, lessons: 0, teacher_name: "Synthetic Teacher", grade: null, mastery: { average: 0, mastered: 0, total: 0 } };
      const data = courseList ? { courses: [course] } : courseDetail
        ? { ...course, teacher: course.teacher_name, canManage: true, standards: [], units: [], assignments: [], students: [] }
        : settings ? { full_units_required: false }
        : [{ id: "cu1", title: "Fraction strips", version: 1, kind: "unit", status: teacher ? "draft" : "submitted",
          authored_by: teacher ? "u1" : "u2", summary: "Parts of a whole", body: "Model halves with paper strips.",
          standards: [{ id: "s1", code: "3.NF.A.1" }] }];
      res.writeHead(permitted ? 200 : 403, { "content-type": "application/json", "cache-control": "no-store" });
      return res.end(JSON.stringify(permitted ? { data } : { error: "forbidden" }));
    }
    // Course setup: the course, unit, enrollment, lesson and source routes as src/learning-routes.js answers them, with every
    // request in state.crs.trail ("role METHOD path") and every write in state.crs.sent. With crs.loseCourse the new course is
    // saved, but its answer is lost on the way back. Only teachers and principals write; anyone else is refused, and a write
    // without the CSRF token handed out here is refused too.
    const crs = state.crs;
    if (crs && pathname === "/api/csrf") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return res.end(JSON.stringify({ csrfToken: "crs-smoke" }));
    }
    if (crs && (pathname === "/api/students" || pathname === "/api/learning/standards" || pathname === "/api/learning/sources"
        || /^\/api\/learning\/(courses(\/k1(\/units|\/enrollments)?)?|lessons(\/l1)?)$/.test(pathname))) {
      let raw = ""; req.on("data", c => { raw += c; });
      return req.on("end", () => {
        const { role } = state, body = JSON.parse(raw || "{}"), setUp = ["teacher", "principal"].includes(role);
        const json = (code, out) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(out)); };
        crs.trail.push(`${role} ${req.method} ${pathname}`);
        if (req.method !== "GET") {
          crs.sent.push({ role, method: req.method, path: pathname, csrf: req.headers["x-csrf-token"], ...body });
          if (req.headers["x-csrf-token"] !== "crs-smoke") return json(403, { error: "csrf_failed" });
          if (!setUp) return json(403, { error: "forbidden" });
        }
        const course = { id: "k1", title: "Math 3", subject: "Math", gradeLevel: "3", term: "Fall", teacher: "Teacher S1", teacher_name: "Teacher S1", status: "active" };
        const units = crs.units.map(u => ({ ...u, lessons: crs.lessons.filter(l => l.unit_id === u.id && (setUp || l.status === "published")) }));
        const pupils = [{ id: "st1", display_name: "Alice A", grade_level: "3", local_student_number: "S1", school_id: "s1", school_name: "Maple" },
          { id: "st2", display_name: "Ben B", grade_level: "3", local_student_number: "S2", school_id: "s1", school_name: "Maple" }];
        switch (`${req.method} ${pathname}`) {
          case "GET /api/learning/courses": return json(200, { data: { courses: !crs.made ? [] : setUp
            ? [{ ...course, students: crs.students.length, lessons: crs.lessons.length, to_review: 0, to_grade: 0 }]
            : [{ ...course, grade: null, mastery: { average: 0, mastered: 0, total: 0 }, next: null }] } });
          case "POST /api/learning/courses": crs.made = true;
            return crs.loseCourse ? (crs.loseCourse = false, json(504, { error: "gateway_timeout" })) : json(201, { data: { id: "k1", title: body.title } });
          case "GET /api/learning/courses/k1": return json(200, { data: { ...course, canManage: setUp, gradeWeights: { Classwork: 40, Quizzes: 60 }, standards: [], units, assignments: [],
            ...(setUp ? { students: crs.students } : { learner: { id: "st1", name: "Alice A" }, grade: null, mastery: { mastered: 0, total: 0 } }) } });
          case "POST /api/learning/courses/k1/units": crs.units.push({ id: "u1", seq: 1, title: body.title, summary: body.summary });
            return json(201, { data: { id: "u1", seq: 1, title: body.title } });
          case "GET /api/students": return json(200, { data: setUp ? pupils : [], page: { limit: 50, offset: 0, nextOffset: null } });
          case "POST /api/learning/courses/k1/enrollments":
            crs.students.push(...pupils.filter(p => body.studentIds.includes(p.id)).map(p => ({ student_id: p.id, display_name: p.display_name, grade_level: p.grade_level })));
            return json(200, { data: { enrolled: body.studentIds.length } });
          case "GET /api/learning/standards": return json(200, { data: [{ id: "ls1", framework: "CCSS", code: "3.NF.A.1", subject: "Math", grade_level: "3", description: "Unit fractions" }] });
          case "GET /api/learning/sources": return json(200, { data: [
            { id: "ps1", title: "Letter to Mrs. Bixby", kind: "letter", archive: "Library of Congress", url: "https://www.loc.gov/item/mal0001/", rights: "No known restrictions", description: "A letter.", status: "approved" },
            { id: "ps2", title: "Draft map of the town", kind: "map", archive: "National Archives", url: "https://www.archives.gov/x", rights: "Public domain", description: "A map.", status: "draft" }] });
          case "POST /api/learning/sources": return json(201, { data: { id: "ps3", status: "draft" } });
          case "POST /api/learning/lessons": crs.lesson = { ...body };
            crs.lessons.push({ id: "l1", unit_id: body.unitId, seq: 1, title: body.title, objective: body.objective, status: body.status, approved: false, generatedBy: null,
              standards: body.standardIds.length ? ["3.NF.A.1"] : [], sources: body.sources.length });
            return json(201, { data: { id: "l1", status: body.status } });
          case "GET /api/learning/lessons/l1": return json(200, { data: { id: "l1", courseId: "k1", course: "Math 3", unit: "Fractions", title: crs.lesson.title, objective: crs.lesson.objective,
            content: crs.lesson.content, status: crs.lesson.status, approved: false, canManage: setUp, standards: [], sources: [], christieSkills: [], assignments: [], mastery: null } });
          case "PATCH /api/learning/lessons/l1": Object.assign(crs.lesson, body); crs.lessons[0].status = body.status;
            return json(200, { data: { id: "l1", status: body.status, approved: false } });
        }
        return json(404, { error: "not_found" });
      });
    }
    if (pathname === "/api/cos/overview" && state.cosTest) {
      state.cosTest.requests.push({ role: state.role, method: req.method });
      const authorized = ["chief_of_staff", "superintendent"].includes(state.role);
      const data = mockApi(state.role, pathname).data;
      if (state.cosTest.invalid) data.morningBrief = { status: "unavailable", generatedAt: null, schools: [], district: null };
      res.writeHead(authorized ? 200 : 403, { "content-type": "application/json", "cache-control": "no-store" });
      return res.end(JSON.stringify(authorized ? { data } : { error: "chief_of_staff_office_only" }));
    }
    if (state.noticeSender && pathname === "/api/district-alerts") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return res.end(JSON.stringify({ data: { alerts: [], canSend: true, messages: [], schools: [{ id: "s1", name: "Maple" }, { id: "s2", name: "Oak" }] } }));
    }
    if (pathname === "/api/district-calendar-notice-settings" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return res.end(JSON.stringify({ data: { settings: [{ kind: "snow_day", groups: ["families", "students", "staff"] }, { kind: "in_service", groups: ["staff"] }] } }));
    }
    if (pathname.startsWith("/api/district-calendar-notice") && req.method !== "GET") {
      let raw = ""; req.on("data", c => { raw += c; });
      return req.on("end", () => { state.noticeWrites.push({ method: req.method, path: pathname, body: JSON.parse(raw || "{}") });
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: {} })); });
    }
    if (pathname === "/api/district-calendar-notices") {
      state.calendarRequests.push({ role: state.role, method: req.method, from: searchParams.get("from"), to: searchParams.get("to") });
      const notices = state.calendarNotices ?? (state.role === "parent" ? [{ kind: "snow_day", startDate: "2026-12-12", endDate: "2026-12-13" }]
        : state.role === "teacher" ? [{ kind: "in_service", startDate: "2026-12-14", endDate: "2026-12-14" }]
        : state.role === "superintendent" ? [{ kind: "snow_day", startDate: "2026-12-12", endDate: "2026-12-12", cancelled: true }] : []);
      res.writeHead(state.calendarError ? 503 : 200, { "content-type": "application/json", "cache-control": "no-store" });
      return res.end(JSON.stringify({ data: { notices } }));
    }
    if (pathname === "/api/learning/lesson-studio") {
      if (state.role !== "teacher") { res.writeHead(403); return res.end(); }
      res.writeHead(200, { "content-type": "text/html", "cache-control": "no-store",
        "content-security-policy": "default-src 'self'; script-src 'self'; script-src-attr 'none'; style-src 'self'" });
      return fs.createReadStream(new URL("../../src/lesson-studio.html", import.meta.url)).pipe(res);
    }
    if (pathname.startsWith("/api/")) {
      if (state.billing) {
        const billing = state.billing;
        const prefix = "/api/private-school/billing";
        const reply = (status, body) => {
          res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
          return res.end(JSON.stringify(body));
        };
        if (pathname === "/api/private-school/me" || pathname === "/api/me") {
          const body = mockApi("private_school", pathname);
          const person = billing.person;
          if (pathname === "/api/me") return reply(200, { ...body, userId: person, privateSchoolRole: billing.role });
          return reply(200, { data: { ...body.data, displayName: person, role: billing.role } });
        }
        if (pathname === `${prefix}/mine` && req.method === "GET" && billing.mine) {
          billing.mineReads++;
          return reply(billing.mine.status, billing.mine.status === 200 ? { data: billing.mine.data } : { error: "test_unavailable" });
        }
        if (pathname === `${prefix}/invoices` && req.method === "GET") return reply(200, { data: billing.invoices });
        if (pathname === `${prefix}/receivables/aging`) {
          const asOf = searchParams.get("asOf"), totals = { currentCents: 0, days31To60Cents: 12500, days61To90Cents: 0, over90Cents: 40000, totalCents: 52500, invoiceCount: 2 };
          return reply(200, { data: asOf === "2026-01-31" ? { asOf, totals: {}, accounts: [], invoices: [], invoicesTruncated: false }
            : { asOf, totals: { USD: totals }, accounts: [{ accountId: "pba1", accountName: "Lin family", totals: { USD: totals } }], invoices: [], invoicesTruncated: false } });
        }
        if (pathname === `${prefix}/providers` && req.method === "GET") return reply(200, { data: billing.providers });
        if (pathname.startsWith(`${prefix}/`) && req.method === "POST") {
          let raw = "";
          req.on("data", c => { raw += c; });
          return req.on("end", () => {
            const body = JSON.parse(raw || "{}");
            billing.writes.push({ person: billing.person, path: pathname.slice(prefix.length), body });
            const draft = billing.invoices[1];
            const line = draft.lines.find(l => l.id === "pbl3");
            const provider = billing.providers[0];
            switch (pathname.slice(prefix.length)) {
              case "/invoices/pbi2/lines":
                draft.lines.push({ ...body, id: "pbl3", needsApproval: true, needsVerification: true, approved: false, verified: false });
                break;
              case "/providers":
                billing.providers.push({ ...body, id: "pbv1", status: "proposed", verified: false });
                break;
              case "/invoice-lines/pbl3/approve": Object.assign(line, { approved: true, needsApproval: false }); break;
              case "/providers/pbv1/approve": provider.status = "approved"; break;
              case "/invoice-lines/pbl3/verify": Object.assign(line, { verified: true, needsVerification: false }); break;
              case "/providers/pbv1/verify": provider.verified = true; break;
              case "/invoices/pbi2/issue": Object.assign(draft, { status: "issued", number: "INV-2026-0002" }); break;
              default: return reply(404, { error: "not_found" });
            }
            return reply(200, { data: {} });
          });
        }
      }
      if (pathname === "/api/homeschool/audit" || pathname === "/api/private-school/audit") {
        const reply = (status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); return res.end(JSON.stringify(body)); };
        if (!aud01 || req.method !== "GET") return reply(404, { error: "not_found" });
        aud01Trail.push(`${state.role} ${pathname}`);
        if (aud01Deny) return reply(403, { error: "not_allowed" });
        if (pathname === "/api/homeschool/audit") return reply(200, { data: AUD01_TRAILS.home });
        const me = hsp10 ? HSP10[hsp10Who] : HSP10.admin;
        return reply(200, { data: AUD01_TRAILS.school.filter(a => me.role === "school_admin" || a.byUserId === me.userId) });
      }
      if (/^\/api\/(homeschool\/relationships|private-school\/guardian-links)(\/[^/]+\/revoke)?$/.test(pathname)) {
        const reply = (status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); return res.end(JSON.stringify(body)); };
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => {
          if (!aud01) return reply(404, { error: "not_found" });
          aud01Access.push(`${state.role} ${req.method} ${pathname}${raw ? ` ${raw}` : ""}`);
          const list = pathname.startsWith("/api/homeschool") ? AUD01_ACCESS.home : AUD01_ACCESS.school;
          if (req.method === "GET" && !pathname.endsWith("/revoke")) return reply(200, { data: list });
          if (req.method === "POST" && pathname.endsWith("/revoke")) return reply(200, { data: { revoked: true } });
          return reply(404, { error: "not_found" });
        });
      }
      // HSP-10 reminders: each person's own notices and mark read (404 for anyone else's), as the routes answer.
      if (pathname.startsWith("/api/private-school/notices")) {
        const reply = (status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); return res.end(JSON.stringify(body)); };
        if (!hsp10) return reply(404, { error: "not_found" });
        const sub = pathname.slice("/api/private-school/notices".length) || "/", mine = hsp10Data.notices[HSP10[hsp10Who].id] || [];
        psnTrail.push(`${hsp10Who} ${req.method} ${sub}`);
        if (req.method === "GET" && sub === "/") return reply(200, { data: mine });
        const [, id, what] = sub.split("/"), n = mine.find(x => x.id === id);
        if (req.method !== "POST" || what !== "read") return reply(404, { error: "not_found" });
        psnSent.push(`${hsp10Who} POST ${sub}`);
        if (!n) return reply(404, { error: "not_found" });
        n.readAt ??= new Date().toISOString();
        return reply(200, { data: n });
      }
      // HSP-10 slice 2: the employee records API as src/private-school-employee-routes.js answers: 403 to a non-manager, and 404
      // (never the { data: [] } fallback) for any path it doesn't have or when no test asked for it.
      if (pathname.startsWith("/api/private-school/employees")) {
        const reply = (status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); return res.end(JSON.stringify(body)); };
        if (!hsp10) return reply(404, { error: "not_found" });
        const sub = pathname.slice("/api/private-school/employees".length) || "/", me = HSP10[hsp10Who], d = hsp10Data;
        const manager = hsp10Who === "admin" || (hsp10Who === "hr" && d.hr), out = r => ({ ...r, credentials: r.credentials.map(({ by: _b, ...c }) => c) });
        hsp10Trail.push(`${hsp10Who} ${req.method} ${sub}${searchParams.toString() ? `?${searchParams}` : ""}`);
        const no = () => reply(403, { error: "not_allowed" }), [, id, what] = sub.split("/");
        if (req.method === "GET") {
          if (sub === "/") return manager ? reply(200, { data: d.staff.map(m => ({ ...m, hrRepresentative: m.membershipId === "pm2" && d.hr, status: "active", campusId: null })) }) : no();
          if (sub === "/me") return reply(200, { data: out(d.records[me.id] || { credentials: [], contracts: [], steps: [] }) });
          if (sub === "/expiring") return !manager ? no() : searchParams.get("days") !== "60" ? reply(400, { error: "invalid_days" })
            : reply(200, { data: Object.entries(d.records).flatMap(([m, r]) => r.credentials.filter(c => c.status === "approved" && c.expiresOn && c.expiresOn <= hsp10Day(60))
              .map(c => ({ id: c.id, membershipId: m, kind: c.kind, expiresOn: c.expiresOn, expired: c.expiresOn < hsp10Day(0) }))) });
          if (!what && d.records[id]) return manager || id === me.id ? reply(200, { data: out(d.records[id]) }) : no();
          return reply(404, { error: "not_found" });
        }
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => {
          const b = JSON.parse(raw || "{}"), rec = d.records[id];
          hsp10Sent.push(`${hsp10Who} ${req.method} ${sub} ${JSON.stringify(b)}`);
          if (req.method === "PUT" && what === "hr" && rec) { if (hsp10Who !== "admin") return no(); d.hr = b.on; return reply(200, { data: { membershipId: id, hrRepresentative: b.on } }); }
          if (req.method !== "POST") return reply(404, { error: "not_found" });
          if (id === "credentials" && sub.endsWith("/decision")) {
            if (!manager) return no();
            const c = Object.values(d.records).flatMap(r => r.credentials).find(x => x.id === what && x.status === "submitted" && x.by !== me.id);
            if (!c) return reply(404, { error: "no_submitted_credential" });
            c.status = b.decision === "approve" ? "approved" : "rejected"; c.decidedAt = new Date().toISOString();
            return reply(200, { data: { id: c.id, status: c.status } });
          }
          if (!rec) return reply(404, { error: "not_found" });
          if (what === "credentials") {
            if (!manager && id !== me.id) return no();
            if (rec.credentials.some(c => c.status !== "rejected" && c.kind === b.kind && c.issuedOn == b.issuedOn && c.expiresOn == b.expiresOn)) return reply(409, { error: "already_recorded" });
            const c = { id: `pc${++d.n}`, kind: b.kind, issuer: b.issuer ?? null, reference: b.reference ?? null, issuedOn: b.issuedOn ?? null, expiresOn: b.expiresOn ?? null,
              status: manager ? "approved" : "submitted", decidedAt: manager ? new Date().toISOString() : null, by: me.id };
            rec.credentials.push(c);
            return reply(201, { data: { id: c.id, status: c.status } });
          }
          if (!manager) return no();
          if (what === "contracts") { rec.contracts.unshift({ id: `pk${++d.n}`, kind: b.kind, startsOn: b.startsOn, endsOn: b.endsOn ?? null, signedOn: b.signedOn ?? null }); return reply(201, { data: { id: `pk${d.n}` } }); }
          if (what === "steps") { rec.steps.push({ phase: b.phase, step: b.step, doneAt: new Date().toISOString() }); return reply(201, { data: { id: `ps${++d.n}` } }); }
          return reply(404, { error: "not_found" });
        });
      }
      if (/^\/api\/safety\/(drills|plans)/.test(pathname)) safetyTrail.push({ role: state.role, method: req.method, path: pathname });
      if (/^\/api\/safety\/(drills|plans)/.test(pathname) && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { safetySent.push({ path: pathname, body: JSON.parse(raw || "{}") });
          res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: {} })); });
      }
      const endpoint = pathname.match(/^\/api\/commerce\/providers\/(paypal|square|btcpay)\/webhook-endpoint(?:\/(rotate))?$/);
      if (endpoint && req.method === "POST" && endpoint[2] === "rotate") {
        const processor = endpoint[1], webhookUrl = `https://hooks.example.test/api/commerce/webhooks/${processor}/smoke-token-${state.endpointOps.issued + 1}`;
        state.endpointOps.issued++;
        state.endpointOps.urls.push(webhookUrl);
        res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" });
        return res.end(JSON.stringify({ data: { processor, webhookUrl, notice: "Copy this URL now. It will not be shown again." } }));
      }
      if (endpoint && req.method === "DELETE" && !endpoint[2]) {
        state.endpointOps.revoked++;
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        return res.end(JSON.stringify({ data: { processor: endpoint[1], revoked: 1, active: false } }));
      }
      if (/^\/api\/remote-lessons\/[^/]+\/join$/.test(pathname) && req.method === "POST") {
        remoteJoins.push(pathname);
        res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" });
        return res.end(JSON.stringify({ data: { joinUrl: "https://zoom.us/j/123", already: false } }));
      }
      const checkin = /^\/api\/rooms\/([^/]+)\/checkin$/.exec(pathname);
      if (checkin && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { checkins.push({ room: checkin[1], ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ data: { room: "Room 101", kind: "classroom", class: "Math 3", checkedInAt: new Date().toISOString(), already: false, method: "display_qr" } })); });
      }
      if (/^\/api\/rooms\/[^/]+\/door-qr$/.test(pathname) && req.method === "POST") {
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        return res.end(JSON.stringify({ data: { room: "Room 101", path: "/app/#/scan?r=x&d=y", qr: ["1110111", "1010101", "1110111", "0000000", "1110111", "1010101", "1110111"], note: "Print it now: it isn't shown again." } }));
      }
      if (pathname === "/api/safety/incidents/inc1/room-status" && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { roomReports.push(JSON.parse(raw || "{}"));
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "rr1", status: "needs_help", room: "Room 12", alerted: 2, at: new Date().toISOString() } })); });
      }
      if (pathname === "/api/library/notices/prepare-overdue" && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { libraryNotices.push(JSON.parse(raw || "{}"));
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { queued: 2, notified: 5, channel: "in_app", noticeType: "overdue_digest" } })); });
      }
      if (/^\/api\/integrations\/(connectors\/c1\/schedule|schedules\/pause-all)/.test(pathname) && req.method !== "GET") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { syncSent.push({ method: req.method, path: pathname, body: JSON.parse(raw || "{}") });
          const own = pathname.endsWith("/approve") && syncSchedule?.updated_by === "Supt";
          res.writeHead(own ? 409 : 200, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(own ? { error: "approver_must_differ" } : { data: {} })); });
      }
      if (familyDocs && ((pathname === "/api/family/children/c1/history-contributions/fc1/documents" && req.method === "POST") || (pathname === "/api/history/document-policy" && req.method === "PUT"))) {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { familyDocs.push({ path: req.url, type: req.headers["content-type"], raw });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: {} })); });
      }
      if (inquirySchools && pathname === "/api/schools") {
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        return res.end(JSON.stringify({ data: [{ id: "s1", name: "Maple", status: "active" }, { id: "s2", name: "Oak", status: "active" }] }));
      }
      if (pathname === "/api/enrollment/inquiries" && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { inquiriesSent.push(JSON.parse(raw || "{}"));
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "ap9" } })); });
      }
      if (pathname === "/api/students/c9/translation/u1" && req.method === "PUT") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { translationSent.push(JSON.parse(raw || "{}"));
          res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ data: { enabled: true, language: "es", version: 1 } })); });
      }
      if (pathname === "/api/students/c9/guardians/u1/disable" && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { linksEnded.push(JSON.parse(raw || "{}"));
          res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ data: { status: "disabled", passesCancelled: 1 } })); });
      }
      if ((pathname.startsWith("/api/facilities/parts") || /^\/api\/school-operations\/facilities\/[^/]+\/assign$/.test(pathname)) && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { const b = JSON.parse(raw || "{}"); partsSent.push({ path: pathname, ...b });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ data: pathname.endsWith("/movements") ? { id: "pm1", on_hand: 3 + b.change } : { id: "fx2" } })); });
      }
      if ((pathname === "/api/facilities/inspections" || pathname.startsWith("/api/school-operations/schedules")) && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { facilitySent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ data: pathname.endsWith("/run-due") ? { generatedCount: 2, work: [] } : { id: "fx1" } })); });
      }
      if (pathname.startsWith("/api/library/reading/") && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { readingSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "rr3" } })); });
      }
      if (/^\/api\/athletics\/(national-)?championship/.test(pathname) && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { champSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "x6" } })); });
      }
      if (/^\/api\/athletics\/contest/.test(pathname) && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { contestSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "x5" } })); });
      }
      if (ath14 && pathname === "/api/activities/a1/events" && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { dashSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "x12" } })); });
      }
      if (lrn09 && /^\/api\/learning\/reading-(programs|results)/.test(pathname) && ["POST", "PUT"].includes(req.method)) {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { readingProgramSent.push({ method: req.method, path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "x13" } })); });
      }
      if (lrn11 && pathname.endsWith("/records") && req.method === "GET") readinessQueries.push(searchParams.toString());
      if (pathname.startsWith("/api/learning/readiness-") && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { readinessSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "x13" } })); });
      }
      if (lrn12 && pathname.startsWith("/api/learning/workforce-credential") && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { wfcSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "x13" } })); });
      }
      if (lrn08 && pathname.startsWith("/api/interventions/plans/") && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { pmSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "x08" } })); });
      }
      if (lrn10 && pathname.endsWith("/participants") && req.method === "GET") cteQueries.push(searchParams.toString());
      if (lrn10 && /^\/api\/learning\/cte-(programs|participants)/.test(pathname) && ["POST", "DELETE"].includes(req.method)) {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { cteSent.push({ method: req.method, path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "x14" } })); });
      }
      if (ops07 && /^\/api\/(purchasing|finance\/controls)\//.test(pathname) && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { purchaseSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          const refused = pathname.endsWith("/purchase-order");
          res.writeHead(refused ? 409 : 201, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify(refused ? { error: "purchase_order_requires_budget_line" } : { data: { id: "pr9" } })); });
      }
      // LIB-01: the library services as library-routes.js, library-circulation-routes.js and library-intelligence-routes.js answer
      // each role. Writes are kept in lib01Sent; each request in lib01Trail.
      if (lib01 && (/^\/api\/library\/(requests|policy|intelligence|catalogues)(\/|$)/.test(pathname) || (pathname === "/api/schools" && ["superintendent", "it_admin"].includes(state.role)))) {
        const role = state.role, now = new Date().toISOString(), district = ["superintendent", "it_admin"].includes(role);
        const reply = (status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
        const managers = ["superintendent", "it_admin", "principal"], desk = [...managers, "librarian"], staff = [...managers, "teacher"];
        lib01Trail.push(`${role} ${req.method} ${pathname}${searchParams.toString() ? `?${searchParams}` : ""}`);
        if (pathname === "/api/schools") return reply(200, { data: [{ id: "s1", name: "Maple", status: "active" }, { id: "s2", name: "Oak", status: "active" }] });
        if (req.method !== "GET") {
          let raw = ""; req.on("data", c => { raw += c; });
          return req.on("end", () => { const body = JSON.parse(raw || "{}"); lib01Sent.push({ role, method: req.method, path: pathname, ...body });
            if (pathname === "/api/library/catalogues/import") return !managers.includes(role) ? reply(403, { error: "library_manager_required" })
              : reply(201, { data: { importId: "im1", accepted: body.records.filter(r => r.title).length, skipped: body.records.filter(r => !r.title).length, submitted: body.records.length } });
            if (pathname === "/api/library/requests") return !staff.includes(role) ? reply(403, { error: "library_access_forbidden" })
              : /Refused/.test(body.title || "") ? reply(400, { error: "invalid_library_request" }) : reply(201, { data: { id: "rq9", status: "open", ...body } });
            if (pathname.startsWith("/api/library/requests/")) return desk.includes(role) ? reply(200, { data: { id: pathname.split("/")[4], status: body.status } }) : reply(403, { error: "library_manager_required" });
            if (pathname === "/api/library/policy" && req.method === "PUT") { if (!desk.includes(role)) return reply(403, { error: "library_manager_required" });
              lib01Policy = { school_id: body.schoolId || "s1", loan_days: body.loanDays, max_renewals: body.maxRenewals, renewal_days: body.renewalDays, overdue_grace_days: body.overdueGraceDays, updated_at: now };
              return reply(200, { data: lib01Policy }); }
            reply(404, { error: "not_found" }); });
        }
        const rq = (id, school_id, requested_by, request_type, title, quantity, status, extra = {}) => ({ id, district_id: "d1", school_id, school_name: school_id === "s1" ? "Maple" : "Oak", item_id: null,
          request_type, title, quantity, status, from_school_id: null, to_school_id: null, from_school_name: null, to_school_name: null, note: null, requested_by, reviewed_by: null, created_at: now, updated_at: now, ...extra });
        const all = [rq("rq1", "s1", "u2", "purchase", "Charlotte's Web", 3, "open", { note: "Class set for Room 12" }), rq("rq2", "s1", "u1", "repair", "Atlas", 1, "open"),
          rq("rq3", "s1", "u3", "transfer", "Holes", 4, "approved", { from_school_id: "s2", to_school_id: "s1", from_school_name: "Oak", to_school_name: "Maple" }),
          rq("rq4", "s1", "u1", "withdrawal", "Old encyclopedia", 1, "declined"), rq("rq5", "s2", "u4", "purchase", "Oak shelf book", 2, "open")];
        switch (pathname) {
          case "/api/library/requests": return ![...staff, "librarian"].includes(role) ? reply(403, { error: "library_access_forbidden" })
            : reply(200, { data: district ? all : all.filter(r => [r.school_id, r.from_school_id, r.to_school_id].includes("s1")) });
          case "/api/library/policy": { if (![...desk, "teacher"].includes(role)) return reply(403, { error: "library_access_forbidden" });
            const school = district ? searchParams.get("schoolId") : "s1";
            if (!school) return reply(400, { error: "school_id_required" });
            return reply(200, { data: lib01Policy?.school_id === school ? lib01Policy : { school_id: school, loan_days: 14, max_renewals: 2, renewal_days: 14, overdue_grace_days: 0, defaults: true } }); }
          case "/api/library/intelligence/overview": return !desk.includes(role) ? reply(403, { error: "library_access_forbidden" })
            : reply(200, { data: { totals: { title_records: 120, physical_copies: 300, available_copies: 240, unavailable_copies: 60, out_of_stock_titles: 4, high_demand_titles: 7 },
              overdue: { overdue_loans: 5 }, losses: { lost_loans: 2 }, schools: district ? [{ id: "s1", name: "Maple", title_records: 70, copies: 180, available_copies: 140 }, { id: "s2", name: "Oak", title_records: 50, copies: 120, available_copies: 100 }]
                : [{ id: "s1", name: "Maple", title_records: 70, copies: 180, available_copies: 140 }] } });
          case "/api/library/intelligence/recommendations": return !desk.includes(role) ? reply(403, { error: "library_access_forbidden" })
            : reply(200, { data: { transferCandidates: [{ isbn: "9780440414803", title: "Holes", creator: "Louis Sachar", from_school_id: "s2", from_school: "Oak", available_copies: 3, to_school_id: "s1", to_school: "Maple", destination_copies: 2,
              recommendation: "Review cross-school transfer; librarian approval required" }], collectionGaps: [{ school_id: "s1", subject: "Science", out_of_stock_titles: 3 }],
              purchaseReview: [{ school_id: "s1", title: "Matilda", isbn: "9780142410370", subject: "Fiction", active_overdue_or_lost: 2, recommendation: "Review replacement or additional purchase; verify physical inventory first" }] } });
        }
        return reply(404, { error: "not_found" });
      }
      // NTF-01: the notification settings as src/notify-routes.js, school-operations-notification-routes.js and transport-routes.js answer.
      if (ntf01 && NTF01_PATHS.includes(pathname)) {
        ntf01Trail.push(`${state.role} ${req.method} ${pathname}`);
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => {
          const b = JSON.parse(raw || "{}"), d = ntf01Data, parent = state.role === "parent";
          const reply = (status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
          if (req.method !== "GET") ntf01Sent.push({ role: state.role, method: req.method, path: pathname, ...b });
          switch (`${req.method} ${pathname}`) {
            case "GET /api/me/notification-preferences": return reply(200, { data: d.mine });
            case "PUT /api/me/notification-preferences":
              if (b.smsEnabled === true && !d.mine.phoneVerifiedAt) return reply(409, { error: "verified_phone_required" });
              Object.assign(d.mine, b); return reply(200, { data: d.mine });
            case "POST /api/me/phone-verification/start": return d.noTexts ? reply(503, { error: "phone_verification_unavailable" }) : reply(202, { data: { status: "pending" } });
            case "POST /api/me/phone-verification/check":
              if (d.noTexts) return reply(503, { error: "phone_verification_unavailable" });
              if (b.code !== "123456") return reply(400, { error: "verification_not_approved" });
              Object.assign(d.mine, { phoneE164: b.phoneE164, phoneVerifiedAt: new Date().toISOString(), smsEnabled: false });
              return reply(200, { data: { phoneE164: d.mine.phoneE164, phoneVerifiedAt: d.mine.phoneVerifiedAt, smsEnabled: false } });
            case "GET /api/school-operations/notification-preferences": return reply(200, { data: d.ops });
            case "PUT /api/school-operations/notification-preferences": Object.assign(d.ops, b); return reply(200, { data: d.ops });
            case "GET /api/transport/arrival-alerts/preference": return parent ? reply(200, { data: { enabled: d.bus } }) : reply(403, { error: "forbidden" });
            case "PUT /api/transport/arrival-alerts/preference": if (!parent) return reply(403, { error: "forbidden" }); d.bus = b.enabled; return reply(200, { data: { enabled: d.bus } });
          }
          return reply(404, { error: "not_found" });
        });
      }
      // APP-14: staff access reviews as src/access-review-routes.js answers each role (db/241's rules, kept small).
      // arv14Sent lists every write, arv14Trail every request, as "role METHOD path?query".
      if (arv14 && (pathname.startsWith("/api/access-reviews") || (pathname === "/api/schools" && ["superintendent", "it_admin"].includes(state.role)))) {
        const role = state.role, district = ["superintendent", "it_admin"].includes(role), staff = arv14Staff;
        const reply = (status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
        if (pathname === "/api/schools") return reply(200, { data: [{ id: "s1", name: "Maple", status: "active" }, { id: "s2", name: "Oak", status: "active" }] });
        arv14Trail.push(`${role} ${req.method} ${pathname}${searchParams.toString() ? `?${searchParams}` : ""}`);
        if (role === "vice_principal") return reply(403, { error: "principal_only" });
        // eduos_access_reviewer(): the principal reviews their school's staff, the district everyone (never oneself).
        const mine = staff.filter(p => district || (p.school_id === "s1" && p.role !== "principal"));
        if (req.method === "GET") {
          if (!district && role !== "principal") return reply(403, { error: "access_review_forbidden" });
          const school = searchParams.get("schoolId");
          return reply(200, { data: { staff: mine.filter(p => !school || p.school_id === school), windows: arv14Windows } });
        }
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => {
          const body = JSON.parse(raw || "{}");
          arv14Sent.push({ role, path: pathname, ...body });
          if (pathname === "/api/access-reviews/windows") {
            if (!district) return reply(403, { error: "district_opens_reviews" });
            const marked = mine.filter(p => p.standing === "green" && !p.proposal_id && (!body.schoolId || p.school_id === body.schoolId));
            marked.forEach(p => { p.standing = "yellow"; });
            const w = { id: `w${arv14Windows.length + 1}`, school_id: body.schoolId ?? null, kind: body.kind, opened_by: "u1", opened_at: new Date().toISOString() };
            arv14Windows.unshift(w);
            return reply(201, { data: { ...w, markedYellow: marked.length } });
          }
          const set = pathname.match(/^\/api\/access-reviews\/memberships\/([^/]+)$/);
          if (set) {
            if (!district && role !== "principal") return reply(403, { error: "access_review_forbidden" });
            const p = mine.find(x => x.membership_id === set[1]);
            if (!p) return reply(404, { error: "membership_not_found" });
            if (arv14Conflict || p.proposal_id) { arv14Conflict = false; return reply(409, { error: "access_review_pending" }); }
            if (p.standing === "black") return reply(409, { error: "account_cancelled" });
            if (!district && !["green", "yellow"].includes(p.standing)) return reply(409, { error: "district_decides_this_account" });
            const proposed = !district && ["red", "black"].includes(body.standing);
            if (proposed) Object.assign(p, { proposal_id: `p-${p.membership_id}`, proposed_standing: body.standing, proposed_by: "u1", proposed_at: new Date().toISOString() });
            else p.standing = body.standing;
            // arv14Lost: the change is saved, then the gateway times out, so the browser never sees the answer.
            if (arv14Lost) { arv14Lost = false; return reply(504, { error: "gateway_timeout" }); }
            return reply(201, { data: { id: "st1", membership_id: p.membership_id, standing: body.standing, state: proposed ? "proposed" : "in_effect" } });
          }
          const decide = pathname.match(/^\/api\/access-reviews\/standings\/([^/]+)\/decision$/);
          if (decide) {
            if (!district) return reply(403, { error: "district_signs_off" });
            const p = mine.find(x => x.proposal_id === decide[1]);
            if (!p) return reply(404, { error: "proposal_not_found" });
            if (body.decision === "confirm") p.standing = p.proposed_standing;
            Object.assign(p, { proposal_id: null, proposed_standing: null, proposed_by: null, proposed_at: null });
            return reply(200, { data: { id: decide[1], standing: p.standing, state: body.decision === "confirm" ? "in_effect" : "declined" } });
          }
          reply(404, { error: "not_found" });
        });
      }
      // OPS-08: supply requests as the API answers each role (a vice principal without the right reads as a requester).
      // Writes are kept in ops08Sent; each read in ops08Trail.
      if (ops08 && (pathname.startsWith("/api/school-supplies") || (pathname === "/api/access-reviews" && state.role === "principal")
        || (pathname === "/api/purchasing/requests" && ["principal", "vice_principal", "superintendent"].includes(state.role))
        || (pathname === "/api/schools" && state.role === "superintendent"))) {
        const role = state.role, now = new Date().toISOString();
        const reply = (status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
        ops08Trail.push(`${role} ${req.method} ${pathname}`);
        if (req.method !== "GET") {
          let raw = ""; req.on("data", c => { raw += c; });
          return req.on("end", () => { const body = JSON.parse(raw || "{}"); ops08Sent.push({ role, method: req.method, path: pathname, ...body });
            // The database refuses a request that names a student of the school (db/270).
            if (pathname === "/api/school-supplies" && /Alice/.test(body.item || "")) return reply(400, { error: "request_refused", message: "A request can't name a student." });
            reply(req.method === "POST" && /\/(school-supplies|delegations|purchasing-link)$/.test(pathname) ? 201 : 200, { data: { id: "x8" } }); });
        }
        const sr = (id, requestedBy, item, quantity, status, extra = {}) => ({ id, schoolId: "s1", requestedBy, item, quantity, status, requestedAt: now, ...extra });
        const all = [sr("sr1", "u2", "Whiteboard markers", 24, "requested", { reason: "Room 12 is out", requesterName: "Terry Teacher" }), sr("sr2", "u1", "Graph paper", 5, "requested"),
          sr("sr3", "u3", "Glue sticks", 40, "approved", { decisionNote: "Order this week.", decidedAt: now }),
          sr("sr4", "u1", "Chart paper", 2, "declined", { decisionNote: "Not in this term's budget.", decidedAt: now }), sr("sr5", "u4", "Paper towels", 10, "requested", { schoolId: "s2" })];
        const asker = ["teacher", "counselor", "nurse", "librarian", "coach", "maintenance", "lunch_staff", "school_secretary", "principal", "vice_principal"].includes(role);
        switch (pathname) {
          // Row security: a requester reads their own, the principal the school's, the superintendent the district's (and asks for none).
          case "/api/school-supplies": return asker || role === "superintendent" ? reply(200, { data: role === "superintendent" ? all.filter(r => r.requestedBy !== "u1")
            : role === "principal" ? all.filter(r => r.schoolId === "s1") : all.filter(r => r.requestedBy === "u1") }) : reply(403, { error: "forbidden" });
          case "/api/school-supplies/delegations": return role === "principal" ? reply(200, { data: [{ id: "dl1", vicePrincipalUserId: "u-vp2", grantedAt: now },
            { id: "dl0", vicePrincipalUserId: "u-vp1", grantedAt: now, revokedAt: now }] }) : reply(403, { error: role === "vice_principal" ? "principal_only" : "forbidden" });
          case "/api/school-supplies/settings": return ["principal", "vice_principal", "superintendent"].includes(role) ? reply(200, { data: [{ schoolId: "s1", minSupplyRequests: 8, setAt: now },
            ...(role === "superintendent" ? [{ schoolId: "s2", minSupplyRequests: 5, setAt: now }] : [])] }) : reply(403, { error: "forbidden" });
          case "/api/school-supplies/sr3/purchasing-link": return ops08Sent.some(x => x.path === pathname) && ["principal", "vice_principal", "superintendent"].includes(role)
            ? reply(200, { data: { id: "ln1", supplyRequestId: "sr3", purchaseRequestId: "pr1", linkedBy: "u1", linkedAt: now } }) : reply(404, { error: "purchasing_link_not_found" });
          case "/api/access-reviews": return reply(200, { data: { windows: [], staff: [
            { membership_id: "m1", user_id: "u-teacher", display_name: "Teacher S1", role: "teacher", school_id: "s1", membership_status: "active" },
            { membership_id: "m2", user_id: "u-vp1", display_name: "Vice Principal One", role: "vice_principal", school_id: "s1", membership_status: "active" },
            { membership_id: "m3", user_id: "u-vp2", display_name: "Vice Principal Two", role: "vice_principal", school_id: "s1", membership_status: "active" },
            { membership_id: "m4", user_id: "u-vp3", display_name: "Vice Principal Three", role: "vice_principal", school_id: "s1", membership_status: "disabled" }] } });
          case "/api/purchasing/requests": return reply(200, { data: [
            { id: "pr1", schoolId: "s1", requestedBy: "u1", title: "Art room glue", controlStatus: "submitted" }, { id: "pr2", schoolId: "s1", requestedBy: "u9", title: "Another leader's chairs", controlStatus: "submitted" },
            { id: "pr3", schoolId: "s1", requestedBy: "u1", title: "Shelves", controlStatus: "approved" }, { id: "pr4", schoolId: "s2", requestedBy: "u1", title: "Oak paper", controlStatus: "submitted" }] });
          case "/api/schools": return reply(200, { data: [{ id: "s1", name: "Maple", status: "active" }, { id: "s2", name: "Oak", status: "active" }] });
        }
        // A real server answers 404 for a supply path it has no answer for, never an empty list.
        return reply(404, { error: "not_found" });
      }
      // SAFE-06 / pick-up: the safety leads and the release ledger as src/district-alert-routes.js and src/pickup-routes.js answer.
      // A real server answers 404 for these paths before they're deployed, never the { data: [] } fallback.
      if (pathname.startsWith("/api/district-alerts/leads") || pathname === "/api/pickup/accountability" || (saf01 && pathname === "/api/schools" && state.role === "superintendent")) {
        const role = state.role, now = new Date().toISOString();
        const reply = (status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
        if (!saf01) return reply(404, { error: "not_found" });
        if (pathname === "/api/schools") return reply(200, { data: [{ id: "s1", name: "Maple", status: "active" }, { id: "s2", name: "Oak", status: "active" }, { id: "s3", name: "Old Mill", status: "inactive" }] });
        saf01Trail.push(`${role} ${req.method} ${pathname}${searchParams.toString() ? `?${searchParams}` : ""}`);
        const leader = ["superintendent", "principal", "vice_principal"].includes(role);
        if (pathname === "/api/district-alerts/leads" && req.method === "GET") {
          if (!leader) return reply(403, { error: "forbidden" });
          // eduos_district_safety_leads() and the eligible list answer only the superintendent.
          return reply(200, { data: role === "superintendent" ? { leads: saf01Leads, eligible: [{ id: "u-owen", name: "Owen Oak", role: "principal" },
            { id: "u-pat", name: "Pat Principal", role: "principal" }, { id: "u-pat", name: "Pat Principal", role: "vice_principal" }, { id: "u-vera", name: "Vera Vice", role: "vice_principal" }] } : { leads: [], eligible: [] } });
        }
        const lead = pathname.match(/^\/api\/district-alerts\/leads\/([^/]+)$/);
        if (lead && req.method === "PUT") {
          let raw = ""; req.on("data", c => { raw += c; });
          return req.on("end", () => { const body = JSON.parse(raw || "{}"); saf01Sent.push({ role, path: pathname, ...body });
            if (!leader) return reply(403, { error: "forbidden" });
            if (role !== "superintendent") return reply(403, { error: "not_authorized_for_district_alerts" });
            if (typeof body.on !== "boolean") return reply(400, { error: "invalid_lead" });
            const names = { "u-pat": "Pat Principal", "u-vera": "Vera Vice" };
            if (body.on && !names[lead[1]]) return reply(400, { error: "not_eligible" });
            saf01Leads = body.on ? [...saf01Leads.filter(l => l.userId !== lead[1]), { userId: lead[1], name: names[lead[1]], namedAt: now }].sort((a, b) => a.name.localeCompare(b.name))
              : saf01Leads.filter(l => l.userId !== lead[1]);
            reply(200, { data: { userId: lead[1], on: body.on } }); });
        }
        if (pathname === "/api/pickup/accountability" && req.method === "GET") {
          // A vice principal acts with the principal's permissions (src/auth.js authorityRole), so reads their own school too.
          if (!["superintendent", "principal", "vice_principal"].includes(role)) return reply(403, { error: "forbidden" });
          const schoolId = role === "superintendent" ? searchParams.get("schoolId") : "s1";
          if (!schoolId) return reply(400, { error: "school_id_required" });
          if (!["s1", "s2"].includes(schoolId)) return reply(404, { error: "school_not_found" });
          const ev = (id, event, student_name, adult_name, relationship, reason, recorded_by) => ({ id, event, at: now, reason, student_name, adult_name, relationship, recorded_by });
          return reply(200, { data: schoolId === "s1" ? { school: { id: "s1", name: "Maple" }, totals: { released: 1, verified: 2, denied: 1, blocked: 1, learners_released: 1 }, events: [
            ev("pe1", "released", "Alice A", "Gwen A", "Mother", null, "Teacher S1"), ev("pe2", "verified", "Alice A", "Gwen A", "Mother", null, "Teacher S1"),
            ev("pe3", "denied", "Bob B", "Sam B", "Uncle", "pass_expired", "Teacher S1"), ev("pe4", "blocked", "Bob B", "Ray R", null, "do_not_release", null)] }
            : { school: { id: "s2", name: "Oak" }, totals: { released: 0, verified: 0, denied: 0, blocked: 0, learners_released: 0 }, events: [] } });
        }
        return reply(404, { error: "not_found" });
      }
      // TRN-06 slice 4: who asked for bus eligibility, and one school's list or the superintendent's counts (?schoolId= decides).
      if (trn06 && pathname.startsWith("/api/transport/eligibility/") && req.method === "GET") {
        trn06Trail.push(`${state.role} ${pathname.split("/").pop()}${searchParams.toString() ? `?${searchParams}` : ""}`);
        if (pathname === "/api/transport/eligibility/riders-without-current") {
          const manager = ["principal", "vice_principal", "superintendent"].includes(state.role);
          const data = state.role === "superintendent" && !searchParams.get("schoolId") ? { counts: [{ schoolId: "s1", schoolName: "Maple", riders: 1 }, { schoolId: "s2", schoolName: "Oak Middle", riders: 0 }] }
            : { schoolId: "s1", riders: [{ studentId: "st2", name: "Bob B", grade: "4", routeId: "rt1", routeName: "North", schoolYear: TRN06_YEAR, status: "not_eligible" }] };
          res.writeHead(manager ? 200 : 404, { "content-type": "application/json", "cache-control": "no-store" });
          return res.end(JSON.stringify(manager ? { data } : { error: "not_found" }));
        }
      }
      if (trn06 && (pathname.startsWith("/api/transport/eligibility/") || /^\/api\/transport\/routes\/rt1\/riders(\/st2)?$/.test(pathname)) && ["POST", "PUT", "DELETE"].includes(req.method)) {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { trn06Sent.push({ role: state.role, method: req.method, path: pathname, ...JSON.parse(raw || "{}") });
          // Putting a learner with no current decision on a bus: "warn" answers with the warning, "require" refuses (TRN-06 slice 1).
          const rider = pathname.endsWith("/riders"), refused = rider && trn06Check === "require";
          res.writeHead(refused ? 409 : req.method === "POST" ? 201 : 200, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify(refused ? { error: "eligibility_required" } : { data: rider ? { id: "ra1", warning: "no_current_eligibility" } : { id: "x16" } })); });
      }
      if (staffNews && pathname.startsWith("/api/comms/")) {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => {
          staffNews.push(`${state.role} ${req.method} ${pathname}${raw && raw !== "{}" ? ` ${raw}` : ""}`);
          res.writeHead(req.method === "POST" ? 201 : 200, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ data: req.method === "POST" ? { id: "an1", recipients: 41 } : pathname === "/api/comms/announcements" ? [{ id: "an1", scope: "school",
            title: "Staff meeting", body: "Library, 3 PM.", author_name: "Pat Principal", class_teacher_name: null, created_at: new Date().toISOString(), read: false, read_count: null }] : [] }));
        });
      }
      if (officerRules && ["/api/admin/sro-policy", "/api/schools"].includes(pathname)) {
        const reply = (status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
        if (pathname === "/api/schools") return reply(200, { data: [{ id: "s1", name: "Maple", status: "active" }, { id: "s2", name: "Oak", status: "active" }] });
        if (req.method === "GET") return reply(200, { data: { allowedSchoolIds: officerRules.saved, allSchoolsAllowed: officerRules.saved === null, requireSuperintendentApproval: false, updatedAt: null } });
        let raw = "";
        req.on("data", d => { raw += d; });
        return req.on("end", () => { officerRules.sent.push(JSON.parse(raw || "{}")); reply(200, { data: {} }); });
      }
      if (staffPlan && (pathname === "/api/schools" || /^\/api\/staff-(management|workspace)(\/|$)/.test(pathname))) {
        const reply = (status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
        if (req.method === "POST") {
          let raw = "";
          req.on("data", d => { raw += d; });
          return req.on("end", () => {
            staffPlan.sent.push([state.role, pathname, JSON.parse(raw || "{}")]);
            if (pathname.endsWith("/shifts") && staffPlan.sent.length === 1) return reply(400, { error: "staff_member_not_active_in_school" });
            if (pathname.endsWith("/cancel")) staffPlan.shift = "cancelled";
            if (pathname.endsWith("/complete")) staffPlan.done = new Date().toISOString();
            reply(200, { data: { id: "x1" } });
          });
        }
        if (pathname === "/api/schools") return reply(200, { data: [{ id: "s1", name: "Maple", status: "active" }, { id: "s2", name: "Oak", status: "active" }] });
        const at = h => new Date(Date.now() + h * 3600000).toISOString();
        return reply(200, { data: pathname === "/api/staff-workspace"
          ? { tasks: [], handoffs: [], announcements: [], checklists: [
            { id: "dc1", title: "Lunchroom opening", domain: "meal_service", cadence: "daily", item_id: "di1", label: "Check the freezer log", position: 0, completed_at: staffPlan.done },
            { id: "dc1", title: "Lunchroom opening", domain: "meal_service", cadence: "daily", item_id: "di2", label: "Unlock the serving line", position: 1, completed_at: at(-1) }] }
          : { absences: [], coverage: [], staffing: [], people: state.role === "lunch_staff" ? [] : [
            { user_id: "u-teacher", display_name: "Teacher S1", role: "teacher", school_id: "s1" }, { user_id: "u-far", display_name: "Far Away", role: "librarian", school_id: "s2" }],
            shifts: [{ id: "sh1", staff_user_id: "u-lunch", display_name: "Lee Lunch", shift_date: at(24).slice(0, 10), starts_at: at(24), ends_at: at(25), department: "meal_service", assignment: "Serving line", status: staffPlan.shift }] } });
      }
      if (app15 && pathname.startsWith("/api/substitute-coverage/shifts")) {
        const reply = (status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
        if (req.method === "POST") {
          app15.sent.push(`${state.role} ${pathname}`);
          const to = app15.refuse ? null : { submit: "submitted", complete: "completed" }[pathname.split("/").pop()];
          if (!to) return reply(409, { error: "shift_not_submittable" });
          app15.status = to; return reply(200, { data: { id: "cs1", status: to } });
        }
        const mode = new URL(req.url, "http://x").searchParams.get("mode"), at = h => new Date(Date.now() - h * 3600000).toISOString();
        return reply(200, { data: mode === (state.role === "principal" ? "all" : "mine") ? [{ id: "cs1", schoolId: "s1", absentUserId: "u-abs", requestedBy: "u-lead",
          substituteUserId: "u1", shiftDate: at(8).slice(0, 10), shiftWindow: "full_day", startsAt: at(8), endsAt: at(1), roleNeeded: "teacher", status: app15.status }] : [] });
      }
      if (trneta && pathname === "/api/transport/runs/run-eta/arrival-alerts" && req.method === "PUT") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { const body = JSON.parse(raw || "{}"); trnetaSent.push({ role: state.role, ...body });
          if (!trnetaRefuse) trnetaPresets = body.minutes;
          res.writeHead(trnetaRefuse || 200, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify(trnetaRefuse ? { error: trnetaRefuse === 409 ? "run_not_in_progress" : "not_your_run" } : { data: { minutes: body.minutes } })); });
      }
      if (trn01 && (pathname.startsWith("/api/transport/routes") || pathname.startsWith("/api/transport/substitute-handoffs/")) && ["POST", "PATCH", "PUT"].includes(req.method)) {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { routeEditSent.push({ method: req.method, path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "rt9" } })); });
      }
      if (pathname.startsWith("/api/staff/continuing-education/") && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { ceSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "x11" } })); });
      }
      if (lrn06 && /^\/api\/(learning\/(courses\/k1\/groups|groups\/|assignments$|assignments\/qz6\/versions|versions\/)|assignments\/qz6$)/.test(pathname) && ["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { lrn06Sent.push({ method: req.method, path: pathname, ...JSON.parse(raw || "{}") });
          // Work is already recorded on v1, so the server refuses to delete it (db/374).
          const refused = req.method === "DELETE" && pathname === "/api/learning/versions/v1";
          res.writeHead(refused ? 409 : 201, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify(refused ? { error: "version_has_work" } : { data: { id: "x06" } })); });
      }
      if ((pathname.startsWith("/api/assessment-bank/") || pathname.endsWith("/quiz-items/from-bank")) && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { const body = JSON.parse(raw || "{}"); bankSent.push({ path: pathname, ...body });
          const named = pathname === "/api/assessment-bank/items" && body.prompt?.includes("Alice") && !body.confirm_not_students;
          res.writeHead(named ? 409 : 201, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify(named ? { error: "may_mention_students", words: ["Alice"] } : { data: { id: "x10" } })); });
      }
      if (/^\/api\/learning\/(courses\/[^/]+\/curriculum-alignments|curriculum-alignments\/)/.test(pathname) && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { courseAlignSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "x9" } })); });
      }
      if (/^\/api\/(resources\/[^/]+\/alignments|resource-alignments\/)/.test(pathname) && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { alignSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "x8" } })); });
      }
      if (/^\/api\/learning\/(state-standard-sets|standard-mappings)/.test(pathname) && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { standardsSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "x7" } })); });
      }
      // SIGN-01: the mock sign-in sends the guardian straight back to the app with a proof, as the district's provider would.
      if (ath14c && pathname === "/api/signing/verifications" && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { mcSent.push({ path: pathname, method: req.method, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ data: { authorizeUrl: `http://${req.headers.host}/app/index.html?verification=${SS_PROOF}#/activities`, expiresAt: new Date(Date.now() + 600_000).toISOString() } })); });
      }
      if (ath14c && /medical-cards|\/trainer$|sports-slips/.test(pathname) && req.method !== "GET") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { const b = JSON.parse(raw || "{}"); mcSent.push({ path: pathname, method: req.method, ...b });
          const data = /^\/api\/athletics\/cross-district-games\/[^/]+\/medical-cards$/.test(pathname) ? { sent: (b.studentIds || []).map(studentId => ({ studentId, cards: 1 })), refused: [] } : { id: "x6" };
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data })); });
      }
      if (ath13 && pathname.startsWith("/api/athletics/association-notices/") && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { at13Sent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          const withdraw = pathname.endsWith("/withdraw");
          res.writeHead(withdraw ? 200 : 201, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ data: withdraw ? { appealRef: "ap1", status: "withdrawn" } : { appealRef: "ap9", version: 1 } })); });
      }
      if (pathname.startsWith("/api/district/association-links") && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { saSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          const removed = pathname.endsWith("/remove"), members = pathname.endsWith("/members");
          res.writeHead(removed || members ? 200 : 201, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ data: removed ? { removedRosters: 2 } : members ? { schools: 2, teams: 3 } : {} })); });
      }
      if (pathname.startsWith("/api/district/associations") && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { saSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(pathname.endsWith("/vouch") ? 200 : 201, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ data: pathname.endsWith("/vouch") ? { status: "pending", vouches: 2 } : { id: "sa3", status: "pending" } })); });
      }
      if (pathname === "/api/sports/eligibility/policy" && req.method === "PATCH") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { physSent.push(JSON.parse(raw || "{}"));
          res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { ...JSON.parse(raw || "{}"), set: true } })); });
      }
      if ((/^\/api\/athletics\/(challenge|cross-district-games)/.test(pathname) && req.method === "POST") || (pathname === "/api/district/athletic-exchange" && req.method === "PUT")) {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { xdSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: pathname.endsWith("/send-association-roster") ? { sent: 3 } : { id: "x5" } })); });
      }
      if (pathname.startsWith("/api/athletics/team-registrations") && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { teamRegSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "x4" } })); });
      }
      if (pathname.startsWith("/api/athletics/official") && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { officialSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "x3" } })); });
      }
      if (/^\/api\/athletics\/rule(books|-modifications)/.test(pathname) && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { rulebookSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "x2" } })); });
      }
      if (pathname.startsWith("/api/athletics/competition-") && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { placementSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "x1", status: "requested" } })); });
      }
      if (pathname.startsWith("/api/athletics/association-memberships") && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { membershipSent.push({ path: pathname, ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "am3", status: "requested" } })); });
      }
      if (/^\/api\/students\/[^/]+\/emergency-contact-checks\/(verify|confirm)$/.test(pathname) && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { eccSent.push({ path: pathname, role: state.role, body: JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ data: { id: "ecc1", kind: pathname.endsWith("/verify") ? "staff_verified" : "family_confirmed", checkedAt: new Date().toISOString() } })); });
      }
      if (pathname === "/api/attendance" && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { attendanceSent.push(JSON.parse(raw || "{}"));
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "at1" } })); });
      }
      const cmd = /^\/api\/devices\/([^/]+)\/commands$/.exec(pathname);
      if (cmd && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { commandsSent.push({ deviceId: cmd[1], ...JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "c", status: "queued" } })); });
      }
      if (/^\/api\/class-plans\/k1\//.test(pathname) && req.method === "PUT") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { planSaves.push(JSON.parse(raw || "{}"));
          res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { id: "pl1", version: 3, status: "ready", minutes: 40 } })); });
      }
      // TEACH-03: the first save of the draft conflicts with a colleague's; the next one merges.
      if (pathname === "/api/drafts/d1" && req.method === "PUT") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { const b = JSON.parse(raw || "{}"); draftSaves.push(b);
          const theirs = { title: "Fraction strips", objective: "Show halves", content: "Fold strips into quarters.", standards: [], sources: [] };
          res.writeHead(draftSaves.length === 1 ? 409 : 200, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify(draftSaves.length === 1 ? { error: "edit_conflict", conflicts: ["content"], current: { version: 4, body: theirs, updatedBy: "Teacher Two", updatedAt: new Date().toISOString() } }
            : { data: { version: 5, merged: true, body: b.body, warnings: [] } })); });
      }
      if (/^\/api\/materials\/[^/]+\/copy$/.test(pathname) && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { copies.push({ path: pathname, body: JSON.parse(raw || "{}") });
          res.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data: { kind: "unit", id: "u9", lessonIds: ["l8", "l9"] } })); });
      }
      // Student app Phase E: saving display settings answers with what was saved.
      if (pathname === "/api/me/preferences" && req.method === "PUT") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => {
          const data = JSON.parse(raw || "{}");
          if (themeFixture && data.selectedTheme) {
            if (themeFixture.forced || !themeFixture.allowed.includes(data.selectedTheme)) {
              res.writeHead(403, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "theme_forced" })); return;
            }
            themeFixture.selected = data.selectedTheme;
          }
          res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ data }));
        });
      }
      if (pathname === "/api/session/membership" && req.method === "POST") {
        let raw = ""; req.on("data", c => { raw += c; });
        return req.on("end", () => { const id = JSON.parse(raw || "{}").membershipId; switches.push(id); mockSchool = id.endsWith("0002") ? "s2" : "s1";
          res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ role: state.role, schoolId: mockSchool, csrfToken: "smoke2" })); });
      }
      // GETs, and a connector sync (preview), answer from the sample data; other writes just succeed.
      const body = req.method === "GET" || /^\/api\/integrations\/connectors\/[^/]+\/sync$/.test(pathname) ? (pathname === "/api/me" ? mockApi(state.role, pathname) : mockApi(state.role === "vice_principal" ? "principal" : state.role, pathname, state.failWebhookLoads)) : { data: {} };
      if (pathname === "/api/me" && state.helpGuideVersion) body.helpGuideVersion = state.helpGuideVersion;
      res.writeHead(body ? (req.method === "GET" ? 200 : 201) : 404, { "content-type": "application/json", "cache-control": "no-store" });
      return res.end(JSON.stringify(body ?? { error: "not_found" }));
    }
    const rel = pathname.replace(/^\/app\/?/, "") || "index.html";
    const file = new URL(rel, APP_DIR);
    if (!pathname.startsWith("/app/") || !file.href.startsWith(APP_DIR.href) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": TYPES[path.extname(file.pathname)] || "application/octet-stream", "cache-control": "no-store" });
    fs.createReadStream(file).pipe(res);
  });
  server.unref(); // never keep the test process alive
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve({ server, state, port: server.address().port })));
}

// LRN-04: open the actual Curriculum action on the course list card, not a deep link.
test("LRN-04 curriculum units open from Courses for staff, not pupils", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  state.lrn04 = { requests: [] };
  const chrome = await startChrome(t);
  const a11y = [];
  for (const role of ["teacher", "principal", "superintendent", "pupil"]) {
    state.role = role;
    const page = await Page.open(chrome.port);
    try {
      const waitFor = async expression => {
        for (let i = 0; i < 100; i++) {
          if (await page.eval(expression)) return true;
          await new Promise(r => setTimeout(r, 100));
        }
        return false;
      };
      const course = `document.querySelector('main section[aria-label="Math 3"]')`;
      const unit = `document.querySelector('main section[aria-label="Fraction strips, version 1"]')`;
      const curriculumButton = `[...(${course}?.querySelectorAll("button") || [])].find(b => b.textContent.trim() === "Curriculum")`;
      // The superintendent has no Courses tab. Use the existing district Curriculum
      // route to open a course, then its Courses back button to reach the staff course list.
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${role === "superintendent" ? "standards" : "courses"}` });
      if (role === "superintendent") {
        const districtOpen = `document.querySelector('main section[aria-label="District courses"] button[aria-label="Open course: Math 3"]')`;
        assert.ok(await waitFor(`Boolean(${districtOpen})`), "district course action missing");
        await page.eval(`${districtOpen}.click()`);
        const backToCourses = `[...document.querySelectorAll("main button.back")].find(b => b.textContent.trim() === "‹ Courses")`;
        assert.ok(await waitFor(`Boolean(${backToCourses})`), "district course did not open");
        await page.eval(`${backToCourses}.click()`);
      }
      assert.ok(await waitFor(`Boolean(${course})`), `${role}: Math 3 card did not render`);
      if (role === "pupil") {
        assert.equal(await page.eval(`Boolean(${curriculumButton})`), false, "pupil has no staff curriculum action");
        assert.equal(await page.eval(`Boolean(${unit})`), false, "pupil has no authored curriculum unit card");
      } else {
        assert.ok(await waitFor(`Boolean(${curriculumButton})`), `${role}: Curriculum action missing`);
        await page.eval(`${curriculumButton}.click()`);
        assert.ok(await waitFor(`Boolean(${unit})`), `${role}: unit card did not render`);
        assert.match(await page.mainText(), /Curriculum units/);
        const text = await page.eval(`${unit}.innerText`);
        assert.match(text, /Fraction strips · version 1/);
        assert.match(text, /Parts of a whole/);
        assert.match(text, /3\.NF\.A\.1/);
        assert.match(text, role === "teacher" ? /Draft/ : /Waiting for review/);
        assert.equal(await page.eval(`${unit}.querySelector("details").open`), false);
        await page.eval(`${unit}.querySelector("summary").click()`);
        assert.match(await page.eval(`${unit}.innerText`), /Model halves with paper strips\./);
        const controls = await page.eval(`[...${unit}.querySelectorAll("button")].map(b => b.textContent.trim())`);
        assert.deepEqual(controls, role === "teacher" ? ["Edit", "Standards", "Send for review"]
          : role === "principal" ? ["Approve for district", "Send back"] : ["Publish", "Send back", "Retire"]);
        assert.equal(await page.eval(`Boolean(document.getElementById("cu-full-units"))`), role === "superintendent");
        await axeScan(page, `${role}: curriculum unit detail`, a11y);
      }
      assert.deepEqual(page.errors, [], `${role}: unexpected browser errors`);
    } finally { page.close(); }
  }
  const listPath = "/api/learning/courses", settingsPath = "/api/learning/curriculum-settings", unitsPath = listPath + "/k1/curriculum-units";
  const expected = {
    teacher: [listPath, settingsPath, unitsPath],
    principal: [listPath, settingsPath, unitsPath],
    // The district Curriculum tab loads both the CTE course-title map and the district course list.
    superintendent: [listPath, listPath, listPath + "/k1", listPath, settingsPath, unitsPath],
    pupil: [listPath]
  };
  assert.deepEqual(state.lrn04.requests, Object.entries(expected).flatMap(([role, paths]) => paths.map(path => ({ role, method: "GET", path }))),
    "each role follows the existing read-only entry; pupils never request staff curriculum data");
  assert.deepEqual(a11y.map(v => `${v.screen}: ${v.id} (${v.impact}) ${v.help} :: ${v.nodes.join(" | ")}`), []);
});

// Course setup (LRN-01): a teacher or principal makes a course, adds a unit and learners from their roster, writes a lesson,
// edits it and suggests a primary source. A learner and a family see no setup forms and send nothing.
test("course setup: teachers and principals make a course, learners and families can't", { skip: !CHROME && !required && "Chrome not installed", timeout: 180000 }, async t => {
  const chrome = await startChrome(t);
  for (const role of ["teacher", "principal", "pupil", "parent"]) {
    const { server, state, port } = await startServer();
    t.after(() => { server.closeAllConnections?.(); server.close(); });
    const setUp = ["teacher", "principal"].includes(role);
    // The teacher's first course is saved but its answer is lost; learners and families look at a course that exists.
    state.crs = { trail: [], sent: [], units: [], lessons: [], students: [], made: !setUp, loseCourse: role === "teacher" };
    state.role = role;
    const page = await Page.open(chrome.port);
    t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/courses` });
    const first = await page.mainText();
    if (role === "parent") {
      // Families have no Courses tab, so the route falls back to their home screen with no setup on it.
      for (const s of ["New course", "Make course", "New unit", "Write a lesson", "Suggest a primary source"]) assert.ok(!first.includes(s), `parent sees ${s}`);
      assert.deepEqual(state.crs.sent, [], "parent sends nothing");
      assert.deepEqual(page.errors, [], "parent: browser errors");
      continue;
    }
    assert.match(first, /courses/i, `${role}: ${JSON.stringify(page.errors)}`);
    // Helpers that live in the page for this role's steps (hash navigation keeps them).
    await page.eval(`(() => {
      window.toasts = [];
      const t = document.getElementById("toast");
      new MutationObserver(() => toasts.push(t.textContent)).observe(t, { childList: true, characterData: true, subtree: true });
      window.sec = label => document.querySelector('main section[aria-label="' + label + '"]');
      window.waitFor = async (fn, what) => {
        for (let i = 0; i < 150; i++) { const v = fn(); if (v) return v; await new Promise(r => setTimeout(r, 20)); }
        throw Error("waited for " + what + ": " + (document.querySelector("main")?.innerText || "").slice(0, 400));
      };
      window.setField = (id, value) => { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event("change")); };
      window.btn = (root, text) => [...root.querySelectorAll("button")].find(b => b.textContent.trim() === text);
    })()`);
    const step = async js => {
      const out = await page.eval(`(async () => { ${js} })().catch(e => "ERR " + e.message)`);
      if (typeof out === "string" && out.startsWith("ERR ")) assert.fail(`${role}: ${out}`);
      return out;
    };
    const checks = [];
    if (!setUp) {
      await step(`await waitFor(() => btn(document.querySelector("main"), "Open course"), "course list"); btn(document.querySelector("main"), "Open course").click();
        await waitFor(() => sec("Math 3"), "course page");`);
      const text = await page.mainText();
      for (const s of ["New course", "Make course", "New unit", "Add a unit", "Learners in this course", "Write a lesson", "Suggest a primary source"]) assert.ok(!text.includes(s), `${role} sees ${s}`);
      assert.equal(await page.eval(`["nc-title", "nu-title-k1", "cl-q-k1", "ps-title", "nl-title-u1"].some(id => document.getElementById(id))`), false, `${role}: no setup forms`);
      assert.deepEqual(state.crs.sent, [], `${role} sends nothing`);
      assert.ok(!state.crs.trail.some(x => /\/api\/(students|learning\/sources)$/.test(x.split(" ").pop())), `${role} reads no roster or sources`);
      assert.deepEqual(page.errors, [], `${role}: browser errors`);
      continue;
    }
    // New course: the form is open while there are no courses.
    await step(`await waitFor(() => sec("New course")?.querySelector("details[open] form"), "new course form");`);
    await axeScan(page, `${role}: new course form`, checks);
    await step(`setField("nc-title", "Math 3"); setField("nc-subject", "Math"); setField("nc-grade", "3"); setField("nc-term", "Fall");
      sec("New course").querySelector("form").requestSubmit();
      await waitFor(() => sec("New unit") || btn(document.querySelector("main"), "Open course"), "after the new course");`);
    assert.deepEqual(state.crs.sent.map(({ role: _r, csrf, ...b }) => [csrf, b]), [["crs-smoke", { method: "POST", path: "/api/learning/courses", title: "Math 3", subject: "Math", gradeLevel: "3", term: "Fall" }]]);
    if (role === "teacher") {
      // The answer was lost: say so, show the list again (the course is there), and make no second course.
      assert.ok((await page.eval("toasts")).includes("We couldn't confirm whether the course was saved. Check before trying again."));
      await step(`btn(document.querySelector("main"), "Open course").click(); await waitFor(() => sec("New unit"), "course page");`);
    }
    assert.equal(state.crs.sent.length, 1, "one course write");
    // Unit, then learners from the roster.
    await step(`await waitFor(() => sec("New unit")?.querySelector("details[open] form"), "new unit form");`);
    await axeScan(page, `${role}: course setup page`, checks);
    await step(`setField("nu-title-k1", "Fractions"); sec("New unit").querySelector("form").requestSubmit();
      await waitFor(() => sec("Unit 1: Fractions"), "unit card");
      const box = sec("Learners in this course"); box.querySelector("form[role=search]").requestSubmit();
      const pick = await waitFor(() => document.getElementById("cl-k1-st1"), "roster results"); pick.checked = true;
      [...sec("Learners in this course").querySelectorAll("form")].at(-1).requestSubmit();
      await waitFor(() => sec("Learners in this course")?.querySelector("ul")?.innerText.includes("Alice A"), "class list");`);
    assert.ok(state.crs.trail.includes(`${role} GET /api/students`), "roster read from the student directory");
    // The lesson form: only approved sources, questions asked only once a source is chosen.
    await step(`const u = sec("Unit 1: Fractions"); u.querySelector("details summary").click();
      await waitFor(() => document.getElementById("nl-title-u1"), "lesson form");`);
    assert.deepEqual(await page.eval(`[...document.getElementById("nl-source-u1").options].map(o => o.textContent)`), ["No primary source", "Letter to Mrs. Bixby"]);
    assert.equal(await page.eval(`document.getElementById("nl-prompts-u1").closest("div").hidden`), true);
    await step(`setField("nl-title-u1", "Halves"); setField("nl-objective-u1", "Split a whole into halves"); setField("nl-content-u1", "Fold the strip.\\nName each part.");
      setField("nl-standard-u1", "ls1"); setField("nl-source-u1", "ps1");`);
    assert.equal(await page.eval(`document.getElementById("nl-prompts-u1").closest("div").hidden`), false);
    await axeScan(page, `${role}: lesson form`, checks);
    await step(`setField("nl-prompts-u1", "Who wrote it?\\n\\nWhy? "); document.getElementById("nl-title-u1").form.requestSubmit();
      await waitFor(() => sec("Edit lesson"), "lesson page");`);
    // Edit it and publish it.
    await step(`sec("Edit lesson").querySelector("summary").click(); setField("el-content-l1", "Fold the strip in half."); setField("el-status-l1", "published");
      sec("Edit lesson").querySelector("form").requestSubmit();
      await waitFor(() => toasts.includes("Saved."), "saved");
      await waitFor(() => sec("Edit lesson") && document.querySelector("main").innerText.includes("Published: learners"), "lesson page again");`);
    await axeScan(page, `${role}: edit lesson`, checks);
    // Suggest a primary source from the course list.
    await step(`btn(document.querySelector("main"), "‹ Math 3").click(); await waitFor(() => sec("New unit"), "course page");
      btn(document.querySelector("main"), "‹ Courses").click(); await waitFor(() => sec("Suggest a primary source"), "course list");
      sec("Suggest a primary source").querySelector("summary").click();`);
    await axeScan(page, `${role}: suggest a primary source`, checks);
    await step(`setField("ps-title", "Map of Gettysburg"); setField("ps-archive", "Library of Congress"); setField("ps-url", "https://www.loc.gov/item/99448881/");
      setField("ps-kind", "map"); setField("ps-rights", "No known restrictions"); setField("ps-description", "A battlefield map.");
      sec("Suggest a primary source").querySelector("form").requestSubmit();
      await waitFor(() => toasts.includes("Sent to a school leader for approval."), "source sent");`);
    const writes = state.crs.sent.map(({ role: _r, csrf, ...b }) => (assert.equal(csrf, "crs-smoke"), b));
    assert.deepEqual(writes.slice(1), [
      { method: "POST", path: "/api/learning/courses/k1/units", title: "Fractions", summary: null },
      { method: "POST", path: "/api/learning/courses/k1/enrollments", studentIds: ["st1"] },
      { method: "POST", path: "/api/learning/lessons", courseId: "k1", unitId: "u1", title: "Halves", objective: "Split a whole into halves", content: "Fold the strip.\nName each part.",
        status: "draft", standardIds: ["ls1"], sources: [{ sourceId: "ps1", prompts: ["Who wrote it?", "Why?"] }] },
      { method: "PATCH", path: "/api/learning/lessons/l1", title: "Halves", objective: "Split a whole into halves", content: "Fold the strip in half.", status: "published" },
      { method: "POST", path: "/api/learning/sources", title: "Map of Gettysburg", archive: "Library of Congress", url: "https://www.loc.gov/item/99448881/", kind: "map",
        creator: null, date: null, rights: "No known restrictions", description: "A battlefield map.", excerpt: null }]);
    // Learners' names stay on the screen that needs them, never in a toast.
    const toasts = await page.eval("toasts");
    assert.ok(toasts.includes("Added 1 learner."), JSON.stringify(toasts));
    assert.ok(!toasts.some(x => /Alice|Ben/.test(x)), "no learner names in toasts");
    // The course list with the source form open, at phone width with every display preference on.
    await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await page.eval('Object.assign(document.documentElement.dataset, { contrast: "more", text: "larger", spacing: "more", motion: "reduce" })');
    await step(`(await waitFor(() => sec("Suggest a primary source")?.querySelector("details:not([open])"), "course list again")).open = true;`);
    await axeScan(page, `${role}: course setup (390px, preferences)`, checks);
    assert.equal(await page.eval("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"), true, "no sideways scroll");
    assert.deepEqual([...checks], []);
    assert.deepEqual(page.errors, [], `${role}: browser errors`);
  }
});

test("school calendar notices open by role with local dates, and stay separate from emergency alerts", { skip: !CHROME && !required && "Chrome not installed" }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  const open = async (role) => {
    state.role = role;
    const page = await Page.open(chrome.port);
    t.after(() => page.close());
    await page.send("Emulation.setTimezoneOverride", { timezoneId: "Pacific/Honolulu" });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `
      const Clock = Date;
      window.Date = class extends Clock {
        constructor(...args) { super(...(args.length ? args : ["2026-12-12T02:30:00Z"])); }
        static now() { return Clock.parse("2026-12-12T02:30:00Z"); }
      };
    ` });
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/schoolnotices` });
    return { text: await page.mainText(), page };
  };
  const { text, page } = await open("parent");
  assert.match(text, /School notices.*Snow day/s);
  assert.doesNotMatch(text, /Lockdown|All-clear/i);
  assert.deepEqual(await page.eval('[...document.querySelectorAll("main .school-notice-label")].map(el => el.textContent)'), ["Snow day"]);
  assert.equal(await page.eval('document.querySelector("main h2 img")?.alt'), "");
  assert.deepEqual(await page.eval('[...document.querySelectorAll("main time")].map(t => t.dateTime)'), ["2026-12-12", "2026-12-13"]);
  assert.equal(await page.eval('document.body.classList.contains("sos-mode")'), false);
  const a11y = [];
  await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await axeScan(page, "parent school notices", a11y);
  await layoutScan(page, "parent school notices", a11y);
  assert.equal(a11y.length, 0, JSON.stringify(a11y));
  assert.deepEqual(state.calendarRequests.at(-1), { role: "parent", method: "GET", from: "2026-12-10", to: "2027-01-10" });
  assert.match((await open("teacher")).text, /Teacher in-service day/);
  assert.match((await open("superintendent")).text, /No school calendar notices/);
  const calls = state.calendarRequests.length;
  const denied = await open("it_admin");
  assert.doesNotMatch(denied.text, /School notices/);
  assert.equal(await denied.page.eval(`[...document.querySelectorAll("#tabs a")].some(a => a.hash === "#/schoolnotices")`), false);
  assert.equal(state.calendarRequests.length, calls);
  state.calendarNotices = [
    { kind: "in_service", startDate: "2026-12-15", endDate: "2026-12-15" },
    { kind: "snow_day", startDate: "2026-12-10", endDate: "2026-12-10" },
    { kind: "snow_day", startDate: "2026-12-10", endDate: "2026-12-11" },
    { kind: "snow_day", startDate: "2026-12-12", endDate: "2026-12-13" },
    { kind: "snow_day", startDate: "2026-12-11", endDate: "2026-12-11", cancelled: true },
  ];
  // It is still Dec 11 in Honolulu. The ongoing notice leads; a cancelled notice does not render.
  const agenda = (await open("teacher")).page;
  const groups = p => p.eval(`[...document.querySelectorAll('.school-notice-group')].map(group => [
    group.querySelector('h3').textContent,
    [...group.querySelectorAll('time')].map(day => day.dateTime)
  ])`);
  assert.deepEqual(await groups(agenda), [
    ["Happening now", ["2026-12-10", "2026-12-11"]],
    ["Upcoming", ["2026-12-12", "2026-12-13", "2026-12-15"]],
    ["Recently ended", ["2026-12-10"]],
  ]);
  state.calendarNotices.splice(2, 1);
  assert.deepEqual(await groups((await open("teacher")).page), [
    ["Next on the calendar", ["2026-12-12", "2026-12-13"]],
    ["More upcoming", ["2026-12-15"]],
    ["Recently ended", ["2026-12-10"]],
  ]);
  // Senders post, cancel and set who is told. A principal who isn't a safety lead gets none of it.
  assert.equal(await (await open("principal")).page.eval(`!!document.querySelector("#sn-kind")`), false);
  state.noticeSender = true; state.noticeWrites = [];
  state.calendarNotices = [{ id: "n1", kind: "snow_day", startDate: "2026-12-14", endDate: "2026-12-14", schoolIds: ["s2"], cancelled: false }];
  try {
    const sup = (await open("superintendent")).page;
    assert.match(await sup.eval(`document.querySelector('section[aria-label="Post a school notice"]')?.textContent || ""`), /Snow day, .*Dec 14.*Oak/s);
    await axeScan(sup, "superintendent school notices", a11y);
    await layoutScan(sup, "superintendent school notices", a11y);
    assert.equal(a11y.length, 0, JSON.stringify(a11y));
    const until = async expr => { for (let i = 0; i < 50 && !(await sup.eval(expr)); i++) await new Promise(r => setTimeout(r, 100)); return sup.eval(expr); };
    const answer = async (press, words) => {
      await sup.eval(`document.querySelector("#sn-kind").dataset.old = "1"`); // so the wait below sees the page drawn after the write
      await sup.eval(press);
      assert.ok(await until(`!!document.querySelector("dialog[open]")`), press);
      assert.match(await sup.eval(`document.querySelector("dialog[open]").textContent`), words);
      await sup.eval(`document.querySelector("dialog[open] form").requestSubmit()`);
      assert.ok(await until(`!!document.querySelector("#sn-kind:not([data-old])")`));
    };
    await answer(`(() => { document.querySelector("#sn-kind").value = "in_service"; document.querySelector("#sn-from").value = "2026-12-15"; document.querySelector("#sn-schools").value = "s1";
      document.querySelector("#sn-from").form.requestSubmit(); })()`, /This goes to staff at Maple now/);
    await answer(`document.querySelector('main button[aria-label^="Cancel notice: Snow day"]').click()`, /doesn't tell people/);
    await sup.eval(`(() => { document.querySelector("#sn-in_service-families").checked = true; document.querySelector("#sn-in_service-families").form.requestSubmit(); })()`);
    for (let i = 0; i < 50 && state.noticeWrites.length < 3; i++) await new Promise(r => setTimeout(r, 100));
    assert.deepEqual(state.noticeWrites, [
      { method: "POST", path: "/api/district-calendar-notices", body: { kind: "in_service", startDate: "2026-12-15", endDate: "2026-12-15", schoolIds: ["s1"] } },
      { method: "POST", path: "/api/district-calendar-notices/n1/cancel", body: {} },
      { method: "PUT", path: "/api/district-calendar-notice-settings", body: { kind: "in_service", groups: ["families", "staff"] } },
    ]);
    // A principal who is a safety lead posts too, but only the superintendent sets who is told.
    const lead = (await open("principal")).page;
    assert.equal(await lead.eval(`!!document.querySelector("#sn-kind") && !document.querySelector('section[aria-label="Who gets school notices"]')`), true);
  } finally { state.noticeSender = false; }
  delete state.calendarNotices;
  state.calendarError = true;
  assert.match((await open("parent")).text, /Something went wrong.*Retry/s);
  state.calendarError = false;
  liveLockdown = true;
  try {
    const count = state.calendarRequests.length;
    const incident = await open("parent");
    assert.match(incident.text, /Lockdown/i);
    assert.equal(await incident.page.eval('document.body.classList.contains("sos-mode")'), true);
    assert.equal(state.calendarRequests.length, count);
  } finally { liveLockdown = false; }
});

// HSP-10 slice 2: the web app shows the route file's fixed lists in plain words, so every kind and step it offers is one the API takes.
test("HSP-10: the employee record lists in the web app match the API's", () => {
  const route = fs.readFileSync(new URL("../../src/private-school-employee-routes.js", import.meta.url), "utf8");
  const words = src => [...src.matchAll(/"(\w+)"/g)].map(m => m[1]);
  const keys = name => [...ui.slice(ui.indexOf(`const ${name} = `), ui.indexOf("};", ui.indexOf(`const ${name} = `))).matchAll(/(\w+): "/g)].map(m => m[1]);
  assert.deepEqual(keys("PSE_CRED"), words(route.match(/CREDENTIAL_KINDS = \[([^\]]*)\]/)[1]));
  assert.deepEqual(keys("PSE_CONTRACT"), words(route.match(/CONTRACT_KINDS = \[([^\]]*)\]/)[1]));
  assert.deepEqual(keys("PSE_STEPS"), words(route.match(/STEPS = \{([^}]*)\}/)[1]).filter(w => !["onboarding", "offboarding"].includes(w)));
});

test("private-school billing supports three-person verification before issue or provider payment",
  { skip: !CHROME && !required && "Chrome not installed", timeout: 60000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  const page = await Page.open(chrome.port);
  t.after(() => page.close());
  const invoices = mockApi("private_school", "/api/private-school/billing/invoices").data;
  invoices[1].lines = [{ id: "tuition", kind: "tuition", description: "Tuition", amountCents: 10000,
    needsApproval: false, approved: false, needsVerification: false, verified: false }];
  state.role = "private_school";
  state.billing = { invoices, providers: [], writes: [], person: "Creator", role: "finance" };
  const scope = `document.querySelector('section[aria-label="Billing"]')`;
  const button = (label, row = "") => `[...${scope}.querySelectorAll("button")].find(b => b.textContent === ${JSON.stringify(label)}
    && b.closest("li")?.textContent.includes(${JSON.stringify(row)}))`;
  const wait = async expr => {
    for (const end = Date.now() + 8000; Date.now() < end; await new Promise(r => setTimeout(r, 50))) {
      if (await page.eval(`Boolean(${scope} && (${expr}))`)) return;
    }
    assert.fail(`Billing did not reach ${expr}`);
  };
  const open = async (person, role) => {
    Object.assign(state.billing, { person, role });
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html?actor=${person}` });
    await wait(`document.querySelector("#top h1")?.textContent === "Hi, ${person}"`);
  };
  const picker = `${scope}.querySelector('select[aria-label="Method"]')`;
  const offered = `[...${picker}.options].some(o => o.value === "p:pbv1")`;
  const typeAndSubmit = async (expr, fields) => page.eval(`(() => {
    const form = ${expr};
    for (const [selector, value] of Object.entries(${JSON.stringify(fields)})) form.querySelector(selector).value = value;
    form.requestSubmit();
  })()`);
  await open("Creator", "finance");
  await typeAndSubmit(`${scope}.querySelector('[aria-label="Line kind"]').form`,
    { '[aria-label="Line kind"]': "discount", '[aria-label="Description"]': "Early payment", '[aria-label="Amount"]': "1" });
  await wait(`${scope}.textContent.includes("Approve aid and discounts before issuing.")`);
  await typeAndSubmit('document.getElementById("pb-p-label").form', { "#pb-p-label": "Test provider" });
  await wait(`${scope}.textContent.includes("Test provider")`);
  assert.equal(await page.eval(`${button("Issue", "Spring tuition")}.disabled`), true);

  await open("Approver", "school_admin");
  await page.eval(`${button("Approve", "Early payment")}.click()`);
  await wait(`${scope}.textContent.includes("Verify aid and discounts before issuing.")`);
  await page.eval(`${button("Approve", "Test provider")}.click()`);
  await wait(button("Verify", "Test provider"));

  await open("Verifier", "finance");
  assert.equal(await page.eval(offered), false);
  assert.equal(await page.eval(`${button("Issue", "Spring tuition")}.disabled`), true);
  assert.equal(await page.eval(`Boolean(${button("Remove", "Early payment")})`), false);
  const a11y = [];
  assert.ok(AXE_SOURCE || process.env.EDUOS_REQUIRE_AXE !== "1", "axe-core is required");
  const verify = async (row, forcedColors = false) => {
    await page.eval(`${button("Verify", row)}.focus()`);
    assert.equal(await page.eval(`document.activeElement === (${button("Verify", row)})`), true);
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
    const input = `document.querySelector('input[aria-label="Document or ticket reference (DOC-123 or TKT-456)"]')`;
    await wait(input);
    assert.equal(await page.eval(`document.activeElement === ${input}`), true);
    assert.equal(await page.eval(`${input}.maxLength`), 16);
    const cancel = `[...${input}.form.querySelectorAll("button")].find(b => b.textContent === "Cancel")`;
    for (let step = 0; step < 2; step++) {
      await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    }
    assert.equal(await page.eval(`document.activeElement === (${cancel})`), true);
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
    assert.equal(await page.eval(`document.activeElement === (${button("Verify", row)})`), true);
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
    await wait(input);
    await axeScan(page, `billing verification for ${row}`, a11y);
    if (forcedColors) {
      await page.send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });
      assert.equal(await page.eval(`matchMedia("(forced-colors: active)").matches && ${input}.getClientRects().length > 0`), true);
    }
    assert.equal(await page.eval(`getComputedStyle(${input}).outlineStyle !== "none"`), true);
    await typeAndSubmit(`${input}.form`, { 'input[aria-label="Document or ticket reference (DOC-123 or TKT-456)"]': "DOC-321" });
    await wait(`!${input} && !(${button("Verify", row)})`);
  };
  await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await page.eval(`Object.assign(document.documentElement.dataset, { appearance: "light", contrast: "more", motion: "reduce", text: "large", spacing: "more" })`);
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await verify("Early payment");
  await page.send("Emulation.clearDeviceMetricsOverride");
  await page.eval(`document.documentElement.dataset.appearance = "dark"`);
  await verify("Test provider", true);
  await wait(offered);
  assert.equal(await page.eval(`${button("Issue", "Spring tuition")}.disabled`), false);
  await page.eval(`${button("Issue", "Spring tuition")}.click()`);
  await wait(`${scope}.textContent.includes("INV-2026-0002")`);
  assert.deepEqual(state.billing.writes.map(({ person, path }) => [person, path]), [
    ["Creator", "/invoices/pbi2/lines"], ["Creator", "/providers"],
    ["Approver", "/invoice-lines/pbl3/approve"], ["Approver", "/providers/pbv1/approve"],
    ["Verifier", "/invoice-lines/pbl3/verify"], ["Verifier", "/providers/pbv1/verify"], ["Verifier", "/invoices/pbi2/issue"],
  ]);
  for (const { path, body } of state.billing.writes.filter(w => w.path.endsWith("/verify"))) {
    assert.deepEqual(body, { reference: "DOC-321" }, path);
  }
  await page.send("Emulation.setEmulatedMedia", { features: [] }); // axe can't judge contrast in forced colours
  // Unpaid balances load only when asked for, and each family's invoices are split by age.
  const unpaid = `document.querySelector('[aria-label="Unpaid balances by account"]')`, showUnpaid = `document.getElementById("pb-aging-day").form.requestSubmit()`;
  assert.equal(await page.eval(`!!${unpaid}`), false, "unpaid balances were read before anyone asked");
  await page.eval(showUnpaid);
  await wait(`!!${unpaid}`);
  assert.match(await page.eval(`${unpaid}.closest("[role=status]").innerText`), /\$525\.00 unpaid on [^]* on 2 invoices\.[^]*Lin family[^]*\$125\.00[^]*\$400\.00/);
  await axeScan(page, "private school: unpaid balances", a11y);
  await page.eval(`document.getElementById("pb-aging-day").value = "2026-01-31"; ${showUnpaid}`);
  await wait(`!${unpaid} && document.body.innerText.includes("Nothing was unpaid on")`);
  // The new invoice's title wraps to its own line before it is too narrow to use.
  assert.ok(await page.eval(`document.getElementById("pb-i-title").offsetWidth`) >= 100, "the invoice title field is squeezed");
  assert.equal(a11y.length, 0, JSON.stringify(a11y));
  assert.deepEqual(page.errors, []);
});

// PARENT-08: a failed tuition statement stays visible and can be refreshed without a write.
test("private-school guardian billing distinguishes unavailable, recovered and empty statements",
  { skip: !CHROME && !required && "Chrome not installed", timeout: 60000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  const page = await Page.open(chrome.port);
  t.after(() => page.close());
  state.role = "private_school";
  state.billing = { person: "Fixture guardian", role: "guardian", invoices: [], providers: [], writes: [],
    mine: { status: 503, data: [] }, mineReads: 0 };
  const card = `document.querySelector('section[aria-label="Billing"]')`;
  const retry = `[...${card}.querySelectorAll("button")].find(b => b.textContent === "Retry billing")`;
  const wait = async expression => {
    for (const end = Date.now() + 10000; Date.now() < end; await new Promise(r => setTimeout(r, 50))) {
      if (await page.eval(`Boolean(${card} && (${expression}))`)) return;
    }
    assert.fail(`Billing did not reach ${expression}`);
  };
  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html` });
  await wait(`${card}.querySelector('[role="alert"]') && ${retry}`);
  assert.equal(state.billing.mineReads, 1);
  assert.doesNotMatch(await page.eval(`${card}.innerText`), /No billing account/);
  const a11y = [];
  await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await page.eval(`Object.assign(document.documentElement.dataset, { appearance: "light", contrast: "more", motion: "reduce", text: "large", spacing: "more" })`);
  await axeScan(page, "guardian billing unavailable", a11y);
  const accounts = [{ name: "Example account A", balanceCents: 3000, invoices: [] }, { name: "Example account B", balanceCents: 800, invoices: [] }];
  state.billing.mine = { status: 200, data: accounts };
  await page.eval(`${retry}.focus()`);
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  await wait(`${card}.textContent.includes("Example account A") && ${card}.textContent.includes("Example account B")`);
  assert.equal(await page.eval(`document.activeElement === ${card}`), true);
  assert.equal(state.billing.mineReads, 2);
  await page.send("Emulation.clearDeviceMetricsOverride");
  await page.eval(`document.documentElement.dataset.appearance = "dark"`);
  await axeScan(page, "guardian billing recovered", a11y);
  state.billing.mine = { status: 200, data: [] };
  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html?empty=1` });
  await wait(`${card}.textContent.includes("No billing account is set up")`);
  assert.equal(await page.eval(`Boolean(${retry})`), false);
  assert.equal(state.billing.mineReads, 3);
  assert.deepEqual(state.billing.writes, []);
  assert.equal(a11y.length, 0, JSON.stringify(a11y));
  assert.deepEqual(page.errors, []);
});

// APP-02: exercise the real family-bar selection and all child-filter callers, including sparse API lists.
test("APP-02 selected child does not fall back to sibling records", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  state.role = "parent"; mockSchool = "s1";
  const fixture = state.childFilter = { visible: ["c2"], reads: [] };
  const chrome = await startChrome(t);
  const page = await Page.open(chrome.port);
  t.after(() => { page.close(); mockSchool = "s1"; });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  const cards = selector => page.eval(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(c => c.getAttribute("aria-label"))`);
  const text = () => page.eval('document.getElementById("main").innerText');
  const wait = async expression => {
    for (let i = 0; i < 60; i++) { if (await page.eval(expression)) return; await new Promise(r => setTimeout(r, 100)); }
    assert.fail(`family filter did not finish: ${expression}`);
  };
  const rendered = `Boolean(document.querySelector(".familybar")) && document.querySelector(".familybar") !== window.app02PreviousFamilyBar && !document.getElementById("main").innerText.startsWith("Loading")`;
  const loaded = tab => wait(`location.hash === "#/${tab}" && ${rendered}`);
  const open = async tab => {
    fixture.reads = [];
    await page.eval(`window.app02PreviousFamilyBar = document.querySelector(".familybar"); location.hash = "#/${tab}"`);
    await loaded(tab);
  };
  const select = async (label, keyboard = false) => {
    fixture.reads = [];
    const button = `[...document.querySelectorAll(".famchip")].find(b => b.textContent.startsWith(${JSON.stringify(label)}))`;
    await page.eval(`window.app02PreviousFamilyBar = document.querySelector(".familybar"); ${button}.${keyboard ? "focus" : "click"}()`);
    if (keyboard) {
      assert.equal(await page.eval(`document.activeElement === (${button})`), true);
      await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
    }
    await wait(`${rendered} && document.querySelector(".famchip[aria-pressed='true']")?.textContent.startsWith(${JSON.stringify(label)})`);
  };
  const noSiblingReads = () => assert.equal(fixture.reads.some(r => r.id === "c2"), false, JSON.stringify(fixture.reads));
  const a11y = [];
  assert.ok(AXE_SOURCE || process.env.EDUOS_REQUIRE_AXE !== "1", "axe-core is required");
  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/children` });
  await loaded("children");
  assert.deepEqual(await cards("#main section.card[aria-label$=' A']"), ["Ben A"], "Everyone, sibling-only response");
  await select("Alice");
  assert.deepEqual(await cards("#main section.card[aria-label$=' A']"), [], "Alice is selected; no Ben card");
  assert.match(await text(), /No records for the selected child/);
  noSiblingReads();
  await axeScan(page, "parent missing selected child", a11y);
  await open("arrival");
  assert.deepEqual(await cards("#main section.card[aria-label*=', Test route']"), [], "no sibling rider");
  assert.deepEqual(await cards("#main section.card[aria-label^='Bus for ']"), [], "no sibling bus request card");
  assert.match(await text(), /No bus assignments for the selected child/);
  noSiblingReads();
  assert.ok(fixture.reads.some(r => r.id === "c1" && r.path.endsWith("/requests")), "selected child's refused request exercised");
  await open("pickup");
  assert.deepEqual(await cards("#main section.card[aria-label$=' pick-up']"), [], "no sibling pick-up controls");
  assert.match(await text(), /No pick-up records for the selected child/);
  await open("library");
  assert.doesNotMatch(await text(), /Test loan c2/);
  assert.deepEqual(await cards("#main section.card[aria-label^='Books ']"), [], "no sibling reading log");
  assert.match(await text(), /No library loans to display for the selected child/);
  assert.match(await text(), /No reading log available for the selected child/);
  noSiblingReads();
  await select("Everyone");
  assert.match(await text(), /Test loan c2/);
  assert.deepEqual(await cards("#main section.card[aria-label^='Books ']"), ["Books Ben A has read"]);
  assert.ok(fixture.reads.some(r => r.path === "/api/library/reading/c2"));
  await open("arrival");
  assert.deepEqual(await cards("#main section.card[aria-label*=', Test route']"), ["Ben A, Test route"]);
  assert.deepEqual(await cards("#main section.card[aria-label^='Bus for ']"), ["Bus for Ben A"]);
  await open("pickup");
  assert.deepEqual(await cards("#main section.card[aria-label$=' pick-up']"), ["Ben A pick-up"]);
  fixture.visible = ["c1", "c2"];
  await open("children");
  assert.deepEqual(await cards("#main section.card[aria-label$=' A']"), ["Alice A", "Ben A"]);
  await select("Alice");
  assert.deepEqual(await cards("#main section.card[aria-label$=' A']"), ["Alice A"]);
  assert.ok(fixture.reads.some(r => r.id === "c1" && r.path === "/api/health/family/visits")); noSiblingReads();
  await open("arrival");
  assert.deepEqual(await cards("#main section.card[aria-label*=', Test route']"), ["Alice A, Test route"]);
  assert.deepEqual(await cards("#main section.card[aria-label^='Bus for ']"), ["Bus for Alice A"]); noSiblingReads();
  await open("pickup");
  assert.deepEqual(await cards("#main section.card[aria-label$=' pick-up']"), ["Alice A pick-up"]);
  await open("library");
  assert.match(await text(), /Test loan c1/); assert.doesNotMatch(await text(), /Test loan c2/);
  assert.deepEqual(await cards("#main section.card[aria-label^='Books ']"), ["Books Alice A has read"]); noSiblingReads();
  // A revocation or missing data during the same session cannot cause sibling substitution.
  fixture.visible = [];
  await open("children");
  assert.match(await text(), /No records for the selected child/);
  await open("pickup");
  assert.match(await text(), /No pick-up records for the selected child/);
  await select("Everyone");
  assert.match(await text(), /No children are linked to your account yet/);
  await page.send("Emulation.clearDeviceMetricsOverride");
  await page.eval(`Object.assign(document.documentElement.dataset, { appearance: "light", contrast: "more", motion: "reduce", text: "larger", spacing: "more" })`);
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }, { name: "prefers-reduced-motion", value: "reduce" }] });
  await select("Alice", true);
  assert.match(await text(), /No pick-up records for the selected child/);
  assert.equal(await page.eval('document.activeElement.id'), "main");
  await axeScan(page, "parent selected child unavailable with display preferences", a11y);
  assert.equal(a11y.length, 0, JSON.stringify(a11y));
  if (AXE_SOURCE) assert.equal(a11y.scanned, 2);
  assert.deepEqual(page.errors, []);
});

test("web app boots and every role's tabs render", { skip: !CHROME && !required && "Chrome not installed (set EDUOS_REQUIRE_BROWSER=1 to require it)", timeout: 600000 }, async (t) => {
  assert.ok(CHROME, "EDUOS_REQUIRE_BROWSER=1 but no Chrome found (set CHROME_PATH)");
  assert.ok(Object.keys(roleTabs).length >= 10, "read ROLE_TABS from app.js");
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  // Boot first: a load-time error would otherwise fail every tab the same way.
  {
    const page = await Page.open(chrome.port);
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html` });
    const text = (await page.mainText()).trim();
    page.close();
    assert.deepEqual(page.errors, [], "app.js threw while loading, so /app/ never starts");
    assert.doesNotMatch(text, /^Loading/, "/app/ never got past Loading");
  }
  const failures = [], a11y = [];
  assert.ok(AXE_SOURCE || process.env.EDUOS_REQUIRE_AXE !== "1", "EDUOS_REQUIRE_AXE=1 but axe-core was not found (set EDUOS_AXE_PATH)");
  // 37.7.0: commerce screens opened from Clubs & Sports (not tabs of their own);
  // 37.7.1: district payment setup from Ticketing & revenue or Data links.
  const SUBVIEWS = { parent: ["tickets", "portfolio", "capsule", "appointments"], pupil: ["tickets"], teacher: ["appointments"], principal: ["commerce", "appointments"], vice_principal: ["appointments"], superintendent: ["commerce", "payments"], it_admin: ["payments"] };
  for (const [role, roleTabList] of Object.entries(roleTabs)) {
    // Account ("me") and Alerts (the bell) are opened from the header, a tab or not: visit them for every role too.
    for (const tab of [...roleTabList, ...(SUBVIEWS[role] || []), ...["me", "alerts"].filter(x => !roleTabList.includes(x))]) {
      state.role = role;
      if (tab === "grants" && role === "superintendent") mockSchool = null;
      const page = await Page.open(chrome.port);
      try {
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${tab}` });
        const text = (await page.mainText()).trim();
        const hash = await page.eval("location.hash");
        const problem = page.errors.length ? `uncaught error: ${page.errors[0].split("\n")[0]}`
          : /^Loading/.test(text) ? "never got past Loading"
          : /Something went wrong/.test(text) ? "the view failed"
          : !text ? "blank"
          : hash !== `#/${tab}` ? `was sent to ${hash}` : null;
        if (problem) failures.push(`${role} #/${tab}: ${problem}`);
        if (!problem && tab === "me") {
          await page.eval('document.querySelector(\'#top button[aria-label^="Alerts"]\').click()');
          const bell = await page.eval("location.hash");
          if (bell !== "#/alerts") failures.push(`${role} #/me: the bell went to ${bell}, not their alerts`);
          await page.eval('history.replaceState(null, "", "#/me"); dispatchEvent(new PopStateEvent("popstate"))');
          await page.mainText();
        }
        if (!problem && tab === "commerce") {
          const links = await page.eval(`Array.from(document.querySelectorAll('[aria-label="School store planning"] a'), a => [a.href, a.target, a.rel])`);
          const expected = ["https://www.tapstitch.com/custom-apparel", "https://www.printful.com/school-apparel", "https://printify.com/custom-products/", "https://www.gelato.com/custom-school-spirit-wear", "https://www.gooten.com/"];
          if (role === "superintendent") {
            if (links.length !== 5 || links.some(([url, target, rel], i) => url !== expected[i] || target !== "_blank" || rel !== "noopener noreferrer nofollow") ||
              !text.includes("None are approved or connected through EduOS"))
              failures.push("superintendent #/commerce: missing or unsafe supplier reference links");
          } else if (links.length || text.includes("School store planning")) failures.push(`${role} #/commerce: unexpected supplier planning card`);
        }
        if (!problem && role === "principal" && tab === "staffing" && !text.includes("Employee onboarding and offboarding"))
          failures.push("principal #/staffing: employee checklist workspace is missing");
        if (!problem && role === "principal" && tab === "activities" && !text.includes("Name athletic director"))
          failures.push("principal #/activities: athletic director picker is missing");
        if (!problem && tab === "activities" && ["parent", "principal"].includes(role) && !(text.includes("City Museum") && text.includes("09:00 to 14:00") && (role !== "parent" || text.includes("Museum day · Alice A"))))
          failures.push(`${role} #/activities: the field trip is missing or misread`);
        if (!problem && role === "principal" && tab === "activities") {
          // TRN-GPS (db/405): the trip's Buses panel lists the school's routes with Add or Take off.
          await page.eval(`document.querySelector('button[aria-label="Buses: Museum day"]').click()`);
          let busText = "";
          for (let i = 0; i < 50 && !busText.includes("Bus 14"); i++) { await new Promise(r => setTimeout(r, 100)); busText = await page.eval(`document.getElementById("main")?.innerText || ""`); }
          const labels = await page.eval(`[...document.querySelectorAll('[aria-label="Buses for Museum day"] button')].map(b => b.getAttribute("aria-label"))`);
          if (!busText.includes("On this trip") || labels.join("|") !== "Take off Bus 12 from Museum day|Add Bus 14 to Museum day")
            failures.push("principal #/activities: the trip's Buses panel is missing or misread");
        }
        if (!problem && tab === "activities" && ["parent", "principal"].includes(role) && !(text.includes("Homework club") && text.includes("Mon, Wed · 15:00 to 16:30") && (role !== "parent" || text.includes("Waiting for the school"))))
          failures.push(`${role} #/activities: the program is missing or misread`);
        if (!problem && role === "parent" && ["activities", "children"].includes(tab) && !text.includes("Alice A hasn't checked in at Homework club."))
          failures.push(`parent #/${tab}: the missing-child alert is missing`);
        if (!problem && role === "teacher" && tab === "activities" && !(text.includes("Today's rolls") && text.includes("Early birds")))
          failures.push("teacher #/activities: today's roll list is missing");
        const appointmentsExpect = tab === "appointments" ? { parent: ["Your appointments", "Book a time for Alice A", "3:00 PM to 3:15 PM EST", "Teacher Two"],
          teacher: ["Offer a time", "My times", "Parent One about Alice A", "No family booked"] }[role] || ["School appointments", "Teacher One with Parent One about Alice A"] : [];
        // Chrome puts a narrow no-break space before PM.
        if (!problem) for (const want of appointmentsExpect) if (!text.replace(/\s+/g, " ").includes(want)) failures.push(`${role} #/appointments: "${want}" is missing`);
        if (!problem && role === "principal" && tab === "activities" && !text.includes("Val Helper"))
          failures.push("principal #/activities: the certified volunteer is missing");
        // Backlog 2.11 (a), db/426: the certify form's photo ID box, and a certification from before the check.
        if (!problem && role === "principal" && tab === "activities" && !(text.includes("I saw photo ID showing this volunteer is an adult") && text.includes("Needs ID check")))
          failures.push("principal #/activities: the volunteer ID check is missing");
        if (!problem && tab === "volunteering" && !text.includes("Homework club"))
          failures.push("volunteer #/volunteering: the assignment is missing");
        // OPS-11 (owner, 27 December): a volunteer never picks a child up.
        if (!problem && role === "volunteer" && /pick-up|pick up|picked up/i.test(text))
          failures.push(`volunteer #/${tab}: a pick-up action is offered`);
        // A page-wide rule once stretched every "present" badge to the full screen height.
        if (!problem && await page.eval(`[...document.querySelectorAll(".chip")].some(c => c.offsetHeight > 100)`))
          failures.push(`${role} #/${tab}: a status badge is stretched`);
        const driverExpect = { "driver/route": ["Bus 12 · North", "as a substitute for this school day"],
          "principal/transport": ["Bus drivers", "Create handoff", "End handoff", "Revoke handoff", "Save driver", "Weekly driver plans", "Monday · Bus 12 · North", "Waiting for approval", "Propose a weekly plan", "Check coverage"],
          "superintendent/transport": ["not riding", "Bus drivers", "Weekly driver plans", "Approve", "Decline", "Withdraw", "Check coverage"] }[`${role}/${tab}`];
        if (!problem) for (const want of driverExpect || []) if (!text.includes(want)) failures.push(`${role} #/${tab}: "${want}" is missing`);
        if (!problem && role === "principal" && tab === "transport" && text.includes("Approve")) failures.push("principal #/transport: only the superintendent approves driver plans");
        const crewExpect = { "principal/transport": ["Dismissal and transport crew", "Sam Officer", "School resource officer", "Remove", "Add to crew"],
          "superintendent/transport": ["Dismissal and transport crew", "Choose a school to see its crew."],
          "sro/crew": ["Find a student", "Open pick-up desk", "Open bus status", "Open handoffs"],
          "counselor/crew": ["Find a student", "Open pick-up desk"], "school_secretary/crew": ["Find a student", "Open pick-up desk"] }[`${role}/${tab}`];
        if (!problem) for (const want of crewExpect || []) if (!text.includes(want)) failures.push(`${role} #/${tab}: "${want}" is missing`);
        const incidentExpect = ["principal/transport", "superintendent/transport"].includes(`${role}/${tab}`)
          ? ["Bus incident reports", "Breakdown · Bus 12 · North", "Flat tyre on the way in", "14 on board", "Follow up", "Follow-up: Families told", "Close", "Send report"] : [];
        if (!problem) for (const want of incidentExpect) if (!text.includes(want)) failures.push(`${role} #/${tab}: "${want}" is missing`);
        const payablesExpect = { "principal/payables": ["Download CSV", "USD totals"],
          "superintendent/payables": ["Download CSV", "USD totals"] }[`${role}/${tab}`];
        if (!problem) for (const want of payablesExpect || []) if (!text.includes(want)) failures.push(`${role} #/${tab}: "${want}" is missing`);
        if (!problem && tab === "grants") {
          if (!text.includes("View ART-1") || !text.includes("Remaining $400.00")) failures.push(`${role}: missing grant balance`);
          if (text.includes("Create draft") !== (role !== "vice_principal")) failures.push(`${role}: wrong grant creation access`);
        }
        const budgetsExpect = { "principal/budgets": ["Budgets", "Fiscal year", "2026-27", "Draft", "Create a budget"],
          "superintendent/budgets": ["Budgets", "Fiscal year", "2026-27", "Draft"] }[`${role}/${tab}`];
        if (!problem) for (const want of budgetsExpect || []) if (!text.includes(want)) failures.push(`${role} #/${tab}: "${want}" is missing`);
        if (!problem && role === "superintendent" && tab === "budgets" && text.includes("Create a budget")) failures.push("superintendent #/budgets: only a school leader can create a budget");
        if (!problem && role === "superintendent" && tab === "transport" && text.includes("Add to crew")) failures.push("superintendent #/transport: only the principal names the crew");
        if (!problem && role === "vice_principal" && tab === "staffing" && text.includes("Employee onboarding and offboarding"))
          failures.push("vice principal #/staffing: employee checklist workspace must be hidden");
        // WCAG 2.4.2: each screen's title, and the main region's name, follow its heading.
        if (!problem) {
          const named = await page.eval(`(() => { const h = document.querySelector("#main h2")?.textContent?.trim();
            return h ? document.title === h + " · EduOS" && document.getElementById("main").getAttribute("aria-label") === h : document.title === "EduOS"; })()`);
          if (!named) failures.push(`${role} #/${tab}: page title doesn't follow the screen heading`);
        }
        // db/213: an unset district zone starts on the explicit choice; the follow checkbox stays small.
        if (!problem && tab === "me" && role === "superintendent") {
          const place = await page.eval(`(() => { const s = document.getElementById("dp-tz"), c = document.getElementById("dp-follow");
            return s && c ? { zone: s.value, box: Math.round(c.getBoundingClientRect().width) } : null; })()`);
          if (!place) failures.push("superintendent #/me: the district location and time zone card is missing");
          else {
            if (place.zone !== "") failures.push(`superintendent #/me: time zone starts on ${place.zone}, not the explicit choice`);
            if (place.box > 30) failures.push(`superintendent #/me: follow checkbox is ${place.box}px wide`);
          }
        }
        await axeScan(page, `${role} #/${tab}`, a11y);
        if (AXE_SOURCE) await focusScan(page, `${role} #/${tab}`, a11y);
        // Phone width: axe again (target size, WCAG 2.5.8).
        if (AXE_SOURCE) {
          await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
          await axeScan(page, `${role} #/${tab} (390px)`, a11y);
          await focusScan(page, `${role} #/${tab} (390px)`, a11y);
        }
        // UI-03 (informed by Hallmark's lint widths): no sideways scrolling and every
        // bottom tab reachable, from 320 CSS px (WCAG 1.4.10) to a 1920 px desktop.
        await layoutScan(page, `${role} #/${tab}`, a11y);
        await motionScan(page, `${role} #/${tab}`, a11y);
        // Time Capsules: each screen shows its sample items and actions.
        const capsuleExpect = { "parent/capsules": ["Capsules for you", "From Grandma Rose", "Accept", "Opened for you", "Kindergarten memories", "Make a Time Capsule", "Capsules you made", "For Alice at 18", "Manage"],
          "pupil/capsules": ["Capsules for you", "Opened for you"],
          "principal/capsules": ["Milestones to confirm", "Alice A: Graduation", "1 recipient accepted", "Confirm milestone"],
          "parent/capsule": ["Choose a capsule from Time Capsules."] }[`${role}/${tab}`];
        for (const want of capsuleExpect || []) if (!text.includes(want)) failures.push(`${role} #/${tab}: "${want}" is missing`);
        // TC-11: the family storage dashboard on the history page.
        const storageExpect = { "parent/portfolio": ["Storage: 25.0 MB of 250.0 MB used", "14 photos (3 in long-term storage", "4 accepted · 1 waiting · 1 declined", "can't be raised by payment or donation", "Board policy 8310"],
          "pupil/portfolio": ["Storage: 25.0 MB of 250.0 MB used"] }[`${role}/${tab}`];
        for (const want of storageExpect || []) if (!text.includes(want)) failures.push(`${role} #/${tab}: "${want}" is missing`);
        // TC-09: the gift card for parents; the settings for the superintendent.
        const giftExpect = { "parent/portfolio": ["Support preservation", "never change storage limits", "Give (test)", "GIFT-2026-000001",
            "About the Student history preservation fund", "can't buy any student more storage", "$85.00 given", "the principal of the school it's for and two district administrators"],
          "superintendent/history": ["Preservation gifts", "3 gifts · $75.00 given", "Accept gifts", "no claim that a gift is tax-deductible",
            "Gift accounts", "The gift records and the ledger match.", "Sign off this month", "2026-10-01 to 2026-10-31 · matched · Supt One", "GIFT-2026-000002", "Pat Finance", "Name reviewer",
            "Preservation fund", "Still needed before gifts open: governance approval.", "Record approval", "Fund payments", "$41.00 available",
            "Waiting for approvals", "Supt Two (District administrator) approved", "Lee Principal (Principal) approved", "principal 0/1 · district administrators 0/2",
            "Fund payments to approve", "you approve as a district administrator", "Add the totals as a footnote on student grade cards", "Record payment", "Save fund settings"] }[`${role}/${tab}`];
        for (const want of giftExpect || []) if (!text.includes(want)) failures.push(`${role} #/${tab}: "${want}" is missing`);
        // SAFE-08: leaders find a student to verify; a family confirms each child; nobody else sees either.
        const eccExpect = { "principal/history": ["Emergency contact checks", "Student name or number", "never shows the contacts"],
          "vice_principal/history": ["Emergency contact checks", "Student name or number"], "superintendent/history": ["Emergency contact checks", "Student name or number"],
          "parent/children": ["Emergency contacts", "Let the school know the emergency contacts they have for Alice are still right.", "Verified by the school", "Confirmed by the family", "Confirm emergency contacts"] }[`${role}/${tab}`];
        for (const want of eccExpect || []) if (!text.includes(want)) failures.push(`${role} #/${tab}: "${want}" is missing`);
        if (!["principal", "vice_principal", "superintendent"].includes(role)) for (const w of ["Emergency contact checks", "Record that I verified them"]) if (text.includes(w)) failures.push(`${role} #/${tab}: "${w}" shows to a role the API refuses`);
        if (role !== "parent" && text.includes("Confirm emergency contacts")) failures.push(`${role} #/${tab}: "Confirm emergency contacts" shows to a role the API refuses`);
        if (["principal", "teacher"].includes(role) && tab === "history" && text.includes("Gift accounts")) failures.push(`${role} #/history: gift accounts shown without being named`);
        if (role === "pupil" && tab === "portfolio" && text.includes("Support preservation")) failures.push("pupil #/portfolio: students must not be asked to give");
        // TC-08: preservation for the records office; settings and holds for the superintendent.
        const preserveExpect = { "principal/history": ["Preservation", "Maple", "failed its integrity check"],
          "superintendent/history": ["Preservation", "Preservation settings", "Legal holds (1)", "Case 26-CV-0142"] }[`${role}/${tab}`];
        for (const want of preserveExpect || []) if (!text.includes(want)) failures.push(`${role} #/${tab}: "${want}" is missing`);
        // HSP-06 part 3: the records office's switch and receiving onto an existing student.
        const xferExpect = { "principal/history": ["Transfers with families and private schools", "Receive records", "Transfer code"],
          "superintendent/history": ["Transfers with families and private schools", "Turn off", "Districts on this EduOS can deliver transfers here online", "Stop online deliveries"] }[`${role}/${tab}`];
        for (const want of xferExpect || []) if (!text.includes(want)) failures.push(`${role} #/${tab}: "${want}" is missing`);
        if (["superintendent", "it_admin"].includes(role) && tab === "payments") {
          if (!text.includes("Payment webhook operations") || !text.includes("Late payment captures needing a refund") || !text.includes("Webhook events requiring investigation"))
            failures.push(`${role} #/payments: webhook operations panel is incomplete`);
          if (!text.includes("CAPTURE-123") || !text.includes("evt-123")) failures.push(`${role} #/payments: webhook recovery records did not render`);
        }
        // TC-03: the teacher, reviewer and family screens show their items and actions.
        const expect = { "teacher/dashboard": ["Teacher command dashboard", "Alerts and time-sensitive notices", "Today\u2019s schedule and classes", "Work queue", "Classroom operations", "Transportation and school-day duties", "Staff connections", "Mark read", "Confirm handoff", "Complete", "Acknowledge", "classroom roll", "2 of 3 checked in", "Pair this device to use live classroom controls.", "Weather advisories", "Winter Weather Advisory"],
          "teacher/schoolday": ["School day", "Library / media center duty", "Transport duty", "Confirm handoff", "Staff handoffs", "All duties", "Leave a handoff"],
          "teacher/contributions": ["Volcano project", "Changes requested · Needs edits", "Save and resubmit", "In the student's history", "Add a photo", "Science fair"],
          "principal/history": ["Teacher contributions", "Science fair", "Ask for changes", "Reject"],
          "vice_principal/history": ["Teacher contributions", "Science fair", "Ask for changes"],
          "superintendent/history": ["Teacher contributions", "Science fair"],
          "parent/children": ["From teachers (1 to decide)", "Volcano project", "Keep in history", "Decline", "History & portfolio"],
          "parent/portfolio": ["Alice A's history", "School year 2026-27", "Volcano project", "Search", "Download a copy", "Science fair", "A records transfer needs your decision"],
          "pupil/portfolio": ["Download a copy", "My history", "School year 2026-27", "School year 2025-26", "Volcano project", "From a teacher", "Family day", "All school years", "Show more"] }[`${role}/${tab}`];
        for (const want of expect || []) if (!text.includes(want)) failures.push(`${role} #/${tab}: "${want}" is missing`);
      } finally {
        if (tab === "grants" && role === "superintendent") mockSchool = "s1";
        page.close();
      }
    }
  }
  // SIS-04: a connector preview shows class roster counts and unmatched teachers to match by hand.
  state.role = "superintendent";
  {
    const page = await Page.open(chrome.port);
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
      let text = await page.mainText();
      if (!text.includes("students and class rosters")) failures.push("superintendent #/integrations: class rosters status is missing");
      if (!text.includes("Stop class rosters")) failures.push("superintendent #/integrations: class rosters switch is missing");
      for (const w of ["Share aggregates (exchange gateway)", "Build and sign", "Agreement terms file"])
        if (!text.includes(w)) failures.push(`superintendent #/integrations: exchange "${w}" is missing`);
      for (const w of ["Policies from Master Control", "Version 2", "security.mfa.required_for_staff", "Locked", "Earlier versions received: 1", "Check and keep"])
        if (!text.includes(w)) failures.push(`superintendent #/integrations: policy bundles "${w}" is missing`);
      for (const w of ["Athletic associations", "University Interscholastic League", "12 families agreed", "New access token", "Approve agreement"])
        if (!text.includes(w)) failures.push(`superintendent #/integrations: athletic associations "${w}" is missing`);
      for (const w of ["Jurisdiction rules", "Legal hold: no district records", "In the district's state", "Meets the rule (as declared)", "7 years", "Exchanges need a recorded consent"])
        if (!text.includes(w)) failures.push(`superintendent #/integrations: jurisdiction rules "${w}" is missing`);
      await page.eval(`([...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Preview") || {}).click?.()`);
      for (const end = Date.now() + 5000; Date.now() < end && !text.includes("Save teacher matches"); await new Promise(r => setTimeout(r, 50))) text = await page.mainText();
      for (const want of ["Class rosters", "Classes found", "Would be added", "Would be removed", "Already on a roster entered by hand (left as is)",
        "New Hire · new.hire@d1.test · No EduOS teacher at that school has this email", "Teacher S1 (Maple)", "Save teacher matches", "a student in a class isn't in EduOS"])
        if (!text.includes(want)) failures.push(`superintendent integrations preview: "${want}" is missing`);
      await axeScan(page, "superintendent integrations preview", a11y);
      if (page.errors.length) failures.push(`superintendent integrations preview: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); }
  }
  // SIS-02: one lead sets the timing, another approves, and anyone who manages data links can pause one or all.
  {
    const set = { id: "sy1", interval_minutes: 1440, incremental: false, full_sync_hours: 24, updated_by: "Supt", approved_by: null, enabled: false, next_run_at: null, paused_at: null };
    const steps = [
      [null, "Automatic import: off", "Set up automatic import: District SIS", null, { method: "PUT", path: "/api/integrations/connectors/c1/schedule", body: { intervalMinutes: 1440, incremental: false, fullSyncHours: 24 } }],
      [set, "waiting for approval", "Approve automatic import: District SIS", "Someone else has to approve it", { method: "POST", path: "/api/integrations/connectors/c1/schedule/approve", body: {} }],
      [{ ...set, enabled: true, approved_by: "IT", next_run_at: "2026-12-20T05:00:00Z" }, "Automatic import: on", "Pause automatic import: District SIS", null, { method: "POST", path: "/api/integrations/connectors/c1/schedule/pause", body: {} }],
      [{ ...set, enabled: true, approved_by: "IT", paused_at: "2026-12-19T05:00:00Z" }, "Automatic import: paused", "Resume automatic import: District SIS", null, { method: "POST", path: "/api/integrations/connectors/c1/schedule/resume", body: {} }]];
    for (const [schedule, words, press, says, want] of steps) {
      syncSchedule = schedule; syncSent = [];
      const page = await Page.open(chrome.port);
      const until = async expr => { for (let i = 0; i < 60; i++) { if (await page.eval(expr)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
      try {
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
        const button = `document.querySelector('main button[aria-label="${press}"]')`;
        if (!(await until(`!!${button}`))) { failures.push(`automatic import: no "${press}"`); continue; }
        if (!(await page.eval(`document.querySelector("main").textContent`)).includes(words)) failures.push(`automatic import: "${words}" is missing`);
        const all = await page.eval(`[...document.querySelectorAll("main button")].some(b => b.textContent === "Pause all automatic imports")`);
        if (all !== Boolean(schedule?.enabled && !schedule.paused_at)) failures.push(`automatic import: pause all ${all ? "shows" : "is missing"} when ${words}`);
        await page.eval(`${button}.closest("details").open = true`);
        // INF-12, DESIGN.md: every target is at least 44px; axe's 24px rule passes or fails here with the machine's fonts.
        const small = await page.eval(`[...document.querySelectorAll("main summary")].map(e => e.getBoundingClientRect().height).filter(h => h && h < 44)`);
        if (small.length) failures.push(`automatic import: summary targets under 44px: ${small.join(", ")}`);
        await axeScan(page, `superintendent: ${words}`, a11y);
        await page.eval(`${button}.click()`);
        for (let i = 0; i < 60 && !syncSent.length; i++) await new Promise(r => setTimeout(r, 100));
        if (says && !(await until(`document.body.textContent.includes(${JSON.stringify(says)})`))) failures.push(`automatic import: "${says}" isn't said`);
        if (JSON.stringify(syncSent) !== JSON.stringify([want])) failures.push(`automatic import: sent ${JSON.stringify(syncSent)}`);
        if (page.errors.length) failures.push(`automatic import: ${page.errors[0].split("\n")[0]}`);
      } finally { page.close(); }
    }
    syncSchedule = null;
  }
  // UI-03: on a phone the bar holds at most five one-line items, and every tab it
  // leaves out is on the More screen.
  for (const role of Object.keys(roleTabs)) {
    state.role = role;
    const page = await Page.open(chrome.port);
    try {
      await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/more` });
      await page.mainText();
      const r = await page.eval(`(() => { const all = [...document.querySelectorAll("#tabs a")];
        const shown = all.filter(a => a.getBoundingClientRect().width > 0);
        const listed = [...document.querySelectorAll("#main .morelist a")].map(a => a.getAttribute("href"));
        return { shown: shown.length, tall: shown.filter(a => a.getBoundingClientRect().height > 64).map(a => a.textContent),
          missing: all.filter(a => !shown.includes(a)).map(a => a.getAttribute("href")).filter(h => !listed.includes(h)) }; })()`);
      if (r.shown > 5) failures.push(`${role}: ${r.shown} items in the phone tab bar (at most 5)`);
      if (r.tall.length) failures.push(`${role}: phone tab labels wrap: ${r.tall.join(", ")}`);
      if (r.missing.length) failures.push(`${role}: tabs neither in the phone bar nor on More: ${r.missing.join(", ")}`);
      await axeScan(page, `${role} #/more (390px)`, a11y);
    } finally { page.close(); }
  }
  // UI-02: the light appearance a school can choose, on every role's screens.
  if (AXE_SOURCE) {
    appearance = "light";
    for (const [role, roleTabList] of Object.entries(roleTabs)) for (const tab of roleTabList) {
      state.role = role;
      const page = await Page.open(chrome.port);
      try {
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${tab}` });
        await page.mainText();
        if (await page.eval("document.documentElement.dataset.appearance") !== "light") failures.push(`${role} #/${tab} (light): the school's light appearance wasn't applied`);
        await axeScan(page, `${role} #/${tab} (light)`, a11y);
        await focusScan(page, `${role} #/${tab} (light)`, a11y);
        if (page.errors.length) failures.push(`${role} #/${tab} (light): ${page.errors[0].split("\n")[0]}`);
      } finally { page.close(); }
    }
    appearance = "dark";
  }
  // TEACH-01: Colleagues: the directory, the colleague picker, and groups.
  {
    state.role = "teacher";
    const page = await Page.open(chrome.port);
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/network` });
      const text = await page.mainText();
      for (const want of ["Colleagues", "Teacher Two", "Teacher · Oak Middle", "Message several colleagues", "no student records"])
        if (!text.includes(want)) failures.push(`teacher #/network: missing "${want}"`);
      await page.eval(`[...document.querySelectorAll("button")].find(b => b.textContent.includes("Message several colleagues")).click()`);
      await new Promise(r => setTimeout(r, 300));
      const picker = await page.eval(`document.querySelector("dialog[open]")?.innerText || ""`);
      if (!/Search colleagues across the district/.test(picker) || !/Principal P/.test(picker)) failures.push(`colleague picker: ${picker.slice(0, 120)}`);
      await axeScan(page, "teacher: colleague picker", a11y);
      await page.eval(`document.querySelector("dialog[open] input[type=search]").value = "oak"; document.querySelector("dialog[open] input[type=search]").dispatchEvent(new Event("input"))`);
      const filtered = await page.eval(`[...document.querySelectorAll("dialog[open] .pick b")].map(b => b.textContent)`);
      if (JSON.stringify(filtered) !== '["Teacher Two"]') failures.push(`picker search by school: ${JSON.stringify(filtered)}`);
      await page.eval(`[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === "Cancel").click()`);
      await page.eval(`[...document.querySelectorAll(".seg button")].find(b => b.textContent === "Groups").click()`);
      for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 100)); if ((await page.eval(`document.getElementById("main").innerText`)).includes("Grade 4 math")) break; }
      const groups = await page.eval(`document.getElementById("main").innerText`);
      for (const want of ["Grade 4 math", "6 members · started at Oak Middle", "Science fair", "Start a group"]) if (!groups.includes(want)) failures.push(`teacher groups: missing "${want}"`);
      const buttons = await page.eval(`[...document.querySelectorAll("#main li button")].map(b => b.getAttribute("aria-label"))`);
      if (JSON.stringify(buttons) !== '["Open Grade 4 math","Join Science fair"]') failures.push(`group buttons: ${JSON.stringify(buttons)}`);
      await axeScan(page, "teacher #/network groups", a11y);
      if (page.errors.length) failures.push(`teacher network: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); state.netView = undefined; }
  }
  // TEACH-02: Materials: browse, preview, copy a unit into my course.
  {
    state.role = "teacher"; withCourse = true; copies = [];
    const page = await Page.open(chrome.port);
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/network` });
      await page.mainText();
      await page.eval(`[...document.querySelectorAll(".seg button")].find(b => b.textContent === "Materials").click()`);
      for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 100)); if ((await page.eval(`document.getElementById("main").innerText`)).includes("Fraction strips")) break; }
      const text = await page.eval(`document.getElementById("main").innerText`);
      for (const want of ["Fraction strips", "Lesson · Math · Grade 4 · Teacher Two, Oak Middle · copied 3×", "Unit · 2 lessons · Math · Grade 4 · You, Maple", "Stop sharing"])
        if (!text.includes(want)) failures.push(`materials: missing "${want}"`);
      await axeScan(page, "teacher #/network materials", a11y);
      await page.eval(`document.querySelector('[aria-label="Preview Fraction strips"]').click()`);
      for (let i = 0; i < 30 && !(await page.eval(`!!document.querySelector("dialog[open] .preview")`)); i++) await new Promise(r => setTimeout(r, 100));
      const preview = await page.eval(`document.querySelector("dialog[open]")?.innerText || ""`);
      for (const want of ["Fraction strips", "Show equivalent fractions", "4.NF.A.1", "Compare lengths."]) if (!preview.includes(want)) failures.push(`material preview: missing "${want}"`);
      await axeScan(page, "teacher: material preview", a11y);
      await page.eval(`[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === "Close").click()`);
      await page.eval(`document.querySelector('[aria-label="Copy to my course: Fractions"]').click()`);
      for (let i = 0; i < 30 && !(await page.eval(`!!document.querySelector("dialog[open] #cm-course")`)); i++) await new Promise(r => setTimeout(r, 100));
      await axeScan(page, "teacher: copy material", a11y);
      await page.eval(`[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === "Copy").click()`);
      for (let i = 0; i < 30 && !copies.length; i++) await new Promise(r => setTimeout(r, 100));
      if (JSON.stringify(copies) !== '[{"path":"/api/materials/m2/copy","body":{"courseId":"k1","unitId":null}}]') failures.push(`copy request: ${JSON.stringify(copies)}`);
      if (page.errors.length) failures.push(`materials: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); withCourse = false; }
  }
  // COACH-01: a teacher's "My teams" (and other schools to switch to); a principal manages coaches.
  {
    state.role = "teacher";
    const page = await Page.open(chrome.port);
    const until = async (js, n = 40) => { for (let i = 0; i < n; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      await until(`[...document.querySelectorAll("#main button")].some(b => b.textContent.includes("My teams"))`);
      await page.eval(`[...document.querySelectorAll("#main button")].find(b => b.textContent.includes("My teams")).click()`);
      await until(`document.getElementById("main")?.innerText?.includes("Roster (2)")`);
      const t = await page.eval(`document.getElementById("main").innerText`);
      for (const want of ["My teams", "Falcons Soccer", "you're the coach", "Home game", "Away trip", "1 signed, 1 waiting", "#9 Alice A", "Eligible", "Not enough records", "Slip signed", "Slip waiting", "Opener: vs Hawks 2–1", "Your teams at Hill Primary"])
        if (!t.includes(want)) failures.push(`my teams: missing "${want}"`);
      await axeScan(page, "teacher #/teams", a11y);
      // One panel at a time: pressing twice, or another button, replaces what's open.
      const panels = await page.eval(`(() => { const card = document.querySelector('section[aria-label="Falcons Soccer"]'), slot = card.lastElementChild, press = name => card.querySelector('button[aria-label="' + name + ': Falcons Soccer"]').click();
        press("Eligibility"); press("Eligibility"); const one = slot.children.length; press("Permission slips"); return one + "," + slot.children.length; })()`);
      if (panels !== "1,1") failures.push(`my teams: panels stack up (${panels})`);
      // COACH-02: plans on My teams, the plan editor, and the coaching library.
      if (!(await page.eval(`document.getElementById("main").innerText`)).includes("Practice plan · Soccer · 2 items · 15 min")) failures.push("my teams: plan list missing");
      await page.eval(`document.querySelector('[aria-label="Open plan: Tuesday practice"]').click()`);
      await until(`!!document.getElementById("cp-i1-title")`);
      const ed = await page.eval(`({ t: document.getElementById("cp-title").value, i0: document.getElementById("cp-i0-title").value, eq: document.getElementById("cp-i0-equipment").value, team: document.getElementById("cp-team").value })`);
      if (JSON.stringify(ed) !== '{"t":"Tuesday practice","i0":"Rondo 5v2","eq":"8 cones","team":"a1"}') failures.push(`plan editor: ${JSON.stringify(ed)}`);
      await axeScan(page, "teacher: plan editor", a11y);
      await page.eval(`[...document.querySelectorAll("#main button")].find(b => b.textContent.includes("My teams")).click()`);
      await until(`[...document.querySelectorAll("#main button")].some(b => b.textContent === "Coaching library")`);
      await page.eval(`[...document.querySelectorAll("#main button")].find(b => b.textContent === "Coaching library").click()`);
      await until(`document.getElementById("main")?.innerText?.includes("Set pieces")`);
      const lib = await page.eval(`document.getElementById("main").innerText`);
      for (const want of ["Coaching library", "Set pieces", "Playbook · Soccer · Var · Teacher Two, Oak Middle · copied 4×", "Copy to my plans"]) if (!lib.includes(want)) failures.push(`coaching library: missing "${want}"`);
      await axeScan(page, "teacher: coaching library", a11y);
    } finally { page.close(); }
    state.role = "principal";
    const p2 = await Page.open(chrome.port);
    try {
      await p2.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await p2.mainText();
      for (let i = 0; i < 40 && !(await p2.eval(`!!document.querySelector('[aria-label="Coaches: Falcons Soccer"]')`)); i++) await new Promise(r => setTimeout(r, 100));
      await p2.eval(`document.querySelector('[aria-label="Coaches: Falcons Soccer"]').click()`);
      for (let i = 0; i < 40 && !(await p2.eval(`(document.querySelector("dialog[open]")?.innerText || "").includes("Teacher Two")`)); i++) await new Promise(r => setTimeout(r, 100));
      const dlg = await p2.eval(`document.querySelector("dialog[open]")?.innerText || ""`);
      for (const want of ["Coaches: Falcons Soccer", "Teacher Two", "Oak Middle · visiting coach", "Add a coach", "another school in the district"]) if (!dlg.includes(want)) failures.push(`coaches dialog: missing "${want}"`);
      await axeScan(p2, "principal: coaches dialog", a11y);
      if (p2.errors.length) failures.push(`coaches: ${p2.errors[0].split("\n")[0]}`);
    } finally { p2.close(); }
  }
  // TEACH-04: today's classes, the plan builder, and present mode (notes never shown).
  {
    state.role = "teacher"; planSaves = [];
    const page = await Page.open(chrome.port);
    const until = async (js, n = 40) => { for (let i = 0; i < n; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const main = () => page.eval(`document.getElementById("main").innerText`);
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/classes` });
      await page.mainText();
      await until(`document.getElementById("main")?.innerText?.includes("Today's classes")`);
      const home = await main();
      for (const want of ["Today's classes", "Ready · 4 steps · 35 min", "Not planned yet"]) if (!home.includes(want)) failures.push(`today card: missing "${want}"`);
      await page.eval(`document.querySelector('[aria-label="Present: Math 3"]').click()`);
      await until(`document.body?.classList.contains("presenting") && document.getElementById("main")?.innerText?.includes("Warm-up")`);
      if (!(await main()).includes("Which is bigger, 1/2 or 3/8?")) failures.push("present: warm-up not shown");
      if ((await page.eval(`document.body.innerText`)).includes("SECRET-NOTE")) failures.push("present mode showed a private note");
      if (await page.eval(`getComputedStyle(document.getElementById("tabs")).display !== "none"`)) failures.push("present mode: tab bar still visible");
      await axeScan(page, "teacher: present warm-up", a11y);
      await page.eval(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }))`);
      await until(`document.getElementById("main")?.innerText?.includes("Fraction strips")`);
      await page.eval(`document.querySelector('[aria-label="Next step"]').click()`);
      await until(`!!document.querySelector(".present .clock")`);
      if ((await page.eval(`document.querySelector(".present .clock").textContent`)) !== "2:00") failures.push("timer doesn't start at 2:00");
      await page.eval(`[...document.querySelectorAll(".present button")].find(b => b.textContent === "Start").click()`);
      await new Promise(r => setTimeout(r, 2300));
      const t = await page.eval(`document.querySelector(".present .clock").textContent`);
      if (!/^1:5[6-8]$/.test(t)) failures.push(`timer didn't count down: ${t}`);
      await axeScan(page, "teacher: present timer", a11y);
      await page.eval(`document.querySelector('[aria-label="Next step"]').click()`);
      await until(`!!document.querySelector('.present a[href="https://example.org/fractions"]')`);
      if ((await page.eval(`document.querySelector('.present a').getAttribute("rel")`)) !== "noopener noreferrer") failures.push("present link without noopener");
      await page.eval(`[...document.querySelectorAll(".present button")].find(b => b.textContent === "Exit").click()`);
      await until(`!document.body.classList.contains("presenting") && !!document.getElementById("plan-date")`);
      const plan = await main();
      for (const want of ["Plan: Math 3", "1. Warm-up question", "2. Lesson", "3. Timer", "4. Link", "35 min planned"]) if (!plan.includes(want)) failures.push(`plan builder: missing "${want}"`);
      await axeScan(page, "teacher: plan builder", a11y);
      await page.eval(`document.getElementById("pb-add").value = "text"; [...document.querySelectorAll("button")].find(b => b.textContent === "Add step").click()`);
      await until(`!!document.getElementById("pb-4-b")`);
      await page.eval(`const b = document.getElementById("pb-4-b"); b.value = "Tidy up."; b.dispatchEvent(new Event("input")); const m = document.getElementById("pb-4-m"); m.value = "5"; m.dispatchEvent(new Event("input"));
        [...document.querySelectorAll("button")].find(x => x.textContent === "Save as ready").click()`);
      await until(`document.getElementById("main")?.innerText?.includes("ready to present")`);
      const sent = planSaves[0];
      if (!sent || sent.baseVersion !== 2 || sent.status !== "ready" || sent.blocks.length !== 5 || sent.blocks[4].body !== "Tidy up." || sent.blocks[4].minutes !== 5 || sent.blocks[1].lesson)
        failures.push(`plan save: ${JSON.stringify(sent)?.slice(0, 300)}`);
      if (page.errors.length) failures.push(`plan/present: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); }
  }
  // TEACH-03: Co-write: open a draft, a save that clashes keeps my text visible, the next save merges.
  {
    state.role = "teacher"; draftSaves = [];
    const page = await Page.open(chrome.port);
    const until = async (js, n = 40) => { for (let i = 0; i < n; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/network` });
      await page.mainText();
      await page.eval(`[...document.querySelectorAll(".seg button")].find(b => b.textContent === "Co-write").click()`);
      await until(`document.getElementById("main")?.innerText?.includes("Your drafts")`);
      const list = await page.eval(`document.getElementById("main").innerText`);
      for (const want of ["Fraction strips", "Lesson · Math · Grade 4 · with Teacher Two", "Start a draft"]) if (!list.includes(want)) failures.push(`co-write list: missing "${want}"`);
      await axeScan(page, "teacher #/network co-write", a11y);
      await page.eval(`document.querySelector('[aria-label="Open draft: Fraction strips"]').click()`);
      await until(`!!document.getElementById("d-content")`);
      const head = await page.eval(`document.getElementById("main").innerText`);
      for (const want of ["Writing together: Smoke Test (Maple), Teacher Two (Oak Middle)", "Standards: 4.NF.A.1", "version 3", "History (2)"]) if (!head.includes(want)) failures.push(`draft: missing "${want}"`);
      await axeScan(page, "teacher: draft editor", a11y);
      await page.eval(`const c = document.getElementById("d-content"); c.value = "Fold strips in half."; c.dispatchEvent(new Event("input")); document.querySelector('form[aria-label="Edit the draft"] button[type=submit]').click()`);
      await until(`!!document.querySelector("details.yours")`);
      const clash = await page.eval(`({ editor: document.getElementById("d-content").value, mine: document.querySelector("details.yours")?.innerText || "", note: document.querySelector(".notice.warn")?.innerText || "" })`);
      if (clash.editor !== "Fold strips into quarters." || !clash.mine.includes("Fold strips in half.") || !/Teacher Two changed the same part/.test(clash.note)) failures.push(`edit conflict: ${JSON.stringify(clash)}`);
      if (draftSaves[0]?.baseVersion !== 3) failures.push(`first save sent baseVersion ${draftSaves[0]?.baseVersion}`);
      await axeScan(page, "teacher: draft edit conflict", a11y);
      await page.eval(`document.querySelector('form[aria-label="Edit the draft"] button[type=submit]').click()`);
      await until(`document.getElementById("main")?.innerText?.includes("together with a colleague's changes")`);
      if (draftSaves[1]?.baseVersion !== 4) failures.push(`second save sent baseVersion ${draftSaves[1]?.baseVersion} (should build on theirs, 4)`);
      if (!(await page.eval(`document.getElementById("main").innerText.includes("version 5")`))) failures.push("draft didn't move to version 5 after the merged save");
      if (page.errors.length) failures.push(`co-write: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); }
  }
  // DEV-01: IT approves devices; a school sees rooms and asks for a device; the dialogs pass axe.
  {
    let page;
    try {
      for (const role of ["it_admin", "principal"]) {
        state.role = role;
        page?.close(); page = await Page.open(chrome.port);
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/devices` });
        const text = await page.mainText();
        if (!text.includes("Front board") || !text.includes("Cart A")) failures.push(`${role} #/devices: ${text.slice(0, 160)}`);
        if ((role === "it_admin") !== await page.eval(`[...document.querySelectorAll("main button")].some(b => b.textContent === "Approve")`)) failures.push(`${role} #/devices approve button: ${role === "it_admin" ? "missing" : "shown to a school"}`);
        await axeScan(page, `${role}: #/devices`, a11y);
      }
      const asked = await page.eval(`(() => { const b = [...document.querySelectorAll("main button")].find(b => b.textContent === "Ask for a device"); if (!b) return [...document.querySelectorAll("main button")].map(b => b.textContent).join("|"); b.click(); return "ok"; })()`);
      if (asked !== "ok") failures.push(`no "Ask for a device" button: ${asked}`);
      await new Promise(r => setTimeout(r, 200));
      const caps = await page.eval(`(() => { const d = document.querySelector("dialog[open]"); if (!d) return "no dialog"; d.querySelector("#dv-k").value = "student_device"; d.querySelector("#dv-k").dispatchEvent(new Event("change"));
        return [...d.querySelectorAll("fieldset.caps input")].map(i => i.value).join(","); })()`);
      if (caps !== "lock,unlock,open_link,focus") failures.push(`device dialog student capabilities: ${caps}`);
      await axeScan(page, "principal: ask for a device dialog", a11y);
      await page.eval(`document.querySelector("dialog[open] .btns .btn:not(.primary)").click()`);
      await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent === "Rooms").click()`);
      for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 100)); if ((await page.eval(`document.querySelector("main")?.textContent || ""`)).includes("28 seats")) break; }
      await axeScan(page, "principal: rooms", a11y);
      if (page.errors.length) failures.push(`devices: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); }
  }
  // DEV-02: a teacher timetabled now pairs from Classes; the school sets the timetable; leaders see who's paired. Dialogs pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const clickText = (t, scope = "main") => page.callFunction(`function (t, scope) { const b = [...document.querySelector(scope).querySelectorAll("button")].find(b => b.textContent === t); if (!b) return false; b.click(); return true; }`, t, scope);
    try {
      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/classes` });
      await page.mainText();
      if (!(await waitFor(`(document.querySelector("main")?.textContent || "").includes("Your classroom")`))) failures.push("teacher: no Your classroom card");
      if (!(await clickText("Pair this device"))) failures.push("teacher: no Pair this device button");
      if (!(await waitFor(`!!document.querySelector("dialog[open] #pr-code")`))) failures.push("teacher: no pairing dialog");
      await axeScan(page, "teacher: pair dialog", a11y);
      await page.eval(`document.querySelector("dialog[open] .btns .btn:not(.primary)").click()`);
      if (page.errors.length) failures.push(`teacher pairing: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/devices` });
      await page.mainText();
      await clickText("Rooms");
      await waitFor(`[...document.querySelectorAll("main button")].some(b => b.textContent === "Timetable")`);
      await clickText("Timetable");
      if (!(await waitFor(`!!document.querySelector("dialog[open] #tt-t")`))) failures.push("principal: no timetable dialog");
      const tt = await page.eval(`document.querySelector("dialog[open]")?.textContent || ""`);
      if (!tt.includes("Teacher S1") || !tt.includes("Weekdays · 08:00–09:00")) failures.push(`timetable dialog: ${tt.slice(0, 160)}`);
      await axeScan(page, "principal: timetable dialog", a11y);
      await page.eval(`document.querySelector("dialog[open] .btns .btn:not(.primary)").click()`);
      await clickText("Paired now");
      if (!(await waitFor(`(document.querySelector("main")?.textContent || "").includes("Room 101: Teacher S1")`))) failures.push("principal: paired now list");
      await axeScan(page, "principal: paired now", a11y);
      if (page.errors.length) failures.push(`principal timetable: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); }
  }
  // HSP-04 slice 3a: a principal sees approved sites and one waiting for a decision.
  {
    state.role = "principal";
    const page = await Page.open(chrome.port);
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/apps` });
      let text = "";
      for (const end = Date.now() + 8000; Date.now() < end && !text.includes("Outside learning sites"); await new Promise(r => setTimeout(r, 100))) text = await page.mainText();
      for (const w of ["Outside learning sites", "Fraction games", "IXL", "Waiting for a decision", "Reading practice", "never stores a password", "Suggest a site"])
        if (!text.includes(w)) failures.push(`outside learning sites: "${w}" is missing`);
      if (await page.eval(`!!document.querySelector('button[aria-label="Withdraw Reading practice"]')`)) failures.push("outside learning sites: a principal can withdraw another person's suggestion");
      await axeScan(page, "outside learning sites", a11y);
      if (page.errors.length) failures.push(`outside learning sites: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); }
  }
  // DEV-03: the paired teacher opens Controls, sends checked commands; no screen viewing anywhere; the screen passes axe.
  {
    pairedRoom = true; commandsSent = [];
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const clickLabel = l => page.callFunction(`function (l) { const b = [...document.querySelectorAll("main button")].find(b => b.getAttribute("aria-label") === l); if (!b) return false; b.click(); return true; }`, l);
    try {
      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/classes` });
      await page.mainText();
      await waitFor(`!!document.querySelector('main button[aria-label="Controls: Room 101"]')`);
      if (!(await clickLabel("Controls: Room 101"))) failures.push("teacher: no Controls button when paired");
      if (!(await waitFor(`!!document.querySelector('main button[aria-label="Blank: Front board"]')`))) failures.push("controls: no Blank button");
      await clickLabel("Blank: Front board");
      await page.eval(`document.querySelector("main input[type=url]").value = "https://example.org/lesson"`);
      await clickLabel("Open link: Cart A");
      await page.eval(`document.querySelector("main input[maxlength='120']").value = "Eyes up front"`);
      await clickLabel("Lock: Cart A");
      await waitFor(`(document.getElementById("room-log")?.textContent || "").includes("Lock")`);
      const sent = JSON.stringify(commandsSent.map(c => [c.deviceId, c.capability, c.args]));
      if (sent !== JSON.stringify([["dv1", "blank", { on: true }], ["dv2", "open_link", { url: "https://example.org/lesson" }], ["dv2", "lock", { message: "Eyes up front" }]])) failures.push(`commands sent: ${sent}`);
      const text = await page.eval(`document.querySelector("main").textContent`);
      if (/view (their|the) screen|screenshot|watch/i.test(text.replace("No one can see their screens", ""))) failures.push("controls offer screen viewing");
      await axeScan(page, "teacher: classroom controls", a11y);
      if (page.errors.length) failures.push(`classroom controls: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); pairedRoom = false; }
  }
  // ROOM-01: a scanned room link checks a student in (and survives the app starting); the teacher's roll confirms attendance; the door QR prints. All pass axe.
  {
    checkins = []; attendanceSent = [];
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const clickLabel = l => page.callFunction(`function (l) { const b = [...document.querySelectorAll("main button, dialog[open] button")].find(b => b.getAttribute("aria-label") === l); if (!b) return false; b.click(); return true; }`, l);
    try {
      state.role = "pupil"; page = await Page.open(chrome.port);
      const code = "Abcdefghijklmnopqrstuv";
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/scan?r=00000000-0000-4000-8000-00000000a001&c=${code}` });
      await page.mainText();
      if (!(await waitFor(`(document.querySelector("main")?.textContent || "").includes("Checked in to Room 101")`))) failures.push(`pupil scan: ${(await page.eval(`document.querySelector("main")?.textContent || ""`)).slice(0, 160)}`);
      if (JSON.stringify(checkins) !== JSON.stringify([{ room: "00000000-0000-4000-8000-00000000a001", code }])) failures.push(`scan sent: ${JSON.stringify(checkins)}`);
      if ((await page.eval("location.hash")) !== "#/scan") failures.push("the code stays in the address bar");
      await axeScan(page, "pupil: checked in", a11y);
      if (page.errors.length) failures.push(`pupil scan: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/classes` });
      await page.mainText();
      await waitFor(`!!document.querySelector('main button[aria-label="Roll: Room 101"]')`);
      if (!(await clickLabel("Roll: Room 101"))) failures.push("teacher: no Roll button");
      if (!(await waitFor(`(document.querySelector("main")?.textContent || "").includes("2 of 3 checked in")`))) failures.push("teacher roll: counts");
      await axeScan(page, "teacher: room roll", a11y);
      await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent.startsWith("Mark the 2 checked in present")).click()`);
      for (let i = 0; i < 50 && attendanceSent.length < 2; i++) await new Promise(r => setTimeout(r, 100));
      const att = JSON.stringify(attendanceSent.map(a => [a.studentId, a.status]));
      if (att !== JSON.stringify([["c1", "present"], ["c2", "present"]])) failures.push(`roll confirmed: ${att}`);
      if (page.errors.length) failures.push(`teacher roll: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/devices` });
      await page.mainText();
      await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent === "Rooms").click()`);
      await waitFor(`!!document.querySelector('main button[aria-label="Door QR: Room 101"]')`);
      await clickLabel("Door QR: Room 101");
      if (!(await waitFor(`!!document.querySelector("dialog[open] .print-qr svg")`))) failures.push("principal: no door QR");
      await axeScan(page, "principal: door QR", a11y);
      if (page.errors.length) failures.push(`door QR: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); }
  }
  // ROOM-02: a student joins a remote lesson from home (checked in, then the link); the teacher's plan has the remote lesson form. Both pass axe.
  {
    remoteJoins = [];
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    try {
      state.role = "pupil"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/home` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector('main button[aria-label="Join: Math 3"]')`))) failures.push("pupil: no remote lesson Join");
      if (await page.eval(`!!document.querySelector('main a[href*="zoom.us"]')`)) failures.push("pupil: the link shows before joining");
      await page.eval(`document.querySelector('main button[aria-label="Join: Math 3"]').click()`);
      if (!(await waitFor(`!!document.querySelector('main a[href="https://zoom.us/j/123"][rel~="noopener"]')`))) failures.push("pupil: no Open Zoom link after joining");
      if (JSON.stringify(remoteJoins) !== JSON.stringify(["/api/remote-lessons/rl1/join"])) failures.push(`remote joins: ${JSON.stringify(remoteJoins)}`);
      await axeScan(page, "pupil: remote lesson joined", a11y);
      if (page.errors.length) failures.push(`pupil remote: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/classes` });
      await page.mainText();
      await waitFor(`!!document.querySelector('main button[aria-label^="Open plan: Math 3"]')`);
      await page.eval(`document.querySelector('main button[aria-label^="Open plan: Math 3"]').click()`);
      if (!(await waitFor(`!!document.querySelector("main #rl-u")`))) failures.push("teacher plan: no remote lesson form");
      await axeScan(page, "teacher: plan with remote lesson", a11y);
      if (page.errors.length) failures.push(`teacher remote: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); }
  }
  // TEACH-05: a teacher's work to take along (claims, packages, library); a principal's review of claims and imports. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    try {
      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/mywork` });
      await page.mainText();
      if (!(await waitFor(`(document.querySelector("main")?.textContent || "").includes("Left out until you edit them")`))) failures.push("teacher portfolio: excluded items");
      const t = await page.eval(`document.querySelector("main").textContent`);
      for (const w of ["School keeps a copy", "Your rights: school won't keep a copy", "Bring into this district", "Add my 1 license here", "Copy into a course"]) if (!t.includes(w)) failures.push(`teacher portfolio: ${w}`);
      // SEC-09: only the package signed the old way says so.
      const packages = await page.eval(`[...document.querySelectorAll('section[aria-label="Your packages"] li')].map(li => li.textContent.includes("signed with the older method")).join()`);
      if (packages !== "true,false") failures.push(`teacher portfolio: older signature shown as ${packages}`);
      await axeScan(page, "teacher: my work", a11y);
      await page.eval(`document.querySelector('main button[aria-label="Claim rights: Fractions"]').click()`);
      if (!(await waitFor(`!!document.querySelector("dialog[open] #cr-s")`))) failures.push("teacher: no claim dialog");
      await axeScan(page, "teacher: claim rights dialog", a11y);
      await page.eval(`document.querySelector("dialog[open] .btns .btn:not(.primary)").click()`);
      for (const w of ["Approved storage", "Open a package file", "Save to approved storage"]) if (!(await page.eval(`document.querySelector("main").textContent.includes(${JSON.stringify(w)})`))) failures.push(`teacher storage: ${w}`);
      await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent === "Save to approved storage").click()`);
      if (!(await waitFor(`!!document.querySelector("dialog[open] #of-t")`))) failures.push("teacher: no save-to-storage dialog");
      const opts = await page.eval(`[...document.querySelectorAll("dialog[open] #of-t option")].map(o => o.textContent).join("|")`);
      if (opts !== "Blue drive (USB drive)|The district cloud") failures.push(`storage options: ${opts}`);
      await axeScan(page, "teacher: save to approved storage", a11y);
      await page.eval(`document.querySelector("dialog[open] .btns .btn:not(.primary)").click()`);
      await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent === "Open a package file").click()`);
      if (!(await waitFor(`!!document.querySelector("dialog[open] #pf-c")`))) failures.push("teacher: no open-file dialog");
      await axeScan(page, "teacher: open a package file", a11y);
      if (page.errors.length) failures.push(`teacher portfolio: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/portfolioreview` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector('main button[aria-label="Approve claim: Fractions"]')`))) failures.push("principal: no claim to review");
      if (!(await page.eval(`(document.querySelector("main").textContent).includes("Save decisions for Teacher S1")`))) failures.push("principal: no import to review");
      await axeScan(page, "principal: teachers' work review", a11y);
      if (!(await page.eval(`document.querySelector("main").textContent.includes("Teacher S1: 2 items to Blue drive")`))) failures.push("principal: offload log");
      page.close();
      state.role = "it_admin"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/devices` });
      await page.mainText();
      await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent === "Teachers' storage").click()`);
      if (!(await waitFor(`!!document.querySelector('main button[aria-label="Approve storage: Blue drive"]')`))) failures.push("IT: no storage approval");
      await axeScan(page, "it_admin: teachers' storage", a11y);
      if (page.errors.length) failures.push(`principal review: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); }
  }
  // SPORTS-01: a coach sees team pages and the MaxPreps/Hudl files; a family sees its opt-in. Both pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    try {
      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      await waitFor(`!!document.querySelector('main button[aria-label="MaxPreps & Hudl: Falcons Soccer"]')`);
      // A coach gets the Arbiter scheduling and officials links, opening in a new tab.
      const arbiter = await page.eval(`JSON.stringify([...document.querySelectorAll('main section[aria-label="Scheduling and officials"] a')].map(a => [a.textContent, a.getAttribute("href"), a.target, a.rel]))`);
      if (arbiter !== JSON.stringify([["Arbiter: sign in", "https://arbiter.io/", "_blank", "noopener noreferrer"], ["Game and event scheduling", "https://arbiter.io/products/scheduling/", "_blank", "noopener noreferrer"], ["Officials assigning", "https://arbiter.io/products/assigningsoftware/", "_blank", "noopener noreferrer"]]))
        failures.push(`coach: Arbiter links ${arbiter}`);
      await page.eval(`document.querySelector('main button[aria-label="MaxPreps & Hudl: Falcons Soccer"]').click()`);
      if (!(await waitFor(`!!document.querySelector('dialog[open] button[aria-label="MaxPreps roster file"]')`))) failures.push("coach: no MaxPreps roster file");
      const d = await page.eval(`document.querySelector("dialog[open]").textContent`);
      if (!d.includes("roster: 1 opted in, 1 not") || !d.includes("Falcons Soccer on MaxPreps")) failures.push(`coach dialog: ${d.slice(0, 200)}`);
      for (const w of ["Game film", "Connected accounts", "Results to approve", "Home opener (2026-09-05): 3–1 vs Central"]) if (!d.includes(w)) failures.push(`coach connector: ${w}`);
      if (!(await page.eval(`!!document.querySelector('dialog[open] button[aria-label="Sync now with Hudl"]')`))) failures.push("coach: no Sync now");
      await axeScan(page, "teacher: MaxPreps & Hudl", a11y);
      if (page.errors.length) failures.push(`coach sports: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "parent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`(document.querySelector("main")?.textContent || "").includes("Sharing with MaxPreps and Hudl")`))) failures.push("parent: no sharing card");
      const boxes = await page.eval(`[...document.querySelectorAll('section[aria-label="Sharing with MaxPreps and Hudl"] input[type=checkbox]')].map(b => b.checked).join()`);
      if (boxes !== "true,false") failures.push(`parent sharing: ${boxes}`);
      if (await page.eval(`!!document.querySelector('section[aria-label="MaxPreps and Hudl connectors"]')`)) failures.push("parent sees connectors");
      await axeScan(page, "parent: sharing with MaxPreps and Hudl", a11y);
      if (page.errors.length) failures.push(`parent sports: ${page.errors[0].split("\n")[0]}`);
      page.close();
      state.role = "it_admin"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/devices` });
      await page.mainText();
      await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent === "Sports connectors").click()`);
      if (!(await waitFor(`!!document.querySelector('main button[aria-label="Approve Hudl for Maple"]')`))) failures.push("IT: no connector approval");
      await axeScan(page, "it_admin: sports connectors", a11y);
      page.close();
      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector('section[aria-label="MaxPreps and Hudl connectors"]')`))) failures.push("principal: no connectors card");
      await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent === "Connect an account").click()`);
      if (!(await waitFor(`!!document.querySelector("dialog[open] #cn-k")`))) failures.push("principal: no connect dialog");
      await axeScan(page, "principal: connect an account", a11y);
      if (page.errors.length) failures.push(`principal connectors: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); }
  }
  // ATH-03: the athletic director asks for an association membership and withdraws one; the superintendent approves one
  // with evidence; the principal only reads; a teacher who isn't the director and a parent see no memberships. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && membershipSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const card = `document.querySelector('main section[aria-label="Athletic association memberships"]')`;
    // The request/decision panels replace their contents after each write.
    const markRefresh = async selector => assert.ok(await page.eval(`(() => { const el = document.querySelector(${jsLiteral(selector)}); if (!el) return false; el.dataset.stale = "1"; return true; })()`), `missing membership marker: ${selector}`);
    const waitRefresh = async (selector, action) => assert.ok(await waitFor(`(() => { const el = document.querySelector(${jsLiteral(selector)}); return Boolean(el && !el.dataset.stale); })()`), `memberships not refreshed after ${action}`);
    const requestMarker = "#am-ref", approveMarker = 'section[aria-label="School association memberships"] div[aria-live="polite"] > ul';
    const confirm = (label, text) => page.callFunction(`function (label, text) { const i = [...document.querySelectorAll("input")].find(el => el.getAttribute("aria-label") === label); i.value = text; i.form.querySelector("button[type=submit]").click(); }`, label, text);
    ath03 = true; membershipSent = [];
    try {
      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Texas Private Schools Association")`))) failures.push("athletic director: no memberships card");
      const t = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["University Interscholastic League", "Waiting for approval", "4A", "Falcons Soccer", "Active", "Approved", "Board minutes 42", "Ask for a membership", "Sports it covers", "Ask for approval"])
        if (!t.includes(w)) failures.push(`athletic director memberships: "${w}" is missing`);
      if (await page.eval(`!!${card}?.querySelector('button[aria-label^="Approve"]')`)) failures.push("athletic director: sees Approve");
      await axeScan(page, "athletic director: association memberships", a11y);
      await markRefresh(requestMarker);
      await page.eval(`(() => { for (const [id, v] of [["am-ref", "us-tx-uil"], ["am-name", "University Interscholastic League"], ["am-from", "2026-08-01"], ["am-to", "2027-06-30"]]) document.getElementById(id).value = v;
        ${card}.querySelector("fieldset input[type=checkbox]").checked = true; ${card}.querySelector("form button[type=submit]").click(); })()`);
      await sentCount(1);
      assert.ok(membershipSent.length >= 1, "Missing request: request membership");
      await waitRefresh(requestMarker, "request membership");
      if (JSON.stringify(membershipSent[0]) !== JSON.stringify({ path: "/api/athletics/association-memberships", schoolId: "s1", associationRef: "us-tx-uil", associationName: "University Interscholastic League",
        activityScope: ["a1"], effectiveFrom: "2026-08-01", effectiveTo: "2027-06-30" })) failures.push(`athletic director request: ${JSON.stringify(membershipSent[0])}`);
      await waitFor(`!!document.querySelector('button[aria-label="Withdraw: Texas Private Schools Association"]')`);
      await page.eval(`document.querySelector('button[aria-label="Withdraw: Texas Private Schools Association"]').click()`);
      await waitFor(`!!document.querySelector('input[aria-label="Why withdraw this membership?"]')`);
      await markRefresh(requestMarker);
      await confirm("Why withdraw this membership?", "School left the association");
      await sentCount(2);
      assert.ok(membershipSent.length >= 2, "Missing request: withdraw membership");
      await waitRefresh(requestMarker, "withdraw membership");
      if (JSON.stringify(membershipSent[1]) !== JSON.stringify({ path: "/api/athletics/association-memberships/am2/withdraw", reason: "School left the association" })) failures.push(`athletic director withdraw: ${JSON.stringify(membershipSent[1])}`);
      if (page.errors.length) failures.push(`athletic director memberships: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "superintendent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
      await page.mainText();
      const district = `document.querySelector('main section[aria-label="School association memberships"]')`;
      if (!(await waitFor(`(${district}?.innerText || "").includes("Board minutes 42")`))) failures.push("superintendent: no school association memberships card");
      const d = await page.eval(`${district}?.innerText || ""`);
      for (const w of ["School association memberships", "University Interscholastic League", "Waiting for approval", "Falcons Soccer", "Board minutes 42"]) if (!d.includes(w)) failures.push(`superintendent memberships: "${w}" is missing`);
      if (await page.eval(`!!document.querySelector('button[aria-label="Approve: Texas Private Schools Association"]')`)) failures.push("superintendent: Approve on an active membership");
      if (await page.eval(`!!${district}?.querySelector("#am-ref")`)) failures.push("superintendent: sees the request form");
      await axeScan(page, "superintendent: school association memberships", a11y);
      await page.eval(`document.querySelector('button[aria-label="Approve: University Interscholastic League"]').click()`);
      await waitFor(`!!document.querySelector('input[aria-label="Approval evidence (board minutes, letter or rule)"]')`);
      await markRefresh(approveMarker);
      await confirm("Approval evidence (board minutes, letter or rule)", "Board minutes 43");
      await sentCount(3);
      assert.ok(membershipSent.length >= 3, "Missing request: approve membership");
      await waitRefresh(approveMarker, "approve membership");
      if (JSON.stringify(membershipSent[2]) !== JSON.stringify({ path: "/api/athletics/association-memberships/am1/approve", approvalEvidence: "Board minutes 43" })) failures.push(`superintendent approve: ${JSON.stringify(membershipSent[2])}`);
      if (page.errors.length) failures.push(`superintendent memberships: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Board minutes 42")`))) failures.push("principal: no memberships card");
      if (await page.eval(`!!${card}?.querySelector("button, form")`)) failures.push("principal: can change memberships");
      await axeScan(page, "principal: association memberships", a11y);
      page.close();

      // Refused by the API, so no card: a parent, and a teacher who isn't the athletic director.
      for (const [role, director] of [["parent", true], ["teacher", false]]) {
        ath03 = director; state.role = role; page = await Page.open(chrome.port);
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
        await page.mainText();
        await new Promise(r => setTimeout(r, 500));
        if (await page.eval(`!!${card} || (document.querySelector("main")?.innerText || "").includes("association membership")`)) failures.push(`${role}${director ? "" : " (not the director)"}: sees association memberships`);
        page.close();
      }
    } finally { page?.close(); ath03 = false; }
  }
  // ATH-04: the athletic director places a team and withdraws a placement; the superintendent records a grouping,
  // retires one and approves a placement; the principal only reads; a parent and a teacher who isn't the director see nothing. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && placementSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const card = `document.querySelector('main section[aria-label="Conferences and leagues"]')`;
    const confirm = confirmJs;
    ath03 = true; ath04 = true; placementSent = [];
    try {
      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Vote of 3 May")`))) failures.push("athletic director: no conferences and leagues card");
      const t = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["Falcons Soccer · District 12-4A (District)", "Waiting for approval", "University Interscholastic League", "Association alignment: UIL letter 7", "Active", "Place a team", "Ask for approval"])
        if (!t.includes(w)) failures.push(`athletic director placements: "${w}" is missing`);
      if (await page.eval(`!!${card}?.querySelector('button[aria-label^="Approve"]')`)) failures.push("athletic director: sees Approve on a placement");
      await axeScan(page, "athletic director: conferences and leagues", a11y);
      await page.eval(`(() => { for (const [id, v] of [["cp-from", "2026-08-01"], ["cp-to", "2027-06-30"], ["cp-evidence", "UIL alignment 2026"]]) document.getElementById(id).value = v;
        const form = document.getElementById("cp-evidence").form; window.__ath04PreviousPlacementForm = form; form.querySelector("button[type=submit]").click(); })()`);
      await sentCount(1);
      if (JSON.stringify(placementSent[0]) !== JSON.stringify({ path: "/api/athletics/competition-placements", schoolId: "s1", groupingId: "g1", activityId: "a1",
        effectiveFrom: "2026-08-01", effectiveTo: "2027-06-30", basis: "alignment", basisEvidence: "UIL alignment 2026" })) failures.push(`athletic director placement: ${JSON.stringify(placementSent[0])}`);
      // The POST is captured before its refresh replaces the old list and form.
      if (!(await waitFor(`!window.__ath04PreviousPlacementForm.isConnected && !!${card}?.querySelectorAll('button[aria-label="Withdraw: Falcons Soccer in District 12-4A"]')[1]`))) throw new Error("athletic director: placement list did not reload after request");
      await page.eval(`${card}.querySelectorAll('button[aria-label="Withdraw: Falcons Soccer in District 12-4A"]')[1].click()`);
      if (!(await waitFor(`!!document.querySelector('input[aria-label="Why withdraw this placement?"]')`))) throw new Error("athletic director: withdraw reason form did not appear");
      await page.eval(confirm("Why withdraw this placement?", "Moved up a division"));
      await sentCount(2);
      if (JSON.stringify(placementSent[1]) !== JSON.stringify({ path: "/api/athletics/competition-placements/p2/withdraw", reason: "Moved up a division" })) failures.push(`athletic director placement withdraw: ${JSON.stringify(placementSent[1])}`);
      if (page.errors.length) failures.push(`athletic director placements: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "superintendent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Vote of 3 May")`))) failures.push("superintendent: no conferences and leagues card");
      await page.eval(`(() => { const i = document.getElementById("cg-ref"); i.value = "us-tx-uil"; i.parentNode.querySelector("button").click(); })()`);
      if (!(await waitFor(`(${card}?.innerText || "").includes("UIL alignment 2026")`))) failures.push("superintendent: groupings don't load");
      const d = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["District 12-4A (District)", "Falcons Soccer (Maple)", "A team can be in only one of these at a time", "Record a grouping", "Team placements", "Waiting for approval"])
        if (!d.includes(w)) failures.push(`superintendent groupings: "${w}" is missing`);
      if (await page.eval(`!!${card}?.querySelector("#cp-evidence")`)) failures.push("superintendent: sees the placement request form");
      await axeScan(page, "superintendent: conferences and leagues", a11y);
      await page.eval(`(() => { for (const [id, v] of [["cg-name", "District 13-4A"], ["cg-from", "2026-08-01"], ["cg-to", "2027-06-30"], ["cg-evidence", "UIL alignment 2026"]]) document.getElementById(id).value = v;
        document.getElementById("cg-type").value = "district"; ${card}.querySelector("fieldset input[type=checkbox]").checked = true; document.getElementById("cg-name").form.querySelector("button[type=submit]").click(); })()`);
      await sentCount(3);
      if (JSON.stringify(placementSent[2]) !== JSON.stringify({ path: "/api/athletics/competition-groupings", associationRef: "us-tx-uil", groupingType: "district", name: "District 13-4A",
        activityScope: ["a1"], exclusive: true, effectiveFrom: "2026-08-01", effectiveTo: "2027-06-30", recognitionEvidence: "UIL alignment 2026" })) failures.push(`superintendent grouping: ${JSON.stringify(placementSent[2])}`);
      await waitFor(`!!document.querySelector('button[aria-label="Retire: District 12-4A"]')`);
      await page.eval(`document.querySelector('button[aria-label="Retire: District 12-4A"]').click()`);
      await waitFor(`!!document.querySelector('input[aria-label="Why retire this grouping?"]')`);
      await page.eval(confirm("Why retire this grouping?", "Realigned for 2027"));
      await sentCount(4);
      if (JSON.stringify(placementSent[3]) !== JSON.stringify({ path: "/api/athletics/competition-groupings/g1/retire", reason: "Realigned for 2027" })) failures.push(`superintendent retire: ${JSON.stringify(placementSent[3])}`);
      await waitFor(`!!document.querySelector('button[aria-label="Approve: Falcons Soccer in District 12-4A"]')`);
      await page.eval(`document.querySelector('button[aria-label="Approve: Falcons Soccer in District 12-4A"]').click()`);
      await sentCount(5);
      if (JSON.stringify(placementSent[4]) !== JSON.stringify({ path: "/api/athletics/competition-placements/p1/approve" })) failures.push(`superintendent approve: ${JSON.stringify(placementSent[4])}`);
      if (page.errors.length) failures.push(`superintendent placements: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Vote of 3 May")`))) failures.push("principal: no conferences and leagues card");
      if (await page.eval(`!!${card}?.querySelector("button, form")`)) failures.push("principal: can change placements");
      await axeScan(page, "principal: conferences and leagues", a11y);
      page.close();

      // Refused by the API, so no card: a parent, and a teacher who isn't the athletic director.
      for (const [role, director] of [["parent", true], ["teacher", false]]) {
        ath03 = director; state.role = role; page = await Page.open(chrome.port);
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
        await page.mainText();
        await new Promise(r => setTimeout(r, 500));
        if (await page.eval(`!!${card}`)) failures.push(`${role}${director ? "" : " (not the director)"}: sees conferences and leagues`);
        page.close();
      }
    } finally { page?.close(); ath03 = false; ath04 = false; }
  }
  // ATH-05: the athletic director proposes a rule change and withdraws one; the superintendent records an edition, retires one
  // and approves a change; the principal only reads; a parent and a teacher who isn't the director see nothing. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && rulebookSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const card = `document.querySelector('main section[aria-label="Sport rulebooks"]')`;
    // A recorded POST precedes the panel reload. The old controls still match until replaceChildren runs.
    const confirm = confirmJs;
    ath03 = true; ath05 = true; rulebookSent = [];
    try {
      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Heat policy")`))) failures.push("athletic director: no rulebooks card");
      const t = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["Soccer Rules (2026 edition)", "us-tx-uil", "2026-27", "Publisher's copy", "Rule 4-2: Shin guards optional in practice", "Waiting for approval", "Propose a local change"])
        if (!t.includes(w)) failures.push(`athletic director rulebooks: "${w}" is missing`);
      if (await page.eval(`!!${card}?.querySelector('button[aria-label^="Approve"], button[aria-label^="Retire"], #rb-ref')`)) failures.push("athletic director: sees a superintendent control on rulebooks");
      await axeScan(page, "athletic director: sport rulebooks", a11y);
      await page.eval(`(() => { window.previousRuleAction = document.querySelector('button[aria-label="Withdraw: Rule 4-2 in Soccer Rules (2026 edition)"]'); })()`);
      await page.eval(`(() => { for (const [id, v] of [["rm-rb1-section", "Rule 7-1"], ["rm-rb1-summary", "Two water breaks per half"], ["rm-rb1-why", "Heat policy"]]) document.getElementById(id).value = v;
        document.getElementById("rm-rb1-section").form.querySelector("button[type=submit]").click(); })()`);
      await sentCount(1);
      if (JSON.stringify(rulebookSent[0]) !== JSON.stringify({ path: "/api/athletics/rule-modifications", rulebookId: "rb1", sectionRef: "Rule 7-1", summary: "Two water breaks per half", rationale: "Heat policy" }))
        failures.push(`athletic director rule change: ${JSON.stringify(rulebookSent[0])}`);
      assert.ok(await waitFor(`window.previousRuleAction && !window.previousRuleAction.isConnected && !!document.querySelector('button[aria-label="Withdraw: Rule 4-2 in Soccer Rules (2026 edition)"]')`),
        "Expected a fresh Withdraw control after the rulebooks reload");
      await page.eval(`document.querySelector('button[aria-label="Withdraw: Rule 4-2 in Soccer Rules (2026 edition)"]').click()`);
      await waitFor(`!!document.querySelector('input[aria-label="Why withdraw this change?"]')`);
      await page.eval(confirm("Why withdraw this change?", "No longer needed"));
      await sentCount(2);
      if (JSON.stringify(rulebookSent[1]) !== JSON.stringify({ path: "/api/athletics/rule-modifications/rm1/withdraw", reason: "No longer needed" })) failures.push(`athletic director rule withdraw: ${JSON.stringify(rulebookSent[1])}`);
      if (page.errors.length) failures.push(`athletic director rulebooks: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "superintendent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Heat policy")`))) failures.push("superintendent: no rulebooks card");
      const d = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["Sport rulebooks", "Falcons Soccer (Maple)", "Record a rulebook edition", "Waiting for approval"]) if (!d.includes(w)) failures.push(`superintendent rulebooks: "${w}" is missing`);
      await axeScan(page, "superintendent: sport rulebooks", a11y);
      await page.eval(`(() => { window.previousRuleAction = document.querySelector('button[aria-label="Approve: Rule 4-2 in Soccer Rules (2026 edition)"]'); })()`);
      await page.eval(`(() => { for (const [id, v] of [["rb-ref", "us-tx-uil"], ["rb-season", "2027-28"], ["rb-title", "Soccer Rules"], ["rb-edition", "2027 edition"], ["rb-from", "2027-08-01"], ["rb-to", "2028-06-30"]])
        document.getElementById(id).value = v; document.getElementById("rb-ref").form.querySelector("button[type=submit]").click(); })()`);
      await sentCount(3);
      if (JSON.stringify(rulebookSent[2]) !== JSON.stringify({ path: "/api/athletics/rulebooks", activityId: "a1", associationRef: "us-tx-uil", seasonLabel: "2027-28", effectiveFrom: "2027-08-01",
        effectiveTo: "2028-06-30", title: "Soccer Rules", editionLabel: "2027 edition" })) failures.push(`superintendent rulebook: ${JSON.stringify(rulebookSent[2])}`);
      assert.ok(await waitFor(`window.previousRuleAction && !window.previousRuleAction.isConnected && !!document.querySelector('button[aria-label="Approve: Rule 4-2 in Soccer Rules (2026 edition)"]')`),
        "Expected a fresh Approve control after the rulebooks reload");
      await page.eval(`(() => { window.previousRuleAction = document.querySelector('button[aria-label="Retire: Soccer Rules (2026 edition)"]'); })()`);
      await page.eval(`document.querySelector('button[aria-label="Approve: Rule 4-2 in Soccer Rules (2026 edition)"]').click()`);
      await sentCount(4);
      if (JSON.stringify(rulebookSent[3]) !== JSON.stringify({ path: "/api/athletics/rule-modifications/rm1/approve" })) failures.push(`superintendent rule approve: ${JSON.stringify(rulebookSent[3])}`);
      assert.ok(await waitFor(`window.previousRuleAction && !window.previousRuleAction.isConnected && !!document.querySelector('button[aria-label="Retire: Soccer Rules (2026 edition)"]')`),
        "Expected a fresh Retire control after the rulebooks reload");
      await page.eval(`document.querySelector('button[aria-label="Retire: Soccer Rules (2026 edition)"]').click()`);
      await waitFor(`!!document.querySelector('input[aria-label="Why retire this rulebook?"]')`);
      await page.eval(confirm("Why retire this rulebook?", "New edition published"));
      await sentCount(5);
      if (JSON.stringify(rulebookSent[4]) !== JSON.stringify({ path: "/api/athletics/rulebooks/rb1/retire", reason: "New edition published" })) failures.push(`superintendent rulebook retire: ${JSON.stringify(rulebookSent[4])}`);
      if (page.errors.length) failures.push(`superintendent rulebooks: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Heat policy")`))) failures.push("principal: no rulebooks card");
      if (await page.eval(`!!${card}?.querySelector("button, form")`)) failures.push("principal: can change rulebooks");
      await axeScan(page, "principal: sport rulebooks", a11y);
      page.close();

      for (const [role, director] of [["parent", true], ["teacher", false]]) {
        ath03 = director; state.role = role; page = await Page.open(chrome.port);
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
        await page.mainText();
        await new Promise(r => setTimeout(r, 500));
        if (await page.eval(`!!${card}`)) failures.push(`${role}${director ? "" : " (not the director)"}: sees sport rulebooks`);
        page.close();
      }
    } finally { page?.close(); ath03 = false; ath05 = false; }
  }
  // ATH-08: the athletic director asks for an official on a game and withdraws one; the superintendent records an official,
  // retires one and approves a request; the principal only reads; a parent and a teacher who isn't the director see nothing. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && officialSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const card = `document.querySelector('main section[aria-label="Sports officials"]')`;
    const confirm = confirmJs;
    ath03 = true; ath08 = true; officialSent = [];
    try {
      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Pat Official as Referee")`))) failures.push("athletic director: no officials card");
      const t = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["Friday Night Football", "Waiting for approval", "Registration R-100", "Ask for an official", "Ask for approval"]) if (!t.includes(w)) failures.push(`athletic director officials: "${w}" is missing`);
      if (await page.eval(`!!${card}?.querySelector('button[aria-label^="Approve"], button[aria-label^="Retire"], #of-ref')`)) failures.push("athletic director: sees a superintendent control on officials");
      await axeScan(page, "athletic director: sports officials", a11y);
      // The view can redraw during the scan, leaving the card without its request form for a moment.
      await waitFor(`!!document.getElementById("oa-role")`);
      await page.eval(`document.getElementById("oa-role").value = "umpire"; document.getElementById("oa-role").form.querySelector("button[type=submit]").click()`);
      await sentCount(1);
      if (JSON.stringify(officialSent[0]) !== JSON.stringify({ path: "/api/athletics/official-assignments", contestId: "e1", officialId: "o1", role: "umpire" })) failures.push(`athletic director official request: ${JSON.stringify(officialSent[0])}`);
      await waitFor(`!!document.querySelector('button[aria-label="Withdraw: Pat Official as Referee"]')`);
      await page.eval(`document.querySelector('button[aria-label="Withdraw: Pat Official as Referee"]').click()`);
      await waitFor(`!!document.querySelector('input[aria-label="Why withdraw this official?"]')`);
      await page.eval(confirm("Why withdraw this official?", "Game moved"));
      await sentCount(2);
      if (JSON.stringify(officialSent[1]) !== JSON.stringify({ path: "/api/athletics/official-assignments/oa1/withdraw", reason: "Game moved" })) failures.push(`athletic director official withdraw: ${JSON.stringify(officialSent[1])}`);
      if (page.errors.length) failures.push(`athletic director officials: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "superintendent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Pat Official as Referee")`))) failures.push("superintendent: no officials card");
      const d = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["Pat Official (R-100)", "Evidence: UIL registry", "Falcons Soccer (Maple)", "Record an official", "Game officials"]) if (!d.includes(w)) failures.push(`superintendent officials: "${w}" is missing`);
      if (await page.eval(`!!${card}?.querySelector("#oa-official")`)) failures.push("superintendent: sees the official request form");
      await axeScan(page, "superintendent: sports officials", a11y);
      await page.eval(`(() => { for (const [id, v] of [["of-ref", "us-tx-uil"], ["of-reg", "R-200"], ["of-name", "Sam Official"], ["of-from", "2026-01-01"], ["of-to", "2027-12-31"], ["of-evidence", "UIL registry"]])
        document.getElementById(id).value = v; ${card}.querySelector("fieldset input[type=checkbox]").checked = true; document.getElementById("of-ref").form.querySelector("button[type=submit]").click(); })()`);
      await sentCount(3);
      if (JSON.stringify(officialSent[2]) !== JSON.stringify({ path: "/api/athletics/officials", associationRef: "us-tx-uil", registrationRef: "R-200", displayName: "Sam Official", activityScope: ["a1"],
        certifiedFrom: "2026-01-01", certifiedTo: "2027-12-31", certificationEvidence: "UIL registry" })) failures.push(`superintendent official: ${JSON.stringify(officialSent[2])}`);
      await waitFor(`!!document.querySelector('button[aria-label="Approve: Pat Official as Referee"]')`);
      await page.eval(`document.querySelector('button[aria-label="Approve: Pat Official as Referee"]').click()`);
      await sentCount(4);
      if (JSON.stringify(officialSent[3]) !== JSON.stringify({ path: "/api/athletics/official-assignments/oa1/approve" })) failures.push(`superintendent official approve: ${JSON.stringify(officialSent[3])}`);
      await waitFor(`!!document.querySelector('button[aria-label="Retire: Pat Official"]')`);
      await page.eval(`document.querySelector('button[aria-label="Retire: Pat Official"]').click()`);
      await waitFor(`!!document.querySelector('input[aria-label="Why retire this official?"]')`);
      await page.eval(confirm("Why retire this official?", "Certification lapsed"));
      await sentCount(5);
      if (JSON.stringify(officialSent[4]) !== JSON.stringify({ path: "/api/athletics/officials/o1/retire", reason: "Certification lapsed" })) failures.push(`superintendent official retire: ${JSON.stringify(officialSent[4])}`);
      if (page.errors.length) failures.push(`superintendent officials: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Pat Official as Referee")`))) failures.push("principal: no officials card");
      if (await page.eval(`!!${card}?.querySelector("button, form")`)) failures.push("principal: can change officials");
      await axeScan(page, "principal: sports officials", a11y);
      page.close();

      for (const [role, director] of [["parent", true], ["teacher", false]]) {
        ath03 = director; state.role = role; page = await Page.open(chrome.port);
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
        await page.mainText();
        await new Promise(r => setTimeout(r, 500));
        if (await page.eval(`!!${card}`)) failures.push(`${role}${director ? "" : " (not the director)"}: sees sports officials`);
        page.close();
      }
    } finally { page?.close(); ath03 = false; ath08 = false; }
  }
  // ATH-09: the principal registers a team (with its conference placement) and withdraws a registration; the superintendent
  // approves one with evidence; a parent and a teacher who isn't the director see nothing. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && teamRegSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const card = `document.querySelector('main section[aria-label="Team registrations"]')`;
    const confirm = confirmJs;
    ath03 = true; ath04 = true; ath09 = true; teamRegSent = [];
    try {
      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector("#tr-placement option[value=p2]")`))) failures.push("principal: no team registration form with the team's placement");
      const t = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["Falcons Soccer, Varsity", "Waiting for approval", "us-tx-uil", "Register a team", "Ask for approval"]) if (!t.includes(w)) failures.push(`principal team registrations: "${w}" is missing`);
      if (await page.eval(`!!${card}?.querySelector('button[aria-label^="Approve"]')`)) failures.push("principal: sees Approve on a team registration");
      await axeScan(page, "principal: team registrations", a11y);
      await page.eval(`(() => { for (const [id, v] of [["tr-from", "2026-08-01"], ["tr-to", "2027-06-30"], ["tr-placement", "p2"], ["tr-level", "junior_varsity"]]) document.getElementById(id).value = v;
        document.getElementById("tr-from").form.querySelector("button[type=submit]").click(); })()`);
      await sentCount(1);
      if (JSON.stringify(teamRegSent[0]) !== JSON.stringify({ path: "/api/athletics/team-registrations", activityId: "a1", associationRef: "us-tx-uil", membershipId: "am1", placementId: "p2",
        level: "junior_varsity", effectiveFrom: "2026-08-01", effectiveTo: "2027-06-30" })) failures.push(`principal team registration: ${JSON.stringify(teamRegSent[0])}`);
      await waitFor(`!!document.querySelector('button[aria-label="Withdraw: Falcons Soccer, Varsity"]')`);
      await page.eval(`document.querySelector('button[aria-label="Withdraw: Falcons Soccer, Varsity"]').click()`);
      await waitFor(`!!document.querySelector('input[aria-label="Why withdraw this registration?"]')`);
      await page.eval(confirm("Why withdraw this registration?", "Team folded"));
      await sentCount(2);
      if (JSON.stringify(teamRegSent[1]) !== JSON.stringify({ path: "/api/athletics/team-registrations/tr1/withdraw", reason: "Team folded" })) failures.push(`principal team registration withdraw: ${JSON.stringify(teamRegSent[1])}`);
      if (page.errors.length) failures.push(`principal team registrations: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "superintendent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Falcons Soccer (Maple), Varsity")`))) failures.push("superintendent: no team registrations card");
      if (await page.eval(`!!${card}?.querySelector("#tr-team")`)) failures.push("superintendent: sees the team registration form");
      await axeScan(page, "superintendent: team registrations", a11y);
      await page.eval(`document.querySelector('button[aria-label="Approve: Falcons Soccer (Maple), Varsity"]').click()`);
      await waitFor(`!!document.querySelector('input[aria-label="Approval evidence (association confirmation)"]')`);
      await page.eval(confirm("Approval evidence (association confirmation)", "UIL confirmation 55"));
      await sentCount(3);
      if (JSON.stringify(teamRegSent[2]) !== JSON.stringify({ path: "/api/athletics/team-registrations/tr1/approve", approvalEvidence: "UIL confirmation 55" })) failures.push(`superintendent team registration approve: ${JSON.stringify(teamRegSent[2])}`);
      if (page.errors.length) failures.push(`superintendent team registrations: ${page.errors[0].split("\n")[0]}`);
      page.close();

      for (const [role, director] of [["parent", true], ["teacher", false]]) {
        ath03 = director; state.role = role; page = await Page.open(chrome.port);
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
        await page.mainText();
        await new Promise(r => setTimeout(r, 500));
        if (await page.eval(`!!${card}`)) failures.push(`${role}${director ? "" : " (not the director)"}: sees team registrations`);
        page.close();
      }
    } finally { page?.close(); ath03 = false; ath04 = false; ath09 = false; }
  }
  // ATH-10: the athletic director schedules a game and corrects a score; the superintendent verifies a reported score and
  // cancels a game; a parent and a teacher who isn't the director see nothing. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && contestSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const card = `document.querySelector('main section[aria-label="Games and results"]')`;
    const confirm = confirmJs;
    ath03 = true; ath10 = true; contestSent = [];
    try {
      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Falcons Soccer vs Hawks")`))) failures.push("athletic director: no games card");
      const t = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["3–1 · Final", "Reported", "Conference", "Correct the score", "Schedule a game"]) if (!t.includes(w)) failures.push(`athletic director games: "${w}" is missing`);
      if (await page.eval(`!!${card}?.querySelector('button[aria-label^="Verify"]')`)) failures.push("athletic director: sees Verify");
      await axeScan(page, "athletic director: games and results", a11y);
      await page.eval(`(() => { document.getElementById("ct-opponent").value = "Owls"; document.getElementById("ct-kind").value = "scrimmage"; document.getElementById("ct-opponent").form.querySelector("button[type=submit]").click(); })()`);
      await sentCount(1);
      if (JSON.stringify(contestSent[0]) !== JSON.stringify({ path: "/api/athletics/contests", eventId: "e1", hostRegistrationId: "tr1", opponentName: "Owls", contestKind: "scrimmage" })) failures.push(`athletic director schedule: ${JSON.stringify(contestSent[0])}`);
      await waitFor(`!!document.getElementById("cr-c1-home")`);
      await page.eval(`(() => { for (const [id, v] of [["cr-c1-home", "4"], ["cr-c1-away", "1"], ["cr-c1-reason", "Late goal missed"]]) document.getElementById(id).value = v; document.getElementById("cr-c1-home").form.querySelector("button[type=submit]").click(); })()`);
      await sentCount(2);
      if (JSON.stringify(contestSent[1]) !== JSON.stringify({ path: "/api/athletics/contest-results/r1/correct", homeScore: 4, awayScore: 1, outcome: "final", reason: "Late goal missed" })) failures.push(`athletic director correct: ${JSON.stringify(contestSent[1])}`);
      if (page.errors.length) failures.push(`athletic director games: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "superintendent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Falcons Soccer (Maple) vs Hawks")`))) failures.push("superintendent: no games card");
      if (await page.eval(`!!${card}?.querySelector("#ct-event, #cr-c1-home")`)) failures.push("superintendent: sees a school's game forms");
      await axeScan(page, "superintendent: games and results", a11y);
      await page.eval(`document.querySelector('button[aria-label="Verify: Falcons Soccer (Maple) vs Hawks"]').click()`);
      await waitFor(`!!document.querySelector('input[aria-label="Verification evidence (official scorebook or report)"]')`);
      // Verification reloads the games panel asynchronously. Mark the old cancel button
      // so the next action cannot open a form on a panel about to be replaced.
      await page.eval(`document.querySelector('button[aria-label="Cancel game: Falcons Soccer (Maple) vs Hawks"]').dataset.beforeVerify = "true"`);
      await page.eval(confirm("Verification evidence (official scorebook or report)", "Official scorebook"));
      await sentCount(3);
      if (JSON.stringify(contestSent[2]) !== JSON.stringify({ path: "/api/athletics/contest-results/r1/verify", verificationEvidence: "Official scorebook" })) failures.push(`superintendent verify: ${JSON.stringify(contestSent[2])}`);
      assert.ok(await waitFor(`!!document.querySelector('button[aria-label="Cancel game: Falcons Soccer (Maple) vs Hawks"]:not([data-before-verify])')`), "games panel did not reload after verification");
      await page.eval(`document.querySelector('button[aria-label="Cancel game: Falcons Soccer (Maple) vs Hawks"]').click()`);
      assert.ok(await waitFor(`!!document.querySelector('input[aria-label="Why cancel this game?"]')`), "cancel reason form did not open");
      await page.eval(confirm("Why cancel this game?", "Field flooded"));
      await sentCount(4);
      if (JSON.stringify(contestSent[3]) !== JSON.stringify({ path: "/api/athletics/contests/c1/cancel", reason: "Field flooded" })) failures.push(`superintendent cancel: ${JSON.stringify(contestSent[3])}`);
      if (page.errors.length) failures.push(`superintendent games: ${page.errors[0].split("\n")[0]}`);
      page.close();

      for (const [role, director] of [["parent", true], ["teacher", false]]) {
        ath03 = director; state.role = role; page = await Page.open(chrome.port);
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
        await page.mainText();
        await new Promise(r => setTimeout(r, 500));
        if (await page.eval(`!!${card}`)) failures.push(`${role}${director ? "" : " (not the director)"}: sees games and results`);
        page.close();
      }
    } finally { page?.close(); ath03 = false; ath10 = false; }
  }
  // ATH-14 part B: the athletic director posts a challenge (with only the contact they chose), withdraws one with a reason code,
  // accepts another district's challenge with a date, schedules an agreed game, reads the other team's roster (name and
  // eligible, as words) and shares their own; the superintendent turns the exchange and eligibility sharing on and
  // approves a game; the principal only reads; a coach (a teacher who isn't the director) and a parent see nothing.
  // Slice 2: on a scheduled game the host marks it overseen by an association and sends the roster; the other side
  // sees no Mark, only the send. Slice 3: the host marks it a playoff game (playoff true) and both sides read the officials
  // the association assigned, told the association assigns them; the other side sees no playoff checkbox. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && xdSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const card = `document.querySelector('main section[aria-label="Games with other districts"]')`;
    // Each successful write asynchronously replaces the panel's children
    // (or the whole district setup card). Existing controls aren't proof of completion.
    const markRefresh = async selector => assert.ok(await page.eval(`(() => { const el = document.querySelector(${jsLiteral(selector)}); if (!el) return false; el.dataset.stale = "1"; return true; })()`), `missing refresh marker: ${selector}`);
    const waitRefresh = async (selector, action) => assert.ok(await waitFor(`(() => { const el = document.querySelector(${jsLiteral(selector)}); return Boolean(el && !el.dataset.stale); })()`), `games panel not refreshed after ${action}`);
    const directorMarker = "#xd-reg", setupMarker = "#xd-days";
    const approveMarker = 'button[aria-label="Approve: Falcons Soccer with Lakeside High (Lakeside)"]';
    const pickCode = (label, value) => `(() => { const s = document.querySelector(${jsLiteral(`select[aria-label="${label}"]`)}); s.value = ${jsLiteral(value)}; s.form.querySelector("button[type=submit]").click(); })()`;
    ath03 = true; ath14b = true; xdSent = [];
    try {
      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Lakeside High (Lakeside), Soccer")`))) failures.push("athletic director: no games with other districts card");
      const t = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["Our open challenges", "Falcons Soccer, Varsity, Girls", "ad@maple.test", "Post an open challenge", "Challenges from other districts", "555-0100",
        "Falcons Soccer with Lakeside High (Lakeside)", "ad@lake.test", "Share my work email"]) if (!t.includes(w)) failures.push(`athletic director games with other districts: "${w}" is missing`);
      if (await page.eval(`!!${card}?.querySelector('button[aria-label^="Approve"]')`)) failures.push("athletic director: sees Approve on a game");
      await axeScan(page, "athletic director: games with other districts", a11y);
      await markRefresh(directorMarker);
      await page.eval(`(() => { for (const [id, v] of [["xd-from", "2099-03-01"], ["xd-to", "2099-03-31"], ["xd-home", "away"], ["xd-gender", "boys"], ["xd-phone", "512-555-0101"]]) document.getElementById(id).value = v;
        document.getElementById("xd-email").checked = false; document.getElementById("xd-from").form.querySelector("button[type=submit]").click(); })()`);
      await sentCount(1);
      assert.ok(xdSent.length >= 1, "Missing request: post challenge");
      await waitRefresh(directorMarker, "post challenge");
      if (JSON.stringify(xdSent[0]) !== JSON.stringify({ path: "/api/athletics/challenges", registrationId: "tr2", genderDivision: "boys", windowFrom: "2099-03-01", windowTo: "2099-03-31",
        homeAway: "away", shareEmail: false, phone: "512-555-0101" })) failures.push(`athletic director post challenge: ${JSON.stringify(xdSent[0])}`);
      await waitFor(`!!document.querySelector('button[aria-label="Withdraw: Falcons Soccer, Varsity, Girls"]')`);
      await page.eval(`document.querySelector('button[aria-label="Withdraw: Falcons Soccer, Varsity, Girls"]').click()`);
      await waitFor(`!!document.querySelector('select[aria-label="Why withdraw this challenge?"]')`);
      await axeScan(page, "athletic director: withdraw a challenge", a11y);
      await markRefresh(directorMarker);
      await page.eval(pickCode("Why withdraw this challenge?", "posted_in_error"));
      await sentCount(2);
      assert.ok(xdSent.length >= 2, "Missing request: withdraw challenge");
      await waitRefresh(directorMarker, "withdraw challenge");
      if (JSON.stringify(xdSent[1]) !== JSON.stringify({ path: "/api/athletics/challenges/ch1/withdraw", reasonCode: "posted_in_error" })) failures.push(`athletic director withdraw: ${JSON.stringify(xdSent[1])}`);
      if (!(await waitFor(`!!document.querySelector('button[aria-label="Accept: Lakeside High (Lakeside), Soccer"]')`)))
        failures.push(`athletic director: no Accept on the board after withdrawing; the card reads: ${JSON.stringify((await page.eval(`${card}?.innerText || "no card"`)).slice(0, 600))}`);
      await page.eval(`document.querySelector('button[aria-label="Accept: Lakeside High (Lakeside), Soccer"]')?.click()`);
      await waitFor(`!!document.getElementById("xa-cb1-at")`);
      await axeScan(page, "athletic director: accept a challenge", a11y);
      await markRefresh(directorMarker);
      await page.eval(`(() => { if (!document.getElementById("xa-cb1-at")) return; document.getElementById("xa-cb1-at").value = "2099-02-06T17:30"; document.getElementById("xa-cb1-host").value = "them";
        document.getElementById("xa-cb1-at").form.querySelector("button[type=submit]").click(); })()`);
      await sentCount(3);
      assert.ok(xdSent.length >= 3, "Missing request: accept challenge");
      await waitRefresh(directorMarker, "accept challenge");
      const expectedAt = await page.eval(`new Date("2099-02-06T17:30").toISOString()`);
      if (JSON.stringify(xdSent[2]) !== JSON.stringify({ path: "/api/athletics/challenge-board/cb1/accept", registrationId: "tr2", startsAt: expectedAt, weHost: false, shareEmail: true }))
        failures.push(`athletic director accept: ${JSON.stringify(xdSent[2])}`);
      await waitFor(`!!document.querySelector('button[aria-label="Schedule: Falcons Soccer with Lakeside High (Lakeside)"]')`);
      await page.eval(`document.querySelector('button[aria-label="Schedule: Falcons Soccer with Lakeside High (Lakeside)"]')?.click()`);
      await waitFor(`!!document.getElementById("xs-xg1-event")`);
      await markRefresh(directorMarker);
      await page.eval(`document.getElementById("xs-xg1-event")?.form.querySelector("button[type=submit]").click()`);
      await sentCount(4);
      assert.ok(xdSent.length >= 4, "Missing request: schedule game");
      await waitRefresh(directorMarker, "schedule game");
      if (JSON.stringify(xdSent[3]) !== JSON.stringify({ path: "/api/athletics/cross-district-games/xg1/schedule", eventId: "e1", contestKind: "non_conference" }))
        failures.push(`athletic director schedule: ${JSON.stringify(xdSent[3])}`);
      if (!(await waitFor(`(${card}?.innerText || "").includes("Ben Okafor: Not eligible")`))) failures.push("athletic director: the other team's roster is missing");
      const roster = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["Their roster", "Ana Ruiz: Eligible", "Ben Okafor: Not eligible"]) if (!roster.includes(w)) failures.push(`athletic director roster: "${w}" is missing`);
      await waitFor(`!!document.querySelector('button[aria-label="Share roster: Falcons Soccer with Lakeside High (Lakeside)"]')`);
      await axeScan(page, "athletic director: the other team's roster", a11y);
      await markRefresh(directorMarker);
      await page.eval(`document.querySelector('button[aria-label="Share roster: Falcons Soccer with Lakeside High (Lakeside)"]')?.click()`);
      await sentCount(5);
      assert.ok(xdSent.length >= 5, "Missing request: share roster");
      await waitRefresh(directorMarker, "share roster");
      if (JSON.stringify(xdSent[4]) !== JSON.stringify({ path: "/api/athletics/cross-district-games/xg1/roster" })) failures.push(`athletic director share roster: ${JSON.stringify(xdSent[4])}`);
      if (page.errors.length) failures.push(`athletic director games with other districts: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "principal"; ath03 = false; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Falcons Soccer with Lakeside High")`))) failures.push("principal: no games with other districts card");
      if (await page.eval(`!!${card}?.querySelector("button, #xd-reg")`)) failures.push("principal: can act on games with other districts");
      await axeScan(page, "principal: games with other districts", a11y);
      page.close();

      state.role = "superintendent"; mockSchool = null; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
      await page.mainText();
      if (!(await waitFor(`!!${card}?.querySelector("#xd-days")`))) failures.push("superintendent: no games with other districts setup");
      if (!(await page.eval(`(${card}?.innerText || "").includes("Share eligibility")`))) failures.push("superintendent: no eligibility sharing choice");
      await axeScan(page, "superintendent: games with other districts", a11y);
      await markRefresh(setupMarker);
      await page.eval(`(() => { document.getElementById("xd-days").value = "365"; document.getElementById("xd-rule").value = "UIL 1206"; document.getElementById("xd-on").checked = true;
        document.getElementById("xd-share").checked = true; document.getElementById("xd-days").form.querySelector("button[type=submit]").click(); })()`);
      await sentCount(6);
      assert.ok(xdSent.length >= 6, "Missing request: save district setup");
      await waitRefresh(setupMarker, "save district setup");
      if (JSON.stringify(xdSent[5]) !== JSON.stringify({ path: "/api/district/athletic-exchange", enabled: true, stateModel: "signed_exchange", closedRetentionDays: 365, shareEligibility: true, stateRuleReference: "UIL 1206" }))
        failures.push(`superintendent setup: ${JSON.stringify(xdSent[5])}`);
      await waitFor(`!!document.querySelector('button[aria-label="Approve: Falcons Soccer with Lakeside High (Lakeside)"]')`);
      await markRefresh(approveMarker);
      await page.eval(`document.querySelector('button[aria-label="Approve: Falcons Soccer with Lakeside High (Lakeside)"]').click()`);
      await sentCount(7);
      assert.ok(xdSent.length >= 7, "Missing request: approve game");
      await waitRefresh(approveMarker, "approve game");
      if (JSON.stringify(xdSent[6]) !== JSON.stringify({ path: "/api/athletics/cross-district-games/xg1/approve" })) failures.push(`superintendent approve: ${JSON.stringify(xdSent[6])}`);
      // ATH-07 slice 1: the superintendent's physical rule and length, next to the other district sports settings.
      const physCard = `document.querySelector('main section[aria-label="Sports eligibility"]')`;
      if (!(await waitFor(`!!${physCard}?.querySelector("#se-physical-rule")`))) failures.push("superintendent: no sports eligibility physical rule");
      else {
        await axeScan(page, "superintendent: sports eligibility physical rule", a11y);
        physSent = [];
        await page.eval(`(() => { document.getElementById("se-physical-rule").value = "warn"; document.getElementById("se-physical-days").value = "400";
          document.getElementById("se-physical-month").value = "6"; document.getElementById("se-physical-day").value = "30";
          document.getElementById("se-physical-days").form.querySelector("button[type=submit]").click(); })()`);
        for (let i = 0; i < 50 && !physSent.length; i++) await new Promise(r => setTimeout(r, 100));
        if (JSON.stringify(physSent[0]) !== JSON.stringify({ physicalRule: "warn", physicalDays: 400, physicalExpiryMonth: 6, physicalExpiryDay: 30 }))
          failures.push(`superintendent physical rule: ${JSON.stringify(physSent[0])}`);
      }
      if (page.errors.length) failures.push(`superintendent games with other districts: ${page.errors[0].split("\n")[0]}`);
      page.close(); mockSchool = "s1";
      // Negative: a coach (a teacher) never gets the physical rule, even on the same page.
      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
      await page.mainText();
      if (await page.eval(`!!document.querySelector('main section[aria-label="Sports eligibility"], #se-physical-rule')`)) failures.push("teacher: sees the superintendent's physical rule");
      page.close();

      // Slice 2: state oversight of the now scheduled game.
      const sendLabel = "Send roster to the association: Falcons Soccer with Lakeside High (Lakeside)", markLabel = "Mark state-overseen: Falcons Soccer with Lakeside High (Lakeside)";
      const toastHas = w => waitFor(`(document.getElementById("toast")?.textContent || "").includes(${jsLiteral(w)})`);
      ath03 = true; xdOversight = "host"; xdSent = []; state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`!!document.getElementById("xo-xg1")`))) failures.push("host athletic director: no association to pick for state oversight");
      if (!(await page.eval(`(${card}?.innerText || "").includes("State oversight")`))) failures.push("host athletic director: no State oversight");
      if (!(await page.eval(`document.querySelector('label[for="xo-xg1-playoff"]')?.textContent === "This is a playoff game" && document.getElementById("xo-xg1-playoff")?.checked === false`)))
        failures.push("host athletic director: no unticked playoff checkbox with its label");
      await axeScan(page, "host athletic director: state oversight", a11y);
      await page.eval(`(() => { const s = document.getElementById("xo-xg1"); if (!s) return; s.value = "sa5"; document.getElementById("xo-xg1-playoff").checked = true;
        document.querySelector(${jsLiteral(`button[aria-label="${markLabel}"]`)}).click(); })()`);
      await sentCount(1);
      if (JSON.stringify(xdSent[0]) !== JSON.stringify({ path: "/api/athletics/cross-district-games/xg1/oversight", associationId: "sa5", playoff: true })) failures.push(`host mark oversight: ${JSON.stringify(xdSent[0])}`);
      if (!(await waitFor(`!!document.querySelector(${jsLiteral(`button[aria-label="${sendLabel}"]`)})`))) failures.push("host athletic director: no roster send once overseen");
      if (!(await waitFor(`(${card}?.innerText || "").includes("Dana Cole, Referee")`))) failures.push("host athletic director: no officials from the association");
      const ov = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["Overseen by Texas Association of Private and Parochial Schools (TAPPS)", "name, school, grade and eligible", "guardian signed the district sports slip",
        "Playoff", "Officials from the association", "playoff game, so Texas Association of Private and Parochial Schools (TAPPS) assigns the officials"])
        if (!ov.includes(w)) failures.push(`host state oversight: "${w}" is missing`);
      await axeScan(page, "host athletic director: overseen game", a11y);
      await page.eval(`document.querySelector(${jsLiteral(`button[aria-label="${sendLabel}"]`)})?.click()`);
      await sentCount(2);
      if (JSON.stringify(xdSent[1]) !== JSON.stringify({ path: "/api/athletics/cross-district-games/xg1/send-association-roster" })) failures.push(`host roster send: ${JSON.stringify(xdSent[1])}`);
      if (!(await toastHas("Sent 3 athletes to TAPPS."))) failures.push("host roster send: no count in the toast");
      if (page.errors.length) failures.push(`host state oversight: ${page.errors[0].split("\n")[0]}`);
      page.close();

      xdOversight = "other"; xdSent = []; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector(${jsLiteral(`button[aria-label="${sendLabel}"]`)})`))) failures.push("visiting athletic director: no roster send on an overseen game");
      if (await page.eval(`!!document.getElementById("xo-xg1") || !!document.getElementById("xo-xg1-playoff") || !!document.querySelector(${jsLiteral(`button[aria-label="${markLabel}"]`)})`))
        failures.push("visiting athletic director: sees Mark or the playoff checkbox");
      if (!(await page.eval(`(${card}?.innerText || "").includes("Overseen by University Interscholastic League (UIL)")`))) failures.push("visiting athletic director: doesn't see who oversees the game");
      if (!(await waitFor(`(${card}?.innerText || "").includes("Dana Cole, Referee")`))) failures.push("visiting athletic director: no officials from the association");
      if (!(await page.eval(`(${card}?.innerText || "").includes("playoff game, so University Interscholastic League (UIL) assigns the officials")`)))
        failures.push("visiting athletic director: isn't told the association assigns the playoff officials");
      await axeScan(page, "visiting athletic director: overseen game", a11y);
      await page.eval(`document.querySelector(${jsLiteral(`button[aria-label="${sendLabel}"]`)})?.click()`);
      await sentCount(1);
      if (JSON.stringify(xdSent[0]) !== JSON.stringify({ path: "/api/athletics/cross-district-games/xg1/send-association-roster" })) failures.push(`visiting roster send: ${JSON.stringify(xdSent[0])}`);
      if (!(await toastHas("Sent 3 athletes to UIL."))) failures.push("visiting roster send: no count in the toast");
      if (page.errors.length) failures.push(`visiting state oversight: ${page.errors[0].split("\n")[0]}`);
      page.close(); xdOversight = null;

      for (const [role, director] of [["parent", true], ["teacher", false]]) {
        ath03 = director; state.role = role; page = await Page.open(chrome.port);
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
        await page.mainText();
        await new Promise(r => setTimeout(r, 500));
        if (await page.eval(`!!${card}`)) failures.push(`${role}${director ? "" : " (a coach, not the director)"}: sees games with other districts`);
        page.close();
      }
    } finally { page?.close(); ath03 = false; ath14b = false; xdOversight = null; mockSchool = "s1"; }
  }
  // ATH-14 state associations: the superintendent sees pending and active associations with their vouch count, vouches
  // after a plain confirmation and proposes one; slice 2: links the district to an active association after a confirmation
  // and unlinks one with a reason. District IT sees the card without the links; a principal and a teacher don't. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && saSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const card = `document.querySelector('main section[aria-label="State associations"]')`;
    // Each successful write reloads the panel asynchronously. Waiting for a
    // pre-existing input or button alone can interact with the old DOM.
    const markRefresh = () => page.eval(`document.getElementById("sa-name").dataset.stale = "1"`);
    const waitRefresh = async action => assert.ok(await waitFor(`!!document.getElementById("sa-name") && !document.getElementById("sa-name").dataset.stale`),
      `superintendent: association panel did not refresh after ${action}`);
    const vouchLabel = "Vouch for Florida High School Athletic Association (FHSAA), Florida";
    const linkLabel = "Link Arkansas Activities Association (AAA), Arkansas", unlinkLabel = "Unlink University Interscholastic League (UIL), Texas";
    ath14sa = true; saSent = [];
    try {
      state.role = "superintendent"; mockSchool = null; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("University Interscholastic League")`))) failures.push("superintendent: no state associations card");
      const t = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["Waiting for vouches", "1 of 3 districts", "Active", "3 of 3 districts", "We vouched", "We proposed it", "Propose an association"])
        if (!t.includes(w)) failures.push(`superintendent state associations: "${w}" is missing`);
      if (await page.eval(`!!${card}?.querySelector('button[aria-label^="Vouch for University"]')`)) failures.push("superintendent: can vouch again for an association the district vouched for");
      await axeScan(page, "superintendent: state associations", a11y);
      await page.eval(`document.querySelector(${jsLiteral(`button[aria-label="${vouchLabel}"]`)})?.click()`);
      if (!(await waitFor(`!!document.querySelector("dialog[open]")`))) failures.push("superintendent: vouching asks for no confirmation");
      await axeScan(page, "superintendent: vouch confirmation", a11y);
      await markRefresh();
      await page.eval(`document.querySelector("dialog[open] button[type=submit]")?.click()`);
      await sentCount(1);
      await waitRefresh("vouch");
      if (JSON.stringify(saSent[0]) !== JSON.stringify({ path: "/api/district/associations/sa1/vouch" })) failures.push(`superintendent vouch: ${JSON.stringify(saSent[0])}`);
      await waitFor(`!!document.getElementById("sa-name")`);
      await markRefresh();
      await page.eval(`(() => { for (const [id, v] of [["sa-name", "Texas Association of Private and Parochial Schools"], ["sa-short", "TAPPS"], ["sa-state", "TX"], ["sa-website", "https://www.tapps.biz"],
        ["sa-staff", "https://www.tapps.biz/staff"], ["sa-sports", "Football, Soccer ,"], ["sa-admin-name", "Pat Director"], ["sa-admin-email", "Pat@TAPPS.test"]]) document.getElementById(id).value = v;
        document.getElementById("sa-name").form.querySelector("button[type=submit]").click(); })()`);
      await sentCount(2);
      await waitRefresh("propose");
      if (JSON.stringify(saSent[1]) !== JSON.stringify({ path: "/api/district/associations", name: "Texas Association of Private and Parochial Schools", shortName: "TAPPS", state: "TX",
        website: "https://www.tapps.biz", staffPageUrl: "https://www.tapps.biz/staff", sports: ["Football", "Soccer"], firstAdminName: "Pat Director", firstAdminEmail: "pat@tapps.test" }))
        failures.push(`superintendent propose: ${JSON.stringify(saSent[1])}`);
      // Slice 2: links. UIL is linked already and FHSAA is pending, so only AAA offers Link.
      if (!(await waitFor(`!!document.querySelector(${jsLiteral(`button[aria-label="${linkLabel}"]`)})`))) failures.push("superintendent: no Link on an active association");
      const lt = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["Linked to your district", "deletes the association's copies of your rosters at once", "All associations"])
        if (!lt.includes(w)) failures.push(`superintendent association links: "${w}" is missing`);
      if (await page.eval(`!!${card}?.querySelector('button[aria-label^="Link University"], button[aria-label^="Link Florida"]')`)) failures.push("superintendent: Link on a linked or pending association");
      await page.eval(`document.querySelector(${jsLiteral(`button[aria-label="${linkLabel}"]`)})?.click()`);
      if (!(await waitFor(`!!document.querySelector("dialog[open]")`))) failures.push("superintendent: linking asks for no confirmation");
      await axeScan(page, "superintendent: link confirmation", a11y);
      await markRefresh();
      await page.eval(`document.querySelector("dialog[open] button[type=submit]")?.click()`);
      await sentCount(3);
      await waitRefresh("link");
      if (JSON.stringify(saSent[2]) !== JSON.stringify({ path: "/api/district/association-links", associationId: "sa4" })) failures.push(`superintendent link: ${JSON.stringify(saSent[2])}`);
      await waitFor(`!!document.querySelector(${jsLiteral(`button[aria-label="${unlinkLabel}"]`)})`);
      await page.eval(`document.querySelector(${jsLiteral(`button[aria-label="${unlinkLabel}"]`)})?.click()`);
      if (!(await waitFor(`!!document.querySelector('input[aria-label="Why unlink UIL?"]')`))) failures.push("superintendent: unlinking asks for no reason");
      await axeScan(page, "superintendent: unlink with a reason", a11y);
      await page.eval(confirmJs("Why unlink UIL?", "We left the league"));
      await sentCount(4);
      if (JSON.stringify(saSent[3]) !== JSON.stringify({ path: "/api/district/association-links/sa2/remove", reason: "We left the league" })) failures.push(`superintendent unlink: ${JSON.stringify(saSent[3])}`);
      if (!(await waitFor(`(document.getElementById("toast")?.textContent || "").includes("2 roster copies deleted")`))) failures.push("superintendent unlink: no count of deleted rosters");
      if (page.errors.length) failures.push(`superintendent state associations: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "it_admin"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
      await page.mainText();
      if (!(await waitFor(`!!${card}?.querySelector(${jsLiteral(`button[aria-label="${vouchLabel}"]`)})`))) failures.push("district IT: no state associations card");
      if (await page.eval(`!!${card}?.querySelector('button[aria-label^="Link "], button[aria-label^="Unlink "]') || (${card}?.innerText || "").includes("Linked to your district")`))
        failures.push("district IT: sees association links");
      await axeScan(page, "district IT: state associations", a11y);
      page.close(); mockSchool = "s1";

      for (const role of ["principal", "teacher"]) {
        state.role = role; page = await Page.open(chrome.port);
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
        await page.mainText();
        await new Promise(r => setTimeout(r, 500));
        if (await page.eval(`!!${card}`)) failures.push(`${role}: sees state associations`);
        if (await page.eval(`!!document.querySelector('main button[aria-label^="Link "]')`)) failures.push(`${role}: sees Link for an association`);
        page.close();
      }
      if (saSent.length !== 4) failures.push(`state associations: ${saSent.length} writes sent, expected 4`);
    } finally { page?.close(); ath14sa = false; mockSchool = "s1"; }
  }
  // ATH-13 sanctions (slice 1): the superintendent reads the district's notices (a recorded fine says to pay the
  // association directly) and sends the member list to a linked association with its reference; the principal reads
  // the school's; a coach reads only their own suspension on My teams; a teacher who isn't named sees no card. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const card = `document.querySelector('main section[aria-label="State association notices"]')`;
    const sendLabel = "Send member list to University Interscholastic League (UIL), Texas";
    ath13 = true; ath14sa = true; saSent = []; at13Sent = [];
    try {
      state.role = "superintendent"; mockSchool = null; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Coach suspension")`))) failures.push("superintendent: no state association notices card");
      const t = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["Fine: Maple Elementary", "Pay the association directly", "$250.00 due", "not paid", "Appeal by", "Coach suspension: Casey Coach, Falcons Soccer Varsity",
        "2 games", "Issued, version 1", "nothing here changes eligibility"])
        if (!t.includes(w)) failures.push(`superintendent notices: "${w}" is missing`);
      await axeScan(page, "superintendent: state association notices", a11y);
      if (!(await waitFor(`!!document.querySelector(${jsLiteral(`button[aria-label="${sendLabel}"]`)})`))) failures.push("superintendent: no Send member list on a link");
      if (!(await page.eval(`(document.querySelector('main section[aria-label="State associations"]')?.innerText || "").includes("No member list sent yet")`)))
        failures.push("superintendent: the link doesn't say no member list was sent");
      await page.eval(`document.querySelector(${jsLiteral(`button[aria-label="${sendLabel}"]`)})?.click()`);
      const refLabel = "Its reference in your school memberships, like us-tx-uil";
      if (!(await waitFor(`!!document.querySelector(${jsLiteral(`input[aria-label="${refLabel}"]`)})`))) failures.push("superintendent: sending the member list asks for no reference");
      await axeScan(page, "superintendent: member list reference", a11y);
      await page.eval(confirmJs(refLabel, "us-tx-uil"));
      for (let i = 0; i < 50 && !saSent.length; i++) await new Promise(r => setTimeout(r, 100));
      if (JSON.stringify(saSent[0]) !== JSON.stringify({ path: "/api/district/association-links/sa2/members", associationRef: "us-tx-uil" })) failures.push(`superintendent member list: ${JSON.stringify(saSent[0])}`);
      if (!(await waitFor(`(document.getElementById("toast")?.textContent || "").includes("Sent 2 schools and 3 teams")`))) failures.push("superintendent member list: no count sent");
      // Slice 2: the superintendent appeals the fine with its grounds; the suspension's open appeal shows its hearing.
      const t2 = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["Appeal of version 1", "Appeal open", "Grounds: The official's report names another coach.", "Hearing on", "Hearing set"])
        if (!t2.includes(w)) failures.push(`superintendent appeals: "${w}" is missing`);
      const appealLabel = "Appeal Fine: Maple Elementary";
      if (!(await page.eval(`!!document.querySelector(${jsLiteral(`button[aria-label="${appealLabel}"]`)})`))) failures.push("superintendent: no Appeal on the fine");
      if (await page.eval(`!!document.querySelector(${jsLiteral(`button[aria-label^="Appeal Coach suspension"]`)})`)) failures.push("superintendent: Appeal on a version already appealed");
      await page.eval(`document.querySelector(${jsLiteral(`button[aria-label="${appealLabel}"]`)})?.click()`);
      const groundsLabel = "Grounds for the appeal (no student names)";
      if (!(await waitFor(`!!document.querySelector(${jsLiteral(`input[aria-label="${groundsLabel}"]`)})`))) failures.push("superintendent: appealing asks for no grounds");
      if ((await page.eval(`document.querySelector(${jsLiteral(`input[aria-label="${groundsLabel}"]`)})?.maxLength`)) !== 2000) failures.push("superintendent: grounds aren't up to 2,000 characters");
      await axeScan(page, "superintendent: appeal grounds", a11y);
      await page.eval(confirmJs(groundsLabel, "The entry forms were sent on time."));
      for (let i = 0; i < 50 && !at13Sent.length; i++) await new Promise(r => setTimeout(r, 100));
      if (JSON.stringify(at13Sent[0]) !== JSON.stringify({ path: "/api/athletics/association-notices/sn1/appeal", grounds: "The entry forms were sent on time." }))
        failures.push(`superintendent appeal: ${JSON.stringify(at13Sent[0])}`);
      if (!(await waitFor(`(document.getElementById("toast")?.textContent || "").includes("Appeal filed")`))) failures.push("superintendent appeal: no confirmation");
      if (page.errors.length) failures.push(`superintendent notices: ${page.errors[0].split("\n")[0]}`);
      page.close(); mockSchool = "s1";

      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Fine: Maple Elementary")`))) failures.push("principal: no state association notices on Clubs & Sports");
      await axeScan(page, "principal: state association notices", a11y);
      // Slice 2: the principal withdraws the suspension's open appeal with a reason.
      const withdrawLabel = "Withdraw appeal: Coach suspension: Casey Coach, Falcons Soccer Varsity, Maple Elementary";
      if (!(await page.eval(`!!document.querySelector(${jsLiteral(`button[aria-label="${withdrawLabel}"]`)})`))) failures.push("principal: no Withdraw appeal");
      await page.eval(`document.querySelector(${jsLiteral(`button[aria-label="${withdrawLabel}"]`)})?.click()`);
      if (!(await waitFor(`!!document.querySelector('input[aria-label="Why withdraw the appeal?"]')`))) failures.push("principal: withdrawing asks for no reason");
      await page.eval(confirmJs("Why withdraw the appeal?", "The coach accepts it"));
      for (let i = 0; i < 50 && at13Sent.length < 2; i++) await new Promise(r => setTimeout(r, 100));
      if (JSON.stringify(at13Sent[1]) !== JSON.stringify({ path: "/api/athletics/association-notices/sn2/appeal/withdraw", reason: "The coach accepts it" }))
        failures.push(`principal withdraw: ${JSON.stringify(at13Sent[1])}`);
      page.close();

      state.role = "coach"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/teams` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Coach suspension: Casey Coach")`))) failures.push("coach: no own suspension on My teams");
      if ((await page.eval(`${card}?.innerText || ""`)).includes("Fine:")) failures.push("coach: reads a school's fine");
      if (!(await page.eval(`(${card}?.innerText || "").includes("Your state association notices")`))) failures.push("coach: the card isn't headed as their own");
      if (!(await page.eval(`(${card}?.innerText || "").includes("Appeal open")`))) failures.push("coach: can't read their own suspension's appeal");
      if (await page.eval(`!!${card}?.querySelector('button[aria-label^="Appeal "], button[aria-label^="Withdraw the appeal"]')`)) failures.push("coach: can file or withdraw an appeal");
      await axeScan(page, "coach: own suspension", a11y);
      page.close();

      for (const [role, view] of [["teacher", "activities"], ["parent", "activities"]]) {
        state.role = role; page = await Page.open(chrome.port);
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${view}` });
        await page.mainText();
        await new Promise(r => setTimeout(r, 500));
        if (await page.eval(`!!${card}`)) failures.push(`${role}: sees state association notices`);
        page.close();
      }
      if (saSent.length !== 1) failures.push(`state association notices: ${saSent.length} writes sent, expected 1`);
      if (at13Sent.length !== 2) failures.push(`state association appeals: ${at13Sent.length} writes sent, expected 2`);
    } finally { page?.close(); ath13 = false; ath14sa = false; mockSchool = "s1"; }
  }
  // ATH-11: the athletic director enters a team in a state championship; the superintendent records a championship,
  // confirms the entry and cancels the championship; a parent and a teacher who isn't the director see nothing. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && champSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const card = `document.querySelector('main section[aria-label="State championships"]')`;
    const confirm = confirmJs;
    // Each write reloads the card. A button clicked before that is thrown away with it, form and all, so wait for the new one.
    const markStale = () => page.eval(`document.querySelectorAll("main button").forEach(b => b.dataset.stale = "1")`);
    const fresh = async label => { if (!(await waitFor(`!!document.querySelector('button[aria-label="${label}"]:not([data-stale])')`))) failures.push(`superintendent championships: "${label}" did not come back`); };
    ath03 = true; ath10 = true; ath11 = true; champSent = [];
    try {
      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`!!document.getElementById("ce-reg")`))) failures.push("athletic director: no championship entry form");
      const t = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["UIL State Soccer", "#2 Falcons Soccer", "Waiting for confirmation", "Automatic bid", "UIL bracket notice", "Enter a team"]) if (!t.includes(w)) failures.push(`athletic director championships: "${w}" is missing`);
      if (await page.eval(`!!${card}?.querySelector('button[aria-label^="Confirm"], button[aria-label^="Cancel"], #ch-ref')`)) failures.push("athletic director: sees a superintendent control on championships");
      await axeScan(page, "athletic director: state championships", a11y);
      await page.eval(`(() => { document.getElementById("ce-basis").value = "at_large"; document.getElementById("ce-evidence").value = "Committee pick"; document.getElementById("ce-seed").value = "5";
        document.getElementById("ce-reg").form.querySelector("button[type=submit]").click(); })()`);
      await sentCount(1);
      if (JSON.stringify(champSent[0]) !== JSON.stringify({ path: "/api/athletics/championships/ch1/entries", registrationId: "tr1", qualificationBasis: "at_large", qualificationEvidence: "Committee pick", seed: 5 }))
        failures.push(`athletic director championship entry: ${JSON.stringify(champSent[0])}`);
      if (page.errors.length) failures.push(`athletic director championships: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "superintendent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("#2 Falcons Soccer (Maple)")`))) failures.push("superintendent: no championships card");
      if (await page.eval(`!!${card}?.querySelector("#ce-reg")`)) failures.push("superintendent: sees the school entry form");
      await axeScan(page, "superintendent: state championships", a11y);
      await markStale();
      await page.eval(`(() => { for (const [id, v] of [["ch-ref", "us-tx-uil"], ["ch-sport", "Soccer"], ["ch-name", "UIL State Soccer 2100"], ["ch-from", "2100-04-01"], ["ch-to", "2100-04-10"], ["ch-limit", "16"], ["ch-evidence", "UIL notice"]])
        document.getElementById(id).value = v; document.getElementById("ch-ref").form.querySelector("button[type=submit]").click(); })()`);
      await sentCount(2);
      if (JSON.stringify(champSent[1]) !== JSON.stringify({ path: "/api/athletics/championships", associationRef: "us-tx-uil", activityTitle: "Soccer", level: "varsity", name: "UIL State Soccer 2100",
        format: "single_elimination", startsOn: "2100-04-01", endsOn: "2100-04-10", entryLimit: 16, sourceEvidence: "UIL notice" })) failures.push(`superintendent championship: ${JSON.stringify(champSent[1])}`);
      await fresh("Confirm: Falcons Soccer (Maple) in UIL State Soccer");
      await page.eval(`document.querySelector('button[aria-label="Confirm: Falcons Soccer (Maple) in UIL State Soccer"]').click()`);
      await waitFor(`!!document.querySelector('input[aria-label="Confirmation evidence (the association\\'s entry list)"]')`);
      await markStale();
      await page.eval(confirm("Confirmation evidence (the association\\'s entry list)", "UIL entry list"));
      await sentCount(3);
      if (JSON.stringify(champSent[2]) !== JSON.stringify({ path: "/api/athletics/championship-entries/ce1/confirm", confirmationEvidence: "UIL entry list" })) failures.push(`superintendent championship confirm: ${JSON.stringify(champSent[2])}`);
      await fresh("Cancel championship: UIL State Soccer");
      await page.eval(`document.querySelector('button[aria-label="Cancel championship: UIL State Soccer"]').click()`);
      await waitFor(`!!document.querySelector('input[aria-label="Why cancel this championship?"]')`);
      await page.eval(confirm("Why cancel this championship?", "Weather"));
      await sentCount(4);
      if (JSON.stringify(champSent[3]) !== JSON.stringify({ path: "/api/athletics/championships/ch1/cancel", reason: "Weather" })) failures.push(`superintendent championship cancel: ${JSON.stringify(champSent[3])}`);
      if (page.errors.length) failures.push(`superintendent championships: ${page.errors[0].split("\n")[0]}`);
      page.close();

      for (const [role, director] of [["parent", true], ["teacher", false]]) {
        ath03 = director; state.role = role; page = await Page.open(chrome.port);
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
        await page.mainText();
        await new Promise(r => setTimeout(r, 500));
        if (await page.eval(`!!${card}`)) failures.push(`${role}${director ? "" : " (not the director)"}: sees state championships`);
        page.close();
      }
    } finally { page?.close(); ath03 = false; ath10 = false; ath11 = false; }
  }
  // ATH-12: the athletic director enters a state finisher in a national championship; the superintendent confirms the
  // national entry; nobody gets Withdraw on a national entry; a parent sees nothing. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && champSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const card = `document.querySelector('main section[aria-label="National championships"]')`;
    const confirm = confirmJs;
    ath03 = true; ath10 = true; ath11 = true; ath12 = true; champSent = [];
    try {
      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`!!document.getElementById("nce-reg")`))) failures.push("athletic director: no national championship entry form");
      const t = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["National Soccer Finals", "Falcons Soccer", "State championship finish", "Waiting for confirmation", "Enter a team"]) if (!t.includes(w)) failures.push(`athletic director nationals: "${w}" is missing`);
      if (await page.eval(`!!${card}?.querySelector('button[aria-label^="Withdraw"], button[aria-label^="Confirm"]')`)) failures.push("athletic director: sees Withdraw or Confirm on a national entry");
      if (await page.eval(`(() => { const ids = [...document.querySelectorAll("[id]")].map(e => e.id).filter(id => /^n?c[he]-/.test(id)); return ids.length !== new Set(ids).size; })()`)) failures.push("athletic director: duplicate ids with both championship cards");
      await axeScan(page, "athletic director: national championships", a11y);
      await page.eval(`document.getElementById("nce-reg").form.querySelector("button[type=submit]").click()`);
      await sentCount(1);
      if (JSON.stringify(champSent[0]) !== JSON.stringify({ path: "/api/athletics/national-championships/nc1/entries", stateEntryId: "ce1", qualificationBasis: "state_finish" }))
        failures.push(`athletic director national entry: ${JSON.stringify(champSent[0])}`);
      if (page.errors.length) failures.push(`athletic director nationals: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "superintendent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector('button[aria-label="Confirm: Falcons Soccer (Maple) in National Soccer Finals"]')`))) failures.push("superintendent: no national Confirm");
      if (await page.eval(`!!${card}?.querySelector('button[aria-label^="Withdraw"], #nce-reg')`)) failures.push("superintendent: sees Withdraw or the entry form on nationals");
      await axeScan(page, "superintendent: national championships", a11y);
      await page.eval(`document.querySelector('button[aria-label="Confirm: Falcons Soccer (Maple) in National Soccer Finals"]').click()`);
      await waitFor(`!!document.querySelector('input[aria-label="Confirmation evidence (the association\\'s entry list)"]')`);
      await page.eval(confirm("Confirmation evidence (the association\\'s entry list)", "Governing body list"));
      await sentCount(2);
      if (JSON.stringify(champSent[1]) !== JSON.stringify({ path: "/api/athletics/national-championship-entries/ne1/confirm", confirmationEvidence: "Governing body list" })) failures.push(`superintendent national confirm: ${JSON.stringify(champSent[1])}`);
      if (page.errors.length) failures.push(`superintendent nationals: ${page.errors[0].split("\n")[0]}`);
      page.close();

      ath03 = true; state.role = "parent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      await new Promise(r => setTimeout(r, 500));
      if (await page.eval(`!!${card}`)) failures.push("parent: sees national championships");
      page.close();
    } finally { page?.close(); ath03 = false; ath10 = false; ath11 = false; ath12 = false; }
  }
  // ATH-15: the athletic director and the superintendent read participation counts for a school year; a hidden count reads
  // "Fewer than 10"; a parent and a teacher who isn't the director see nothing. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const card = `document.querySelector('main section[aria-label="Athletic participation report"]')`;
    ath03 = true; ath15 = true;
    try {
      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Games scheduled")`))) failures.push("athletic director: no participation report");
      const t = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["Students on today's rosters", "41", "12", "This school"]) if (!t.includes(w)) failures.push(`athletic director participation: "${w}" is missing`);
      if (t.includes("District total")) failures.push("athletic director: sees a district total");
      await axeScan(page, "athletic director: participation report", a11y);
      page.close();

      state.role = "superintendent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("District total")`))) failures.push("superintendent: no participation report");
      const d = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["Maple", "Fewer than 10", "State championship entries"]) if (!d.includes(w)) failures.push(`superintendent participation: "${w}" is missing`);
      await axeScan(page, "superintendent: participation report", a11y);
      if (page.errors.length) failures.push(`superintendent participation: ${page.errors[0].split("\n")[0]}`);
      page.close();

      for (const [role, director] of [["parent", true], ["teacher", false]]) {
        ath03 = director; state.role = role; page = await Page.open(chrome.port);
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
        await page.mainText();
        await new Promise(r => setTimeout(r, 500));
        if (await page.eval(`!!${card}`)) failures.push(`${role}${director ? "" : " (not the director)"}: sees the participation report`);
        page.close();
      }
    } finally { page?.close(); ath03 = false; ath15 = false; }
  }
  // LRN-02: the superintendent's Curriculum tab: coverage of a published state set, approve another leader's proposed mapping,
  // propose one and add a new set; a principal gets no Curriculum tab. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && standardsSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const card = `document.querySelector('main section[aria-label="State standards crosswalk"]')`;
    lrn02 = true; standardsSent = [];
    try {
      state.role = "superintendent"; mockSchool = null; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/standards` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Multiply within 100.")`))) failures.push("superintendent: no state standards crosswalk");
      const t = await page.eval(`${card}?.innerText || ""`);
      for (const w of ["TEKS Math (TX Math, 2025)", "0 of 2 state standards covered", "3.4A · grade 3", "D.3.1 · Exact match", "Waiting for approval", "Not covered", "Propose a mapping", "Add a state standard set"])
        if (!t.includes(w)) failures.push(`superintendent crosswalk: "${w}" is missing`);
      await axeScan(page, "superintendent: state standards crosswalk", a11y);
      await page.eval(`document.querySelector('button[aria-label="Approve mapping: D.3.1 to 3.4A"]').click()`);
      await sentCount(1);
      if (JSON.stringify(standardsSent[0]) !== JSON.stringify({ path: "/api/learning/standard-mappings/m1/approve" })) failures.push(`superintendent approve mapping: ${JSON.stringify(standardsSent[0])}`);
      await waitFor(`!!document.getElementById("sm-state")`);
      await page.eval(`(() => { document.getElementById("sm-state").value = "st2"; document.getElementById("sm-rel").value = "partial"; document.getElementById("sm-state").form.querySelector("button[type=submit]").click(); })()`);
      await sentCount(2);
      if (JSON.stringify(standardsSent[1]) !== JSON.stringify({ path: "/api/learning/standard-mappings", learning_standard_id: "ls1", state_standard_id: "st2", relation: "partial" }))
        failures.push(`superintendent propose mapping: ${JSON.stringify(standardsSent[1])}`);
      await waitFor(`!!document.getElementById("ss-state")`);
      await page.eval(`(() => { for (const [id, v] of [["ss-state", "ok"], ["ss-subject", "Science"], ["ss-title", "TEKS Science"], ["ss-version", "2024"], ["ss-adopted", "2024-06-01"]])
        document.getElementById(id).value = v; document.getElementById("ss-state").form.querySelector("button[type=submit]").click(); })()`);
      await sentCount(3);
      if (JSON.stringify(standardsSent[2]) !== JSON.stringify({ path: "/api/learning/state-standard-sets", state_code: "OK", subject: "Science", title: "TEKS Science", version: "2024", adopted_on: "2024-06-01" }))
        failures.push(`superintendent add set: ${JSON.stringify(standardsSent[2])}`);
      if (page.errors.length) failures.push(`superintendent crosswalk: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "principal"; mockSchool = "s1"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/overview` });
      await page.mainText();
      if (await page.eval(`!!document.querySelector('a[href="#/standards"], [data-tab="standards"]')`)) failures.push("principal: has a Curriculum tab");
      page.close();
    } finally { page?.close(); lrn02 = false; mockSchool = "s1"; }
  }
  // LRN-01: the superintendent opens a resource's standards, approves another manager's proposal, proposes one and retires one;
  // a teacher finds the resource by state standard on the Courses tab. Both pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && alignSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const confirm = confirmJs;
    lrn01 = true; lrn02 = true; alignSent = [];
    try {
      state.role = "superintendent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/library` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector('button[aria-label="Standards for Fractions picture book"]')`))) failures.push("superintendent: no Standards button on a resource");
      else {
        await page.eval(`document.querySelector('button[aria-label="Standards for Fractions picture book"]').click()`);
        if (!(await waitFor(`(document.querySelector("main").innerText || "").includes("Add fractions")`))) failures.push("superintendent: resource standards didn't open");
        const t = await page.eval(`document.querySelector("main").innerText`);
        for (const w of ["Proposed by an agent source check, not a district approval · National Archives · Checked 2026-12-23 · Link only · none on the page · Pending district licence review", "Standards for Fractions picture book", "D.2.9", "Chapter 2", "Waiting for approval", "Approve D.2.9", "Retire D.2.9", "Propose", "Find resources by state standard"])
          if (!t.includes(w)) failures.push(`superintendent resource standards: "${w}" is missing`);
        await axeScan(page, "superintendent: resource standards", a11y);
        await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent === "Approve D.2.9").click()`);
        await sentCount(1);
        if (JSON.stringify(alignSent[0]) !== JSON.stringify({ path: "/api/resource-alignments/al1/approve" })) failures.push(`superintendent approve alignment: ${JSON.stringify(alignSent[0])}`);
        await waitFor(`!!document.querySelector('select[aria-label="District standard for Fractions picture book"]')`);
        await page.eval(`(() => { const s = document.querySelector('select[aria-label="District standard for Fractions picture book"]'); s.value = "ls1";
          document.querySelector('input[aria-label="Why it fits (optional) for Fractions picture book"]').value = "Fits grade 3"; s.form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(2);
        if (JSON.stringify(alignSent[1]) !== JSON.stringify({ path: "/api/resources/lr1/alignments", learning_standard_id: "ls1", note: "Fits grade 3" }))
          failures.push(`superintendent propose alignment: ${JSON.stringify(alignSent[1])}`);
        await waitFor(`[...document.querySelectorAll("main button")].some(b => b.textContent === "Retire D.2.9")`);
        await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent === "Retire D.2.9").click()`);
        await waitFor(`!!document.querySelector('input[aria-label="Why retire D.2.9 for Fractions picture book"]')`);
        await page.eval(confirm("Why retire D.2.9 for Fractions picture book", "Old edition"));
        await sentCount(3);
        if (JSON.stringify(alignSent[2]) !== JSON.stringify({ path: "/api/resource-alignments/al1/retire", retire_reason: "Old edition" }))
          failures.push(`superintendent retire alignment: ${JSON.stringify(alignSent[2])}`);
      }
      if (page.errors.length) failures.push(`superintendent resource standards: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/courses` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector('section[aria-label="Resources by state standard"] select[aria-label="State standards set"]')`))) failures.push("teacher: no state standard finder");
      else {
        await page.eval(`(() => { const d = document.querySelector('section[aria-label="Resources by state standard"] details'); d.open = true;
          const s = document.querySelector('select[aria-label="State standards set"]'); s.value = "ss1"; s.dispatchEvent(new Event("change")); })()`);
        await waitFor(`!document.querySelector('select[aria-label="State standard"]').disabled`);
        await page.eval(`(() => { const s = document.querySelector('select[aria-label="State standard"]'); s.value = "st1"; s.dispatchEvent(new Event("change")); })()`);
        if (!(await waitFor(`(document.querySelector('section[aria-label="Resources by state standard"]').innerText || "").includes("Fractions picture book")`)))
          failures.push("teacher: the finder didn't list the resource for 3.4A");
        await axeScan(page, "teacher: resources by state standard", a11y);
      }
      if (alignSent.length !== 3) failures.push(`teacher finder: sent ${JSON.stringify(alignSent.slice(3))}`);
      if (page.errors.length) failures.push(`teacher state standard finder: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); lrn01 = false; lrn02 = false; }
  }
  // LRN-03: the superintendent opens Math 3, sees which standards it covers, approves another leader's proposed set,
  // proposes a third and retires one; the course's teacher reads the coverage with no way to change it. Both pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && courseAlignSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const confirm = confirmJs;
    const card = `document.querySelector('main section[aria-label="State standards for this course"]')`;
    const openCourse = async role => {
      // The superintendent opens courses from the Curriculum tab (they have no Courses tab); the teacher from Courses.
      state.role = role; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${role === "superintendent" ? "standards" : "courses"}` });
      await page.mainText();
      if (!(await waitFor(`[...document.querySelectorAll("button")].some(b => b.textContent.trim() === "Open course")`))) return false;
      await page.eval(`[...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Open course").click()`);
      return waitFor(`(${card}?.innerText || "").includes("Divide within 100.")`);
    };
    withCourse = true; lrn03 = true; courseAlignSent = [];
    try {
      if (!(await openCourse("superintendent"))) failures.push("superintendent: no state standards on Math 3");
      else {
        const t = await page.eval(`${card}.innerText`);
        for (const w of ["TEKS Math (TX Math, 2025)", "1 of 2 standards covered · 1 not covered yet", "3.4A", "2 lessons, 1 assignment", "Covered", "Not covered", "District adoption", "Waiting for approval", "TEKS Algebra (TX Math, 2025)"])
          if (!t.includes(w)) failures.push(`superintendent course standards: "${w}" is missing`);
        await axeScan(page, "superintendent: course state standards", a11y);
        await page.eval(`document.querySelector('button[aria-label="Approve TEKS Algebra (TX Math, 2025) for Math 3"]').click()`);
        await sentCount(1);
        if (JSON.stringify(courseAlignSent[0]) !== JSON.stringify({ path: "/api/learning/curriculum-alignments/ca2/approve" })) failures.push(`superintendent approve course set: ${JSON.stringify(courseAlignSent[0])}`);
        await waitFor(`!!document.querySelector('select[aria-label="State standard set for Math 3"]')`);
        const options = await page.eval(`[...document.querySelector('select[aria-label="State standard set for Math 3"]').options].map(o => o.value).join(",")`);
        if (options !== ",ss3") failures.push(`superintendent propose course set: offered ${options}`);
        await page.eval(`(() => { const s = document.querySelector('select[aria-label="State standard set for Math 3"]'); s.value = "ss3";
          document.querySelector('input[aria-label="Why Math 3 follows it (optional)"]').value = "Geometry unit"; s.form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(2);
        if (JSON.stringify(courseAlignSent[1]) !== JSON.stringify({ path: "/api/learning/courses/k1/curriculum-alignments", state_standard_set_id: "ss3", note: "Geometry unit" }))
          failures.push(`superintendent propose course set: ${JSON.stringify(courseAlignSent[1])}`);
        await waitFor(`!!document.querySelector('button[aria-label="Retire TEKS Math (TX Math, 2025) for Math 3"]')`);
        await page.eval(`document.querySelector('button[aria-label="Retire TEKS Math (TX Math, 2025) for Math 3"]').click()`);
        await waitFor(`!!document.querySelector('input[aria-label="Why Math 3 stops following TEKS Math (TX Math, 2025)"]')`);
        await page.eval(confirm("Why Math 3 stops following TEKS Math (TX Math, 2025)", "New adoption"));
        await sentCount(3);
        if (JSON.stringify(courseAlignSent[2]) !== JSON.stringify({ path: "/api/learning/curriculum-alignments/ca1/retire", retire_reason: "New adoption" }))
          failures.push(`superintendent retire course set: ${JSON.stringify(courseAlignSent[2])}`);
      }
      if (page.errors.length) failures.push(`superintendent course standards: ${page.errors[0].split("\n")[0]}`);
      page.close();

      if (!(await openCourse("teacher"))) failures.push("teacher: no state standards on Math 3");
      else {
        const controls = await page.eval(`[...${card}.querySelectorAll("button, select, input")].length`);
        if (controls) failures.push(`teacher course standards: ${controls} controls show`);
        await axeScan(page, "teacher: course state standards", a11y);
      }
      if (page.errors.length) failures.push(`teacher course standards: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); withCourse = false; lrn03 = false; }
  }
  // LRN-05: the superintendent approves a teacher's question, retires an old one and writes one that names a
  // possible learner (asked, then confirmed); a teacher adds an approved question to a quiz. Both pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && bankSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const confirm = confirmJs;
    const card = `document.querySelector('main section[aria-label="Question bank"]')`;
    lrn05 = true; lrn02 = true; withCourse = true; bankSent = [];
    try {
      state.role = "superintendent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/standards` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("What is 6 × 7?")`))) failures.push("superintendent: no question bank");
      else {
        const t = await page.eval(`${card}.innerText`);
        for (const w of ["Question bank", "Waiting for approval", "Approved", "Multiple choice · Math grade 3 · 2 pts · 1/2 / 1/3 · Answer: 1/2", "Number · Math grade 3 · 1 pt · Answer: 42", "Write a question"])
          if (!t.includes(w)) failures.push(`superintendent question bank: "${w}" is missing`);
        await axeScan(page, "superintendent: question bank", a11y);
        await page.eval(`window.__bankFormBefore = document.getElementById("qb-prompt"); document.querySelector('button[aria-label="Approve question: What is 6 × 7?"]').click()`);
        await sentCount(1);
        if (JSON.stringify(bankSent[0]) !== JSON.stringify({ path: "/api/assessment-bank/items/q1/approve" })) failures.push(`superintendent approve question: ${JSON.stringify(bankSent[0])}`);
        assert.ok(await waitFor(`!!document.getElementById("qb-prompt") && document.getElementById("qb-prompt") !== window.__bankFormBefore && !!document.querySelector('button[aria-label="Retire question: Which fraction is bigger?"]')`), "question bank reload after approval");
        await page.eval(`document.querySelector('button[aria-label="Retire question: Which fraction is bigger?"]').click()`);
        await waitFor(`!!document.querySelector('input[aria-label="Why retire the question: Which fraction is bigger?"]')`);
        await page.eval(`window.__bankFormBefore = document.getElementById("qb-prompt")`);
        await page.eval(confirm("Why retire the question: Which fraction is bigger?", "Replaced by a new item"));
        await sentCount(2);
        if (JSON.stringify(bankSent[1]) !== JSON.stringify({ path: "/api/assessment-bank/items/q2/retire", retire_reason: "Replaced by a new item" }))
          failures.push(`superintendent retire question: ${JSON.stringify(bankSent[1])}`);
        assert.ok(await waitFor(`!!document.getElementById("qb-prompt") && document.getElementById("qb-prompt") !== window.__bankFormBefore`), "question bank reload after retirement");
        const fill = `(() => { document.getElementById("qb-prompt").closest("details").open = true; for (const [id, v] of [["qb-subject", "Math"], ["qb-grade", "3"], ["qb-kind", "mc"], ["qb-prompt", "Alice cuts a pizza. Which piece is bigger?"],
          ["qb-choices", "1/2\\n1/3"], ["qb-answer", "1"], ["qb-points", "2"], ["qb-standard", "ls1"]]) document.getElementById(id).value = v;
          document.getElementById("qb-kind").dispatchEvent(new Event("change")); document.getElementById("qb-prompt").form.querySelector("button[type=submit]").click(); })()`;
        await page.eval(fill);
        await sentCount(3);
        const asked = { path: "/api/assessment-bank/items", subject: "Math", grade_level: "3", kind: "mc", prompt: "Alice cuts a pizza. Which piece is bigger?", points: 2, answer_key: { index: 0 }, choices: ["1/2", "1/3"], standard_id: "ls1" };
        if (JSON.stringify(bankSent[2]) !== JSON.stringify(asked)) failures.push(`superintendent write question: ${JSON.stringify(bankSent[2])}`);
        if (!(await waitFor(`(${card}.innerText || "").includes("These words might be a learner's name: Alice.")`))) failures.push("superintendent write question: no learner-name warning");
        await page.eval(`(() => { document.getElementById("qb-confirm").click(); document.getElementById("qb-prompt").form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(4);
        if (JSON.stringify(bankSent[3]) !== JSON.stringify({ ...asked, confirm_not_students: true })) failures.push(`superintendent confirm question: ${JSON.stringify(bankSent[3])}`);
      }
      if (page.errors.length) failures.push(`superintendent question bank: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/courses` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Write a question")`))) failures.push("teacher: no question bank on Courses");
      else if (await page.eval(`!!${card}.querySelector('button[aria-label^="Approve question"], button[aria-label^="Retire question"]')`)) failures.push("teacher question bank: approve or retire shows");
      await page.eval(`[...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Open course").click()`);
      if (!(await waitFor(`!!document.querySelector('select[aria-label="Question from the bank for Fractions quiz"]')`))) failures.push("teacher: no bank picker on the quiz");
      else {
        await page.eval(`(() => { const s = document.querySelector('select[aria-label="Question from the bank for Fractions quiz"]'); s.closest("details").open = true; s.value = "q2";
          s.form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(5);
        if (JSON.stringify(bankSent[4]) !== JSON.stringify({ path: "/api/assignments/qz1/quiz-items/from-bank", bank_item_id: "q2" })) failures.push(`teacher add from bank: ${JSON.stringify(bankSent[4])}`);
        await axeScan(page, "teacher: quiz with the question bank", a11y);
      }
      if (page.errors.length) failures.push(`teacher question bank: ${page.errors[0].split("\n")[0]}`);
      page.close();

      // A principal has a Courses tab with the whole bank too (Mathew, Dec 19).
      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/courses` });
      await page.mainText();
      if (!(await waitFor(`(${card}?.innerText || "").includes("Write a question")`))) failures.push("principal: no question bank on Courses");
      else if (await page.eval(`!!${card}.querySelector('button[aria-label^="Approve question"]')`)) failures.push("principal question bank: Approve shows");
      if (page.errors.length) failures.push(`principal question bank: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); lrn05 = false; lrn02 = false; withCourse = false; }
  }
  // LRN-06 slice 2: a teacher makes a group, places a learner, makes a quiz, makes and changes a version and is told plainly
  // that a version with work can't be deleted; a learner and a parent see their version's instructions and never a group.
  // Every screen passes axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && lrn06Sent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const sent = (i, want, what) => { if (JSON.stringify(lrn06Sent[i]) !== JSON.stringify(want)) failures.push(`${what}: ${JSON.stringify(lrn06Sent[i])}`); };
    const toastSays = text => waitFor(`(document.getElementById("toast")?.textContent || "").includes(${jsLiteral(text)})`);
    const groups = `document.querySelector('main section[aria-label="Groups"]')`, versions = `document.querySelector('main section[aria-label="Versions"]')`;
    const click = label => page.eval(`document.querySelector(${jsLiteral(`button[aria-label="${label}"]`)}).click()`);
    lrn06 = true; lrn06Sent = []; lrn06Trail = [];
    try {
      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/courses` });
      await page.mainText();
      await waitFor(`[...document.querySelectorAll("button")].some(b => b.textContent.trim() === "Open course")`);
      await page.eval(`[...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Open course").click()`);
      if (!(await waitFor(`(${groups}?.innerText || "").includes("Extra practice")`))) failures.push("teacher: no Groups card on Math 3");
      else {
        const text = await page.eval(`${groups}.innerText`);
        for (const w of ["Only staff see groups", "Alice A", "Extension", "No learners yet.", "Make group"]) if (!text.includes(w)) failures.push(`teacher groups: "${w}" is missing`);
        if (!(await page.eval(`!!document.querySelector('main section[aria-label="New assignment"]')`))) failures.push("teacher: no New assignment card");
        if (!(await page.eval(`!!document.querySelector('button[aria-label="Publish: Fractions quiz"]')`))) failures.push("teacher: no Publish on the draft quiz");
        await page.eval(`document.querySelectorAll('main section[aria-label="Groups"] details, main section[aria-label="New assignment"] details').forEach(d => { d.open = true; })`);
        await axeScan(page, "teacher: course groups and new assignment", a11y);
        await page.eval(`(() => { const i = document.getElementById("grp-new-k1"); i.value = "Challenge"; i.form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(1);
        sent(0, { method: "POST", path: "/api/learning/courses/k1/groups", name: "Challenge" }, "teacher make group");
        await toastSays("Group made.");
        await waitFor(`!!document.getElementById("grp-g1-st2")`);
        await page.eval(`(() => { const b = document.getElementById("grp-g1-st2"); b.closest("details").open = true; b.checked = true; b.form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(2);
        sent(1, { method: "PUT", path: "/api/learning/groups/g1/members", studentIds: ["st1", "st2"] }, "teacher place learners");
        await toastSays("Saved who is in Extra practice.");
        await waitFor(`!!document.getElementById("na-kind-k1")`);
        await page.eval(`(() => { const k = document.getElementById("na-kind-k1"); k.closest("details").open = true; k.value = "quiz"; k.dispatchEvent(new Event("change"));
          const q = document.getElementById("na-q-k1-1-kind"); q.value = "numeric"; q.dispatchEvent(new Event("change"));
          for (const [id, v] of [["na-title-k1", "Halves check"], ["na-instructions-k1", "Answer each one."], ["na-q-k1-1-prompt", "Half of 8?"], ["na-q-k1-1-answer", "4"], ["na-q-k1-1-points", "2"]])
            document.getElementById(id).value = v;
          document.getElementById("na-title-k1").form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(3);
        sent(2, { method: "POST", path: "/api/learning/assignments", courseId: "k1", kind: "quiz", title: "Halves check", instructions: "Answer each one.", dueAt: null, status: "draft",
          items: [{ kind: "numeric", prompt: "Half of 8?", points: 2, key: { value: 4 } }] }, "teacher make quiz");
        await toastSays("Saved as a draft.");
      }
      if (page.errors.length) failures.push(`teacher course groups: ${page.errors[0].split("\n")[0]}`);
      await waitFor(`!!document.querySelector('button[aria-label="Open quiz: Fractions quiz"]')`);
      await click("Open quiz: Fractions quiz");
      if (!(await waitFor(`(${versions}?.innerText || "").includes("Extra practice")`))) failures.push("teacher: no Versions card on the quiz");
      else {
        const text = await page.eval(`${versions}.innerText`);
        for (const w of ["Use the fraction strips.", "1 question of its own", "The assignment's due date", "Points and grade category stay the same"])
          if (!text.includes(w)) failures.push(`teacher versions: "${w}" is missing`);
        await page.eval(`${versions}.querySelectorAll("details").forEach(d => { d.open = true; })`);
        await axeScan(page, "teacher: assignment versions", a11y);
        await page.eval(`(() => { const g = document.getElementById("ver-group-new"); g.value = "g2"; document.getElementById("ver-instructions-new").value = "Try the harder set."; g.form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(4);
        sent(3, { method: "POST", path: "/api/learning/assignments/qz6/versions", instructions: "Try the harder set.", dueAt: null, groupId: "g2" }, "teacher make version");
        await toastSays("Version made.");
        await waitFor(`!!document.getElementById("ver-instructions-v1")`);
        // Only the instructions change: the questions aren't sent, so a version with work can still be changed.
        await page.eval(`(() => { const i = document.getElementById("ver-instructions-v1"); i.closest("details").open = true; i.value = "Use strips and a number line."; i.form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(5);
        sent(4, { method: "PATCH", path: "/api/learning/versions/v1", instructions: "Use strips and a number line.", dueAt: null }, "teacher change version");
        await toastSays("Version saved.");
        await waitFor(`!!document.querySelector('button[aria-label="Delete the version for Extra practice"]')`);
        await click("Delete the version for Extra practice");
        await waitFor(`!!document.querySelector("dialog[open] button[type=submit]")`);
        await page.eval(`document.querySelector("dialog[open] button[type=submit]").click()`);
        await sentCount(6);
        sent(5, { method: "DELETE", path: "/api/learning/versions/v1" }, "teacher delete version");
        if (!(await toastSays("Work is already recorded on this version"))) failures.push("teacher delete version: the 409 isn't shown in plain words");
      }
      if (page.errors.length) failures.push(`teacher versions: ${page.errors[0].split("\n")[0]}`);
      page.close();

      for (const role of ["pupil", "parent"]) {
        state.role = role; page = await Page.open(chrome.port);
        // A family opens Grades & progress from Children (they have no Courses tab).
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${role === "pupil" ? "courses" : "children"}` });
        await page.mainText();
        if (role === "pupil") {
          await waitFor(`[...document.querySelectorAll("button")].some(b => b.textContent.trim() === "Open course")`);
          await page.eval(`[...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Open course").click()`);
          if (!(await waitFor(`!!document.querySelector('button[aria-label="Open quiz: Fractions quiz"]')`))) failures.push("pupil: no quiz on Math 3");
          const text = await page.eval(`document.getElementById("main").innerText`);
          if (/Extra practice|Extension|Groups|New assignment/.test(text)) failures.push("pupil course: a group or a staff card shows");
          await click("Open quiz: Fractions quiz");
        } else {
          if (await waitFor(`!!document.querySelector('button[aria-label="Grades & progress: Alice A"]')`)) await click("Grades & progress: Alice A");
          if (!(await waitFor(`!!document.querySelector('button[aria-label="Open: Fractions quiz"]')`))) failures.push("parent: no quiz in Grades & progress");
          await click("Open: Fractions quiz");
        }
        if (!(await waitFor(`(document.getElementById("main")?.innerText || "").includes("Use the fraction strips.")`))) failures.push(`${role}: their version's instructions don't show`);
        else {
          const text = await page.eval(`document.getElementById("main").innerText`);
          if (/Extra practice|Extension|Versions|g1|v1/.test(text)) failures.push(`${role} quiz: a group or version shows`);
          await axeScan(page, `${role}: their version of a quiz`, a11y);
        }
        if (page.errors.length) failures.push(`${role} version: ${page.errors[0].split("\n")[0]}`);
        page.close();
      }
      if (lrn06Trail.some(r => r === "pupil" || r === "parent")) failures.push(`a learner or family screen asked for groups: ${lrn06Trail.join(",")}`);
    } finally { page?.close(); lrn06 = false; }
  }
  // LRN-13: a teacher reads their own verified credits; the superintendent publishes an activity, records a completion,
  // voids one and adds an activity. Both pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && ceSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const mineCard = `document.querySelector('main section[aria-label="My continuing education"]')`, card = `document.querySelector('main section[aria-label="Continuing education activities"]')`;
    lrn13 = true; ceSent = [];
    try {
      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/staffing` });
      await page.mainText();
      if (!(await waitFor(`(${mineCard}?.innerText || "").includes("2026-2027: 3 contact hours")`))) failures.push("teacher: no continuing education credits");
      else {
        const t = await page.eval(`${mineCard}.innerText`);
        for (const w of ["Attendance roster verified", "Verified", "Voided"]) if (!t.includes(w)) failures.push(`teacher continuing education: "${w}" is missing`);
        if (await page.eval(`!!${card}`)) failures.push("teacher: sees the continuing education activities");
        await axeScan(page, "teacher: my continuing education", a11y);
      }
      if (page.errors.length) failures.push(`teacher continuing education: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "superintendent"; mockSchool = null; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/staffing` });
      await page.mainText();
      const draft = "Mandated reporter training · 2 contact hours · Self-paced online · State education agency";
      const live = "Literacy instruction · 3 contact hours · In person · District";
      if (!(await waitFor(`!!document.querySelector('button[aria-label="Publish ${draft}"]')`))) failures.push("superintendent: no continuing education activities");
      else {
        await page.eval(`document.querySelector('button[aria-label="Publish ${draft}"]').click()`);
        await sentCount(1);
        if (JSON.stringify(ceSent[0]) !== JSON.stringify({ path: "/api/staff/continuing-education/activities/ce2/publish" })) failures.push(`superintendent publish activity: ${JSON.stringify(ceSent[0])}`);
        await waitFor(`!!document.querySelector('button[aria-label="Completions for ${live}"]')`);
        await page.eval(`document.querySelector('button[aria-label="Completions for ${live}"]').click()`);
        if (!(await waitFor(`!!document.querySelector('select[aria-label="Why void Teacher S1\\'s completion"]')`))) failures.push("superintendent: completions didn't open");
        else {
          await axeScan(page, "superintendent: continuing education completions", a11y);
          await page.eval(`(() => { document.querySelector('select[aria-label="Why void Teacher S1\\'s completion"]').value = "duplicate_record";
            document.querySelector('button[aria-label="Void Teacher S1\\'s completion"]').click(); })()`);
          await sentCount(2);
          if (JSON.stringify(ceSent[1]) !== JSON.stringify({ path: "/api/staff/continuing-education/completions/cc1/void", reason_code: "duplicate_record" }))
            failures.push(`superintendent void completion: ${JSON.stringify(ceSent[1])}`);
          await waitFor(`!!document.getElementById("ce-who-ce1")`);
          await page.eval(`(() => { document.getElementById("ce-who-ce1").value = "u-teacher"; document.getElementById("ce-day-ce1").value = "2026-10-01";
            document.getElementById("ce-how-ce1").value = "certificate_viewed"; document.getElementById("ce-who-ce1").form.querySelector("button[type=submit]").click(); })()`);
          await sentCount(3);
          if (JSON.stringify(ceSent[2]) !== JSON.stringify({ path: "/api/staff/continuing-education/activities/ce1/completions", staff_user_id: "u-teacher", completed_on: "2026-10-01", verification_code: "certificate_viewed" }))
            failures.push(`superintendent record completion: ${JSON.stringify(ceSent[2])}`);
        }
        await page.eval(`(() => { for (const [id, v] of [["ce-topic", "special_education"], ["ce-type", "ceu"], ["ce-amount", "1.5"], ["ce-delivery", "blended"], ["ce-provider", "accredited_university"]])
          document.getElementById(id).value = v; document.getElementById("ce-topic").form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(4);
        if (JSON.stringify(ceSent[3]) !== JSON.stringify({ path: "/api/staff/continuing-education/activities", topic_code: "special_education", credit_type: "ceu", credit_amount: 1.5, delivery_code: "blended", provider_code: "accredited_university" }))
          failures.push(`superintendent add activity: ${JSON.stringify(ceSent[3])}`);
      }
      if (page.errors.length) failures.push(`superintendent continuing education: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); lrn13 = false; mockSchool = "s1"; }
  }
  // ATH-14 part A: the athletic director's dashboard shows each sport, the schedule with officials, a team's eligibility
  // on request, and adds a game; a principal reads it with no Add game; a parent has none. Passes axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && dashSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const card = `document.querySelector('main section[aria-label="Athletic director dashboard"]')`;
    const open = async role => { state.role = role; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` }); await page.mainText(); };
    ath03 = true; ath14 = true; dashSent = [];
    try {
      await open("teacher");
      if (!(await waitFor(`(${card}?.innerText || "").includes("1 official approved, 1 waiting")`))) failures.push("athletic director: no dashboard with officials status");
      else {
        const t = await page.eval(`${card}.innerText`);
        for (const w of ["Falcons Soccer", "2 on the roster · 1 upcoming", "Friday Night Football", "Main field"]) if (!t.includes(w)) failures.push(`athletic director dashboard: "${w}" is missing`);
        await page.eval(`document.querySelector('button[aria-label="Eligibility for Falcons Soccer"]').click()`);
        if (!(await waitFor(`(${card}.innerText || "").includes("1 eligible · 1 not eligible · 0 not enough records")`))) failures.push("athletic director: eligibility didn't load");
        else if (!(await page.eval(`${card}.innerText.includes("Attendance below the district minimum")`))) failures.push("athletic director eligibility: the reason is missing");
        else if (!(await page.eval(`${card}.innerText.includes("Physical expires on 3 Mar 2027")`))) failures.push("athletic director eligibility: the ATH-07 physical warning is missing");
        await axeScan(page, "athletic director: dashboard", a11y);
        await page.eval(`document.querySelector('button[aria-label="Add a game or event for Falcons Soccer"]').click()`);
        await waitFor(`!!document.getElementById("ad-title-a1")`);
        await page.eval(`(() => { for (const [id, v] of [["ad-title-a1", "vs. Oak Middle"], ["ad-start-a1", "2027-03-05T16:00"], ["ad-end-a1", "2027-03-05T18:00"], ["ad-venue-a1", "Main field"]])
          document.getElementById(id).value = v; document.getElementById("ad-title-a1").form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(1);
        const want = { path: "/api/activities/a1/events", title: "vs. Oak Middle", startsAt: new Date("2027-03-05T16:00").toISOString(), endsAt: new Date("2027-03-05T18:00").toISOString(), venue: "Main field", eventKind: "sport" };
        if (JSON.stringify(dashSent[0]) !== JSON.stringify(want)) failures.push(`athletic director add game: ${JSON.stringify(dashSent[0])}`);
      }
      if (page.errors.length) failures.push(`athletic director dashboard: ${page.errors[0].split("\n")[0]}`);
      page.close();

      await open("principal");
      if (!(await waitFor(`!!${card}`))) failures.push("principal: no athletic director dashboard");
      else if (await page.eval(`!!${card}.querySelector('button[aria-label^="Add a game"]')`)) failures.push("principal dashboard: Add game shows");
      page.close();

      await open("parent");
      if (await page.eval(`!!${card}`)) failures.push("parent: sees the athletic director dashboard");
    } finally { page?.close(); ath03 = false; ath14 = false; }
  }
  // LRN-09: the superintendent sets a draft program's bands, publishes it and adds one; a principal reads results with
  // the district's band label, voids one with a reason and records one; a teacher sees no results. Both pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && readingProgramSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const programs = `document.querySelector('main section[aria-label="Reading screening programs"]')`, results = `document.querySelector('main section[aria-label="Reading screening results"]')`;
    const confirm = confirmJs;
    lrn09 = true; readingProgramSent = [];
    try {
      state.role = "superintendent"; mockSchool = null; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/standards` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector('button[aria-label="Bands for Fluency Screen"]')`))) failures.push("superintendent: no reading programs");
      else {
        const t = await page.eval(`${programs}.innerText`);
        for (const w of ["Phonics Check · Letter Sounds · grades K to 3", "Published", "Draft"]) if (!t.includes(w)) failures.push(`reading programs: "${w}" is missing`);
        await page.eval(`document.querySelector('button[aria-label="Bands for Fluency Screen"]').click()`);
        if (!(await waitFor(`!!document.querySelector('input[aria-label="Band 1 label"]')`))) failures.push("superintendent: the band editor didn't open");
        else {
          await axeScan(page, "superintendent: reading program bands", a11y);
          await page.eval(`(() => { const set = (l, v) => { document.querySelector('input[aria-label="' + l + '"]').value = v; };
            set("Band 1 label", "Below benchmark"); set("Band 1 lowest score", "0"); set("Band 1 score it stops below", "60");
            document.querySelector('input[aria-label="Band 1 label"]').form.querySelector("button[type=submit]").click(); })()`);
          await sentCount(1);
          if (JSON.stringify(readingProgramSent[0]) !== JSON.stringify({ method: "PUT", path: "/api/learning/reading-programs/rp2/bands", bands: [{ label: "Below benchmark", min_score: 0, max_score: 60 }] }))
            failures.push(`superintendent save bands: ${JSON.stringify(readingProgramSent[0])}`);
        }
        await waitFor(`!!document.querySelector('button[aria-label="Publish Fluency Screen"]')`);
        await page.eval(`document.querySelector('button[aria-label="Publish Fluency Screen"]').click()`);
        await sentCount(2);
        if (JSON.stringify(readingProgramSent[1]) !== JSON.stringify({ method: "POST", path: "/api/learning/reading-programs/rp2/publish" })) failures.push(`superintendent publish program: ${JSON.stringify(readingProgramSent[1])}`);
        await waitFor(`!!document.getElementById("rp-name")`);
        await page.eval(`(() => { for (const [id, v] of [["rp-name", "Spring Words"], ["rp-screener", "Word Reading"], ["rp-min", "1"], ["rp-max", "4"]])
          document.getElementById(id).value = v; document.getElementById("rp-name").form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(3);
        if (JSON.stringify(readingProgramSent[2]) !== JSON.stringify({ method: "POST", path: "/api/learning/reading-programs", name: "Spring Words", screener_name: "Word Reading", grade_min: "1", grade_max: "4" }))
          failures.push(`superintendent add program: ${JSON.stringify(readingProgramSent[2])}`);
      }
      if (page.errors.length) failures.push(`superintendent reading programs: ${page.errors[0].split("\n")[0]}`);
      page.close(); mockSchool = "s1"; readingProgramSent = [];

      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/interventions` });
      await page.mainText();
      if (!(await waitFor(`(${results}?.innerText || "").includes("Alice A · 52 · On benchmark")`))) failures.push("principal: no reading results with the band label");
      else {
        const t = await page.eval(`${results}.innerText`);
        for (const w of ["Ben B · 31 · Needs support", "voided: Wrong student", "Voided", "Recorded"]) if (!t.includes(w)) failures.push(`principal reading results: "${w}" is missing`);
        for (const w of ["risk", "rank", "predict"]) if (t.toLowerCase().includes(w)) failures.push(`principal reading results: shows "${w}"`);
        if (await page.eval(`!!${programs}`)) failures.push("principal: sees the reading program manager");
        await axeScan(page, "principal: reading results", a11y);
        await page.eval(`document.querySelector('button[aria-label="Void Alice A\\'s Fall result"]').click()`);
        await page.eval(confirm("Why void Alice A's result", "Scored the wrong form"));
        await sentCount(1);
        if (JSON.stringify(readingProgramSent[0]) !== JSON.stringify({ method: "POST", path: "/api/learning/reading-results/rr1/void", reason: "Scored the wrong form" }))
          failures.push(`principal void result: ${JSON.stringify(readingProgramSent[0])}`);
        await waitFor(`!!document.getElementById("rr-find")`);
        await page.eval(`(() => { document.getElementById("rr-find").value = "ali"; document.getElementById("rr-find").nextElementSibling.click(); })()`);
        await waitFor(`document.getElementById("rr-student").value === "st1"`);
        await page.eval(`(() => { document.getElementById("rr-score").value = "47.5"; document.getElementById("rr-when").value = "winter"; document.getElementById("rr-day").value = "2026-12-01";
          document.getElementById("rr-score").form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(2);
        if (JSON.stringify(readingProgramSent[1]) !== JSON.stringify({ method: "POST", path: "/api/learning/reading-programs/rp1/results", student_id: "st1", score: 47.5, screening_window: "winter", administered_on: "2026-12-01" }))
          failures.push(`principal record result: ${JSON.stringify(readingProgramSent[1])}`);
      }
      if (page.errors.length) failures.push(`principal reading results: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/interventions` });
      await page.mainText(); await new Promise(r => setTimeout(r, 500));
      if (await page.eval(`!!${results}`)) failures.push("teacher: sees reading screening results");
    } finally { page?.close(); lrn09 = false; mockSchool = "s1"; }
  }
  // LRN-11: a counselor records a student's completion and voids a record with a fixed reason; the superintendent
  // publishes, retires and adds milestones and filters records by school; a principal can't change the catalog;
  // a teacher has no card. Factual records only. Pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && readinessSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const card = `document.querySelector('main section[aria-label="College and career milestones"]')`;
    const open = async role => { state.role = role; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/interventions` }); await page.mainText(); };
    lrn11 = true; readinessSent = []; readinessQueries = [];
    try {
      await open("counselor");
      if (!(await waitFor(`!!document.querySelector('button[aria-label="Records for Completed the FAFSA"]')`))) failures.push("counselor: no college and career milestones");
      else {
        const t = await page.eval(`${card}.innerText`);
        for (const w of ["Grades 11–12", "Attended a career fair", "No scores, predictions or rankings"]) if (!t.includes(w)) failures.push(`counselor milestones: "${w}" is missing`);
        for (const w of ["score", "rank", "on track", "at risk"]) if (t.replace("No scores, predictions or rankings", "").toLowerCase().includes(w)) failures.push(`counselor milestones: shows "${w}"`);
        if (await page.eval(`!!${card}.querySelector('button[aria-label^="Publish"], button[aria-label^="Retire"], #rm-code')`)) failures.push("counselor: can change the catalog");
        await page.eval(`document.querySelector('button[aria-label="Records for Completed the FAFSA"]').click()`);
        if (!(await waitFor(`!!document.querySelector('select[aria-label="Why void Alice A\\'s record"]')`))) failures.push("counselor: records didn't open");
        else {
          const r = await page.eval(`${card}.innerText`);
          for (const w of ["Alice A", "2026-2027", "Recorded", "Voided", "voided: Duplicate"]) if (!r.includes(w)) failures.push(`counselor records: "${w}" is missing`);
          if (await page.eval(`!!document.querySelector('select[aria-label="Why void Ben B\\'s record"]')`)) failures.push("counselor: a voided record offers Void");
          await axeScan(page, "counselor: college and career records", a11y);
          await page.eval(`(() => { document.querySelector('select[aria-label="Why void Alice A\\'s record"]').value = "incorrect_record";
            document.querySelector('button[aria-label="Void Alice A\\'s record"]').click(); })()`);
          await sentCount(1);
          if (JSON.stringify(readinessSent[0]) !== JSON.stringify({ path: "/api/learning/readiness-records/rr1/void", reason: "incorrect_record" })) failures.push(`counselor void record: ${JSON.stringify(readinessSent[0])}`);
          await waitFor(`!!document.getElementById("rm-find-rm1")`);
          await page.eval(`(() => { document.getElementById("rm-find-rm1").value = "ben"; document.getElementById("rm-find-rm1").nextElementSibling.click(); })()`);
          await waitFor(`document.getElementById("rm-who-rm1").value === "st2"`);
          await page.eval(`(() => { document.getElementById("rm-day-rm1").value = "2026-10-01"; document.getElementById("rm-who-rm1").form.querySelector("button[type=submit]").click(); })()`);
          await sentCount(2);
          if (JSON.stringify(readinessSent[1]) !== JSON.stringify({ path: "/api/learning/readiness-milestones/rm1/records", student_id: "st2", completed_on: "2026-10-01" }))
            failures.push(`counselor record completion: ${JSON.stringify(readinessSent[1])}`);
          const year = await page.eval(`document.getElementById("rm-year-rm1").options[2].value`);
          readinessQueries = [];
          await page.eval(`(() => { const y = document.getElementById("rm-year-rm1"); y.value = ${jsLiteral(year)}; y.dispatchEvent(new Event("change")); })()`);
          for (let i = 0; i < 30 && !readinessQueries.length; i++) await new Promise(r => setTimeout(r, 100));
          if (readinessQueries[0] !== `school_year=${year}`) failures.push(`counselor school year filter: ${JSON.stringify(readinessQueries)}`);
          if (await page.eval(`!!document.getElementById("rm-school-rm1")`)) failures.push("counselor: offered a school filter");
        }
      }
      if (page.errors.length) failures.push(`counselor milestones: ${page.errors[0].split("\n")[0]}`);
      page.close();

      mockSchool = null; readinessSent = []; await open("superintendent");
      if (!(await waitFor(`!!document.querySelector('button[aria-label="Publish Attended a career fair"]')`))) failures.push("superintendent: no milestone catalog");
      else {
        await axeScan(page, "superintendent: college and career milestones", a11y);
        await page.eval(`document.querySelector('button[aria-label="Publish Attended a career fair"]').click()`);
        await sentCount(1);
        if (JSON.stringify(readinessSent[0]) !== JSON.stringify({ path: "/api/learning/readiness-milestones/rm2/publish" })) failures.push(`superintendent publish milestone: ${JSON.stringify(readinessSent[0])}`);
        await waitFor(`!!document.querySelector('button[aria-label="Retire Completed the FAFSA"]')`);
        await page.eval(`document.querySelector('button[aria-label="Retire Completed the FAFSA"]').click()`);
        await sentCount(2);
        if (JSON.stringify(readinessSent[1]) !== JSON.stringify({ path: "/api/learning/readiness-milestones/rm1/retire" })) failures.push(`superintendent retire milestone: ${JSON.stringify(readinessSent[1])}`);
        await waitFor(`!!document.getElementById("rm-code")`);
        const codes = await page.eval(`[...document.getElementById("rm-code").options].map(o => o.value).join(",")`);
        if (codes.includes("fafsa_completed") || codes.includes("career_fair_attended") || !codes.includes("job_shadow_completed")) failures.push(`superintendent: add offers ${codes}`);
        await page.eval(`(() => { document.getElementById("rm-code").value = "job_shadow_completed"; document.getElementById("rm-grade-min").value = "10";
          document.getElementById("rm-grade-max").value = "12"; document.getElementById("rm-code").form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(3);
        if (JSON.stringify(readinessSent[2]) !== JSON.stringify({ path: "/api/learning/readiness-milestones", code: "job_shadow_completed", grade_min: "10", grade_max: "12" }))
          failures.push(`superintendent add milestone: ${JSON.stringify(readinessSent[2])}`);
        await waitFor(`!!document.querySelector('button[aria-label="Records for Completed the FAFSA"]')`);
        await page.eval(`document.querySelector('button[aria-label="Records for Completed the FAFSA"]').click()`);
        if (!(await waitFor(`!!document.getElementById("rm-school-rm1")`))) failures.push("superintendent: no school filter");
        else {
          if (!(await waitFor(`${card}.innerText.includes("Maple")`))) failures.push("superintendent records: the school name is missing");
          readinessQueries = [];
          await page.eval(`(() => { const s = document.getElementById("rm-school-rm1"); s.value = "s2"; s.dispatchEvent(new Event("change")); })()`);
          for (let i = 0; i < 30 && !readinessQueries.length; i++) await new Promise(r => setTimeout(r, 100));
          if (readinessQueries[0] !== "school_id=s2") failures.push(`superintendent school filter: ${JSON.stringify(readinessQueries)}`);
        }
      }
      if (page.errors.length) failures.push(`superintendent milestones: ${page.errors[0].split("\n")[0]}`);
      page.close(); mockSchool = "s1";

      await open("principal");
      if (!(await waitFor(`!!document.querySelector('button[aria-label="Records for Completed the FAFSA"]')`))) failures.push("principal: no college and career milestones");
      else if (await page.eval(`!!${card}.querySelector('button[aria-label^="Publish"], button[aria-label^="Retire"], #rm-code')`)) failures.push("principal: can change the catalog");
      page.close();

      readinessQueries = []; await open("teacher");
      await waitFor(`!!document.querySelector("main h2")`);
      if (await page.eval(`!!${card}`)) failures.push("teacher: sees the college and career milestones");
    } finally { page?.close(); lrn11 = false; mockSchool = "s1"; }
  }
  // LRN-12: a counselor voids a student's workforce credential and records one; the superintendent publishes a
  // draft and adds a credential to the catalog; a teacher on Student support sees no card. Both pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && wfcSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const card = `document.querySelector('main section[aria-label="Workforce credentials"]')`, osha = "OSHA 10-Hour General Industry";
    const open = async role => { state.role = role; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/interventions` }); await page.mainText(); };
    lrn12 = true; wfcSent = [];
    try {
      await open("counselor");
      if (!(await waitFor(`!!document.querySelector('button[aria-label="Records for ${osha}"]')`))) failures.push("counselor: no workforce credentials");
      else {
        if (await page.eval(`!!${card}.querySelector('button[aria-label^="Publish"], button[aria-label^="Retire"], #wfc-code')`)) failures.push("counselor workforce credentials: catalog controls show");
        await page.eval(`document.querySelector('button[aria-label="Records for ${osha}"]').click()`);
        if (!(await waitFor(`!!document.querySelector('select[aria-label="Why void Alice A\\'s record"]')`))) failures.push("counselor: workforce credential records didn't open");
        else {
          const t = await page.eval(`${card}.innerText`);
          for (const w of ["2026-2027 · Certificate viewed", "voided: Wrong credential", "Verified", "Voided"]) if (!t.includes(w)) failures.push(`counselor workforce credentials: "${w}" is missing`);
          if (await page.eval(`!!document.querySelector('select[aria-label="Why void Ben B\\'s record"]')`)) failures.push("counselor workforce credentials: a voided record can be voided again");
          await axeScan(page, "counselor: workforce credential records", a11y);
          await page.eval(`(() => { document.querySelector('select[aria-label="Why void Alice A\\'s record"]').value = "wrong_student";
            document.querySelector('button[aria-label="Void Alice A\\'s record"]').click(); })()`);
          await sentCount(1);
          if (JSON.stringify(wfcSent[0]) !== JSON.stringify({ path: "/api/learning/workforce-credential-attainments/sa1/void", reason_code: "wrong_student" }))
            failures.push(`counselor void workforce credential: ${JSON.stringify(wfcSent[0])}`);
          await waitFor(`!!document.getElementById("wfc-find-wc1")`);
          await page.eval(`(() => { const f = document.getElementById("wfc-find-wc1"); f.value = "ben"; f.form.querySelector("button[type=submit]").click(); })()`);
          if (!(await waitFor(`!!document.querySelector('#wfc-student-wc1 option[value="st2"]')`))) failures.push("counselor: student search found no one");
          else if (await page.eval(`!!document.querySelector('#wfc-student-wc1 option[value="st1"]')`)) failures.push("counselor student search: shows a student who doesn't match");
          await page.eval(`(() => { document.getElementById("wfc-student-wc1").value = "st2"; document.getElementById("wfc-earned-wc1").value = "2026-10-02";
            document.getElementById("wfc-expires-wc1").value = "2028-10-02"; document.getElementById("wfc-how-wc1").value = "issuer_portal_verified";
            document.getElementById("wfc-student-wc1").form.querySelector("button[type=submit]").click(); })()`);
          await sentCount(2);
          if (JSON.stringify(wfcSent[1]) !== JSON.stringify({ path: "/api/learning/workforce-credentials/wc1/attainments", student_id: "st2", earned_on: "2026-10-02", expires_on: "2028-10-02", verification_code: "issuer_portal_verified" }))
            failures.push(`counselor record workforce credential: ${JSON.stringify(wfcSent[1])}`);
        }
      }
      if (page.errors.length) failures.push(`counselor workforce credentials: ${page.errors[0].split("\n")[0]}`);
      page.close();

      mockSchool = null; await open("superintendent");
      if (!(await waitFor(`!!document.querySelector('button[aria-label="Publish CompTIA A+"]')`))) failures.push("superintendent: no workforce credential catalog");
      else {
        await axeScan(page, "superintendent: workforce credential catalog", a11y);
        if (await page.eval(`!!document.querySelector('#wfc-code option[value="osha_10_general_industry"]')`)) failures.push("superintendent workforce credentials: a published code can be added again");
        await page.eval(`document.querySelector('button[aria-label="Publish CompTIA A+"]').click()`);
        await sentCount(3);
        if (JSON.stringify(wfcSent[2]) !== JSON.stringify({ path: "/api/learning/workforce-credentials/wc2/publish" })) failures.push(`superintendent publish workforce credential: ${JSON.stringify(wfcSent[2])}`);
        await waitFor(`!!document.getElementById("wfc-code")`);
        await page.eval(`(() => { const c = document.getElementById("wfc-code"); c.value = "nccer_core"; c.form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(4);
        if (JSON.stringify(wfcSent[3]) !== JSON.stringify({ path: "/api/learning/workforce-credentials", credential_code: "nccer_core" })) failures.push(`superintendent add workforce credential: ${JSON.stringify(wfcSent[3])}`);
      }
      if (page.errors.length) failures.push(`superintendent workforce credentials: ${page.errors[0].split("\n")[0]}`);
      page.close(); mockSchool = "s1";

      await open("teacher");
      await waitFor(`(document.querySelector("main")?.innerText || "").includes("Support teams")`);
      if (await page.eval(`!!${card}`)) failures.push("teacher: sees workforce credentials");
    } finally { page?.close(); lrn12 = false; mockSchool = "s1"; }
  }
  // LRN-08: a counselor reads a support plan's progress measures (baseline, target and a text table of values),
  // records a value, retires a measure with a reason and adds one; a teacher who isn't on the plan sees no measures.
  // Observed values only: no predictions or labels about the child. Pass axe.
  {
    let page;
    const confirm = confirmJs;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && pmSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const panel = `document.querySelector('[data-plan-measures="p8"]')`, name = "Words read correctly (words per minute)", base = "/api/interventions/plans/p8/measures";
    lrn08 = true; pmSent = [];
    try {
      state.role = "counselor"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/interventions` });
      await page.mainText();
      if (!(await waitFor(`(${panel}?.innerText || "").includes("${name}")`))) failures.push("counselor: no progress measures on the support plan");
      else {
        const t = await page.eval(`${panel}.innerText`);
        for (const w of ["Baseline 42 · target 70", "2 recorded · latest 55", "Read the passage twice", "Retired", "Duplicate of the reading measure", "No values recorded yet."])
          if (!t.includes(w)) failures.push(`counselor progress measures: "${w}" is missing`);
        for (const w of ["risk", "predict", "trend", "projected", "on track"]) if (t.toLowerCase().includes(w)) failures.push(`counselor progress measures: shows "${w}"`);
        if (!(await page.eval(`${panel}.querySelectorAll("table tbody tr").length === 2 && !!${panel}.querySelector("table caption")`))) failures.push("counselor: the values aren't in a captioned table");
        if (await page.eval(`!!document.querySelector('button[aria-label="Retire Reading errors (errors per passage)"], #pm-value-m0')`)) failures.push("counselor: a retired measure can still change");
        await axeScan(page, "counselor: support plan progress measures", a11y);
        const day = await page.eval(`document.getElementById("pm-day-m1").value`);
        await page.eval(`(() => { document.getElementById("pm-value-m1").value = "58"; document.getElementById("pm-value-m1").form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(1);
        if (JSON.stringify(pmSent[0]) !== JSON.stringify({ path: `${base}/m1/points`, observed_on: day, value: 58 })) failures.push(`counselor record value: ${JSON.stringify(pmSent[0])}`);
        // Each write reloads the measures; wait for the fresh list before the next one.
        await waitFor(`document.getElementById("pm-value-m1")?.value === ""`);
        await page.eval(`document.querySelector('button[aria-label="Retire ${name}"]').click()`);
        await page.eval(confirm(`Why retire ${name}?`, "Switched to a fluency probe"));
        await sentCount(2);
        if (JSON.stringify(pmSent[1]) !== JSON.stringify({ path: `${base}/m1/retire`, retire_reason: "Switched to a fluency probe" })) failures.push(`counselor retire measure: ${JSON.stringify(pmSent[1])}`);
        await waitFor(`!document.querySelector('input[aria-label="Why retire ${name}?"]') && !!document.getElementById("pm-name-p8")`);
        await page.eval(`(() => { for (const [id, v] of [["pm-name-p8", "Letter sounds"], ["pm-unit-p8", "sounds"], ["pm-baseline-p8", "20"], ["pm-target-p8", "40"], ["pm-direction-p8", "increase"]])
          document.getElementById(id).value = v; document.getElementById("pm-name-p8").form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(3);
        if (JSON.stringify(pmSent[2]) !== JSON.stringify({ path: base, name: "Letter sounds", unit: "sounds", baseline: 20, target: 40, direction: "increase" }))
          failures.push(`counselor add measure: ${JSON.stringify(pmSent[2])}`);
      }
      if (page.errors.length) failures.push(`counselor progress measures: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/interventions` });
      await page.mainText();
      if (!(await waitFor(`document.querySelector("main")?.innerText.includes("Tier 2 plan")`))) failures.push("teacher: the support plan isn't listed");
      await new Promise(r => setTimeout(r, 500));
      if (await page.eval(`!!${panel}`)) failures.push("teacher who isn't on the plan: sees its progress measures");
      if (page.errors.length) failures.push(`teacher progress measures: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); lrn08 = false; pmSent = []; }
  }
  // LRN-10: a counselor completes, withdraws and starts a student's participation in a program of study and filters
  // by status; the superintendent edits a draft's course sequence, publishes, retires and adds a program on Curriculum;
  // a teacher on Student support sees no participation card. Both pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && cteSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const same = (i, want, what) => { if (JSON.stringify(cteSent[i]) !== JSON.stringify(want)) failures.push(`${what}: ${JSON.stringify(cteSent[i])}`); };
    const confirm = confirmJs;
    const card = `document.querySelector('main section[aria-label="Career and technical education participation"]')`;
    const catalog = `document.querySelector('main section[aria-label="Career and technical education programs"]')`;
    const open = async (role, view) => { state.role = role; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${view}` }); await page.mainText(); };
    lrn10 = true; cteSent = []; cteQueries = [];
    try {
      await open("counselor", "interventions");
      if (!(await waitFor(`!!document.querySelector('button[aria-label="Complete Alice A\\'s participation"]')`))) failures.push("counselor: no CTE participation");
      else {
        const t = await page.eval(`${card}.innerText`);
        for (const w of ["2 participants · 1 concentrator", "2 sequence courses completed", "0 sequence courses completed · reason: Moved to another program", "Concentrator", "Active", "Withdrawn"])
          if (!t.includes(w)) failures.push(`counselor CTE participation: "${w}" is missing`);
        if (await page.eval(`!!document.querySelector('button[aria-label="Complete Ben B\\'s participation"], button[aria-label="Withdraw Ben B"]')`)) failures.push("counselor CTE participation: an ended record can change");
        if (await page.eval(`!!document.querySelector('#cte-program option[value="cp2"]')`)) failures.push("counselor CTE participation: a draft program is offered");
        if (await page.eval(`!!${catalog} || !!${card}.querySelector('button[aria-label^="Publish"], button[aria-label^="Retire"]')`)) failures.push("counselor: CTE catalog controls show");
        await axeScan(page, "counselor: CTE participation", a11y);
        await page.eval(`document.querySelector('button[aria-label="Complete Alice A\\'s participation"]').click()`);
        await sentCount(1);
        same(0, { method: "POST", path: "/api/learning/cte-participants/pp1/complete" }, "counselor complete CTE participation");
        await waitFor(`!!document.querySelector('button[aria-label="Withdraw Alice A"]')`);
        await page.eval(`document.querySelector('button[aria-label="Withdraw Alice A"]').click()`);
        await page.eval(confirm("Why Alice A is withdrawing", "Changed schedule"));
        await sentCount(2);
        same(1, { method: "POST", path: "/api/learning/cte-participants/pp1/withdraw", reason: "Changed schedule" }, "counselor withdraw CTE participation");
        await waitFor(`!!document.getElementById("cte-status")`);
        await page.eval(`(() => { const s = document.getElementById("cte-status"); s.value = "active"; s.dispatchEvent(new Event("change")); })()`);
        for (let i = 0; i < 50 && cteQueries.at(-1) !== "status=active"; i++) await new Promise(r => setTimeout(r, 100));
        if (cteQueries.at(-1) !== "status=active") failures.push(`counselor CTE status filter: ${cteQueries.at(-1)}`);
        await new Promise(r => setTimeout(r, 300));
        await waitFor(`!!document.getElementById("cte-find")`);
        await page.eval(`(() => { document.getElementById("cte-find").value = "ben"; document.getElementById("cte-find").nextElementSibling.click(); })()`);
        if (!(await waitFor(`!!document.querySelector('#cte-student option[value="st2"]')`))) failures.push("counselor CTE: student search found no one");
        else if (await page.eval(`!!document.querySelector('#cte-student option[value="st1"]')`)) failures.push("counselor CTE student search: shows a student who doesn't match");
        await page.eval(`(() => { document.getElementById("cte-student").value = "st2"; document.getElementById("cte-started").value = "2026-09-01";
          document.getElementById("cte-student").form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(3);
        same(2, { method: "POST", path: "/api/learning/cte-programs/cp1/participants", student_id: "st2", started_on: "2026-09-01" }, "counselor start CTE participation");
      }
      if (page.errors.length) failures.push(`counselor CTE participation: ${page.errors[0].split("\n")[0]}`);
      page.close();

      mockSchool = null; await open("superintendent", "standards");
      if (!(await waitFor(`!!document.querySelector('button[aria-label="Publish Welding Technology"]')`))) failures.push("superintendent: no CTE program catalog");
      else {
        const t = await page.eval(`${catalog}.innerText`);
        for (const w of ["Healthcare and human services · CIP 51.0000", "Advanced manufacturing", "Shop safety through certified welds."]) if (!t.includes(w)) failures.push(`superintendent CTE catalog: "${w}" is missing`);
        if (await page.eval(`!!document.querySelector('button[aria-label="Publish Health Science Pathway"]')`)) failures.push("superintendent CTE catalog: a published program can be published again");
        await page.eval(`document.querySelector('button[aria-label="Courses in Welding Technology"]').click()`);
        if (!(await waitFor(`!!document.getElementById("cte-course-cp2")`))) failures.push("superintendent: CTE sequence didn't open");
        else {
          await axeScan(page, "superintendent: CTE program catalog", a11y);
          if (await page.eval(`!!document.querySelector('#cte-course-cp2 option[value="k1"]')`)) failures.push("superintendent CTE sequence: a course already in it is offered again");
          if (!(await page.eval(`document.querySelector('#cte-pos-cp2 option[value="1"]').disabled && document.getElementById("cte-pos-cp2").value === "2"`))) failures.push("superintendent CTE sequence: a taken position is offered");
          await page.eval(`(() => { document.getElementById("cte-course-cp2").value = "k2"; document.getElementById("cte-role-cp2").value = "concentrator";
            document.getElementById("cte-course-cp2").form.querySelector("button[type=submit]").click(); })()`);
          await sentCount(4);
          same(3, { method: "POST", path: "/api/learning/cte-programs/cp2/courses", course_id: "k2", sequence_position: 2, course_role: "concentrator" }, "superintendent add CTE course");
          await waitFor(`!!document.querySelector('button[aria-label="Remove Metals I from Welding Technology"]')`);
          await page.eval(`document.querySelector('button[aria-label="Remove Metals I from Welding Technology"]').click()`);
          await sentCount(5);
          same(4, { method: "DELETE", path: "/api/learning/cte-programs/cp2/courses/k1" }, "superintendent remove CTE course");
        }
        await page.eval(`document.querySelector('button[aria-label="Publish Welding Technology"]').click()`);
        await sentCount(6);
        same(5, { method: "POST", path: "/api/learning/cte-programs/cp2/publish" }, "superintendent publish CTE program");
        await waitFor(`!!document.querySelector('button[aria-label="Retire Health Science Pathway"]')`);
        await page.eval(`document.querySelector('button[aria-label="Retire Health Science Pathway"]').click()`);
        await page.eval(confirm("Why retire Health Science Pathway", "Replaced by a new pathway"));
        await sentCount(7);
        same(6, { method: "POST", path: "/api/learning/cte-programs/cp1/retire", retire_reason: "Replaced by a new pathway" }, "superintendent retire CTE program");
        await waitFor(`!!document.getElementById("cte-title")`);
        await page.eval(`(() => { document.getElementById("cte-title").value = "Construction Trades"; document.getElementById("cte-cluster").value = "construction";
          document.getElementById("cte-cip").value = "46.0000"; document.getElementById("cte-title").form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(8);
        same(7, { method: "POST", path: "/api/learning/cte-programs", title: "Construction Trades", career_cluster: "construction", cip_code: "46.0000" }, "superintendent add CTE program");
      }
      if (page.errors.length) failures.push(`superintendent CTE catalog: ${page.errors[0].split("\n")[0]}`);
      page.close(); mockSchool = "s1";

      await open("teacher", "interventions");
      await waitFor(`(document.querySelector("main")?.innerText || "").includes("Support teams")`);
      if (await page.eval(`!!${card}`)) failures.push("teacher: sees CTE participation");
    } finally { page?.close(); lrn10 = false; mockSchool = "s1"; }
  }
  // OPS-07 / FIN-04: a principal sees no approve control on their own purchase request, rejects another leader's with a
  // reason, sees the server refuse a purchase order without a budget line in plain words, and asks to buy something.
  // It shows a linked budget line without the link control, and offers invoice payment steps only to someone FIN-13
  // lets take them: no approve on an invoice the user recorded, no reconcile on one they approved.
  // A teacher and a nurse see no purchasing. Passes axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && purchaseSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const detail = `document.getElementById("purchase-detail")`;
    const view = title => `document.querySelector(${jsLiteral(`button[aria-label="View ${title}"]`)})`;
    const confirm = confirmJs;
    ops07 = true; purchaseSent = [];
    try {
      for (const role of ["teacher", "nurse"]) {
        state.role = role; page = await Page.open(chrome.port);
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/purchasing` });
        await page.mainText();
        if (await page.eval(`!!document.querySelector('main section[aria-label="Purchase requests"]') || document.getElementById("main").innerText.includes("Classroom chairs")`))
          failures.push(`${role}: sees purchasing`);
        if (page.errors.length) failures.push(`${role} purchasing: ${page.errors[0].split("\n")[0]}`);
        page.close();
      }

      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/purchasing` });
      await page.mainText();
      if (!(await waitFor(`!!${view("Classroom chairs")}`))) failures.push("principal: no purchase requests");
      else {
        await axeScan(page, "principal: purchasing list", a11y);
        await page.eval(`${view("Classroom chairs")}.click()`);
        if (!(await waitFor(`(${detail}?.innerText || "").includes("Classroom chairs")`))) failures.push("principal: own purchase request didn't open");
        else {
          const own = await page.eval(`${detail}.innerText`);
          if (!own.includes("You asked for this, so another school or district leader must approve it.")) failures.push("principal: own request doesn't say someone else approves it");
          if (await page.eval(`[...${detail}.querySelectorAll("button")].some(b => /Approve|Reject/.test(b.textContent))`)) failures.push("principal: can approve or reject their own request");
          if (!own.includes("Cancel request")) failures.push("principal: can't cancel their own request");
          await axeScan(page, "principal: own purchase request", a11y);
        }
        await page.eval(`${view("Science kits")}.click()`);
        const hasButton = label => `[...(${detail}?.querySelectorAll("button") || [])].some(b => b.textContent === ${jsLiteral(label)})`;
        if (!(await waitFor(`${hasButton("Approve request")} && ${detail}.innerText.includes("Science kits")`))) failures.push("principal: another leader's request has no approve control");
        else {
          await page.eval(`[...${detail}.querySelectorAll("button")].find(b => b.textContent === "Reject request").click()`);
          await waitFor(`!!document.querySelector('input[aria-label="Why reject this request?"]')`);
          await page.eval(confirm("Why reject this request?", "Over the supply budget"));
          await sentCount(1);
          if (JSON.stringify(purchaseSent[0]) !== JSON.stringify({ path: "/api/finance/controls/fc-pr2/decision", approve: false, reason: "Over the supply budget" }))
            failures.push(`principal reject purchase: ${JSON.stringify(purchaseSent[0])}`);
        }
        // The post-decision refresh rebuilds the full purchase list. Wait and
        // click in the same browser evaluation so a render cannot detach it.
        assert.ok(await waitFor(`(() => {
          const target = ${view("Library shelves")};
          if (!target) return false;
          target.click();
          return true;
        })()`), "principal: Library shelves must remain selectable after rejecting Science kits");
        if (!(await waitFor(hasButton("Issue purchase order")))) failures.push("principal: approved request has no Issue purchase order");
        else {
          await axeScan(page, "principal: approved purchase request", a11y);
          await page.eval(`[...${detail}.querySelectorAll("button")].find(b => b.textContent === "Issue purchase order").click()`);
          await waitFor(`!!document.querySelector("dialog[open]")`);
          await page.eval(`document.querySelector("dialog[open] button[type=submit]").click()`);
          await sentCount(2);
          const sent = purchaseSent[1] || {};
          if (sent.path !== "/api/purchasing/requests/pr3/purchase-order" || !/^[0-9a-f]{32}$/.test(sent.idempotencyKey || "")) failures.push(`principal issue purchase order: ${JSON.stringify(sent)}`);
          if (!(await waitFor(`(${detail}.querySelector('[role="alert"]:not([hidden])')?.textContent || "").includes("needs an approved budget line from the same school")`)))
            failures.push("principal: the server's budget-line refusal isn't shown in plain words");
        }
        await page.eval(`(() => { document.getElementById("pr-title").value = "Paper"; document.getElementById("pr-vendor").value = "v1";
          document.getElementById("pr-why").value = "Term start"; document.getElementById("pr-amount").value = "40.50";
          document.getElementById("pr-title").form.querySelector("button[type=submit]").click(); })()`);
        await sentCount(3);
        const made = purchaseSent[2] || {};
        if (made.path !== "/api/purchasing/requests" || made.title !== "Paper" || made.vendorId !== "v1" || made.justification !== "Term start"
          || made.amountCents !== 4050 || "vendorName" in made || "schoolId" in made || !/^[0-9a-f]{32}$/.test(made.idempotencyKey || ""))
          failures.push(`principal new purchase request: ${JSON.stringify(made)}`);
        if (await page.eval(`[...document.querySelectorAll("#pr-vendor option")].some(o => o.textContent === "Old Vendor")`)) failures.push("principal: a suspended vendor can be picked");

        // FIN-04: a linked budget line shows, and the link control is gone.
        await waitFor(`!!${view("Art supplies")}`);
        await page.eval(`${view("Art supplies")}.click()`);
        if (!(await waitFor(`(${detail}?.innerText || "").includes("Linked to line 3 · instruction")`))) failures.push("principal: linked budget line isn't shown");
        else if (await page.eval(hasButton("Choose a budget line"))) failures.push("principal: can link a second budget line");

        // FIN-13 vendor payment: no approve on an invoice the smoke user recorded, no reconcile on one they approved.
        await page.eval(`${view("Gym mats")}.click()`);
        const payButton = label => `document.querySelector(${jsLiteral(`#purchase-detail button[aria-label="${label}"]`)})`;
        if (!(await waitFor(`!!${payButton("Approve payment for invoice INV-2")}`))) failures.push("principal: another leader's invoice has no Approve payment");
        else {
          const pay = await page.eval(`${detail}.innerText`);
          if (!pay.includes("don't pay the vendor, move money or contact a bank or payment provider")) failures.push("principal: payment controls don't say EduOS moves no money");
          if (!pay.includes("You recorded this invoice, so another school or district leader must approve its payment.")) failures.push("principal: own invoice doesn't say someone else approves it");
          if (await page.eval(`!!${payButton("Approve payment for invoice INV-1")} || !!${payButton("Reject payment for invoice INV-1")}`)) failures.push("principal: can approve the payment of an invoice they recorded");
          if (await page.eval(`!!${payButton("Reconcile invoice INV-4")}`)) failures.push("principal: can reconcile a payment they approved");
          if (!pay.includes("You approved this payment, so a third leader must reconcile it.")) failures.push("principal: approved payment doesn't say a third leader reconciles it");
          if (!(await page.eval(`!!${payButton("Reconcile invoice INV-5")}`))) failures.push("principal: another leader's paid invoice has no Reconcile");
          await axeScan(page, "principal: vendor invoice payments", a11y);
          for (const w of ["$200.00 of $500.00 has arrived", "Tumbling mat · 2 of 4 received", "Mat cart · 0 of 1 received", "Mat cart · 1 taken back: Wrong order", "Goods received", "Only part received", "Nothing received for it"])
            if (!pay.includes(w)) failures.push(`principal goods received: "${w}" is missing`);
          if (await page.eval(`!!${payButton("Take back 1 Mat cart")}`)) failures.push("principal: a delivery already taken back can be taken back again");
          if (await page.eval(`!!${payButton("Approve payment for invoice INV-6")}`)) failures.push("principal: can approve a payment before its goods are received");
          if (!pay.includes("Its payment can't be approved until all of its goods are recorded as received.") || !(await page.eval(`!!${payButton("Reject payment for invoice INV-6")}`)))
            failures.push("principal: a held payment doesn't say why, or can't be rejected");
          await page.eval(`${payButton("Approve payment for invoice INV-2")}.click()`);
          await waitFor(`!!document.querySelector("dialog[open]")`);
          await page.eval(`document.querySelector("dialog[open] button[type=submit]").click()`);
          await sentCount(4);
          if (JSON.stringify(purchaseSent[3]) !== JSON.stringify({ path: "/api/finance/controls/fc-i2/decision", approve: true }))
            failures.push(`principal approve payment: ${JSON.stringify(purchaseSent[3])}`);
          if (!(await waitFor(`!!${payButton("Mark paid, invoice INV-3")}`))) failures.push("principal: approved invoice has no Mark paid");
          else {
            await page.eval(`${payButton("Mark paid, invoice INV-3")}.click()`);
            await waitFor(`!!document.querySelector("dialog[open] textarea")`);
            await page.eval(`(() => { document.querySelector("dialog[open] textarea").value = "CHQ-2041"; document.querySelector("dialog[open] button[type=submit]").click(); })()`);
            await sentCount(5);
            if (JSON.stringify(purchaseSent[4]) !== JSON.stringify({ path: "/api/finance/controls/fc-i3/execution", externalReference: "CHQ-2041" }))
              failures.push(`principal mark paid: ${JSON.stringify(purchaseSent[4])}`);
          }
          // FIN-05: a delivery is counted and recorded, more than is left sends nothing, and a mistake is taken back with a reason.
          const deliver = async n => {
            await waitFor(`!document.querySelector("dialog[open]") && !!${payButton("Record delivery: Tumbling mat")}`);
            await page.eval(`${payButton("Record delivery: Tumbling mat")}.click()`);
            await waitFor(`!!document.querySelector("dialog[open] textarea")`);
            await page.eval(`(() => { document.querySelector("dialog[open] textarea").value = "${n}"; document.querySelector("dialog[open] button[type=submit]").click(); })()`);
          };
          await deliver("3");
          if (!(await waitFor(`document.body.innerText.includes("Enter a whole number from 1 to 2.")`)) || purchaseSent.length !== 5) failures.push("principal: more than was ordered can be received");
          await deliver("1");
          await sentCount(6);
          const { idempotencyKey, ...delivery } = purchaseSent[5] || {};
          if (JSON.stringify(delivery) !== JSON.stringify({ path: "/api/purchasing/requests/pr5/receipts", position: 1, quantity: 1 }) || !/^[0-9a-f]{32}$/.test(idempotencyKey || ""))
            failures.push(`principal record delivery: ${JSON.stringify(purchaseSent[5])}`);
          await waitFor(`document.body.innerText.includes("Delivery recorded.") && !!${payButton("Take back 2 Tumbling mat")}`);
          await page.eval(`${payButton("Take back 2 Tumbling mat")}.click()`);
          await waitFor(`!!document.querySelector('input[aria-label="Why take this back?"]')`);
          await page.eval(confirm("Why take this back?", "Counted twice"));
          await sentCount(7);
          const { idempotencyKey: key2, ...back } = purchaseSent[6] || {};
          if (JSON.stringify(back) !== JSON.stringify({ path: "/api/purchasing/requests/pr5/receipts/gr1/reversal", quantity: 2, reason: "Counted twice" }) || !key2)
            failures.push(`principal take back a delivery: ${JSON.stringify(purchaseSent[6])}`);
        }
      }
      if (page.errors.length) failures.push(`principal purchasing: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); ops07 = false; }
  }
  // ATH-14 part C: the traveling school's nurse ticks only athletes with a signed district sports slip and a shared card and
  // sends their action cards; the host athletic director assigns the game's trainer, reads the cards and marks one treated;
  // that trainer reads them on Traveling teams and marks another treated; the nurse marks the log updated; the district
  // office's superintendent writes the season's slip; a guardian signs it for a child after a fresh sign-in (SIGN-01: the
  // first press asks for the sign-in, the second sends the proof with the signature). No clinical text is shown; a host
  // principal and a coach see no cards and ask for none. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && mcSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const same = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${what}: ${JSON.stringify(got)}`); };
    const travel = `document.querySelector('main section[aria-label="Traveling teams"]')`;
    const games = `document.querySelector('main section[aria-label="Games with other districts"]')`;
    const slipCard = `document.querySelector('main section[aria-label="District sports slip"]')`;
    // innerText skips closed <details>, so open them before reading.
    const openDetails = `(() => { for (const d of document.querySelectorAll("main details")) d.open = true; return true; })()`;
    ath14c = true; mcSent = []; mcTrail = [];
    try {
      state.role = "nurse"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/healthoffice` });
      await page.mainText();
      if (!(await waitFor(`!!${travel}`))) failures.push("nurse: no traveling teams card");
      await page.eval(openDetails);
      if (!(await waitFor(`!!document.getElementById("mc-xg2-a1111111")`))) failures.push("nurse: no tick box for an athlete with a signed slip and a shared card");
      const nt = await page.eval(`${travel}?.innerText || ""`);
      for (const w of ["Falcons Soccer, at Lakeside High (Lakeside)", "Ana Ruiz", "1 shared card", "Ben Okafor", "No signed sports slip", "Cara Lin", "No shared card",
        "Health office log updates", "Ana Ruiz: treated at Lakeside High"]) if (!nt.includes(w)) failures.push(`nurse traveling teams: "${w}" is missing`);
      if (await page.eval(`!!document.getElementById("mc-xg2-b2222222") || !!document.getElementById("mc-xg2-c3333333")`)) failures.push("nurse: can tick an athlete with no signed slip or no shared card");
      await axeScan(page, "nurse: traveling teams", a11y);
      await page.eval(`(() => { document.getElementById("mc-xg2-a1111111").checked = true; document.querySelector('button[aria-label="Send cards: Falcons Soccer at Lakeside High"]').click(); })()`);
      await sentCount(1);
      same(mcSent[0], { path: "/api/athletics/cross-district-games/xg2/medical-cards", method: "POST", studentIds: [MC_ANA] }, "nurse send cards");
      if (!(await waitFor(`(${travel}?.innerText || "").includes("Sent for 1 athlete.")`))) failures.push("nurse: no result after sending");
      await waitFor(`!!document.querySelector('button[aria-label="Log updated: Ana Ruiz"]')`);
      await page.eval(`document.querySelector('button[aria-label="Log updated: Ana Ruiz"]').click()`);
      await sentCount(2);
      same(mcSent[1], { path: "/api/athletics/medical-cards/mc9/log-updated", method: "POST" }, "nurse log updated");
      if (!(await waitFor(`!(document.querySelector("main")?.innerText || "").includes("Health office log updates")`))) failures.push("nurse: the follow-up stays after the log is updated");
      if (page.errors.length) failures.push(`nurse traveling teams: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "teacher"; ath03 = true; ath14b = true; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      if (!(await waitFor(`(${games}?.innerText || "").includes("Eli Moss: Bee sting allergy")`))) failures.push("host athletic director: no medical cards");
      const at = await page.eval(`${games}?.innerText || ""`);
      for (const w of ["Medical action cards from the visiting team", "Dee Park: Asthma", "What to do: Two puffs of her inhaler", "Medicine: Team bag", "Who to call: Coach Lee, 555-0102",
        "Eli Moss: Bee sting allergy", "Athletic trainer for this game"]) if (!at.includes(w)) failures.push(`host athletic director cards: "${w}" is missing`);
      if (at.includes("CLINICAL-SECRET")) failures.push("host athletic director: clinical text is shown");
      if (!(await waitFor(`!!document.querySelector('#gt-xg1 option[value="${MC_TRAINER}"]')`))) failures.push("host athletic director: no trainer to pick");
      await axeScan(page, "host athletic director: medical cards", a11y);
      await page.eval(`(() => { document.getElementById("gt-xg1").value = ${jsLiteral(MC_TRAINER)}; document.querySelector('button[aria-label="Save trainer: Falcons Soccer with Lakeside High (Lakeside)"]').click(); })()`);
      await sentCount(3);
      same(mcSent[2], { path: "/api/athletics/cross-district-games/xg1/trainer", method: "PUT", trainerId: MC_TRAINER }, "host athletic director assign trainer");
      await waitFor(`!!document.querySelector('button[aria-label="Mark treated: Dee Park, Falcons Soccer with Lakeside High (Lakeside)"]')`);
      await page.eval(`document.querySelector('button[aria-label="Mark treated: Dee Park, Falcons Soccer with Lakeside High (Lakeside)"]').click()`);
      await sentCount(4);
      same(mcSent[3], { path: "/api/athletics/medical-cards/mc1/treated", method: "POST" }, "host athletic director treated");
      if (!(await waitFor(`(${games}?.innerText || "").includes("Kept until their school nurse updates the log")`))) failures.push("host athletic director: the treated card isn't marked");
      if (page.errors.length) failures.push(`host athletic director medical cards: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "athletic_trainer"; ath03 = false; ath14b = false; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/travel` });
      await page.mainText();
      if (!(await waitFor(`!!${travel}?.querySelector("details")`))) failures.push("athletic trainer: no assigned games");
      await page.eval(openDetails);
      if (!(await waitFor(`(${travel}?.innerText || "").includes("Eli Moss: Bee sting allergy")`))) failures.push("athletic trainer: no cards");
      const tt = await page.eval(`${travel}?.innerText || ""`);
      for (const w of ["Games you're the trainer for", "Dee Park: Asthma", "Treated", "What to do: Use the EpiPen"]) if (!tt.includes(w)) failures.push(`athletic trainer cards: "${w}" is missing`);
      if (tt.includes("CLINICAL-SECRET")) failures.push("athletic trainer: clinical text is shown");
      if (await page.eval(`!!document.querySelector('button[aria-label^="Mark treated: Dee Park"]')`)) failures.push("athletic trainer: can mark an already treated athlete");
      // Its own school's athletes (db/353): the four card fields, never the clinical text.
      const ours = `document.querySelector('main section[aria-label="Our athletes"]')`;
      if (!(await waitFor(`(${ours}?.innerText || "").includes("Gia Hart: Peanut allergy")`))) failures.push("athletic trainer: no own-school cards");
      const ot = await page.eval(`${ours}?.innerText || ""`);
      for (const w of ["Falcons Soccer", "What to do: Use her EpiPen", "Medicine: Front office"]) if (!ot.includes(w)) failures.push(`athletic trainer own athletes: "${w}" is missing`);
      if (ot.includes("CLINICAL-SECRET") || ot.includes("Who to call")) failures.push("athletic trainer own athletes: shows a field it shouldn't");
      await axeScan(page, "athletic trainer: traveling teams", a11y);
      await page.eval(`document.querySelector('button[aria-label^="Mark treated: Eli Moss"]').click()`);
      await sentCount(5);
      same(mcSent[4], { path: "/api/athletics/medical-cards/mc2/treated", method: "POST" }, "athletic trainer treated");
      if (page.errors.length) failures.push(`athletic trainer traveling teams: ${page.errors[0].split("\n")[0]}`);
      page.close();

      // A host principal reads the games but no cards; a coach (a teacher who isn't the director) sees neither. Neither asks for any.
      mcTrail = [];
      for (const [role, wait] of [["principal", true], ["teacher", false]]) {
        state.role = role; ath14b = true; page = await Page.open(chrome.port);
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
        await page.mainText();
        if (wait && !(await waitFor(`(${games}?.innerText || "").includes("Falcons Soccer with Lakeside High")`))) failures.push("host principal: no games with other districts card");
        await new Promise(r => setTimeout(r, 500));
        await page.eval(openDetails);
        const txt = await page.eval(`document.querySelector("main")?.innerText || ""`);
        for (const w of ["Dee Park", "Medical action cards", "Athletic trainer for this game"]) if (txt.includes(w)) failures.push(`${role === "teacher" ? "coach" : "host principal"}: sees "${w}"`);
        page.close();
      }
      if (mcTrail.some(x => /medical-cards|\/trainer$/.test(x))) failures.push(`a host principal or a coach asked for medical cards: ${mcTrail.join(", ")}`);
      ath14b = false;

      state.role = "superintendent"; mockSchool = null; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/integrations` });
      await page.mainText();
      if (!(await waitFor(`!!${slipCard}?.querySelector("#ss-season")`))) failures.push("superintendent: no district sports slip card");
      await page.eval(openDetails);
      const st = await page.eval(`${slipCard}?.innerText || ""`);
      for (const w of ["Fall 2099, version 1", "3 signed · 1 declined", "their action card goes to the host school"]) if (!st.includes(w)) failures.push(`superintendent sports slip: "${w}" is missing`);
      await axeScan(page, "superintendent: district sports slip", a11y);
      await page.eval(`(() => { for (const [id, v] of [["ss-season", "Spring 2100"], ["ss-from", "2100-01-05"], ["ss-to", "2100-05-30"],
        ["ss-text", "Only the action card travels: the condition's plain name, what to do, where the medicine is, who to call."]]) document.getElementById(id).value = v;
        document.getElementById("ss-season").form.querySelector("button[type=submit]").click(); })()`);
      await sentCount(6);
      same(mcSent[5], { path: "/api/district/sports-slips", method: "POST", seasonName: "Spring 2100", startsOn: "2100-01-05", endsOn: "2100-05-30",
        statement: "Only the action card travels: the condition's plain name, what to do, where the medicine is, who to call." }, "superintendent write slip");
      if (page.errors.length) failures.push(`superintendent sports slip: ${page.errors[0].split("\n")[0]}`);
      page.close(); mockSchool = "s1";

      state.role = "parent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
      await page.mainText();
      const sp = "ss-5a000001-c1000001";
      if (!(await waitFor(`!!document.getElementById("${sp}-name")`))) failures.push("guardian: no district sports slip to sign");
      const gt = await page.eval(`${slipCard}?.innerText || ""`);
      for (const w of ["Fall 2099: Alice A", "Not answered yet", "their action card goes to the host school"]) if (!gt.includes(w)) failures.push(`guardian sports slip: "${w}" is missing`);
      await axeScan(page, "guardian: district sports slip", a11y);
      await page.eval(`(() => { window.beforeSignIn = true; document.getElementById("${sp}-name").value = "Pat Parent"; document.getElementById("${sp}-ok").checked = true;
        document.querySelector('button[aria-label="Sign for Alice A"]').click(); })()`);
      await sentCount(7);
      same(mcSent[6], { path: "/api/signing/verifications", method: "POST", kind: "district_sports_slip", subject: { slipId: SS_ID, studentId: SS_CHILD }, next: "/app/" },
        "guardian asks for a fresh sign-in");
      // Back from the sign-in with the proof: the same screen, ready for the second press.
      if (!(await waitFor(`!window.beforeSignIn && !location.search && !!document.getElementById("${sp}-name")`))) failures.push("guardian: didn't come back to the sports slip after the sign-in");
      if (mcSent.length !== 7) failures.push("guardian: the signature went before the fresh sign-in");
      await page.eval(`(() => { document.getElementById("${sp}-name").value = "Pat Parent"; document.getElementById("${sp}-ok").checked = true;
        document.querySelector('button[aria-label="Sign for Alice A"]').click(); })()`);
      await sentCount(8);
      same(mcSent[7], { path: `/api/family/sports-slips/${SS_ID}/sign`, method: "POST", studentId: SS_CHILD, decision: "granted", signedName: "Pat Parent", consent: true,
        statementSha256: "b".repeat(64), verificationId: SS_PROOF }, "guardian sign slip");
      if (page.errors.length) failures.push(`guardian sports slip: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); ath14c = false; ath03 = false; ath14b = false; mockSchool = "s1"; mcSent = []; mcTrail = []; }
  }
  // TRN-01: a principal reorders, renames (with a comment), adds, edits and retires stops, reads the route's history and its
  // comments, retires the route with a reason and adds one; no rider is named. The superintendent picks the school for a new route. A crew member on bus status sees
  // no route editing. Passes axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && routeEditSent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const card = `document.querySelector('main section[aria-label="Routes and stops"]')`;
    // Mark the card, act, wait for the write, then for the card the refresh draws.
    const act = async (js, n) => {
      await page.eval(`${card}.dataset.stale = "1"`);
      await page.eval(js);
      await sentCount(n);
      return waitFor(`!!${card} && !${card}.dataset.stale`);
    };
    const confirmDialog = `document.querySelector("dialog[open] button[type=submit]").click()`;
    const expectSent = (i, want, what) => { if (JSON.stringify(routeEditSent[i]) !== JSON.stringify(want)) failures.push(`principal ${what}: ${JSON.stringify(routeEditSent[i])}`); };
    trn01 = true; routeEditSent = [];
    try {
      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/transport` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector('button[aria-label="Edit Bus 12 · North"]')`))) failures.push("principal: no routes and stops card");
      else {
        const listed = await page.eval(`${card}.innerText`);
        for (const w of ["Bus 3 · Old South", "Retired", "Morning · 3 stops", "Add a route"]) if (!listed.includes(w)) failures.push(`principal routes and stops: "${w}" is missing`);
        await axeScan(page, "principal: routes and stops", a11y);
        await page.eval(`document.querySelector('button[aria-label="Edit Bus 12 · North"]').click()`);
        if (!(await waitFor(`!!document.getElementById("trn-name")`))) failures.push("principal: the route editor didn't open");
        else {
          const t = await page.eval(`${card}.innerText`);
          for (const w of ["1. Oak St", "2. Elm Ave", "No time", "3. Maple School", "07:45 · School", "07:10 · Location set", "No time · No location", "Comment (optional)", "Don't name riders or students."]) if (!t.includes(w)) failures.push(`principal route editor: "${w}" is missing`);
          if (t.includes("Alice A")) failures.push("principal route editor: a rider is named");
          if (t.includes("40.71") || t.includes("74.00")) failures.push("principal route editor: the stop list shows coordinates");
          if (await page.eval(`!document.getElementById("trn-up-sp1").disabled || !document.getElementById("trn-down-sp3").disabled`)) failures.push("principal route editor: the first stop can move up or the last down");
          await axeScan(page, "principal: route editor", a11y);

          await act(`document.querySelector('button[aria-label="Move down: Oak St"]').click()`, 1);
          expectSent(0, { method: "PUT", path: "/api/transport/routes/rt1/stops/order", stopIds: ["sp2", "sp1", "sp3"] }, "reorder");
          if (!(await waitFor(`document.activeElement?.id === "trn-down-sp1"`))) failures.push("principal reorder: focus didn't return to the stop's Move down button");

          await act(`(() => { const n = document.getElementById("trn-name"); n.value = "North Loop"; document.getElementById("trn-comment").value = " Longer loop for the new houses ";
            n.form.querySelector("button[type=submit]").click(); })()`, 2);
          expectSent(1, { method: "PATCH", path: "/api/transport/routes/rt1", name: "North Loop", busLabel: "Bus 12", comment: "Longer loop for the new houses" }, "rename route");

          await act(`(() => { document.getElementById("trn-add-name").value = "Pine Rd"; document.getElementById("trn-add-time").value = "07:30";
            document.getElementById("trn-add-name").form.querySelector("button[type=submit]").click(); })()`, 3);
          expectSent(2, { method: "POST", path: "/api/transport/routes/rt1/stops", name: "Pine Rd", time: "07:30" }, "add stop");

          await page.eval(`document.querySelector('button[aria-label="Edit stop Elm Ave"]').click()`);
          if (!(await waitFor(`!!document.getElementById("trn-sn-sp2")`))) failures.push("principal: the stop editor didn't open");
          else {
            await axeScan(page, "principal: stop editor", a11y);
            const editorText = await page.eval(`${card}.innerText`);
            for (const w of ["Latitude (optional)", "Longitude (optional)", "Clear location", "Arrival notices for this stop start once it has a location."]) if (!editorText.includes(w)) failures.push(`principal stop editor: "${w}" is missing`);
            // TRN-ETA: a latitude without a longitude isn't sent.
            await page.eval(`(() => { document.getElementById("trn-sla-sp2").value = "41.5"; document.getElementById("trn-sn-sp2").form.querySelector("button[type=submit]").click(); })()`);
            await new Promise(r => setTimeout(r, 300));
            if (routeEditSent.length !== 3) failures.push(`principal stop editor: a one-sided location was sent: ${JSON.stringify(routeEditSent[3])}`);
            await act(`(() => { document.getElementById("trn-st-sp2").value = "07:20"; document.getElementById("trn-slo-sp2").value = "-73.25"; document.getElementById("trn-sn-sp2").form.querySelector("button[type=submit]").click(); })()`, 4);
            expectSent(3, { method: "PATCH", path: "/api/transport/routes/rt1/stops/sp2", name: "Elm Ave", time: "07:20", lat: 41.5, lng: -73.25 }, "edit stop");
          }

          await page.eval(`document.querySelector('button[aria-label="Retire stop Elm Ave"]').click()`);
          if (!(await waitFor(`!!document.querySelector("dialog[open]")`))) failures.push("principal: no retire stop dialog");
          else {
            await axeScan(page, "principal: retire stop dialog", a11y);
            await act(confirmDialog, 5);
            expectSent(4, { method: "POST", path: "/api/transport/routes/rt1/stops/sp2/retire" }, "retire stop");
          }

          await act(`[...${card}.querySelectorAll("button")].find(b => b.textContent === "Show history").click()`, 5);
          if (!(await waitFor(`(${card}?.innerText || "").includes("Stop Elm Ave moved from position 3 to 2")`))) failures.push("principal: the route history didn't show");
          else {
            if (!(await page.eval(`${card}.innerText.includes("Route renamed from Northside to North")`))) failures.push("principal route history: the rename is missing");
            if (!(await page.eval(`${card}.innerText.includes("Comment: Matches the new subdivision")`))) failures.push("principal route history: the comment is missing");
            if (!(await page.eval(`${card}.innerText.includes("Stop Oak St location set")`))) failures.push("principal route history: the location change is missing");
            await axeScan(page, "principal: route history", a11y);
          }

          await page.eval(`[...${card}.querySelectorAll("button")].find(b => b.textContent === "Retire route").click()`);
          if (await waitFor(`!!document.querySelector("dialog[open] textarea")`)) {
            await axeScan(page, "principal: retire route dialog", a11y);
            await act(`(() => { document.querySelector("dialog[open] textarea").value = "Replaced by the East route"; ${confirmDialog}; })()`, 6);
          } else failures.push("principal: the retire route dialog asks no reason");
          expectSent(5, { method: "POST", path: "/api/transport/routes/rt1/retire", comment: "Replaced by the East route" }, "retire route");
        }
        await act(`(() => { for (const [id, v] of [["trn-new-name", "East"], ["trn-new-bus", "Bus 7"], ["trn-new-dir", "pm"], ["trn-new-stop", "Cedar Ln"]]) document.getElementById(id).value = v;
          document.getElementById("trn-new-name").form.querySelector("button[type=submit]").click(); })()`, 7);
        expectSent(6, { method: "POST", path: "/api/transport/routes", name: "East", busLabel: "Bus 7", direction: "pm", stops: [{ name: "Cedar Ln" }] }, "add route");
      }
      if (page.errors.length) failures.push(`principal routes and stops: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "superintendent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/transport` });
      await page.mainText();
      if (!(await waitFor(`!!document.getElementById("trn-new-school")`))) failures.push("superintendent: no school to choose for a new route");
      else {
        await act(`(() => { for (const [id, v] of [["trn-new-school", "s2"], ["trn-new-name", "West"], ["trn-new-bus", "Bus 9"], ["trn-new-stop", "Birch Ct"], ["trn-new-time", "15:40"]]) document.getElementById(id).value = v;
          document.getElementById("trn-new-name").form.querySelector("button[type=submit]").click(); })()`, 8);
        if (JSON.stringify(routeEditSent[7]) !== JSON.stringify({ method: "POST", path: "/api/transport/routes", name: "West", busLabel: "Bus 9", direction: "am", stops: [{ name: "Birch Ct", time: "15:40" }], schoolId: "s2" }))
          failures.push(`superintendent add route: ${JSON.stringify(routeEditSent[7])}`);
        await axeScan(page, "superintendent: routes and stops", a11y);
        const panel = `document.querySelector('section[aria-label="Substitute drivers"]')`;
        await act(`(() => {
          const [route, shift] = ${panel}.querySelectorAll("select");
          route.value = "rt1"; route.dispatchEvent(new Event("change"));
          if (shift.options.length !== 2) throw Error("Wrong school shifts");
          shift.value = "shift-s1"; shift.form.requestSubmit();
        })()`, 9);
        assert.deepEqual(routeEditSent[8], { method: "POST", path: "/api/transport/routes/rt1/substitute-handoff", shiftId: "shift-s1" });
        for (const [i, label, status] of [[10, "End handoff", "ended"], [11, "Revoke handoff", "revoked"]]) {
          await act(`[...${panel}.querySelectorAll("button")].find(b => b.textContent === "${label}").click()`, i);
          assert.deepEqual(routeEditSent[i - 1], { method: "POST", path: "/api/transport/substitute-handoffs/h1/end", status });
        }
      }
      if (page.errors.length) failures.push(`superintendent routes and stops: ${page.errors[0].split("\n")[0]}`);
      page.close();

      // Negative: a named crew member opens bus status and gets no way to change routes or stops.
      state.role = "sro"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/crew` });
      await page.mainText();
      if (!(await waitFor(`[...document.querySelectorAll("main button")].some(b => b.textContent === "Open bus status")`))) failures.push("sro: no Open bus status");
      else {
        await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent === "Open bus status").click()`);
        if (!(await waitFor(`document.querySelector("main h2")?.textContent === "Transport status"`))) failures.push("sro: bus status didn't open");
        else if (await page.eval(`!!${card} || !!document.getElementById("trn-new-name") || [...document.querySelectorAll("main button")].some(b => /^(Edit|Move up|Retire)/.test(b.textContent))`))
          failures.push("sro: sees route and stop editing");
      }
      if (page.errors.length) failures.push(`sro bus status: ${page.errors[0].split("\n")[0]}`);
      if (routeEditSent.length !== 11) failures.push(`routes and stops: ${routeEditSent.length} writes, expected 11`);
    } finally { page?.close(); trn01 = false; }
  }
  // TRN-ETA slice A: the driver sets the open run's arrival notices (sorted, at most three, [] turns them off), a refusal changes
  // nothing; a substitute and a school leader see no picker. Passes axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const card = `document.querySelector('main section[aria-label="Arrival notices"]')`;
    const now = text => waitFor(`(${card}?.innerText || "").includes(${jsLiteral(text)})`);
    const saveWith = async (ids, n) => {
      await page.eval(`(() => { for (const b of ${card}.querySelectorAll("input[type=checkbox]")) if (b.checked !== ${jsLiteral(ids)}.includes(b.id)) b.click();
        [...${card}.querySelectorAll("button")].find(b => b.textContent === "Save arrival notices").click(); })()`);
      for (let i = 0; i < 50 && trnetaSent.length < n; i++) await new Promise(r => setTimeout(r, 100));
    };
    const open = async role => {
      state.role = role; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${role === "driver" ? "route" : "transport"}` });
      await page.mainText();
    };
    trneta = true; trnetaPresets = [5]; trnetaSub = false; trnetaRefuse = 0; trnetaSent = [];
    try {
      await open("driver");
      if (!(await now("Now: when the bus is about 5 minutes away."))) failures.push("driver: no arrival notices picker on the open run");
      else {
        const t = await page.eval(`${card}.innerText`);
        for (const w of ["2 minutes", "5 minutes", "10 minutes", "Pick up to three before you drive", "They never see the bus's location."]) if (!t.includes(w)) failures.push(`driver arrival notices: "${w}" is missing`);
        if (await page.eval(`[...${card}.querySelectorAll("label.choice")].some(l => l.getBoundingClientRect().height < 44)`)) failures.push("driver arrival notices: a choice is under 44px");
        await axeScan(page, "driver: arrival notices", a11y);
        await saveWith(["eta-10", "eta-2", "eta-5"], 1);
        if (JSON.stringify(trnetaSent[0]) !== JSON.stringify({ role: "driver", minutes: [2, 5, 10] })) failures.push(`driver save: ${JSON.stringify(trnetaSent[0])}`);
        if (!(await now("Now: when the bus is about 2, 5 and 10 minutes away."))) failures.push("driver save: the new choice isn't shown");
        await saveWith([], 2);
        if (JSON.stringify(trnetaSent[1]) !== JSON.stringify({ role: "driver", minutes: [] })) failures.push(`driver turn off: ${JSON.stringify(trnetaSent[1])}`);
        if (!(await now("Now: off. Families get no arrival notices for this run."))) failures.push("driver turn off: still shows notices");
        trnetaRefuse = 409;
        await saveWith(["eta-5"], 3);
        if (JSON.stringify(trnetaSent[2]) !== JSON.stringify({ role: "driver", minutes: [5] })) failures.push(`driver refused save: ${JSON.stringify(trnetaSent[2])}`);
        if (!(await waitFor(`document.getElementById("toast").textContent.includes("Arrival notices weren't changed.")`))) failures.push("driver refused save: no error");
        if (await page.eval(`document.getElementById("eta-5").checked || !${card}.innerText.includes("Now: off.")`)) failures.push("driver refused save: the screen changed");
        trnetaRefuse = 0;
      }
      if (await page.eval(`document.querySelector("main").innerText.includes("does not use GPS")`)) failures.push("driver route: still says EduOS does not use GPS");
      if (page.errors.length) failures.push(`driver arrival notices: ${page.errors[0].split("\n")[0]}`);
      page.close();

      // Negative: a substitute's run read carries no presets; the picker is gone and the screen says why.
      trnetaSub = true; trnetaPresets = null;
      await open("driver");
      if (!(await waitFor(`document.querySelector("main").innerText.includes("Arrival notices are off for substitute runs.")`))) failures.push("substitute: no notice that arrival notices are off");
      if (await page.eval(`!!${card}`)) failures.push("substitute: sees the arrival notices picker");
      await axeScan(page, "substitute: arrival notices off", a11y);
      page.close();

      // Negative: a school leader sees the run on Transport with no picker.
      trnetaSub = false; trnetaPresets = [5];
      await open("principal");
      if (!(await waitFor(`document.querySelector("main h2")?.textContent === "Transport status"`))) failures.push("principal: Transport didn't open");
      else if (await page.eval(`!!${card} || !!document.getElementById("eta-5")`)) failures.push("principal: sees the arrival notices picker");
      if (trnetaSent.length !== 3) failures.push(`arrival notices: ${trnetaSent.length} writes, expected 3`);
    } finally { page?.close(); trneta = false; trnetaPresets = null; trnetaSub = false; trnetaRefuse = 0; }
  }
  // TRN-06 slice 4: a principal answers a family's request (three decisions, the address, a paper request), puts the learner
  // on a bus (the district's "warn" answer, then "require"'s refusal) and takes a rider without a current decision off; the
  // superintendent edits the district rules, opens one school's list and decides a second look; a guardian reads the answer in
  // plain words, asks one second look and asks for the bus for the year without an open request, and sees nothing for the child
  // the API refuses. A crew member on bus status sees no card and asks for nothing. Passes axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && trn06Sent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const year = TRN06_YEAR, next = `${Number(year.slice(0, 4)) + 1}-${Number(year.slice(0, 4)) + 2}`, short = y => `${y.slice(0, 5)}${y.slice(7)}`;
    let card = `document.querySelector('main section[aria-label="Transport eligibility"]')`;
    // Mark the card, act, wait for the write, then for the card the refresh draws.
    const act = async (js, n) => {
      await page.eval(`${card}.dataset.stale = "1"`);
      await page.eval(js);
      await sentCount(n);
      return waitFor(`!!${card} && !${card}.dataset.stale`);
    };
    const set = pairs => `for (const [id, v] of ${jsLiteral(pairs)}) { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event("change")); }`;
    const submit = id => `document.getElementById(${jsLiteral(id)}).form.querySelector("button[type=submit]").click()`;
    const click = label => `document.querySelector(${jsLiteral(`button[aria-label="${label}"]`)}).click()`;
    const expectSent = (i, want, what) => { const { role: _r, ...got } = trn06Sent[i] || {}; if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`TRN-06 ${what}: ${JSON.stringify(trn06Sent[i])}`); };
    const has = async (words, who) => { const t = await page.eval(`${card}?.innerText || ""`); for (const w of words) if (!t.includes(w)) failures.push(`${who}: "${w}" is missing`); return t; };
    const home = { street: "12 Elm Street", city: "Hilltop", postalCode: "05001" };
    trn06 = true; trn06Sent = []; trn06Trail = []; trn06Check = "warn";
    try {
      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/transport` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector('button[aria-label="Answer Alice A\\'s request"]')`))) failures.push("principal: no Transport eligibility card with a waiting request");
      else {
        const t = await has(["Walking limits by grade: K to 5: 1.5 miles.", "Hazards on the walk: Route 9.", "Courtesy seats aren't allowed.", "Only the superintendent changes these.",
          `for ${short(year)}`, "from the family", "Note: Our walk crosses the quarry road.", `North · not eligible for ${short(year)}`], "principal eligibility card");
        if (/Second looks waiting|Save rules/.test(t) || (await page.eval(`!!document.getElementById("el-lim-K")`))) failures.push("principal: sees the superintendent's rules form or second looks");
        await axeScan(page, "principal: transport eligibility", a11y);

        await page.eval(click("Answer Alice A's request"));
        if (!(await waitFor(`document.activeElement?.id === "el-learner"`))) failures.push("principal: the learner didn't open with focus on its heading");
        else {
          await has([`No decision for ${short(year)} yet.`, "12 Elm Street, Hilltop, 05001", "Received", "Not on a bus.", "doesn't measure, map or look up addresses"], "principal learner");
          if (await page.eval(`!document.getElementById("el-dec-name").closest("label").hidden`)) failures.push("principal: a hazard or program list shows for “Lives too far to walk”");
          await axeScan(page, "principal: a learner's bus", a11y);
          const base = "/api/transport/eligibility/students/st1";
          await act(`${set([["el-dec-miles", "2.1"]])} ${submit("el-dec-miles")}`, 1);
          expectSent(0, { method: "POST", path: `${base}/decisions`, schoolYear: year, outcome: "eligible", basis: "distance", distanceMiles: 2.1 }, "distance decision");
          await act(`${set([["el-dec-year", next], ["el-dec-basis", "hazard"]])} if (document.getElementById("el-dec-name").value !== "Route 9") throw Error("no hazard list"); ${submit("el-dec-miles")}`, 2);
          expectSent(1, { method: "POST", path: `${base}/decisions`, schoolYear: next, outcome: "eligible", basis: "hazard", name: "Route 9" }, "hazard decision");
          await act(`${set([["el-dec-outcome", "not_eligible"], ["el-dec-miles", "0.4"]])} if (!document.getElementById("el-dec-basis").closest("label").hidden) throw Error("why shows"); ${submit("el-dec-miles")}`, 3);
          expectSent(2, { method: "POST", path: `${base}/decisions`, schoolYear: year, outcome: "not_eligible", distanceMiles: 0.4 }, "not eligible decision");
          await act(`${set([["el-addr-street", " 14 Elm Street "]])} ${submit("el-addr-street")}`, 4);
          expectSent(3, { method: "PUT", path: `${base}/home-address`, ...home, street: "14 Elm Street" }, "home address");
          await act(`${set([["el-pr-program", "Career Center"], ["el-pr-note", "Asked at the front desk."]])} ${submit("el-pr-note")}`, 5);
          expectSent(4, { method: "POST", path: `${base}/requests`, schoolYear: year, address: home, program: "Career Center", note: "Asked at the front desk." }, "paper request");
          await act(`${set([["el-route", "rt1"], ["el-stop", "sp1"]])} ${submit("el-stop")}`, 6);
          expectSent(5, { method: "POST", path: "/api/transport/routes/rt1/riders", studentId: "st1", stopId: "sp1" }, "put on the bus");
          if (!(await waitFor(`(document.getElementById("el-rider-note")?.innerText || "").startsWith("Put on the bus, with a warning: Alice A has no current “eligible” decision for ${short(year)}")`)))
            failures.push("principal: the district's warning isn't shown after putting a learner on the bus");
          await axeScan(page, "principal: rider warning", a11y);
          trn06Check = "require";
          await act(submit("el-stop"), 7);
          if (!(await waitFor(`(document.getElementById("el-rider-note")?.innerText || "").startsWith("Not put on the bus: the district needs a current “eligible” decision first.")`)))
            failures.push("principal: the district's refusal isn't shown in plain words");
          trn06Check = "warn";
          await page.eval(click("Take off the bus: Bob B, North"));
          if (!(await waitFor(`!!document.querySelector("dialog[open]")`))) failures.push("principal: no dialog before taking a rider off the bus");
          else {
            await axeScan(page, "principal: take off the bus dialog", a11y);
            await act(`document.querySelector("dialog[open] button[type=submit]").click()`, 8);
            expectSent(7, { method: "DELETE", path: "/api/transport/routes/rt1/riders/st2" }, "take off the bus");
          }
        }
      }
      if (page.errors.length) failures.push(`principal transport eligibility: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "superintendent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/transport` });
      await page.mainText();
      if (!(await waitFor(`document.getElementById("el-lim-K")?.value === "1.5"`))) failures.push("superintendent: no district rules form");
      else {
        await has(["Second looks waiting", "Bob B", `“not eligible” for ${short(year)}`, "walk measured at 0.4 miles", "The family's note: The road has no sidewalk.", "Maple: 1 rider", "Oak Middle: 0 riders"], "superintendent eligibility card");
        if (await page.eval(`!!document.querySelector('button[aria-label="Show riders at Oak Middle"]')`)) failures.push("superintendent: a school with no riders offers a list");
        await axeScan(page, "superintendent: transport eligibility", a11y);
        await act(`${set([["el-lim-6", "2"], ["el-hazards", "Route 9\n Mill Creek \n"], ["el-check", "require"]])} document.getElementById("el-courtesy").checked = true; ${submit("el-check")}`, 9);
        expectSent(8, { method: "PUT", path: "/api/transport/eligibility/rules", distanceLimits: { K: 1.5, 1: 1.5, 2: 1.5, 3: 1.5, 4: 1.5, 5: 1.5, 6: 2 },
          hazards: ["Route 9", "Mill Creek"], programs: ["Career Center"], courtesyAllowed: true, riderCheck: "require" }, "save rules");
        await act(click("Show riders at Maple"), 9);
        if (!(await waitFor(`!!document.querySelector('button[aria-label="Take off the bus: Bob B, North"]')`)) || !trn06Trail.includes("superintendent riders-without-current?schoolId=s1"))
          failures.push(`superintendent: one school's list didn't open (${trn06Trail.join(", ")})`);
        await act(click("Decide Bob B's second look"), 9);
        if (!(await waitFor(`!!document.getElementById("el-sl-sl1-outcome")`))) failures.push("superintendent: the second look's decision form didn't open");
        else {
          await has([`School year ${short(year)}`], "superintendent second look");
          if (await page.eval(`!!document.getElementById("el-sl-sl1-year")`)) failures.push("superintendent: a second look's school year can be changed");
          await axeScan(page, "superintendent: decide a second look", a11y);
          await act(`${set([["el-sl-sl1-basis", "hazard"]])} ${submit("el-sl-sl1-miles")}`, 10);
          expectSent(9, { method: "POST", path: "/api/transport/eligibility/second-looks/sl1/answer", schoolYear: year, outcome: "eligible", basis: "hazard", name: "Route 9" }, "decide second look");
        }
      }
      if (page.errors.length) failures.push(`superintendent transport eligibility: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "parent"; page = await Page.open(chrome.port);
      card = `document.querySelector('main section[aria-label="Bus for Alice A"]')`;
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/arrival` });
      await page.mainText();
      if (!(await waitFor(`!!${card}`))) failures.push("guardian: no bus card for Alice A");
      else {
        await has([`Request for ${short(next)}`, "Received", `Request for ${short(year)}`, "Not eligible for the bus.", "The school measured the walk at 0.4 miles.", "Ask for the bus",
          "EduOS never uses your location"], "guardian bus card");
        if (await page.eval(`!!document.querySelector('main section[aria-label="Bus for Ben A"]')`)) failures.push("guardian: a card for the child the API refused");
        if (await page.eval(`[...document.getElementById("fb-c1-year").options].map(o => o.value).join() !== ${jsLiteral(year)}`)) failures.push("guardian: can ask again for the year with an open request");
        if (await page.eval(`document.getElementById("fb-c1-street").autocomplete !== "address-line1"`)) failures.push("guardian: the address fields don't offer the family's own address");
        await axeScan(page, "guardian: bus card", a11y);
        await page.eval(click("Ask for a second look for Alice A"));
        await act(confirmJs("Why should the district look again?", "The road has no sidewalk."), 11);
        expectSent(10, { method: "POST", path: "/api/transport/eligibility/students/c1/decisions/d9/second-look", note: "The road has no sidewalk." }, "second look");
        await act(`${set([["fb-c1-note", " Our walk crosses the quarry road. "]])} ${submit("fb-c1-note")}`, 12);
        expectSent(11, { method: "POST", path: "/api/transport/eligibility/students/c1/requests", schoolYear: year, address: { street: "12 Elm Street", unit: "Apt 4", city: "Hilltop", postalCode: "05001" },
          note: "Our walk crosses the quarry road." }, "ask for the bus");
      }
      if (page.errors.length) failures.push(`guardian bus card: ${page.errors[0].split("\n")[0]}`);
      page.close();

      // Negative: a named crew member opens bus status: no card, and no eligibility read at all.
      state.role = "sro"; page = await Page.open(chrome.port); trn06Trail = [];
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/crew` });
      await page.mainText();
      if (!(await waitFor(`[...document.querySelectorAll("main button")].some(b => b.textContent === "Open bus status")`))) failures.push("sro: no Open bus status");
      else {
        await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent === "Open bus status").click()`);
        if (!(await waitFor(`document.querySelector("main h2")?.textContent === "Transport status"`))) failures.push("sro: bus status didn't open");
        else if (await page.eval(`!!document.querySelector('main section[aria-label="Transport eligibility"]')`) || trn06Trail.length) failures.push(`sro: sees bus eligibility (${trn06Trail.join(", ")})`);
      }
      if (page.errors.length) failures.push(`sro bus status: ${page.errors[0].split("\n")[0]}`);
      if (trn06Sent.length !== 12) failures.push(`transport eligibility: ${trn06Sent.length} writes, expected 12`);
    } finally { page?.close(); trn06 = false; trn06Check = "warn"; }
  }
  // NTF-01: on Account, a parent turns email on, verifies a phone (a wrong code first) and turns texts on by keyboard, and turns bus
  // notices off; a teacher sees email and texts only, never asks for reminder or bus settings, and reads that texts aren't set up
  // in plain words; a maintenance worker turns overdue reminders off. Every switch is labelled with a 44px target. Passes axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const sentCount = async n => { for (let i = 0; i < 50 && ntf01Sent.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    const card = `document.querySelector('main section[aria-label="Notifications"]')`;
    const text = () => page.eval(`${card}?.innerText || ""`);
    const set = (id, v) => `(() => { const el = document.getElementById(${jsLiteral(id)}); el.value = ${jsLiteral(v)}; el.dispatchEvent(new Event("input")); })()`;
    const submit = id => `document.getElementById(${jsLiteral(id)}).form.querySelector("button[type=submit]").click()`;
    const tick = id => `document.getElementById(${jsLiteral(id)}).click()`;
    const expectSent = (i, want, what) => { const { role: _r, ...got } = ntf01Sent[i] || {}; if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`NTF-01 ${what}: ${JSON.stringify(ntf01Sent[i])}`); };
    // Each switch and field: one label whose text starts the accessible name, and a 44px target.
    const labelled = async (ids, who) => {
      const bad = await page.eval(`${jsLiteral(ids)}.filter(id => { const el = document.getElementById(id); if (!el || el.labels.length !== 1) return true;
        const target = el.type === "checkbox" ? el.labels[0] : el; return !el.labels[0].textContent.trim() || target.getBoundingClientRect().height < 44; })`);
      if (bad.length) failures.push(`${who}: not labelled or under 44px: ${bad.join(", ")}`);
    };
    const open = async role => {
      ntf01Reset(); state.role = role; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/me` });
      await page.mainText();
      return waitFor(`!!${card}`);
    };
    const phone = "/api/me/phone-verification";
    ntf01 = true; ntf01Sent = []; ntf01Trail = [];
    try {
      if (!(await open("parent"))) failures.push("parent: no Notifications card on Account");
      else {
        const t = await text();
        for (const w of ["Email", "EduOS will send you messages by email.", "Text messages", "add your mobile number", "Bus arrival notices"]) if (!t.includes(w)) failures.push(`parent notifications: "${w}" is missing`);
        if (t.includes("School operations reminders")) failures.push("parent: sees school operations reminders");
        await labelled(["ntf-email", "ntf-phone", "ntf-bus"], "parent notifications");
        if (await page.eval(`document.getElementById("ntf-email").getAttribute("aria-describedby") !== "ntf-email-hint" || !document.getElementById("ntf-code").form.hidden`))
          failures.push("parent: the email line isn't tied to its switch, or the code field shows before a code is sent");
        await axeScan(page, "parent: notifications", a11y);
        await page.eval(tick("ntf-email")); await sentCount(1);
        expectSent(0, { method: "PUT", path: "/api/me/notification-preferences", emailEnabled: true }, "email on");
        await page.eval(`${set("ntf-phone", "+1 (555) 555-0123")}; ${submit("ntf-phone")}`); await sentCount(2);
        expectSent(1, { method: "POST", path: `${phone}/start`, phoneE164: "+15555550123" }, "send a code");
        if (!(await waitFor(`document.activeElement?.id === "ntf-code" && !document.getElementById("ntf-code").form.hidden`))) failures.push("parent: the code field didn't open with focus");
        else {
          if (await page.eval(`(c => c.autocomplete !== "one-time-code" || c.inputMode !== "numeric")(document.getElementById("ntf-code"))`)) failures.push("parent: the code field isn't a one-time code field");
          await labelled(["ntf-code"], "parent code");
          await axeScan(page, "parent: phone code", a11y);
          await page.eval(`${set("ntf-code", "000000")}; ${submit("ntf-code")}`); await sentCount(3);
          expectSent(2, { method: "POST", path: `${phone}/check`, phoneE164: "+15555550123", code: "000000" }, "wrong code");
          if (!(await waitFor(`${card}.innerText.includes("That code didn't work. Check it, or send a new code.")`))) failures.push("parent: a wrong code isn't explained");
          await page.eval(`${set("ntf-code", "123456")}; ${submit("ntf-code")}`); await sentCount(4);
          expectSent(3, { method: "POST", path: `${phone}/check`, phoneE164: "+15555550123", code: "123456" }, "right code");
          if (!(await waitFor(`document.activeElement?.id === "ntf-sms"`))) failures.push("parent: texts didn't offer themselves once the phone was verified");
          else {
            for (const w of ["Your phone: +15555550123", "Message and data rates may apply.", "Phone verified."]) if (!(await text()).includes(w)) failures.push(`parent verified: "${w}" is missing`);
            for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: " ", code: "Space", windowsVirtualKeyCode: 32, text: type === "keyDown" ? " " : "" });
            await sentCount(5);
            expectSent(4, { method: "PUT", path: "/api/me/notification-preferences", smsEnabled: true }, "texts on by keyboard");
          }
        }
        await page.eval(tick("ntf-bus")); await sentCount(6);
        expectSent(5, { method: "PUT", path: "/api/transport/arrival-alerts/preference", enabled: false }, "bus notices off");
        await labelled(["ntf-email", "ntf-sms", "ntf-bus"], "parent notifications set");
        await axeScan(page, "parent: notifications set", a11y);
      }
      if (page.errors.length) failures.push(`parent notifications: ${page.errors[0].split("\n")[0]}`);
      page.close();

      if (!(await open("teacher"))) failures.push("teacher: no Notifications card on Account");
      else {
        const t = await text();
        if (!t.includes("Email") || !t.includes("Text messages") || /School operations reminders|Bus arrival notices/.test(t)) failures.push(`teacher notifications: wrong parts: ${t.slice(0, 200)}`);
        if (ntf01Trail.some(x => x.startsWith("teacher") && !x.includes("/api/me/"))) failures.push(`teacher: asked for reminder or bus settings (${ntf01Trail.join(", ")})`);
        ntf01Data.noTexts = true;
        await page.eval(`${set("ntf-phone", "+15555550199")}; ${submit("ntf-phone")}`); await sentCount(7);
        expectSent(6, { method: "POST", path: `${phone}/start`, phoneE164: "+15555550199" }, "teacher send a code");
        if (!(await waitFor(`${card}.innerText.includes("Text messages aren't available in your district yet.")`)) || !(await page.eval(`document.getElementById("ntf-code").form.hidden`)))
          failures.push("teacher: texts not set up isn't said plainly, or a code field opened");
        await axeScan(page, "teacher: notifications", a11y);
      }
      if (page.errors.length) failures.push(`teacher notifications: ${page.errors[0].split("\n")[0]}`);
      page.close();

      if (!(await open("maintenance"))) failures.push("maintenance: no Notifications card on Account");
      else {
        const t = await text();
        for (const w of ["School operations reminders", "Reminders in EduOS", "A task is due within a day", "A task is overdue", "A task is escalated"]) if (!t.includes(w)) failures.push(`maintenance notifications: "${w}" is missing`);
        if (t.includes("Bus arrival notices")) failures.push("maintenance: sees bus arrival notices");
        const ops = ["ntf-ops-in", "ntf-ops-due", "ntf-ops-overdue", "ntf-ops-escalation"];
        await labelled(ops, "maintenance reminders");
        if (!(await page.eval(`${jsLiteral(ops)}.every(id => document.getElementById(id).checked)`))) failures.push("maintenance: reminders don't start on");
        await page.eval(tick("ntf-ops-overdue")); await sentCount(8);
        expectSent(7, { method: "PUT", path: "/api/school-operations/notification-preferences", in_app_enabled: true, due_soon_enabled: true, overdue_enabled: false, escalation_enabled: true }, "overdue reminders off");
        await axeScan(page, "maintenance: notifications", a11y);
      }
      if (page.errors.length) failures.push(`maintenance notifications: ${page.errors[0].split("\n")[0]}`);
      page.close();

      // District roles are never sent a school operations reminder, so they get no switches and never ask for them.
      if (!(await open("superintendent"))) failures.push("superintendent: no Notifications card on Account");
      else if ((await text()).includes("School operations reminders")) failures.push("superintendent: sees school operations reminders");
      if (ntf01Trail.some(x => x.startsWith("superintendent") && x.includes("school-operations"))) failures.push("superintendent: asked for reminder settings");
      if (page.errors.length) failures.push(`superintendent notifications: ${page.errors[0].split("\n")[0]}`);
      if (ntf01Sent.length !== 8) failures.push(`notifications: ${ntf01Sent.length} writes, expected 8`);
    } finally { page?.close(); ntf01 = false; }
  }
  // RANK-01: the superintendent sees every school's coverage, opens one, and can verify; the principal enters figures. Pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    try {
      state.role = "superintendent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/rankings` });
      await page.mainText();
      if (!(await waitFor(`(document.querySelector("main")?.textContent || "").includes("2 of 6 · 40% of the weight")`))) failures.push("superintendent: rankings coverage");
      await axeScan(page, "superintendent: U.S. News indicators", a11y);
      await page.eval(`document.querySelector('main button[aria-label="Open: Maple"]').click()`);
      if (!(await waitFor(`!!document.querySelector('main button[aria-label="Verify: graduation_rate"]')`))) failures.push("superintendent: no Verify");
      const t = await page.eval(`document.querySelector("main").textContent`);
      for (const w of ["91.4%", "2023-24: Graduation rate 89%", "Not verified yet", "1 earlier figure is kept as history"]) if (!t.includes(w)) failures.push(`school rankings: ${w}`);
      await axeScan(page, "superintendent: one school's indicators", a11y);
      if (page.errors.length) failures.push(`rankings: ${page.errors[0].split("\n")[0]}`);
      page.close();
      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/rankings` });
      await page.mainText();
      await waitFor(`!!document.querySelector('main button[aria-label="Enter figures: graduation_rate"]')`);
      await page.eval(`document.querySelector('main button[aria-label="Enter figures: graduation_rate"]').click()`);
      if (!(await waitFor(`!!document.querySelector("dialog[open] #rk-rate")`))) failures.push("principal: no enter-figures dialog");
      await axeScan(page, "principal: enter figures", a11y);
      if (page.errors.length) failures.push(`principal rankings: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); }
  }
  // Student app Phase E: the pupil's Help page, and display settings applied once saved. Passes axe.
  {
    state.role = "pupil";
    themeFixture = { allowed: ["gold", "midnight"], forced: null, selected: "gold" };
    const page = await Page.open(chrome.port);
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const wants = ["If you need help right now", "call or text 988", "Talk to an adult at school", "ask any of your teachers", "Check in with a counselor", "Help with your work",
      "hints, not answers", "School resources", "Make EduOS easier to read", "There's no student-to-student messaging"];
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/help` });
      let text = await page.mainText();
      for (const end = Date.now() + 5000; Date.now() < end && !wants.every(w => text.includes(w)); await new Promise(r => setTimeout(r, 50))) text = await page.mainText();
      for (const w of wants) if (!text.includes(w)) failures.push(`pupil help: "${w}" is missing`);
      await axeScan(page, "pupil: help", a11y);
      const palette = await page.eval(`(() => { const s = document.querySelector("#pref-palette"); return s ? { value: s.value, options: Array.from(s.options, o => o.value) } : null; })()`);
      if (JSON.stringify(palette) !== JSON.stringify({ value: "gold", options: ["gold", "midnight"] })) failures.push(`pupil theme: unexpected picker ${JSON.stringify(palette)}`);
      if (palette) {
        await page.eval(`(() => { const s = document.querySelector("#pref-palette"); s.value = "midnight"; s.form.requestSubmit(); })()`);
        if (!(await waitFor(`document.documentElement?.dataset.theme === "midnight"`))) failures.push("pupil theme: did not render confirmed Midnight");
        const colours = await page.eval(`(() => { const s = getComputedStyle(document.documentElement); return [s.getPropertyValue("--bg").trim(), s.getPropertyValue("--school").trim()]; })()`);
        if (JSON.stringify(colours) !== JSON.stringify(["#0b1020", "#1f4e79"])) failures.push(`pupil theme: palette or school colours wrong ${JSON.stringify(colours)}`);
        if (themeFixture.selected !== "midnight") failures.push("pupil theme: preference was not saved");
        await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await axeScan(page, "pupil: Midnight theme (390px)", a11y);
        await focusScan(page, "pupil: Midnight theme (390px)", a11y);
      }
      await page.eval(`(() => { document.querySelector("#pref-size-larger").click(); document.querySelector("#pref-contrast").click(); document.querySelector("#pref-motion").click();
        document.querySelector("#pref-motion").form.requestSubmit(); })()`);
      let d = {};
      for (let i = 0; i < 50 && d.text !== "larger"; i++) { await new Promise(r => setTimeout(r, 100)); d = await page.eval(`({ ...document.documentElement.dataset })`); }
      if (d.text !== "larger" || d.contrast !== "more" || d.motion !== "reduce") failures.push(`pupil help: display settings not applied: ${JSON.stringify(d)}`);
      await axeScan(page, "pupil: help (larger text, high contrast)", a11y);
      if (d.theme !== "midnight") failures.push("pupil theme: accessibility setting replaced the palette");
      appearance = "light";
      themeFixture.forced = "gold";
      await page.send("Page.reload", {});
      if (!(await waitFor(`document.documentElement?.dataset.theme === "gold" && document.documentElement.dataset.appearance === "light" && document.querySelector("#pref-palette")?.disabled === true`)))
        failures.push("pupil theme: forced Gold/light did not lock the picker");
      await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-contrast", value: "more" }] });
      const hc = await page.eval(`getComputedStyle(document.documentElement).getPropertyValue("--muted").trim()`);
      if (hc !== "#1f2b3d") failures.push(`pupil theme: device high contrast not applied in light palette: ${hc}`);
      await page.send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }, { name: "prefers-reduced-motion", value: "reduce" }] });
      await axeScan(page, "pupil: forced Gold light theme", a11y);
      if (page.errors.length) failures.push(`pupil help: ${page.errors[0].split("\n")[0]}`);
    } finally { themeFixture = null; appearance = "dark"; page.close(); }
  }
  // Student app Phase D: a pupil's Home leads with Today at school. Passes axe.
  {
    state.role = "pupil";
    const page = await Page.open(chrome.port);
    const wants = ["Today at school", "09:00 Math 3", "Room 202", "Library visit", "18:00 Robotics build night", "Library books", "Charlotte's Web", "Overdue", "My clubs & teams", "Falcons Soccer", "My week"];
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/home` });
      let text = await page.mainText();
      for (const end = Date.now() + 5000; Date.now() < end && !wants.every(w => text.includes(w)); await new Promise(r => setTimeout(r, 50))) text = await page.mainText();
      for (const w of wants) if (!text.includes(w)) failures.push(`pupil today: "${w}" is missing`);
      await axeScan(page, "pupil: today at school", a11y);
      if (page.errors.length) failures.push(`pupil today: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); }
  }
  // Student app Phase C: a pupil's grades say which kind of number each is. Passes axe.
  {
    state.role = "pupil";
    const page = await Page.open(chrome.port);
    const wants = ["My grades & progress", "How to read this", "Current grade:", "calculated from graded work", "Missing · not counted yet", "Teacher: Lovely poster.",
      "attempt 1 of 2 · your best attempt counts", "Corrected from A (92%)", "past course", "Practice estimates", "about 62%", "Not part of any grade",
      "At benchmark", "Early reading · Synthetic screener · Fall 2025-2026", "It isn't a grade.", "Advanced manufacturing · Active", "1 course completed", "Attended a career fair", "CPR, First Aid and AED"];
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/progress` });
      let text = await page.mainText();
      for (const end = Date.now() + 5000; Date.now() < end && !wants.every(w => text.includes(w)); await new Promise(r => setTimeout(r, 50))) text = await page.mainText();
      for (const w of wants) if (!text.includes(w)) failures.push(`pupil progress: "${w}" is missing`);
      await axeScan(page, "pupil: grades and progress", a11y);
      if (page.errors.length) failures.push(`pupil progress: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); }
  }
  // Student app Phase B: a pupil's week, a teacher's class times, the principal's calendar. All pass axe.
  for (const [role, path, wants] of [["pupil", "schedule", ["My schedule", "09:00–09:50 Math 3", "Library visit", "Robotics build night", "No school: Teacher workday", "America/New_York"]],
    ["principal", "overview", ["School calendar", "Teacher workday"]]]) {
    state.role = role;
    const page = await Page.open(chrome.port);
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${path}` });
      let text = await page.mainText();
      for (const end = Date.now() + 6000; Date.now() < end && !wants.every(w => text.includes(w)); await new Promise(r => setTimeout(r, 50))) text = await page.mainText();
      for (const w of wants) if (!text.includes(w)) failures.push(`${role} day planner: "${w}" is missing`);
      await axeScan(page, `${role}: day planner`, a11y);
      if (page.errors.length) failures.push(`${role} day planner: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); }
  }
  // LRH-01: the superintendent's catalog, a principal's collection choice, a pupil's browse. All pass axe.
  for (const [role, wants] of [["superintendent", ["Digital resources", "Evacuation procedures", "needs licence approval", "Approve licence", "Publish collection", "Fractions picture book"]],
    ["principal", ["Collections for your school", "Use at our school", "Fractions picture book"]], ["pupil", ["Digital resources", "Fractions picture book", "E-book · Grades 2–4"]]]) {
    state.role = role;
    const page = await Page.open(chrome.port);
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/library` });
      let text = await page.mainText();
      for (const end = Date.now() + 5000; Date.now() < end && !text.includes("Fractions picture book"); await new Promise(r => setTimeout(r, 50))) text = await page.mainText();
      for (const w of wants) if (!text.includes(w)) failures.push(`${role} digital resources: "${w}" is missing`);
      if (!text.includes("Proposed by an agent source check, not a district approval · National Archives · Checked 2026-12-23 · Redistributable · Credit <em>Archives</em>"))
        failures.push(`${role}: missing or unescaped browse provenance`);
      if (!(await page.eval(`!!document.querySelector('a[aria-label="Rights page for Archive images"][href="https://example.org/rights"][rel="noopener noreferrer"][target="_blank"]') && !document.querySelector('a[href="http://example.org/unsafe"]')`)))
        failures.push(`${role}: incorrect rights links`);
      await axeScan(page, `${role}: digital resources`, a11y);
      if (page.errors.length) failures.push(`${role} digital resources: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); }
  }
  // APP-09 (1.2a, 1.2b): a librarian's holds and overdue notices; a district leader with no school sends no notices. Both pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    try {
      state.role = "librarian"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/library` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector('section[aria-label="Holds"]')`))) failures.push("librarian: no holds card");
      const desk = await page.eval(`document.querySelector("main").textContent`);
      for (const w of ["Holes", "Waiting since", "Wonder", "Ready since", "Ready for pick-up", "Picked up", "Place a hold", "Overdue books", "Matilda", "Send overdue notices", "Send due-soon reminders", "Notices sent", "Overdue notice"])
        if (!desk.includes(w)) failures.push(`librarian holds and notices: "${w}" is missing`);
      await axeScan(page, "librarian: holds and overdue notices", a11y);
      await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent === "Send overdue notices").click()`);
      if (!(await waitFor(`!!document.querySelector("dialog[open]")`))) failures.push("librarian: sending notices didn't ask first");
      else {
        if (libraryNotices.length) failures.push("librarian: notices sent before the answer");
        await page.eval(`document.querySelector("dialog[open] button[type=submit]").click()`);
        if (!(await waitFor(`(document.getElementById("toast")?.textContent || "") === "Sent for 2 books."`))) failures.push("librarian: no sent toast");
        if (JSON.stringify(libraryNotices) !== JSON.stringify([{ noticeType: "overdue_digest" }])) failures.push(`librarian: notices sent ${JSON.stringify(libraryNotices)}`);
      }
      if (page.errors.length) failures.push(`librarian holds: ${page.errors[0].split("\n")[0]}`);
      page.close(); page = null;

      state.role = "superintendent"; mockSchool = null; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/library` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector('section[aria-label="Overdue books"]')`))) failures.push("superintendent: no overdue card");
      const district = await page.eval(`document.querySelector("main").textContent`);
      if (!district.includes("Matilda")) failures.push("superintendent: overdue book missing");
      for (const w of ["Send overdue notices", "Notices sent"]) if (district.includes(w)) failures.push(`superintendent with no school: "${w}" shows`);
      if (page.errors.length) failures.push(`superintendent holds: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); mockSchool = "s1"; libraryNotices = []; }
  }
  // APP-09 (1.2c): a principal finds a learner and removes a book after a question; a learner removes only books they added;
  // a family reads the log and can't change it; a librarian finds a learner through the library's own search and sets grade levels. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const open = async role => { state.role = role; page = await Page.open(chrome.port); await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/library` }); await page.mainText(); };
    const removeButtons = `[...document.querySelectorAll("main button")].filter(b => b.textContent === "Remove").map(b => b.getAttribute("aria-label")).join("|")`;
    try {
      await open("principal");
      if (!(await waitFor(`!!document.querySelector('section[aria-label="Reading log"]')`))) failures.push("principal: no reading log card");
      else {
        await page.eval(`(() => { const q = document.querySelector('input[aria-label="Student name or number"]'); q.value = "Alice"; q.closest("form").requestSubmit(); })()`);
        if (!(await waitFor(`!!document.querySelector('button[aria-label="Open reading log: Alice A"]')`))) failures.push("principal: student search found no one");
        else {
          await page.eval(`document.querySelector('button[aria-label="Open reading log: Alice A"]').click()`);
          if (!(await waitFor(`!!document.querySelector('section[aria-label="Alice A\\'s reading log"] li')`))) failures.push("principal: the reading log didn't open");
          const log = await page.eval(`document.querySelector("main").textContent`);
          for (const w of ["2 books: Grade 4, 1 · Grade level not set, 1", "Holes", "Wonder", "Add a book", "Book grade levels"]) if (!log.includes(w)) failures.push(`principal reading log: "${w}" is missing`);
          if (await page.eval(removeButtons) !== "Remove Holes|Remove Wonder") failures.push(`principal: remove buttons ${await page.eval(removeButtons)}`);
          await axeScan(page, "principal: reading log", a11y);
          await page.eval(`document.querySelector('button[aria-label="Remove Wonder"]').click()`);
          if (!(await waitFor(`!!document.querySelector("dialog[open]")`))) failures.push("principal: removing a book didn't ask first");
          else {
            if (readingSent.length) failures.push("principal: book removed before the answer");
            await page.eval(`document.querySelector("dialog[open] button[type=submit]").click()`);
            if (!(await waitFor(`(document.getElementById("toast")?.textContent || "") === "Removed."`))) failures.push("principal: no removed toast");
            if (JSON.stringify(readingSent) !== JSON.stringify([{ path: "/api/library/reading/records/rr2/void" }])) failures.push(`principal: sent ${JSON.stringify(readingSent)}`);
          }
        }
      }
      if (page.errors.length) failures.push(`principal reading log: ${page.errors[0].split("\n")[0]}`);
      page.close(); page = null;

      await open("pupil");
      if (!(await waitFor(`!!document.querySelector('section[aria-label="Books I\\'ve read"] li')`))) failures.push("pupil: no reading log");
      else {
        if (await page.eval(removeButtons) !== "Remove Holes") failures.push(`pupil: remove buttons ${await page.eval(removeButtons)}`);
        if (!(await page.eval(`!!document.querySelector('section[aria-label="Books I\\'ve read"] details summary')`))) failures.push("pupil: no Add a book form");
        await axeScan(page, "pupil: reading log", a11y);
      }
      if (page.errors.length) failures.push(`pupil reading log: ${page.errors[0].split("\n")[0]}`);
      page.close(); page = null;

      await open("parent");
      if (!(await waitFor(`!!document.querySelector('section[aria-label="Books Alice A has read"] li')`))) failures.push("parent: no reading log");
      else {
        if (await page.eval(removeButtons)) failures.push("parent: can remove a book");
        if (await page.eval(`!!document.querySelector("main details summary")`)) failures.push("parent: can add a book");
        await axeScan(page, "parent: reading log", a11y);
      }
      if (page.errors.length) failures.push(`parent reading log: ${page.errors[0].split("\n")[0]}`);
      page.close(); page = null;

      await open("librarian");
      if (!(await waitFor(`!!document.querySelector('section[aria-label="Book grade levels"]')`))) failures.push("librarian: no book grade levels card");
      if (!(await waitFor(`!!document.querySelector('section[aria-label="Reading log"]')`))) failures.push("librarian: no reading log search");
      else {
        await page.eval(`(() => { const q = document.querySelector('input[aria-label="Student name or number"]'); q.value = "A"; q.closest("form").requestSubmit(); })()`);
        if (!(await waitFor(`(document.getElementById("toast")?.textContent || "") === "Type at least two letters of the name or number."`))) failures.push("librarian: a one-letter search is allowed");
        if (await page.eval(`!!document.querySelector('button[aria-label="Open reading log: Alice A"]')`)) failures.push("librarian: a one-letter search found someone");
        await page.eval(`(() => { const q = document.querySelector('input[aria-label="Student name or number"]'); q.value = "Alice"; q.closest("form").requestSubmit(); })()`);
        if (!(await waitFor(`!!document.querySelector('button[aria-label="Open reading log: Alice A"]')`))) failures.push("librarian: student search found no one");
        // The library search's row (no school name), not the student directory's.
        const row = await page.eval(`document.querySelector('button[aria-label="Open reading log: Alice A"]').closest("li").querySelector(".muted").textContent`);
        if (row !== "Grade 10") failures.push(`librarian: search row "${row}"`);
        await page.eval(`document.querySelector('button[aria-label="Open reading log: Alice A"]').click()`);
        if (!(await waitFor(`!!document.querySelector('section[aria-label="Alice A\\'s reading log"] li')`))) failures.push("librarian: the reading log didn't open");
        await axeScan(page, "librarian: reading log", a11y);
      }
      if (page.errors.length) failures.push(`librarian reading log: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); readingSent = []; }
  }
  // SAFE-08 (4.9): a principal finds a student, sees that a change lapsed the last verification and records one after a
  // question; a family confirms a child's contacts after a question. Each sends an empty body and passes axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const open = async (role, tab) => { state.role = role; page = await Page.open(chrome.port); await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${tab}` }); await page.mainText(); };
    const card = `(document.querySelector('section[aria-label="Emergency contact checks"]')?.textContent || "")`;
    try {
      await open("principal", "history");
      if (!(await waitFor(`!!document.getElementById("ecc-q")`))) failures.push("principal: no emergency contact checks card");
      else {
        await page.eval(`(() => { const q = document.getElementById("ecc-q"); q.value = "Alice"; q.closest("form").requestSubmit(); })()`);
        if (!(await waitFor(`!!document.querySelector('button[aria-label="Open emergency contact checks: Alice A"]')`))) failures.push("principal: emergency contact search found no one");
        else {
          await page.eval(`document.querySelector('button[aria-label="Open emergency contact checks: Alice A"]').click()`);
          if (!(await waitFor(`!!document.querySelector('button[aria-label="Record that I verified them: Alice A"]')`))) failures.push("principal: the checks didn't open");
          else {
            const text = await page.eval(card);
            for (const w of ["Verified by the school", "Contacts changed since", "Confirmed by the family", "Up to date", "Contacts last changed"]) if (!text.includes(w)) failures.push(`principal checks: "${w}" is missing`);
            if (text.includes("Confirm emergency contacts")) failures.push("principal: offered the family's confirmation");
            await axeScan(page, "principal: emergency contact checks", a11y);
            await page.eval(`document.querySelector('button[aria-label="Record that I verified them: Alice A"]').click()`);
            if (!(await waitFor(`!!document.querySelector("dialog[open]")`))) failures.push("principal: recording a verification didn't ask first");
            else {
              if (eccSent.length) failures.push("principal: verification sent before the answer");
              await page.eval(`document.querySelector("dialog[open] button[type=submit]").click()`);
              if (!(await waitFor(`(document.getElementById("toast")?.textContent || "") === "Verification recorded."`))) failures.push("principal: no recorded toast");
              if (JSON.stringify(eccSent) !== JSON.stringify([{ path: "/api/students/c9/emergency-contact-checks/verify", role: "principal", body: {} }])) failures.push(`principal: sent ${JSON.stringify(eccSent)}`);
              if (!(await waitFor(`!${card}.includes("Contacts changed since")`))) failures.push("principal: the lapsed verification still shows after recording one");
            }
          }
        }
      }
      if (page.errors.length) failures.push(`principal emergency contact checks: ${page.errors[0].split("\n")[0]}`);
      page.close(); page = null; eccSent = [];

      await open("parent", "children");
      if (!(await waitFor(`!!document.querySelector('button[aria-label="Confirm emergency contacts: Alice A"]')`))) failures.push("parent: no emergency contacts confirmation");
      else {
        if (await page.eval(`document.querySelector("main").textContent.includes("Record that I verified them")`)) failures.push("parent: offered the school's verification");
        await page.eval(`document.querySelector('button[aria-label="Confirm emergency contacts: Alice A"]').click()`);
        if (!(await waitFor(`!!document.querySelector("dialog[open]")`))) failures.push("parent: confirming didn't ask first");
        else {
          if (eccSent.length) failures.push("parent: confirmation sent before the answer");
          await page.eval(`document.querySelector("dialog[open] button[type=submit]").click()`);
          if (!(await waitFor(`(document.getElementById("toast")?.textContent || "") === "Confirmed. Thank you."`))) failures.push("parent: no confirmed toast");
          if (JSON.stringify(eccSent) !== JSON.stringify([{ path: "/api/students/c1/emergency-contact-checks/confirm", role: "parent", body: {} }])) failures.push(`parent: sent ${JSON.stringify(eccSent)}`);
        }
        await axeScan(page, "parent: emergency contacts", a11y);
      }
      if (page.errors.length) failures.push(`parent emergency contacts: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); eccSent = []; }
  }
  // APP-13 (1.3): a principal records a needs-work inspection and creates due work orders after a question;
  // maintenance records inspections and gets no schedules; a superintendent reads both and changes neither. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const open = async (role, tab) => { state.role = role; page = await Page.open(chrome.port); await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${tab}` }); await page.mainText(); };
    const has = sel => page.eval(`!!document.querySelector('${sel}')`);
    try {
      await open("principal", "staffing");
      if (!(await waitFor(`!!document.querySelector('section[aria-label="Facilities inspections"] li')`))) failures.push("principal: no inspections");
      else {
        const main = await page.eval(`document.querySelector("main").textContent`);
        for (const w of ["Gym", "Work order opened", "Change HVAC filters", "Create due work orders"]) if (!main.includes(w)) failures.push(`principal facilities: "${w}" is missing`);
        if (main.includes("Restock first-aid kits")) failures.push("principal facilities: a health office schedule shows");
        await axeScan(page, "principal: inspections and maintenance", a11y);
        await page.eval(`(() => { const f = document.querySelector('form[aria-label="Record an inspection"]');
          f.querySelector('input[aria-label="Area checked"]').value = "Boiler room";
          const r = f.querySelector('select[aria-label="Result"]'); r.value = "needs_work"; r.dispatchEvent(new Event("change"));
          f.querySelector('select[aria-label="Work order priority"]').value = "urgent"; f.requestSubmit(); })()`);
        if (!(await waitFor(`(document.getElementById("toast")?.textContent || "") === "Inspection recorded. A work order is open for it."`))) failures.push("principal: no inspection toast");
        if (JSON.stringify(facilitySent) !== JSON.stringify([{ path: "/api/facilities/inspections", area: "Boiler room", result: "needs_work", priority: "urgent" }])) failures.push(`principal: inspection sent ${JSON.stringify(facilitySent)}`);
        facilitySent = [];
        await waitFor(`[...document.querySelectorAll("main button")].some(b => b.textContent === "Create due work orders")`);
        await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent === "Create due work orders").click()`);
        if (!(await waitFor(`!!document.querySelector("dialog[open]")`))) failures.push("principal: creating due work didn't ask first");
        else {
          if (facilitySent.length) failures.push("principal: due work created before the answer");
          await page.eval(`document.querySelector("dialog[open] button[type=submit]").click()`);
          if (!(await waitFor(`(document.getElementById("toast")?.textContent || "") === "2 work orders created."`))) failures.push("principal: no due work toast");
          if (JSON.stringify(facilitySent) !== JSON.stringify([{ path: "/api/school-operations/schedules/run-due" }])) failures.push(`principal: run-due sent ${JSON.stringify(facilitySent)}`);
        }
      }
      if (page.errors.length) failures.push(`principal facilities: ${page.errors[0].split("\n")[0]}`);
      page.close(); page = null;

      await open("maintenance", "facilities");
      const equipmentButton = label => `[...document.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(label)} && !b.hidden)`;
      for (const label of ["Load more equipment","Retry loading equipment"]) {
        if (!await waitFor("!!"+equipmentButton(label))) failures.push("Missing "+label);
        else await page.eval(equipmentButton(label)+".click()");
      }
      if (!await waitFor("document.body.innerText.includes('51 assets loaded · 1 in repair · 50 retired')")) failures.push("equipment page counts");
      if (!(await waitFor(`!!document.querySelector('section[aria-label="Facilities inspections"] li')`))) failures.push("maintenance: no inspections");
      else {
        if (!(await has('form[aria-label="Record an inspection"]'))) failures.push("maintenance: no inspection form");
        if (await has('section[aria-label="Preventive maintenance"]')) failures.push("maintenance: sees schedules");
        await axeScan(page, "maintenance: inspections", a11y);
      }
      if (page.errors.length) failures.push(`maintenance facilities: ${page.errors[0].split("\n")[0]}`);
      page.close(); page = null;

      await open("superintendent", "staffing");
      if (!(await waitFor(`!!document.querySelector('section[aria-label="Preventive maintenance"] li')`))) failures.push("superintendent: no schedules");
      else {
        if (await has('form[aria-label="Record an inspection"]')) failures.push("superintendent: can record an inspection");
        if (await has('form[aria-label="Add a maintenance schedule"]')) failures.push("superintendent: can add a schedule");
        const buttons = await page.eval(`[...document.querySelectorAll("main button")].map(b => b.textContent).join("|")`);
        for (const w of ["Pause", "Create due work orders"]) if (buttons.split("|").includes(w)) failures.push(`superintendent: "${w}" shows`);
        await axeScan(page, "superintendent: inspections and maintenance", a11y);
      }
      if (page.errors.length) failures.push(`superintendent facilities: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); facilitySent = []; }
  }
  // OPS-06: a superintendent sees which school each of two same-tag assets belongs to;
  // maintenance sees its own school's rows without a school name and never reads the school list.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const open = async (role, tab) => { state.role = role; page = await Page.open(chrome.port); await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${tab}` }); await page.mainText(); };
    const rowText = `[...document.querySelectorAll('section[aria-label="Equipment and asset register"] li')].map(li => li.textContent)`;
    state.assetSchools = [];
    try {
      await open("superintendent", "facilities");
      if (!(await waitFor(`${rowText}.length === 2`))) failures.push("superintendent: the register has no two asset rows");
      else {
        const rows = await page.eval(`JSON.stringify(${rowText})`);
        for (const school of ["Maple", "Oak"]) if (JSON.parse(rows).filter(t => t.includes("Projector cart · AV-1") && t.includes(school + " · audio visual")).length !== 1) failures.push(`superintendent: no asset row names ${school}: ${rows}`);
        await axeScan(page, "superintendent: equipment register", a11y);
      }
      if (page.errors.length) failures.push(`superintendent equipment: ${page.errors[0].split("\n")[0]}`);
      page.close(); page = null;

      await open("maintenance", "facilities");
      if (!(await waitFor(`${rowText}.length === 1`))) failures.push("maintenance: the register has no asset row");
      else {
        const rows = await page.eval(`JSON.stringify(${rowText})`);
        if (/Maple|Oak/.test(rows)) failures.push(`maintenance: an asset row names a school: ${rows}`);
      }
      if (state.assetSchools.includes("maintenance")) failures.push("maintenance: the register read the school list");
      if (page.errors.length) failures.push(`maintenance equipment: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); state.assetSchools = null; }
  }
  // APP-13 (1.4): a principal receives stock and assigns a work order to maintenance at the school only;
  // maintenance keeps parts and gets no assignment card; a superintendent reads both and changes neither. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const open = async (role, tab) => { state.role = role; page = await Page.open(chrome.port); await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${tab}` }); await page.mainText(); };
    const has = sel => page.eval(`!!document.querySelector('${sel}')`);
    try {
      await open("principal", "staffing");
      if (!(await waitFor(`!!document.querySelector('section[aria-label="Maintenance parts"] li')`))) failures.push("principal: no parts");
      else {
        const main = await page.eval(`document.querySelector('section[aria-label="Maintenance parts"]').textContent`);
        for (const w of ["Furnace filter", "3 each on hand", "Low"]) if (!main.includes(w)) failures.push(`principal parts: "${w}" is missing`);
        if (!(await has('form[aria-label="Assign Gym door"]'))) failures.push("principal: no assign form");
        const options = await page.eval(`[...document.querySelectorAll('select[aria-label="Assign Gym door to"] option')].map(o => o.textContent).join("|")`);
        if (options !== "Choose who|Sam Fix") failures.push(`principal: assign options ${options}`);
        await axeScan(page, "principal: parts and work orders", a11y);
        await page.eval(`(() => { const f = document.querySelector('form[aria-label="Record stock"]'); f.querySelector('input[aria-label="How many"]').value = "5"; f.requestSubmit(); })()`);
        if (!(await waitFor(`(document.getElementById("toast")?.textContent || "") === "Saved. 8 each of Furnace filter on hand."`))) failures.push("principal: no stock toast");
        if (JSON.stringify(partsSent) !== JSON.stringify([{ path: "/api/facilities/parts/fp1/movements", reason: "received", change: 5 }])) failures.push(`principal: stock sent ${JSON.stringify(partsSent)}`);
        partsSent = [];
        await waitFor(`!!document.querySelector('form[aria-label="Assign Gym door"]')`);
        await page.eval(`(() => { const f = document.querySelector('form[aria-label="Assign Gym door"]'); f.querySelector("select").value = "u7"; f.requestSubmit(); })()`);
        if (!(await waitFor(`(document.getElementById("toast")?.textContent || "") === "Assigned."`))) failures.push("principal: no assigned toast");
        if (JSON.stringify(partsSent) !== JSON.stringify([{ path: "/api/school-operations/facilities/w1/assign", assignedTo: "u7" }])) failures.push(`principal: assign sent ${JSON.stringify(partsSent)}`);
      }
      if (page.errors.length) failures.push(`principal parts: ${page.errors[0].split("\n")[0]}`);
      page.close(); page = null;

      await open("maintenance", "facilities");
      if (!(await waitFor(`!!document.querySelector('section[aria-label="Maintenance parts"] li')`))) failures.push("maintenance: no parts");
      else {
        if (!(await has('form[aria-label="Record stock"]'))) failures.push("maintenance: no stock form");
        if (await has('section[aria-label="Facilities work orders"]')) failures.push("maintenance: sees the assignment card");
        await axeScan(page, "maintenance: parts", a11y);
      }
      if (page.errors.length) failures.push(`maintenance parts: ${page.errors[0].split("\n")[0]}`);
      page.close(); page = null;

      await open("superintendent", "staffing");
      if (!(await waitFor(`!!document.querySelector('section[aria-label="Facilities work orders"] li')`))) failures.push("superintendent: no work orders");
      else {
        for (const sel of ['form[aria-label="Record stock"]', 'form[aria-label="Add a part"]', 'form[aria-label="Assign Gym door"]', 'form[aria-label="Reorder level for Furnace filter"]'])
          if (await has(sel)) failures.push(`superintendent: ${sel} shows`);
        await axeScan(page, "superintendent: parts and work orders", a11y);
      }
      if (page.errors.length) failures.push(`superintendent parts: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); partsSent = []; }
  }
  // OPS-06: school and district leaders reach the equipment register from a Facilities tab. A principal or
  // vice principal keeps it; a superintendent or district IT admin only reads it. All pass axe.
  for (const role of ["principal", "vice_principal", "superintendent", "it_admin"]) {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    try {
      state.role = role; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/me` });
      await page.mainText();
      if (!(await page.eval(`!!document.querySelector('#tabs a[href="#/facilities"]')`))) failures.push(`${role}: no Facilities tab`);
      else await page.eval(`document.querySelector('#tabs a[href="#/facilities"]').click()`);
      if (!(await waitFor(`!!document.querySelector('section[aria-label="Equipment and asset register"]')`))) failures.push(`${role}: no equipment register on Facilities`);
      else {
        const school = ["principal", "vice_principal"].includes(role);
        const register = await page.eval(`document.querySelector('section[aria-label="Equipment and asset register"]').textContent`);
        if (school !== (await page.eval(`!!document.querySelector('form[aria-label="Add an asset"]')`))) failures.push(`${role}: wrong Add an asset access`);
        if (school === register.includes("District read-only view")) failures.push(`${role}: wrong register wording`);
        const heading = await page.eval(`document.querySelector("#main h2")?.textContent`);
        if (heading !== "Facilities") failures.push(`${role} #/facilities: heading is ${heading}`);
        await axeScan(page, `${role}: Facilities`, a11y);
      }
      if (page.errors.length) failures.push(`${role} facilities: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); }
  }
  // TC-05: the records office's privacy page; the superintendent's emergency reviews; an adult student's sharing; a counselor's emergency form. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    try {
      state.role = "superintendent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/history` });
      await page.mainText();
      if (!(await waitFor(`(document.querySelector("main")?.textContent || "").includes("Emergency access to review")`))) failures.push("superintendent: no emergency reviews");
      if (!(await page.eval(`!!document.querySelector('section[aria-label="Records and privacy"]')`))) failures.push("superintendent: no records & privacy");
      await axeScan(page, "superintendent: history with privacy controls", a11y);
      if (!(await waitFor(`!!document.querySelector('main button[aria-label="Open transfer: Alice A"]')`))) failures.push("superintendent: no incoming transfers");
      await page.eval(`document.querySelector('main button[aria-label="Open transfer: Alice A"]').click()`);
      if (!(await waitFor(`(document.querySelector("main")?.textContent || "").includes("1. Check who sent it")`))) failures.push("superintendent: no transfer check page");
      const ti = await page.eval(`document.querySelector("main").textContent`);
      for (const w of ["Alice A: history from Lakeside Unified", "TEST-SENDER-FP", "Possible matches", "Choose the student", "Reject the whole file", "signed with the older method", "stops accepting these files after December 31, 2027"]) if (!ti.includes(w)) failures.push(`incoming transfer: ${w}`);
      await axeScan(page, "superintendent: incoming history transfer", a11y);
      if (page.errors.length) failures.push(`incoming transfer: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/history` });
      await page.mainText();
      await waitFor(`!!document.querySelector("#rp-q")`);
      await page.eval(`(() => { document.querySelector("#rp-q").value = "Alice"; document.querySelector("#rp-q").form.requestSubmit(); })()`);
      await waitFor(`!!document.querySelector('main button[aria-label="Privacy: Alice A"]')`);
      await page.eval(`document.querySelector('main button[aria-label="Privacy: Alice A"]').click()`);
      if (!(await waitFor(`(document.querySelector("main")?.textContent || "").includes("Alice A: records & privacy")`))) failures.push("principal: no privacy page");
      const t = await page.eval(`document.querySelector("main").textContent`);
      for (const w of ["Restricted", "Order 2026-114", "Who looked", "Teacher S1 (teacher)", "Transfer to another district", "Download transfer file", "TEST-FP", "Who read Alice A's health records", "Nurse One (Nurse): Care plans"]) if (!t.includes(w)) failures.push(`privacy page: ${w}`);
      for (const w of ["Legal hold", "Case 26-CV-0142", "nothing can be deleted"]) if (!t.includes(w)) failures.push(`privacy page (TC-08): ${w}`);
      await axeScan(page, "principal: records & privacy", a11y);
      // I18N-01: the principal records a language for one linked guardian.
      if (!t.includes("Translation isn't available yet")) failures.push("privacy page: no translation setup");
      await page.eval(`(() => { const s = document.querySelector('section[aria-label="Translation setup"] select'); s.value = "es"; s.form.requestSubmit(); })()`);
      if (!(await waitFor(`document.getElementById("toast")?.textContent === "Saved."`))) failures.push("privacy page: translation not saved");
      if (JSON.stringify(translationSent) !== JSON.stringify([{ enabled: true, language: "es", version: 0 }])) failures.push(`translation: sent ${JSON.stringify(translationSent)}`);
      translationSent = [];
      await waitFor(`!!document.querySelector('main button[aria-label="End access: Parent A"]')`);
      // db/182: the principal ends a guardian's app access, with a reason.
      await page.eval(`document.querySelector('main button[aria-label="End access: Parent A"]')?.click()`);
      if (!(await waitFor(`!!document.querySelector("dialog[open] textarea")`))) failures.push("privacy page: ending access doesn't ask why");
      else {
        await axeScan(page, "principal: end a guardian's access", a11y);
        await page.eval(`(() => { const d = document.querySelector("dialog[open]"); d.querySelector("textarea").value = "Order received by the office"; d.querySelector("form").requestSubmit(); })()`);
        if (!(await waitFor(`!!document.querySelector('main button[aria-label="Restore access: Parent A"]')`))) failures.push("privacy page: the ended link can't be restored");
        if (linksEnded.length !== 1 || linksEnded[0].reason !== "Order received by the office") failures.push(`privacy page: sent ${JSON.stringify(linksEnded)}`);
      }
      linksEnded = [];
      if (page.errors.length) failures.push(`privacy page: ${page.errors[0].split("\n")[0]}`);
      page.close();

      // TC-02: the superintendent turns documents on, the reviewer sees one before deciding, and a parent adds one.
      familyDocs = [];
      try {
        const openAs = async (role, hash) => { state.role = role; page = await Page.open(chrome.port);
          await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${hash}` }); await page.mainText(); };
        await openAs("superintendent", "history");
        if (!(await waitFor(`!!document.querySelector("#dp-on")`))) failures.push("superintendent: no document settings");
        else {
          await axeScan(page, "superintendent: history document settings", a11y);
          await page.eval(`(() => { document.querySelector("#dp-size").value = "2"; [...document.querySelectorAll("main button")].find(b => b.textContent === "Save document settings").click(); })()`);
          await waitFor(`(document.body.textContent || "").includes("Saved.")`);
        }
        page.close();
        await openAs("principal", "history");
        if (!(await waitFor(`!!document.querySelector('main ul[aria-label="Documents"] a')`))) failures.push("principal: a family memory's document doesn't show for review");
        page.close();
        await openAs("parent", "children");
        if (!(await waitFor(`!!document.querySelector("#doc-fc1")`))) failures.push("parent: can't add a document to a family memory");
        else {
          await page.eval(`(() => { for (let d = document.querySelector("#doc-fc1"); d; d = d.parentElement) if (d.tagName === "DETAILS") d.open = true; })()`);
          await axeScan(page, "parent: add a document to a family memory", a11y);
          await page.eval(`(() => { const f = document.querySelector("#doc-fc1"), t = new DataTransfer(); t.items.add(new File(["Dear Alice"], "Letter 1.txt", { type: "text/plain" })); f.files = t.files;
            f.closest("details").querySelector("button").click(); })()`);
          await waitFor(`(document.body.textContent || "").includes("Document added.")`);
        }
        const want = [{ path: "/api/history/document-policy", type: "application/json", raw: JSON.stringify({ documentsEnabled: true, maxDocumentBytes: 2097152, maxDocumentsPerContribution: 5 }) },
          { path: "/api/family/children/c1/history-contributions/fc1/documents?name=Letter%201.txt", type: "text/plain; charset=utf-8", raw: "Dear Alice" }];
        if (JSON.stringify(familyDocs) !== JSON.stringify(want)) failures.push(`family documents: sent ${JSON.stringify(familyDocs)}`);
        if (page.errors.length) failures.push(`family documents: ${page.errors[0].split("\n")[0]}`);
      } finally { page.close(); familyDocs = null; }

      // The office writes down an inquiry for a family with no account (docs/ENROLLMENT.md); a superintendent picks the school.
      state.role = "superintendent"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/enrollboard` });
      if (!(await waitFor(`(document.querySelector("main")?.textContent || "").includes("Couldn't load the schools")`))) failures.push("superintendent: an inquiry form with no school to pick");
      page.close();
      for (const role of ["principal", "superintendent"]) {
        state.role = role; page = await Page.open(chrome.port); inquiriesSent = []; inquirySchools = true;
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/enrollboard` });
        await page.mainText();
        if (!(await waitFor(`!!document.querySelector("#ei-f")`))) { failures.push(`${role}: no inquiry form`); page.close(); continue; }
        await axeScan(page, `${role}: enrollment board`, a11y);
        await page.eval(`(() => { const v = { "#ei-f": "Ivy", "#ei-l": "Lane", "#ei-g": "Gail Lane", "#ei-p": "555-010-1234", "#ei-gr": "2" };
          for (const [k, x] of Object.entries(v)) document.querySelector(k).value = x; document.querySelector("#ei-f").form.requestSubmit(); })()`);
        await waitFor(`(document.body.textContent || "").includes("Inquiry added")`);
        const want = { ...(role === "superintendent" ? { schoolId: "s1" } : {}), schoolYear: "2027-28", gradeLevel: "2", childFirstName: "Ivy", childLastName: "Lane",
          guardianName: "Gail Lane", guardianEmail: null, guardianPhone: "555-010-1234", note: null };
        if (JSON.stringify(inquiriesSent) !== JSON.stringify([want])) failures.push(`${role}: inquiry sent ${JSON.stringify(inquiriesSent)}`);
        if (page.errors.length) failures.push(`${role} enrollment: ${page.errors[0].split("\n")[0]}`);
        page.close();
      }
      inquirySchools = false;

      adultStudent = true; state.role = "pupil"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/portfolio` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector('main button[aria-label="Stop sharing with Smoke Parent"]')`))) failures.push("adult student: no sharing controls");
      await axeScan(page, "pupil: sharing my history", a11y);
      page.close(); adultStudent = false;

      state.role = "counselor"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/emergencyrecords` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector("main #em-r")`))) failures.push("counselor: no emergency form");
      await axeScan(page, "counselor: emergency access", a11y);
      if (page.errors.length) failures.push(`counselor emergency: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); adultStudent = false; }
  }
  // SAFE-01: in a lockdown a teacher reports their room (needs help: medical); the SRO and a nurse see their screens. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    try {
      liveLockdown = true; state.role = "teacher"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/safety` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector("main #rs-room")`))) failures.push("teacher lockdown: no room status");
      if ((await page.eval(`document.querySelector("#rs-room").value`)) !== "r12") failures.push("teacher lockdown: timetabled room not chosen");
      await axeScan(page, "teacher: room status in a lockdown", a11y);
      await page.eval(`[...document.querySelectorAll('main [aria-label="Room status"] button')].find(b => b.textContent === "Needs help").click()`);
      await waitFor(`!!document.querySelector("main #rs-need")`);
      await page.eval(`(() => { document.querySelector("#rs-st").value = "2"; [...document.querySelectorAll("main button")].find(b => b.textContent.includes("Send room status")).click(); })()`);
      for (let k = 0; k < 50 && !roomReports.length; k++) await new Promise(r => setTimeout(r, 100));
      const sent = roomReports.at(-1);
      if (!sent || sent.status !== "needs_help" || sent.need !== "medical" || sent.roomId !== "r12" || sent.students !== 2) failures.push(`teacher lockdown: sent ${JSON.stringify(sent)}`);
      if (page.errors.length) failures.push(`teacher lockdown: ${page.errors[0].split("\n")[0]}`);
      if ((await page.mainText()).includes("Bus runs in progress")) failures.push("teacher lockdown: bus run counts shown to a role the API refuses");
      page.close();

      // TRN-09: the principal (a safety lead) sees riders accounted for on each bus run in progress, as counts only.
      state.role = "principal"; sosCaps = true; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/safety` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector('main section[aria-label="Bus runs in progress"]')`))) failures.push("principal lockdown: no bus run counts");
      else {
        const runs = await page.eval(`document.querySelector('main section[aria-label="Bus runs in progress"]').textContent`);
        for (const want of ["North · Bus 12 · afternoon run", "4 riders assigned", "on the bus", "off the bus", "not riding today", "not checked in yet"])
          if (!runs.includes(want)) failures.push(`principal lockdown: bus runs missing "${want}"`);
        await axeScan(page, "principal: bus runs in a lockdown", a11y);
      }
      if (page.errors.length) failures.push(`principal lockdown: ${page.errors[0].split("\n")[0]}`);
      page.close(); sosCaps = false;

      state.role = "sro"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/safety` });
      await page.mainText();
      if (!(await waitFor(`(document.querySelector('main section[aria-label="Rooms"]')?.textContent || "").includes("Needs help: Medical")`))) failures.push("sro: no room board");
      if (!(await page.eval(`document.querySelector('main section[aria-label="Rooms"]').textContent.includes("Classroom screens: 2 of 3 switched (dark and silent). Not yet: Front board (Room 14)")`))) failures.push("sro: no display check");
      await waitFor(`!!document.querySelector("main #rs-room")`);
      await axeScan(page, "sro: room board", a11y);
      if (page.errors.length) failures.push(`sro board: ${page.errors[0].split("\n")[0]}`);
      page.close();

      state.role = "nurse"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/safety` });
      await page.mainText();
      if (!(await waitFor(`!!document.querySelector("main #rs-room")`))) failures.push("nurse lockdown: no room status");
      await axeScan(page, "nurse: room status", a11y);
      page.close();

      // TRN-08: releases are paused in the lockdown, so a named counselor gets no pick-up line and #/pickup stays on Safety.
      state.role = "counselor"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/safety` });
      await page.mainText();
      if ((await page.mainText()).includes("Pick-up line")) failures.push("counselor lockdown: pick-up line offered before reunification");
      await page.eval(`location.hash = "#/pickup"`);
      await new Promise(r => setTimeout(r, 1000));
      if (await page.eval(`!!document.querySelector("main #pass-code") || !document.querySelector("main .sos-banner")`)) failures.push("counselor lockdown: #/pickup left the safety screen");
      page.close();

      // Once reunification starts, the named counselor opens the pick-up line from Safety.
      liveStatus = "reunification"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/safety` });
      await page.mainText();
      if (!(await waitFor(`[...document.querySelectorAll("main button")].some(b => b.textContent.includes("Pick-up line: release to approved adults"))`))) failures.push("counselor reunification: no pick-up line");
      else {
        await axeScan(page, "counselor: safety in reunification", a11y);
        await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent.includes("Pick-up line: release to approved adults")).click()`);
        if (!(await waitFor(`location.hash === "#/pickup" && !!document.querySelector("main #pass-code")`))) failures.push("counselor reunification: pick-up line didn't open");
      }
      if (page.errors.length) failures.push(`counselor reunification: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); liveLockdown = false; liveStatus = "active"; sosCaps = false; }
  }
  // HO-01: the nurse's visits above the operations queue; the family's view; the teacher's course card; the superintendent's setting.
  for (const [role, hash, label, wants] of [
    ["nurse", "healthoffice", "Health office visits", ["Health office visits", "Today (2)", "Alice A", "In the health office", "Back to class", "Open Alice A", "Work queue",
      // HO-03: the review queue.
      "Emergency access to review (1)", "Alice A: opened by Teacher S1 (Teacher)", "3 times in 30 days", "Mark Alice A reviewed"]],
    ["parent", "children", "Alice A", ["Health office", "Ice pack", "From Nurse One: Bumped knee at recess.", "Back to class",
      // HO-02: the family sees the whole plan and decides whether staff see the card.
      "Care plans", "Confirmed by her allergist.", "Not shared with staff", "Share Severe peanut allergy with staff",
      // HO-03: the family sees who opened emergency access, when and why.
      "Emergency health access", "Teacher S1 (Teacher): Trouble breathing in class · reviewed"]],
    ["superintendent", "me", "Health office", ["Keep health office visits for (days)", "Tell families", "never say why", "A guardian approves before staff see a health action card"]],
    ["parent", "me", "Language", ["Show EduOS in", "Español (Spanish), some text still in English", "Safety and emergency messages use your language only when it has been fully reviewed"]],
    ["pupil", "help", "My health card", ["My health card", "Severe peanut allergy"]]]) {
    state.role = role;
    const page = await Page.open(chrome.port);
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${hash}` });
      await page.mainText();
      let text = "";
      for (const end = Date.now() + 6000; Date.now() < end && !wants.every(w => text.includes(w)); await new Promise(r => setTimeout(r, 50))) text = await page.mainText();
      for (const want of wants) if (!text.includes(want)) failures.push(`${role} health office: "${want}" is missing`);
      await axeScan(page, `${role} health office`, a11y);
      if (page.errors.length) failures.push(`${role} health office: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); }
  }
  // SAFE-03: the principal's shelter areas, and the start-an-alert hazard picker. Both pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    try {
      state.role = "principal"; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/devices` });
      await page.mainText();
      await waitFor(`[...document.querySelectorAll("main button")].some(b => b.textContent === "Shelter areas")`);
      await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent === "Shelter areas").click()`);
      if (!(await waitFor(`document.querySelector("#sa-r12")?.value === "Interior hallway B" && document.querySelector("#sa-default")?.value === "Gym hallway"`))) failures.push("principal: shelter areas");
      await axeScan(page, "principal: shelter areas", a11y);
      page.close();
      sosCaps = true; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/sos` });
      await page.mainText();
      await waitFor(`!!document.querySelector('main button.kind.shelter')`);
      await page.eval(`document.querySelector('main button.kind.shelter').click()`);
      if (!(await waitFor(`!!document.querySelector("main #sos-hazard")`))) failures.push("sos: no hazard picker for shelter");
      // SAFE-04: the NWS prompt starts a shelter for the tornado; the weather card lists locations and advisories.
      if (!(await waitFor(`!!document.querySelector('main section[aria-label="Weather warnings"]') && !!document.querySelector("main #wx-lat-s1")`))) failures.push("sos: no weather prompt or settings");
      await page.eval(`document.querySelector('main button[aria-label="Start shelter: Tornado warning, Maple"]').click()`);
      if (!(await waitFor(`document.querySelector("main #sos-hazard")?.value === "tornado"`))) failures.push("sos: weather prompt didn't choose the tornado");
      await axeScan(page, "principal: start a shelter with a hazard", a11y);
      if (page.errors.length) failures.push(`sos hazard: ${page.errors[0].split("\n")[0]}`);
    } finally { page?.close(); sosCaps = false; }
  }
  // SAFE-10: a leader completes a drill, sees counts that say they are no certification, and approves a plan;
  // a teacher reads plans only and gets no drill schedule; a family gets neither. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const textWith = async wants => { let t = ""; for (const end = Date.now() + 6000; Date.now() < end && !wants.every(w => t.includes(w)); await new Promise(r => setTimeout(r, 50))) t = await page.mainText(); return t; };
    const open = async hash => { page?.close(); page = await Page.open(chrome.port); await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${hash}` }); await page.mainText(); };
    const buttons = () => page.eval(`[...document.querySelectorAll("main button")].map(b => b.textContent.trim())`);
    const sentTo = path => safetySent.filter(x => x.path === path);
    const landed = async path => { for (let i = 0; i < 50 && !sentTo(path).length; i++) await new Promise(r => setTimeout(r, 100)); return sentTo(path); };
    try {
      state.role = "principal"; sosCaps = true;
      await open("sos");
      if (!(await waitFor(`[...document.querySelectorAll("main button")].some(b => b.textContent === "Drill schedule")`))) failures.push("principal sos: no Drill schedule button");
      await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent === "Drill schedule").click()`);
      const drills = ["Schedule a drill", "Scheduled drills", "Lockdown", "Overdue", "Drill that was run", "To mark it done, run it from Start an alert", "Done and cancelled",
        "Drill counts", "This is not a compliance certification", "Maple", "Evacuate", "Hold in rooms: 1 scheduled drill past its date"];
      let text = await textWith(drills);
      for (const want of drills) if (!text.includes(want)) failures.push(`principal #/drills: "${want}" is missing`);
      if (/compliant|passed|failed/i.test(text)) failures.push("principal #/drills: the counts give a verdict");
      await axeScan(page, "principal: drill schedule", a11y);
      await page.eval(`document.querySelector('main button[aria-label="Mark done: Lockdown drill"]').click()`);
      if (JSON.stringify((await landed("/api/safety/drills/dr1/complete")).map(x => x.body)) !== JSON.stringify([{ incidentId: "inc9" }])) failures.push(`principal #/drills: complete sent ${JSON.stringify(safetySent)}`);
      if (page.errors.length) failures.push(`principal #/drills: ${page.errors[0].split("\n")[0]}`);

      await open("plans");
      const plans = ["School plans", "Lockdown at Maple", "Lights off, out of sight.", "Version 2", "Awaiting approval", "Evacuate to the field", "Approved", "Shelter in place", "No plan yet."];
      text = await textWith(plans);
      for (const want of plans) if (!text.includes(want)) failures.push(`principal #/plans: "${want}" is missing`);
      for (const want of ["Approve", "All versions", "New version", "Write plan"]) if (!(await buttons()).includes(want)) failures.push(`principal #/plans: no "${want}" button`);
      await axeScan(page, "principal: school plans", a11y);
      await page.eval(`document.querySelector('main button[aria-label="Approve version 2 of the Lockdown plan"]').click()`);
      if (!(await waitFor(`!!document.querySelector("dialog[open] button.primary")`))) failures.push("principal #/plans: no approval question");
      await page.eval(`document.querySelector("dialog[open] button.primary").click()`);
      if ((await landed("/api/safety/plans/pl-l2/approve")).length !== 1) failures.push(`principal #/plans: approve sent ${JSON.stringify(safetySent)}`);
      if (page.errors.length) failures.push(`principal #/plans: ${page.errors[0].split("\n")[0]}`);
      sosCaps = false;

      // Negative: a teacher (no safety:lead) and a family.
      state.role = "teacher"; safetyTrail.length = 0;
      await open("sos");
      if (!(await waitFor(`[...document.querySelectorAll("main button")].some(b => b.textContent === "School plans")`))) failures.push("teacher sos: no School plans button");
      if ((await buttons()).includes("Drill schedule")) failures.push("teacher sos: a Drill schedule button");
      await open("drills");
      text = await page.mainText();
      if (!text.includes("School leaders schedule drills") || text.includes("Schedule a drill") || text.includes("Drill counts")) failures.push(`teacher #/drills: ${text.slice(0, 120)}`);
      await open("plans");
      text = await textWith(["Lockdown at Maple"]);
      if (!text.includes("Lockdown at Maple")) failures.push("teacher #/plans: the plan is missing");
      const teacherButtons = await buttons();
      for (const no of ["Approve", "New version", "Write plan"]) if (teacherButtons.includes(no)) failures.push(`teacher #/plans: a "${no}" button`);
      await axeScan(page, "teacher: school plans", a11y);
      if (safetyTrail.some(x => x.path.startsWith("/api/safety/drills") || x.method !== "GET")) failures.push(`teacher: asked for ${JSON.stringify(safetyTrail)}`);
      state.role = "parent"; safetyTrail.length = 0;
      await open("plans");
      text = await page.mainText();
      if (!text.includes("School leaders and teachers see") || text.includes("Lockdown at Maple")) failures.push(`parent #/plans: ${text.slice(0, 120)}`);
      await open("drills");
      if ((await page.mainText()).includes("Schedule a drill")) failures.push("parent #/drills: the schedule form");
      if (safetyTrail.length) failures.push(`parent: asked for ${JSON.stringify(safetyTrail)}`);
    } finally { page?.close(); sosCaps = false; }
  }
  // STATE-01: Account shows my licenses; the state index and staff licenses open and pass axe.
  {
    state.role = "superintendent";
    const page = await Page.open(chrome.port);
    try {
      for (const [hash, want] of [["me", "My licenses"], ["states", "State index"], ["licenses", "Staff licenses"]]) {
        await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${hash}` });
        const text = await page.mainText();
        if (!text.includes(want)) failures.push(`state index #/${hash}: ${text.slice(0, 120)}`);
        await axeScan(page, `superintendent: #/${hash}`, a11y);
      }
      await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent.includes("Expiring")).click()`);
      const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
      if (!(await waitFor(`[...document.querySelectorAll("main button[aria-pressed=true]")].some(b => b.textContent.includes("Expiring"))`))) failures.push("superintendent #/licenses: Expiring isn't chosen when pressed");
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/states` });
      await page.mainText();
      await waitFor(`!!document.querySelector("main button.linkrow")`);
      await page.eval(`document.querySelector("main button.linkrow").click()`);
      for (let i = 0; i < 100; i++) { await new Promise(r => setTimeout(r, 100)); if ((await page.eval(`document.querySelector("main")?.textContent || ""`)).includes("Certificate lookup")) break; }
      const info = await page.eval(`document.querySelector("main")?.textContent || ""`);
      if (!info.includes("Certificate lookup") || !info.includes("Added by Supt One")) failures.push(`state info: ${info.slice(0, 160)}`);
      await axeScan(page, "superintendent: state info", a11y);
      await page.eval(`document.querySelector('button[aria-label="Add a link: Educator licensing"]').click()`);
      const checkedDate = await page.eval('(() => { const e = document.getElementById("se-c"); return [e?.value, e?.max]; })()');
      if (JSON.stringify(checkedDate) !== '["2026-11-25","2026-11-25"]') failures.push(`state index district date: ${JSON.stringify(checkedDate)}`);
      await page.eval('[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === "Cancel").click()');
      // DIST-LINKS: the superintendent sees which official pages are still missing and can add one.
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/districtpages` });
      await page.mainText();
      if (!(await waitFor(`(document.querySelector("main")?.textContent || "").includes("Still to add (5 of 6)")`))) failures.push("district pages: no missing-pages checklist");
      if (!(await page.eval(`!!document.querySelector('button[aria-label="Add Calendar: Maple ISD"]')`))) failures.push("district pages: no Add Calendar button");
      if (!(await page.eval(`(document.querySelector("main")?.textContent || "").includes("Texas: select a district")`))) failures.push("district pages: no link to the state's district picker");
      await axeScan(page, "superintendent: district pages", a11y);

      if (page.errors.length) failures.push(`state index: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); }
  }
  // ART-2: selecting a location, refreshing and returning through browser
  // history must retain the destination; Flutter uses the same stateinfo URL.
  {
    state.role = "parent";
    const page = await Page.open(chrome.port);
    try {
      const visit = hash => page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${hash}` });
      const heading = async (want, fresh = false) => {
        let got;
        for (let i = 0; i < 100; i++) {
          // The district alert has its own nested h2. The screen title is a
          // direct child of main; keep the weather banner active in this test.
          try { got = await page.eval(fresh ? "window.__art2BeforeReload ? null : document.querySelector('main > h2')?.textContent" : "document.querySelector('main > h2')?.textContent"); } catch {}
          if (got === want) return true;
          await new Promise(r => setTimeout(r, 100));
        }
        failures.push(`ART-2 wanted ${want}, got ${got}`);
        return false;
      };
      await visit("statepicker");
      if (await heading("Select your state or territory")) {
        await page.eval("document.querySelector('button[aria-label=Guam]').click()");
        await heading("Guam home");
        if (await page.eval("location.hash") !== "#/territory/gu") failures.push("ART-2 Guam hash lost its code");
        await page.eval("window.__art2BeforeReload = true");
        await page.send("Page.reload");
        await heading("Guam home", true);
        await visit("territory/mp");
        await heading("Northern Mariana Islands home");
        await page.eval("history.back()");
        await heading("Guam home");
        await page.eval("history.forward()");
        await heading("Northern Mariana Islands home");
      }
      await visit("districtpicker/CA");
      if (await heading("California: select a district")) {
        await page.eval("[...document.querySelectorAll('main button')].find(b => b.textContent.includes('California state index')).click()");
        await heading("California");
        if (await page.eval("location.hash") !== "#/stateinfo/CA") failures.push("ART-2 state detail hash lost its code");
        await page.eval("window.__art2BeforeReload = true");
        await page.send("Page.reload");
        await heading("California", true);
      }
      await visit("districtpicker/TX");
      if (await heading("Texas: select a district")) {
        // DIST-LINKS: the reader's own district comes first and opens its pages.
        for (let i = 0; i < 100 && !(await page.eval("[...document.querySelectorAll('main button')].some(b => b.textContent.includes('Your district: Maple ISD'))")); i++) await new Promise(r => setTimeout(r, 100));
        // DIST-LINKS 03: the federal list, with a secure link only where the list gives one.
        const fed = await page.eval("document.querySelector('[aria-label=\"All districts in Texas\"]')?.textContent || ''");
        if (!fed.includes("Austin ISD") || !fed.includes("No secure website listed")) failures.push(`federal district list: ${fed.slice(0, 160)}`);
        if (!(await page.eval("!!document.querySelector('[aria-label=\"All districts in Texas\"] a[href=\"https://www.austinisd.org/\"][rel=\"noopener noreferrer\"]')"))) failures.push("federal district list: no secure link for Austin ISD");
        await page.eval("[...document.querySelectorAll('main button')].find(b => b.textContent.includes('Your district: Maple ISD'))?.click()");
        await heading("District and school pages");
      }
      await visit("territory/invalid");
      await heading("Select your state or territory");
      if (page.errors.length) failures.push(`ART-2 navigation: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); }
  }
  // UI-05: any profile can be chosen from the header; the dialog passes axe.
  {
    state.role = "parent"; mockSchool = "s1"; switches = [];
    const page = await Page.open(chrome.port);
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/messages` });
      await page.mainText();
      const opened = await page.eval(`(() => { const b = document.querySelector(".top button.school.switch"); if (!b) return "no header switch"; b.click();
        const d = document.querySelector("dialog[open]"); if (!d) return "no dialog";
        return [...d.querySelectorAll(".profile")].map(p => (p.getAttribute("aria-current") ? "*" : "") + p.textContent.trim()).join(" | "); })()`);
      const want = "*Family · Maple · RiversideCurrent | Family · Oak Middle · Riverside | Teacher · Hill Primary · Hill County";
      if (opened !== want) failures.push(`profile switcher: ${opened}`);
      await axeScan(page, "parent: switch profile dialog", a11y);
      await page.eval(`[...document.querySelectorAll("dialog[open] button.profile")].find(b => b.textContent.includes("Oak Middle")).click()`);
      for (let i = 0; i < 30 && !switches.length; i++) await new Promise(r => setTimeout(r, 100));
      if (JSON.stringify(switches) !== '["00000000-0000-4000-8000-0000000a0002"]') failures.push(`profile switch sent ${JSON.stringify(switches)}`);
      for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 100)); if ((await page.eval(`document.querySelector(".top .school")?.textContent || ""`)).length) break; }
      if (page.errors.length) failures.push(`profile switcher: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); mockSchool = "s1"; switches = []; }
  }
  // UI-04: a family picks a child; a child at another school moves the app there.
  {
    state.role = "parent"; mockSchool = "s1"; switches = [];
    const page = await Page.open(chrome.port);
    try {
      await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/children` });
      await page.mainText();
      const chips = await page.eval(`[...document.querySelectorAll(".familybar .famchip")].map(b => b.textContent + "|" + b.getAttribute("aria-pressed"))`);
      if (JSON.stringify(chips) !== JSON.stringify(["Everyone2 schools|true", "AliceMaple|false", "BenOak Middle|false"])) failures.push(`family bar chips: ${JSON.stringify(chips)}`);
      await axeScan(page, "parent #/children (family bar)", a11y);
      await page.eval(`[...document.querySelectorAll(".famchip")].find(b => b.textContent.startsWith("Ben")).click()`);
      let cards = [];
      for (let i = 0; i < 40; i++) {
        await new Promise(r => setTimeout(r, 100));
        cards = await page.eval(`[...document.querySelectorAll("#main section.card[aria-label$=' A']")].map(c => c.getAttribute("aria-label"))`);
        if (switches.length && JSON.stringify(cards) === '["Ben A"]') break;
      }
      if (switches.length !== 1 || mockSchool !== "s2") failures.push(`choosing Ben didn't switch to his school (switches: ${JSON.stringify(switches)})`);
      if (JSON.stringify(cards) !== '["Ben A"]') failures.push(`after choosing Ben the children screen shows ${JSON.stringify(cards)}`);
      const pressed = await page.eval(`document.querySelector('.famchip[aria-pressed="true"]')?.textContent`);
      if (!/^Ben/.test(pressed || "")) failures.push(`Ben's chip isn't marked as chosen (${pressed})`);
      // Everyone: both children again, and no further school switch.
      await page.eval(`[...document.querySelectorAll(".famchip")].find(b => b.textContent.startsWith("Everyone")).click()`);
      for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 100)); cards = await page.eval(`[...document.querySelectorAll("#main section.card[aria-label$=' A']")].map(c => c.getAttribute("aria-label"))`); if (cards.length === 2) break; }
      if (cards.length !== 2 || switches.length !== 1) failures.push(`Everyone: ${JSON.stringify(cards)}, switches ${switches.length}`);
      if (page.errors.length) failures.push(`family bar: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); mockSchool = "s1"; }
  }
  // LTI-02: tool links on a course assignment, for a pupil (open) and a teacher (open, remove, add).
  withCourse = true;
  for (const [role, wants] of [["pupil", ["Fractions practice · Practice Tool", "Open", "Class list sharing", "These tools can read this course's class list", "Download Unit 3 worksheet.pdf",
      // CS-03: share with a classmate; report a classmate's file.
      "Share a file with a classmate", "Report party.txt"]],
    ["teacher", ["Fractions practice · Practice Tool", "Remove", "Add from Practice Tool", "Share the class list with Practice Tool", "Send grades to EduOS (Fractions practice)", "Review scores from tools",
      // Student app Phase B: the teacher's class times and one-day changes.
      "Class times", "Mon, Wed, Fri 09:00–09:50", "Staff only: Sub unavailable", "Cancel, move or retime one day",
      // HO-01: who from this class is in the health office (never why).
      "In the health office", "Alice A · since",
      // HO-02: the class's health action cards.
      "Health action cards", "Alice A: Severe peanut allergy", "Medicine: Nurse's office",
      // HO-03: emergency access for a learner in this class.
      "Emergency health access", "Open emergency access",
      // CS-02: the teacher hands out a file through the server.
      "Hand out a file", "virus-checked",
      // CS-03: a reported file, its reason, and the teacher's review.
      "Reported: It's mean about me", "Review party.txt", "Remove party.txt"]]]) {
    state.role = role;
    const page = await Page.open(chrome.port);
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/courses` });
      await page.mainText();
      await page.eval(`([...document.querySelectorAll("button")].find(b => /Open course|^Open$/.test(b.textContent.trim()) && /Math 3/.test(b.closest("li,section")?.textContent || "")) || {}).click?.()`);
      let text = "";
      for (const end = Date.now() + 6000; Date.now() < end && !wants.every(w => text.includes(w)); await new Promise(r => setTimeout(r, 50))) text = await page.mainText();
      for (const want of wants) if (!text.includes(want)) failures.push(`${role} course tool links: "${want}" is missing`);
      await axeScan(page, `${role} course with tool links`, a11y);
      if (page.errors.length) failures.push(`${role} course tool links: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); }
  }
  withCourse = false;
  // Time Capsules: open a draft from the list; its management controls render.
  state.role = "parent";
  {
    const page = await Page.open(chrome.port);
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/capsules` });
      await page.mainText();
      await page.eval(`([...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Manage") || {}).click?.()`);
      let text = "";
      for (const end = Date.now() + 5000; Date.now() < end && !text.includes("Who receives it"); await new Promise(r => setTimeout(r, 50))) text = await page.mainText();
      for (const want of ["For Alice at 18", "The day you were born", "Add a memory", "First day of school", "Who receives it", "Pupil A (student): Hasn't answered", "Seal", "Cancel capsule"])
        if (!text.includes(want)) failures.push(`parent capsule detail: "${want}" is missing`);
      await axeScan(page, "parent capsule detail", a11y);
      if (page.errors.length) failures.push(`parent capsule detail: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); }
  }
  // HSP-01: a homeschool family session shows its own workspace, not district tabs.
  state.role = "homeschool";
  {
    const page = await Page.open(chrome.port);
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/` });
      let text = "";
      for (const end = Date.now() + 8000; Date.now() < end && !text.includes("Add a learner"); await new Promise(r => setTimeout(r, 100))) text = await page.mainText();
      for (const w of ["Ortiz Homeschool", "Learners", "Mia", "2 this week", "Coming up", "Fractions", "Tutor Tess", "Invite an adult", "Add a learner", "Add to the calendar", "Receive records", "Transfer code", "Co-ops", "Creek Co-op", "Compliance planning · 2026-2027", "Mia: 42/180 days", "Notice of intent · 2026-08-15", "Example Department of Education", "not legal advice", "Organizer · 3 families", "Mia · Creek Co-op · Science lab · 120 min", "Add to log", "Start a co-op"])
        if (!text.includes(w)) failures.push(`homeschool workspace: "${w}" is missing`);
      await axeScan(page, "homeschool workspace", a11y);
      await page.eval(`([...document.querySelectorAll("button")].find(b => b.getAttribute("aria-label") === "Open Mia") || {}).click?.()`);
      for (const end = Date.now() + 8000; Date.now() < end && !text.includes("Work and evidence"); await new Promise(r => setTimeout(r, 100))) text = await page.mainText();
      for (const w of ["Algebra I", "Two-step equations", "12 days · 48 hours · 1 absent", "Unit 1 test", "18/20", "Export transcript", "Progress report (last 90 days)", "Add a course", "Transfer records", "sent to Hillside Academy", "Reading", "3 finished this school year", "Charlotte's Web", "Add a book", "Prepare transfer", "Courses and final grades", "Outside sites and syllabus", "Khan Academy", "Algebra I syllabus", "Chapter 1 quiz", "To do", "Graded", "9/10", "Add a site", "never asks for or stores that password"])
        if (!text.includes(w)) failures.push(`homeschool learner: "${w}" is missing`);
      await axeScan(page, "homeschool learner", a11y);
      if (page.errors.length) failures.push(`homeschool workspace: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); }
  }
  // HSP-03: a private school session shows the school workspace.
  state.role = "private_school";
  {
    const page = await Page.open(chrome.port);
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/` });
      let text = "";
      for (const end = Date.now() + 8000; Date.now() < end && !text.includes("Export the school's records"); await new Promise(r => setTimeout(r, 100))) text = await page.mainText();
      for (const w of ["Hillside Academy", "School administrator", "Ava Lin", "Main Campus", "#H-001", "First day of term", "Rita Registrar", "Enroll a learner", "Invite someone", "Billing", "INV-2026-0001", "Messages", "Math homework", "No plan for this school year yet.", "Or set your own targets", "2 new", "New conversation", "Rita Registrar (Registrar)", "Transfers", "from Ortiz Homeschool", "Send a learner's records", "Published report cards", "Receive records", "RCT-2026-0001", "needs approval", "Sign off", "Draft invoice", "Export the school's records", "Ask to close the school",
        "Admissions", "Cy Park", "Under review", "documents 1/2", "Offered", "New inquiry", "This week's schedule", "Mon 09:00–09:50 · Math 4", "Classes", "18 learners", "Report cards", "Draft"])
        if (!text.includes(w)) failures.push(`private school workspace: "${w}" is missing`);
      await axeScan(page, "private school workspace", a11y);
      if (page.errors.length) failures.push(`private school workspace: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); }
  }
  // HSP-10 slice 2: the school administrator names an HR representative, opens a teacher's record, approves the teacher's
  // submitted credential, records a credential (a repeat is refused in plain words), a contract and a step; the HR
  // representative manages records with no HR switch and can't decide their own submission; a teacher reads their own
  // record and submits a credential that waits for approval, and sees no staff list; a guardian sees neither card and asks
  // for nothing. HSP-10 reminders: the administrator and the teacher see their own neutral notices, mark one read and open
  // their records from it; the HR representative's empty list shows no card; a guardian neither sees nor asks for one. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const card = label => `document.querySelector('main section[aria-label="${label}"]')`;
    // textContent, not innerText: the record forms sit in closed <details>.
    const text = async label => page.eval(`${card(label)}?.textContent || ""`);
    const has = async (label, words, who) => { const t = await text(label); for (const w of words) if (!t.includes(w)) failures.push(`${who}: "${w}" is missing`); return t; };
    const click = label => `document.querySelector(${jsLiteral(`main button[aria-label="${label}"]`)}).click()`;
    const set = pairs => `for (const [id, v] of ${jsLiteral(pairs)}) { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event("change")); }`;
    const submit = id => `document.getElementById(${jsLiteral(id)}).form.querySelector("button[type=submit]").click()`;
    // Mark the card's heading, act, wait for the write, then for the heading the redraw puts back.
    const act = async (title, js, n) => {
      await page.eval(`document.getElementById(${jsLiteral(title)}).dataset.stale = "1"`);
      await page.eval(js);
      for (let i = 0; i < 50 && hsp10Sent.length < n; i++) await new Promise(r => setTimeout(r, 100));
      return waitFor(`!!document.getElementById(${jsLiteral(title)}) && !document.getElementById(${jsLiteral(title)}).dataset.stale`);
    };
    const toastSays = t => waitFor(`document.getElementById("toast").textContent === ${jsLiteral(t)}`);
    const expectSent = (i, want) => { if (hsp10Sent[i] !== want) failures.push(`HSP-10 write ${i + 1}: ${hsp10Sent[i]} (expected ${want})`); };
    const openAs = async who => {
      hsp10Who = who; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/` });
      await page.mainText();
      return waitFor(`(document.querySelector("main")?.innerText || "").includes("Export the school's records") || !!${card("Calendar")}`);
    };
    hsp10 = true; hsp10Sent = []; hsp10Trail = []; psnSent = []; psnTrail = []; hsp10Reset(); state.role = "private_school";
    try {
      await openAs("admin");
      if (!(await waitFor(`!!${card("Staff records")} && !!${card("My record")}`))) failures.push("admin: no Staff records or My record card");
      else {
        await has("Staff records", ["Rita Registrar", "Registrar", "Terry Teacher", "Teacher", "Expiring in the next 60 days, or expired", "Rita Registrar · CPR · expired", "Terry Teacher · CPR · expires", "Expired", "Expires soon"], "admin staff list");
        if (await page.eval(`!!document.querySelector('main button[aria-label$=": Terry Teacher"]') || !!document.querySelector('main button[aria-label$=": Smoke Test"]')`))
          failures.push("admin: an HR switch on a teacher or the administrator");
        await has("My record", ["No credentials yet.", "No contracts yet.", "Contract signed", "Not done", "Add a credential"], "admin own record");
        // HSP-10 reminders: the administrator's own notice, neutral, with Mark read and a way to the records.
        const nt = await has("Notices", ["Please check EduOS", "Open EduOS to see an item that needs attention.", "Mark read", "Open Employee records"], "admin notices");
        if (/CPR|license|Rita|Terry|expire/i.test(nt)) failures.push("admin notices: a notice names a credential or a person");
        await axeScan(page, "private school: staff records", a11y);
        await page.eval(`[...${card("Notices")}.querySelectorAll("button")].find(b => b.textContent === "Open Employee records").click()`);
        if (!(await waitFor(`document.activeElement?.id === "pse-title"`))) failures.push("admin notices: Open Employee records didn't move focus to Staff records");
        await page.eval(`${card("Notices")}.querySelector('button[aria-label^="Mark read: Please check EduOS"]').click()`);
        if (!(await waitFor(`document.activeElement?.id === "psn-title" && !${card("Notices")}.querySelector('button[aria-label^="Mark read"]')`))) failures.push("admin notices: Mark read didn't redraw with focus on the card");
        if (!(await text("Notices")).includes("Read")) failures.push("admin notices: the notice doesn't show as read");
        if (psnSent.join() !== "admin POST /pn1/read") failures.push(`admin notices: unexpected writes (${psnSent.join(", ")})`);
        await act("pse-title", click("Make HR representative: Rita Registrar"), 1);
        expectSent(0, 'admin PUT /pm2/hr {"on":true}');
        if (!(await page.eval(`!!document.querySelector('main button[aria-label="Remove as HR representative: Rita Registrar"]')`))) failures.push("admin: Rita isn't shown as an HR representative");
        await page.eval(click("Open Terry Teacher's record"));
        if (!(await waitFor(`document.activeElement?.id === "pse-who"`))) failures.push("admin: Terry's record didn't open with focus on its heading");
        else {
          await has("Staff records", ["Terry Teacher's record", "Teaching license", "State Board", "ref. TL-4410", "Approved", "First aid", "Red Cross", "Waiting for approval",
            "Employment · from", "signed", "Contract signed", "Done", "Mark done", "Exit conversation held", "Reference (optional, not the full number)"], "admin: Terry's record");
          await axeScan(page, "private school: a staff member's record", a11y);
          await act("pse-who", click("Approve: First aid"), 2);
          expectSent(1, 'admin POST /credentials/pc2/decision {"decision":"approve"}');
          if ((await text("Staff records")).includes("Waiting for approval")) failures.push("admin: the approved credential still waits");
          await act("pse-who", `${set([["pse-c-kind", "child_safety_training"], ["pse-c-issuer", " Safe Schools "], ["pse-c-ref", "CS-12"], ["pse-c-expires", "2028-06-30"]])} ${submit("pse-c-kind")}`, 3);
          expectSent(2, 'admin POST /pm3/credentials {"kind":"child_safety_training","issuer":"Safe Schools","reference":"CS-12","expiresOn":"2028-06-30"}');
          await has("Staff records", ["Child safety training", "Safe Schools", "ref. CS-12"], "admin: recorded credential");
          await page.eval(`${set([["pse-c-kind", "child_safety_training"], ["pse-c-issuer", "Safe Schools"], ["pse-c-ref", "CS-12"], ["pse-c-expires", "2028-06-30"]])} ${submit("pse-c-kind")}`);
          if (!(await toastSays("That's already recorded."))) failures.push("admin: a repeated credential isn't refused in plain words");
          await act("pse-who", `${set([["pse-k-kind", "fixed_term"], ["pse-k-start", "2027-01-04"], ["pse-k-end", "2027-06-30"]])} ${submit("pse-k-start")}`, 5);
          expectSent(4, 'admin POST /pm3/contracts {"kind":"fixed_term","startsOn":"2027-01-04","endsOn":"2027-06-30"}');
          await has("Staff records", ["Fixed term · from", "no signed date"], "admin: recorded contract");
          await act("pse-who", click("Mark done: Handbook acknowledged"), 6);
          expectSent(5, 'admin POST /pm3/steps {"phase":"onboarding","step":"handbook_acknowledged"}');
          if (await page.eval(`!!document.querySelector('main button[aria-label="Mark done: Handbook acknowledged"]')`)) failures.push("admin: the step still offers Mark done");
          await axeScan(page, "private school: a record after changes", a11y);
          await page.eval(`[...${card("Staff records")}.querySelectorAll("button")].find(b => b.textContent === "Close record").click()`);
          if (!(await waitFor(`!document.getElementById("pse-who") && document.activeElement?.id === "pse-title"`))) failures.push("admin: closing the record didn't return focus to the card");
        }
      }
      if (page.errors.length) failures.push(`admin staff records: ${page.errors[0].split("\n")[0]}`);
      page.close();

      // The HR representative (Rita, a registrar) manages records but has no HR switch, and can't decide their own submission.
      await openAs("hr");
      if (!(await waitFor(`!!${card("Staff records")}`))) failures.push("HR representative: no Staff records card");
      else {
        if (await page.eval(`[...${card("Staff records")}.querySelectorAll("button")].some(b => /HR representative/.test(b.textContent))`)) failures.push("HR representative: sees the HR switch");
        if (await page.eval(`!!${card("Notices")}`)) failures.push("HR representative: an empty Notices card shows");
        await page.eval(click("Open Rita Registrar's record"));
        if (!(await waitFor(`!!document.querySelector('main button[aria-label="Approve: First aid"]')`))) failures.push("HR representative: own record didn't open");
        else {
          await page.eval(click("Approve: First aid"));
          if (!(await toastSays("That credential was already decided, or you submitted it yourself. Another manager has to decide it."))) failures.push("HR representative: deciding their own submission isn't refused in plain words");
          expectSent(6, 'hr POST /credentials/pc5/decision {"decision":"approve"}');
        }
        await axeScan(page, "private school: HR representative", a11y);
      }
      if (page.errors.length) failures.push(`HR representative staff records: ${page.errors[0].split("\n")[0]}`);
      page.close();

      // Negative: a teacher has no staff list, reads only their own record and submits a credential for approval.
      await openAs("teacher");
      if (!(await waitFor(`!!${card("My record")}`))) failures.push("teacher: no My record card");
      else {
        if (await page.eval(`!!${card("Staff records")}`)) failures.push("teacher: sees Staff records");
        const t = await has("My record", ["Teaching license", "State Board", "First aid", "Approved", "Child safety training", "Fixed term · from", "Handbook acknowledged", "Not done", "Add a credential", "Submit for approval"], "teacher own record");
        if (/Mark done|Reject|Record a contract|Record credential/.test(t) || (await page.eval(`!!document.querySelector('main button[aria-label^="Mark done"], main button[aria-label^="Approve"]')`)))
          failures.push("teacher: own record offers a manager's controls");
        const tn = await has("Notices", ["Please check EduOS", "Read", "Mark read"], "teacher notices");
        if ((await page.eval(`${card("Notices")}.querySelectorAll('button[aria-label^="Mark read"]').length`)) !== 1) failures.push(`teacher notices: expected one unread (${tn})`);
        await page.eval(`[...${card("Notices")}.querySelectorAll("button")].find(b => b.textContent === "Open Employee records").click()`);
        if (!(await waitFor(`document.activeElement?.id === "psm-title"`))) failures.push("teacher notices: Open Employee records didn't move focus to My record");
        await axeScan(page, "private school: my record", a11y);
        await act("psm-title", `${set([["psm-c-kind", "background_check_on_file"]])} ${submit("psm-c-kind")}`, 8);
        expectSent(7, 'teacher POST /pm3/credentials {"kind":"background_check_on_file"}');
        if (!(await has("My record", ["Background check on file", "Waiting for approval"], "teacher submitted credential")).includes("Waiting for approval")) failures.push("teacher: the submission doesn't show as waiting");
      }
      // A teacher can't be an HR representative (db/329), so the app asks only for their own record and posts only their own credential.
      if (hsp10Trail.filter(x => x.startsWith("teacher")).join() !== "teacher GET /me,teacher POST /pm3/credentials,teacher GET /me")
        failures.push(`teacher: unexpected employee requests (${hsp10Trail.filter(x => x.startsWith("teacher")).join(", ")})`);
      if (page.errors.length) failures.push(`teacher my record: ${page.errors[0].split("\n")[0]}`);
      page.close();

      // Negative: a guardian sees neither card and never asks the employee API.
      await openAs("guardian");
      if (await page.eval(`!!${card("Staff records")} || !!${card("My record")}`)) failures.push("guardian: sees an employee card");
      if (hsp10Trail.some(x => x.startsWith("guardian"))) failures.push("guardian: asked for employee records");
      if (await page.eval(`!!${card("Notices")}`) || psnTrail.some(x => x.startsWith("guardian"))) failures.push("guardian: sees or asks for notices");
      if (page.errors.length) failures.push(`guardian private school: ${page.errors[0].split("\n")[0]}`);
      if (hsp10Sent.length !== 8) failures.push(`employee records: ${hsp10Sent.length} writes, expected 8 (${hsp10Sent.join("; ")})`);
    } finally { page?.close(); hsp10 = false; hsp10Who = "admin"; }
  }
  // AUD-01: a family owner and a school administrator read the Activity card in plain words, newest first, with a typed
  // reason where the entry is one and never an id or a key=value detail; an unknown entry reads "changed a record"; "You"
  // goes by user id, so a namesake keeps their name. A guardian reads only their own entry, and a refused read hides the
  // card. The owner and the administrator also get Remove access: each relationship or guardian link as a sentence, and
  // Remove asks first (a reason in the family, a confirmation at the school). A guardian and a teacher get no list and
  // never ask for one. All pass axe.
  {
    let page;
    const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    const card = `document.querySelector('main section[aria-label="Activity"]')`;
    const open = async (role, done) => {
      state.role = role; page = await Page.open(chrome.port);
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/` });
      await page.mainText();
      return waitFor(done);
    };
    const lines = () => page.eval(`[...${card}?.querySelectorAll("li") || []].map(li => li.textContent)`);
    const noIds = (who, t) => { for (const bad of ["rid-", "=", "learner=", "{", "tables", "secret", "pl1", "hr1", "gl1", "u1", "u9"]) if (t.includes(bad)) failures.push(`${who} activity: shows "${bad}"`); };
    const access = `document.querySelector('main section[aria-label="Remove access"]')`;
    const accessLines = () => page.eval(`[...${access}?.querySelectorAll("li") || []].map(li => li.querySelector(".grow")?.textContent || "")`);
    const clickRemove = n => page.eval(`[...${access}.querySelectorAll("li button")].filter(b => b.textContent === "Remove")[${n}]?.click()`);
    const sent = async (line, n = 1) => { for (let i = 0; i < 100; i++) { if (aud01Access.filter(x => x === line).length >= n) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
    aud01 = true; aud01Deny = false; aud01Trail = []; aud01Access = [];
    try {
      await open("homeschool", `!!${card}`);
      const home = await lines();
      const want = ["You removed someone's access to a learner: “Tutoring ended in June”", "You deleted a learner's records: “Moved to a district school”",
        "Tutor Tess recorded attendance", "Tutor Tess changed a record", "Tutor Tess accepted an invitation", "Smoke Test sent an invitation"];
      want.forEach((w, i) => { if (!(home[i] || "").startsWith(w)) failures.push(`homeschool activity ${i + 1}: "${home[i]}" (expected "${w} · …")`); });
      if (home.length !== 14) failures.push(`homeschool activity: ${home.length} entries, expected 14`);
      if (!(await page.eval(`${card}.textContent.includes("Show 4 older") && ${card}.querySelectorAll("details li").length === 4 && !!${card}.querySelector("li time[datetime]")`)))
        failures.push("homeschool activity: the older entries aren't behind Show 4 older, or an entry has no time");
      noIds("homeschool", await page.eval(`${card}.textContent`));
      // Remove access: two sentences, then Remove asks for a reason and sends it.
      const homeAccess = await accessLines();
      ["Gwen Ortiz can see Alice Ortiz · Parent · view only · since ", "Tutor Tess can see Alice Ortiz · Co-educator · teaches · since "]
        .forEach((w, i) => { if (!(homeAccess[i] || "").startsWith(w)) failures.push(`homeschool remove access ${i + 1}: "${homeAccess[i]}" (expected "${w}…")`); });
      if (homeAccess.length !== 2) failures.push(`homeschool remove access: ${homeAccess.length} rows, expected 2`);
      noIds("homeschool remove access", await page.eval(`${access}?.textContent || ""`));
      await axeScan(page, "homeschool: activity", a11y);
      await clickRemove(0);
      if (!(await waitFor(`!!${access}.querySelector("form input") && document.activeElement === ${access}.querySelector("form input")`)))
        failures.push("homeschool remove access: Remove didn't ask for a reason");
      if (aud01Access.some(x => x.includes("POST"))) failures.push("homeschool remove access: sent before a reason was given");
      await page.eval(`(() => { const i = ${access}.querySelector("form input"); i.value = "Moved to another tutor"; i.form.requestSubmit(); })()`);
      if (!(await sent('homeschool POST /api/homeschool/relationships/hr1/revoke {"reason":"Moved to another tutor"}')))
        failures.push(`homeschool remove access: no revoke with the reason (${aud01Access.join("; ")})`);
      if (!(await waitFor(`(document.getElementById("toast")?.textContent || "").includes("Gwen Ortiz can no longer see Alice Ortiz")`)))
        failures.push("homeschool remove access: no confirmation after removing");
      // The revoke toast appears before the async render has refreshed Activity.
      // Closing this page before its second audit GET races the exact-count assertion below.
      for (let i = 0; i < 100 && aud01Trail.filter(x => x === "homeschool /api/homeschool/audit").length < 2; i++)
        await new Promise(r => setTimeout(r, 100));
      if (aud01Trail.filter(x => x === "homeschool /api/homeschool/audit").length !== 2)
        failures.push("homeschool activity: expected one audit reload after removing access");
      if (page.errors.length) failures.push(`homeschool activity: ${page.errors[0].split("\n")[0]}`);
      page.close();

      // Negative: a refused read hides the card and breaks nothing else.
      aud01Deny = true;
      await open("homeschool", `(document.querySelector("main")?.innerText || "").includes("Add a learner")`);
      if (await page.eval(`!!${card}`)) failures.push("homeschool activity: shown after a 403");
      if (page.errors.length) failures.push(`homeschool activity (403): ${page.errors[0].split("\n")[0]}`);
      page.close(); aud01Deny = false;

      await open("private_school", `!!${card}`);
      const school = await lines();
      ["Rita Registrar linked a guardian", "You withdrew a learner: “Family moved away”", "You removed a member's access", "Gwen Lin accepted an invitation", "You registered the school"]
        .forEach((w, i) => { if (!(school[i] || "").startsWith(w)) failures.push(`private school activity ${i + 1}: "${school[i]}" (expected "${w} · …")`); });
      if (await page.eval(`!!${card}.querySelector("details")`)) failures.push("private school activity: five entries put behind Show older");
      noIds("private school", await page.eval(`${card}.textContent`));
      const schoolAccess = await accessLines();
      if (schoolAccess.length !== 1 || !schoolAccess[0].startsWith("Gwen Lin can see Ava Lin · Parent · full access · since "))
        failures.push(`private school remove access: ${JSON.stringify(schoolAccess)}`);
      noIds("private school remove access", await page.eval(`${access}?.textContent || ""`));
      await axeScan(page, "private school: activity", a11y);
      // The guardian-link revoke takes no reason, so Remove asks to confirm; Cancel sends nothing.
      await clickRemove(0);
      if (!(await waitFor(`(document.querySelector("dialog[open]")?.textContent || "").includes("Remove Gwen Lin's access to Ava Lin?")`)))
        failures.push("private school remove access: Remove didn't ask first");
      await page.eval(`[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent.trim() === "Cancel")?.click()`);
      await new Promise(r => setTimeout(r, 300));
      if (aud01Access.some(x => x.includes("POST /api/private-school"))) failures.push("private school remove access: sent after Cancel");
      await clickRemove(0);
      await waitFor(`!!document.querySelector("dialog[open]")`);
      await page.eval(`[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent.trim() === "Remove")?.click()`);
      if (!(await sent("private_school POST /api/private-school/guardian-links/gl1/revoke {}")))
        failures.push(`private school remove access: no revoke after confirming (${aud01Access.join("; ")})`);
      if (!(await sent("private_school GET /api/private-school/guardian-links", 2))) failures.push("private school remove access: the list didn't reload after removing");
      if (page.errors.length) failures.push(`private school activity: ${page.errors[0].split("\n")[0]}`);
      page.close();

      // Negative: a guardian reads only their own entry, none of the administrators' changes or reasons.
      const accessCalls = aud01Access.length;
      hsp10 = true; hsp10Who = "guardian"; hsp10Reset();
      await open("private_school", `!!${card}`);
      const mine = await lines();
      if (mine.length !== 1 || !mine[0].startsWith("You accepted an invitation")) failures.push(`guardian activity: ${JSON.stringify(mine)}`);
      if (await page.eval(`/Family moved away|Rita Registrar|removed a member/.test(${card}.textContent)`)) failures.push("guardian activity: shows another person's entry");
      if (page.errors.length) failures.push(`guardian activity: ${page.errors[0].split("\n")[0]}`);
      // Each view reads the log once on open, and again after Remove access reloads it to show the change.
      if (aud01Trail.join() !== ["homeschool", "homeschool", "homeschool", "private_school", "private_school", "private_school"]
        .map(t => `${t} /api/${t === "homeschool" ? "homeschool" : "private-school"}/audit`).join())
        failures.push(`activity: unexpected audit reads (${aud01Trail.join(", ")})`);
      // Negative: a guardian and a teacher get no Remove access and never ask for the list.
      if (await page.eval(`!!${access}`)) failures.push("guardian: sees Remove access");
      page.close();
      hsp10Who = "teacher";
      await open("private_school", `!!${card}`);
      if (await page.eval(`!!${access}`)) failures.push("teacher: sees Remove access");
      if (page.errors.length) failures.push(`teacher activity: ${page.errors[0].split("\n")[0]}`);
      if (aud01Access.length !== accessCalls) failures.push(`remove access: the guardian or teacher asked (${aud01Access.slice(accessCalls).join("; ")})`);
    } finally { page?.close(); aud01 = false; aud01Deny = false; aud01Access = []; hsp10 = false; hsp10Who = "admin"; }
  }
  // Failed queue requests must be visibly different from genuinely empty queues.
  state.role = "superintendent";
  state.failWebhookLoads = true;
  {
    const page = await Page.open(chrome.port);
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/payments` });
      const text = await page.mainText();
      if (!text.includes("Refund cases couldn't be loaded") || !text.includes("Dead-letter events couldn't be loaded"))
        failures.push("superintendent #/payments: webhook API failures were presented as empty queues");
      await axeScan(page, "superintendent #/payments (load failures)", a11y);
      if (page.errors.length) failures.push(`superintendent #/payments failure state: ${page.errors[0].split("\n")[0]}`);
    } finally { page.close(); }
  }
  // Exercise the real provider endpoint controls: issue, rotate (replacing the
  // one-time bearer URL), then revoke (clearing the secret from the view).
  state.failWebhookLoads = false;
  state.endpointOps = { issued: 0, revoked: 0, urls: [] };
  {
    const page = await Page.open(chrome.port);
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/payments` });
      await page.mainText();
      const clickButton = label => page.eval(`([...document.querySelectorAll("button")].find(b => b.textContent.trim() === ${JSON.stringify(label)}) || {}).click?.()`);
      const clickDialogButton = label => page.eval(`([...document.querySelectorAll("dialog button")].find(b => b.textContent.trim() === ${JSON.stringify(label)}) || {}).click?.()`);
      const waitFor = async expression => {
        const end = Date.now() + 5000;
        while (Date.now() < end) {
          if (await page.eval(expression)) return true;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        return false;
      };

      await clickButton("Issue / rotate URL");
      await waitFor('document.querySelector("dialog[open]")');
      await axeScan(page, "superintendent #/payments (issue URL dialog)", a11y);
      await clickDialogButton("Issue URL");
      if (!await waitFor('document.querySelector(\'[aria-label="PayPal one-time webhook URL"]\')?.value'))
        failures.push("superintendent #/payments: issuing a webhook URL did not reveal the one-time URL");
      const firstUrl = await page.eval('document.querySelector(\'[aria-label="PayPal one-time webhook URL"]\')?.value');
      await clickButton("Issue / rotate URL");
      await clickDialogButton("Issue URL");
      if (!await waitFor(`document.querySelector('[aria-label="PayPal one-time webhook URL"]')?.value !== ${JSON.stringify(firstUrl)}`))
        failures.push("superintendent #/payments: rotating a webhook URL did not replace the prior URL");
      const secondUrl = await page.eval('document.querySelector(\'[aria-label="PayPal one-time webhook URL"]\')?.value');
      await clickButton("Revoke URL");
      await clickDialogButton("Revoke");
      if (!await waitFor('!document.querySelector(\'[aria-label="PayPal one-time webhook URL"]\')'))
        failures.push("superintendent #/payments: revoking a webhook URL did not clear the revealed secret");
      if (firstUrl === secondUrl || !firstUrl?.includes("smoke-token-1") || !secondUrl?.includes("smoke-token-2"))
        failures.push("superintendent #/payments: issue/rotate returned unexpected one-time URL values");
      if (state.endpointOps.issued !== 2 || state.endpointOps.revoked !== 1)
        failures.push(`superintendent #/payments: expected 2 issue/rotate calls and 1 revoke call, got ${JSON.stringify(state.endpointOps)}`);
      if (page.errors.length) failures.push(`superintendent #/payments endpoint controls: ${page.errors[0].split("\\n")[0]}`);
    } finally { page.close(); }
  }
  // UI-03: the layout and motion checks catch what they are for (so a clean run means something).
  {
    state.role = "teacher";
    const page = await Page.open(chrome.port);
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/home` });
      await page.mainText();
      await page.eval(`(() => { const s = document.createElement("style"); s.textContent = "@keyframes eduosSpin { to { transform: rotate(1turn) } } .eduos-moves { animation: eduosSpin 2s infinite !important; }";
        document.head.append(s); const d = document.createElement("div"); d.className = "eduos-wide"; d.style.width = "2000px"; d.textContent = "too wide";
        const m = document.createElement("p"); m.className = "eduos-moves"; m.textContent = "spinning"; document.getElementById("main").append(d, m); return true; })()`);
      const seen = [];
      await layoutScan(page, "self-test", seen);
      await motionScan(page, "self-test", seen);
      const widths = seen.filter(v => v.id === "reflow").map(v => v.screen);
      assert.deepEqual(widths, WIDTHS.map(w => `self-test (${w}px)`), "a 2000px element overflows every width checked");
      assert.ok(seen.some(v => v.id === "reduced-motion" && v.nodes.includes("p.eduos-moves")), "an animation that ignores reduced motion is caught");
    } finally { page.close(); }
  }
  if (AXE_SOURCE) assert.ok(a11y.scanned >= 40, `axe scanned only ${a11y.scanned} screens`);
  if (process.env.EDUOS_A11Y_REPORT) fs.writeFileSync(process.env.EDUOS_A11Y_REPORT, JSON.stringify(a11y, null, 2));
  assert.deepEqual(failures, []);
  assert.deepEqual(a11y.map(v => `${v.screen}: ${v.id} (${v.impact}) ${v.help} :: ${v.nodes.join(" | ")}`), [], "accessibility violations (WCAG 2.2 A/AA, axe-core)");
});

test("OPS-09: lunch staff search, serve and void while leaders see counts only", { skip: !CHROME && !required && "Chrome not installed" }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  for (const role of ["lunch_staff", "principal", "superintendent", "it_admin"]) {
    state.role = role;
    const page = await Page.open(chrome.port);
    t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/meals` });
    assert.match(await page.mainText(), /Lunch · 0 served/);
    if (role !== "lunch_staff") {
      assert.equal(await page.eval('!!document.querySelector("main input[type=search], main button[aria-label^=Void]")'), false);
      assert.equal(await page.eval('!!document.querySelector("main select")'), role !== "principal");
      continue;
    }
    const result = await page.eval(`(async () => {
      const card = document.querySelector('section[aria-label="Meal service"]');
      const search = card.querySelector('input[type=search]');
      const calls = [], original = window.fetch;
      const student = { id: "s", displayName: "<b>Alice</b>", localStudentNumber: "A1", category: "reduced", priceCents: 123 };
      let served = false;
      window.fetch = async (path, init) => {
        if (path === "/api/csrf") return Response.json({ csrfToken: "smoke" });
        if (!String(path).startsWith("/api/meal-service/")) return original(path, init);
        calls.push([path, init.body && JSON.parse(init.body)]);
        if (path.endsWith("q=bad")) return Response.json({ error: "invalid_search" }, { status: 400 });
        if (path.endsWith("q=denied")) return Response.json({ error: "forbidden" }, { status: 403 });
        if (path.endsWith("/learners?q=A%261")) return Response.json({ data: [student] });
        if (path.endsWith("/counts")) return Response.json({ data: [{ service: "snack", served: +served, voided: 0 }] });
        if (init.method === "POST") {
          if (served && path.endsWith("/meals")) return Response.json({ error: "already_served" }, { status: 409 });
          served = path.endsWith("/meals");
          return Response.json({ data: {} });
        }
        return Response.json({ data: served ? [{ ...student, id: "m", service: "snack", status: "served" }] : [] });
      };
      const waitForRegister = async () => {
        for (let i = 0; i < 100; i++) {
          await new Promise(resolve => setTimeout(resolve, 10));
          if (!card.inert) return;
        }
        throw new Error("Meal register stayed busy");
      };
      card.querySelector("select").value = "snack";
      const record = async () => {
        search.value = "A&1";
        search.form.requestSubmit();
        await waitForRegister();
        card.querySelector("button.primary").click();
        await waitForRegister();
        return card.textContent;
      };
      const first = await record(), duplicate = await record();
      card.querySelector('button[aria-label^=Void]').click();
      const reason = document.querySelector("dialog select");
      const required = !reason.checkValidity();
      reason.value = "not_taken";
      reason.form.requestSubmit();
      await waitForRegister();
      const last = card.textContent, errors = [];
      for (const query of ["bad", "denied"]) {
        search.value = query;
        search.form.requestSubmit();
        await waitForRegister();
        errors.push(card.querySelector('[role="status"]').textContent);
      }
      return { calls, first, duplicate, required, last, errors };
    })()`);
    assert.match(result.first, /Snack · 1 served.*<b>Alice<\/b>/s);
    assert.doesNotMatch(result.first, /reduced|123|price|eligibility/i);
    assert.match(result.duplicate, /already received/);
    assert.match(result.errors[0], /Check the details/);
    assert.match(result.errors[1], /access/);
    assert.ok(result.required);
    assert.match(result.last, /Meal voided.*Snack · 0 served/s);
    assert.deepEqual(result.calls.filter(([, body]) => body), [
      ["/api/meal-service/meals", { service: "snack", studentId: "s" }],
      ["/api/meal-service/meals", { service: "snack", studentId: "s" }],
      ["/api/meal-service/meals/m/void", { reason: "not_taken" }]
    ]);
    assert.deepEqual(page.errors, []);
  }
});

test("OPS-10 claim counts show served meals by category, counts only, for leaders", { skip: !CHROME && !required && "Chrome not installed" }, async t => {
  const chrome = await startChrome(t);
  for (const role of ["lunch_staff", "principal", "superintendent"]) {
    const { server, state, port } = await startServer();
    t.after(() => { server.closeAllConnections?.(); server.close(); });
    state.role = role;
    const page = await Page.open(chrome.port);
    t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/meals` });
    assert.match(await page.mainText(), /Lunch · 0 served/);
    const hasCard = await page.eval('!!document.querySelector(\'section[aria-label="Meal claim counts"]\')');
    assert.equal(hasCard, role !== "lunch_staff", role);
    if (!hasCard) { page.close(); continue; }
    const result = await page.eval(`(async () => {
      const card = document.querySelector('section[aria-label="Meal claim counts"]'), calls = [], original = window.fetch;
      window.fetch = async (path, init) => {
        if (!String(path).startsWith("/api/meal-service/claim-counts")) return original(path, init);
        calls.push(path);
        if (path.includes("from=2026-12-05")) return Response.json({ error: "invalid_range" }, { status: 400 });
        return Response.json({ data: { from: "2026-12-01", to: "2026-12-20", schoolId: null, counts: [
          { schoolId: "s1", schoolName: "Maple", service: "breakfast", free: 2, reduced: 1, paid: 0, total: 3 },
          { schoolId: "s1", schoolName: "Maple", service: "lunch", free: 4, reduced: 2, paid: 7, total: 13 }] } });
      };
      const wait = async () => { for (let i = 0; i < 100; i++) { await new Promise(r => setTimeout(r, 10)); if (!card.inert) return; } throw Error("busy"); };
      const [from, to] = card.querySelectorAll("input[type=date]");
      from.value = "2026-12-01"; to.value = "2026-12-20";
      card.querySelector("form").requestSubmit();
      await wait();
      const shown = card.innerText;
      from.value = "2026-12-21";
      card.querySelector("form").requestSubmit();
      await wait();
      const backwards = card.querySelector('[role="status"]').textContent;
      from.value = "2026-12-05";
      card.querySelector("form").requestSubmit();
      await wait();
      return { calls, shown, backwards, refused: card.querySelector('[role="status"]').textContent, focused: document.activeElement?.getAttribute("role") };
    })()`);
    assert.match(result.shown, /Maple · 2026-12-01 to 2026-12-20/);
    assert.match(result.shown, /Lunch\s+4\s+2\s+7\s+13/);
    assert.match(result.shown, /All meals\s+6\s+3\s+7\s+16/);
    assert.match(result.backwards, /on or before/);
    assert.match(result.refused, /at most 366 days/);
    assert.equal(result.focused, "status");
    // The date check runs before any request; the refused range is one request.
    assert.deepEqual(result.calls, ["/api/meal-service/claim-counts?from=2026-12-01&to=2026-12-20", "/api/meal-service/claim-counts?from=2026-12-05&to=2026-12-20"]);
    const checks = [];
    await axeScan(page, role + " claim counts", checks);
    await focusScan(page, role + " claim counts", checks);
    await layoutScan(page, role + " claim counts", checks);
    assert.deepEqual([...checks], []);
    assert.deepEqual(page.errors, []);
    page.close();
  }
});

test("OPS-10 meal accounts respect role boundaries and show signed activity", { skip: !CHROME && !required && "Chrome not installed" }, async t => {
  const chrome = await startChrome(t);
  for (const role of ["lunch_staff", "principal", "superintendent", "parent"]) {
    const { server, state, port } = await startServer();
    t.after(() => { server.closeAllConnections?.(); server.close(); });
    state.role = role;
    const page = await Page.open(chrome.port);
    t.after(() => page.close());
    appearance = role === "superintendent" ? "light" : "dark";
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${role === "parent" ? "mealaccounts" : "meals"}` });
      assert.match(await page.mainText(), /Meal accounts/, role + JSON.stringify(page.errors));
    } finally { appearance = "dark"; }
    const view = await page.eval(`(async () => {
      const original = window.fetch;
      window.calls = [];
      let balanceCents = -325, category = "reduced", since = "2026-09-01";
      window.prices = [{ service: "lunch", category: "paid", priceCents: 325 }];
      window.fetch = async (path, init) => {
        if (path === "/api/csrf") return Response.json({ csrfToken: "smoke" });
        if (path === "/api/schools") return Response.json({ data: [{ id: "s1", name: "Maple" }] });
        if (!path.startsWith("/api/meal-service/")) return original(path, init);
        calls.push([path, init.body && JSON.parse(init.body)]);
        if (path.includes("account-learners?")) return Response.json({ data: [{ id: "c1", displayName: "Alice A" }] });
        if (path.includes("/prices?")) return Response.json({ data: { current: prices } });
        if (path.includes("/eligibility/")) {
          if (init.method === "PUT") { category = JSON.parse(init.body).category; since = "2026-12-26"; }
          return Response.json({ data: { studentId: "c1", category, recorded: true, startsOn: since, changed: true } });
        }
        if (path.includes("/prices/") && init.method === "PUT") {
          const b = JSON.parse(init.body);
          window.prices = [...prices.filter(p => p.service !== b.service || p.category !== b.category), b];
          // The price is saved, but the answer is lost on the way back.
          return Response.json({ error: "gateway_timeout" }, { status: 504 });
        }
        if (init.method === "POST") {
          if (!init.headers["x-csrf-token"]) throw Error("Missing CSRF");
          balanceCents += JSON.parse(init.body).amountCents;
        }
        return Response.json({ data: { balanceCents, entries: [{ kind: "charge", amountCents: -325, recordedAt: "2026-01-01T12:00Z" }] } });
      };
      const button = label => [...document.querySelectorAll("main button")].find(b => b.textContent.includes(label));
      const wait = async fn => {
        for (let i = 0; i < 100; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 20)); }
        throw Error(document.querySelector("main").innerText);
      };
      if (${role !== "parent"}) {
        await wait(() => button("Meal accounts"));
        button("Meal accounts").click();
        await wait(() => button("Find account"));
        const school = document.querySelector("main select");
        if (school) school.value = "s1";
        button("School meal prices").click();
        await wait(() => document.querySelector("main").innerText.includes("lunch · paid"));
        document.querySelector("main input").value = "Alice";
        button("Find account").click();
      }
      await wait(() => button("Alice A"));
      button("Alice A").click();
      await wait(() => document.querySelector("main").innerText.includes("Balance"));
      return document.querySelector("main").innerText;
    })()`);
    assert.match(view, /Balance -\$3.25.*Meal charge · -\$3.25/s);
    assert.equal(view.includes("Record deposit"), ["lunch_staff", "superintendent"].includes(role));
    assert.equal(view.includes("Record correction"), role === "superintendent");
    // The meal category (it can reveal a family's income) is for the district and the learner's principal only.
    assert.equal(view.includes("Meal category: Reduced · since 2026-09-01"), ["principal", "superintendent"].includes(role), role + " category");
    assert.equal(view.includes("Save category"), role === "superintendent", role + " category editor");
    const checks = [];
    await axeScan(page, role, checks);
    await focusScan(page, role, checks);
    await layoutScan(page, role, checks);
    await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await page.eval('Object.assign(document.documentElement.dataset, { contrast: "more", text: "larger", spacing: "more", motion: "reduce" })');
    await axeScan(page, role + " preferences", checks);
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });
    assert.equal(await page.eval("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"), true);
    assert.deepEqual([...checks], []);
    const correction = role === "superintendent";
    if (role === "lunch_staff" || correction) {
      await page.eval(`(async () => {
        const form = [...document.querySelectorAll("main form")].at(-1);
        form.elements[0].value = "${correction ? "-2.50" : "10.25"}";
        form.elements[1].value = "Receipt";
        form.requestSubmit();
        for (let i = 0; i < 100 && form.closest("section")?.inert; i++) await new Promise(r => setTimeout(r, 10));
      })()`);
      const updated = await page.eval('document.querySelector("main").innerText');
      assert.match(updated, /recorded\./);
      assert.ok(updated.includes(correction ? "Balance -$5.75" : "Balance $7.00"));
    }
    const calls = await page.eval("calls");
    assert.deepEqual(calls.filter(([path]) => path.includes("eligibility")).map(([path]) => path),
      // The superintendent's correction reloads the account panel, so the category is read again.
      role === "principal" ? ["/api/meal-service/eligibility/c1"] : role === "superintendent" ? Array(2).fill("/api/meal-service/eligibility/c1") : [],
      role + " category reads");
    assert.deepEqual(calls.filter(([, body]) => body), correction ? [["/api/meal-service/accounts/c1/corrections", { amountCents: -250, reason: "Receipt" }]]
      : role === "lunch_staff" ? [["/api/meal-service/accounts/c1/deposits", { amountCents: 1025, note: "Receipt" }]] : []);
    if (correction) {
      // The district changes the learner's category, then sets a price whose answer is lost.
      const after = await page.eval(`(async () => {
        const main = document.querySelector("main"), wait = async fn => {
          for (let i = 0; i < 100; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 20)); }
          throw Error(main.innerText);
        };
        const form = main.querySelector('form[aria-label="Change the meal category"]');
        form.elements[0].value = "free";
        form.requestSubmit();
        await wait(() => main.innerText.includes("Meal category saved"));
        const category = main.innerText;
        [...main.querySelectorAll("button")].find(b => b.textContent.includes("School meal prices")).click();
        await wait(() => main.querySelector('form[aria-label="Set a meal price"]'));
        const price = main.querySelector('form[aria-label="Set a meal price"]');
        price.elements[0].value = "lunch";
        price.elements[1].value = "reduced";
        price.elements[2].value = "1.50";
        price.requestSubmit();
        await wait(() => main.innerText.includes("couldn't confirm whether the price was saved"));
        return [category, main.innerText];
      })()`);
      assert.ok(after[0].includes("Meal category: Free · since 2026-12-26"), after[0]);
      assert.ok(!/Meal category saved.*(Free|Reduced|Paid)/.test(after[0].split("\n").find(l => l.includes("Meal category saved")) || ""), "the status names no category");
      assert.ok(after[1].includes("lunch · reduced · $1.50"), "the price list was read again after the lost answer");
      const writes = (await page.eval("calls")).filter(([, body]) => body).slice(1);
      assert.deepEqual(writes, [["/api/meal-service/eligibility/c1", { category: "free" }],
        ["/api/meal-service/prices/s1", { service: "lunch", category: "reduced", priceCents: 150 }]]);
      const editor = [];
      await axeScan(page, "superintendent price editor", editor);
      assert.deepEqual([...editor], []);
    }
    assert.deepEqual(page.errors, []);
    page.close();
  }
});

test("COS-01 district morning brief renders authorized counts, unavailable counts, and real navigation", { skip: !CHROME && !required && "Chrome not installed", timeout: 90000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  state.cosTest = { requests: [] };
  state.role = "chief_of_staff";
  const chrome = await startChrome(t);
  const page = await Page.open(chrome.port);
  t.after(() => page.close());
  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/cos` });
  const first = await page.mainText();
  assert.match(first, /Morning brief.*Partial snapshot.*Active safety alerts.*Maple.*District review/s);
  const brief = () => page.eval(`document.querySelector('[aria-label="Morning brief"]')?.innerText || ""`);
  assert.match(await brief(), /Oak.*Not available.*Attendance marked/s);
  assert.doesNotMatch(await brief(), /open referrals|active support plans/i);
  assert.match(first, /1 of 2 open follow-ups are overdue/);
  assert.equal(await page.eval(`document.querySelector('meter[aria-label="Overdue share of open follow-ups"]').value`), 1);
  assert.deepEqual(page.errors, []);
  const a11y = [];
  await axeScan(page, "COS morning brief", a11y);
  await layoutScan(page, "COS morning brief", a11y);
  await focusScan(page, "COS morning brief", a11y);
  await motionScan(page, "COS morning brief", a11y);
  // Branding recalculates the accent for light surfaces. Setting the dataset alone skips that.
  const reloadBrief = async () => {
    await page.eval('document.getElementById("main").replaceChildren()'); // Keep mainText from matching the previous page.
    await page.send("Page.reload");
    await page.mainText();
  };
  appearance = "light";
  try { await reloadBrief(); } finally { appearance = "dark"; }
  await page.eval('Object.assign(document.documentElement.dataset, { contrast: "more", text: "larger", spacing: "more", motion: "reduce" })');
  await axeScan(page, "COS morning brief light/accessibility", a11y);
  await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.equal(await page.eval('document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1'), true);
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });
  assert.match(await brief(), /Active safety alerts/);
  await page.send("Emulation.setEmulatedMedia", { features: [] });
  await page.send("Emulation.clearDeviceMetricsOverride");
  await reloadBrief();
  await page.eval('Object.assign(document.documentElement.dataset, { contrast: "normal", text: "normal", spacing: "normal", motion: "reduce" })');
  const waitForBrief = async expression => {
    for (let i = 0; i < 60; i++) { if (await page.eval(expression)) return; await new Promise(resolve => setTimeout(resolve, 100)); }
    assert.fail(`Timed out: ${expression}`);
  };
  const refresh = 'Array.from(document.querySelectorAll("button")).find(b => b.textContent.trim() === "Refresh brief")';
  state.cosTest.invalid = true;
  await page.eval(refresh + '.focus()');
  assert.equal(await page.eval(refresh + ' === document.activeElement'), true);
  await page.eval(refresh + '.click()');
  await waitForBrief('document.querySelector(".cos-brief")?.innerText.includes("Morning brief unavailable")');
  assert.match(await brief(), /Morning brief unavailable/);
  assert.doesNotMatch(await brief(), /Active safety alerts/);
  await page.eval('Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Open the follow-up tracker")).click()');
  await waitForBrief('document.querySelector("main")?.innerText.includes("Send the volunteer schedule")');
  assert.equal(state.cosTest.requests.every(r => r.method === "GET" && r.role === "chief_of_staff"), true);
  assert.ok(state.cosTest.requests.length >= 2);
  const denied = await Page.open(chrome.port);
  t.after(() => denied.close());
  state.role = "teacher";
  await denied.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/cos` });
  assert.doesNotMatch(await denied.mainText(), /Morning brief/);
  assert.equal(state.cosTest.requests.some(r => r.role === "teacher"), false);
  assert.deepEqual(a11y.map(v => `${v.screen}: ${v.id} ${v.nodes.join(" | ")}`), []);
});
test("OPS-16: operations counts open for school and district leaders only, as the API returns them", { skip: !CHROME && !required && "Chrome not installed" }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  const open = async (role, tab) => {
    state.role = role;
    const page = await Page.open(chrome.port);
    t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${tab}` });
    return { text: await page.mainText(), page };
  };
  const asked = page => page.eval(`performance.getEntriesByType("resource").some(e => e.name.includes("/api/operations-analytics"))`);
  const a11y = [];
  for (const role of ["principal", "vice_principal", "superintendent"]) {
    const overview = await open(role, "overview");
    assert.match(overview.text, /Open operations counts/, `${role}: the overview links to the counts`);
    assert.equal(await asked(overview.page), false, `${role}: nothing is read until the screen opens`);
    const { text, page } = await open(role, "opsanalytics");
    assert.deepEqual(page.errors, [], role);
    assert.match(text, /Operations counts.*Maple.*Facilities.*high or urgent.*days, oldest open.*Meal service.*Supply requests.*approved/s, role);
    assert.equal(await asked(page), true, role);
    // The meal queue has no open item, so the API sends no age; supply requests carry no priority. None is made up.
    assert.equal(await page.eval(`[...document.querySelectorAll("main .stat span")].filter(s => s.textContent === "days, oldest open").length`), role === "superintendent" ? 3 : 2, role);
    assert.equal(await page.eval(`[...document.querySelectorAll("main .stat span")].filter(s => s.textContent === "high or urgent").length`), role === "superintendent" ? 3 : 2, role);
    if (role === "superintendent") assert.match(text, /Oak/); else assert.doesNotMatch(text, /Oak/);
    // Library checkouts (slice 4): one count per week the API sends; the hidden weeks and any total are not made up.
    assert.match(text, /Library checkouts/, role);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll("main .stat")].filter(s => s.querySelector("span").textContent.startsWith("week of ")).map(s => s.querySelector("b").textContent)`), ["7", "5"], role);
    await axeScan(page, `${role} #/opsanalytics`, a11y);
    await layoutScan(page, `${role} #/opsanalytics`, a11y);
  }
  // Negative: roles the API refuses get no link and no screen, and never ask for the counts.
  for (const role of ["teacher", "parent", "pupil", "nurse", "counselor", "maintenance", "lunch_staff", "it_admin"]) {
    const { text, page } = await open(role, "opsanalytics");
    assert.doesNotMatch(text, /Operations counts|Open operations counts/, role);
    assert.equal(await page.eval(`!!document.querySelector('[aria-label="Operations counts"]')`), false, role);
    assert.equal(await asked(page), false, role);
  }
  assert.deepEqual(a11y.map(v => `${v.screen}: ${v.id} (${v.impact}) ${v.help} :: ${v.nodes.join(" | ")}`), []);
});

// A principal posts to all staff; a nurse reads it under Messages and a coach and a school officer under Alerts. Staff who
// can't hold a conversation are offered none, and the app asks the server for none. Passes axe.
test("a post to all staff is sent and read by staff without conversations", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); staffNews = null; });
  const chrome = await startChrome(t), a11y = [];
  staffNews = [];
  let page;
  const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
  const open = async (role, tab) => {
    state.role = role;
    const p = await Page.open(chrome.port); t.after(() => p.close()); page = p;
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${tab}` });
    await page.mainText();
  };
  for (const [role, tab] of [["nurse", "messages"], ["coach", "alerts"], ["sro", "alerts"]]) {
    await open(role, tab);
    const card = `document.querySelector('main section[aria-label="Announcements"]')`;
    assert.ok(await waitFor(`!!${card}?.innerText.includes("Library, 3 PM.")`), `${role}: can't read the post`);
    assert.equal(await page.eval(`/New message|Conversations/.test(document.querySelector("main").innerText)`), false, `${role}: offered a conversation`);
    await axeScan(page, `${role}: announcements`, a11y);
    await page.eval(`[...${card}.querySelectorAll("button")].find(b => b.textContent === "Mark read").click()`);
    assert.ok(await waitFor(`document.body.innerText.includes("Marked as read")`), `${role}: can't mark it read`);
    assert.deepEqual(page.errors, [], role);
  }
  assert.deepEqual([...new Set(staffNews)], ["nurse", "coach", "sro"].flatMap(r => [`${r} GET /api/comms/announcements`, `${r} POST /api/comms/announcements/an1/read`]));

  staffNews = [];
  await open("principal", "overview");
  const form = `[...document.querySelectorAll("main form")].find(f => f.innerText.includes("Goes to all staff, families and students at your school"))`;
  assert.ok(await waitFor(`!!${form}`), "principal: the form doesn't say who gets it");
  await page.eval(`(f => { f.querySelector("input").value = "Staff meeting"; f.querySelector("textarea").value = "Library, 3 PM."; f.requestSubmit(); })(${form})`);
  assert.ok(await waitFor(`document.body.innerText.includes("Posted to 41 people")`), "principal: not posted");
  assert.deepEqual(staffNews.filter(x => x.includes("POST")),
    [`principal POST /api/comms/announcements ${JSON.stringify({ scope: "school", title: "Staff meeting", body: "Library, 3 PM.", audience: ["staff", "parent", "pupil"] })}`]);
  assert.deepEqual(a11y.map(v => `${v.screen}: ${v.id} (${v.impact}) ${v.help} :: ${v.nodes.join(" | ")}`), []);
});

// The superintendent limits which schools can have a school resource officer and who adds one; a principal gets no such
// card. Passes axe.
test("the superintendent sets the school officer rules", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); officerRules = null; mockSchool = "s1"; });
  const chrome = await startChrome(t), a11y = [];
  officerRules = { saved: ["s2"], sent: [] };
  let page;
  const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
  const open = async role => {
    state.role = role;
    const p = await Page.open(chrome.port); t.after(() => p.close()); page = p;
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/safety` });
    await page.mainText();
  };
  const card = `document.querySelector('main section[aria-label="School resource officers"]')`;
  const save = async n => { await page.eval(`${card}.querySelector("form").requestSubmit()`); for (let i = 0; i < 50 && officerRules.sent.length < n; i++) await new Promise(r => setTimeout(r, 100)); return officerRules.sent[n - 1]; };
  mockSchool = null; await open("superintendent");
  assert.ok(await waitFor(`!!${card}?.querySelector("form")`), "superintendent: no officer rules");
  assert.deepEqual(await page.eval(`["sro-every","sro-s1","sro-s2","sro-approve"].map(id => document.getElementById(id).checked)`), [false, false, true, false]);
  await axeScan(page, "superintendent: officer rules", a11y);
  await page.eval(`["sro-s1","sro-s2","sro-approve"].forEach(id => document.getElementById(id).click())`);
  assert.deepEqual(await save(1), { allowedSchoolIds: ["s1"], requireSuperintendentApproval: true });
  assert.ok(await waitFor(`document.body.innerText.includes("Officer rules saved.")`), "superintendent: not told it was saved");
  await page.eval(`document.getElementById("sro-every").click()`);
  assert.equal(await page.eval(`document.getElementById("sro-s1").offsetParent === null`), true, "superintendent: schools still shown when every school is allowed");
  assert.deepEqual(await save(2), { allowedSchoolIds: null, requireSuperintendentApproval: true });
  assert.deepEqual(page.errors, []);
  mockSchool = "s1"; await open("principal");
  assert.ok(await waitFor(`document.querySelector("main").innerText.includes("No emergency is active.")`), "principal: Safety didn't open");
  assert.equal(await page.eval(`!!${card}`), false, "principal: offered the officer rules");
  assert.deepEqual(a11y.map(v => `${v.screen}: ${v.id} (${v.impact}) ${v.help} :: ${v.nodes.join(" | ")}`), []);
});

// During reunification a principal sees who is still with the school, who left with whom, and who has no linked guardian;
// before it starts there is no list, and a school officer is never offered one. Passes axe.
test("a principal sees the reunification list once reunification starts", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); liveLockdown = false; liveStatus = "active"; sosCaps = false; });
  const chrome = await startChrome(t), a11y = [];
  liveLockdown = true; sosCaps = true;
  let page;
  const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
  const open = async (role, status, ready) => {
    state.role = role; liveStatus = status;
    const p = await Page.open(chrome.port); t.after(() => p.close()); page = p;
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/safety` });
    await page.mainText();
    assert.ok(await waitFor(`!!document.querySelector('main section[aria-label="${ready}"]')`), `${role} ${status}: Safety didn't open`);
  };
  const card = `document.querySelector('main section[aria-label="Reunification list"]')`;
  await open("principal", "active", "Accountability");
  assert.equal(await page.eval(`!!${card}`), false, "a list before reunification starts");
  await open("sro", "reunification", "SRO incident workspace");
  assert.equal(await page.eval(`!!${card}`), false, "a school officer is offered student names");
  await open("principal", "reunification", "Reunification list");
  const text = await page.eval(`${card}.innerText`);
  for (const w of ["Alice A · grade 3", "To Pat Parent", "Ben A · grade 7", "Reported missing", "No parent or guardian is linked in EduOS.", "Not reported yet"]) assert.ok(text.includes(w), `"${w}" is missing: ${text}`);
  assert.ok(text.indexOf("Ben A") < text.indexOf("Alice A"), "students still at the school come first");
  await axeScan(page, "principal: reunification list", a11y);
  await page.eval(`(f => { f.value = "cleo"; f.dispatchEvent(new Event("input")); })(${card}.querySelector("input"))`);
  assert.equal(await page.eval(`[...${card}.querySelectorAll("li strong")].map(x => x.textContent).join()`), "Cleo C · grade 3");
  assert.deepEqual(page.errors, []);
  assert.deepEqual(a11y.map(v => `${v.screen}: ${v.id} (${v.impact}) ${v.help} :: ${v.nodes.join(" | ")}`), []);
});

// Leaders schedule and cancel shifts and add or stop daily checklists on Staffing; a district leader names the school first and
// is offered only its staff. Lunch staff tick a checklist item and get none of the leader's controls. Passes axe.
test("leaders set up shifts and daily checklists, and staff complete them", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); staffPlan = null; mockSchool = "s1"; });
  const chrome = await startChrome(t), a11y = [];
  let page;
  const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
  const open = async role => {
    state.role = role; staffPlan = { shift: "scheduled", done: null, sent: [] };
    const p = await Page.open(chrome.port); t.after(() => p.close()); page = p;
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/staffing` });
    await page.mainText();
  };
  const form = `document.querySelector('main section[aria-label="Schedule a shift"] form')`, lists = `document.querySelector('main section[aria-label="Daily checklists"]')`;
  const cancel = `document.querySelector('button[aria-label="Cancel shift for Lee Lunch: Serving line"]')`;
  const sent = async n => { for (let i = 0; i < 50 && staffPlan.sent.length < n; i++) await new Promise(r => setTimeout(r, 100)); return staffPlan.sent[n - 1]; };

  await open("principal");
  assert.ok(await waitFor(`!!${form} && !!${lists}?.querySelector("form")`), "principal: no shift or checklist form");
  await axeScan(page, "principal: shifts and daily checklists", a11y);
  await page.eval(`(f => { f.querySelector("#shift-staff").value = "u-teacher"; f.querySelector("input[type=text]").value = "Morning library duty";
    [...f.querySelectorAll("select")].at(-1).value = "library"; f.requestSubmit(); })(${form})`);
  const [, path, body] = await sent(1);
  assert.equal(path, "/api/staff-management/shifts");
  assert.deepEqual([body.staffUserId, body.department, body.assignment, "schoolId" in body], ["u-teacher", "library", "Morning library duty", false]);
  assert.equal(Date.parse(body.endsAt) - Date.parse(body.startsAt), 3600000);
  assert.ok(await waitFor(`document.body.innerText.includes("That person isn't active staff at this school.")`), "principal: a refusal isn't said in words");
  await page.eval(`(f => { f.querySelector("input[type=text]").value = "Bus lane check"; f.querySelector("textarea").value = "Cones out\\n\\n Radio on "; f.requestSubmit(); })(${lists}.querySelector("form"))`);
  assert.deepEqual(await sent(2), ["principal", "/api/staff-workspace/checklists", { title: "Bus lane check", domain: "general", cadence: "daily", items: ["Cones out", "Radio on"] }]);
  assert.ok(await waitFor(`document.body.innerText.includes("Daily checklist added.")`), "principal: the checklist wasn't added");
  await waitFor(`!!document.querySelector('button[aria-label="Stop using Lunchroom opening"]')`);
  await page.eval(`document.querySelector('button[aria-label="Stop using Lunchroom opening"]').click()`);
  assert.deepEqual(await sent(3), ["principal", "/api/staff-workspace/checklists/dc1/retire", {}]);
  assert.ok(await waitFor(`document.body.innerText.includes("Checklist stopped.") && !!${cancel}`), "principal: no way to cancel a shift");
  await page.eval(`${cancel}.click()`);
  assert.deepEqual(await sent(4), ["principal", "/api/staff-management/shifts/sh1/cancel", {}]);
  assert.ok(await waitFor(`!!${form} && !${cancel}`), "principal: a cancelled shift can be cancelled again");
  assert.deepEqual(page.errors, [], "principal");

  mockSchool = null; await open("superintendent");
  assert.ok(await waitFor(`!!${form}`), "superintendent: no shift form");
  const offered = `[...${form}.querySelectorAll("#shift-staff option")].map(o => o.value).filter(Boolean).join()`;
  assert.equal(await page.eval(offered), "", "superintendent: staff offered before a school is chosen");
  await page.eval(`(s => { s.value = "s1"; s.dispatchEvent(new Event("change")); })(${form}.querySelector("#shift-school"))`);
  assert.equal(await page.eval(offered), "u-teacher", "superintendent: not only that school's staff");
  assert.equal(await page.eval(`!!${lists}.querySelector("form")`), false, "superintendent: offered a checklist with no school");
  assert.deepEqual(page.errors, [], "superintendent");
  mockSchool = "s1";

  await open("lunch_staff");
  assert.ok(await waitFor(`!!${lists}`), "lunch staff: no daily checklists");
  assert.equal(await page.eval(`!!${form} || !!${cancel} || !!${lists}.querySelector("form") || ${lists}.innerText.includes("Stop using")`), false, "lunch staff: offered a leader's control");
  await axeScan(page, "lunch staff: daily checklists", a11y);
  await page.eval(`document.querySelector('button[aria-label="Complete Check the freezer log"]').click()`);
  assert.deepEqual(await sent(1), ["lunch_staff", "/api/staff-workspace/checklists/di1/complete", {}]);
  assert.ok(await waitFor(`!!${lists} && !${lists}.querySelector("button")`), "lunch staff: a done item still asks");
  assert.deepEqual(page.errors, [], "lunch staff");
  assert.deepEqual(a11y.map(v => `${v.screen}: ${v.id} (${v.impact}) ${v.help} :: ${v.nodes.join(" | ")}`), []);
});

// APP-15: after a shift ends the substitute marks it as done, and a leader then confirms it. Once sent it offers neither
// person a button the server refuses. Passes axe.
test("APP-15: a substitute marks a finished shift as done and a leader confirms it", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); app15 = null; });
  const chrome = await startChrome(t), a11y = [];
  app15 = { status: "assigned", sent: [], refuse: true };
  let page;
  const open = async role => {
    state.role = role;
    const p = await Page.open(chrome.port); t.after(() => p.close()); page = p;
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/staffing` });
    await page.mainText();
  };
  const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
  // Staffing has two cards titled "Substitute coverage"; the shifts are in the one with these headings.
  const card = `[...document.querySelectorAll("main section.card")].find(s => [...s.querySelectorAll("h3")].some(x => ["My assigned shifts", "All shifts"].includes(x.textContent)))`;
  const shift = `${card}?.querySelector("ul.list li.item")`;
  const button = label => `[...(${shift}?.querySelectorAll("button") || [])].find(b => b.textContent === ${jsLiteral(label)})`;

  await open("teacher");
  assert.ok(await waitFor(`!!${button("Mark as done")}`), "teacher: a finished shift can't be marked as done");
  await axeScan(page, "teacher: finished shift", a11y);
  await page.eval(`${card}.dataset.stale = "1"; ${button("Mark as done")}.click()`);
  assert.ok(await waitFor(`document.body.innerText.includes("This shift was already sent or closed.")`), "teacher: a refusal isn't said in words");
  app15.refuse = false;
  assert.ok(await waitFor(`!!${button("Mark as done")} && !${card}.dataset.stale`), "teacher: the card didn't redraw after the refusal");
  await page.eval(`${button("Mark as done")}.click()`);
  assert.ok(await waitFor(`${shift}?.innerText.includes("Awaiting completion by the school office")`), "teacher: the sent shift doesn't say who it waits for");
  assert.equal(await page.eval(`!!${button("Mark as done")}`), false, "teacher: a sent shift can be sent again");
  assert.deepEqual(page.errors, [], "teacher");

  await open("principal");
  assert.ok(await waitFor(`!!${button("Complete")} && !${button("Complete")}.disabled`), "principal: a sent shift can't be confirmed");
  assert.equal(await page.eval(`!!${button("Cancel")}`), false, "principal: offered a cancel the server refuses");
  await axeScan(page, "principal: sent shift", a11y);
  await page.eval(`${button("Complete")}.click()`);
  assert.ok(await waitFor(`${shift} && !${button("Complete")}`), "principal: a completed shift still asks");
  assert.deepEqual(app15.sent, ["teacher /api/substitute-coverage/shifts/cs1/submit", "teacher /api/substitute-coverage/shifts/cs1/submit",
    "principal /api/substitute-coverage/shifts/cs1/complete"]);
  assert.deepEqual(page.errors, [], "principal");
  assert.deepEqual(a11y.map(v => `${v.screen}: ${v.id} (${v.impact}) ${v.help} :: ${v.nodes.join(" | ")}`), []);
});

// OPS-08: staff ask for supplies and cancel a waiting request; the database's refusal of a request that names a student shows in
// plain words. The principal approves, declines with a note, marks fulfilled and links an approved request to their own waiting
// purchase request, gives and takes back a vice principal's right to decide, and sets the school's report minimum; their own
// request offers no decision. A vice principal without the right sees only their own; the superintendent decides across the
// district; a librarian and a coach can ask. District IT and a family see no card and ask for nothing. Passes axe.
test("OPS-08: supply requests open by role and send only what the API takes", { skip: !CHROME && !required && "Chrome not installed", timeout: 180000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); ops08 = false; mockSchool = "s1"; });
  const chrome = await startChrome(t);
  ops08 = true; ops08Sent = []; ops08Trail = [];
  const a11y = [];
  let page;
  const card = `document.querySelector('main section[aria-label="Supply requests"]')`;
  const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
  const open = async (role, tab = "staffing") => {
    state.role = role; mockSchool = role === "superintendent" ? null : "s1";
    const p = await Page.open(chrome.port); t.after(() => p.close()); page = p;
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${tab}` });
    await page.mainText();
    return waitFor(`!!${card}`);
  };
  // The card redraws its own contents after a write: mark its heading, act, wait for the write, then for the new heading.
  const act = async (js, n) => {
    await page.eval(`${card}.querySelector("h2").dataset.stale = "1"`);
    await page.eval(js);
    for (let i = 0; i < 50 && ops08Sent.length < n; i++) await new Promise(r => setTimeout(r, 100));
    return waitFor(`!!${card}?.querySelector("h2") && !${card}.querySelector("h2").dataset.stale`);
  };
  const click = label => `document.querySelector(${jsLiteral(`main button[aria-label="${label}"]`)}).click()`;
  const set = (id, v) => `{ const el = document.getElementById(${jsLiteral(id)}); el.value = ${jsLiteral(v)}; el.dispatchEvent(new Event("input")); }`;
  const submit = id => `document.getElementById(${jsLiteral(id)}).form.querySelector("button[type=submit]").click()`;
  const has = async (words, who) => { const text = await page.eval(`${card}?.innerText || ""`); for (const w of words) assert.ok(text.includes(w), `${who}: "${w}" is missing`); return text; };
  const no = async (js, what) => assert.equal(await page.eval(`!!(${js})`), false, what);
  const sent = (i, want, what) => assert.deepEqual(ops08Sent[i], want, what);
  const settle = () => new Promise(r => setTimeout(r, 400));

  // A teacher asks and cancels; reads only their own.
  assert.ok(await open("teacher"), "teacher: no Supply requests card on Staffing");
  await has(["Ask for supplies", "Graph paper · 5", "Waiting for a decision", "Chart paper · 2", "Declined", "Note: Not in this term's budget."], "teacher");
  await no(`document.querySelector('main button[aria-label^="Approve"], #sup-vp, #sup-min')`, "teacher: sees a leader's controls");
  await axeScan(page, "teacher: supply requests", a11y);
  await page.eval(`${set("sup-item", "Alice A's folder")} ${set("sup-qty", "3")} ${submit("sup-item")}`);
  assert.ok(await waitFor(`(${card}.querySelector("[role=alert]")?.innerText || "").startsWith("A request can't name a student.")`), "teacher: the refusal isn't shown in plain words");
  sent(0, { role: "teacher", method: "POST", path: "/api/school-supplies", item: "Alice A's folder", quantity: 3 }, "refused request");
  await page.eval(`${set("sup-item", "Pencils")} ${set("sup-qty", "0")} ${submit("sup-item")}`);
  await settle();
  assert.equal(ops08Sent.length, 1, "teacher: a quantity of 0 was sent");
  assert.ok(await act(`${set("sup-item", " Pencils ")} ${set("sup-qty", "12")} ${set("sup-why", "  ")} ${submit("sup-item")}`, 2), "teacher: the card didn't redraw after asking");
  sent(1, { role: "teacher", method: "POST", path: "/api/school-supplies", item: "Pencils", quantity: 12 }, "ask, no empty reason");
  assert.ok(await act(click("Cancel request: Graph paper"), 3), "teacher: the card didn't redraw after cancelling");
  sent(2, { role: "teacher", method: "POST", path: "/api/school-supplies/sr2/cancel" }, "cancel");
  assert.deepEqual(page.errors, [], "teacher");

  // The principal decides, fulfils, links, delegates and sets the minimum.
  assert.ok(await open("principal"), "principal: no Supply requests card on Staffing");
  await has(["Waiting for a decision", "Whiteboard markers · 24", "Why: Room 12 is out", "Terry Teacher asked", "You asked for this, so someone else must decide it.", "Approved, waiting to be fulfilled",
    "Glue sticks · 40", "Note: Order this week.", "Who else decides", "Vice Principal Two", "Supply report privacy"], "principal");
  await no(`document.querySelector('main button[aria-label="Approve: Graph paper"]')`, "principal: offered a decision on their own request");
  assert.deepEqual(await page.eval(`[...document.getElementById("sup-link-sr3").options].map(o => o.value)`), ["", "pr1"], "principal: only their own waiting purchase request at the school can be linked");
  assert.deepEqual(await page.eval(`[...document.getElementById("sup-vp").options].map(o => o.value)`), ["", "u-vp1"], "principal: only active vice principals without the right are offered");
  assert.equal(await page.eval(`document.getElementById("sup-min").value`), "8");
  await axeScan(page, "principal: supply requests", a11y);
  await layoutScan(page, "principal: supply requests", a11y);
  assert.ok(await act(click("Approve: Whiteboard markers"), 4));
  sent(3, { role: "principal", method: "POST", path: "/api/school-supplies/sr1/decide", decision: "approved" }, "approve");
  await page.eval(click("Decline: Whiteboard markers"));
  assert.ok(await waitFor(`document.activeElement?.getAttribute("aria-label") === "Why decline? The person who asked sees this note."`), "principal: the decline note didn't open with focus");
  await axeScan(page, "principal: decline note", a11y);
  assert.ok(await act(confirmJs("Why decline? The person who asked sees this note.", "Not in this term's budget."), 5));
  sent(4, { role: "principal", method: "POST", path: "/api/school-supplies/sr1/decide", decision: "declined", note: "Not in this term's budget." }, "decline with a note");
  assert.ok(await act(click("Mark fulfilled: Glue sticks"), 6));
  sent(5, { role: "principal", method: "POST", path: "/api/school-supplies/sr3/fulfill" }, "fulfil");
  assert.ok(await act(`${set("sup-link-sr3", "pr1")} ${submit("sup-link-sr3")}`, 7));
  sent(6, { role: "principal", method: "POST", path: "/api/school-supplies/sr3/purchasing-link", purchaseRequestId: "pr1" }, "link");
  await has(["Linked to purchase request: Art room glue"], "principal after linking");
  await no(`document.getElementById("sup-link-sr3")`, "principal: a linked request still offers a link");
  assert.ok(await act(`${set("sup-vp", "u-vp1")} ${submit("sup-vp")}`, 8));
  sent(7, { role: "principal", method: "POST", path: "/api/school-supplies/delegations", vicePrincipalUserId: "u-vp1" }, "give the right");
  assert.ok(await act(click("Take back the right to decide from Vice Principal Two"), 9));
  sent(8, { role: "principal", method: "POST", path: "/api/school-supplies/delegations/dl1/revoke" }, "take the right back");
  await page.eval(`${set("sup-min", "4")} ${submit("sup-min")}`);
  await settle();
  assert.equal(ops08Sent.length, 9, "principal: a minimum below 5 was sent");
  assert.ok(await act(`${set("sup-min", "12")} ${submit("sup-min")}`, 10));
  sent(9, { role: "principal", method: "PUT", path: "/api/school-supplies/settings", minSupplyRequests: 12 }, "minimum");
  assert.deepEqual(page.errors, [], "principal");

  // A vice principal without the right sees their own requests only, and nothing of who decides or the minimum.
  assert.ok(await open("vice_principal"), "vice principal: no Supply requests card on Staffing");
  await has(["Graph paper · 5", "once the principal gives you the right to decide them"], "vice principal");
  await no(`document.querySelector('main button[aria-label^="Approve"], #sup-vp, #sup-min')`, "vice principal: sees the principal's controls");
  assert.deepEqual(ops08Trail.filter(x => /^vice_principal .*(delegations|settings)$/.test(x)), [], "vice principal: asked for the principal's lists");
  await axeScan(page, "vice principal: supply requests", a11y);
  assert.deepEqual(page.errors, [], "vice principal");

  // The superintendent decides across the district and asks for nothing.
  assert.ok(await open("superintendent"), "superintendent: no Supply requests card on Staffing");
  await has(["Waiting across the district", "Paper towels · 10", "Oak", "Whiteboard markers · 24", "Maple"], "superintendent");
  await no(`document.querySelector("#sup-item, #sup-vp, #sup-min")`, "superintendent: offered asking, delegations or the minimum");
  await axeScan(page, "superintendent: supply requests", a11y);
  assert.ok(await act(click("Approve: Paper towels"), 11));
  sent(10, { role: "superintendent", method: "POST", path: "/api/school-supplies/sr5/decide", decision: "approved" }, "superintendent approves");
  assert.deepEqual(page.errors, [], "superintendent");

  // Requesters whose working screen isn't Staffing.
  for (const [role, tab] of [["librarian", "library"], ["coach", "teams"]]) {
    assert.ok(await open(role, tab), `${role}: no Supply requests card on #/${tab}`);
    assert.equal(await page.eval(`!!document.getElementById("sup-item")`), true, `${role}: can't ask`);
    await axeScan(page, `${role}: supply requests`, a11y);
    assert.deepEqual(page.errors, [], role);
  }

  // Negative: roles the API refuses see no card and never ask.
  for (const [role, tab] of [["it_admin", "staffing"], ["parent", "children"]]) {
    state.role = role; mockSchool = "s1";
    const p = await Page.open(chrome.port); t.after(() => p.close()); page = p;
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${tab}` });
    await page.mainText(); await settle();
    await no(card, `${role}: sees the Supply requests card`);
    assert.deepEqual(ops08Trail.filter(x => x.startsWith(`${role} `)), [], `${role}: asked for supply requests`);
  }
  assert.equal(ops08Sent.length, 11, "writes");
  assert.deepEqual(a11y.map(v => `${v.screen}: ${v.id} (${v.impact}) ${v.help} :: ${v.nodes.join(" | ")}`), []);
});

// APP-14: Staff access reviews on Staffing. The principal sees their school's staff with each standing in words, sets Good standing
// or Up for review, and proposes Suspended or Cancelled only after a confirmation that names the person and says what happens and that
// the district signs off. The superintendent and district IT filter by school, open a review, set any standing and confirm or decline
// waiting proposals, a confirmation first for Suspended or Cancelled. Each body is exactly what the API takes; a refusal is plain words;
// one click sends one write. A vice principal, a teacher, a nurse and a parent see no card and never call the routes. Passes axe.
test("APP-14: staff access reviews open by role, ask before suspending or cancelling, and send only what the API takes", { skip: !CHROME && !required && "Chrome not installed", timeout: 180000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); arv14 = false; arv14Lost = false; mockSchool = "s1"; });
  const chrome = await startChrome(t);
  const person = (membership_id, display_name, role, school_id, standing, extra = {}) => ({ membership_id, user_id: `u-${membership_id}`, display_name, role, school_id,
    membership_status: ["red", "black"].includes(standing) ? "disabled" : "active", standing, proposal_id: null, proposed_standing: null, proposed_by: null, proposed_at: null, ...extra });
  const now = new Date().toISOString();
  arv14 = true; arv14Sent = []; arv14Trail = []; arv14Conflict = false;
  arv14Windows = [{ id: "w0", school_id: null, kind: "term_start", opened_by: "u-sup", opened_at: now }];
  arv14Staff = [person("m1", "Terry Teacher", "teacher", "s1", "green"), person("m2", "Nina Nurse", "nurse", "s1", "yellow"),
    person("m3", "Sam Secretary", "school_secretary", "s1", "red"), person("m4", "Carl Counselor", "counselor", "s1", "black"),
    person("m5", "Lee Librarian", "librarian", "s1", "yellow", { proposal_id: "p5", proposed_standing: "red", proposed_by: "u-m8", proposed_at: now }),
    person("m6", "Owen Oak", "principal", "s2", "green"), person("m7", "Dana Driver", "driver", "s2", "green", { proposal_id: "p7", proposed_standing: "black", proposed_by: "u-m6", proposed_at: now })];
  const a11y = [];
  let page;
  const card = `document.querySelector('main section[aria-label="Staff access reviews"]')`;
  const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
  const settle = () => new Promise(r => setTimeout(r, 400));
  const open = async (role, expect = true) => {
    state.role = role; mockSchool = ["superintendent", "it_admin"].includes(role) ? null : "s1";
    const p = await Page.open(chrome.port); t.after(() => p.close()); page = p;
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${role === "parent" ? "children" : "staffing"}` });
    await page.mainText();
    return expect ? waitFor(`!!${card}?.querySelector("ul.list, p.empty")`) : false;
  };
  const text = () => page.eval(`${card}?.innerText || ""`);
  const has = async (words, who) => { const s = await text(); for (const w of words) assert.ok(s.includes(w), `${who}: "${w}" is missing`); };
  const lacks = async (words, who) => { const s = await text(); for (const w of words) assert.ok(!s.includes(w), `${who}: "${w}" is shown`); };
  const options = id => page.eval(`[...document.getElementById(${jsLiteral(id)}).options].map(o => o.value + ":" + o.textContent)`);
  const choose = (id, v) => page.eval(`{ const el = document.getElementById(${jsLiteral(id)}); el.value = ${jsLiteral(v)}; el.dispatchEvent(new Event("change")); }`);
  // Focus leaves first, so focus on the heading afterwards shows the list was drawn again.
  const submit = id => page.eval(`document.activeElement?.blur(); document.getElementById(${jsLiteral(id)}).form.querySelector("button[type=submit]").click()`);
  const press = label => page.eval(`document.activeElement?.blur(); [...document.querySelectorAll("main button")].find(b => (b.getAttribute("aria-label") || b.textContent.trim()) === ${jsLiteral(label)}).click()`);
  // A write redraws the list: wait for the write, then for focus to come back to the card's heading.
  const wrote = async n => {
    for (let i = 0; i < 50 && arv14Sent.length < n; i++) await new Promise(r => setTimeout(r, 100));
    assert.equal(arv14Sent.length, n, "the write wasn't sent");
    return waitFor(`document.activeElement === ${card}.querySelector("h2")`);
  };
  const sent = (i, want, what) => assert.deepEqual(arv14Sent[i], want, what);
  const toastText = () => page.eval(`document.getElementById("toast").textContent`);
  const question = () => page.eval(`${card}.querySelector('[role=group] p')?.innerText || ""`);

  // The principal: their school's staff only, each standing in words, and only the changes a principal may make.
  assert.ok(await open("principal"), "principal: no Staff access reviews card on Staffing");
  await has(["Terry Teacher · teacher", "Good standing", "Nina Nurse · nurse", "Up for review", "Sam Secretary", "Suspended", "The district decides this account now.",
    "Carl Counselor", "Cancelled", "A cancelled account can't be changed.", "Lee Librarian", "Waiting for the district to sign off: Suspended.", "Before the term starts · Whole district"], "principal");
  await lacks(["Owen Oak", "Dana Driver", "Open a review", "Waiting for the district\n"], "principal");
  assert.equal(await page.eval(`!!document.querySelector("#arv-kind, #arv-school, #arv-s-m3, #arv-s-m4, #arv-s-m5")`), false, "principal: offered a review window, the school filter, or a change the district decides");
  assert.deepEqual(await options("arv-s-m1"), ["yellow:Up for review", "red:Suspended (the district signs off)", "black:Cancelled (the district signs off)"], "principal: options for an account in good standing");
  await axeScan(page, "principal: staff access reviews", a11y);
  await layoutScan(page, "principal: staff access reviews", a11y);
  await choose("arv-s-m1", "yellow"); await submit("arv-s-m1");
  assert.ok(await wrote(1), "principal: the list didn't redraw after saving");
  sent(0, { role: "principal", path: "/api/access-reviews/memberships/m1", standing: "yellow" }, "up for review");
  assert.equal(await toastText(), "Saved: Up for review.");
  // Suspended asks first and names the person; going back sends nothing and returns focus.
  await choose("arv-s-m2", "red"); await submit("arv-s-m2");
  assert.ok(await waitFor(`document.activeElement?.textContent === "Send to the district"`), "principal: the confirmation didn't open with focus on its button");
  const q = await question();
  assert.ok(q.startsWith("Propose suspending Nina Nurse?") && q.includes("The district signs off first, and nothing changes until they do.") && q.includes("Nina Nurse will be signed out and won't be able to sign in"), `principal: the confirmation says ${q}`);
  await axeScan(page, "principal: suspend confirmation", a11y);
  await press("Go back");
  assert.ok(await waitFor(`!!document.getElementById("arv-s-m2") && document.activeElement === document.getElementById("arv-s-m2").form.querySelector("button[type=submit]")`), "principal: Go back didn't restore the form and focus");
  await settle();
  assert.equal(arv14Sent.length, 1, "principal: Go back sent a write");
  await choose("arv-s-m2", "black"); await submit("arv-s-m2");
  assert.ok((await question()).includes("A cancelled account can't be restored."), "principal: the cancel confirmation doesn't say it's final");
  await page.eval(`{ document.activeElement?.blur(); const b = [...document.querySelectorAll("main button")].find(b => b.textContent === "Send to the district"); b.click(); b.click(); }`);
  assert.ok(await wrote(2), "principal: the list didn't redraw after proposing");
  await settle();
  assert.equal(arv14Sent.length, 2, "principal: a double click sent two proposals");
  sent(1, { role: "principal", path: "/api/access-reviews/memberships/m2", standing: "black" }, "propose cancelled");
  assert.equal(await toastText(), "Sent to the district to sign off.");
  await has(["Waiting for the district to sign off: Cancelled."], "principal after proposing");
  // Another leader got there first: a plain message, and the list is read again.
  const reads = arv14Trail.length;
  arv14Conflict = true;
  await choose("arv-s-m1", "green"); await page.eval(`{ document.activeElement?.blur(); const b = document.getElementById("arv-s-m1").form.querySelector("button[type=submit]"); b.click(); b.click(); }`);
  assert.ok(await wrote(3));
  await settle();
  assert.equal(arv14Sent.length, 3, "principal: a double submit sent two writes");
  sent(2, { role: "principal", path: "/api/access-reviews/memberships/m1", standing: "green" }, "good standing, refused");
  assert.equal(await toastText(), "A change for this account is already waiting for the district.");
  assert.ok(arv14Trail.length > reads + 1, "principal: the list wasn't read again after a refusal");
  // The change was saved but its answer was lost: the outcome is reported as unknown and the list shows the saved standing.
  const readsBeforeLost = arv14Trail.length;
  arv14Lost = true;
  await choose("arv-s-m1", "green"); await submit("arv-s-m1");
  assert.ok(await wrote(4));
  await settle();
  assert.match(await toastText(), /couldn't confirm whether that was saved/);
  assert.ok(arv14Trail.length > readsBeforeLost + 1, "principal: the list wasn't read again after a lost answer");
  assert.equal(await page.eval(`document.getElementById("arv-s-m1")?.closest("li")?.querySelector(".chip")?.textContent.trim()`), "Good standing", "principal: the saved standing shows");
  assert.deepEqual(page.errors, [], "principal");

  // The superintendent: the whole district, a school filter, review windows and sign-off.
  assert.ok(await open("superintendent"), "superintendent: no Staff access reviews card on Staffing");
  await has(["Waiting for the district", "Lee Librarian · librarian · Maple", "Now: Up for review · Proposed: Suspended", "Dana Driver · driver · Oak", "Proposed: Cancelled · by Owen Oak",
    "Nina Nurse · nurse · Maple", "Owen Oak · principal · Oak", "Open a review"], "superintendent");
  assert.deepEqual(await options("arv-s-m3"), ["green:Good standing", "yellow:Up for review", "black:Cancelled"], "superintendent: any standing for a suspended account");
  await page.eval(`${card}.querySelector("details").open = true`);
  await axeScan(page, "superintendent: staff access reviews", a11y);
  await layoutScan(page, "superintendent: staff access reviews", a11y);
  await choose("arv-school", "s2");
  assert.ok(await waitFor(`!${card}.innerText.includes("Nina Nurse")`), "superintendent: the school filter didn't narrow the list");
  assert.ok(arv14Trail.includes("superintendent GET /api/access-reviews?schoolId=s2"), "superintendent: the filter wasn't sent");
  await has(["Owen Oak", "Dana Driver"], "superintendent, Oak only");
  await choose("arv-school", ""); assert.ok(await waitFor(`${card}.innerText.includes("Nina Nurse")`));
  await choose("arv-kind", "mid_year"); await choose("arv-scope", "s1"); await submit("arv-kind");
  assert.ok(await wrote(5));
  sent(4, { role: "superintendent", path: "/api/access-reviews/windows", kind: "mid_year", schoolId: "s1" }, "a review for one school");
  // At Maple only Avery (m1, restored to good standing by the lost-answer step) is in good standing; Owen Oak is
  // the one at Oak (Dana Driver's proposal keeps her out).
  assert.equal(await toastText(), "Review opened. 1 account is now up for review.");
  await page.eval(`${card}.querySelector("details").open = true`);
  await choose("arv-kind", "requested"); await choose("arv-scope", ""); await submit("arv-kind");
  assert.ok(await wrote(6));
  sent(5, { role: "superintendent", path: "/api/access-reviews/windows", kind: "requested" }, "a review for the whole district, no school sent");
  assert.equal(await toastText(), "Review opened. 1 account is now up for review.");
  await has(["On request · Whole district", "Mid-year · Maple"], "superintendent: recent reviews");
  await press("Decline Suspended for Lee Librarian");
  assert.ok(await wrote(7));
  sent(6, { role: "superintendent", path: "/api/access-reviews/standings/p5/decision", decision: "decline" }, "decline");
  assert.equal(await toastText(), "Declined. The standing stays as it was.");
  await press("Confirm Cancelled for Dana Driver");
  assert.ok(await waitFor(`document.activeElement?.textContent === "Cancel account"`), "superintendent: confirming a cancellation didn't ask first");
  const q2 = await question();
  assert.ok(q2.startsWith("Cancel Dana Driver's account?") && q2.includes("A cancelled account can't be restored.") && !q2.includes("signs off first"), `superintendent: the confirmation says ${q2}`);
  await axeScan(page, "superintendent: cancel confirmation", a11y);
  await settle();
  assert.equal(arv14Sent.length, 7, "superintendent: Confirm sent before the confirmation");
  await press("Cancel account");
  assert.ok(await wrote(8));
  sent(7, { role: "superintendent", path: "/api/access-reviews/standings/p7/decision", decision: "confirm" }, "confirm");
  assert.equal(await toastText(), "Confirmed: Cancelled.");
  assert.deepEqual(await page.eval(`[...${card}.querySelectorAll('button[aria-label^="Confirm "]')].map(b => b.getAttribute("aria-label"))`), ["Confirm Cancelled for Nina Nurse"],
    "superintendent: decided proposals still wait, or the principal's proposal is missing");
  await choose("arv-s-m6", "red"); await submit("arv-s-m6");
  const q3 = await question();
  assert.ok(q3.startsWith("Suspend Owen Oak?") && q3.includes("until the district restores the account"), `superintendent: the confirmation says ${q3}`);
  await press("Suspend");
  assert.ok(await wrote(9));
  sent(8, { role: "superintendent", path: "/api/access-reviews/memberships/m6", standing: "red" }, "suspend directly");
  assert.equal(await toastText(), "Saved: Suspended.");
  assert.deepEqual(page.errors, [], "superintendent");

  // District IT: the same tools.
  assert.ok(await open("it_admin"), "it_admin: no Staff access reviews card on Staffing");
  await has(["Waiting for the district", "Open a review", "Terry Teacher"], "it_admin");
  assert.equal(await page.eval(`!!document.querySelector("#arv-school, #arv-kind")`), true, "it_admin: no school filter or review window");
  await axeScan(page, "it_admin: staff access reviews", a11y);
  await choose("arv-s-m3", "green"); await submit("arv-s-m3");
  assert.ok(await wrote(10));
  sent(9, { role: "it_admin", path: "/api/access-reviews/memberships/m3", standing: "green" }, "restore good standing");
  assert.deepEqual(page.errors, [], "it_admin");

  // Negative: a vice principal (acting as principal), a teacher, a nurse and a parent see no card and never call the routes.
  for (const role of ["vice_principal", "teacher", "nurse", "parent"]) {
    await open(role, false); await settle();
    assert.equal(await page.eval(`!!${card}`), false, `${role}: sees the Staff access reviews card`);
    assert.deepEqual(arv14Trail.filter(x => x.startsWith(`${role} `)), [], `${role}: called the access-review routes`);
    assert.deepEqual(page.errors, [], role);
  }
  assert.equal(arv14Sent.length, 10, "writes");
  assert.deepEqual(a11y.map(v => `${v.screen}: ${v.id} (${v.impact}) ${v.help} :: ${v.nodes.join(" | ")}`), []);
});

// SAFE-06 / pick-up: on Safety, the superintendent names a principal or vice principal as a district safety lead (each person once,
// a refusal in plain words) and removes one after a plain confirmation. On Pick-up, Today's releases shows the principal their own
// school's totals and events (a vice principal too, acting as the principal), and the superintendent the school they pick (read
// only on Show). A principal and a vice principal get no lead switches and ask for no list; a teacher gets no ledger. Passes axe.
test("SAFE-06 / pick-up: safety leads and today's releases open by role and send only what the API takes", { skip: !CHROME && !required && "Chrome not installed", timeout: 180000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); saf01 = false; mockSchool = "s1"; });
  const chrome = await startChrome(t);
  saf01 = true; saf01Sent = []; saf01Trail = []; saf01Leads = [{ userId: "u-vera", name: "Vera Vice", namedAt: "2026-12-01T15:00:00Z" }];
  const a11y = [];
  let page;
  const leads = `document.querySelector('main section[aria-label="Safety leads"]')`, ledger = `document.querySelector(${jsLiteral('main section[aria-label="Today\'s releases"]')})`;
  const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
  const settle = () => new Promise(r => setTimeout(r, 400));
  const open = async (role, tab) => {
    state.role = role; mockSchool = role === "superintendent" ? null : "s1";
    const p = await Page.open(chrome.port); t.after(() => p.close()); page = p;
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${tab}` });
    await page.mainText(); await settle();
  };
  const click = label => `document.querySelector(${jsLiteral(`main button[aria-label="${label}"]`)}).click()`;
  const segment = name => `[...document.querySelectorAll("main .seg button")].find(b => b.textContent === ${jsLiteral(name)})`;
  // The leads card redraws its own contents after a write: mark its heading, act, wait for the write, then for the new heading.
  const act = async (js, n) => {
    await page.eval(`${leads}.querySelector("h2").dataset.stale = "1"`);
    await page.eval(js);
    for (let i = 0; i < 50 && saf01Sent.length < n; i++) await new Promise(r => setTimeout(r, 100));
    return waitFor(`!!${leads}?.querySelector("h2") && !${leads}.querySelector("h2").dataset.stale`);
  };
  const text = async js => page.eval(`${js}?.innerText || ""`);
  const has = async (js, words, who) => { const got = await text(js); for (const w of words) assert.ok(got.includes(w), `${who}: "${w}" is missing`); return got; };
  const no = async (js, what) => assert.equal(await page.eval(`!!(${js})`), false, what);
  const sent = (i, want, what) => assert.deepEqual(saf01Sent[i], want, what);
  const asked = who => saf01Trail.filter(x => x.startsWith(`${who} `));

  // The superintendent names and removes safety leads.
  await open("superintendent", "safety");
  assert.ok(await waitFor(`!!${leads}?.querySelector("ul")`), "superintendent: no Safety leads card on Safety");
  await has(leads, ["Vera Vice", "Pat Principal · Principal", "Owen Oak · Principal"], "superintendent");
  assert.equal(await page.eval(`document.querySelectorAll('main button[aria-label="Name as lead: Pat Principal"]').length`), 1, "superintendent: a person at two schools is listed twice");
  await no(`document.querySelector('main button[aria-label="Name as lead: Vera Vice"]')`, "superintendent: a lead is offered as a lead again");
  await axeScan(page, "superintendent: safety leads", a11y);
  await layoutScan(page, "superintendent: safety leads", a11y);
  assert.ok(await act(click("Name as lead: Pat Principal"), 1), "superintendent: the card didn't redraw after naming");
  sent(0, { role: "superintendent", path: "/api/district-alerts/leads/u-pat", on: true }, "name a lead");
  assert.ok(await page.eval(`!!document.querySelector('main button[aria-label="Remove Pat Principal as a safety lead"]')`), "superintendent: the new lead isn't listed");
  assert.ok(await act(click("Name as lead: Owen Oak"), 2), "superintendent: the card didn't redraw after a refusal");
  sent(1, { role: "superintendent", path: "/api/district-alerts/leads/u-owen", on: true }, "a refused name");
  assert.ok(await waitFor(`(document.getElementById("toast")?.textContent || "").includes("Only an active principal or vice principal can be a safety lead.")`), "superintendent: the refusal isn't in plain words");
  await page.eval(click("Remove Vera Vice as a safety lead"));
  assert.ok(await waitFor(`(document.querySelector("dialog[open]")?.innerText || "").includes("Remove Vera Vice as a safety lead?")`), "superintendent: no confirmation before removing");
  await axeScan(page, "superintendent: remove a safety lead", a11y);
  await page.eval(`[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === "Cancel").click()`);
  await settle();
  assert.equal(saf01Sent.length, 2, "superintendent: Cancel still removed the lead");
  await page.eval(click("Remove Vera Vice as a safety lead"));
  assert.ok(await waitFor(`!!document.querySelector("dialog[open]")`));
  assert.ok(await act(`[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === "Remove").click()`, 3), "superintendent: the card didn't redraw after removing");
  sent(2, { role: "superintendent", path: "/api/district-alerts/leads/u-vera", on: false }, "remove a lead");
  assert.ok(await page.eval(`!!document.querySelector('main button[aria-label="Name as lead: Vera Vice"]')`), "superintendent: a removed lead isn't offered again");
  assert.deepEqual(page.errors, [], "superintendent: safety");

  // The superintendent reads one school's releases, on Show only.
  await open("superintendent", "pickup");
  await page.eval(`${segment("Today's releases")}.click()`);
  assert.ok(await waitFor(`!!document.getElementById("rel-school")`), "superintendent: no school picker in Today's releases");
  assert.deepEqual(await page.eval(`[...document.getElementById("rel-school").options].map(o => o.value)`), ["s1", "s2"], "superintendent: an inactive school is offered");
  await settle();
  assert.deepEqual(asked("superintendent").filter(x => x.includes("accountability")), [], "superintendent: the ledger was read before Show");
  await axeScan(page, "superintendent: today's releases picker", a11y);
  await page.eval(`{ const el = document.getElementById("rel-school"); el.value = "s2"; el.form.querySelector("button[type=submit]").click(); }`);
  assert.ok(await waitFor(`(${ledger}?.innerText || "").includes("Oak · today")`), "superintendent: Oak's releases didn't show");
  await has(ledger, ["No pick-ups yet today."], "superintendent: Oak");
  assert.deepEqual(asked("superintendent").filter(x => x.includes("accountability")), ["superintendent GET /api/pickup/accountability?schoolId=s2"], "superintendent: ledger reads");
  await axeScan(page, "superintendent: today's releases", a11y);
  assert.deepEqual(page.errors, [], "superintendent: pick-up");

  // The principal reads their own school's releases and gets no lead switches.
  await open("principal", "pickup");
  await page.eval(`${segment("Today's releases")}.click()`);
  assert.ok(await waitFor(`(${ledger}?.innerText || "").includes("Maple · today")`), "principal: no Today's releases");
  await has(ledger, ["released", "learners released", "passes checked", "refused", "blocked", "Released: Alice A → Gwen A (Mother) · recorded by Teacher S1",
    "Refused: Bob B → Sam B (Uncle) · Pass expired", "BLOCKED: Bob B → Ray R · Do not release"], "principal");
  await no(`document.getElementById("rel-school")`, "principal: offered a school picker");
  assert.deepEqual(asked("principal"), ["principal GET /api/pickup/accountability"], "principal: asked with a school");
  await axeScan(page, "principal: today's releases", a11y);
  await layoutScan(page, "principal: today's releases", a11y);
  assert.deepEqual(page.errors, [], "principal: pick-up");
  await open("principal", "safety");
  await no(leads, "principal: sees the Safety leads card");
  assert.deepEqual(asked("principal").filter(x => x.includes("leads")), [], "principal: asked for the leads list");

  // A vice principal acts as the principal on Pick-up, so reads their own school's releases, but gets no lead switches.
  await open("vice_principal", "pickup");
  await page.eval(`${segment("Today's releases")}.click()`);
  assert.ok(await waitFor(`(${ledger}?.innerText || "").includes("Maple · today")`), "vice principal: their school's releases didn't show");
  await no(`document.getElementById("rel-school")`, "vice principal: offered a school picker");
  assert.deepEqual(page.errors, [], "vice principal: pick-up");

  // Negative: a vice principal gets no lead switches on Safety; a teacher no ledger. Neither asks for what they can't see.
  for (const [role, tab] of [["vice_principal", "safety"], ["teacher", "pickup"]]) {
    await open(role, tab);
    await no(leads, `${role}: sees the Safety leads card on #/${tab}`);
    if (role === "teacher") await no(`${segment("Today's releases")} || ${ledger}`, `${role}: offered Today's releases on #/${tab}`);
    assert.deepEqual(page.errors, [], `${role}: #/${tab}`);
  }
  assert.deepEqual(asked("vice_principal"), ["vice_principal GET /api/pickup/accountability"], "vice principal: asked for the leads list, or more than their own ledger");
  assert.deepEqual(asked("teacher"), [], "teacher: asked for the ledger");
  assert.equal(saf01Sent.length, 3, "writes");
  assert.deepEqual(a11y.map(v => `${v.screen}: ${v.id} (${v.impact}) ${v.help} :: ${v.nodes.join(" | ")}`), []);
});

test("SAFE-06: a failed read leaves the rest of Safety usable", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  state.role = "principal";
  for (const [fail, shows] of [["/api/school-safety-notices", "Couldn't load the notices. Try again."], ["/api/district-alerts", "Your school received an administrative notice."]]) {
    state.noticeFail = fail;
    const page = await Page.open(chrome.port); t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/safety` });
    await page.mainText(); await new Promise(r => setTimeout(r, 800));
    const text = await page.eval(`document.querySelector("main").innerText`);
    assert.ok(text.includes(shows), `${fail}: ${text.slice(0, 300)}`);
    assert.ok(text.includes("No emergency is active."), `${fail}: the rest of Safety is gone`);
    assert.ok(!text.includes("Send a notice to other schools"), `${fail}: offered a send with data missing`);
    assert.deepEqual(page.errors.filter(e => !/503/.test(String(e))), [], fail);
  }
});

test("OPS-11: a family is told when the fee or a waiver couldn't be read", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  state.role = "parent";
  for (const [feeCase, shows, hides] of [
    ["ok", ["Fee: $50.00", "Alice A: $20.00 waived, $30.00 to pay"], ["Not Mine", "Couldn't check"]],
    ["waivers fails", ["Fee: $50.00", "amount to pay isn't confirmed"], ["to pay\n"]],
    ["fee fails", ["Couldn't check the fee."], ["Fee: $"]],
    ["unset", ["Homework club"], ["Fee: $", "Couldn't check"]],
  ]) {
    state.feeCase = feeCase;
    const page = await Page.open(chrome.port); t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
    await page.mainText(); await new Promise(r => setTimeout(r, 800));
    const text = await page.eval(`document.querySelector('section[aria-label="Before and after school"]').innerText + "\\n"`);
    for (const s of shows) assert.ok(text.includes(s), `${feeCase}: missing ${s}: ${text}`);
    for (const s of hides) assert.ok(!text.includes(s), `${feeCase}: shows ${s}: ${text}`);
  }
});

test("OPS-11: a leader changes a program's days, times and places", { skip: !CHROME && !required && "Chrome not installed", timeout: 90000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  state.role = "principal"; state.schedules = []; state.scheduleRefusal = "capacity_below_enrolled";
  const page = await Page.open(chrome.port); t.after(() => page.close());
  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
  const until = async js => { for (let i = 0; i < 80; i++) { if (await page.eval(js)) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(`never true: ${js}`); };
  const open = `document.querySelector('main button[aria-label="Change days and times: Homework club"]')`, form = `document.querySelector('form[aria-label="Days and times: Homework club"]')`;
  await until(`!!${open}`);
  await page.eval(`${open}.click()`);
  assert.deepEqual(await page.eval(`[[...${form}.querySelectorAll("input[type=checkbox]")].map(i => i.checked), document.getElementById("ps-starts-pg1").value, document.getElementById("ps-ends-pg1").value, document.getElementById("ps-places-pg1").value]`),
    [[true, false, true, false, false, false, false], "15:00", "16:30", "20"], "starts from the schedule as it is");
  const a11y = []; await axeScan(page, "program schedule", a11y); assert.equal(a11y.length, 0, JSON.stringify(a11y));
  await page.eval(`(() => { const f = ${form}; f.querySelectorAll("input[type=checkbox]")[4].click(); document.getElementById("ps-ends-pg1").value = "17:00"; f.requestSubmit(); })()`);
  await until(`document.body.innerText.includes("More children than that already have a place.")`);
  state.scheduleRefusal = null;
  await page.eval(`${form}.requestSubmit()`);
  await until(`!${form}`);
  const sent = { days: ["mon", "wed", "fri"], startsAt: "15:00", endsAt: "17:00", capacity: 20 };
  assert.deepEqual(state.schedules, [sent, sent]);
  assert.deepEqual(page.errors.filter(e => !/409/.test(String(e))), []);
});

test("OPS-11: a program pick-up names the adult, and refuses what the pass check refuses", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  state.role = "principal";
  for (const [moveCase, shows, release] of [
    ["ok", ["Gran A", "Custody order for Alice A: Fridays only", "I checked the custody order", "matches Gran A"], true],
    ["blocked", ["DO NOT RELEASE", "Send the adult to the office."], false],
    ["forbidden", ["Ask the office to release."], false],
  ]) {
    state.moveCase = moveCase;
    const page = await Page.open(chrome.port); t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
    await page.mainText(); await new Promise(r => setTimeout(r, 800));
    await page.eval(`document.querySelector('[aria-label$="roll: Homework club"]').click()`);
    await new Promise(r => setTimeout(r, 500));
    await page.eval(`(() => { const f = document.querySelector('form[aria-label="Pick-up: Homework club"]'); f.querySelector("input").value = "ABCD1234"; f.requestSubmit(); })()`);
    await new Promise(r => setTimeout(r, 500));
    const text = await page.eval(`document.querySelector('form[aria-label="Pick-up: Homework club"]').innerText`);
    for (const s of shows) assert.ok(text.includes(s), `${moveCase}: missing ${s}: ${text}`);
    const face = await page.eval(`document.querySelector('form[aria-label="Pick-up: Homework club"] img')?.alt || null`);
    assert.equal(face, moveCase === "ok" ? "Gran A in a red hat" : null, `${moveCase}: the adult's photo (PHOTO-01)`);
    // Ben B has no present mark on the roll, so is never offered.
    assert.ok(!text.includes("Ben B"), `${moveCase}: offers a child who isn't here`);
    assert.equal(text.includes("\nRelease"), release, `${moveCase}: release button: ${text}`);
    assert.deepEqual(page.errors.filter(e => !/403/.test(String(e))), [], moveCase);
  }
});

test("HSP-03b: a school administrator sees their school groups and removes the school only after a second press", { skip: !CHROME && !required && "Chrome not installed", timeout: 90000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  state.role = "private_school";
  state.psGroups = { removed: [], people: [] };
  const page = await Page.open(chrome.port); t.after(() => page.close());
  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html` });
  await page.mainText(); await new Promise(r => setTimeout(r, 800));
  const card = () => page.eval(`document.querySelector('section[aria-label="School groups"]').innerText`);
  const text = await card();
  for (const s of ["Northstar · Owner", "Audit Group · Auditor", "Remove this school from Northstar"]) assert.ok(text.includes(s), `missing ${s}: ${text}`);
  assert.ok(!text.includes("school from Audit Group"), "an auditor is offered a change");
  const press = () => page.eval(`[...document.querySelectorAll('section[aria-label="School groups"] button')].find(b => /remove/i.test(b.textContent)).click()`);
  await press(); await new Promise(r => setTimeout(r, 200));
  assert.equal(state.psGroups.removed.length, 0, "one press removed the school");
  await press(); await new Promise(r => setTimeout(r, 500));
  assert.deepEqual(state.psGroups.removed, ["/api/private-school/operators/op1/schools/ps1"]);
  // HSP-03b: an owner manages the group's people; an auditor's group shows none.
  await new Promise(r => setTimeout(r, 500));
  const people = await page.eval(`document.querySelector('section[aria-label="School groups"]').textContent`);
  for (const s of ["Gil Admin", "gil@north.test", "new@north.test"]) assert.ok(people.includes(s), `missing ${s}: ${people}`);
  assert.equal(await page.eval(`document.querySelectorAll('section[aria-label="School groups"] form[aria-label^="Invite"]').length`), 1);
  const click = label => page.eval(`[...document.querySelectorAll('section[aria-label="School groups"] button')].find(b => b.textContent === ${JSON.stringify(label)}).click()`);
  await click("Remove Gil Admin"); await new Promise(r => setTimeout(r, 200));
  assert.deepEqual(state.psGroups.people, [], "one press removed a person");
  await click("Yes, remove Gil Admin"); await new Promise(r => setTimeout(r, 500));
  await click("Cancel invitation for new@north.test"); await new Promise(r => setTimeout(r, 500));
  await page.eval(`(() => { const f = document.querySelector('form[aria-label^="Invite"]'); f.querySelector('input[type=email]').value = "pat@north.test"; f.requestSubmit(); })()`);
  await new Promise(r => setTimeout(r, 600));
  assert.deepEqual(state.psGroups.people, [["DELETE", "/api/private-school/operators/op1/people/m2", ""], ["POST", "/api/private-school/operators/op1/invitations/i1/revoke", {}],
    ["POST", "/api/private-school/operators/op1/invitations", { email: "pat@north.test", role: "group_admin" }]]);
  assert.ok((await page.eval(`document.querySelector('section[aria-label="School groups"] [role="status"]').textContent`)).includes("#/private-school-group-invite/abc"), "the link isn't shown");
  assert.deepEqual(page.errors, []);
});

test("PHOTO-01: a principal sets their school's photo rules, and can't lift the district's", { skip: !CHROME && !required && "Chrome not installed", timeout: 90000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  state.role = "principal";
  state.photo = { puts: [], withdrawn: false };
  const page = await Page.open(chrome.port); t.after(() => page.close());
  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/history` });
  await page.mainText(); await new Promise(r => setTimeout(r, 1200));
  const boxes = await page.eval(`[...document.querySelectorAll('section[aria-label="Student photo rules"] input')].map(i => [i.id, i.checked, i.disabled])`);
  assert.deepEqual(boxes, [["spr-roll", true, false], ["spr-run", true, true], ["spr-pickup", false, false], ["spr-capture", false, false]]);
  await page.eval(`document.getElementById("spr-pickup").click()`); await new Promise(r => setTimeout(r, 500));
  assert.deepEqual(state.photo.puts, [["/api/student-photos/restrictions", { place: "pickup", on: true }]]);
  assert.deepEqual(page.errors, []);
});

test("a principal assigns a school officer to a live alert and that officer answers", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { liveLockdown = false; server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  liveLockdown = true; state.assignment = []; state.assignSent = [];
  const box = `document.querySelector('main [aria-label="Officer assignment"]')`, path = "/api/safety/incidents/inc1/sro-assignment", a11y = [];
  const open = async role => {
    state.role = role;
    const page = await Page.open(chrome.port); t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/safety` });
    const until = async js => { for (let i = 0; i < 80; i++) { if (await page.eval(js)) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(`${role}, never true: ${js}`); };
    return { page, until };
  };
  const lead = await open("principal");
  await lead.until(`${box}?.innerText.includes("No officer is assigned to this alert.")`);
  await axeScan(lead.page, "assign an officer", a11y);
  await lead.page.eval(`${box}.querySelector("select").value = "o2"`);
  await lead.page.eval(`${box}.querySelector("input").value = "North doors"`);
  await lead.page.eval(`${box}.querySelector("form").requestSubmit()`);
  await lead.until(`${box}.innerText.includes("Officer Lee · Assigned · North doors")`);
  assert.deepEqual(state.assignSent, [[path, { sroUserId: "o2", note: "North doors" }]]);

  const vice = await open("vice_principal");
  await vice.until(`${box}?.innerText.includes("Officer Lee · Assigned")`);
  assert.equal(await vice.page.eval(`!!${box}.querySelector("form")`), false, "a vice principal reads it and can't assign");

  const officer = await open("sro");
  await officer.until(`${box}?.innerText.includes("You're assigned to this alert: North doors")`);
  assert.equal(await officer.page.eval(`!!${box}.querySelector("form")`), false);
  await axeScan(officer.page, "an officer's assignment", a11y);
  await officer.page.eval(`[...${box}.querySelectorAll("button")].find(b => b.textContent === "Decline").click()`);
  await officer.until(`${box}.innerText.includes("You declined this assignment") && !${box}.querySelector("button")`);
  assert.deepEqual(state.assignSent[1], [`${path}-response`, { response: "declined" }]);
  assert.equal(a11y.length, 0, JSON.stringify(a11y));
  for (const { page } of [lead, vice, officer]) assert.deepEqual(page.errors, []);
});

test("HSP-01 and HSP-03: an owner and a school administrator change the name, and delete records only with the exact name, a reason and a last yes", { skip: !CHROME && !required && "Chrome not installed", timeout: 150000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  for (const [role, title, saved, id, learner, base] of [
    ["homeschool", "Family details", ["PATCH", "/api/homeschool/family", { name: "Ortiz Home Academy", timeZone: "America/Chicago" }], "l2", "Theo", "homeschool"],
    ["private_school", "School name and time zone", ["PATCH", "/api/private-school/school", { displayName: "Ortiz Home Academy", timeZone: "America/Chicago" }], "pl1", "Ava Lin", "private-school"]
  ]) {
    state.role = role; state.ownWrites = [];
    const page = await Page.open(chrome.port); t.after(() => page.close());
    const until = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(`${role}, never true: ${js}`); };
    const writes = async n => { for (let i = 0; i < 100 && state.ownWrites.length < n; i++) await new Promise(r => setTimeout(r, 100)); assert.equal(state.ownWrites.length, n, role); };
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/` });
    await until(`!!document.getElementById("del-who") && !!document.querySelector('section[aria-label="${title}"]')`);
    const a11y = []; await axeScan(page, `${role}: name and records`, a11y); assert.equal(a11y.length, 0, JSON.stringify(a11y));
    await page.eval(`(() => { const n = document.getElementById("own-name"); n.value = "Ortiz Home Academy"; n.dataset.before = "1"; n.form.requestSubmit(); })()`);
    await writes(1);
    assert.deepEqual(state.ownWrites[0], saved, role);
    // A wrong name, a short reason and Keep them send nothing.
    const fill = async (name, why) => {
      for (const [box, value] of [["del-who", id], ["del-name", name], ["del-why", why]]) await page.eval(`document.getElementById("${box}").value = ${JSON.stringify(value)}`);
      await page.eval(`document.getElementById("del-who").form.requestSubmit()`);
    };
    await until(`document.getElementById("own-name")?.dataset.before === undefined && !!document.getElementById("del-who")`); // redrawn after saving
    await fill("Someone Else", "Moved to a district school");
    await until(`document.querySelector('section[aria-label="Delete a learner\\'s records"] [role="alert"]').textContent.includes("doesn't match")`);
    for (const answer of ["Keep them", "Delete for good"]) {
      await fill(learner, "Moved to a district school");
      await until(`!!document.querySelector("dialog[open]")`);
      assert.equal(state.ownWrites.length, 1, `${role}: sent before the last yes`);
      await page.eval(`[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === "${answer}").click()`);
      await until(`!document.querySelector("dialog[open]")`);
    }
    await writes(2);
    assert.deepEqual(state.ownWrites[1], ["POST", `/api/${base}/learners/${id}/records-delete`, { confirmName: learner, reason: "Moved to a district school" }], role);
    assert.deepEqual(page.errors, [], role);
  }
});

test("a principal revokes an issued credential with a reason, and a short reason or Keep it sends nothing", { skip: !CHROME && !required && "Chrome not installed", timeout: 90000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  state.role = "principal"; state.revokes = [];
  const cred = (id, title, revoked_at = null) => ({ id, title, kind: "course_completion", issued_at: "2026-12-01T12:00:00Z", revoked_at, display_name: "Alice A", student_id: "c1" });
  state.credentials = [cred("cr1", "Completed Math"), cred("cr2", "Completed Art", "2026-12-01T13:00:00Z")];
  const page = await Page.open(chrome.port); t.after(() => page.close());
  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/approvals` });
  const until = async js => { for (let i = 0; i < 80; i++) { if (await page.eval(js)) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(`never true: ${js}`); };
  const buttons = `[...document.querySelectorAll('main button[aria-label^="Revoke "]')]`;
  const answer = async (text, reason) => {
    await page.eval(`${buttons}[0].click()`);
    await until(`!!document.querySelector("dialog[open] textarea")`);
    if (text === "Keep it") await axeScan(page, "revoke a credential", a11y);
    await page.eval(`document.querySelector("dialog[open] textarea").value = ${JSON.stringify(reason)}`);
    await page.eval(`[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === ${JSON.stringify(text)}).click()`);
    await until(`!document.querySelector("dialog[open]")`);
  };
  const a11y = [];
  await until(`${buttons}.length === 1`);
  await axeScan(page, "issued credentials", a11y);
  await answer("Keep it", "Issued to the wrong learner.");
  await answer("Revoke", "Mistake");
  await until(`document.body.innerText.includes("at least 10 characters.")`);
  assert.deepEqual(state.revokes, [], "nothing sent yet");
  await answer("Revoke", "Issued to the wrong learner.");
  await until(`${buttons}.length === 0`);
  assert.deepEqual(state.revokes, [["/api/learning/credentials/cr1/revoke", { reason: "Issued to the wrong learner." }]]);
  assert.equal(a11y.length, 0, JSON.stringify(a11y));
  assert.deepEqual(page.errors, []);
});

test("Christie: a teacher writes a practice skill, and a principal reads, approves and puts away", { skip: !CHROME && !required && "Chrome not installed", timeout: 150000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  const skill = (id, title, school_id = "s1") => ({ id, title, subject: "Math", grade_level: "3", code: `G3.${id}`, sequence: 1, explanation: "Adding puts groups together.", source: null, status: "draft", school_id,
    created_by_name: "Teacher S1", items: [{ seq: 1, prompt: "2 + 2 = ?", answer: "4", hints: ["Count on from 2."] }] });
  const open = async (role, hash) => {
    state.role = role; state.skillWrites = [];
    const page = await Page.open(chrome.port); t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${hash}` });
    return [page, async js => { for (let i = 0; i < 80; i++) { if (await page.eval(js)) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(`${role}, never true: ${js}`); }];
  };
  const scan = async (page, label) => { const a11y = []; await axeScan(page, label, a11y); assert.equal(a11y.length, 0, JSON.stringify(a11y)); };

  state.skills = [skill("k1", "Adding")];
  let [page, until] = await open("teacher", "copilot");
  await until(`!!document.getElementById("cs-title") && document.querySelector('section[aria-label="Practice skills"]').innerText.includes("Waiting for approval")`);
  await page.eval(`(() => {
    const set = (id, v) => { document.getElementById(id).value = v; };
    set("cs-title", "Halves"); set("cs-subject", "Math"); set("cs-grade", "3"); set("cs-code", "G3.HALF"); set("cs-order", "2"); set("cs-explain", "A half is one of two equal parts.");
    [...document.querySelectorAll('form[aria-label="Write a practice skill"] button')].find(b => b.textContent === "Add a problem").click();
    document.querySelectorAll('form[aria-label="Write a practice skill"] fieldset').forEach((f, i) => { const [q, h] = f.querySelectorAll("textarea"); q.value = "Half of " + (4 + i * 2) + "?"; f.querySelector("input").value = String(2 + i); h.value = i ? " " : "Share 4 into two groups.\\n\\nCount one group."; });
  })()`);
  await scan(page, "teacher: practice skills");
  const submit = `document.querySelector('form[aria-label="Write a practice skill"]').requestSubmit()`;
  await page.eval(submit);
  // The second problem's hint is only a space, so nothing is sent and the cursor goes there.
  await until(`document.body.innerText.includes("Problem 2 needs 1 to 6 hints")`);
  assert.deepEqual(state.skillWrites, []);
  await page.eval(`document.activeElement.value = "Share 6 into two groups."`);
  await page.eval(submit);
  for (let i = 0; i < 80 && !state.skillWrites.length; i++) await new Promise(r => setTimeout(r, 100));
  assert.deepEqual(state.skillWrites, [["/api/christie/skills", { title: "Halves", subject: "Math", gradeLevel: "3", code: "G3.HALF", sequence: 2, explanation: "A half is one of two equal parts.", source: null,
    items: [{ prompt: "Half of 4?", answer: "2", hints: ["Share 4 into two groups.", "Count one group."] }, { prompt: "Half of 6?", answer: "3", hints: ["Share 6 into two groups."] }] }]]);
  assert.deepEqual(page.errors, [], "teacher");

  state.skills = [skill("k1", "Adding"), skill("k2", "Taking away"), skill("k3", "District counting", null)];
  state.credentials = []; // answers the rest of the Approvals page
  [page, until] = await open("principal", "approvals");
  const card = `document.querySelector('section[aria-label="Practice skills for Christie"]')`, press = label => page.eval(`document.querySelector('main button[aria-label="${label}"]').click()`);
  await until(`${card}?.innerText.includes("Taking away")`);
  assert.equal(await page.eval(`!!document.querySelector('main button[aria-label="Approve District counting"]')`), false, "a district skill isn't the principal's to approve");
  await page.eval(`${card}.querySelector("details").open = true`);
  assert.match(await page.eval(`${card}.innerText`), /Answer: 4[\s\S]*Count on from 2/, "the leader reads the answers and hints first");
  await scan(page, "principal: practice skills");
  await press("Approve Adding");
  await until(`${card}?.innerText.includes("Approved practice skills (1)")`);
  await press("Put away Taking away");
  await until(`!!document.querySelector("dialog[open]")`);
  assert.equal(state.skillWrites.length, 1, "asks before putting one away");
  await page.eval(`[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === "Put away").click()`);
  await until(`!${card}?.innerText.includes("Taking away")`);
  assert.deepEqual(state.skillWrites.map(w => w[0]), ["/api/christie/skills/k1/approve", "/api/christie/skills/k2/retire"]);
  assert.deepEqual(page.errors, [], "principal");
});

test("library: a pupil and a librarian renew a loan that is on time, and a refusal says why", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  const buttons = `[...document.querySelectorAll('main button[aria-label^="Renew "]')]`;
  for (const role of ["pupil", "librarian"]) {
    state.role = role; state.renewals = []; state.renewRefusal = "item_has_waiting_reservation";
    const page = await Page.open(chrome.port); t.after(() => page.close());
    const until = async js => { for (let i = 0; i < 80; i++) { if (await page.eval(js)) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(`${role}, never true: ${js}`); };
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/library` });
    await until(`(document.querySelector("main")?.innerText || "").includes("Wonder")`);
    assert.deepEqual(await page.eval(`${buttons}.map(b => b.getAttribute("aria-label").split(",")[0])`), ["Renew Holes"], role);
    await page.eval(`${buttons}[0].click()`);
    await until(`document.body.innerText.includes("Someone is waiting for this book")`);
    state.renewRefusal = null;
    await until(`${buttons}[0]?.disabled === false`);
    await page.eval(`${buttons}[0].click()`);
    await until(`document.body.innerText.includes("Renewed. Now due")`);
    assert.deepEqual(state.renewals, ["/api/library/loans/ln1/renew", "/api/library/loans/ln1/renew"], role);
    assert.deepEqual(page.errors.filter(e => !/409/.test(String(e))), [], role);
  }
});

test("a guardian cancels an early dismissal after confirming, and only one that is still open", { skip: !CHROME && !required && "Chrome not installed", timeout: 90000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  state.role = "parent";
  const early = (id, status) => ({ id, status, dismissal_date: "2030-03-04", time: "13:30", reason: "Dentist", adult_name: "Pat Parent" });
  state.earlyDismissals = [early("ed1", "approved"), early("ed2", "declined")];
  const page = await Page.open(chrome.port); t.after(() => page.close());
  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/pickup` });
  await page.mainText();
  const until = async js => { for (let i = 0; i < 50; i++) { if (await page.eval(js)) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(`never true: ${js}`); };
  const buttons = `[...document.querySelectorAll('main button[aria-label^="Cancel early dismissal"]')]`;
  const answer = text => page.eval(`[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === ${JSON.stringify(text)}).click()`);
  await until(`${buttons}.length === 1`);
  await page.eval(`${buttons}[0].click()`);
  await until(`!!document.querySelector("dialog[open]")`);
  await answer("Keep it");
  assert.equal(state.earlyDismissals[0].status, "approved", "keeping it sends nothing");
  await page.eval(`${buttons}[0].click()`);
  await until(`!!document.querySelector("dialog[open]")`);
  await answer("Cancel early dismissal");
  await until(`${buttons}.length === 0 && !document.querySelector("dialog[open]")`);
  assert.deepEqual(state.earlyDismissals.map(e => e.status), ["cancelled", "declined"]);
  assert.deepEqual(page.errors, []);
});

test("well-being: a check-in that couldn't be sent says so and puts 988 on the screen", { skip: !CHROME && !required && "Chrome not installed", timeout: 90000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  state.role = "pupil"; state.checkinFails = true;
  const page = await Page.open(chrome.port); t.after(() => page.close());
  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/checkin` });
  const until = async js => { for (let i = 0; i < 80; i++) { if (await page.eval(js)) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(`never true: ${js}`); };
  await until(`!!document.getElementById("wb-note")`);
  assert.equal(await page.eval(`!!document.querySelector('main a[href="tel:988"]')`), false);
  await page.eval(`(() => { document.querySelectorAll('main [role="radio"]')[1].click(); document.getElementById("wb-note").value = "Bad week"; document.getElementById("wb-note").form.requestSubmit(); })()`);
  await until(`!!document.querySelector('main a[href="tel:988"]') && document.querySelector("main").innerText.includes("nobody at school has seen this")`);
  assert.equal(await page.eval(`document.getElementById("wb-note").value`), "Bad week", "the words stay, to send again");
  const a11y = []; await axeScan(page, "check-in not sent", a11y); assert.equal(a11y.length, 0, JSON.stringify(a11y));
});

test("PHOTO-01: a guardian who withdrew a photo is told so and can show it again", { skip: !CHROME && !required && "Chrome not installed", timeout: 90000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  state.role = "parent";
  state.photo = { puts: [], withdrawn: true };
  const page = await Page.open(chrome.port); t.after(() => page.close());
  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/children` });
  assert.match(await page.mainText(), /./); await new Promise(r => setTimeout(r, 1200));
  const press = await page.eval(`(() => { const b = [...document.querySelectorAll("button")].find(x => /photo to staff again/.test(x.textContent)); b?.click(); return Boolean(b); })()`);
  assert.ok(press, "no restore button");
  await new Promise(r => setTimeout(r, 500));
  assert.equal(state.photo.puts[0]?.[1].withdrawn, false);
});

test("PHOTO-01: an adult adds, confirms and withdraws their own photo on Account", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  const open = async (role, enabled = true, view = "me") => {
    state.role = role;
    state.myPhoto = { enabled, approved: null, pending: null, sent: [] };
    const page = await Page.open(chrome.port); t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${view}` });
    await page.mainText(); await new Promise(r => setTimeout(r, 1200));
    return page;
  };
  const card = 'section[aria-label="Your profile photo"]';
  const press = async (page, text, within = card) => {
    assert.ok(await page.eval(`(() => { const b = [...document.querySelectorAll('${within} button')].find(x => x.textContent.trim() === '${text}'); b?.click(); return Boolean(b); })()`), `no button: ${text}`);
    await new Promise(r => setTimeout(r, 900));
  };
  const page = await open("teacher");
  await page.eval(`(() => { const box = document.querySelector('${card}'); box.querySelector("details").open = true;
    const d = new DataTransfer(); d.items.add(new File(["x"], "me.png", { type: "image/png" })); box.querySelector('input[type="file"]').files = d.files;
    box.querySelector('input[maxlength="300"]').value = "Smiling, short grey hair"; })()`);
  await press(page, "Upload");
  assert.equal(await page.eval(`document.querySelector('${card} img').alt`), "Smiling, short grey hair", "the new photo waits for their own yes");
  const a11y = []; await axeScan(page, "your profile photo", a11y); assert.equal(a11y.length, 0, JSON.stringify(a11y));
  await press(page, "Use this photo");
  await press(page, "Withdraw my photo");
  await press(page, "Withdraw photo", "dialog");
  assert.deepEqual(state.myPhoto.sent, [["profile-photo", "Smiling, short grey hair"], ["decision", "approve"], ["withdraw", undefined]]);
  assert.equal(await page.eval(`Boolean(document.querySelector('${card} img'))`), false);
  assert.deepEqual(page.errors, []);
  // The weekly notice leads to the card, and a family sees who drives their child's bus.
  const parent = await open("parent", true, "alerts");
  await press(parent, "Add your photo", "main");
  assert.equal(await parent.eval(`Boolean(document.querySelector('${card}'))`), true, "the notice opens the card");
  assert.equal(await (await open("parent", true, "arrival")).eval(`document.querySelector("main img.portrait")?.alt`), "Dana in a blue jacket");
  // A pupil has no photo of their own to manage, and nobody has while the district's photos are off.
  for (const [role, enabled] of [["pupil", true], ["teacher", false]]) assert.equal(await (await open(role, enabled)).eval(`Boolean(document.querySelector('${card}'))`), false, `${role}, photos on: ${enabled}`);
});

// LIB-01: the library services with no screen until now. The principal reads the insights and suggestions, approves, declines
// (after a plain confirmation) and moves requests along, asks for books, imports a CSV catalogue after a preview (only known
// columns leave the device; a file with no Title column sends nothing) and sets the borrowing rules, which the desk's checkout
// then starts from. A teacher asks from Staffing and sees only their own requests, with no decisions. A librarian gets the
// insights and the rules, and never asks for requests or imports. The superintendent chooses a school for each write and can
// ask to move copies between two schools. A family and a pupil see none of it and ask for nothing. Passes axe.
test("LIB-01: library management cards open by role and send only what the API takes", { skip: !CHROME && !required && "Chrome not installed", timeout: 180000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); lib01 = false; lib01Policy = null; mockSchool = "s1"; });
  const chrome = await startChrome(t);
  lib01 = true; lib01Sent = []; lib01Trail = []; lib01Policy = null;
  const a11y = [];
  let page;
  const card = label => `document.querySelector(${jsLiteral(`main section[aria-label="${label}"]`)})`;
  const waitFor = async js => { for (let i = 0; i < 100; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
  const open = async (role, tab, want) => {
    state.role = role; mockSchool = ["superintendent", "it_admin"].includes(role) ? null : "s1";
    const p = await Page.open(chrome.port); t.after(() => p.close()); page = p;
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${tab}` });
    await page.mainText();
    return waitFor(`!!${card(want)}`);
  };
  const writes = async n => { for (let i = 0; i < 50 && lib01Sent.length < n; i++) await new Promise(r => setTimeout(r, 100)); return lib01Sent.length; };
  // The requests card redraws after a write: mark its heading, act, wait for the write, then for the new heading.
  const act = async (js, n) => {
    await page.eval(`${card("Library requests")}.querySelector("h3").dataset.stale = "1"`);
    await page.eval(js);
    await writes(n);
    return waitFor(`!!${card("Library requests")}?.querySelector("h3") && !${card("Library requests")}.querySelector("h3").dataset.stale`);
  };
  const click = label => `document.querySelector(${jsLiteral(`main button[aria-label="${label}"]`)}).click()`;
  const set = (id, v) => `{ const el = document.getElementById(${jsLiteral(id)}); el.value = ${jsLiteral(v)}; el.dispatchEvent(new Event("input")); el.dispatchEvent(new Event("change")); }`;
  const submit = id => `document.getElementById(${jsLiteral(id)}).form.querySelector("button[type=submit]").click()`;
  const upload = (name, text) => `{ const dt = new DataTransfer(); dt.items.add(new File([${jsLiteral(text)}], ${jsLiteral(name)}, { type: "text/csv" }));
    const el = document.getElementById("lib-imp-file"); el.files = dt.files; el.dispatchEvent(new Event("change")); }`;
  const has = async (label, words, who) => { const text = await page.eval(`${card(label)}?.innerText || ""`); for (const w of words) assert.ok(text.includes(w), `${who}: "${w}" is missing from ${label}`); return text; };
  const no = async (js, what) => assert.equal(await page.eval(`!!(${js})`), false, what);
  const sent = (i, want, what) => assert.deepEqual(lib01Sent[i], want, what);
  const settle = () => new Promise(r => setTimeout(r, 400));
  const dueIn = days => page.eval(`(() => { const d = new Date(); d.setDate(d.getDate() + ${days}); return document.querySelector('main input[aria-label="Due date"]').value === d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); })()`);

  // The principal: insights, requests, import and the borrowing rules.
  assert.ok(await open("principal", "library", "Library requests"), "principal: no Library requests card on Library");
  for (const label of ["Library insights", "Import a catalogue", "Borrowing rules"]) assert.ok(await waitFor(`!!${card(label)}`), `principal: no ${label} card`);
  await has("Library insights", ["Counts for your school's library.", "120", "Titles", "Overdue loans", "A suggestion to review. Nothing moves until a librarian approves.",
    "Copies another school could share (1)", "Subjects with titles out of stock (1)", "Books to check for replacing (1)"], "principal");
  await no(`${card("Library insights")}.querySelector("table")`, "principal: a one-school district table");
  await has("Library requests", ["Waiting for a decision", "Charlotte's Web · 3", "Note: Class set for Room 12", "Atlas · 1", "You asked", "Approved, still open",
    "Holes · 4", "From Oak to Maple", "Closed requests (1)"], "principal");
  assert.deepEqual(await page.eval(`[...document.getElementById("lib-req-type").options].map(o => o.value)`), ["purchase", "repair", "withdrawal", "review"], "principal: offered a move they can't name the schools for");
  await has("Borrowing rules", ["Not set for this school yet", "Loan length in days (1 to 120)"], "principal");
  assert.equal(await dueIn(14), true, "principal: the checkout doesn't start at the 14-day default");
  await page.eval(`document.querySelectorAll('main details').forEach(d => d.open = true)`);
  await axeScan(page, "principal: library management", a11y);
  await layoutScan(page, "principal: library management", a11y);

  assert.ok(await act(click("Approve: Charlotte's Web"), 1), "principal: no redraw after approving");
  sent(0, { role: "principal", method: "POST", path: "/api/library/requests/rq1/status", status: "approved" }, "approve");
  await no(`document.querySelector('main button[aria-label="Approve: Atlas"], main button[aria-label="Decline: Atlas"]')`, "principal: offered a decision on their own request");
  await page.eval(click("Decline: Charlotte's Web"));
  assert.ok(await waitFor(`!!document.querySelector("dialog[open]")`), "principal: no confirmation before declining");
  await axeScan(page, "principal: decline confirmation", a11y);
  assert.ok(await act(`[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === "Decline").click()`, 2), "principal: no redraw after declining");
  sent(1, { role: "principal", method: "POST", path: "/api/library/requests/rq1/status", status: "declined" }, "decline");
  assert.ok(await act(click("Mark on the way: Holes"), 3), "principal: no redraw after marking on the way");
  sent(2, { role: "principal", method: "POST", path: "/api/library/requests/rq3/status", status: "in_transit" }, "on the way");
  await page.eval(`${set("lib-req-title", "Wonder")} ${set("lib-req-qty", "0")} ${submit("lib-req-title")}`);
  assert.ok(await waitFor(`(${card("Library requests")}.querySelector("[role=alert]")?.innerText || "").startsWith("The quantity must be")`), "principal: a quantity of 0 isn't explained");
  await settle();
  assert.equal(lib01Sent.length, 3, "principal: a quantity of 0 was sent");
  await page.eval(`${set("lib-req-title", "Refused book")} ${set("lib-req-qty", "1")} ${submit("lib-req-title")}`);
  assert.ok(await waitFor(`(${card("Library requests")}.querySelector("[role=alert]")?.innerText || "").startsWith("Say what's needed")`), "principal: the API's refusal isn't in plain words");
  sent(3, { role: "principal", method: "POST", path: "/api/library/requests", requestType: "purchase", title: "Refused book", quantity: 1 }, "refused request");
  assert.ok(await act(`${set("lib-req-type", "repair")} ${set("lib-req-title", " Wonder ")} ${set("lib-req-qty", "2")} ${set("lib-req-note", "  ")} ${submit("lib-req-title")}`, 5), "principal: no redraw after asking");
  sent(4, { role: "principal", method: "POST", path: "/api/library/requests", requestType: "repair", title: "Wonder", quantity: 2 }, "ask, no empty note");

  // Import: a file with no Title column sends nothing; a good one previews, then sends only the known columns.
  await page.eval(upload("bad.csv", "Name,Author\nHoles,Louis Sachar\n"));
  assert.ok(await waitFor(`(${card("Import a catalogue")}.querySelector("[role=alert]")?.innerText || "").includes("Title column")`), "principal: a file with no Title column isn't explained");
  await page.eval(submit("lib-imp-file")); await settle();
  assert.equal(lib01Sent.length, 5, "principal: a file with no Title column was sent");
  await page.eval(upload("maple-shelf.csv", 'Title,Author,ISBN,Barcode,Copies,Borrower notes\r\n"Holes, Deluxe",Louis Sachar,9780440414803,39001,2,"Alice ""A"" has it"\r\n,No title,,,1,x\r\nWonder,R. J. Palacio,,39002,,\r\n'));
  assert.ok(await waitFor(`!!${card("Import a catalogue")}.querySelector("table")`), "principal: no preview");
  await has("Import a catalogue", ["3 books in the file. 1 without a usable title will be skipped.", "Holes, Deluxe", "No title: skipped", "Import 3 books"], "principal preview");
  assert.equal(await page.eval(`document.getElementById("lib-imp-source").value`), "maple-shelf", "principal: the source isn't named after the file");
  assert.deepEqual(await page.eval(`[...${card("Import a catalogue")}.querySelectorAll("thead th")].map(x => x.scope + ":" + x.textContent)`), ["col:Title", "col:Author", "col:ISBN", "col:Barcode", "col:Copies"], "principal: preview headers");
  await axeScan(page, "principal: catalogue preview", a11y);
  await page.eval(submit("lib-imp-file"));
  assert.ok(await waitFor(`(${card("Import a catalogue")}.querySelector("[role=status]")?.innerText || "").startsWith("Imported from maple-shelf: 2 books added or updated, 1 skipped")`), "principal: no import result");
  sent(5, { role: "principal", method: "POST", path: "/api/library/catalogues/import", sourceName: "maple-shelf", sourceType: "csv", records: [
    { title: "Holes, Deluxe", creator: "Louis Sachar", isbn: "9780440414803", barcode: "39001", copyCount: "2" }, { creator: "No title", copyCount: "1" },
    { title: "Wonder", creator: "R. J. Palacio", barcode: "39002" }] }, "import sends known columns only");

  // The borrowing rules: out of range is explained and not sent; a save is, and the checkout then starts from it.
  await page.eval(`${set("lib-pol-loanDays", "0")} ${submit("lib-pol-loanDays")}`);
  assert.ok(await waitFor(`(${card("Borrowing rules")}.querySelector("[role=alert]")?.innerText || "").startsWith("Loan length in days must be a whole number from 1 to 120.")`), "principal: a loan of 0 days isn't explained");
  await settle();
  assert.equal(lib01Sent.length, 6, "principal: a loan of 0 days was sent");
  await page.eval(`${set("lib-pol-loanDays", "21")} ${submit("lib-pol-loanDays")}`);
  await writes(7);
  sent(6, { role: "principal", method: "PUT", path: "/api/library/policy", loanDays: 21, maxRenewals: 2, renewalDays: 14, overdueGraceDays: 0 }, "rules");
  assert.ok(await waitFor(`!(${card("Borrowing rules")}.innerText.includes("Not set for this school yet"))`), "principal: the saved rules aren't shown");
  assert.deepEqual(page.errors, [], "principal");
  assert.ok(await open("principal", "library", "Borrowing rules"));
  assert.ok(await waitFor(`!!document.querySelector('main input[aria-label="Due date"]')`));
  assert.equal(await dueIn(21), true, "principal: the checkout doesn't start from the school's loan length");
  // A suggested move becomes a request for one copy, after a confirmation.
  assert.ok(await waitFor(`!!document.querySelector('main button[aria-label="Ask to move a copy: Holes"]')`), "principal: no way to ask for a suggested move");
  await page.eval(click("Ask to move a copy: Holes"));
  assert.ok(await waitFor(`!!document.querySelector("dialog[open]")`), "principal: no confirmation before asking for a move");
  await axeScan(page, "principal: move confirmation", a11y);
  await page.eval(`[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === "Send request").click()`);
  await writes(8);
  sent(7, { role: "principal", method: "POST", path: "/api/library/requests", requestType: "transfer", title: "Holes", quantity: 1, schoolId: "s1", fromSchoolId: "s2", toSchoolId: "s1" }, "move from a suggestion");
  lib01Policy = null;

  // A teacher asks from Staffing and sees only their own requests; no decisions, import or rules.
  assert.ok(await open("teacher", "staffing", "Library requests"), "teacher: no Library requests card on Staffing");
  await has("Library requests", ["Your requests", "Atlas · 1", "Waiting for a decision", "Old encyclopedia · 1", "Declined"], "teacher");
  const tText = await page.eval(`${card("Library requests")}.innerText`);
  assert.doesNotMatch(tText, /Charlotte's Web|Holes/, "teacher: sees other people's requests");
  await no(`document.querySelector('main button[aria-label^="Approve"], main button[aria-label^="Decline"], main button[aria-label^="Mark"], #lib-imp-file, #lib-pol-loanDays')`, "teacher: sees a manager's controls");
  await axeScan(page, "teacher: library requests", a11y);
  assert.ok(await act(`${set("lib-req-type", "purchase")} ${set("lib-req-title", "Holes")} ${set("lib-req-qty", "25")} ${set("lib-req-note", "For the class read")} ${submit("lib-req-title")}`, 9), "teacher: no redraw after asking");
  sent(8, { role: "teacher", method: "POST", path: "/api/library/requests", requestType: "purchase", title: "Holes", quantity: 25, note: "For the class read" }, "teacher asks");
  assert.deepEqual(lib01Trail.filter(x => x.startsWith("teacher ") && !/ \/api\/library\/requests$/.test(x)), [], "teacher: asked for intelligence, rules or import");
  assert.deepEqual(page.errors, [], "teacher");

  // A librarian: insights, rules, and their school's requests to decide; no request form, import or suggested move.
  assert.ok(await open("librarian", "library", "Library requests"), "librarian: no Library requests card");
  for (const label of ["Library insights", "Borrowing rules"]) assert.ok(await waitFor(`!!${card(label)}`), `librarian: no ${label} card`);
  await has("Library requests", ["Waiting for a decision", "Charlotte's Web · 3", "Approved, still open", "Holes · 4"], "librarian");
  await no(`document.getElementById("lib-req-title") || ${card("Import a catalogue")} || document.querySelector('main button[aria-label^="Ask to move"], main button[aria-label="Approve: Atlas"]')`,
    "librarian: sees a request form, import, a suggested move or a decision on their own request");
  await axeScan(page, "librarian: library management", a11y);
  assert.ok(await act(click("Approve: Charlotte's Web"), 10), "librarian: no redraw after approving");
  sent(9, { role: "librarian", method: "POST", path: "/api/library/requests/rq1/status", status: "approved" }, "librarian approves");
  assert.deepEqual(lib01Trail.filter(x => /^librarian .*catalogues/.test(x)), [], "librarian: asked for import");
  assert.deepEqual(page.errors, [], "librarian");

  // The superintendent chooses a school for each write and can ask to move copies between two schools.
  assert.ok(await open("superintendent", "library", "Library requests"), "superintendent: no Library requests card");
  await has("Library requests", ["Waiting across the district", "Oak shelf book · 2", "Oak"], "superintendent");
  await has("Library insights", ["Counts across the district's libraries."], "superintendent");
  assert.deepEqual(await page.eval(`[...${card("Library insights")}.querySelectorAll("thead th")].map(x => x.textContent)`), ["School", "Titles", "Copies", "On the shelf"], "superintendent: school table headers");
  await has("Borrowing rules", ["Choose a school to see and set its borrowing rules."], "superintendent");
  await page.eval(set("lib-pol-school", "s2"));
  assert.ok(await waitFor(`!!document.getElementById("lib-pol-loanDays")`), "superintendent: the chosen school's rules didn't load");
  assert.ok(lib01Trail.includes("superintendent GET /api/library/policy?schoolId=s2"), "superintendent: the rules weren't read for the chosen school");
  await page.eval(`${set("lib-pol-maxRenewals", "3")} ${submit("lib-pol-loanDays")}`);
  await writes(11);
  sent(10, { role: "superintendent", method: "PUT", path: "/api/library/policy", loanDays: 14, maxRenewals: 3, renewalDays: 14, overdueGraceDays: 0, schoolId: "s2" }, "district rules");
  await page.eval(`${set("lib-req-type", "transfer")} ${set("lib-req-title", "Holes")} ${set("lib-req-qty", "2")} ${set("lib-req-from", "s1")} ${set("lib-req-to", "s1")} ${submit("lib-req-title")}`);
  assert.ok(await waitFor(`(${card("Library requests")}.querySelector("[role=alert]")?.innerText || "").startsWith("Choose two different schools")`), "superintendent: a move within one school isn't explained");
  await settle();
  assert.equal(lib01Sent.length, 11, "superintendent: a move within one school was sent");
  await axeScan(page, "superintendent: library management", a11y);
  assert.ok(await act(`${set("lib-req-from", "s2")} ${submit("lib-req-title")}`, 12), "superintendent: no redraw after asking for a move");
  sent(11, { role: "superintendent", method: "POST", path: "/api/library/requests", requestType: "transfer", title: "Holes", quantity: 2, schoolId: "s1", fromSchoolId: "s2", toSchoolId: "s1" }, "move");
  await page.eval(upload("oak.csv", "Title\nOak tales\n"));
  assert.ok(await waitFor(`!!${card("Import a catalogue")}.querySelector("table")`), "superintendent: no preview");
  await page.eval(submit("lib-imp-file"));
  assert.ok(await waitFor(`(${card("Import a catalogue")}.querySelector("[role=alert]")?.innerText || "").startsWith("Choose the school")`), "superintendent: no school chosen isn't explained");
  await settle();
  assert.equal(lib01Sent.length, 12, "superintendent: an import with no school was sent");
  await page.eval(`${set("lib-imp-school", "s2")} ${submit("lib-imp-file")}`);
  await writes(13);
  sent(12, { role: "superintendent", method: "POST", path: "/api/library/catalogues/import", sourceName: "oak", sourceType: "csv", records: [{ title: "Oak tales" }], schoolId: "s2" }, "district import");
  assert.deepEqual(page.errors, [], "superintendent");

  // Negative: a family and a pupil see none of it and ask for nothing.
  for (const role of ["parent", "pupil"]) {
    state.role = role; mockSchool = "s1";
    const p = await Page.open(chrome.port); t.after(() => p.close()); page = p;
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/library` });
    await page.mainText(); await settle();
    await no(`${card("Library requests")} || ${card("Library insights")} || ${card("Import a catalogue")} || ${card("Borrowing rules")}`, `${role}: sees a library management card`);
    assert.deepEqual(lib01Trail.filter(x => x.startsWith(`${role} `)), [], `${role}: asked for library management`);
  }
  assert.equal(lib01Sent.length, 13, "writes");
  assert.deepEqual(a11y.map(v => `${v.screen}: ${v.id} (${v.impact}) ${v.help} :: ${v.nodes.join(" | ")}`), []);
});

test("FIN-02: budget detail names the school and shows the right actions by role", { skip: !CHROME && !required && "Chrome not installed" }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); withSchools = false; mockSchool = "s1"; });
  const chrome = await startChrome(t);
  withSchools = true;
  const until = async (page, js, n = 60) => {
    for (let i = 0; i < n; i++) { if (await page.eval(js)) return true; await new Promise(r => setTimeout(r, 100)); }
    return false;
  };
  const open = async role => {
    state.role = role;
    mockSchool = role === "superintendent" ? null : "s1";
    const page = await Page.open(chrome.port);
    t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/budgets` });
    assert.ok(await until(page, `document.getElementById("main")?.innerText?.includes("2026-27")`), `${role}: the budget list did not load`);
    await page.eval(`[...document.querySelectorAll("#main button")].find(b => b.textContent === "View").click()`);
    assert.ok(await until(page, `document.getElementById("main")?.innerText?.includes("Budget lines")`), `${role}: the budget detail did not load`);
    return { page, text: () => page.eval(`document.getElementById("main").innerText`) };
  };
  const a11y = [];

  const principal = await open("principal");
  assert.deepEqual(principal.page.errors, []);
  let text = await principal.text();
  assert.match(text, /Budget 2026-27/);
  assert.doesNotMatch(text, /Budget 2026-27 ·/, "a school leader sees no district school label");
  assert.match(text, /Supplies.*Paper and pencils.*\$1000\.00.*\$400\.00.*\$600\.00/s, "line, committed and remaining amounts");
  assert.match(text, /Add a line/);
  assert.doesNotMatch(text, /Approve budget|Return for changes/, "only the district approver decides");
  assert.equal(await principal.page.eval(`[...document.querySelectorAll("#main button")].some(b => b.textContent === "Edit")`), true);
  await principal.page.eval(`[...document.querySelectorAll("#main button")].find(b => b.textContent === "Edit").click()`);
  assert.ok(await until(principal.page, `document.getElementById("main")?.innerText?.includes("Save line")`), "the principal can edit a line in a draft");
  await axeScan(principal.page, "principal budget detail", a11y);

  const supt = await open("superintendent");
  assert.deepEqual(supt.page.errors, []);
  text = await supt.text();
  assert.match(text, /Budget 2026-27 · Maple/, "the district view names the school");
  assert.match(text, /Supplies.*Paper and pencils.*\$1000\.00/s);
  assert.match(text, /Approve budget/);
  assert.match(text, /Return for changes/);
  assert.doesNotMatch(text, /Add a line|Submit budget|Save line/, "the district approver does not build or submit the school's budget");
  await axeScan(supt.page, "superintendent budget detail", a11y);

  // OPS-15: the district report for the year in the filter shows budget against spending.
  await supt.page.eval(`(() => { const i = document.getElementById("budget-year"); i.value = "2026-27"; i.form.requestSubmit(); })()`);
  assert.ok(await until(supt.page, `document.getElementById("main")?.innerText?.includes("Budget check")`), "the district report did not load");
  text = await supt.text();
  assert.match(text, /Maple.*\$1250\.00.*\$1300\.00.*\$900\.00.*-\$50\.00.*104%.*Over budget by \$50\.00/s, "Maple is flagged over budget");
  assert.match(text, /Oak.*\$500\.00.*\$100\.00.*20%.*Within budget/s);
  assert.match(text, /District total.*80%.*Within budget/s);
  assert.match(text, /1 school is over budget\./);
  await axeScan(supt.page, "superintendent district report", a11y);

  assert.deepEqual(a11y.map(v => `${v.screen}: ${v.id} (${v.impact}) ${v.help} :: ${v.nodes.join(" | ")}`), [], "accessibility violations on the budget detail");
});

test("Lesson Studio opens from teacher Courses and keeps the key out of the student handout", { skip: !CHROME && !required && "Chrome not installed", timeout: 30000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  const origin = `http://127.0.0.1:${port}`;
  const coursePath = "/app/index.html#/courses";
  const studioPath = "/api/learning/lesson-studio";
  state.role = "pupil";
  const pupil = await Page.open(chrome.port);
  t.after(() => pupil.close());
  await pupil.send("Page.navigate", { url: origin + coursePath });
  assert.match(await pupil.mainText(), /My courses/);
  assert.equal(await pupil.eval(`Boolean(document.querySelector('a[href="${studioPath}"]'))`), false);
  state.role = "teacher";
  const page = await Page.open(chrome.port);
  t.after(() => page.close());
  await page.send("Page.navigate", { url: origin + coursePath });
  assert.match(await page.mainText(), /Lesson Studio/);
  await page.eval(`document.querySelector('a[href="${studioPath}"]').click()`);
  await page.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 800, deviceScaleFactor: 1, mobile: true });
  for (let i = 0; i < 100 && !await page.eval("Boolean(document.querySelector('#catalog button'))"); i++) await new Promise(r => setTimeout(r, 50));
  assert.equal(await page.eval("location.pathname"), studioPath);
  assert.equal(await page.eval("document.documentElement.scrollWidth"), 320);
  const a11y = [];
  await axeScan(page, "Lesson Studio editor", a11y);
  assert.equal(await page.eval(`(() => {
    const q = s => document.querySelector(s);
    window.confirm = () => { throw new Error('Native confirm is not allowed'); };
    q('#editor [name=title]').value = 'Checkpoint lesson';
    q('[name=student]').value = 'Synthetic teacher directions';
    q('[name=key]').value = 'Private checkpoint key';
    if (!q('#editor').checkValidity()) throw new Error('Checkpoint fixture is invalid');
    q('#save').click();
    if (!q('#saved button')) throw new Error('Checkpoint creation failed: ' + q('#feedback').textContent);
    q('#editor [name=title]').value = 'Working lesson';
    q('#fresh').focus();
    q('#fresh').click();
    return q('#draftReview').open &&
      document.activeElement === q('#cancelDraftChange') &&
      q('#editor [name=title]').value === 'Working lesson';
  })()`), true);
  await axeScan(page, "Lesson Studio draft confirmation", a11y);
  assert.equal(await page.eval("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), true);
  await page.send("Input.dispatchKeyEvent", {type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27});
  await page.send("Input.dispatchKeyEvent", {type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27});
  for (let i = 0; i < 50 && await page.eval("document.querySelector('#draftReview').open"); i++) await new Promise(r => setTimeout(r, 20));
  assert.equal(await page.eval("document.querySelector('#draftReview').open"), false, "Escape closes the confirmation");
  assert.equal(await page.eval(`(() => {
    const q = s => document.querySelector(s);
    if (document.activeElement !== q('#fresh') || q('#editor [name=title]').value !== 'Working lesson') return false;
    q('#saved button').click();
    q('#cancelDraftChange').click();
    if (q('#editor [name=title]').value !== 'Working lesson' || document.activeElement !== q('#saved button')) return false;
    q('#fresh').click();
    q('#editor [name=title]').value = 'Newer working lesson';
    q('#applyDraftChange').click();
    if (q('#editor [name=title]').value !== 'Newer working lesson' || !q('#feedback').textContent.includes('changed')) return false;
    q('#fresh').click();
    q('#applyDraftChange').click();
    if (q('#editor [name=title]').value || q('[name=key]').value || !q('#saved button') ||
        document.activeElement !== q('#draft-title')) return false;
    q('#saved button').click();
    q('#applyDraftChange').click();
    if (q('#editor [name=title]').value !== 'Checkpoint lesson' || q('[name=key]').value !== 'Private checkpoint key') return false;
    q('#fresh').click();
    window.dispatchEvent(new Event('pagehide'));
    return !q('#draftReview').open && !q('#editor [name=title]').value && !q('[name=key]').value && !q('#saved button');
  })()`), true);
  const out = await page.eval(`(async () => {
    document.querySelector('#catalog button').click();
    document.querySelector('#example').click();
    document.querySelector('[name=key]').value = 'TEACHER ONLY ANSWER';
    const choose = (id, choice) => {
      const field = document.querySelector('#activity');
      field.value = id;
      field.dispatchEvent(new Event('change'));
      document.querySelector('#activityChoice').value = choice;
    };
    const note = document.querySelector('#attached input');
    note.value = 'Page 2';
    note.dispatchEvent(new Event('input'));
    choose('fractions', 'thirds');
    document.querySelector('#save').click();
    document.querySelector('#showPreview').click();
    const check = label => Array.from(document.querySelectorAll('#handout button')).find(b => b.textContent === label);
    for (let i = 0; i < 4; i++) check('Shade one piece').click();
    check('Check shaded length').click();
    const preview = document.querySelector('#handout').textContent;
    const open = !document.querySelector('#preview').hidden;
    let exported;
    URL.createObjectURL = b => { exported = b; return "blob:" + location.origin + "/test"; };
    HTMLAnchorElement.prototype.click = function () {};
    document.querySelector('#exportStudent').click();
    const handout = await exported.text();
    document.querySelector('#back').click();
    choose('sound', 'high');
    document.querySelector('#showPreview').click();
    const audio = document.querySelector('#handout').textContent;
    document.querySelector('#back').click();
    choose('seasons', 'june');
    document.querySelector('#showPreview').click();
    const orbit = document.querySelector('#handout select');
    orbit.value = 'december';
    orbit.dispatchEvent(new Event('change'));
    const winter = document.querySelector('#handout').textContent;
    return { preview, handout, open, audio, winter };
  })()`);
  assert.equal(out.open, true);
  assert.match(out.preview, /When both gifts surprise us/);
  assert.doesNotMatch(out.preview, /TEACHER ONLY ANSWER/);
  assert.match(out.handout, /https:\/\/www\.gutenberg\.org\/ebooks\/7256/);
  assert.doesNotMatch(out.handout, /TEACHER ONLY ANSWER/);
  assert.match(out.preview, /Same length/);
  assert.match(out.handout, /On paper: Draw and shade 2\/3 and 4\/6/);
  assert.match(out.handout, /Page 2/);
  assert.match(out.audio, /1760 Hz/);
  assert.match(out.winter, /Southern Hemisphere tilts toward the Sun/);
  for (const width of [320, 390, 1280]) {
    await page.send("Emulation.setDeviceMetricsOverride", {width, height: 800, deviceScaleFactor: 1, mobile: width < 768});
    assert.equal(await page.eval("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), true, `student preview reflows at ${width}px`);
  }
  await axeScan(page, "Lesson Studio seasons preview", a11y);
  assert.deepEqual([...a11y], []);
  const focus = [];
  await focusScan(page, "Lesson Studio seasons preview", focus);
  assert.deepEqual(focus, []);
  await page.send("Emulation.setEmulatedMedia", {media: "print"});
  assert.equal(await page.eval("getComputedStyle(document.querySelector('.activity-model')).display"), "none");
  assert.match(await page.eval("document.querySelector('#handout').innerText"), /On paper: Sketch the June and December positions/);
  await page.send("Emulation.setEmulatedMedia", {media: ""});
  await page.eval(`(() => {
    document.querySelector('#back').click();
    const activity = document.querySelector('#activity');
    activity.value = 'sound';
    activity.dispatchEvent(new Event('change'));
    document.querySelector('#showPreview').click();
  })()`);
  await page.send("Runtime.evaluate", {expression: "document.querySelector('#handout button').click()", userGesture: true});
  for (let at = 0; at < 30 && !await page.eval("/^(Playing|Audio unavailable)/.test(document.querySelector('#handout [role=status]').textContent)"); at++) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.match(await page.eval("document.querySelector('#handout [role=status]').textContent"), /Playing simple tone|Audio unavailable/);
  assert.equal(await page.eval(`(() => {
    document.querySelector('#back').click();
    document.querySelector('#saved button').click();
    document.querySelector('#applyDraftChange').click();
    const restored = document.querySelector('#activity').value === 'fractions' &&
      document.querySelector('#activityChoice').value === 'thirds';
    window.dispatchEvent(new Event('pagehide'));
    return restored && !document.querySelector('#activity').value && !document.querySelector('[name=key]').value && !document.querySelector('#saved button');
  })()`), true);
  await page.send("Emulation.setEmulatedMedia", {features: [{name: "prefers-reduced-motion", value: "reduce"}]});
  const external = [];
  await page.send("Network.enable");
  page.ws.addEventListener("message", ({data}) => {
    const event = JSON.parse(data);
    if (event.method !== "Network.requestWillBeSent") return;
    const url = new URL(event.params.request.url);
    if (url.protocol !== "data:" && url.origin !== origin) external.push(url.origin);
  });
  const media = await page.eval(`(async () => {
    const select = (id, choice) => {
      const activity = document.querySelector('#activity');
      activity.value = id;
      activity.dispatchEvent(new Event('change'));
      document.querySelector('#activityChoice').value = choice;
      document.querySelector('#editor [name=title]').value = 'Offline media';
      document.querySelector('[name=student]').value = 'Compare the examples.';
      document.querySelector('#showPreview').click();
    };
    const open = async (type) => {
      const panel = document.querySelector('.lesson-media');
      const players = [...panel.querySelectorAll(type)];
      const idle = !panel.open && players.every(p => !p.hasAttribute('src') && !p.autoplay);
      panel.querySelector('summary').click();
      await new Promise(resolve => setTimeout(resolve, 60));
      const metadata = await Promise.all(players.map(p => new Promise(resolve => {
        p.addEventListener('loadedmetadata', () => resolve(p.duration), {once: true});
        p.addEventListener('error', () => resolve(-1), {once: true});
        p.load();
        setTimeout(() => resolve(-2), 3500);
      })));
      return {idle, metadata, sameOrigin: players.every(p => new URL(p.src).origin === location.origin), text: panel.textContent};
    };
    select('fractions','halves');
    const video = await open('video');
    document.querySelector('#back').click();
    select('sound','high');
    const audio = await open('audio');
    for (const player of document.querySelectorAll('.lesson-media audio')) player.dispatchEvent(new Event('error'));
    const fallback = document.querySelector('.lesson-media [role=status]').textContent;
    document.querySelector('#back').click();
    select('fractions','thirds');
    const unmatched = !document.querySelector('.lesson-media');
    document.querySelector('#back').click();
    select('fractions','quarters');
    const sample = await open('video');
    const player = document.querySelector('.lesson-media video');
    const images = [...document.querySelectorAll('.lesson-stills img')];
    await Promise.all(images.map(img => img.decode()));
    return {video, audio, fallback, unmatched, sample, controls: player.controls && player.paused,
      stills: images.length, first: !!document.querySelector('.lesson-stills + .lesson-media')};
  })()`);
  assert.ok(media.video.idle && media.video.sameOrigin);
  assert.ok(media.video.metadata[0] > 8 && media.video.metadata[0] < 15, JSON.stringify(media.video));
  assert.match(media.video.text, /The shaded ends line up/);
  assert.ok(media.audio.idle && media.audio.sameOrigin);
  assert.deepEqual(media.audio.metadata, [1, 1]);
  assert.match(media.audio.text, /1760 Hz: 12.5%/);
  assert.match(media.fallback, /Media unavailable/);
  assert.ok(media.unmatched);
  assert.ok(media.sample.idle && media.sample.sameOrigin && media.controls && media.first);
  assert.deepEqual(media.sample.metadata, [11]);
  assert.match(media.sample.text, /Silent, no audio track/);
  assert.equal(media.stills, 2);
  assert.deepEqual(await page.eval(`(async () => {
    const video = document.querySelector('.lesson-media video');
    await video.play();
    video.pause();
    return [...video.querySelector('track[kind=captions]').track.cues].map(c => [c.startTime, c.endTime]);
  })()`), [[0, 5], [5, 11]]);
  for (const width of [320, 390, 1280]) {
    await page.send("Emulation.setDeviceMetricsOverride", {width, height: 800, deviceScaleFactor: 1, mobile: width < 768});
    assert.ok(await page.eval("document.documentElement.scrollWidth <= document.documentElement.clientWidth"));
    await axeScan(page, "Silent fractions " + width, a11y);
  }
  assert.deepEqual([...a11y], []);
  await page.send("Emulation.setEmulatedMedia", { features: [
    {name: "forced-colors", value: "active"}, {name: "prefers-color-scheme", value: "dark"},
    {name: "prefers-reduced-motion", value: "reduce"}
  ] });
  await focusScan(page, "Silent fractions", focus);
  assert.deepEqual(focus, []);
  await page.send("Emulation.setEmulatedMedia", {media: "print"});
  const printed = await page.eval("document.querySelector('#handout').innerText");
  assert.match(printed, /3\/4 equals 6\/8/);
  assert.match(printed, /Caption: Six eighths cover the same length/);
  assert.doesNotMatch(printed, /Optional animation/);
  assert.deepEqual(external, []);
  assert.deepEqual(page.errors, []);
});

test("Lesson Studio has reviewed link-only starters across additional subjects and programming languages", { skip: !CHROME && !required && "Chrome not installed", timeout: 60000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  state.role = "teacher";
  const page = await Page.open(chrome.port);
  t.after(() => page.close());
  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/courses` });
  assert.match(await page.mainText(), /Lesson Studio/);
  await page.eval("document.querySelector('a[href=\"/api/learning/lesson-studio\"]').click()");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 800, deviceScaleFactor: 1, mobile: true });
  for (let i = 0; i < 100 && !await page.eval("Boolean(document.querySelector('#catalog button'))"); i++) await new Promise(r => setTimeout(r, 50));
  assert.equal(await page.eval("document.querySelectorAll('#catalog li').length"), 30);
  const expected = [{"subject":"World languages","title":"Diccionario de la lengua española","url":"https://dle.rae.es/","sampleTitle":"One word, two meanings"},{"subject":"Computer science","title":"Computer Science Fundamentals","url":"https://code.org/en-US/curriculum/computer-science-fundamentals","sampleTitle":"Give a robot clear instructions"},{"subject":"Music","title":"National Jukebox: popular music","url":"https://citizen-dj.labs.loc.gov/loc-jukebox-popular/use/","sampleTitle":"Hear a pattern repeat"},{"subject":"Physical education","title":"Classroom Physical Activity","url":"https://www.cdc.gov/physical-activity-education/physical-activity-plan/classroom-physical-activity.html","sampleTitle":"Design a movement break for everyone"},{"subject":"Health","title":"Evaluating Health Information","url":"https://medlineplus.gov/evaluatinghealthinformation.html","sampleTitle":"Check a health claim before sharing"},{"subject":"Career and technical education","title":"Occupational Outlook Handbook","url":"https://www.bls.gov/ooh/","sampleTitle":"Compare two career pathways"}];
  expected.push(...[{"subject": "Computer science", "title": "30 Days of Python", "url": "https://github.com/Asabeneh/30-Days-Of-Python", "sampleTitle": "Count items with Python"}, {"subject": "Computer science", "title": "Exercism Python", "url": "https://github.com/exercism/python", "sampleTitle": "Test a school-supply function"}, {"subject": "Career and technical education", "title": "Python Mini Projects", "url": "https://github.com/Python-World/python-mini-projects", "sampleTitle": "Build a tiny inventory report"}, {"subject": "Computer science", "title": "Introduction to Large Language Models", "url": "https://developers.google.com/machine-learning/crash-course/llm/index", "sampleTitle": "Check a model's answer"}, {"subject": "Career and technical education", "title": "Building effective AI agents", "url": "https://www.anthropic.com/research/building-effective-agents", "sampleTitle": "Design a supervised agent"}, {"subject": "World languages", "title": "Readlang features", "url": "https://readlang.com/features", "sampleTitle": "Read, infer and review words"}, {"subject": "Visual arts", "title": "Design Guide for Printify's Product Creator", "url": "https://printify.com/guide/design-guide/", "sampleTitle": "Design a school-spirit print proof"}]);
  expected.push(...[{"subject": "Computer science", "title": "JavaScript: Loops and iteration", "url": "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Loops_and_iteration", "sampleTitle": "JavaScript: Count the red tiles"}, {"subject": "Computer science", "title": "Java Language Basics", "url": "https://dev.java/learn/language-basics/", "sampleTitle": "Java: Classify a model garden"}, {"subject": "Computer science", "title": "C#: Iteration statements", "url": "https://learn.microsoft.com/en-us/dotnet/csharp/fundamentals/statements/iteration", "sampleTitle": "C#: Sum the puzzle pieces"}, {"subject": "Computer science", "title": "C++: for statement", "url": "https://learn.microsoft.com/en-us/cpp/cpp/for-statement-cpp", "sampleTitle": "C++: Count model bridge sections"}, {"subject": "Computer science", "title": "Rust: Variables and Mutability", "url": "https://doc.rust-lang.org/stable/book/ch03-01-variables-and-mutability.html", "sampleTitle": "Rust: Keep the target, update the score"}, {"subject": "Computer science", "title": "A Tour of Go: Flow control", "url": "https://go.dev/tour/flowcontrol", "sampleTitle": "Go: Pack pretend kits"}, {"subject": "Computer science", "title": "Dart: Loops", "url": "https://dart.dev/language/loops", "sampleTitle": "Dart: Count complete tasks"}, {"subject": "Computer science", "title": "Swift: Control Flow", "url": "https://docs.swift.org/swift-book/LanguageGuide/ControlFlow.html", "sampleTitle": "Swift: Number the exhibit panels"}, {"subject": "Computer science", "title": "Kotlin: Conditions and loops", "url": "https://kotlinlang.org/docs/control-flow.html", "sampleTitle": "Kotlin: Label a pretend book box"}, {"subject": "Computer science", "title": "SQL: Querying a Table", "url": "https://www.postgresql.org/docs/current/tutorial-select.html", "sampleTitle": "SQL: Filter a fictional supply table"}]);
  expected.push({ subject: "Mathematics", title: "Single Variable Calculus",
    url: "https://ocw.mit.edu/courses/18-01sc-single-variable-calculus-fall-2010/", sampleTitle: "How fast does a square grow?" });
  expected.push({subject: "Career and technical education", title: "Bit Instructions", url: "https://www.rockwellautomation.com/en-us/docs/studio-5000-logix-designer/38-01/contents-ditamap/instruction-set/bit-instructions1.html", sampleTitle: "PLC concepts: Trace two virtual indicators"});
  for (const item of expected) {
    const out = await page.eval(`(async () => {
      const item = ${JSON.stringify(item)};
      const q = s => document.querySelector(s);
      const select = (id, value) => { const f = q(id); f.value = value; f.dispatchEvent(new Event('change')); };
      select('#filter', item.subject);
      const card = Array.from(document.querySelectorAll('#catalog li')).find(li => li.querySelector('h3')?.textContent === item.title);
      const links = Array.from(card.querySelectorAll('a'), a => ({href: a.href, rel: a.rel, target: a.target}));
      const text = card.textContent;
      card.querySelector('button').click();
      select('#subject', item.subject);
      q('[name=objective]').value = 'TEACHER CHOSEN OBJECTIVE';
      q('#example').click();
      const title = q('#editor [name=title]').value;
      const key = q('[name=key]').value;
      const preserved = q('[name=objective]').value;
      q('#showPreview').click();
      const handout = q('#handout').textContent;
      const visible = !q('#preview').hidden;
      let blob;
      const create = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
      try {
        URL.createObjectURL = b => { blob = b; return 'blob:' + location.origin + '/source-test'; };
        HTMLAnchorElement.prototype.click = function () {};
        q('#exportStudent').click();
      } finally { URL.createObjectURL = create; HTMLAnchorElement.prototype.click = click; }
      const exported = await blob.text();
      q('#back').click(); q('#attached button').click(); q('#editor').reset();
      return {text, links, title, key, preserved, handout, visible, exported};
    })()`);
    assert.match(out.text, /Link only/);
    assert.ok(out.text.includes(item.title));
    assert.equal(out.links[0].href, item.url);
    assert.equal(new URL(out.links[1].href).protocol, "https:");
    assert.ok(out.links.every(a => a.target === "_blank" && a.rel.includes("noreferrer") && a.rel.includes("noopener")));
    assert.equal(out.title, item.sampleTitle);
    assert.ok(out.key.trim());
    assert.equal(out.preserved, "TEACHER CHOSEN OBJECTIVE");
    assert.equal(out.visible, true);
    assert.ok(out.handout.includes(item.sampleTitle));
    assert.ok(out.exported.includes(item.url));
    assert.ok(out.exported.includes("Link only"));
    assert.ok(!out.handout.includes(out.key));
    assert.ok(!out.exported.includes(out.key));
  }
  assert.equal(await page.eval("document.documentElement.scrollWidth"), 320);
  const violations = [];
  await axeScan(page, "Lesson Studio expanded source library", violations);
  assert.deepEqual([...violations], []);
});

test("Lesson Studio practice can be authored, checked, printed and restored", {
  skip: !CHROME && !required && "Chrome not installed", timeout: 30000,
}, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  const page = await Page.open(chrome.port);
  t.after(() => page.close());
  state.role = "teacher";
  await page.send("Page.navigate", {url: `http://127.0.0.1:${port}/app/index.html#/courses`});
  assert.match(await page.mainText(), /Lesson Studio/);
  await page.eval("document.querySelector('a[href=\"/api/learning/lesson-studio\"]').click()");
  await page.send("Emulation.setDeviceMetricsOverride", {width: 390, height: 800, deviceScaleFactor: 1, mobile: true});
  for (let i = 0; i < 100 && !await page.eval("Boolean(document.querySelector('#catalog button'))"); i++) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const author = await page.eval(`(() => {
    const q = s => document.querySelector(s);
    const change = (s,v) => { q(s).value=v; q(s).dispatchEvent(new Event('change')); };
    q('#editor [name=title]').value='A report about books';
    q('#editor [name=student]').value='Use the short practice.';
    change('#practiceKind','evidence');
    q('#showPreview').click();
    const invalidBlocked=q('#preview').hidden && q('#feedback').textContent.includes('three different items');
    q('#practiceSample').click();
    q('#practicePrompt').value='Use the library report to check each claim.';
    q('#practiceSample').click();
    const editedKept=q('#practicePrompt').value.startsWith('Use the library');
    q('#practiceExplanation').value='TEACHER CHOSEN FEEDBACK';
    q('#save').click();
    return {invalidBlocked,editedKept};
  })()`);
  assert.deepEqual(author, {invalidBlocked:true,editedKept:true});
  const violations = [];
  await axeScan(page, "Lesson Studio practice authoring", violations);
  const result = await page.eval(`(async () => {
    const q = s => document.querySelector(s);
    const choices = () => [...document.querySelectorAll('#handout .practice-response select')];
    const makeAnswer = answers => choices().forEach((node,i) => {
      node.value=answers[i];
      node.dispatchEvent(new Event('change'));
    });
    const check = () => {
      q('#handout .practice-response button').click();
      return q('#handout .practice-response [role=status]').textContent;
    };
    let downloaded;
    URL.createObjectURL = blob => { downloaded=blob; return "blob:"+location.origin+"/test"; };
    HTMLAnchorElement.prototype.click = function () {};
    q('#exportTeacher').click();
    const teacher=await downloaded.text();
    q('#showPreview').click();
    const before=q('#handout').textContent;
    makeAnswer(['interpretation','interpretation','evidence']);
    const wrong=check();
    makeAnswer(['evidence','interpretation','evidence']);
    const right=check();
    q('#exportStudent').click();
    const student=await downloaded.text();
    return {before,wrong,right,teacher,student};
  })()`);
  assert.match(result.before, /Use the library report/);
  assert.doesNotMatch(result.before, /TEACHER CHOSEN FEEDBACK/);
  assert.match(result.wrong, /Not yet/);
  assert.doesNotMatch(result.wrong, /TEACHER CHOSEN FEEDBACK/);
  assert.match(result.right, /Correct\. TEACHER CHOSEN FEEDBACK/);
  assert.match(result.teacher, /Practice answer \(teacher only\)/);
  assert.match(result.teacher, /TEACHER CHOSEN FEEDBACK/);
  assert.doesNotMatch(result.student, /teacher only|TEACHER CHOSEN FEEDBACK/);
  assert.match(result.student, /Mark each item as direct evidence or interpretation/);
  await axeScan(page, "Lesson Studio practice preview", violations);
  assert.deepEqual([...violations], []);
  const focus = [];
  await focusScan(page, "Lesson Studio practice preview", focus);
  assert.deepEqual(focus, []);
  for (const width of [320,390,1280]) {
    await page.send("Emulation.setDeviceMetricsOverride", {width,height:800,deviceScaleFactor:1,mobile:width<768});
    assert.ok(await page.eval("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), width);
  }
  await page.send("Emulation.setEmulatedMedia", {media:"print"});
  assert.equal(await page.eval("getComputedStyle(document.querySelector('.practice-paper')).display"), "block");
  assert.doesNotMatch(await page.eval("document.querySelector('#handout').innerText"), /Check practice|TEACHER CHOSEN FEEDBACK/);
  await page.send("Emulation.setEmulatedMedia", {media:""});
  const others = await page.eval(`(() => {
    const q=s=>document.querySelector(s);
    const preview=(kind,key)=> {
      q('#back').click();
      q('#practiceKind').value=kind;
      q('#practiceKind').dispatchEvent(new Event('change'));
      [...document.querySelectorAll('#practiceAnswers select')].forEach((el,i)=>{ el.value=key[i]; });
      q('#showPreview').click();
    };
    const check=answers=>{
      [...document.querySelectorAll('#handout .practice-response select')].forEach((el,i)=>{ el.value=answers[i]; });
      q('#handout .practice-response button').click();
      return q('#handout .practice-response [role=status]').textContent;
    };
    preview('sequence',['2','0','1']);
    const duplicate=check(['2','2','1']);
    const order=check(['2','0','1']);
    preview('compare',['1']);
    const comparison=check(['1']);
    return {duplicate,order,comparison};
  })()`);
  assert.match(others.duplicate, /different item/);
  assert.match(others.order, /Correct/);
  assert.match(others.comparison, /Correct/);
  assert.ok(await page.eval(`(() => {
    const q = s => document.querySelector(s);
    q('#back').click();
    q('#practicePrompt').value='Unsaved changes';
    q('#saved button').click();
    q('#applyDraftChange').click();
    const restored=q('#practiceKind').value==='evidence' && q('#practicePrompt').value.startsWith('Use the library');
    window.dispatchEvent(new Event('pagehide'));
    return restored && !q('#practiceKind').value && !q('#practiceExplanation').value && !q('#saved button') && !q('#handout').textContent;
  })()`));
  assert.deepEqual(page.errors, []);
});

test("Lesson Studio alternatives require a teacher's explicit choice and never expose the unselected text", {
  skip: !CHROME && !required && "Chrome not installed", timeout: 30000,
}, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  state.role = "teacher";
  const page = await Page.open(chrome.port);
  t.after(() => page.close());
  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/courses` });
  assert.match(await page.mainText(), /Lesson Studio/);
  await page.eval("document.querySelector('a[href=\"/api/learning/lesson-studio\"]').click()");
  for (let i = 0; i < 100 && !await page.eval("Boolean(document.querySelector('#catalog button'))"); i++) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(await page.eval("location.pathname"), "/api/learning/lesson-studio");
  const compare = await page.eval(`(() => {
    const q = s => document.querySelector(s);
    q('#catalog button').click();
    q('#editor [name=title]').value = 'Read the story';
    q('[name=objective]').value = 'Keep the objective';
    q('[name=student]').value = 'Original directions';
    q('[name=plan]').value = 'Teacher plan remains';
    q('[name=key]').value = 'TEACHER ONLY KEY';
    q('#alternatives summary').click();
    q('#useAlternativeA').click();
    const blank = q('#feedback').textContent.includes('Write an alternative') && q('[name=student]').value === 'Original directions';
    q('#alternativeA').value = 'First teacher option';
    q('#alternativeB').value = 'Unchosen alternative';
    q('#useAlternativeA').click();
    const asked = q('#alternativeReviewText').textContent.includes('student directions') &&
      q('#alternativeReviewText').textContent.includes('A') && !q('#alternativeReview').hidden &&
      document.activeElement === q('#cancelAlternative');
    q('#cancelAlternative').click();
    const cancelled = q('[name=student]').value === 'Original directions' &&
      q('#feedback').textContent.includes('No change') && q('#alternativeReview').hidden &&
      document.activeElement === q('#useAlternativeA');
    q('#useAlternativeA').click();
    q('[name=student]').value = 'Edited original';
    q('#replaceAlternative').click();
    const stale = q('[name=student]').value === 'Edited original' &&
      q('#feedback').textContent.includes('changed') && q('#alternativeReview').hidden;
    q('#useAlternativeA').click();
    q('#replaceAlternative').click();
    const chosen = q('[name=student]').value;
    const focus = document.activeElement === q('[name=student]');
    q('#alternativeTarget').value = 'exit';
    q('#alternativeB').value = 'X'.repeat(4001);
    q('#useAlternativeB').click();
    const tooLong = q('#feedback').textContent.includes('4000') && !q('[name=exit]').value;
    const preserved = q('[name=objective]').value === 'Keep the objective' &&
      q('[name=plan]').value === 'Teacher plan remains' && q('[name=key]').value === 'TEACHER ONLY KEY' &&
      q('#attached a').href === 'https://www.gutenberg.org/ebooks/7256';
    q('#alternativeB').value = 'Teacher chosen exit question';
    q('#useAlternativeB').click();
    const exit = q('[name=exit]').value;
    q('#alternativeTarget').value = 'plan';
    q('#alternativeB').value = 'TEACHER CHOSEN PLAN';
    q('#useAlternativeB').click();
    q('#replaceAlternative').click();
    const plan = q('[name=plan]').value;
    q('#alternativeB').value = 'Unchosen alternative';
    q('#alternativeTarget').value = 'student';
    q('#save').click();
    return { blank, cancelled, asked, stale, chosen, focus, tooLong, preserved, exit, plan };
  })()`);
  assert.deepEqual(compare, {blank:true, cancelled:true, asked:true, stale:true, chosen:"First teacher option", focus:true, tooLong:true, preserved:true, exit:"Teacher chosen exit question", plan:"TEACHER CHOSEN PLAN"});
  await page.eval("document.querySelector('#useAlternativeB').click()");
  const violations = [];
  for (const width of [320, 1280]) {
    await page.send("Emulation.setDeviceMetricsOverride", {width, height:800, deviceScaleFactor:1, mobile:width<768});
    assert.ok(await page.eval("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), width);
    await axeScan(page, "Lesson Studio comparison " + width, violations);
  }
  assert.ok(await page.eval("document.querySelector('#alternativeA').getBoundingClientRect().right <= document.querySelector('#alternativeB').getBoundingClientRect().left"));
  await page.eval("document.querySelector('#cancelAlternative').click()");
  const output = await page.eval(`(async () => {
    const q = s => document.querySelector(s);
    let blob;
    const create = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
    try {
      URL.createObjectURL = b => { blob=b; return 'blob:' + location.origin + '/alternative-test'; };
      HTMLAnchorElement.prototype.click = function () {};
      q('#exportTeacher').click();
      const teacher = await blob.text();
      q('#showPreview').click();
      const preview = q('#handout').textContent;
      q('#exportStudent').click();
      const student = await blob.text();
      q('#back').click();
      q('#alternativeA').value = 'Unsaved candidate';
      q('#saved button').click();
      q('#applyDraftChange').click();
      const restored = q('[name=student]').value === 'First teacher option' &&
        !q('#alternativeA').value && !q('#alternativeB').value && !q('#alternatives').open;
      q('#alternatives').open = true;
      q('#alternativeB').value = 'Discard on leave';
      window.dispatchEvent(new Event('pagehide'));
      const cleared = !q('#alternativeB').value && !q('#alternatives').open && !q('#saved button');
      return { teacher, preview, student, restored, cleared };
    } finally { URL.createObjectURL = create; HTMLAnchorElement.prototype.click = click; }
  })()`);
  for (const text of [output.preview, output.student, output.teacher]) {
    assert.match(text, /First teacher option/);
    assert.match(text, /Teacher chosen exit question/);
    assert.doesNotMatch(text, /Unchosen alternative|Original directions/);
  }
  assert.match(output.teacher, /TEACHER ONLY KEY/);
  assert.match(output.teacher, /TEACHER CHOSEN PLAN/);
  assert.doesNotMatch(output.preview + output.student, /TEACHER ONLY KEY|TEACHER CHOSEN PLAN/);
  assert.equal(output.restored, true);
  assert.equal(output.cleared, true);
  assert.deepEqual([...violations], []);
  assert.deepEqual(page.errors, []);
});

test("Lesson Studio storyboard is teacher-authored, reorderable, timed and printable", {
  skip: !CHROME && !required && "Chrome not installed", timeout: 40000,
}, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  state.role = "teacher";
  const page = await Page.open(chrome.port);
  t.after(() => page.close());
  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/courses` });
  assert.match(await page.mainText(), /Lesson Studio/);
  await page.eval("document.querySelector('a[href=\"/api/learning/lesson-studio\"]').click()");
  for (let i = 0; i < 100 && !await page.eval("Boolean(document.querySelector('#catalog button'))"); i++) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const setup = await page.eval(`(() => {
    const q = s => document.querySelector(s);
    const row = i => q('#storyboardScenes').children[i];
    const fill = (i, values) => Object.entries(values).forEach(([key, val]) => {
      const el = row(i).querySelector('[data-scene-field="' + key + '"]');
      el.value = val; el.dispatchEvent(new Event('input', {bubbles:true}));
    });
    q('#editor [name=title]').value = 'Observe a pattern';
    q('[name=student]').value = 'Read the captions';
    q('[name=key]').value = 'PRIVATE KEY';
    q('#storyboardEditor summary').click();
    q('#addScene').click();
    q('#showPreview').click();
    const rejected = q('#preview').hidden && /scene 1/.test(q('#feedback').textContent);
    fill(0, {title:'First', cue:'PRIVATE CUE', narration:'Notice the shape', caption:'<b>literal caption</b>', seconds:'3'});
    q('#addScene').click();
    fill(1, {title:'Second', cue:'PRIVATE CUE 2', narration:'Compare the shape', caption:'Compare', seconds:'3'});
    row(1).querySelector('button').click();
    const reordered = row(0).querySelector('[data-scene-field=title]').value === 'Second';
    for(let i=2;i<8;i++) q('#addScene').click();
    const limit = q('#addScene').disabled && q('#storyboardScenes').children.length === 8;
    for(let i=7;i>=2;i--) row(i).querySelector('button:last-child').click();
    const removed = q('#storyboardScenes').children.length === 2 && !q('#addScene').disabled;
    fill(0, {seconds:'61'});
    q('#showPreview').click();
    const badDuration = q('#preview').hidden && /scene 1/.test(q('#feedback').textContent);
    fill(0, {seconds:'3'});
    q('#save').click();
    q('#showPreview').click();
    const preview = q('#handout').textContent;
    return { rejected, reordered, limit, removed, badDuration, preview, shown:!q('#preview').hidden, feedback:q('#feedback').textContent, invalid:[...document.querySelectorAll(':invalid')].map(x=>[x.tagName,x.value,x.validationMessage]), rows:[...q('#storyboardScenes').children].map(x=>[...x.querySelectorAll('input,textarea')].map(x=>x.value)) };
  })()`);
  for (const key of ["rejected","reordered","limit","removed","badDuration","shown"]) assert.equal(setup[key], true, key + " " + JSON.stringify(setup));
  assert.match(setup.preview, /Second[\s\S]*Complete transcript[\s\S]*Second[\s\S]*First/);
  assert.match(setup.preview, /<b>literal caption<\/b>/);
  assert.doesNotMatch(setup.preview, /PRIVATE CUE|PRIVATE KEY/);
  const position = () => page.eval("document.querySelector('.storyboard-preview .story-scene .fine').textContent");
  const click = i => page.eval(`document.querySelectorAll('.storyboard-preview .buttons button')[${i}].click()`);
  assert.match(await position(), /Scene 1 of 2/);
  await click(1); await click(1);
  await new Promise(r => setTimeout(r, 3300));
  assert.match(await position(), /Scene 1 of 2/);
  await click(1);
  await new Promise(r => setTimeout(r, 3300));
  assert.match(await position(), /Scene 2 of 2/);
  await page.send("Emulation.setEmulatedMedia", { features: [{name:"prefers-reduced-motion",value:"reduce"}] });
  assert.ok(await page.eval("document.querySelectorAll('.storyboard-preview .buttons button')[1].disabled"));
  await click(0);
  assert.match(await position(), /Scene 1 of 2/);
  const violations = [];
  for (const width of [320,1280]) {
    await page.send("Emulation.setDeviceMetricsOverride", {width,height:800,deviceScaleFactor:1,mobile:width<768});
    assert.ok(await page.eval("document.documentElement.scrollWidth <= document.documentElement.clientWidth"));
    await axeScan(page, "Storyboard student preview " + width, violations);
  }
  await page.send("Emulation.setEmulatedMedia", { media:"print", features:[] });
  assert.ok(await page.eval("getComputedStyle(document.querySelector('.storyboard-preview .story-scene')).display === 'none' && getComputedStyle(document.querySelector('.storyboard-preview ol')).display !== 'none'"));
  await page.send("Emulation.setEmulatedMedia", { media:"screen", features:[] });
  const result = await page.eval(`(async () => {
    const q = s => document.querySelector(s);
    let blob;
    const create = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
    try {
      URL.createObjectURL = b => { blob=b; return 'blob:' + location.origin + '/storyboard-test'; };
      HTMLAnchorElement.prototype.click = function () {};
      q('#exportStudent').click();
      const student = await blob.text();
      q('#back').click();
      q('#exportTeacher').click();
      const teacher = await blob.text();
      q('#storyboardScenes fieldset button:last-child').click();
      q('#saved button').click();
      q('#applyDraftChange').click();
      const restored = q('#storyboardScenes').children.length === 2 &&
        q('#storyboardScenes [data-scene-field=title]').value === 'Second';
      return { student, teacher, restored };
    } finally { URL.createObjectURL=create; HTMLAnchorElement.prototype.click=click; }
  })()`);
  assert.match(result.teacher, /PRIVATE CUE/);
  assert.match(result.student, /Scene 1 · Second[\s\S]*Scene 2 · First/);
  assert.doesNotMatch(result.student, /PRIVATE CUE|PRIVATE KEY/);
  assert.equal(result.restored,true);
  for (const width of [320,1280]) {
    await page.send("Emulation.setDeviceMetricsOverride", {width,height:800,deviceScaleFactor:1,mobile:width<768});
    assert.ok(await page.eval("document.documentElement.scrollWidth <= document.documentElement.clientWidth"));
    await axeScan(page, "Storyboard teacher editor " + width, violations);
  }
  assert.ok(await page.eval(`(() => {
    window.dispatchEvent(new Event('pagehide'));
    return !document.querySelector('#storyboardScenes').children.length &&
      !document.querySelector('#storyboardEditor').open && !document.querySelector('#handout').textContent;
  })()`));
  assert.deepEqual([...violations],[]);
  assert.deepEqual(page.errors,[]);
});

test("ATH-07B: only nurses and trainers get the recording controls", { skip: !CHROME && !required }, async t => {
  appearance = "light";
  t.after(() => { appearance = "dark"; });
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t), issues = [];
  for (const [role, tab] of [["nurse", "healthoffice"], ["athletic_trainer", "travel"], ["principal", "activities"]]) {
    state.role = role;
    const page = await Page.open(chrome.port);
    t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${tab}` });
    await page.mainText();
    const label = role === "principal" ? "Physicals" : "Falcons Soccer";
    await page.eval(`[...document.querySelectorAll("main button")].find(b => b.textContent === "${label}").click()`);
    for (let i = 0; i < 50 && !await page.eval('document.querySelector("main").innerText.includes("Gia Hart")'); i++)
      await new Promise(r => setTimeout(r, 50));
    assert.equal(await page.eval('document.querySelector("main").innerText.includes("Gia Hart")'), true, role);
    assert.equal(await page.eval('!!document.querySelector(\'button[aria-label="Record dates for Gia Hart"]\')'), role !== "principal", role);
    assert.equal(await page.eval('!!document.querySelector("main input[type=file][accept*=pdf]")'), role !== "principal", role);
    if (role !== "principal") {
      await page.eval('[...document.querySelectorAll("main button")].find(b => b.textContent === "List physical forms").click()');
      for (let i = 0; i < 50 && !await page.eval('document.querySelector("main").innerText.includes("Waiting for review")'); i++)
        await new Promise(r => setTimeout(r, 50));
      assert.equal(await page.eval('document.querySelector("main").innerText.includes("Waiting for review")'), true);
      // ATH-07 slice 4: place, record a step and lift with a picked file (never the camera).
      await page.eval('document.querySelector(\'button[aria-label="Show holds for Gia Hart"]\').click()');
      for (let i = 0; i < 50 && !await page.eval('document.querySelector("main").innerText.includes("Light aerobic activity: done 2026-12-20")'); i++)
        await new Promise(r => setTimeout(r, 50));
      assert.equal(await page.eval('document.querySelector("main").innerText.includes("Concussion")'), true, role);
      assert.equal(await page.eval('!!document.querySelector(\'button[aria-label="Record step for Gia Hart"]\')'), true, role);
      assert.equal(await page.eval('!!document.querySelector(\'input[type=file][aria-label="Clearance note for Gia Hart"]:not([capture])\')'), true, role);
    }
    assert.equal(await page.eval('!!document.querySelector(\'button[aria-label="Place hold for Gia Hart"]\')'), role !== "principal", role);
    assert.equal(await page.eval('!!document.querySelector(\'button[aria-label="Removed from play: Gia Hart"]\')'), false, "only a coach marks removed from play");
    await axeScan(page, role, issues);
    await layoutScan(page, role, issues);
    await motionScan(page, role, issues);
    await page.eval('Object.assign(document.documentElement.dataset, { text: "larger", contrast: "more", spacing: "more", motion: "reduce" }); true');
    await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await axeScan(page, role + " large text", issues);
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });
    await focusScan(page, role, issues);
    if (role !== "principal") { // the bell opens their alerts, with the 30-day expiry notice
      await page.eval('document.querySelector(\'#top button[aria-label^="Alerts"]\').click()');
      for (let i = 0; i < 50 && !await page.eval('document.querySelector("main").innerText.includes("sports physical expires")'); i++)
        await new Promise(r => setTimeout(r, 50));
      assert.match(await page.eval('document.querySelector("main").innerText'), /Gia's sports physical expires on 12 Aug 2027\./, role);
      await axeScan(page, role + " alerts", issues);
    }
  }
  appearance = "dark";
  for (const role of ["parent", "pupil"]) {
    state.role = role;
    const page = await Page.open(chrome.port);
    t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
    await page.mainText();
    assert.equal(await page.eval('!!document.querySelector("main input[type=file][accept*=pdf]")'), role === "parent", role);
    assert.equal(await page.eval('document.querySelector("main").innerText.includes("List physical forms")'), false);
    assert.equal(await page.eval('document.querySelector("main").innerText.includes("Moderate activity: not yet")'), role === "parent", role);
    assert.equal(await page.eval('/concussion|injur|illness/i.test(document.querySelector("main").innerText)'), false, role);
    await axeScan(page, role, issues);
    await layoutScan(page, role, issues);
  }
  // A coach gets one button and sees no reason, step or note.
  state.role = "teacher";
  const coach = await Page.open(chrome.port);
  t.after(() => coach.close());
  await coach.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/activities` });
  await coach.mainText();
  await coach.eval('document.querySelector(\'button[aria-label="Physicals: Falcons Soccer"]\').click()');
  for (let i = 0; i < 50 && !await coach.eval('document.querySelector("main").innerText.includes("Gia Hart")'); i++)
    await new Promise(r => setTimeout(r, 50));
  assert.equal(await coach.eval('!!document.querySelector(\'button[aria-label="Removed from play: Gia Hart"]\')'), true);
  assert.equal(await coach.eval('!!document.querySelector(\'button[aria-label="Place hold for Gia Hart"]\') || !!document.querySelector("main input[type=file]")'), false);
  assert.equal(await coach.eval('/concussion|injur|illness|aerobic/i.test(document.querySelector("main").innerText)'), false);
  await axeScan(coach, "coach", issues);
  await layoutScan(coach, "coach", issues);
  await focusScan(coach, "coach", issues);
  assert.deepEqual([...issues], []);
});

test("HD-01 teacher finds Display by keyboard without writes or capture", { skip: !CHROME && !required }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  state.role = "teacher";
  state.helpGuideVersion = 1;
  const violations = [];
  for (const mode of ["normal", "missing", "reduce"]) {
    const page = await Page.open(chrome.port);
    t.after(() => page.close());
    const key = async (key, windowsVirtualKeyCode, modifiers = 0) => {
      for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key, windowsVirtualKeyCode, modifiers, text: key === "Enter" ? "\r" : "" });
    };
    const enter = () => key("Enter", 13);
    const tab = () => key("Tab", 9);
    const panel = 'document.querySelector("section[aria-label=Help]")';
    if (mode !== "normal") await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    if (mode === "reduce") await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await page.send("Network.setBypassServiceWorker", { bypass: true });
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/me` });
    assert.match(await page.mainText(), /Account/);
    if (mode === "reduce") await page.eval('Object.assign(document.documentElement.dataset, { appearance: "light", contrast: "more", spacing: "more", text: "larger" })');
    await page.eval(`window.helpPanel = ${panel};
      window.effects = [];
      Storage.prototype.setItem = () => effects.push("storage");
      for (const method of ["getUserMedia", "getDisplayMedia"]) navigator.mediaDevices[method] = () => effects.push(method);
      window.beforePrefs = [...helpPanel.querySelectorAll("input")].map(i => i.checked);
      helpPanel.querySelector("button").focus()`);
    const requests = [];
    await page.send("Network.enable");
    page.ws.addEventListener("message", ({ data }) => {
      const event = JSON.parse(data);
      if (event.method === "Network.requestWillBeSent") requests.push(event.params.request.url);
    });
    await enter();
    await tab();
    await tab();
    assert.equal(await page.eval("document.activeElement.textContent"), "Show me how");
    await enter();
    await tab();
    assert.equal(await page.eval("document.activeElement.id"), "guide-search");
    if (mode === "reduce") await page.send("Network.emulateNetworkConditions", {
      offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0
    });
    await page.send("Input.insertText", { text: "unlisted" });
    assert.match(await page.eval("helpPanel.innerText"), /No matching guides/);
    assert.doesNotMatch(await page.eval("helpPanel.innerText"), /Find accessibility settings/);
    await axeScan(page, mode + " empty guide search", violations);
    await page.eval('document.activeElement.select()');
    await page.send("Input.insertText", { text: "  MOTION   size " });
    assert.match(await page.eval("helpPanel.innerText"), /1 guide/);
    await axeScan(page, mode + " guide search", violations);
    await tab();
    assert.equal(await page.eval("document.activeElement.textContent"), "Find accessibility settings");
    if (mode === "missing") await page.eval('helpPanel.querySelector("button").remove()');
    await enter();
    const progress = () => page.eval('helpPanel.querySelector("[aria-live=polite]").textContent');
    // The preview comes first: the registered steps, nothing highlighted, nothing running.
    const preview = 'helpPanel.querySelector("[aria-label=\\"Preview steps\\"]")';
    assert.equal(await page.eval(`document.activeElement === ${preview}`), true);
    assert.equal(await page.eval(`${preview}.querySelectorAll("ol li").length`), 2);
    assert.equal(await progress(), "");
    assert.equal(await page.eval('!!helpPanel.querySelector(".guide-target") || !!document.querySelector(".guide-controls button")'), false);
    await axeScan(page, mode + " preview", violations);
    for (const action of ["Cancel", "Escape"]) {
      await page.eval('helpPanel.querySelector("summary").focus()');
      await enter();
      assert.equal(await page.eval('helpPanel.querySelector("details").open'), false);
      if (action === "Cancel") await page.eval(`${preview}.querySelectorAll("button")[1].click()`);
      else await key("Escape", 27);
      assert.equal(await page.eval(`${preview}.hidden`), true);
      assert.equal(await page.eval('document.activeElement === helpPanel.querySelector("summary")'), true);
      await enter();
      await tab();
      await tab();
      assert.equal(await page.eval("document.activeElement.textContent"), "Find accessibility settings");
      await enter();
      assert.equal(await page.eval(`document.activeElement === ${preview}`), true);
    }
    await key("Escape", 27);
    assert.equal(await page.eval(`${preview}.hidden`), true);
    assert.equal(await page.eval("document.activeElement.textContent"), "Find accessibility settings");
    await enter();
    await tab();
    assert.equal(await page.eval("document.activeElement.textContent"), "Start");
    await enter();
    assert.match(await progress(), /Step 1 of 2/);
    assert.equal(await page.eval('document.activeElement.textContent'), mode === "missing" ? "Stop" : "Help");
    const fallback = mode === "missing" || mode === "reduce";
    assert.equal(await page.eval('!!helpPanel.querySelector(".guide-target")'), !fallback);
    assert.equal(await page.eval('helpPanel.querySelectorAll("ol li").length'), fallback ? 2 : 0);
    assert.ok(await page.eval(`[...document.querySelectorAll(".guide-controls button")].some(b => {
      const r = b.getBoundingClientRect();
      return b.textContent === "Stop" && r.height >= 44 && r.top >= 0 && r.bottom <= innerHeight;
    })`));
    await axeScan(page, mode, violations);
    if (mode === "normal") {
      await page.send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });
      assert.ok(await page.eval('matchMedia("(forced-colors: active)").matches && getComputedStyle(document.activeElement).outlineStyle !== "none"'));
      await page.send("Emulation.setEmulatedMedia", { features: [] });
    }
    if (mode !== "missing") {
      await enter();
      assert.match(await progress(), /Step 2 of 2/);
      assert.equal(await page.eval("document.activeElement.textContent"), "Display");
      await enter();
      assert.match(await progress(), /Guide complete/);
      assert.equal(await page.eval("document.activeElement.textContent"), "Stop");
      await axeScan(page, mode + " display", violations);
      await tab(); // Stop → Help
      await tab(); // Help → Display
      assert.equal(await page.eval("document.activeElement.textContent"), "Display");
      await enter();
      assert.match(await progress(), /Step 2 of 2/);
      assert.equal(await page.eval('document.activeElement.getAttribute("aria-expanded")'), "false");
      await page.eval('document.querySelector(".guide-controls button:last-child").focus()');
      assert.equal(await page.eval("document.activeElement.textContent"), "Pause");
      await enter();
      assert.match(await progress(), /Paused/);
      await tab();
      await tab();
      assert.equal(await page.eval("document.activeElement.textContent"), "Display");
      await enter();
      assert.equal(await page.eval('document.activeElement.getAttribute("aria-expanded")'), "true");
      assert.match(await progress(), /Paused/);
      await page.eval('document.querySelector(".guide-controls button:last-child").focus()');
      assert.equal(await page.eval("document.activeElement.textContent"), "Resume");
      await enter();
      assert.match(await progress(), /Guide complete/);
      assert.equal(await page.eval("document.activeElement.textContent"), "Stop");
      await axeScan(page, mode + " resumed display", violations);
    }
    if (mode === "reduce") await key("Escape", 27);
    else await enter();
    assert.equal(await progress(), "");
    assert.ok(await page.eval(mode === "missing" ? "document.activeElement === helpPanel" : 'document.activeElement === helpPanel.querySelector("button")'));
    assert.ok(await page.eval('JSON.stringify(beforePrefs) === JSON.stringify([...helpPanel.querySelectorAll("input")].map(i => i.checked))'));
    assert.deepEqual(await page.eval("[...effects, ...Object.keys(localStorage), ...Object.keys(sessionStorage)]"), []);
    assert.deepEqual(requests, []);
    assert.ok(await page.eval("document.documentElement.scrollWidth <= innerWidth"));
    if (mode === "normal") {
      await page.eval('helpPanel.querySelector("details button").focus()');
      await enter();
      await page.eval('new Promise(resolve => { addEventListener("hashchange", () => resolve(true), { once: true }); location.hash = "#/more"; })');
      assert.match(await page.mainText(), /More/);
      assert.equal(await page.eval('!!document.querySelector(".guide-controls")'), false);
      await axeScan(page, "left Account", violations);
    }
    assert.deepEqual(page.errors, []);
    page.close();
  }
  for (const [role, version] of [["parent", 1], ["teacher", 2], ["teacher", null]]) {
    state.role = role;
    state.helpGuideVersion = version;
    const page = await Page.open(chrome.port);
    t.after(() => page.close());
    await page.send("Network.setBypassServiceWorker", { bypass: true });
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/me` });
    assert.match(await page.mainText(), /Account/);
    assert.equal(await page.eval('document.querySelector("#guide-search") === null'), true);
    assert.deepEqual(page.errors, []);
    page.close();
  }
  assert.deepEqual([...violations], []);
});

// UI-EDOS-THEMES-01: the superintendent and District IT set which built-in themes the district allows on Account;
// no other role sees the card or asks for the policy.
test("UI-EDOS-THEMES-01 district theme editor", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const NAMES = { gold: "EdOS Gold", classic: "EdOS Classic", midnight: "EdOS Midnight", slate: "EdOS Slate" };
  const tt = state.themeTest = { policy: { allowed: ["gold", "classic", "midnight"], forced: null }, policyPuts: [], policyReads: [] };
  const chrome = await startChrome(t);
  const a11y = [];
  const open = async (role, hash, ready) => {
    state.role = role;
    const page = await Page.open(chrome.port);
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/${hash}` });
    await page.mainText();
    for (let i = 0; i < 100 && !(await page.eval(ready)); i++) await new Promise(r => setTimeout(r, 100));
    assert.ok(await page.eval(ready), `${role} ${hash}: ${ready}`);
    return page;
  };
  const until = async (page, js) => { for (let i = 0; i < 50 && !(await page.eval(js)); i++) await new Promise(r => setTimeout(r, 100)); return page.eval(js); };

  let page = await open("superintendent", "me", '!!document.querySelector("#dtp-forced")');
  assert.deepEqual(await page.eval('[...document.querySelectorAll("input[id^=dtp-allow-]")].map(i => [i.value, i.checked, i.labels[0].textContent.trim()])'),
    Object.keys(NAMES).map(id => [id, id !== "slate", NAMES[id]]));
  assert.equal(await page.eval('document.querySelector("#dtp-forced").value'), "");
  assert.equal(await page.eval('document.querySelector("#dtp-forced option").textContent'), "None");
  await axeScan(page, "superintendent: district themes", a11y);
  // At least one theme must stay allowed, and the theme for everyone must be one of the allowed ones.
  await page.eval('document.querySelectorAll("input[id^=dtp-allow-]").forEach(i => { i.checked = false; }); document.querySelector("#dtp-forced").form.requestSubmit()');
  assert.ok(await until(page, '/at least one theme/.test(document.getElementById("toast").textContent)'), "needs one allowed theme");
  await page.eval('document.querySelector("#dtp-allow-gold").checked = true; const s = document.querySelector("#dtp-forced"); s.value = "slate"; s.form.requestSubmit()');
  assert.ok(await until(page, '/Allow the theme you chose for everyone/.test(document.getElementById("toast").textContent)'), "forced theme must be allowed");
  assert.equal(tt.policyPuts.length, 0);
  await page.eval(`(() => { document.querySelectorAll("input[id^=dtp-allow-]").forEach(i => { i.checked = true; }); const s = document.querySelector("#dtp-forced"); s.value = "slate"; s.form.requestSubmit(); })()`);
  assert.ok(await until(page, '/People see the change/.test(document.getElementById("toast").textContent)'), "saved");
  assert.deepEqual(tt.policyPuts, [{ role: "superintendent", body: { allowed: ["gold", "classic", "midnight", "slate"], forced: "slate" } }]);
  assert.deepEqual(page.errors, []);
  page.close();

  // District IT sees the editor too; other roles never see it and never ask for the policy.
  page = await open("it_admin", "me", '!!document.querySelector("#dtp-forced")');
  page.close();
  for (const role of ["principal", "teacher", "parent", "pupil"]) {
    page = await open(role, "me", '/Account/.test(document.getElementById("main").innerText)');
    assert.equal(await page.eval('!!document.querySelector("[aria-label=\'District themes\'], #dtp-forced")'), false, role);
    assert.deepEqual(page.errors, [], role);
    page.close();
  }
  assert.deepEqual([...new Set(tt.policyReads)].sort(), ["it_admin", "superintendent"]);
  assert.deepEqual([...a11y], []);
});

test("VISIT-01: the desk signs a visitor in and out, the principal names who works it, and a lockdown pauses new visits", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t), a11y = [];
  const open = async (role, desk = true) => {
    state.role = role; state.visitors = { suspended: false, desk, visits: [], staff: [], list: [], sent: [], ...(state.visitors || {}), desk };
    const page = await Page.open(chrome.port); t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/visitors` });
    const until = async js => { for (let i = 0; i < 80; i++) { if (await page.eval(js)) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(`${role}, never true: ${js}`); };
    return { page, until };
  };
  const card = name => `document.querySelector('main section[aria-label="${name}"]')`;
  const lead = await open("principal");
  await lead.until(`${card("Who works the desk")}?.innerText.includes("Nobody else works the desk yet.")`);
  await lead.page.eval(`${card("Who works the desk")}.querySelector("form").requestSubmit()`);
  await lead.until(`${card("Who works the desk")}?.querySelector("li")?.innerText.includes("Sam Secretary")`);
  assert.deepEqual(state.visitors.sent, [["/api/visitors/staff", { userId: "u-sec", duty: "desk" }]]);
  await axeScan(lead.page, "visitor desk, principal", a11y);

  const desk = await open("school_secretary");
  await desk.until(`Boolean(${card("Sign in a visitor")}?.querySelector("form"))`);
  assert.equal(await desk.page.eval(`Boolean(${card("Who works the desk")})`), false, "only a principal names staff");
  await desk.page.eval(`document.getElementById("vis-name").value = "Casey Boiler"; document.getElementById("vis-type").value = "contractor"; document.getElementById("vis-reason").value = "repair"; document.getElementById("vis-idtype").value = "work_id"; document.getElementById("vis-host").value = "te"`);
  await desk.page.eval(`[...${card("Sign in a visitor")}.querySelectorAll("button")].find(b => b.textContent === "Find staff").click()`);
  await desk.until(`Boolean([...${card("Sign in a visitor")}.querySelectorAll("button")].find(b => b.textContent === "Tess Teacher"))`);
  await desk.page.eval(`[...${card("Sign in a visitor")}.querySelectorAll("button")].find(b => b.textContent === "Tess Teacher").click()`);
  await desk.page.eval(`(() => { const f = ${card("Sign in a visitor")}.querySelector("form"); f.requestSubmit(); f.requestSubmit(); })()`);
  await desk.until(`${card("On site now")}?.innerText.includes("Casey Boiler")`);
  const signIns = state.visitors.sent.filter(([path]) => path === "/api/visitors");
  assert.equal(signIns.length, 1, "a double press sent it twice");
  const { requestId, ...sent } = signIns[0][1];
  assert.match(requestId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(sent, { visitorName: "Casey Boiler", visitorType: "contractor", reason: "repair", destination: "front_office", idType: "work_id", hostUserId: "u-t1" });
  assert.deepEqual(await desk.page.eval(`(a => [a.href, a.target, a.rel])(${card("National offender search")}.querySelector("a"))`), ["https://www.nsopw.gov/", "_blank", "noopener noreferrer"]);
  await axeScan(desk.page, "visitor desk", a11y);
  await desk.page.eval(`${card("On site now")}.querySelector("button").click()`);
  await desk.until(`${card("Left today")}?.innerText.includes("Casey Boiler") && ${card("On site now")}.innerText.includes("No visitors are on site.")`);

  state.visitors.suspended = true;
  const locked = await open("nurse");
  await locked.until(`${card("Sign in a visitor")}?.innerText.includes("New visits are paused")`);
  assert.equal(await locked.page.eval(`Boolean(${card("Sign in a visitor")}.querySelector("form"))`), false);
  assert.ok(await locked.page.eval(`Boolean(document.querySelector('#tabs a[href="#/visitors"]'))`), "a named nurse has the tab");

  const unnamed = await open("school_secretary", false);
  await unnamed.until(`document.querySelector("main")?.innerText.includes("Your principal chooses who works the visitor desk.")`);
  const outsider = await open("teacher", false);
  await outsider.until(`Boolean(document.querySelector('#tabs a'))`);
  assert.equal(await outsider.page.eval(`Boolean(document.querySelector('#tabs a[href="#/visitors"]'))`), false);
  assert.equal(await unnamed.page.eval(`Boolean(${card("National offender search")})`), false, "only the desk and the deciders are offered it");
  assert.equal(a11y.length, 0, JSON.stringify(a11y));
  for (const { page } of [lead, desk, locked, unnamed]) assert.deepEqual(page.errors, []);
});

test("VISIT-01: a possible match waits; the desk hears only to wait, and the officer decides", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t), a11y = [];
  state.visitors = { suspended: false, desk: false, visits: [], staff: [], list: [], sent: [] };
  const open = async (role, desk = false) => {
    state.role = role; state.visitors.desk = desk;
    const page = await Page.open(chrome.port); t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/visitors` });
    const until = async js => { for (let i = 0; i < 80; i++) { if (await page.eval(js)) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(`${role}, never true: ${js}`); };
    return { page, until };
  };
  const card = name => `document.querySelector('main section[aria-label="${name}"]')`;
  const officer = await open("sro");
  await officer.until(`${card("No-entry list")}?.innerText.includes("Nobody is on the list.")`);
  assert.equal(await officer.page.eval(`Boolean(${card("Sign in a visitor")})`), false, "an officer the principal didn't name doesn't work the desk");
  await officer.page.eval(`document.getElementById("ne-name").value = "Robert Marchetti"; document.getElementById("ne-others").value = "Rocco Bell, "; ${card("No-entry list")}.querySelector("form").requestSubmit()`);
  await officer.until(`${card("No-entry list")}?.innerText.includes("Also Rocco Bell")`);
  assert.deepEqual(state.visitors.sent, [["/api/visitors/no-entry", { personName: "Robert Marchetti", otherNames: ["Rocco Bell"] }]]);

  const desk = await open("school_secretary", true);
  await desk.until(`Boolean(${card("Sign in a visitor")}?.querySelector("form"))`);
  await desk.page.eval(`document.getElementById("vis-name").value = "Robert Marchetti"; document.getElementById("vis-idtype").value = "state_id"; ${card("Sign in a visitor")}.querySelector("form").requestSubmit()`);
  await desk.until(`${card("Waiting for the office")}?.innerText.includes("Please wait for the office.")`);
  assert.ok(await desk.page.eval(`${card("On site now")}.innerText.includes("No visitors are on site.")`));
  assert.equal(await desk.page.eval(`Boolean(${card("Possible matches")} || ${card("No-entry list")}) || document.querySelector("main").innerText.includes("Rocco")`), false, "the desk sees no list and no match");
  await axeScan(desk.page, "visitor waiting", a11y);

  const decider = await open("sro");
  await decider.until(`${card("Possible matches")}?.innerText.includes("Close to Robert Marchetti (also Rocco Bell) on the no-entry list.")`);
  assert.ok(await decider.page.eval(`${card("Possible matches")}.innerText.includes("MARCHETTI, ROBERT, born 1961 (Georgia)") && ${card("Possible matches")}.innerText.includes("Georgia's public offender list: checked against 4 names")`));
  await axeScan(decider.page, "possible matches", a11y);
  await decider.page.eval(`[...${card("Possible matches")}.querySelectorAll("button")].find(b => b.textContent === "Don't let them in").click()`);
  await decider.until(`Boolean(document.querySelector("dialog[open]"))`);
  await decider.page.eval(`[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === "Don't let them in").click()`);
  await decider.until(`${card("Possible matches")}?.innerText.includes("Not let in by Smoke Test")`);
  assert.deepEqual(state.visitors.sent.at(-1), ["/api/visitors/v1/decision", { admit: false }]);
  const told = await open("school_secretary", true);
  await told.until(`${card("Waiting for the office")}?.innerText.includes("The office said no. Decided by Smoke Test.")`);

  // The superintendent's switch is on Safety, and says when the last copy didn't work.
  state.visitors = null; state.role = "superintendent";
  const page = await Page.open(chrome.port); t.after(() => page.close());
  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/sos` });
  for (let i = 0; i < 80 && !(await page.eval(`Boolean(${card("State offender lists")})`)); i++) await new Promise(r => setTimeout(r, 100));
  assert.deepEqual(await page.eval(`(c => [c.querySelector("input").checked, c.innerText.includes("Nothing about a visitor is sent to the state."), c.innerText.includes("The state's site didn't answer. EduOS keeps trying.")])(${card("State offender lists")})`), [true, true, true]);
  await axeScan(page, "state offender lists", a11y);
  assert.equal(a11y.length, 0, JSON.stringify(a11y));
  for (const p of [officer.page, desk.page, decider.page, told.page, page]) assert.deepEqual(p.errors, []);
});

test("VISIT-01: during an alert the desk marks each visitor, the superintendent only reads, and a teacher sees nothing of it", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { liveLockdown = false; server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t), a11y = [];
  const person = (id, visitorName, extra = {}) => ({ id, visitorName, visitorType: "contractor", destination: "gym", hostName: null, waiting: false, signedInAt: "2026-12-01T15:00:00Z", signedOutAt: null, earlierDay: false, mark: null, markedBy: null, markedAt: null, ...extra });
  liveLockdown = true; state.marks = []; state.roster = [person("v1", "Casey Boiler"), person("v2", "Quinn Wait", { waiting: true })];
  state.visitors = { suspended: true, desk: true, visits: [], staff: [], list: [], sent: [] };
  const card = `document.querySelector('main section[aria-label="Visitors on site"]')`;
  const open = async (role, desk) => {
    state.role = role; state.visitors.desk = desk;
    const page = await Page.open(chrome.port); t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/safety` });
    const until = async js => { for (let i = 0; i < 80; i++) { if (await page.eval(js)) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(`${role}, never true: ${js}`); };
    return { page, until };
  };
  const desk = await open("school_secretary", true);
  await desk.until(`${card}?.innerText.includes("Casey Boiler") && ${card}.innerText.includes("Waiting at the front office, not signed in.")`);
  await axeScan(desk.page, "visitors during an alert", a11y);
  await desk.page.eval(`${card}.querySelector('[data-mark="v1 accounted"]').click()`);
  await desk.until(`${card}.innerText.includes("Accounted for, by Smoke Test")`);
  assert.deepEqual(state.marks, [["/api/safety/incidents/inc1/visitors/v1/mark", "accounted"]]);
  assert.equal(await desk.page.eval(`${card}.querySelector('[data-mark="v1 accounted"]').getAttribute("aria-pressed")`), "true");
  await desk.page.eval(`[...${card}.querySelectorAll("button")].find(b => b.textContent === "Open the visitor desk").click()`);
  await desk.until(`document.querySelector("main")?.innerText.includes("New visits are paused")`);

  const district = await open("superintendent", false);
  await district.until(`${card}?.innerText.includes("Casey Boiler")`);
  assert.equal(await district.page.eval(`${card}.querySelectorAll("button").length`), 0, "the superintendent marks nobody");
  const teacher = await open("teacher", false);
  await teacher.until(`Boolean(document.querySelector('main section[aria-label="Roll call"]') || document.querySelectorAll("main section").length > 1)`);
  assert.equal(await teacher.page.eval(`Boolean(${card})`), false);
  assert.equal(a11y.length, 0, JSON.stringify(a11y));
  for (const { page } of [desk, district, teacher]) assert.deepEqual(page.errors, []);
});

test("VISIT-01: badges, an expired volunteer and a warning on the principal's desk", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t), a11y = [];
  const visit = (id, visitorName, extra) => ({ id, visitorName, visitorType: "volunteer", reason: "volunteering", destination: "library", hostName: null, idType: "state_id", signedInAt: "2026-12-01T15:00:00Z", signedInBy: "Sam Secretary",
    signedOutAt: null, signedOutBy: null, earlierDay: false, officeCheck: "clear", badgeNumber: 7, volunteerCheck: null, ...extra });
  state.visitors = { suspended: false, desk: true, staff: [], list: [], sent: [], visits: [visit("v1", "Otto Lapsed", { volunteerCheck: "expired", warnings: ["volunteer_expired"] }), visit("v3", "Nell Unchecked", { volunteerCheck: "needs_id_check" }), visit("v2", "Gale Guardian", { visitorType: "parent_guardian", warnings: ["custody"] })] };
  const card = name => `document.querySelector('main section[aria-label="${name}"]')`;
  const open = async role => {
    state.role = role;
    const page = await Page.open(chrome.port); t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/visitors` });
    const until = async js => { for (let i = 0; i < 80; i++) { if (await page.eval(js)) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(`${role}, never true: ${js}`); };
    return { page, until };
  };
  const lead = await open("principal");
  await lead.until(`${card("Visitors to check on")}?.innerText.includes("Their volunteer certification has expired.") && ${card("Visitors to check on")}.innerText.includes("Check your school's own records")`);
  assert.equal(await lead.page.eval(`${card("Visitors to check on")}.innerText.includes("Nell Unchecked")`), false, "a missing ID check is the desk's flag only");
  await lead.page.eval(`document.getElementById("vis-badge").value = "printed"; ${card("Visitor badges")}.querySelector("form").requestSubmit()`);
  await lead.until(`${card("On site now")}?.innerText.includes("Badge 7")`);
  assert.deepEqual(state.visitors.sent, [["/api/visitors/settings", { badge: "printed" }]]);
  await axeScan(lead.page, "visitor warnings and badges", a11y);
  await lead.page.eval(`${card("On site now")}.querySelector('[aria-label="Print badge for Otto Lapsed"]').click()`);
  await lead.until(`document.querySelector("dialog[open] .print-qr")?.innerText.includes("Otto Lapsed")`);
  await axeScan(lead.page, "visitor badge", a11y);
  const desk = await open("school_secretary");
  await desk.until(`${card("On site now")}?.innerText.includes("Volunteer certification has expired.") && ${card("On site now")}.innerText.includes("Needs ID check: certified before the photo ID check.")`);
  assert.equal(await desk.page.eval(`Boolean(${card("Visitors to check on")} || ${card("Visitor badges")}) || document.querySelector("main").innerText.includes("own records")`), false, "the desk hears nothing about a custody check");
  assert.equal(a11y.length, 0, JSON.stringify(a11y));
  for (const { page } of [lead, desk]) assert.deepEqual(page.errors, []);
});

test("VISIT-01: the desk adds an ID image and can't open it; the principal can", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t), a11y = [];
  state.visitors = { suspended: false, desk: true, idImages: true, staff: [], list: [], sent: [], visits: [] };
  const card = name => `document.querySelector('main section[aria-label="${name}"]')`;
  const open = async role => {
    state.role = role;
    const page = await Page.open(chrome.port); t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/visitors` });
    const until = async js => { for (let i = 0; i < 80; i++) { if (await page.eval(js)) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(`${role}, never true: ${js}`); };
    return { page, until };
  };
  const desk = await open("school_secretary");
  await desk.until(`Boolean(document.getElementById("vis-image"))`);
  await axeScan(desk.page, "sign in with an ID image", a11y);
  await desk.page.eval(`(() => { const t = new DataTransfer(); t.items.add(new File([new Uint8Array(12)], "id.png", { type: "image/png" })); document.getElementById("vis-image").files = t.files;
    document.getElementById("vis-name").value = "Ida Card"; document.getElementById("vis-idtype").value = "passport"; ${card("Sign in a visitor")}.querySelector("form").requestSubmit(); })()`);
  await desk.until(`${card("On site now")}?.innerText.includes("ID image added")`);
  assert.deepEqual(state.visitors.sent[1], ["/api/visitors/v1/id-image", "image/png", 12]);
  assert.equal(await desk.page.eval(`Boolean(${card("ID images")})`), false);
  const lead = await open("principal");
  await lead.until(`Boolean(${card("ID images")}?.querySelector('[aria-label="Open ID: Ida Card"]'))`);
  await lead.page.eval(`${card("ID images")}.querySelector("button").click()`);
  await lead.until(`document.querySelector("dialog[open] img")?.naturalWidth === 1`);
  await axeScan(lead.page, "an ID image", a11y);
  assert.equal(a11y.length, 0, JSON.stringify(a11y));
  for (const { page } of [desk, lead]) assert.deepEqual(page.errors, []);
});

test("VISIT-01: the desk checks the ID of someone who used the tablet, and the principal sets a tablet up", { skip: !CHROME && !required && "Chrome not installed", timeout: 120000 }, async t => {
  const { server, state, port } = await startServer();
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t), a11y = [];
  state.visitors = { suspended: false, desk: true, staff: [], list: [], sent: [], visits: [{ id: "v1", visitorName: "Selma Signin", visitorType: "parent_guardian", reason: "meeting", destination: "front_office", hostName: null, idType: "unchecked",
    byTablet: true, signedInAt: "2026-12-01T15:00:00Z", signedInBy: null, signedOutAt: null, signedOutBy: null, earlierDay: false, officeCheck: "clear", badgeNumber: null, volunteerCheck: null }] };
  const card = name => `document.querySelector('main section[aria-label="${name}"]')`;
  const open = async role => {
    state.role = role;
    const page = await Page.open(chrome.port); t.after(() => page.close());
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/index.html#/visitors` });
    const until = async js => { for (let i = 0; i < 80; i++) { if (await page.eval(js)) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(`${role}, never true: ${js}`); };
    return { page, until };
  };
  const desk = await open("school_secretary");
  await desk.until(`${card("On site now")}?.innerText.includes("by the sign-in tablet") && ${card("On site now")}.innerText.includes("Their ID hasn't been checked.")`);
  await desk.page.eval(`${card("On site now")}.querySelector('[aria-label="Check ID: Selma Signin"]').click()`);
  await desk.until(`Boolean(document.querySelector("dialog[open] #vic-type"))`);
  await axeScan(desk.page, "check a visitor's ID", a11y);
  await desk.page.eval(`document.getElementById("vic-type").value = "passport"; document.getElementById("vic-host").value = "te"; [...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === "Find staff").click()`);
  await desk.until(`Boolean([...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === "Tess Teacher"))`);
  await desk.page.eval(`[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === "Tess Teacher").click(); [...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === "Save").click()`);
  await desk.until(`${card("On site now")}?.innerText.includes("to see Tess Teacher") && !${card("On site now")}.innerText.includes("hasn't been checked")`);
  assert.deepEqual(state.visitors.sent, [["/api/visitors/v1/id-check", { idType: "passport", hostUserId: "u-t1" }]]);
  assert.equal(await desk.page.eval(`Boolean(${card("Sign-in tablets")})`), false);
  const lead = await open("principal");
  await lead.until(`Boolean(${card("Sign-in tablets")})`);
  await lead.page.eval(`[...${card("Sign-in tablets")}.querySelectorAll("button")].find(b => b.textContent === "Set up a tablet").click()`);
  await lead.until(`document.querySelector("dialog[open]")?.innerText.includes("ABCDE-23456") && document.querySelector("dialog[open]").innerText.includes("/visit/")`);
  await axeScan(lead.page, "set up a sign-in tablet", a11y);
  await lead.page.eval(`[...document.querySelectorAll("dialog[open] button")].at(-1).click()`);
  await lead.until(`${card("Sign-in tablets")}?.innerText.includes("Waiting for its code")`);
  await axeScan(lead.page, "sign-in tablets", a11y);
  assert.equal(a11y.length, 0, JSON.stringify(a11y));
  for (const { page } of [desk, lead]) assert.deepEqual(page.errors, []);
});
