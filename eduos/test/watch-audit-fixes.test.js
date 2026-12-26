import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { signStreamToken, verifyStreamToken } from "../src/event-streaming.js";
import { sealSecrets } from "../src/commerce/secrets.js";

const secret = "synthetic-watch-test-key".repeat(2);
Object.assign(process.env, {
  DATABASE_URL: "postgresql://u@127.0.0.1:1/db", PUBLIC_ORIGIN: "http://localhost",
  OIDC_ISSUER: "https://idp.example.test", OIDC_CLIENT_ID: "eduos-test", OIDC_CLIENT_SECRET: "test-secret",
  OIDC_REDIRECT_URI: "http://localhost/auth/callback", COMMERCE_SECRETS_KEY: secret
});
const { pool } = await import("../src/db.js");
const { registerEventStreamingRoutes } = await import("../src/event-streaming-routes.js");
const { registerViewerWatchRoutes } = await import("../src/viewer-watch.js");
const { playbackFor, muxPlayback } = await import("../src/stream-playback.js");
const now = Date.UTC(2026, 11, 22), id = "00000000-0000-4000-8000-000000000001";
const routes = new Map();
const register = (path, ...handlers) => routes.set(path, handlers.at(-1));
const app = { get: register, post: register, put: register, patch: register };
registerEventStreamingRoutes(app);
registerViewerWatchRoutes(app, { requireSession() {} });

function fixture(t) {
  t.mock.method(Date, "now", () => now);
  const state = {
    stream: { id: "s", event_id: id, district_id: "d", audience: "public", access_mode: "paid_pass",
      live_enabled: true, media_consent_required: true, provider_event_ref: "live" },
    recording: { stream_id: "s", recording_id: "r", playback_id: "recorded", published_at: new Date(now - 1000) },
    pass: true, count: 0
  };
  function row(sql) {
    if (sql.includes("eduos_viewer_recording_place")) return state.recording && { district_id: "d", school_id: "school" };
    if (sql.includes("eduos_viewer_event_place")) return { district_id: "d", school_id: "school" };
    if (sql.includes("eduos_viewer_buyer_user")) return { id: "u" };
    if (sql.includes("FROM school_events")) return { id, status: "published", school_id: "school" };
    if (sql.includes("FROM event_streams")) return state.stream;
    if (sql.includes("eduos_stream_recording_available")) return state.recording;
    if (sql.includes("FROM event_ticket_orders")) return state.pass && {};
    if (sql.includes("eduos_media_unconsented_count")) return { n: state.count };
    if (sql.includes("eduos_stream_playback_secret")) return state.provider;
    if (!/^(BEGIN|COMMIT|ROLLBACK|SELECT set_config|INSERT INTO audit_events)/.test(sql)) assert.fail(sql);
  }
  const query = async sql => ({ rows: [row(sql)].filter(Boolean) });
  t.mock.method(pool, "query", query);
  t.mock.method(pool, "connect", async () => ({ query, release() {} }));
  state.call = async (role, type, token) => {
    const viewer = role === "viewer";
    const actor = viewer ? { viewerId: "v" } : { role, userId: "u", districtId: "d", schoolId: "school" };
    const path = token ? "stream/verify" : type === "recording" ? "recording/access" : viewer ? "access" : "stream/access";
    const handler = routes.get(`/api/${viewer ? "viewer/" : ""}events/:id/${path}`);
    const res = { status(n) { this.code = n; return this; }, setHeader() {}, json(body) { this.body = body; } };
    await handler({ actor, params: { id }, query: { type, token } }, res, e => { throw e; });
    return res.body.data ?? [res.code, res.body.error];
  };
  return state;
}

test("recording access and Mux expire together at the whole-second cutoff", async t => {
  const db = fixture(t);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  db.provider = { provider: "mux", secrets_enc: sealSecrets(secret, "d", "stream", {
    signingKeyId: "key", signingPrivateKey: privateKey.export({ type: "pkcs1", format: "pem" })
  }) };
  for (const role of ["parent", "viewer"]) {
    for (const seconds of [15, 60]) {
      const cutoff = now + seconds * 1000;
      db.recording.available_until = new Date(cutoff);
      const grant = await db.call(role, "recording");
      assert.equal(Date.parse(grant.expiresAt), cutoff);
      const jwt = new URL(grant.playback.hlsUrl).searchParams.get("token");
      assert.equal(JSON.parse(Buffer.from(jwt.split(".")[1], "base64url")).exp, cutoff / 1000);
      assert.equal(verifyStreamToken(grant.token, secret, {}, { nowMs: cutoff }).reason, "stream_token_expired");
    }
    for (const ms of [-1, 0, 999]) {
      db.recording.available_until = new Date(now + ms);
      assert.deepEqual(await db.call(role, "recording"), [404, "recording_not_found"]);
    }
  }
  for (const expiry of ["invalid", new Date(now).toISOString()]) {
    assert.throws(() => muxPlayback({}, expiry), /stream_token_expired/);
    assert.deepEqual(await playbackFor(null, {}, expiry), { playback: null, reason: "stream_token_expired" });
    assert.throws(() => signStreamToken({}, secret, 900, { maxExpiresAt: expiry }), /stream_token_window_expired/);
  }
  assert.equal(Date.parse(signStreamToken({}, secret, 1.9).expiresAt), now + 1000);
});

const mismatch = [403, "stream_token_scope_mismatch"];
for (const role of ["parent", "pupil", "teacher", "superintendent", "viewer"]) {
  test(role + " verification rechecks current access and recording identity", async t => {
    const db = fixture(t);
    for (const type of ["live", "recording"]) {
      const { token } = await db.call(role, type);
      const { claims } = verifyStreamToken(token, secret);
      assert.equal(claims.tokenType, type);
      const verify = () => db.call(role, undefined, token);
      const valid = await verify();
      assert.equal(valid.valid, true);
      if (role !== "viewer") {
        assert.equal(valid.tokenType, type);
        assert.equal(valid.recordingId, claims.recordingId);
      }
      assert.deepEqual(await db.call(role, type, signStreamToken({ ...claims, streamId: "other" }, secret).token), mismatch);
      assert.deepEqual(await db.call(role, type === "live" ? "recording" : "live", token), mismatch);
      for (const tokenType of [undefined, "other"]) {
        assert.deepEqual(await db.call(role, undefined, signStreamToken({ ...claims, tokenType }, secret).token), mismatch);
      }
      db.count = 1;
      assert.deepEqual(await verify(), [409, "media_consent_masking_required"]);
      const source = type === "live" ? db.stream : db.recording;
      source.unconsented_minors_masked = true;
      assert.equal((await verify()).masked, true);
      db.count = 0;
      db.pass = false;
      if (role === "superintendent") assert.equal((await verify()).valid, true);
      else assert.deepEqual(await verify(), [403, "stream_pass_required"]);
      db.pass = true;
      db.stream.audience = "district";
      if (role === "superintendent") assert.equal((await verify()).valid, true);
      else assert.deepEqual(await verify(), role === "viewer" ? [404, "stream_not_found"] : [403, "district_stream_audience_required"]);
      db.stream.audience = "public";
      if (type === "live") {
        db.stream.live_enabled = false;
        assert.deepEqual(await verify(), [403, "stream_live_kill_switch_off"]);
        db.stream.live_enabled = true;
        if (role === "parent") assert.deepEqual(await db.call("driver", type, token), [403, "stream_access_forbidden"]);
      } else {
        assert.equal(claims.recordingId, "r");
        assert.equal(claims.recordingPublishedAt, db.recording.published_at.toISOString());
        db.recording.recording_id = "replacement";
        assert.deepEqual(await verify(), mismatch);
        db.recording.recording_id = "r";
        db.recording.published_at = new Date(now);
        assert.deepEqual(await verify(), mismatch);
        db.recording = null;
        assert.deepEqual(await verify(), [404, "recording_not_found"]);
      }
    }
  });
}

const script = readFileSync(new URL("../public/watch/watch.js", import.meta.url), "utf8");
const A = { eventId: "1", title: "A" }, B = { eventId: "1", title: "B", recorded: true };
const response = (status, body) => ({ status, ok: status === 200, json: async () => body });
const success = src => response(200, { data: { expiresAt: "2030-01-01T00:00:00Z", playback: { hlsUrl: src } } });
const refusal = response(403, { error: "stream_pass_required" });

function player() {
  const nodes = {}, timers = new Set(), requests = [];
  let stops = 0;
  const node = id => nodes[id] ??= {
    hidden: true, addEventListener(name, fn) { this[name] = fn; },
    closest() { return this; }, querySelector() { return this; }, append() {}, focus() {},
    pause() { stops++; }, load() {}, canPlayType: () => "maybe",
    removeAttribute(name) { delete this[name]; }, getAttribute(name) { return this[name]; }
  };
  const ctx = vm.createContext({
    window: {}, document: { getElementById: node, addEventListener() {} }, AbortController,
    setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); },
    fetch(path, { signal }) {
      if (path === "/api/viewer/me") return new Promise(() => {});
      const request = Promise.withResolvers();
      requests.push({ path, signal, ...request });
      return request.promise;
    }
  });
  vm.runInContext(script, ctx);
  async function start(event, renewing = false) {
    const done = renewing ? ctx.openStream(event, true) : ctx.watch(event, node(event.title));
    const csrf = requests.shift();
    csrf.resolve(response(200, { csrfToken: "csrf" }));
    await new Promise(resolve => setImmediate(resolve));
    const request = requests.shift();
    assert.equal(request.signal, csrf.signal);
    return { ...request, done };
  }
  const snapshot = () => ({
    current: vm.runInContext("current", ctx), hidden: nodes.video.hidden, src: nodes.video.src,
    status: node("status").textContent, note: node("playerNote").textContent, what: node("playerWhat").textContent,
    closed: node("player").hidden, timers: [...timers], stops
  });
  return { ctx, nodes, requests, start, snapshot };
}

for (const action of ["playerClose", "signout", "switch"]) {
  for (const late of [success("late"), refusal]) {
    test(action + " ignores late renewal " + late.status, async () => {
      const p = player();
      const first = await p.start(A);
      first.resolve(success("A"));
      await first.done;
      const oldTimer = p.snapshot().timers[0];
      const lateRequest = await p.start(A, true);
      if (action === "switch") {
        const next = await p.start(B);
        next.resolve(success("B"));
        await next.done;
      } else p.nodes[action].click();
      assert.equal(lateRequest.signal.aborted, true);
      const before = p.snapshot();
      const switched = action === "switch";
      assert.equal(before.current, switched ? B : null);
      assert.equal(before.src, switched ? "B" : undefined);
      assert.equal(before.hidden, !switched);
      assert.equal(before.timers.length, switched ? 1 : 0);
      const pending = p.requests.length;
      lateRequest.resolve(late);
      await lateRequest.done;
      oldTimer();
      assert.equal(p.requests.length, pending);
      assert.deepEqual(p.snapshot(), before);
    });
  }
}

test("stopping during CSRF or initial access prevents a late open or offline message", async () => {
  const p = player();
  const done = p.ctx.watch(A, p.nodes.playerClose);
  const csrf = p.requests.shift();
  p.ctx.stopPlayer();
  assert.equal(csrf.signal.aborted, true);
  csrf.resolve(response(200, { csrfToken: "csrf" }));
  await done;
  assert.equal(p.requests.length, 0);
  for (const late of [success("A"), refusal, null]) {
    const pending = await p.start(A);
    p.ctx.stopPlayer();
    const before = p.snapshot();
    if (late) pending.resolve(late);
    else pending.reject(new DOMException("Cancelled", "AbortError"));
    await pending.done;
    assert.deepEqual(p.snapshot(), before);
  }
});
