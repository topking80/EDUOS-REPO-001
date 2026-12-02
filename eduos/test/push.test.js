// Push senders against local stand-ins for Apple (HTTP/2) and Google, and the
// relay: tokens are signed correctly, only the generic text is sent, dead
// tokens are reported, temporary failures retry, and the relay checks keys,
// app ids and its rate limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import http2 from "node:http2";
import { createApnsSender, createFcmSender, sendToDevices, createRelaySender, summarize } from "../src/push.js";
import { createRelayHandler, parseRelayKeys } from "../src/push-relay.js";
import { EXTERNAL_TEXT } from "../src/notify-text.js";

const verifyJwt = (token, key, alg) => {
  const [h, c, s] = token.split(".");
  const ok = alg === "ES256"
    ? crypto.verify("sha256", Buffer.from(`${h}.${c}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"))
    : crypto.verify("RSA-SHA256", Buffer.from(`${h}.${c}`), key, Buffer.from(s, "base64url"));
  return ok ? { header: JSON.parse(Buffer.from(h, "base64url")), claims: JSON.parse(Buffer.from(c, "base64url")) } : null;
};

test("Apple: a signed token, the app's topic, only the generic text; 410 and bad tokens are dead, 5xx retries, 403 fails", async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const seen = [];
  const answers = { good: [200, null], gone: [410, { reason: "Unregistered" }], bad: [400, { reason: "BadDeviceToken" }], topic: [400, { reason: "DeviceTokenNotForTopic" }], busy: [503, { reason: "ServiceUnavailable" }], auth: [403, { reason: "InvalidProviderToken" }] };
  const server = http2.createServer();
  server.on("stream", (stream, headers) => {
    let body = ""; stream.setEncoding("utf8"); stream.on("data", c => body += c);
    stream.on("end", () => {
      seen.push({ headers, body });
      const token = headers[":path"].split("/").pop();\n      const name = Object.keys(answers).find(candidate => token.startsWith(candidate));\n      const [status, reply] = answers[name] || [500, null];
      stream.respond({ ":status": status }); stream.end(reply ? JSON.stringify(reply) : undefined);
    });
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const apns = createApnsSender({ keyId: "ABCDEFGHIJ", teamId: "TEAM123456", privateKey: privateKey.export({ type: "pkcs8", format: "pem" }), base: `http://127.0.0.1:${server.address().port}` });
  try {
    const dev = t => ({ token: `${t}xxxxxxxxxxxxxxxxxxxx`, appId: "org.eduos.app", environment: "production" });
    assert.deepEqual(await apns.send(dev("good"), { id: "11111111-2222-4333-8444-555555555555" }), { status: "accepted", code: "ok" });
    const first = seen[0];
    const jwt = verifyJwt(first.headers.authorization.replace("bearer ", ""), publicKey, "ES256");
    assert.ok(jwt, "the token verifies with the key's public half");
    assert.deepEqual([jwt.header.kid, jwt.claims.iss], ["ABCDEFGHIJ", "TEAM123456"]);
    assert.deepEqual([first.headers["apns-topic"], first.headers["apns-push-type"], first.headers["apns-id"]], ["org.eduos.app", "alert", "11111111-2222-4333-8444-555555555555"]);
    assert.deepEqual(JSON.parse(first.body).aps.alert, { title: "EduOS", body: EXTERNAL_TEXT });
    assert.equal((await apns.send(dev("gone"))).status, "dead");
    assert.deepEqual(await apns.send(dev("bad")), { status: "failed", code: "BadDeviceToken" }, "a bad token response can also indicate environment mismatch");
    assert.deepEqual(await apns.send(dev("topic")), { status: "failed", code: "DeviceTokenNotForTopic" }, "topic mismatch is configuration, not proof the token is gone");
    assert.equal((await apns.send(dev("busy"))).status, "pending");
    assert.equal((await apns.send(dev("auth"))).status, "failed");
  } finally { apns.close(); await new Promise(r => server.close(r)); }
});

test("Google: a service-account token, then the message; unregistered is dead, a stale token is fetched again", async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const calls = []; let tokens = 0, stale = true;
  const request = async (url, opts) => {
    calls.push({ url, opts });
    if (url.endsWith("/token")) {
      const assertion = new URLSearchParams(opts.body).get("assertion");
      const jwt = verifyJwt(assertion, publicKey, "RS256");
      assert.ok(jwt); assert.equal(jwt.claims.iss, "push@eduos-test.iam.gserviceaccount.com"); assert.match(jwt.claims.scope, /firebase\.messaging/);
      tokens++;
      return new Response(JSON.stringify({ access_token: `at-${tokens}`, expires_in: 3600 }), { status: 200 });
    }
    const body = JSON.parse(opts.body);
    assert.deepEqual(body.message.notification, { title: "EduOS", body: EXTERNAL_TEXT });
    if (body.message.token.startsWith("stale") && stale) { stale = false; return new Response("{}", { status: 401 }); }
    if (body.message.token.startsWith("gone")) return new Response(JSON.stringify({ error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } }), { status: 404 });
    if (body.message.token.startsWith("wrongproject")) return new Response(JSON.stringify({ error: { status: "NOT_FOUND", message: "Requested entity was not found" } }), { status: 404 });
    if (body.message.token.startsWith("invalidpayload")) return new Response(JSON.stringify({ error: { status: "INVALID_ARGUMENT", message: "Invalid message payload" } }), { status: 400 });
    return new Response(JSON.stringify({ name: "projects/p/messages/1" }), { status: 200 });
  };
  const fcm = createFcmSender({ projectId: "eduos-test", clientEmail: "push@eduos-test.iam.gserviceaccount.com", privateKey: privateKey.export({ type: "pkcs8", format: "pem" }), tokenUrl: "http://t/token", base: "http://f" }, { request });
  const dev = t => ({ token: `${t}-0000000000000000000`, appId: "org.eduos.app" });
  assert.equal((await fcm.send(dev("ok"))).status, "accepted");
  assert.equal((await fcm.send(dev("gone"))).status, "dead");
  assert.deepEqual(await fcm.send(dev("wrongproject")), { status: "failed", code: "NOT_FOUND" }, "a project-level 404 must not retire a device");
  assert.deepEqual(await fcm.send(dev("invalidpayload")), { status: "failed", code: "INVALID_ARGUMENT" }, "a malformed payload must not retire a device");
  assert.equal((await fcm.send(dev("stale"))).status, "pending", "a 401 is retried");
  assert.equal((await fcm.send(dev("stale"))).status, "accepted");
  assert.equal(tokens, 2, "one token, then a new one after the 401");
  assert.ok(calls.some(c => c.url === "http://f/v1/projects/eduos-test/messages:send"));
});

test("FCM rejects project IDs that could alter the outbound endpoint path", () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const key = privateKey.export({ type: "pkcs8", format: "pem" });
  for (const projectId of ["", "../attacker", "Project_123", "https://example.com", "a----", "x".repeat(31)]) {
    assert.throws(() => createFcmSender({ projectId, clientEmail: "push@example.iam.gserviceaccount.com", privateKey: key }), /valid Google Cloud project ID/);
  }
  assert.doesNotThrow(() => createFcmSender({ projectId: "eduos-prod-123", clientEmail: "push@example.iam.gserviceaccount.com", privateKey: key }));
});

test("a person's phones: accepted if any took it; pending if none did but one may; dead ones listed", async () => {
  const fake = map => ({ send: async d => map[d.token] });
  const devs = [{ id: "a", provider: "apns", token: "t1" }, { id: "b", provider: "fcm", token: "t2" }];
  assert.equal((await sendToDevices([], {})).status, "skipped");
  let r = await sendToDevices(devs, { apns: fake({ t1: { status: "accepted", code: "ok" } }), fcm: fake({ t2: { status: "dead", code: "UNREGISTERED" } }) });
  assert.deepEqual([r.status, r.dead], ["accepted", ["b"]]);
  r = await sendToDevices(devs, { apns: fake({ t1: { status: "pending", code: "busy" } }), fcm: fake({ t2: { status: "dead", code: "x" } }) });
  assert.deepEqual([r.status, r.dead], ["pending", ["b"]]);
  r = await sendToDevices(devs, { apns: fake({ t1: { status: "failed", code: "auth" } }) });
  assert.equal(r.status, "failed", "and FCM isn't configured");
  assert.equal(summarize([{ d: { id: "x" }, status: "dead", code: "gone" }]).status, "failed");
});

test("the relay: right key only, allowed app ids only, a rate limit; the client gets one answer per phone", async () => {
  const sent = [];
  const senders = { apns: { send: async d => { sent.push(d); return d.token.startsWith("dead") ? { status: "dead", code: "Unregistered" } : { status: "accepted", code: "ok" }; } } };
  const keys = parseRelayKeys(`riverside:${"r".repeat(40)},lakeside:${"l".repeat(40)}`);
  assert.throws(() => parseRelayKeys("short:abc"), /at least 32/);
  const server = http.createServer(createRelayHandler({ keys, senders, appIds: ["org.eduos.app"], ratePerMinute: 5, log: {} }));
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = (key, body) => fetch(`${url}/v1/send`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const one = { provider: "apns", token: "abcdefabcdefabcdef12", appId: "org.eduos.app" };
    assert.equal((await post("x".repeat(40), { devices: [one] })).status, 401);
    assert.equal((await post("r".repeat(40), { devices: [{ ...one, appId: "com.someone.else" }] })).status, 400);
    assert.equal((await post("r".repeat(40), { devices: [{ ...one, token: "has space in it abcdef" }] })).status, 400);
    // A request can't carry text: extra fields are ignored, the sender builds the fixed text.
    const ok = await post("r".repeat(40), { devices: [{ ...one, title: "About Ava" }], text: "private" });
    assert.equal(ok.status, 200);
    assert.deepEqual(Object.keys(sent.at(-1)).sort(), ["appId", "environment", "provider", "token"]);
    // The client, through the relay: one answer per phone, the dead one listed.
    const client = createRelaySender({ url, key: "l".repeat(40) });
    const r = await client.sendAll([{ id: "p1", ...one }, { id: "p2", ...one, token: "deadbeefdeadbeefdead" }], { id: "11111111-2222-4333-8444-555555555555" });
    assert.deepEqual([r.status, r.dead], ["accepted", ["p2"]]);
    // Five sends a minute per key: lakeside has used two.
    assert.equal((await post("l".repeat(40), { devices: [one, one, one] })).status, 200);
    assert.equal((await post("l".repeat(40), { devices: [one] })).status, 429);
    assert.equal((await post("r".repeat(40), { devices: [one] })).status, 200, "each key has its own limit");
    // A relay that's down: retry later.
    assert.equal((await createRelaySender({ url: "http://127.0.0.1:9", key: "k".repeat(40), timeoutMs: 2000 }).sendAll([{ id: "p", ...one }])).status, "pending");
  } finally { await new Promise(r => server.close(r)); }
});
