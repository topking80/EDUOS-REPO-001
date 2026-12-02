// CS-04: nothing in the server or the app opens a LocalSend-style discovery
// socket or port, so no learner name or device is announced on the network.
// Class Share moves files only through the node's signed-in HTTP API.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const walk = (dir, ext) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d =>
  d.isDirectory() ? walk(path.join(dir, d.name), ext) : ext.some(e => d.name.endsWith(e)) ? [path.join(dir, d.name)] : []);
const DISCOVERY = [/["']node:dgram["']|require\(["']dgram["']\)|from ["']dgram["']/, /\b53317\b/, /addMembership\(/, /224\.0\.0\.167/, /\bRawDatagramSocket\b/, /\/api\/localsend\//];

// The one UDP socket allowed: the clock check (src/clock-check.js) sends one
// unicast query to the configured time server and reads its answer. It never
// listens on a port, broadcasts or joins a multicast group.
const UDP_ALLOWED = new Set([path.join("src", "clock-check.js")]);

it("no discovery sockets, LocalSend port, multicast group or LocalSend API in the server or the app", () => {
  const files = [...walk("src", [".js"]), ...walk("public", [".js", ".html"]), ...walk("mobile/flutter/lib", [".dart"])];
  assert.ok(files.length > 50, "looked at the code");
  const hits = files.flatMap(f => { const t = fs.readFileSync(f, "utf8");
    return DISCOVERY.filter((r, i) => !(i === 0 && UDP_ALLOWED.has(f))).filter(r => r.test(t)).map(r => `${f}: ${r}`); });
  assert.deepEqual(hits, []);
});

it("the clock check's UDP socket only asks one time server: no listening port, broadcast or multicast", () => {
  const t = fs.readFileSync(path.join("src", "clock-check.js"), "utf8");
  for (const r of [/\.bind\(/, /setBroadcast\(/, /addMembership\(/, /setMulticast/, /255\.255\.255\.255/, /\b22[4-9]\.\d|\b23\d\.\d/]) assert.doesNotMatch(t, r);
  assert.match(t, /socket\.send\(request, Number\(port\), address/);
});
