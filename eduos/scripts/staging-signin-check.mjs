// INF-03: prove the rehearsal's sign-in end to end, EduOS to the test provider
// and back: a set-up account gets in, one that was never set up does not.
// Run after the district bootstrap for A. NODE_EXTRA_CA_CERTS must name a file
// holding both certificate authorities (docs/PRIVATE-STAGING.md).
import assert from "node:assert/strict";

const APP = "https://localhost:8443";
const PROVIDER = "https://idp.localhost:8443/realms/eduos-rehearsal/";
const password = process.env.EDUOS_REHEARSAL_PASSWORD;
assert.ok(password, "EDUOS_REHEARSAL_PASSWORD is not set");

/** A browser-like client: cookies kept per origin, redirects followed by hand. */
function browser() {
  const jars = new Map();
  return async (url, options = {}) => {
    const { origin } = new URL(url);
    const jar = jars.get(origin) || jars.set(origin, new Map()).get(origin);
    const response = await fetch(url, { ...options, redirect: "manual", signal: AbortSignal.timeout(20_000),
      headers: { ...options.headers, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } });
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";");
      jar.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1));
    }
    return response;
  };
}

async function signIn(username, secret) {
  const go = browser();
  const start = await go(`${APP}/auth/login`);
  assert.equal(start.status, 302, "EduOS did not send the browser to the provider");
  const authorize = start.headers.get("location");
  assert.ok(authorize.startsWith(PROVIDER), "EduOS sent the browser to a different provider");
  const page = await go(authorize);
  const action = (await page.text()).match(/action="([^"]*login-actions\/authenticate[^"]*)"/)?.[1].replaceAll("&amp;", "&");
  assert.ok(action?.startsWith(PROVIDER), "the provider showed no sign-in form");
  const posted = await go(action, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username, password: secret }) });
  if (posted.status !== 302) return { go, refused: "provider" };
  const callback = await go(posted.headers.get("location"));
  return { go, status: callback.status, body: await callback.text() };
}

const admin = await signIn("superintendent-a", password);
assert.equal(admin.status, 303, `superintendent A was not signed in (${admin.status}: ${admin.body})`);
const me = await (await admin.go(`${APP}/api/me`)).json();
assert.equal(me.role, "superintendent");

const stranger = await signIn("not-provisioned", password);
assert.equal(stranger.status, 403, "an account EduOS never set up got in");
assert.match(stranger.body, /not provisioned/);

const wrong = await signIn("superintendent-a", `${password}-wrong`);
assert.equal(wrong.refused, "provider", "a wrong password was accepted");

console.log("PASS: superintendent A signs in; an account that was never set up and a wrong password are refused.");
