import assert from "node:assert/strict";
import { test } from "node:test";
import { curatedFor, JURISDICTIONS } from "../src/state-index-data.js";

test("every state and DC has a curated education agency entry", () => {
  const missing = JURISDICTIONS.filter(([code]) => !curatedFor(code).some(
    entry => entry.category === "agency" && entry.scope === "state"
  )).map(([code]) => code);
  assert.deepEqual(missing, []);
});

test("Maine and West Virginia link to state-published school data", () => {
  for (const [code, domain, path] of [
    ["ME", "www.maine.gov", "/doe/index.php/dashboard"],
    ["WV", "wvde.us", "/data-school-improvement/accountability/data-dashboard"]
  ]) {
    const [entry] = curatedFor(code).filter(item => item.category === "agency");
    assert.ok(entry, `${code} must have an agency entry`);
    assert.equal(new URL(entry.url).protocol, "https:");
    assert.equal(new URL(entry.url).hostname, domain);
    assert.equal(new URL(entry.url).pathname, path);
    assert.equal(new URL(entry.source).hostname, domain);
    assert.match(entry.checked, /^\d{4}-\d{2}-\d{2}$/);
  }
});
