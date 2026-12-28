// VISIT-01: the front-desk sign-in tablet's page at /visit/ under the production Content Security Policy, against a small
// mock API: it pairs with a code, signs one visitor in, tells another only to wait, clears itself, and pauses in a lockdown.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { cspDirectives } from "../../src/csp.js";
import { CHROME, startChrome, Page } from "./cdp.js";

const PUBLIC = new URL("../../public/", import.meta.url);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wav": "audio/wav" };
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
    if (pathname.startsWith("/api/visitor-tablet")) {
      let raw = ""; req.on("data", c => { raw += c; });
      return req.on("end", () => {
        const b = raw ? JSON.parse(raw) : null;
        if (req.method === "POST" && req.headers["x-eduos-visitor-tablet"] !== "1") return json(res, 401, { error: "tablet_not_paired" });
        if (pathname.endsWith("/pair")) { if (b.code !== "ABCDE-23456") return json(res, 400, { error: "code_not_valid" }); state.paired = true; return json(res, 201, { data: { paired: true } }); }
        if (!state.paired) return json(res, 401, { error: "tablet_not_paired" });
        if (pathname.endsWith("/visits")) { state.visits.push(b); return json(res, 201, { data: { outcome: b.visitorName === "Quincy Underhill" ? "waiting" : "signed_in" } }); }
        json(res, 200, { data: { schoolName: "Maple Elementary", suspended: state.suspended } });
      });
    }
    const file = new URL(pathname.endsWith("/") ? `${pathname.slice(1)}index.html` : pathname.slice(1), PUBLIC);
    if (!file.href.startsWith(PUBLIC.href) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": TYPES[path.extname(file.pathname)] || "application/octet-stream", "content-security-policy": CSP });
    fs.createReadStream(file).pipe(res);
  });
  server.unref();
  return new Promise(r => server.listen(0, "127.0.0.1", () => r({ server, port: server.address().port })));
}

test("the sign-in tablet pairs, signs a visitor in, tells another to wait and keeps nothing on the screen", { skip: !CHROME && !required && "Chrome not installed (set EDUOS_REQUIRE_BROWSER=1 to require it)", timeout: 90000 }, async t => {
  assert.ok(CHROME, "EDUOS_REQUIRE_BROWSER=1 but no Chrome found (set CHROME_PATH)");
  assert.ok(AXE_SOURCE || process.env.EDUOS_REQUIRE_AXE !== "1", "EDUOS_REQUIRE_AXE=1 but axe-core was not found (set EDUOS_AXE_PATH)");
  const state = { paired: false, suspended: false, visits: [] };
  const { server, port } = await startServer(state);
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t), page = await Page.open(chrome.port);
  t.after(() => page.close());
  await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/visit/` });
  const until = async js => { for (let i = 0; i < 80; i++) { if (await page.eval(js).catch(() => false)) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(`never true: ${js}`); };
  const shown = id => `document.getElementById("${id}")?.hidden === false`;
  const axe = async label => {
    if (!AXE_SOURCE) return;
    if (!(await page.eval("Boolean(window.axe)"))) await page.send("Runtime.evaluate", { expression: AXE_SOURCE });
    const found = await page.eval(`window.axe.run(document, { runOnly: { type: "tag", values: ${JSON.stringify(AXE_TAGS)} } }).then(r => r.violations.map(v => v.id + ": " + v.nodes.map(n => n.target.join(" ")).join(", ")))`);
    assert.deepEqual(found, [], label);
  };
  await until(shown("pair")); await axe("pairing");
  await page.eval(`document.getElementById("code").value = "WRONG"; document.getElementById("pairForm").requestSubmit()`);
  await until(`document.getElementById("message").textContent.includes("isn't valid")`);
  await page.eval(`document.getElementById("code").value = "ABCDE-23456"; document.getElementById("pairForm").requestSubmit()`);
  await until(`${shown("entry")} && document.getElementById("school").textContent === "Maple Elementary"`); await axe("the form");
  const fill = name => page.eval(`document.getElementById("name").value = "${name}"; document.getElementById("type").value = "contractor"; document.getElementById("reason").value = "repair"; document.getElementById("place").value = "gym";
    document.getElementById("visitForm").requestSubmit(); document.getElementById("visitForm").requestSubmit()`);
  await fill("Selma Signin");
  await until(`${shown("done")} && document.getElementById("doneh").textContent === "You're signed in"`); await axe("signed in");
  assert.equal(await page.eval(`document.activeElement.id`), "done");
  assert.equal(await page.eval(`document.getElementById("name").value + document.getElementById("type").value`), "", "nothing of the visitor stays");
  // Hold the next status body until the second confirmation has rendered.
  await page.eval(`(() => {
    const original = window.fetch;
    const gate = new Promise(resolve => { window.releaseStatus = resolve; });
    window.statusHeld = false;
    window.fetch = async (...args) => {
      window.fetch = original;
      const response = await original(...args);
      const body = await response.json();
      window.statusHeld = true;
      await gate;
      return { ok: response.ok, status: response.status, json: async () => body };
    };
  })()`);
  await page.eval(`document.getElementById("next").click()`);
  await until(shown("entry"));
  await until("window.statusHeld");
  await fill("Quincy Underhill");
  await until(`${shown("done")} && document.getElementById("doneh").textContent === "Please wait for the office"`);
  await page.eval("window.releaseStatus(); new Promise(resolve => requestAnimationFrame(() => resolve(true)))");
  assert.equal(await page.eval(shown("done")), true, "a delayed pre-submit status cannot reopen entry");
  assert.equal(await page.eval("document.activeElement.id"), "done");
  assert.deepEqual(state.visits.map(({ requestId, ...v }) => v), ["Selma Signin", "Quincy Underhill"].map(visitorName => ({ visitorName, visitorType: "contractor", reason: "repair", destination: "gym" })), "a double press sends one visit");
  assert.notEqual(state.visits[0].requestId, state.visits[1].requestId);
  state.suspended = true;
  await page.eval(`document.getElementById("next").click()`);
  await until(shown("paused")); await axe("paused");
  assert.deepEqual(page.errors, []);
});
