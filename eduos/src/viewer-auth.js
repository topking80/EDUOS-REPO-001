// WATCH-01 slice 1: viewer accounts for people outside a district
// (docs/WATCH-01-COMMUNITY-STREAM-VIEWERS-REQUIREMENTS.md). A viewer signs up
// or signs in with Google, Apple or Microsoft. The first sign-in with a
// provider identity opens the account; it needs an email the provider
// vouches for. A viewer session is its own kind (tenantKind "viewer"), in its
// own table, reached only through definers (db/336), and src/auth.js limits it
// to /api/viewer, so it can never read district, family or school data.
// shortcut: one account per provider identity (the same email through two providers is two
// accounts). Passkeys add a second way into one account; linking two providers to one account
// waits until a viewer asks for it.
import express from "express";
import rateLimit from "express-rate-limit";
import { readFile } from "node:fs/promises";
import { parse, serialize } from "./cookies.js";
import { config } from "./config.js";
import { pool } from "./db.js";
import { getProviderMetadata, randomSecret, sha256, verifiedEmailFromClaims, verifyProviderIdToken } from "./oidc.js";
import { NATIVE_HANDOFF_TTL_MS, csrfTokenFor, evictSession, nativeLoginRequest, requireCsrf, safeEqual } from "./auth.js";
import { COSE_ALGS, clientChallenge, verifyAssertion, verifyRegistration } from "./webauthn.js";
import { ratingOf, showStats } from "./viewer-watch.js";

const PENDING_TTL_SECONDS = 300;
export const VIEWER_HOME = "/watch/";
const LABELS = { google: "Google", apple: "Apple", microsoft: "Microsoft", passkey: "Passkey" };
const SCOPES = { google: "openid email profile", microsoft: "openid email profile", apple: "openid email name" };

const stateCookieName = state => `eduos_viewer_state_${sha256(state).slice(0, 24)}`;
// Apple posts the answer back from its own site (form_post), so the state
// cookie has to be sent on a cross-site POST: SameSite=None, which browsers
// accept only with Secure. Without HTTPS (local development) it stays Lax.
const stateCookieOptions = provider => ({ httpOnly: true, secure: config.secureCookies, path: "/",
  sameSite: provider === "apple" && config.secureCookies ? "none" : "lax" });

const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
function page(res, status, title, text) {
  res.status(status).set("Cache-Control", "no-store").type("html").send(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title>` +
    `<body style="font-family:system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;line-height:1.5"><main><h1>${escapeHtml(title)}</h1>` +
    `<p>${escapeHtml(text)}</p><p><a href="${VIEWER_HOME}">Back to school events</a></p></main></body>`);
}

/** The sign-in options that are turned on, for the viewer page. Names only. */
export function viewerProviderList(providers = config.viewerProviders) {
  return Object.keys(providers).map(id => ({ id, label: LABELS[id] }));
}

// Apple's client secret is an ES256 JWT signed with the team's key, at most 6 months long (here 5 minutes).
let appleKey;
export async function appleClientSecret(p, now = Math.floor(Date.now() / 1000)) {
  const { SignJWT, importPKCS8 } = await import("jose");
  appleKey ||= await importPKCS8(await readFile(p.privateKeyFile, "utf8"), "ES256");
  return new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: p.keyId }).setIssuer(p.teamId).setSubject(p.clientId)
    .setAudience("https://appleid.apple.com").setIssuedAt(now).setExpirationTime(now + 300).sign(appleKey);
}

/** The verified email, with Apple's "true" string read as true. Null when the provider doesn't vouch for one. */
export function viewerEmail(claims, provider) {
  const verified = claims?.email_verified === true || claims?.email_verified === "true";
  return verifiedEmailFromClaims({ ...claims, email_verified: verified }, provider.emailVerification);
}

/** The viewer's name: the provider's name claim, else the name Apple posts once, else the email's first part. */
export function viewerDisplayName(claims, appleUser, email) {
  let name = typeof claims?.name === "string" ? claims.name : "";
  if (!name && appleUser) {
    try { const u = JSON.parse(appleUser); name = [u?.name?.firstName, u?.name?.lastName].filter(x => typeof x === "string").join(" "); } catch {}
  }
  name = name.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, 120);
  return name || email.split("@")[0].slice(0, 120);
}

export async function beginViewerLogin(req, res, next) {
  const provider = config.viewerProviders[req.params.provider];
  if (!provider) return page(res, 404, "Sign-in option not available", "This sign-in option isn't turned on.");
  let meta;
  try { meta = await getProviderMetadata(provider.issuer); }
  catch (error) {
    console.error("Viewer sign-in provider unavailable", { requestId: req.requestId, provider: provider.name, message: error.message });
    return page(res.set("Retry-After", "60"), 503, "Sign-in is temporarily unavailable", `EduOS could not reach ${LABELS[provider.name]}. Please try again in a minute.`);
  }
  // Slice 5 (db/354): the phone app signs in through the system browser with its own PKCE challenge, as for a district (db/037).
  let native = null;
  if (req.query.next === "native") {
    native = nativeLoginRequest(req.query);
    if (native.error) return page(res, 400, "Sign-in didn't start", "The EduOS app's sign-in request wasn't complete. Please try again from the app.");
  }
  try {
    const state = randomSecret(24), nonce = randomSecret(24), verifier = randomSecret(48);
    if (native) await pool.query("SELECT eduos_viewer_begin_login($1,$2,$3,$4,$5,$6,$7)", [sha256(state), provider.name, nonce, verifier, PENDING_TTL_SECONDS, native.challenge, native.redirect]);
    else await pool.query("SELECT eduos_viewer_begin_login($1,$2,$3,$4,$5)", [sha256(state), provider.name, nonce, verifier, PENDING_TTL_SECONDS]);
    res.append("Set-Cookie", serialize(stateCookieName(state), state, { ...stateCookieOptions(provider.name), maxAge: PENDING_TTL_SECONDS }));
    const url = new URL(meta.authorization_endpoint);
    url.search = new URLSearchParams({
      response_type: "code", client_id: provider.clientId, redirect_uri: provider.redirectUri, scope: SCOPES[provider.name],
      state, nonce, code_challenge: sha256base64url(verifier), code_challenge_method: "S256",
      // Apple sends the name and email only with form_post; the others let a shared computer pick an account.
      ...(provider.name === "apple" ? { response_mode: "form_post" } : { prompt: "select_account" })
    }).toString();
    res.redirect(302, url.toString());
  } catch (error) { next(error); }
}

function sha256base64url(value) {
  return Buffer.from(sha256(value), "hex").toString("base64url");
}

export async function completeViewerLogin(req, res, next) {
  try {
    const provider = config.viewerProviders[req.params.provider];
    if (!provider) return page(res, 404, "Sign-in option not available", "This sign-in option isn't turned on.");
    // Apple answers with a form POST; the others with a GET.
    if (req.method === "POST" && provider.name !== "apple") return res.status(405).type("text/plain").send("Method not allowed");
    const input = req.method === "POST" ? (req.body || {}) : req.query;
    const { code, state, user: appleUser } = input;
    if (input.error) return page(res, 400, "Sign-in was cancelled", "You can try again whenever you like.");
    if (typeof code !== "string" || code.length > 2048 || typeof state !== "string" || state.length > 128 ||
        (appleUser !== undefined && (typeof appleUser !== "string" || appleUser.length > 2048)))
      return page(res, 400, "Sign-in didn't finish", "The answer from the sign-in provider wasn't complete. Please try again.");
    const pending = (await pool.query("SELECT * FROM eduos_viewer_take_login($1,$2)", [sha256(state), provider.name])).rows[0];
    const cookies = parse(req.headers.cookie || "");
    const cookieName = stateCookieName(state);
    res.append("Set-Cookie", serialize(cookieName, "", { ...stateCookieOptions(provider.name), maxAge: 0 }));
    if (!pending || !pending.nonce || new Date(pending.expires_at).getTime() < Date.now() || !safeEqual(cookies[cookieName], state))
      return page(res, 400, "Sign-in expired", "Sign-in took too long or started in another browser. Please try again.");

    const meta = await getProviderMetadata(provider.issuer);
    const tokenResponse = await fetch(meta.token_endpoint, {
      method: "POST", signal: AbortSignal.timeout(config.oidcHttpTimeoutMs),
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: provider.redirectUri, client_id: provider.clientId,
        client_secret: provider.name === "apple" ? await appleClientSecret(provider) : provider.clientSecret, code_verifier: pending.code_verifier })
    });
    if (!tokenResponse.ok) return page(res, 401, "Sign-in didn't finish", `${LABELS[provider.name]} didn't confirm the sign-in. Please try again.`);
    const tokens = await tokenResponse.json();
    if (typeof tokens.id_token !== "string") return page(res, 401, "Sign-in didn't finish", `${LABELS[provider.name]} didn't confirm the sign-in. Please try again.`);
    let claims;
    try { claims = await verifyProviderIdToken(provider, tokens.id_token, pending.nonce); }
    catch { return page(res, 401, "Sign-in didn't finish", `${LABELS[provider.name]} didn't confirm the sign-in. Please try again.`); }
    const email = viewerEmail(claims, provider);
    if (!email) return page(res, 403, "We need a verified email", `Your ${LABELS[provider.name]} account didn't share an email address it has verified. Please use another account or sign-in option.`);

    if (pending.app_challenge) {
      // A phone sign-in: hand the app a single-use code bound to its challenge. No session yet, and no cookie.
      if (!config.nativeAppRedirectUris.includes(pending.app_redirect)) return page(res, 400, "Sign-in didn't finish", "The EduOS app isn't set up for this server.");
      const handoff = randomSecret(32);
      const r = (await pool.query("SELECT eduos_viewer_native_handoff($1,$2,$3,$4,$5,$6,$7,$8) AS r", [provider.name, claims.iss, claims.sub, email,
        viewerDisplayName(claims, appleUser, email), sha256(handoff), pending.app_challenge, NATIVE_HANDOFF_TTL_MS / 1000])).rows[0].r;
      if (!r.ok) return page(res, 403, "This account is turned off", "This viewer account can't sign in.");
      const back = new URL(pending.app_redirect);
      back.searchParams.set("code", handoff);
      res.setHeader("Cache-Control", "no-store");
      return res.redirect(303, back.toString());
    }
    const previousHash = await revokePrevious(cookies);
    const rawSession = randomSecret(32);
    const signed = (await pool.query("SELECT eduos_viewer_sign_in($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS r", [provider.name, claims.iss, claims.sub, email,
      viewerDisplayName(claims, appleUser, email), sha256(rawSession), sha256(csrfTokenFor(rawSession)), config.sessionTtlHours, config.sessionMaxPerUser, previousHash])).rows[0].r;
    if (!signed.ok) return page(res, 403, "This account is turned off", "This viewer account can't sign in.");
    setViewerCookie(res, rawSession, new Date(signed.expiresAt));
    res.setHeader("Cache-Control", "no-store");
    res.redirect(303, VIEWER_HOME);
  } catch (error) { next(error); }
}

/** POST /auth/viewer/native/token: the phone app redeems its handoff code and verifier for a bearer viewer session. */
export async function exchangeViewerNativeLogin(req, res, next) {
  try {
    res.setHeader("Cache-Control", "no-store");
    if (!config.nativeAppRedirectUris.length) return res.status(404).json({ error: "native_login_disabled" });
    const { code, code_verifier: verifier } = req.body || {};
    if (typeof code !== "string" || code.length > 128 || typeof verifier !== "string" || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier))
      return res.status(400).json({ error: "invalid_request" });
    const rawSession = randomSecret(32);
    const r = (await pool.query("SELECT eduos_viewer_native_redeem($1,$2,$3,$4,$5,$6) AS r", [sha256(code), sha256base64url(verifier),
      sha256(rawSession), sha256(csrfTokenFor(rawSession)), config.sessionTtlHours, config.sessionMaxPerUser])).rows[0].r;
    if (!r.ok) return res.status(400).json({ error: "invalid_grant" });
    res.json({ tokenType: "Bearer", sessionToken: rawSession, csrfToken: csrfTokenFor(rawSession), expiresAt: r.expiresAt,
      kind: "viewer", idleMinutes: config.sessionIdleMinutes });
  } catch (error) { next(error); }
}

// Never keep the browser's previous session alive after a new sign-in (district or viewer). Returns its hash.
async function revokePrevious(cookies) {
  const previous = cookies[config.cookieName];
  const previousHash = previous && previous.length <= 256 ? sha256(previous) : null;
  if (previousHash) {
    await pool.query("UPDATE sessions SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL", [previousHash]);
    evictSession(previousHash);
  }
  return previousHash;
}
function setViewerCookie(res, rawSession, expiresAt) {
  res.append("Set-Cookie", serialize(config.cookieName, rawSession, { httpOnly: true, secure: config.secureCookies, sameSite: "lax", path: "/",
    maxAge: Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000)), expires: expiresAt }));
}

// ---------------------------------------------------------------- passkeys (slice 1b, db/337)
// The relying party is this EduOS origin. A passkey made here works only here.
export const relyingParty = (origin = config.publicOrigin) => { const u = new URL(origin); return { rpId: u.hostname, origin: u.origin }; };
const PASSKEY_TIMEOUT_MS = 300_000;
const userHandle = viewerId => Buffer.from(viewerId.replace(/-/g, ""), "hex").toString("base64url");
const credentialShape = c => c && typeof c === "object" && typeof c.id === "string" && /^[A-Za-z0-9_-]{22,1366}$/.test(c.id) && c.type === "public-key" && c.response && typeof c.response === "object";
const challengeHash = credential => { const c = clientChallenge(credential.response.clientDataJSON); return c ? sha256(c) : null; };

// Registration options: only within 10 minutes of a Google, Apple or Microsoft sign-in (db/337).
async function passkeyRegistrationOptions(req, res, next) {
  try {
    const challenge = randomSecret(32);
    const r = (await pool.query("SELECT eduos_viewer_passkey_challenge($1,'register',$2) AS r", [sha256(challenge), req.actor.sessionId])).rows[0].r;
    if (!r.ok) return res.status(403).json({ error: r.error });
    const { rpId } = relyingParty();
    res.json({ data: { challenge, rp: { id: rpId, name: "EduOS" }, user: { id: userHandle(req.actor.viewerId), name: req.actor.verifiedEmail, displayName: req.actor.displayName },
      pubKeyCredParams: COSE_ALGS.map(alg => ({ type: "public-key", alg })), timeout: PASSKEY_TIMEOUT_MS, attestation: "none",
      authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" } } });
  } catch (error) { next(error); }
}

async function addPasskey(req, res, next) {
  try {
    const { credential } = req.body || {};
    const name = typeof req.body?.name === "string" ? req.body.name.replace(/[\u0000-\u001f\u007f]/g, "").trim() : "";
    if (!name || name.length > 60) return res.status(400).json({ error: "invalid_name" });
    if (!credentialShape(credential)) return res.status(400).json({ error: "invalid_credential" });
    const hash = challengeHash(credential);
    if (!hash || !(await pool.query("SELECT eduos_viewer_passkey_take_challenge($1,'register',$2) AS ok", [hash, req.actor.viewerId])).rows[0].ok)
      return res.status(400).json({ error: "challenge_not_valid" });
    let key;
    try { key = verifyRegistration(credential, { challenge: clientChallenge(credential.response.clientDataJSON), ...relyingParty() }); }
    catch { return res.status(400).json({ error: "passkey_not_valid" }); }
    const r = (await pool.query("SELECT eduos_viewer_passkey_add($1,$2,$3,$4,$5,$6) AS r", [req.actor.viewerId, key.credentialId, key.jwk, key.alg, key.signCount, name])).rows[0].r;
    if (!r.ok) return res.status(409).json({ error: r.error });
    res.status(201).json({ data: { id: r.id, name } });
  } catch (error) { next(error); }
}

async function passkeySignInOptions(_req, res, next) {
  try {
    const challenge = randomSecret(32);
    await pool.query("SELECT eduos_viewer_passkey_challenge($1,'sign_in',NULL)", [sha256(challenge)]);
    res.json({ data: { challenge, rpId: relyingParty().rpId, timeout: PASSKEY_TIMEOUT_MS, userVerification: "required" } });
  } catch (error) { next(error); }
}

async function passkeySignIn(req, res, next) {
  try {
    // Only this site's own page may sign in with a passkey (the browser also binds the answer to the origin).
    if (req.get("origin") !== relyingParty().origin) return res.status(403).json({ error: "origin_not_allowed" });
    const { credential } = req.body || {};
    if (!credentialShape(credential)) return res.status(400).json({ error: "invalid_credential" });
    const hash = challengeHash(credential);
    if (!hash || !(await pool.query("SELECT eduos_viewer_passkey_take_challenge($1,'sign_in',NULL) AS ok", [hash])).rows[0].ok)
      return res.status(400).json({ error: "challenge_not_valid" });
    const key = (await pool.query("SELECT * FROM eduos_viewer_passkey_key($1)", [credential.id])).rows[0];
    if (!key) return res.status(401).json({ error: "passkey_not_valid" });
    const handle = credential.response.userHandle;
    if (handle !== undefined && handle !== null && handle !== userHandle(key.viewer_id)) return res.status(401).json({ error: "passkey_not_valid" });
    let checked;
    try { checked = verifyAssertion(credential, { jwk: key.public_key, alg: key.alg, signCount: Number(key.sign_count) }, { challenge: clientChallenge(credential.response.clientDataJSON), ...relyingParty() }); }
    catch { return res.status(401).json({ error: "passkey_not_valid" }); }
    const previousHash = await revokePrevious(parse(req.headers.cookie || ""));
    const rawSession = randomSecret(32);
    const signed = (await pool.query("SELECT eduos_viewer_passkey_sign_in($1,$2,$3,$4,$5,$6,$7) AS r", [key.passkey_id, checked.signCount, sha256(rawSession),
      sha256(csrfTokenFor(rawSession)), config.sessionTtlHours, config.sessionMaxPerUser, previousHash])).rows[0].r;
    if (!signed.ok) return res.status(401).json({ error: "passkey_not_valid" });
    setViewerCookie(res, rawSession, new Date(signed.expiresAt));
    res.json({ data: { next: VIEWER_HOME } });
  } catch (error) { next(error); }
}

/** The viewer actor for a session token hash, or null. Called by requireSession after the district kinds. */
export async function viewerActorFor(tokenHash) {
  const r = await pool.query("SELECT * FROM eduos_viewer_session($1,$2)", [tokenHash, config.sessionIdleMinutes]);
  if (r.rowCount !== 1) return null;
  const v = r.rows[0];
  return { tenantKind: "viewer", viewerId: v.viewer_id, userId: null, districtId: null, schoolId: null, role: "viewer", membershipRole: "viewer",
    displayName: v.display_name, verifiedEmail: v.email, viewerProvider: v.provider, sessionId: v.session_id, csrfTokenHash: v.csrf_token_hash, clientKind: null };
}

export function registerViewerRoutes(app, { loginLimiter, requireSession }) {
  const passkeyLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `viewer-passkeys:${req.actor.viewerId}` });
  app.get("/api/viewer/providers", (_req, res) => res.json({ data: viewerProviderList() }));
  app.get("/auth/viewer/:provider/login", loginLimiter, beginViewerLogin);
  app.get("/auth/viewer/:provider/callback", loginLimiter, completeViewerLogin);
  app.post("/auth/viewer/:provider/callback", loginLimiter, express.urlencoded({ extended: false, limit: "8kb", parameterLimit: 10 }), completeViewerLogin);
  app.get("/api/viewer/me", requireSession, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ data: { displayName: req.actor.displayName, email: req.actor.verifiedEmail, signedInWith: LABELS[req.actor.viewerProvider] || null } });
  });
  // WATCH-01 slice 2 (db/340): events schools have opened to viewers. Listing fields only.
  app.get("/api/viewer/events", requireSession, async (req, res, next) => {
    try {
      const [r, stats] = await Promise.all([pool.query("SELECT * FROM eduos_viewer_event_catalog($1)", [100]), showStats()]);
      res.json({ data: r.rows.map(e => ({ eventId: e.event_id, title: e.title, kind: e.event_kind, school: e.school_name, startsAt: e.starts_at,
        endsAt: e.ends_at, live: e.stream_status === "live", access: e.access_mode, passes: e.passes, rating: ratingOf(stats.get(e.event_id)) })) });
    } catch (error) { next(error); }
  });
  app.get("/api/viewer/passkeys", requireSession, async (req, res, next) => {
    try {
      const r = await pool.query("SELECT * FROM eduos_viewer_passkeys($1)", [req.actor.viewerId]);
      res.json({ data: r.rows.map(p => ({ id: p.id, name: p.name, createdAt: p.created_at, lastUsedAt: p.last_used_at })) });
    } catch (error) { next(error); }
  });
  app.post("/api/viewer/passkeys/options", requireSession, requireCsrf, passkeyLimiter, passkeyRegistrationOptions);
  app.post("/api/viewer/passkeys", requireSession, requireCsrf, passkeyLimiter, addPasskey);
  app.post("/api/viewer/passkeys/:id/remove", requireSession, requireCsrf, passkeyLimiter, async (req, res, next) => {
    try {
      if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ error: "invalid_id" });
      const ok = (await pool.query("SELECT eduos_viewer_passkey_remove($1,$2) AS ok", [req.actor.viewerId, req.params.id])).rows[0].ok;
      if (!ok) return res.status(404).json({ error: "passkey_not_found" });
      res.status(204).end();
    } catch (error) { next(error); }
  });
  app.post("/auth/viewer/passkey/options", loginLimiter, passkeySignInOptions);
  app.post("/auth/viewer/passkey", loginLimiter, passkeySignIn);
  app.post("/auth/viewer/native/token", loginLimiter, exchangeViewerNativeLogin);
}
