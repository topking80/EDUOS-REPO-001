import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const bridge = readFileSync(new URL("../public/api-bridge.js", import.meta.url), "utf8");

function fragment(start, end) {
  const a = bridge.indexOf(start);
  const b = bridge.indexOf(end, a);
  assert.ok(a >= 0 && b > a, "the legacy console test must exercise the real code");
  return bridge.slice(a, b);
}

function fixture() {
  const subscriptions = [
    { id: "a", url: "https://a.example.test/hooks", status: "active" },
    { id: "b", url: "https://b.example.test/hooks", status: "disabled" },
  ];
  const ext = { webhooks: { enabled: false, eventTypes: [], data: subscriptions }, deliveries: null };
  const requests = new Map();
  const rendered = [];
  const API = {
    actor: { role: "it_admin" },
    request(url) {
      const match = /^\/api\/webhooks\/([ab])\/deliveries$/.exec(url);
      assert.ok(match, "fixtures accept only read-only delivery history requests");
      return new Promise((resolve, reject) => requests.set(match[1], { resolve, reject }));
    },
  };
  const markup = fragment('    if(tab==="webhooks"){\n      const w=ext.webhooks;', '    if(tab==="command"){');
  const action = fragment('    if(a==="webhook-deliveries"){', '    if(a==="webhook-disable"){');
  const renderStart = fragment("  function render(tab){", '    const role=API.actor?.role||""');
  const screen = runInNewContext(`
    let activeTab="webhooks";
    function panel(tab){ ${markup} }
    ${renderStart}
      if(tab==="webhooks")rendered.push(panel(tab));
    }
    ({ render, open: async id => { const a="webhook-deliveries"; ${action} } });
  `, { ext, API, rendered, esc: String, fmtDate: String });
  return { ...screen, requests, rendered, details: () => rendered.at(-1)?.split('id="api-webhook-history">')[1] ?? "" };
}

test("delivery history stays tied to the last selected subscription", async () => {
  const f = fixture();
  const first = f.open("a");
  assert.match(f.details(), /a\.example\.test.*Loading deliveries/s);
  const second = f.open("b");
  assert.match(f.details(), /b\.example\.test.*Loading deliveries/s);
  f.requests.get("b").resolve({ data: [{ eventType: "assignment.created" }] });
  await second;
  assert.match(f.details(), /b\.example\.test.*assignment\.created/s);
  f.requests.get("a").resolve({ data: [{ eventType: "pupil.enrolled" }] });
  await first;
  assert.doesNotMatch(f.details(), /a\.example\.test|pupil\.enrolled/);
  assert.match(f.rendered.at(-1), /data-id="b" aria-pressed="true"/);
});

test("delivery history distinguishes an error from an empty history", async () => {
  const f = fixture();
  const first = f.open("a");
  f.requests.get("a").reject(new Error("Offline"));
  await first;
  assert.match(f.details(), /Could not load delivery history/);
  assert.doesNotMatch(f.details(), /No deliveries yet/);
  const retry = f.open("a");
  f.requests.get("a").resolve({ data: [] });
  await retry;
  assert.match(f.details(), /No deliveries yet/);
});

test("a late delivery-history response does not reopen the Webhooks tab", async () => {
  const f = fixture();
  const opening = f.open("a");
  f.render("home");
  const before = f.rendered.length;
  f.requests.get("a").resolve({ data: [] });
  await opening;
  assert.equal(f.rendered.length, before);
  f.render("webhooks");
  assert.equal(f.details(), "");
});
