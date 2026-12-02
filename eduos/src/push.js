// Push notifications to phones (db/214), with no npm dependency: Apple's APNs
// over HTTP/2 with an ES256 token, and Google's FCM HTTP v1 API with a
// service-account (RS256) token, both signed with node:crypto.
//
// Every push says the same thing, "You have a new EduOS notification. Open the
// EduOS app to read it." (EXTERNAL_TEXT): no name, title or body leaves EduOS.
//
// Two ways to send (NOTIFY_PUSH_ADAPTER):
//   native  this server holds the Apple and Google credentials
//   relay   this server posts to the publisher's relay (src/push-relay.js),
//           which holds them; a self-hosted district needs only a relay key
//
// A send to one person goes to each of their active installs. The result is
//   accepted  Apple or Google took it for at least one install
//   pending   none took it, and at least one failure is temporary (retry)
//   failed    every install failed for good
//   skipped   the person has no install registered
// and lists the installs Apple or Google say no longer exist (`dead`), which
// the dispatcher turns off.
import crypto from "node:crypto";
import http2 from "node:http2";
import { readFileSync as fsReadFileSync } from "node:fs";
import { EXTERNAL_TEXT } from "./notify-text.js";

export const PUSH_TITLE = "EduOS";
const b64url = b => Buffer.from(b).toString("base64url");

/** A signed JWT (ES256 for Apple, RS256 for Google). */
function jwt(header, claims, key, alg) {
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const sig = alg === "ES256"
    ? crypto.sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" })
    : crypto.sign("RSA-SHA256", Buffer.from(input), key);
  return `${input}.${b64url(sig)}`;
}

const temporary = status => status === 429 || status >= 500 || status === 0;

/**
 * Apple. cfg: { keyId, teamId, privateKey (PEM .p8), base? }. The topic is the
 * app id the install registered with. base overrides the host (tests only).
 */
export function createApnsSender(cfg, { now = () => Date.now() } = {}) {
  const key = crypto.createPrivateKey(cfg.privateKey);
  let cached = null;
  const token = () => {
    // Apple wants a token refreshed at most every 60 minutes and at least every 20.
    if (!cached || now() - cached.at > 30 * 60_000) cached = { at: now(), value: jwt({ alg: "ES256", kid: cfg.keyId }, { iss: cfg.teamId, iat: Math.floor(now() / 1000) }, key, "ES256") };
    return cached.value;
  };
  const sessions = new Map();
  const sessionFor = base => {
    let s = sessions.get(base);
    if (!s || s.closed || s.destroyed) { s = http2.connect(base); s.on("error", () => {}); s.unref?.(); sessions.set(base, s); }
    return s;
  };
  return Object.freeze({
    provider: "apns",
    close() { for (const s of sessions.values()) s.close(); sessions.clear(); },
    /** One device. Resolves { status: "accepted"|"dead"|"pending"|"failed", code }. */
    send(device, { id, signal, timeoutMs = 10_000 } = {}) {
      const base = cfg.base || (device.environment === "development" ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com");
      const body = JSON.stringify({ aps: { alert: { title: PUSH_TITLE, body: EXTERNAL_TEXT }, sound: "default" } });
      return new Promise(resolve => {
        let done = false, data = "";
        const finish = r => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
        let req;
        try {
          req = sessionFor(base).request({
            ":method": "POST", ":path": `/3/device/${encodeURIComponent(device.token)}`,
            authorization: `bearer ${token()}`, "apns-topic": device.appId, "apns-push-type": "alert", "apns-priority": "10",
            ...(id ? { "apns-id": id } : {}), "content-type": "application/json"
          });
        } catch { return finish({ status: "pending", code: "apns_unreachable" }); }
        const timer = setTimeout(() => { req.close(http2.constants.NGHTTP2_CANCEL); finish({ status: "pending", code: "apns_timeout" }); }, timeoutMs);
        signal?.addEventListener?.("abort", () => { req.close(http2.constants.NGHTTP2_CANCEL); finish({ status: "pending", code: "aborted" }); }, { once: true });
        let status = 0;
        req.on("response", h => { status = Number(h[":status"]); });
        req.setEncoding("utf8");
        req.on("data", c => { if (data.length < 4096) data += c; });
        req.on("end", () => {
          let reason = null; try { reason = JSON.parse(data).reason || null; } catch {}
          if (status === 200) return finish({ status: "accepted", code: "ok" });
          // The token is gone, or isn't this app's: turn the install off.
          if (status === 410 || (status === 400 && ["BadDeviceToken", "Unregistered"].includes(reason))) return finish({ status: "dead", code: reason || "Unregistered" });
          finish({ status: temporary(status) ? "pending" : "failed", code: reason || `apns_${status}` });
        });
        req.on("error", () => finish({ status: "pending", code: "apns_unreachable" }));
        req.end(body);
      });
    }
  });
}

/**
 * Google. cfg: { projectId, clientEmail, privateKey (PEM), base?, tokenUrl? }.
 * request is fetch (injectable for tests).
 */
export function createFcmSender(cfg, { request = fetch, now = () => Date.now() } = {}) {
  // Firebase project IDs are configuration data (including service-account files),
  // not URL fragments. Accept only Google's documented lowercase ID alphabet
  // and length before using the value in the fixed FCM endpoint path.
  const projectId = String(cfg.projectId || "");
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId)) throw new Error("FCM project_id must be a valid Google Cloud project ID");
  const key = crypto.createPrivateKey(cfg.privateKey);
  const tokenUrl = cfg.tokenUrl || "https://oauth2.googleapis.com/token";
  let access = null;
  const accessToken = async signal => {
    if (access && access.until > now() + 60_000) return access.value;
    const iat = Math.floor(now() / 1000);
    const assertion = jwt({ alg: "RS256", typ: "JWT" }, { iss: cfg.clientEmail, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: tokenUrl, iat, exp: iat + 3600 }, key, "RS256");
    const r = await request(tokenUrl, { method: "POST", signal, redirect: "error", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || typeof j.access_token !== "string") throw Object.assign(new Error("fcm_auth_failed"), { status: r.status });
    access = { value: j.access_token, until: now() + Math.max(60, Number(j.expires_in) || 3600) * 1000 };
    return access.value;
  };
  return Object.freeze({
    provider: "fcm",
    close() {},
    async send(device, { signal, timeoutMs = 10_000 } = {}) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      signal?.addEventListener?.("abort", () => controller.abort(), { once: true });
      try {
        const bearer = await accessToken(controller.signal);
        const r = await request(`${cfg.base || "https://fcm.googleapis.com"}/v1/projects/${encodeURIComponent(projectId)}/messages:send`, {
          method: "POST", signal: controller.signal, redirect: "error",
          headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
          body: JSON.stringify({ message: { token: device.token, notification: { title: PUSH_TITLE, body: EXTERNAL_TEXT }, android: { priority: "high" } } })
        });
        const j = await r.json().catch(() => ({}));
        if (r.ok) return { status: "accepted", code: "ok" };
        const code = j?.error?.details?.find?.(d => d?.errorCode)?.errorCode || j?.error?.status || `fcm_${r.status}`;
        // FCM 404 can mean a wrong project/endpoint, and INVALID_ARGUMENT can\n        // mean a malformed payload. Retire a token only when Google explicitly\n        // identifies it as UNREGISTERED (including the documented NOT_FOUND\n        // response detail); all other errors leave the device active.\n        if (code === "UNREGISTERED") return { status: "dead", code };
        if (r.status === 401) access = null; // a stale token: fetch a new one next time
        return { status: temporary(r.status) || r.status === 401 ? "pending" : "failed", code };
      } catch (e) {
        return { status: "pending", code: e?.message === "fcm_auth_failed" ? "fcm_auth_failed" : "fcm_unreachable" };
      } finally { clearTimeout(timer); }
    }
  });
}

/** One answer per device -> the outbox result: { status, note, dead: [device ids] }. */
export function summarize(results) {
  const dead = results.filter(r => r.status === "dead").map(r => r.d.id);
  const n = s => results.filter(r => r.status === s).length;
  const codes = [...new Set(results.filter(r => r.status !== "accepted").map(r => r.code))].slice(0, 4).join(", ");
  if (n("accepted")) return { status: "accepted", note: `accepted for ${n("accepted")} of ${results.length} phone${results.length === 1 ? "" : "s"}${codes ? ` (others: ${codes})` : ""}; device delivery is not confirmed`, dead };
  if (n("pending")) return { status: "pending", note: `no phone took it yet (${codes})`, dead };
  return { status: "failed", note: `every phone refused it (${codes})`, dead };
}
const NONE = Object.freeze({ status: "skipped", note: "no phone registered for push", dead: [] });

/** Send one notification to a person's installs with the matching sender (senders: { apns?, fcm? }). */
export async function sendToDevices(devices, senders, { id, signal } = {}) {
  if (!devices?.length) return NONE;
  const results = [];
  for (const d of devices) {
    const sender = senders[d.provider];
    results.push(sender ? { d, ...(await sender.send(d, { id, signal })) } : { d, status: "failed", code: `${d.provider}_not_configured` });
  }
  return summarize(results);
}

/**
 * The relay client: posts the devices (never any text) to PUSH_RELAY_URL with
 * this deployment's key, once for all of a person's installs. The relay
 * answers per device, in order.
 */
export function createRelaySender({ url, key, request = fetch, timeoutMs = 15_000 }) {
  return Object.freeze({
    async sendAll(devices, { id, signal } = {}) {
      if (!devices?.length) return NONE;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      signal?.addEventListener?.("abort", () => controller.abort(), { once: true });
      let answers;
      try {
        const r = await request(`${url.replace(/\/+$/, "")}/v1/send`, { method: "POST", signal: controller.signal, redirect: "error",
          headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
          body: JSON.stringify({ id, devices: devices.map(d => ({ provider: d.provider, token: d.token, environment: d.environment, appId: d.appId })) }) });
        const j = await r.json().catch(() => ({}));
        answers = r.ok && Array.isArray(j.results) && j.results.length === devices.length
          ? j.results.map(x => ({ status: ["accepted", "dead", "pending", "failed"].includes(x?.status) ? x.status : "failed", code: String(x?.code || "relay").slice(0, 60) }))
          : devices.map(() => ({ status: temporary(r.status) || r.ok ? "pending" : "failed", code: `relay_${r.status}` }));
      } catch { answers = devices.map(() => ({ status: "pending", code: "relay_unreachable" })); }
      finally { clearTimeout(timer); }
      return summarize(devices.map((d, i) => ({ d, ...answers[i] })));
    }
  });
}

/**
 * Apple and Google senders from the environment (the API in native mode, and
 * the relay). Either may be missing; a half-configured one throws.
 *   APNS_KEY_ID, APNS_TEAM_ID, APNS_PRIVATE_KEY or APNS_PRIVATE_KEY_FILE (.p8)
 *   FCM_SERVICE_ACCOUNT_FILE (Google's JSON), or FCM_PROJECT_ID, FCM_CLIENT_EMAIL, FCM_PRIVATE_KEY
 * APNS_BASE, FCM_BASE and FCM_TOKEN_URL point at loopback mocks, outside production only.
 */
export function pushSendersFromEnv(env, { readFile = p => fsReadFileSync(p, "utf8"), request } = {}) {
  const testBase = v => (env.NODE_ENV || "development") !== "production" && /^http:\/\/127\.0\.0\.1:\d{2,5}(\/.*)?$/.test(v || "") ? v : undefined;
  const out = {};
  const apnsKey = env.APNS_PRIVATE_KEY || (env.APNS_PRIVATE_KEY_FILE ? readFile(env.APNS_PRIVATE_KEY_FILE) : "");
  if (env.APNS_KEY_ID || env.APNS_TEAM_ID || apnsKey) {
    if (!/^[A-Z0-9]{10}$/.test(env.APNS_KEY_ID || "") || !/^[A-Z0-9]{10}$/.test(env.APNS_TEAM_ID || "") || !apnsKey.includes("PRIVATE KEY"))
      throw new Error("APNs needs APNS_KEY_ID and APNS_TEAM_ID (10 characters each) and the .p8 key (APNS_PRIVATE_KEY or APNS_PRIVATE_KEY_FILE)");
    out.apns = createApnsSender({ keyId: env.APNS_KEY_ID, teamId: env.APNS_TEAM_ID, privateKey: apnsKey, base: testBase(env.APNS_BASE) });
  }
  let sa = null;
  if (env.FCM_SERVICE_ACCOUNT_FILE) sa = JSON.parse(readFile(env.FCM_SERVICE_ACCOUNT_FILE));
  else if (env.FCM_PROJECT_ID || env.FCM_CLIENT_EMAIL || env.FCM_PRIVATE_KEY) sa = { project_id: env.FCM_PROJECT_ID, client_email: env.FCM_CLIENT_EMAIL, private_key: (env.FCM_PRIVATE_KEY || "").replace(/\\n/g, "\n") };
  if (sa) {
    if (!sa.project_id || !/@/.test(sa.client_email || "") || !String(sa.private_key || "").includes("PRIVATE KEY"))
      throw new Error("FCM needs a service account: FCM_SERVICE_ACCOUNT_FILE, or FCM_PROJECT_ID, FCM_CLIENT_EMAIL and FCM_PRIVATE_KEY");
    out.fcm = createFcmSender({ projectId: sa.project_id, clientEmail: sa.client_email, privateKey: sa.private_key, base: testBase(env.FCM_BASE), tokenUrl: testBase(env.FCM_TOKEN_URL) },
      request ? { request } : {});
  }
  return out;
}
