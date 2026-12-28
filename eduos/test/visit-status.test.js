import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { setImmediate as settle } from "node:timers/promises";

const source = readFileSync(new URL("../public/visit/visit.js", import.meta.url), "utf8");
const modes = ["normal", "lateActive", "late401", "latePause", "fresh401", "freshPause",
  "during401", "duringPause", "post401", "post409", "reverse", "first401", "firstPause"];

for (const mode of modes) test("visitor tablet status order: " + mode, async () => {
  const elements = {}, gets = [], posts = [], timers = new Map();
  let poll, focus, id = 0;
  const el = key => elements[key] ??= {
    hidden: key !== "pair", value: "", append() {}, focus() { focus = key; },
    reset() { for (const field of ["name", "type", "reason", "place"]) el(field).value = ""; },
    addEventListener(event, callback) { this[event] = callback; }
  };
  const reply = (status, data) => ({ status, ok: status < 400, json: async () => ({ data }) });
  function fetch(url, options) {
    if (options.method === "GET") return new Promise(resolve => gets.push(resolve));
    assert.equal(url, "/api/visitor-tablet/visits");
    return new Promise(resolve => posts.push({ resolve, ...JSON.parse(options.body) }));
  }
  runInNewContext(source, {
    document: { getElementById: el }, crypto: { randomUUID: () => String(++id) },
    Option: class {}, fetch, setInterval(fn) { poll = fn; },
    setTimeout(fn) { timers.set(++id, fn); return id; }, clearTimeout(key) { timers.delete(key); }
  });
  async function status(kind, index = 0) {
    const [resolve] = gets.splice(index, 1);
    resolve(reply(kind === "pair" ? 401 : 200, { schoolName: "Sample", suspended: kind === "paused" }));
    await settle();
  }
  function screen(key) {
    assert.deepEqual(["pair", "paused", "entry", "done"].filter(k => !el(k).hidden), [key]);
  }
  function submit() {
    el("name").value = "Sample Visitor";
    for (let i = 0; i < 2; i++) el("visitForm").submit({ preventDefault() {} });
  }
  await status("entry");
  screen("entry");
  submit();
  posts[0].resolve(reply(201, { outcome: "signed_in" }));
  await settle();
  screen("done");
  el("next").click();
  screen("entry");
  const restriction = mode.endsWith("401") ? "pair" : "paused";
  if (mode.startsWith("first") || mode === "reverse") {
    poll();
    await status(restriction, mode === "reverse" ? 1 : 0);
    screen(restriction); // A newer pending request must not delay a restriction.
    if (mode === "reverse") { await status("entry"); screen("paused"); }
    return;
  }
  if (mode === "normal") await status("entry");
  submit();
  assert.equal(posts.length, 2);
  assert.notEqual(posts[0].requestId, posts[1].requestId);
  if (mode.startsWith("during")) { await status(restriction); screen(restriction); }
  if (mode.startsWith("post")) {
    posts[1].resolve(reply(Number(mode.slice(4)), {}));
    await settle();
    await status(restriction, 1);
    await status("entry");
    screen(restriction);
    return;
  }
  posts[1].resolve(reply(201, { outcome: "waiting" }));
  await settle();
  if (mode.startsWith("during")) { screen(restriction); return; }
  screen("done");
  assert.equal(focus, "done");
  assert.equal(el("doneh").textContent, "Please wait for the office");
  assert.equal(el("name").value, "");
  if (mode === "normal") {
    assert.equal(gets.length, 0);
    el("next").click();
    await status("paused");
    screen("paused");
    return;
  }
  await status(["late401", "latePause"].includes(mode) ? restriction : "entry");
  screen("done");
  const fresh = mode.startsWith("fresh");
  await status(fresh ? restriction : "entry");
  screen(fresh ? restriction : "done");
  if (fresh) assert.equal(timers.size, 0);
  assert.equal(posts.length, 2);
});
