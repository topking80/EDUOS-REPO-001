// WATCH-01 slice 1: the viewer page at /watch/ under the production Content
// Security Policy, against a small mock API: signed out it offers the sign-in
// options that are on; signed in it shows the viewer and signs out with the
// CSRF token, and lists and removes passkeys. Both states pass axe (WCAG 2.2 A/AA) at phone and desktop width.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { cspDirectives } from "../../src/csp.js";
import { CHROME, startChrome, Page, sleep } from "./cdp.js";

const PUBLIC = new URL("../../public/", import.meta.url);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const kebab = k => k.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);
const CSP = Object.entries(cspDirectives).map(([k, v]) => `${kebab(k)} ${v.join(" ")}`).join("; ");
const AXE_PATH = process.env.EDUOS_AXE_PATH && fs.existsSync(process.env.EDUOS_AXE_PATH) ? process.env.EDUOS_AXE_PATH : null;
const AXE_SOURCE = AXE_PATH ? fs.readFileSync(AXE_PATH, "utf8") : null;
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];
const required = process.env.EDUOS_REQUIRE_BROWSER === "1";

function startServer(state) {
  const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, "http://x");
    if (pathname === "/api/viewer/providers") return json(res, 200, { data: [{ id: "google", label: "Google" }, { id: "apple", label: "Apple" }, { id: "microsoft", label: "Microsoft" }] });
    if (pathname === "/api/viewer/me") return state.signedIn ? json(res, 200, { data: { displayName: "Grace Gran", email: "gran@example.test", signedInWith: "Google" } }) : json(res, 401, { error: "authentication_required" });
    if (pathname === "/api/viewer/passkeys") return json(res, 200, { data: state.removed ? [] : [{ id: "p1", name: "Gran's phone", createdAt: "2026-12-20T00:00:00Z", lastUsedAt: null }] });
    if (pathname === "/api/viewer/passkeys/p1/remove" && req.method === "POST") { state.removeCsrf = req.headers["x-csrf-token"]; state.removed = true; res.writeHead(204); return res.end(); }
    if (pathname === "/api/viewer/events") return json(res, 200, { data: [{ eventId: "e1", title: "Fall musical", kind: "play", school: "Maple High", startsAt: "2026-12-21T23:00:00Z",
      endsAt: "2026-12-22T01:00:00Z", live: true, access: "paid_pass", passes: [{ kind: "stream_pass", priceCents: 500, currency: "USD" }] }] });
    if (pathname === "/api/csrf") return json(res, 200, { csrfToken: "csrf-1" });
    if (pathname === "/auth/logout" && req.method === "POST") { state.logoutCsrf = req.headers["x-csrf-token"]; state.signedIn = false; res.writeHead(204); return res.end(); }
    const file = new URL(pathname.endsWith("/") ? `${pathname.slice(1)}index.html` : pathname.slice(1), PUBLIC);
    if (!file.href.startsWith(PUBLIC.href) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": TYPES[path.extname(file.pathname)] || "application/octet-stream", "content-security-policy": CSP });
    fs.createReadStream(file).pipe(res);
  });
  server.unref();
  return new Promise(r => server.listen(0, "127.0.0.1", () => r({ server, port: server.address().port })));
}

test("the viewer page signs in and out, under the CSP, and passes axe", { skip: !CHROME && !required && "Chrome not installed (set EDUOS_REQUIRE_BROWSER=1 to require it)", timeout: 90000 }, async t => {
  assert.ok(CHROME, "EDUOS_REQUIRE_BROWSER=1 but no Chrome found (set CHROME_PATH)");
  assert.ok(AXE_SOURCE || process.env.EDUOS_REQUIRE_AXE !== "1", "EDUOS_REQUIRE_AXE=1 but axe-core was not found (set EDUOS_AXE_PATH)");
  const state = { signedIn: false };
  const { server, port } = await startServer(state);
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  const page = await Page.open(chrome.port);
  t.after(() => page.close());
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.__csp=[];document.addEventListener('securitypolicyviolation',e=>window.__csp.push(e.violatedDirective+' '+(e.blockedURI||'')))" });
  // During a reload the old document can be gone before the new one has its elements, so an error is "not yet".
  const waitFor = async (expr, what) => { for (let i = 0; i < 100; i++) { if (await page.eval(expr).catch(() => false)) return; await sleep(100); } assert.fail(`timed out: ${what}`); };
  const axe = async label => {
    if (!AXE_SOURCE) return;
    for (const width of [390, 1280]) {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
      if (!(await page.eval("Boolean(window.axe)"))) await page.send("Runtime.evaluate", { expression: AXE_SOURCE });
      const found = await page.eval(`window.axe.run(document, { runOnly: { type: "tag", values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ["violations"] })
        .then(r => r.violations.map(v => v.id + ": " + v.nodes.map(n => n.target.join(" ")).join(", ")))`);
      assert.deepEqual(found, [], `${label} at ${width}px`);
      assert.ok(await page.eval("document.documentElement.scrollWidth <= window.innerWidth"), `${label} doesn't scroll sideways at ${width}px`);
    }
  };

  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/watch/` });
  await waitFor(`document.querySelectorAll("#providers a.button").length === 3`, "the sign-in options");
  assert.deepEqual(await page.eval(`[...document.querySelectorAll("#providers a")].map(a => [a.textContent, a.getAttribute("href")])`),
    [["Continue with Google", "/auth/viewer/google/login"], ["Continue with Apple", "/auth/viewer/apple/login"], ["Continue with Microsoft", "/auth/viewer/microsoft/login"]]);
  assert.equal(await page.eval(`document.getElementById("passkeySignIn").hidden`), false, "passkey sign-in is offered where the browser has passkeys");
  await axe("signed out");

  state.signedIn = true;
  await page.send("Page.reload");
  await waitFor(`!document.getElementById("account").hidden`, "the signed-in view");
  assert.equal(await page.eval(`document.getElementById("name").textContent`), "Grace Gran");
  await waitFor(`!document.getElementById("passkeys").hidden && !document.getElementById("events").hidden`, "the events and passkeys cards");
  assert.match(await page.eval(`document.querySelector("#eventList li").textContent`), /Fall musical.*Maple High.*\$5\.00.*Live now/);
  assert.equal(await page.eval(`document.querySelector("#passkeyList li span").textContent`), "Gran's phone");
  await axe("signed in");
  await page.eval(`document.querySelector("#passkeyList button").click()`);
  await waitFor(`document.getElementById("status").textContent === "Removed Gran's phone."`, "removing a passkey");
  assert.equal(state.removeCsrf, "csrf-1", "removing sends the CSRF token");
  await page.eval(`document.getElementById("signout").click()`);
  await waitFor(`document.getElementById("status").textContent === "Signed out."`, "signing out");
  assert.equal(state.logoutCsrf, "csrf-1", "sign-out sends the CSRF token");
  assert.equal(await page.eval(`document.activeElement?.id`), "signin", "focus moves to the sign-in card");

  assert.deepEqual(await page.eval("window.__csp"), [], "the policy blocked something");
  assert.deepEqual(page.errors, [], "uncaught errors");
});
