import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const worker = readFileSync(new URL("../public/app/sw.js", import.meta.url), "utf8");
const origin = "https://fixture.invalid";

function offlineWorker(files) {
  const handlers = new Map();
  runInNewContext(worker, {
    URL, Response, location: { origin },
    self: { addEventListener: (event, handler) => handlers.set(event, handler) },
    caches: { match: async path => files.get(path) },
    fetch: async () => { throw new TypeError("Network unavailable"); }
  });
  return (path, mode) => {
    let response;
    handlers.get("fetch")({
      request: { url: origin + path, method: "GET", mode },
      respondWith: value => { response = value; }
    });
    return response;
  };
}

const shell = () => new Response("<!doctype html><title>EduOS</title>", { headers: { "Content-Type": "text/html" } });

test("offline app navigation falls back to the cached shell", async () => {
  const fetchOffline = offlineWorker(new Map([["/app/index.html", shell()]]));
  const response = await fetchOffline("/app/account", "navigate");
  assert.equal(response.status, 200);
  assert.match(await response.text(), /EduOS/);
});

test("offline cached assets keep their own response", async () => {
  const css = new Response("body {}", { headers: { "Content-Type": "text/css" } });
  const fetchOffline = offlineWorker(new Map([["/app/app.css", css], ["/app/index.html", shell()]]));
  assert.equal(await fetchOffline("/app/app.css?v=1", "same-origin"), css);
});

test("offline uncached assets never receive the app shell", async () => {
  const fetchOffline = offlineWorker(new Map([["/app/index.html", shell()]]));
  const response = await fetchOffline("/app/icons/not-cached.svg", "no-cors");
  assert.equal(response.type, "error");
});

test("offline navigation with no cached shell returns a network error", async () => {
  const fetchOffline = offlineWorker(new Map());
  const response = await fetchOffline("/app/account", "navigate");
  assert.equal(response?.type, "error");
});
