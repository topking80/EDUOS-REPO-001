import crypto from "node:crypto";
import { config } from "./config.js";

let metadata;
let jwks;

// Discover and check an OpenID provider: its metadata must name the issuer
// that was configured, and the local development provider is refused in
// production. Untrusted metadata is never returned unchecked.
async function discover(issuer) {
  const discoveryUrl = new URL(".well-known/openid-configuration", issuer.endsWith("/") ? issuer : `${issuer}/`);
  const response = await fetch(discoveryUrl, {
    headers: { accept: "application/json" }, signal: AbortSignal.timeout(config.oidcHttpTimeoutMs)
  });
  if (!response.ok) throw new Error(`OIDC discovery failed (${response.status})`);
  const discovered = await response.json();
  const configuredIssuer = issuer.replace(/\/$/, "");
  const discoveredIssuer = String(discovered?.issuer || "").replace(/\/$/, "");
  if (discoveredIssuer !== configuredIssuer) throw new Error("OIDC issuer mismatch");
  // 32.1.0: the bundled local development provider (dev/dev-idp.js) signs in
  // anyone; it can never be used in production.
  if (discovered.eduos_dev_idp === true && config.nodeEnv === "production")
    throw new Error("Refusing the local development OIDC provider with NODE_ENV=production");
  if (!discovered.authorization_endpoint || !discovered.token_endpoint || !discovered.jwks_uri) {
    throw new Error("OIDC provider metadata is incomplete");
  }
  const { createRemoteJWKSet } = await import("jose");
  return { meta: discovered, jwks: createRemoteJWKSet(new URL(discovered.jwks_uri), { timeoutDuration: config.oidcHttpTimeoutMs }) };
}

export async function getOidcMetadata() {
  if (metadata) return metadata;
  const found = await discover(config.oidcIssuer);
  jwks = found.jwks;
  metadata = found.meta;
  return metadata;
}

// WATCH-01: the public providers viewers sign in with (src/viewer-auth.js), one cache entry per issuer.
const providerCache = new Map();
export async function getProviderMetadata(issuer) {
  if (!providerCache.has(issuer)) providerCache.set(issuer, await discover(issuer));
  return providerCache.get(issuer).meta;
}

/** Verify a viewer provider's ID token: its issuer, this client as audience, the nonce. */
export async function verifyProviderIdToken({ issuer, clientId }, idToken, expectedNonce) {
  await getProviderMetadata(issuer);
  const { meta, jwks: keys } = providerCache.get(issuer);
  const { jwtVerify } = await import("jose");
  const { payload } = await jwtVerify(idToken, keys, { issuer: meta.issuer, audience: clientId, algorithms: ["RS256", "ES256"] });
  if (typeof payload.sub !== "string" || !payload.sub) throw new Error("OIDC subject is missing");
  validateAuthorizedParty(payload, clientId);
  if (typeof expectedNonce !== "string" || payload.nonce !== expectedNonce) throw new Error("OIDC nonce mismatch");
  return payload;
}

export function randomSecret(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function validateAuthorizedParty(payload, clientId = config.oidcClientId) {
  // OIDC Core: when multiple audiences are present, azp is required; whenever
  // present, it must identify this client.
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if ((audiences.length > 1 && payload.azp !== clientId) ||
      (payload.azp !== undefined && payload.azp !== clientId)) {
    throw new Error("OIDC authorized-party mismatch");
  }
  return true;
}

export async function verifyIdToken(idToken, expectedNonce) {
  const meta = await getOidcMetadata();
  const { jwtVerify } = await import("jose");
  const { payload } = await jwtVerify(idToken, jwks, {
    issuer: meta.issuer,
    audience: config.oidcClientId,
    algorithms: ["RS256", "ES256"]
  });
  if (typeof payload.sub !== "string" || !payload.sub) throw new Error("OIDC subject is missing");
  validateAuthorizedParty(payload);
  if (expectedNonce && payload.nonce !== expectedNonce) throw new Error("OIDC nonce mismatch");
  // Identity is issuer + subject; email verification is NOT required to sign in
  // (Microsoft Entra ID, for example, does not emit email_verified).
  return payload;
}

/**
 * The email address the IdP vouches for, or null. Used only to match guardian
 * invitations; see OIDC_EMAIL_VERIFICATION in config.js.
 */
export function verifiedEmailFromClaims(claims, mode = config.oidcEmailVerification) {
  const email = typeof claims?.email === "string" ? claims.email.trim().toLowerCase() : "";
  if (!email || email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  if (claims.email_verified === true) return email;
  if (mode === "entra" && claims.xms_edov === true) return email;
  if (mode === "trusted") return email;
  return null;
}
