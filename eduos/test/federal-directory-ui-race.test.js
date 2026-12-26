import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const web = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const start = web.indexOf("async function federalDistrictsCard("), end = web.indexOf("// ATH-14", start);
assert.ok(start >= 0 && end > start);
const safe = web.match(/^const safe = .*$/m)[0];

function page(name, nextOffset = null) {
  return { data: { release: { reportingYear: "2024-2025" },
    records: [{ name, city: null, website: null }], nextOffset } };
}

async function fixture() {
  const nodes = [], requests = [], toasts = [];
  const h = (tag, attrs, ...children) => {
    const node = { tag, attrs, children, value: "", hidden: false, disabled: false, isConnected: true,
      append(...kids) { this.children.push(...kids); },
      replaceChildren(...kids) { this.children = kids; },
      setAttribute(key, value) { this.attrs[key] = value; },
      removeAttribute(key) { delete this.attrs[key]; }
    };
    nodes.push(node);
    return node;
  };
  const api = { get(path) {
    if (path === "/api/directory/districts?state=TN") return Promise.resolve(page("First district", 25));
    return new Promise((resolve, reject) => requests.push({ path, resolve, reject }));
  } };
  const card = runInNewContext(safe + "\n" + web.slice(start, end) + "\nfederalDistrictsCard", {
    h, api, toast: msg => toasts.push(msg), pageHost: () => null
  });
  await card({ code: "TN", name: "Tennessee" });
  const list = nodes.find(n => n.tag === "ul");
  const form = nodes.find(n => n.tag === "form");
  const input = nodes.find(n => n.tag === "input");
  const more = nodes.find(n => n.tag === "button" && n.children[0] === "Show more");
  const search = value => { input.value = value; return form.attrs.onsubmit({ preventDefault() {} }); };
  const labels = () => list.children.map(row => typeof row.children[0] === "string"
    ? row.children[0] : row.children[0].children[0].children[0]);
  return { list, more, requests, search, labels, toasts };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test("a second Show more is ignored until its request finishes", async () => {
  const { list, more, requests, labels } = await fixture();
  const first = more.onclick();
  const second = more.onclick();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, "/api/directory/districts?state=TN&offset=25");
  assert.equal(more.disabled, true);
  assert.equal(list.attrs["aria-busy"], "true");
  requests[0].resolve(page("Second district"));
  await Promise.all([first, second]);
  assert.deepEqual(labels(), ["First district", "Second district"]);
  assert.equal(more.hidden, true);
  assert.equal(more.disabled, false);
  assert.equal(list.attrs["aria-busy"], undefined);
});

test("a late search cannot replace the results or controls of the latest search", async () => {
  const { list, more, requests, search, labels } = await fixture();
  search("alpha");
  search("beta");
  assert.equal(requests[0].path, "/api/directory/districts?state=TN&offset=0&q=alpha");
  assert.equal(requests[1].path, "/api/directory/districts?state=TN&offset=0&q=beta");
  requests[1].resolve(page("Beta district", 25));
  await settle();
  requests[0].resolve(page("Alpha district"));
  await settle();
  assert.deepEqual(labels(), ["Beta district"]);
  assert.equal(more.hidden, false);
  assert.equal(list.attrs["aria-busy"], undefined);
  const next = more.onclick();
  assert.equal(requests[2].path, "/api/directory/districts?state=TN&offset=25&q=beta");
  requests[2].resolve(page("Beta district 2"));
  await next;
  assert.deepEqual(labels(), ["Beta district", "Beta district 2"]);
});

test("a search supersedes an old page and ignores its stale error", async () => {
  const { list, more, requests, search, labels, toasts } = await fixture();
  const stalePage = more.onclick();
  search("alpha");
  requests[0].reject(new Error("offline"));
  await stalePage;
  assert.deepEqual(toasts, []);
  assert.equal(more.disabled, true);
  assert.equal(list.attrs["aria-busy"], "true");
  requests[1].resolve(page("Alpha district", 25));
  await settle();
  const latePage = more.onclick();
  search("beta");
  requests[3].resolve(page("Beta district"));
  await settle();
  requests[2].resolve(page("Old alpha page", 50));
  await latePage;
  assert.deepEqual(labels(), ["Beta district"]);
  assert.equal(more.hidden, true);
});

test("failed searches and pages stay retryable without mixing old query results", async () => {
  const { list, more, requests, search, labels, toasts } = await fixture();
  search("alpha");
  requests[0].reject(new Error("offline"));
  await settle();
  assert.deepEqual(labels(), ["Couldn't load districts. Search again."]);
  assert.equal(more.hidden, true);
  assert.equal(list.attrs["aria-busy"], undefined);
  search("alpha");
  requests[1].resolve(page("Alpha district", 25));
  await settle();
  const failed = more.onclick();
  requests[2].reject(new Error("offline"));
  await failed;
  assert.deepEqual(labels(), ["Alpha district"]);
  assert.deepEqual(toasts, ["Couldn't load districts. Try again."]);
  assert.equal(more.disabled, false);
  assert.equal(more.hidden, false);
  const retry = more.onclick();
  assert.equal(requests[3].path, requests[2].path);
  requests[3].resolve(page("Alpha district 2"));
  await retry;
  assert.deepEqual(labels(), ["Alpha district", "Alpha district 2"]);
});
