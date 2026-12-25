import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../src/state-routes.js", import.meta.url), "utf8");
const web = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");

function fixture(today, instant) {
  const handlers = new Map();
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [instant])); }
  }
  const noop = () => {};
  const app = Object.fromEntries(["get", "post", "put"].map(method => [method, (path, ...fns) => handlers.set(method + " " + path, fns.at(-1))]));
  const actor = { districtId: "district-fixture", userId: "supt-fixture", role: "superintendent" };
  class HttpError extends Error { constructor(status, code) { super(code); this.status = status; } }
  const calls = [];
  const ctx = { app, Date: Clock, URL, rateLimit: () => noop, requireSession: noop, requireCsrf: noop,
    withTenantTransaction: (_, fn) => fn({}), audit: noop, rows: async () => [],
    one: async (_, sql, params) => {
      calls.push([sql, params]);
      if (sql.includes("eduos_district_today")) {
        assert.deepEqual([...params], [actor.districtId]);
        return { today };
      }
      if (sql.includes("INSERT INTO district_state_entries")) return { id: "entry" };
      throw new Error("Unexpected SQL");
    },
    validId: () => true, cleanText: (s, max) => typeof s === "string" && s.trim().length > 0 && s.length <= max,
    HttpError, sendError: (res, _, err) => res.status(err.status || 500).json({ error: err.message }),
    STATE_NAME: { TX: "Texas" }, CATEGORIES: { agency: "Agency" }, JURISDICTIONS: [], ENTRIES: {}, NATIONAL: [], curatedFor: () => [] };
  runInNewContext(source.replace(/^import .*;$/gm, "").replace("export function registerStateRoutes", "function registerStateRoutes") + "\nregisterStateRoutes(app);", ctx);
  const request = async (method, body = {}, route) => {
    const result = {};
    const res = { setHeader: noop, status(n) { result.status = n; return this; }, json(b) { result.body = b; } };
    const path = route ?? (method === "get" ? "/api/states/:code" : "/api/states/:code/entries");
    await handlers.get(method + " " + path)({ actor, params: { code: "TX" }, body }, res, noop);
    return result;
  };
  return { request, calls };
}

for (const [day, instant, future] of [
  ["2026-12-19", "2026-12-18T18:00:00Z", "2026-12-20"],
  ["2026-12-18", "2026-12-19T02:00:00Z", "2026-12-19"]
]) {
  test(`state entry dates follow district day ${day}, not UTC ${instant}`, async () => {
    const { request } = fixture(day, instant);
    const entry = { category: "agency", title: "Fixture source", url: "https://example.invalid", verifiedOn: day };
    assert.equal((await request("post", entry)).status, 201);
    assert.equal((await request("post", { ...entry, verifiedOn: future })).status, 400);
    assert.equal((await request("post", { ...entry, verifiedOn: "2025-13-01" })).status, 400);
    const detail = await request("get");
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.districtToday, day);
  });
}

test("state entry form uses the district date for both default and maximum", async () => {
  const start = web.indexOf("async function addStateEntry("), end = web.indexOf("VIEWS.licenses =", start);
  assert.ok(start >= 0 && end > start);
  let fields;
  const add = runInNewContext(web.slice(start, end) + "\naddStateEntry", {
    h: (tag, attrs, ...children) => ({ tag, attrs, children }),
    localDay: () => "2026-12-18",
    dialogForm: async (_, build) => { fields = build().fields.flat(Infinity); return null; }
  });
  await add({ name: "Texas", districtToday: "2026-12-19" }, { label: "Agency" });
  const date = fields.find(f => f.attrs?.id === "se-c");
  assert.equal(date.attrs.value, "2026-12-19");
  assert.equal(date.attrs.max, "2026-12-19");
});

test("state, category and link validation rejects malformed values before queries", async () => {
  const { request, calls } = fixture("2026-12-24", "2026-12-24T12:00:00Z");
  const entry = { category: "agency", title: "Fixture source", url: "https://example.invalid", verifiedOn: "2026-12-24" };
  const license = { stateCode: "TX", number: "Fixture", type: "Teaching" };
  for (const invalid of ["constructor", "__proto__", ["TX"], 1]) {
    assert.equal((await request("put", { stateCode: invalid }, "/api/district/state")).status, 400);
    assert.equal((await request("post", { ...license, stateCode: invalid }, "/api/licenses")).status, 400);
    assert.equal((await request("put", { ...license, stateCode: invalid }, "/api/licenses/:id")).status, 400);
  }
  for (const category of ["constructor", "__proto__", ["agency"], 1]) {
    const rejected = await request("post", { ...entry, category });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.body.error, "invalid_state_entry");
  }
  for (const invalid of ["HTTPS://example.invalid", " https://example.invalid ", "https://example.invalid\n", "https://example.invalid/a b", ["https://example.invalid"]]) {
    assert.equal((await request("post", { ...entry, url: invalid })).status, 400);
    assert.equal((await request("post", { ...entry, sourceUrl: invalid })).status, 400);
  }
  assert.equal(calls.length, 0, "invalid values never reach the database");
  assert.equal((await request("post", { ...entry, sourceUrl: "https://example.invalid/source?q=1" })).status, 201);
});
