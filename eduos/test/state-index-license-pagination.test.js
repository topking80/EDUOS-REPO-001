import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../src/state-routes.js", import.meta.url), "utf8");
const web = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");

function fixture() {
  const handlers = new Map(), queries = [], reads = [];
  const app = Object.fromEntries(["get", "post", "put"].map(method => [method, (path, ...fns) => handlers.set(method + " " + path, fns.at(-1))]));
  const actor = { districtId: "district-fixture", userId: "supt-fixture", role: "superintendent" };
  const noop = () => {};
  const dataset = Array.from({ length: 1001 }, (_, i) => ({ id: String(i).padStart(4, "0"), state_code: "TX", status: "self_reported",
    license_number: `TX-${i}`, license_type: "Teaching", days_left: 0, name: "Fixture" }));
  const ctx = {
    app, rateLimit: () => noop, requireSession: noop, requireCsrf: noop,
    withTenantTransaction: (_, fn) => fn({}),
    audit: (_, req, action, entity, id, note) => reads.push(note),
    rows: async (_, sql, params) => {
      queries.push({ sql, params });
      // Keep the stub faithful to the SQL's cap and offset; the real database test checks tie ordering.
      const limit = Number(sql.match(/LIMIT (\d+)/)[1]);
      const offset = params[3] || 0;
      return dataset.slice(offset, offset + limit);
    },
    sendError: (_, __, error) => { throw error; },
    STATE_NAME: { TX: "Texas" }
  };
  runInNewContext(source.replace(/^import .*;$/gm, "").replace("export function registerStateRoutes", "function registerStateRoutes") + "\nregisterStateRoutes(app);", ctx);
  const request = async (query = {}) => {
    const out = { status: 200 };
    const res = { setHeader: noop, status(n) { out.status = n; return this; }, json(body) { out.body = body; } };
    await handlers.get("get /api/licenses")({ actor, query }, res, noop);
    return out;
  };
  return { request, queries, reads };
}

test("staff licenses return a bounded, stable page and say when more records exist", async () => {
  const { request, queries, reads } = fixture();
  for (const q of [{}, { status: "self_reported" }, { expiringWithin: "90" }]) {
    const first = (await request(q)).body;
    assert.equal(first.data.length, 1000);
    assert.equal(first.pagination.page, 1);
    assert.equal(first.pagination.hasMore, true);
    const second = (await request({ ...q, page: "2" })).body;
    assert.equal(second.data.length, 1);
    assert.equal(second.data[0].id, "1000");
    assert.equal(second.pagination.page, 2);
    assert.equal(second.pagination.hasMore, false);
    assert.equal(new Set([...first.data, ...second.data].map(x => x.id)).size, 1001);
    const [firstQuery, secondQuery] = queries.slice(-2);
    assert.match(firstQuery.sql, /ORDER BY l\.expires_on NULLS LAST,u\.display_name,l\.id LIMIT 1001 OFFSET \$4::bigint/);
    assert.deepEqual([...firstQuery.params], ["district-fixture", q.expiringWithin ? 90 : null, q.status || null, 0]);
    assert.deepEqual([...secondQuery.params], ["district-fixture", q.expiringWithin ? 90 : null, q.status || null, 1000]);
    assert.deepEqual(reads.slice(-2), ["n=1000", "n=1"]);
  }
  const third = (await request({ page: "3" })).body;
  assert.equal(third.data.length, 0);
  assert.equal(third.pagination.hasMore, false);
});

test("staff license pagination rejects invalid page numbers before any query", async () => {
  const { request, queries } = fixture();
  for (const page of ["0", "-1", "1.5", "1e3", "1\n", ["2"], "9007199254740991"]) {
    const invalid = await request({ page });
    assert.equal(invalid.status, 400, JSON.stringify(page));
    assert.equal(invalid.body.error, "invalid_page");
  }
  assert.equal(queries.length, 0);
});

test("web license paging preserves the filter, announces more results, and resets on filter changes", async () => {
  const start = web.indexOf("VIEWS.licenses = "), end = web.indexOf("async function verifyLicense", start);
  assert.ok(start >= 0 && end > start);
  const state = { me: { role: "principal" }, licFilter: "unverified" };
  const paths = [], VIEWS = {};
  const find = (tree, label) => {
    if (Array.isArray(tree)) return tree.map(x => find(x, label)).find(Boolean);
    if (tree?.tag === "button" && tree.children.includes(label)) return tree;
    return tree?.children ? find(tree.children, label) : undefined;
  };
  runInNewContext(web.slice(start, end), {
    state, VIEWS,
    api: { get: async path => {
      paths.push(path);
      const page = state.licPage || 1;
      return { data: [], pagination: { page, hasMore: page === 1 } };
    } },
    h: (tag, attrs, ...children) => ({ tag, attrs, children }),
    back: () => null, empty: () => null,
    openView: (_, patch) => Object.assign(state, patch)
  });
  let view = await VIEWS.licenses();
  assert.equal(paths.at(-1), "/api/licenses?status=self_reported");
  assert.match(JSON.stringify(view), /More licenses available/);
  assert.equal(find(view, "Previous page"), undefined);
  find(view, "Next page").attrs.onclick();
  view = await VIEWS.licenses();
  assert.equal(paths.at(-1), "/api/licenses?status=self_reported&page=2");
  assert.equal(find(view, "Next page"), undefined);
  assert.ok(find(view, "Previous page"));
  find(view, "Expiring within 90 days").attrs.onclick();
  assert.equal(state.licPage, 1);
  await VIEWS.licenses();
  assert.equal(paths.at(-1), "/api/licenses?expiringWithin=90");
});
