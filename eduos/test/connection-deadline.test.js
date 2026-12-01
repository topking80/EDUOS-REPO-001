// Connector and AI provider requests end at an absolute deadline, not only
// after a quiet socket: a server that sends a byte every half second can't
// hold the request open (webhooks got the same fix in 37.7.0, finding 1).
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { request, IntegrationError } from "../src/integrations/http.js";
import { postAiProviderJson } from "../src/ai/provider-egress.js";

async function trickleServer() {
  const open = new Set();
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    const t = setInterval(() => res.write(" "), 200);
    open.add(t); req.on("close", () => { clearInterval(t); open.delete(t); });
  }).listen(0, "127.0.0.1");
  await new Promise(r => server.on("listening", r));
  return { url: `http://127.0.0.1:${server.address().port}/v1`,
    close: () => { for (const t of open) clearInterval(t); server.closeAllConnections(); return new Promise(r => server.close(r)); } };
}

const within = async (promise, ms) => {
  let timer;
  const outcome = await Promise.race([
    promise.then(v => ({ value: v }), e => ({ error: e })),
    new Promise(r => { timer = setTimeout(() => r({ stillOpen: true }), ms); })
  ]);
  clearTimeout(timer);
  return outcome;
};

test("a connector request ends at its deadline even while the server keeps sending", async () => {
  const s = await trickleServer();
  try {
    const started = Date.now();
    const out = await within(request(s.url, { options: { allowInsecureLoopback: true, timeoutMs: 800 } }), 4000);
    assert.equal(out.stillOpen, undefined, "the request was still open 4 s after an 0.8 s deadline");
    assert.ok(out.error instanceof IntegrationError);
    assert.equal(out.error.code, "connector_timeout");
    assert.ok(Date.now() - started < 2000);
  } finally { await s.close(); }
});

test("an AI provider request ends at its deadline even while the server keeps sending", async () => {
  const s = await trickleServer();
  try {
    const out = await within(postAiProviderJson({ url: s.url, allowedHosts: ["127.0.0.1"], headers: {}, body: "{}",
      timeoutMs: 800, allowInsecureLoopback: true }), 4000);
    assert.equal(out.stillOpen, undefined, "the request was still open 4 s after an 0.8 s deadline");
    assert.match(out.error?.message || "", /timed out/);
  } finally { await s.close(); }
});
