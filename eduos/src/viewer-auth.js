// WATCH-01 slice 1: viewer accounts for people outside a district
// (docs/WATCH-01-COMMUNITY-STREAM-VIEWERS-REQUIREMENTS.md). A viewer signs up
// or signs in with Google, Apple or Microsoft. The first sign-in with a
// provider identity opens the account; it needs an email the provider
// vouches for. A viewer session is its own kind (tenantKind "viewer"), in its
// own table, reached only through definers (db/336), and src/auth.js limits it
// to /api/viewer, so it can never read district, family or school data.
// shortcut: one account per provider identity (the same email through two providers is two
// accounts); link sign-in methods to one account when passkeys land (WATCH-01 slice 1b).
import express from "express";
import { readFile } from "node:fs/promises";
import { parse, serialize } from "./cookies.js";
import { config } from "./config.js";
import { pool } from "./db.js";
import { getProviderMetadata, randomSecret, sha256, verifiedEmailFromClaims, verifyProviderIdToken } from "./oidc.js";
import { csrfTokenFor, evictSession, safeEqual } from "./auth.js";

const PENDING_TTL_SECONDS = 300;
export const VIEWER_HOME = "/watch/";
const LABELS = { google: "Google", apple: "Apple", microsoft: "Microsoft" };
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
  try {
    const state = randomSecret(24), nonce = randomSecret(24), verifier = randomSecret(48);
    await pool.query("SELECT eduos_viewer_begin_login($1,$2,$3,$4,$5)", [sha256(state), provider.name, nonce, verifier, PENDING_TTL_SECONDS]);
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

    // Never keep the browser's previous session alive after a new sign-in (district or viewer).
    const previous = cookies[config.cookieName];
    const previousHash = previous && previous.length <= 256 ? sha256(previous) : null;
    if (previousHash) {
      await pool.query("UPDATE sessions SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL", [previousHash]);
      evictSession(previousHash);
    }
    const rawSession = randomSecret(32);
    const signed = (await pool.query("SELECT eduos_viewer_sign_in($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS r", [provider.name, claims.iss, claims.sub, email,
      viewerDisplayName(claims, appleUser, email), sha256(rawSession), sha256(csrfTokenFor(rawSession)), config.sessionTtlHours, config.sessionMaxPerUser, previousHash])).rows[0].r;
    if (!signed.ok) return page(res, 403, "This account is turned off", "This viewer account can't sign in.");
    const expiresAt = new Date(signed.expiresAt);
    res.append("Set-Cookie", serialize(config.cookieName, rawSession, { httpOnly: true, secure: config.secureCookies, sameSite: "lax", path: "/",
      maxAge: Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000)), expires: expiresAt }));
    res.setHeader("Cache-Control", "no-store");
    res.redirect(303, VIEWER_HOME);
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
  app.get("/api/viewer/providers", (_req, res) => res.json({ data: viewerProviderList() }));
  app.get("/auth/viewer/:provider/login", loginLimiter, beginViewerLogin);
  app.get("/auth/viewer/:provider/callback", loginLimiter, completeViewerLogin);
  app.post("/auth/viewer/:provider/callback", loginLimiter, express.urlencoded({ extended: false, limit: "8kb", parameterLimit: 10 }), completeViewerLogin);
  app.get("/api/viewer/me", requireSession, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ data: { displayName: req.actor.displayName, email: req.actor.verifiedEmail, signedInWith: LABELS[req.actor.viewerProvider] || null } });
  });
}
