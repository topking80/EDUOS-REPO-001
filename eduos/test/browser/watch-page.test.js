// WATCH-01 slice 1: the viewer page at /watch/ under the production Content
// Security Policy, against a small mock API: signed out it offers the sign-in
// options that are on; signed in it shows the viewer and signs out with the
// CSRF token, lists and removes passkeys, buys a pass in the sandbox and opens a stream.
// Every state passes axe (WCAG 2.2 A/AA) at phone and desktop width.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { cspDirectives } from "../../src/csp.js";
import { CHROME, startChrome, Page, sleep } from "./cdp.js";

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
    if (pathname === "/api/viewer/providers") return json(res, 200, { data: [{ id: "google", label: "Google" }, { id: "apple", label: "Apple" }, { id: "microsoft", label: "Microsoft" }] });
    if (pathname === "/api/viewer/me") return state.signedIn ? json(res, 200, { data: { displayName: "Grace Gran", email: "gran@example.test", signedInWith: "Google" } }) : json(res, 401, { error: "authentication_required" });
    if (pathname === "/api/viewer/passkeys") return json(res, 200, { data: state.removed ? [] : [{ id: "p1", name: "Gran's phone", createdAt: "2026-12-20T00:00:00Z", lastUsedAt: null }] });
    if (pathname === "/api/viewer/passkeys/p1/remove" && req.method === "POST") { state.removeCsrf = req.headers["x-csrf-token"]; state.removed = true; res.writeHead(204); return res.end(); }
    if (pathname === "/api/viewer/events") return json(res, 200, { data: [{ eventId: "e1", title: "Fall musical", kind: "play", school: "Maple High", startsAt: "2026-12-21T23:00:00Z",
      endsAt: "2026-12-22T01:00:00Z", live: true, access: "paid_pass", passes: [{ ticketTypeId: "t1", kind: "stream_pass", priceCents: 500, currency: "USD" }],
      rating: { average: 4.5, count: 2 } }] });
    if (pathname === "/api/viewer/shows") return json(res, 200, { data: { new: [], popular: [{ eventId: "e1", title: "Fall musical", kind: "play", school: "Maple High",
      startsAt: "2026-12-21T23:00:00Z", endsAt: "2026-12-22T01:00:00Z", live: true, access: "paid_pass", passes: [], recorded: false, rating: { average: 4.5, count: 2 } }] } });
    if (pathname === "/api/viewer/recordings") return json(res, 200, { data: [{ eventId: "r1", title: "Winter concert", kind: "concert", school: "Maple High", startsAt: "2026-12-18T23:00:00Z",
      availableUntil: "2027-01-31T00:00:00Z", access: "free", passes: [] }] });
    if (pathname === "/api/viewer/events/r1/recording/access" && req.method === "POST") { state.recordingCsrf = req.headers["x-csrf-token"];
      const expiresAt = new Date(Date.now() + 900e3).toISOString();
      return json(res, 200, { data: { playbackEnabled: true, eventId: "r1", accessMode: "free", token: "t.s", expiresAt,
        playback: { provider: "mux", hlsUrl: "https://stream.mux.com/winterConcertRec01.m3u8?token=a.b.c", expiresAt }, playbackReason: null } }); }
    const body = () => new Promise(r => { let b = ""; req.on("data", c => { b += c; }); req.on("end", () => r(b ? JSON.parse(b) : {})); });
    if (pathname === "/api/viewer/events/e1/rating" && req.method === "PUT") return body().then(b => { state.rating = { csrf: req.headers["x-csrf-token"], ...b }; json(res, 200, { data: b }); });
    if (pathname === "/api/viewer/passes" && req.method === "GET") return json(res, 200, { data: state.bought ? [{ orderId: "o1", status: "paid", passKind: "stream_pass", eventId: "e1",
      title: "Fall musical", school: "Maple High", startsAt: "2026-12-21T23:00:00Z", totalCents: 500, currency: "USD", paymentId: "pay1", paymentStatus: "succeeded" }] : [] });
    if (pathname === "/api/viewer/passes" && req.method === "POST") return body().then(b => { state.buy = { csrf: req.headers["x-csrf-token"], ...b };
      json(res, 201, { data: { order: { id: "o1", status: "payment_pending", totalCents: 500, currency: "USD" }, payment: { id: "pay1", status: "requires_confirmation", sandbox: true, redirectUrl: null }, replayed: false } }); });
    if (pathname === "/api/viewer/passes/o1/confirm" && req.method === "POST") return body().then(b => { state.confirm = b; state.bought = true;
      json(res, 200, { data: { status: "succeeded", receipt: { number: "R-20261220-0123456789" } } }); });
    if (pathname === "/api/viewer/events/e1/access" && req.method === "POST" && !state.bought) return json(res, 403, { error: "stream_pass_required" });
    if (pathname === "/api/viewer/events/e1/access" && req.method === "POST") { state.watchCsrf = req.headers["x-csrf-token"];
      const expiresAt = new Date(Date.now() + 900e3).toISOString();
      return json(res, 200, { data: { playbackEnabled: true, eventId: "e1", accessMode: "paid_pass", token: "t.s", expiresAt,
        playback: state.noService ? null : { provider: "mux", hlsUrl: "https://stream.mux.com/fallMusical01.m3u8?token=a.b.c", expiresAt }, playbackReason: null } }); }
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
    await waitFor("document.getAnimations().length === 0", `${label}: motion finished`);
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
  assert.match(await page.eval(`document.querySelector("#eventList li").textContent`), /Fall musical.*Maple High.*\$5\.00 · ★ 4\.5 \(2 ratings\).*Live now/);
  assert.equal(await page.eval(`document.getElementById("popular").hidden`), false, "the Popular list shows");
  assert.equal(await page.eval(`document.getElementById("newShows").hidden`), true, "an empty New list stays hidden");
  assert.equal(await page.eval(`document.querySelector("select.rate")`), null, "no Rate list without a pass");
  assert.equal(await page.eval(`document.querySelector("#passkeyList li span").textContent`), "Gran's phone");
  await axe("signed in");
  assert.match(await page.eval(`document.getElementById("noPasses").textContent`), /haven't bought a pass/);

  // On a short phone screen the answer to a press shows where the viewer is looking, not at the end of the page.
  await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 600, deviceScaleFactor: 1, mobile: true });
  const inView = id => page.eval(`(() => { const r = document.getElementById("${id}").getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; })()`);
  const focusOn = () => page.eval(`document.activeElement?.getAttribute("aria-label")`);
  assert.equal(await page.eval(`getComputedStyle(document.querySelector("#eventList button")).fontSize`), "16px", "buttons use the page's text size");
  await page.eval(`document.querySelector('button[aria-label="Watch Fall musical"]').scrollIntoView(); document.querySelector('button[aria-label="Watch Fall musical"]').click()`);
  await waitFor(`document.getElementById("status").textContent === "You need a pass to watch this event."`, "the refusal without a pass");
  await waitFor("document.getAnimations().length === 0", "the message settled");
  assert.ok(await page.eval("document.documentElement.scrollHeight > innerHeight * 1.5"), "the page is long enough to test this");
  assert.ok(await inView("status"), "the refusal is in view");
  await axe("refused");

  await page.eval(`document.querySelector('button[aria-label$="for Fall musical"][aria-label^="Buy event pass"]').click()`);
  await waitFor(`!document.getElementById("checkout").hidden`, "the checkout card");
  assert.deepEqual([state.buy.csrf, state.buy.ticketTypeId], ["csrf-1", "t1"]);
  assert.match(state.buy.idempotencyKey, /^watch-[0-9a-f-]{36}$/);
  assert.equal(await page.eval(`document.activeElement?.id`), "checkout", "focus moves to the checkout card");
  assert.ok(await page.eval(`document.querySelector("#eventList li").contains(document.getElementById("checkout"))`), "the checkout opens inside its event");
  assert.equal(await page.eval(`document.getElementById("status").textContent`), "", "the next press clears the last message");
  await page.eval(`document.getElementById("payCancel").click()`);
  assert.equal(await focusOn(), "Watch Fall musical", "Not now goes back to the event");
  await page.eval(`document.querySelector('button[aria-label^="Buy event pass"]').click()`);
  await waitFor(`!document.getElementById("checkout").hidden`, "the checkout card again");
  await axe("checkout");
  await page.eval(`document.getElementById("payTest").click()`);
  await waitFor(`document.getElementById("status").textContent === "Paid. Receipt R-20261220-0123456789."`, "paying");
  assert.equal(await focusOn(), "Watch Fall musical", "paying goes back to the event");
  assert.deepEqual(state.confirm, { testOutcome: "sandbox_success" });
  await waitFor(`(document.querySelector("#passList li")?.textContent || "").includes("Paid")`, "the pass listed as paid");
  // With a paid pass the viewer can rate the show (db/365).
  await waitFor(`Boolean(document.querySelector('#eventList select[aria-label="Your stars for Fall musical"]'))`, "the Rate list");
  await page.eval(`(() => { const s = document.querySelector('#eventList select.rate'); s.value = "5"; s.dispatchEvent(new Event("change")); })()`);
  await waitFor(`document.getElementById("status").textContent === "Thanks. You gave Fall musical 5 of 5 stars."`, "rating the show");
  assert.deepEqual(state.rating, { csrf: "csrf-1", stars: 5 });
  // Headless Chrome may not play HLS itself; stand in for a browser that does (Safari, newer Chrome).
  await page.eval(`window.__realCanPlay = HTMLMediaElement.prototype.canPlayType; HTMLMediaElement.prototype.canPlayType = t => t === "application/vnd.apple.mpegurl" ? "maybe" : "";`);
  await page.eval(`document.querySelector('button[aria-label="Watch Fall musical"]').click()`);
  await waitFor(`!document.getElementById("player").hidden`, "the player card");
  assert.equal(state.watchCsrf, "csrf-1", "opening a stream sends the CSRF token");
  assert.equal(await page.eval(`document.getElementById("video").hidden`), false, "the video player shows");
  assert.ok(await page.eval(`document.querySelector("#eventList li").contains(document.getElementById("player"))`), "the player opens inside its event");
  assert.equal(await page.eval(`document.getElementById("video").getAttribute("src")`), "https://stream.mux.com/fallMusical01.m3u8?token=a.b.c");
  await axe("watching");
  await page.eval(`HTMLMediaElement.prototype.canPlayType = () => "";`);
  await page.eval(`document.querySelector('button[aria-label="Watch Fall musical"]').click()`);
  await waitFor(`document.getElementById("playerNote").textContent.includes("this browser can't play the stream")`, "the note for a browser without HLS");
  assert.equal(await page.eval(`document.getElementById("video").hidden`), true);
  await page.eval(`HTMLMediaElement.prototype.canPlayType = window.__realCanPlay; document.getElementById("playerClose").click()`);
  assert.equal(await page.eval(`document.getElementById("video").getAttribute("src")`), null, "closing stops the video");
  assert.equal(await focusOn(), "Watch Fall musical", "closing goes back to the event");
  // A recorded show (db/361) opens the same player through its own access check.
  assert.match(await page.eval(`document.querySelector("#recordingList li").textContent`), /Winter concert.*Maple High.*Recorded.*Watch until.*Free/);
  await page.eval(`HTMLMediaElement.prototype.canPlayType = t => t === "application/vnd.apple.mpegurl" ? "maybe" : "";`);
  await page.eval(`document.querySelector('button[aria-label="Watch the recording of Winter concert"]').click()`);
  await waitFor(`!document.getElementById("player").hidden`, "the player card for the recording");
  assert.equal(state.recordingCsrf, "csrf-1", "opening a recording sends the CSRF token");
  assert.ok(await page.eval(`document.querySelector("#recordingList li").contains(document.getElementById("player"))`), "the player opens inside the recording");
  assert.match(await page.eval(`document.getElementById("playerWhat").textContent`), /^Recording of Winter concert, Maple High\./);
  assert.equal(await page.eval(`document.getElementById("video").getAttribute("src")`), "https://stream.mux.com/winterConcertRec01.m3u8?token=a.b.c");
  await axe("watching a recording");
  await page.eval(`HTMLMediaElement.prototype.canPlayType = window.__realCanPlay; document.getElementById("playerClose").click()`);
  assert.equal(await focusOn(), "Watch the recording of Winter concert", "closing goes back to the recording");
  const motion = () => page.eval(`(() => { const c = document.getElementById("checkout"); c.hidden = false; const n = getComputedStyle(c).animationName; c.hidden = true; return n; })()`);
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  assert.equal(await motion(), "open", "the card moves as it opens");
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  assert.equal(await motion(), "none", "nothing moves under reduced motion");
  await page.send("Emulation.setEmulatedMedia", { features: [] });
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

test("the viewer page's video stops when the player is hidden", { skip: !CHROME && !required && "Chrome not installed (set EDUOS_REQUIRE_BROWSER=1 to require it)", timeout: 90000 }, async t => {
  assert.ok(CHROME, "EDUOS_REQUIRE_BROWSER=1 but no Chrome found (set CHROME_PATH)");
  const state = { signedIn: true, bought: true };
  const { server, port } = await startServer(state);
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const chrome = await startChrome(t);
  const page = await Page.open(chrome.port);
  t.after(() => page.close());
  const waitFor = async (expr, what) => { for (let i = 0; i < 100; i++) { if (await page.eval(expr).catch(() => false)) return; await sleep(100); } assert.fail(`timed out: ${what}`); };
  const watch = `document.querySelector('button[aria-label="Watch Fall musical"]').click()`;
  // A real clip stands in for the stream, so the browser itself says whether it is playing. Muted only so Chrome lets it start without a tap.
  const playing = async () => {
    state.signedIn = true; state.noService = false;
    await page.send("Page.navigate", { url: `http://127.0.0.1:${port}/watch/` });
    await waitFor(`Boolean(document.querySelector('button[aria-label="Watch Fall musical"]'))`, "the event");
    await page.eval(`HTMLMediaElement.prototype.canPlayType = () => "maybe"; ${watch}`);
    await waitFor(`!document.getElementById("player").hidden`, "the player card");
    await page.eval(`(() => { const v = document.getElementById("video"); v.muted = v.loop = true; v.src = "/app/lesson-media/tone-base.wav"; return v.play().then(() => true); })()`);
    assert.equal(await page.eval(`document.getElementById("video").paused`), false, "the clip is playing");
  };

  await t.test("signing out", async () => {
    await playing();
    await page.eval(`document.getElementById("signout").click()`);
    await waitFor(`document.getElementById("status").textContent === "Signed out."`, "signing out");
    assert.equal(await page.eval(`document.getElementById("video").paused`), true, "the video stops");
  });
  await t.test("opening an event whose school has no streaming service", async () => {
    await playing();
    state.noService = true;
    await page.eval(watch);
    await waitFor(`document.getElementById("video").hidden`, "the note in place of the video");
    assert.equal(await page.eval(`document.getElementById("video").paused`), true, "the earlier video stops");
  });
});
