// The push relay (db/214, src/push.js). The publisher of the EduOS app runs
// this with the app's Apple and Google credentials, so a self-hosted district
// server can send pushes without holding them: it sets
// NOTIFY_PUSH_ADAPTER=relay, PUSH_RELAY_URL and the PUSH_RELAY_KEY it was given.
//
//   PUSH_RELAY_KEYS="riverside:<32+ chars>,lakeside:<32+ chars>" \
//   APNS_KEY_ID=... APNS_TEAM_ID=... APNS_PRIVATE_KEY_FILE=AuthKey.p8 \
//   FCM_SERVICE_ACCOUNT_FILE=service-account.json PUSH_APP_IDS=org.eduos.app \
//   node src/push-relay.js            (listens on PUSH_RELAY_PORT, default 8090)
//
// POST /v1/send  Authorization: Bearer <key>
//   { id?, devices: [{ provider: "apns"|"fcm", token, environment?, appId }] }  (at most 20)
//   -> { results: [{ status: "accepted"|"dead"|"pending"|"failed", code }] }, in order
//
// The relay sends only the fixed text ("You have a new EduOS notification..."):
// a request can't carry any, so a district server can't use it to send
// anything else. It keeps nothing: no tokens, no log of who was sent what (it
// logs the key's name and counts). Each key gets PUSH_RELAY_RATE_PER_MINUTE
// device sends a minute (default 600).
import http from "node:http";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pushSendersFromEnv } from "./push.js";

const MAX_BODY = 64 * 1024, MAX_DEVICES = 20;
const APP_ID = /^[A-Za-z0-9._-]{3,120}$/;

export function parseRelayKeys(value) {
  const keys = String(value || "").split(",").map(x => x.trim()).filter(Boolean).map(x => {
    const i = x.indexOf(":"); const name = x.slice(0, i), key = x.slice(i + 1);
    if (i < 1 || !/^[a-z0-9._-]{1,64}$/i.test(name) || key.length < 32) throw new Error("PUSH_RELAY_KEYS entries are name:key with a key of at least 32 characters");
    return { name, digest: crypto.createHash("sha256").update(key).digest() };
  });
  if (!keys.length) throw new Error("PUSH_RELAY_KEYS is required");
  return keys;
}

/** The request handler. senders: { apns?, fcm? }; appIds: the app ids allowed. */
export function createRelayHandler({ keys, senders, appIds, ratePerMinute = 600, log = console, now = () => Date.now() }) {
  const buckets = new Map();
  const who = header => {
    const m = /^Bearer (\S{32,512})$/.exec(header || "");
    if (!m) return null;
    const d = crypto.createHash("sha256").update(m[1]).digest();
    let found = null;
    for (const k of keys) if (crypto.timingSafeEqual(k.digest, d)) found = k; // every key compared
    return found;
  };
  const allow = (name, n) => {
    const t = now(), b = buckets.get(name) || { tokens: ratePerMinute, at: t };
    b.tokens = Math.min(ratePerMinute, b.tokens + ((t - b.at) / 60_000) * ratePerMinute); b.at = t;
    if (b.tokens < n) { buckets.set(name, b); return false; }
    b.tokens -= n; buckets.set(name, b); return true;
  };
  const reply = (res, status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
  const validDevice = d => d && typeof d === "object" && ["apns", "fcm"].includes(d.provider) && typeof d.token === "string" && d.token.length >= 16 && d.token.length <= 4096 && !/\s/.test(d.token)
    && typeof d.appId === "string" && APP_ID.test(d.appId) && appIds.includes(d.appId) && (d.environment === undefined || ["production", "development"].includes(d.environment));

  return async (req, res) => {
    if (req.method === "GET" && req.url === "/healthz") return reply(res, 200, { ok: true });
    if (req.method !== "POST" || req.url !== "/v1/send") return reply(res, 404, { error: "not_found" });
    const key = who(req.headers.authorization);
    if (!key) return reply(res, 401, { error: "invalid_key" });
    let raw = "", size = 0, tooBig = false;
    for await (const chunk of req) { size += chunk.length; if (size > MAX_BODY) { tooBig = true; break; } raw += chunk; }
    if (tooBig) return reply(res, 413, { error: "too_large" });
    let body; try { body = JSON.parse(raw); } catch { return reply(res, 400, { error: "invalid_json" }); }
    const devices = body?.devices;
    if (!Array.isArray(devices) || !devices.length || devices.length > MAX_DEVICES || !devices.every(validDevice)
      || (body.id !== undefined && (typeof body.id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.id)))) return reply(res, 400, { error: "invalid_request" });
    if (!allow(key.name, devices.length)) { res.setHeader("retry-after", "30"); return reply(res, 429, { error: "rate_limited" }); }
    const results = [];
    for (const d of devices) {
      const sender = senders[d.provider];
      const r = sender ? await sender.send({ provider: d.provider, token: d.token, environment: d.environment || "production", appId: d.appId }, { id: body.id })
        : { status: "failed", code: `${d.provider}_not_configured` };
      results.push({ status: r.status, code: r.code });
    }
    log.info?.(`push relay: ${key.name} sent ${devices.length} (${results.filter(r => r.status === "accepted").length} accepted)`);
    reply(res, 200, { results });
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const keys = parseRelayKeys(process.env.PUSH_RELAY_KEYS);
    const senders = pushSendersFromEnv(process.env);
    if (!senders.apns && !senders.fcm) throw new Error("configure APNS_* and/or FCM_* credentials");
    const appIds = String(process.env.PUSH_APP_IDS || "org.eduos.app").split(",").map(x => x.trim()).filter(Boolean);
    const port = Number(process.env.PUSH_RELAY_PORT || 8090);
    http.createServer(createRelayHandler({ keys, senders, appIds, ratePerMinute: Number(process.env.PUSH_RELAY_RATE_PER_MINUTE || 600) }))
      .listen(port, () => console.log(`EduOS push relay on ${port}: ${keys.length} key(s); ${[senders.apns && "APNs", senders.fcm && "FCM"].filter(Boolean).join(" and ")}`));
  } catch (e) { console.error(`push relay: ${e.message}`); process.exit(1); }
}
