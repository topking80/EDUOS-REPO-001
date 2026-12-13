// STATE-01: the curated state index only carries checked, sourced, official links.
import { test } from "node:test";
import assert from "node:assert/strict";
import { JURISDICTIONS, ENTRIES, NATIONAL, CATEGORIES, curatedFor } from "../src/state-index-data.js";

test("all 50 states and DC, once each", () => {
  assert.equal(JURISDICTIONS.length, 51);
  assert.equal(new Set(JURISDICTIONS.map(j => j[0])).size, 51);
  assert.ok(JURISDICTIONS.some(j => j[0] === "DC"));
});

test("every curated link is https, sourced, dated, in a known category and a known state", () => {
  const codes = new Set(JURISDICTIONS.map(j => j[0]));
  for (const [code, list] of Object.entries(ENTRIES)) {
    assert.ok(codes.has(code), code);
    for (const e of list) checkEntry(e, code);
  }
  NATIONAL.forEach(e => checkEntry(e));
  function checkEntry(e, code) {
    assert.ok(CATEGORIES[e.category], e.title);
    for (const u of [e.url, e.source]) assert.match(u, /^https:\/\/[a-z0-9.-]+\.(gov|org|com|net|cc|us)\//, e.title);
    const allowedSourceHosts = ["www.ed.gov", "nfhs.org", "assets.nfhs.org"];
    const stateAgencyHost = { ME: "www.maine.gov", WV: "wvde.us" }[code];
    if (e.category === "agency" && stateAgencyHost) allowedSourceHosts.push(stateAgencyHost);
    assert.ok(allowedSourceHosts.includes(new URL(e.source).hostname), `${e.title}: unrecognized official source`);
    assert.match(e.checked, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test("coverage: agency pages for all 51, athletics associations for all 51 (50 states and DC)", () => {
  const n = cat => Object.values(ENTRIES).filter(l => l.some(e => e.category === cat)).length;
  assert.equal(n("agency"), JURISDICTIONS.length);
  assert.equal(n("athletics"), 51);
});

test("a state with no entries still gets the national directories", () => {
  assert.ok(curatedFor("ZZ").every(e => e.scope === "national") && curatedFor("ZZ").length === NATIONAL.length);
});
