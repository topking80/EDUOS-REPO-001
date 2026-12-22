// WATCH-01 slice 6: the address a player opens once the stream gate lets
// someone in. EduOS makes no call to the streaming service: it signs the
// service's own short-lived playback token with the district's signing key
// (db/156 credentials, read through db/356), so the service sees only its
// playback ID and an expiry, never who is watching or any student data.
import { createPrivateKey, sign } from "node:crypto";
import { config } from "./config.js";
import { openSecrets } from "./commerce/secrets.js";
import { one } from "./role-app-util.js";

// shortcut: Mux only. Cloudflare Stream's signed live playback (which ID the token names) isn't confirmed in its docs yet,
// and Vimeo and "other" sign nothing; add each with its documented token format when a district picks it.
export const PLAYBACK_PROVIDERS = Object.freeze(["mux"]);

const b64 = value => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

// Stateless provider URLs survive withdrawal until the capped exp unless the district rotates its key. Withdrawal blocks new grants and verification.
const playbackExpiry = expiresAt => Math.floor(Date.parse(expiresAt) / 1000);

/** Mux signed playback (docs.mux.com, "Signing JWTs"): RS256, claims sub = playback ID, aud "v", exp and kid. */
export function muxPlayback({ playbackId, signingKeyId, signingPrivateKey }, expiresAt) {
  const exp = playbackExpiry(expiresAt);
  if (!(exp > Date.now() / 1000)) throw new Error("stream_token_expired");
  const pem = signingPrivateKey.trim().startsWith("-----BEGIN") ? signingPrivateKey : Buffer.from(signingPrivateKey, "base64").toString("utf8");
  const key = createPrivateKey(pem);
  const input = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ sub: playbackId, aud: "v", exp, kid: signingKeyId })}`;
  const token = `${input}.${sign("sha256", Buffer.from(input), key).toString("base64url")}`;
  return { provider: "mux", hlsUrl: `https://stream.mux.com/${encodeURIComponent(playbackId)}.m3u8?token=${token}`, expiresAt };
}

/**
 * The playback address for a stream the gate allowed, valid until the stream token's expiry,
 * or { playback: null, reason } when the district hasn't connected a service EduOS can sign for.
 * Runs inside the caller's tenant transaction.
 */
export async function playbackFor(c, stream, expiresAt) {
  if (!(playbackExpiry(expiresAt) > Date.now() / 1000)) return { playback: null, reason: "stream_token_expired" };
  if (!stream.provider_event_ref) return { playback: null, reason: "stream_playback_id_missing" };
  const s = await one(c, "SELECT * FROM eduos_stream_playback_secret($1)", [stream.id]);
  if (!s?.provider || s.provider === "none") return { playback: null, reason: "stream_provider_not_connected" };
  if (!PLAYBACK_PROVIDERS.includes(s.provider)) return { playback: null, reason: "stream_provider_not_supported" };
  if (!s.secrets_enc || !config.commerceSecretsKey) return { playback: null, reason: "stream_provider_credentials_missing" };
  try {
    const secrets = openSecrets(config.commerceSecretsKey, stream.district_id, "stream", s.secrets_enc);
    if (!secrets.signingKeyId || !secrets.signingPrivateKey) return { playback: null, reason: "stream_provider_credentials_missing" };
    return { playback: muxPlayback({ playbackId: stream.provider_event_ref, ...secrets }, expiresAt), reason: null };
  } catch (e) {
    if (e.message === "stream_token_expired") return { playback: null, reason: e.message };
    // A key that won't open or parse: say so without detail (the key itself never reaches a log).
    return { playback: null, reason: "stream_provider_credentials_unreadable" };
  }
}
