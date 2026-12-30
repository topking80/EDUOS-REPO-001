// INF-03: prove the rehearsal's sign-in end to end, EduOS to the test provider
// and back: a set-up account gets in, one that was never set up does not.
// District A's superintendent sets up a school, a principal and a teacher through
// the product's own routes, district B can't see or change them, and signing out
// ends the session. Run after the district bootstrap for A and B (rerunnable).
// NODE_EXTRA_CA_CERTS must name a file holding both certificate authorities
// (docs/PRIVATE-STAGING.md).
import assert from "node:assert/strict";

const APP = "https://localhost:8443";
const PROVIDER = "https://idp.localhost:8443/realms/eduos-rehearsal/";
const password = process.env.EDUOS_REHEARSAL_PASSWORD;
assert.ok(password, "EDUOS_REHEARSAL_PASSWORD is not set");

/** A browser-like client: cookies kept per origin, redirects followed by hand. */
function browser() {
  const jars = new Map();
  const go = async (url, options = {}) => {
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
  go.cookies = origin => [...jars.get(origin)].map(([k, v]) => `${k}=${v}`).join("; ");
  return go;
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

/** An account that must get in, with who EduOS says it is. */
async function enter(username) {
  const session = await signIn(username, password);
  assert.equal(session.status, 303, `${username} was not signed in (${session.status}: ${session.body})`);
  const me = await (await session.go(`${APP}/api/me`)).json();
  return { ...session, me };
}

async function api({ go }, method, path, body) {
  const headers = {};
  if (method !== "GET") headers["x-csrf-token"] = (await (await go(`${APP}/api/csrf`)).json()).csrfToken;
  if (body) headers["content-type"] = "application/json";
  const response = await go(`${APP}${path}`, { method, headers, body: body && JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function read(session, path) {
  const r = await api(session, "GET", path);
  assert.equal(r.status, 200, `${path}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.data;
}

const admin = await enter("superintendent-a");
assert.equal(admin.me.role, "superintendent");

const stranger = await signIn("not-provisioned", password);
assert.equal(stranger.status, 403, "an account EduOS never set up got in");
assert.match(stranger.body, /not provisioned/);

const wrong = await signIn("superintendent-a", `${password}-wrong`);
assert.equal(wrong.refused, "provider", "a wrong password was accepted");

const SCHOOL = "Rehearsal School A";
const made = await api(admin, "POST", "/api/schools", { name: SCHOOL });
assert.ok([201, 409].includes(made.status), `school: ${made.status} ${JSON.stringify(made.body)}`);
const school = (await read(admin, "/api/schools")).find(s => s.name === SCHOOL);
assert.ok(school, "district A's school is not listed");

const STAFF = [
  ["principal-a", "principal", "a0000000-0000-4000-8000-000000000002"],
  ["teacher-a", "teacher", "a0000000-0000-4000-8000-000000000003"]
];
for (const [name, role, oidcSubject] of STAFF) {
  const added = await api(admin, "POST", "/api/users",
    { displayName: name, email: `${name}@example.test`, oidcSubject, role, schoolId: school.id });
  assert.ok([201, 409].includes(added.status), `${name}: ${added.status} ${JSON.stringify(added.body)}`);
}
const staff = {};
for (const [name, role] of STAFF) {
  staff[name] = await enter(name);
  assert.equal(staff[name].me.role, role);
  assert.equal(staff[name].me.schoolId, school.id);
  assert.equal(staff[name].me.districtId, admin.me.districtId);
}

const people = await read(admin, "/api/users?q=-a%40example.test");
const memberships = STAFF.map(([name, role]) => {
  const found = people.find(u => u.email === `${name}@example.test`)?.memberships.find(m => m.role === role);
  assert.ok(found, `district A's ${name} is not listed`);
  return found.id;
});

const other = await enter("superintendent-b");
assert.equal(other.me.role, "superintendent");
assert.notEqual(other.me.districtId, admin.me.districtId, "A and B are the same district");
assert.ok(!(await read(other, "/api/schools")).some(s => s.id === school.id), "district B sees district A's school");
assert.ok(!(await read(other, "/api/users")).some(u => /-a@example\.test$/.test(u.email)), "district B sees district A's people");
const crossed = [
  await api(other, "PATCH", `/api/schools/${school.id}`, { name: "Renamed by district B" }),
  await api(other, "POST", "/api/users", { displayName: "Crossed", email: "crossed@example.test",
    oidcSubject: "crossed-district", role: "teacher", schoolId: school.id })
];
for (const r of crossed) assert.deepEqual([r.status, r.body?.error], [404, "school_not_found"]);
for (const id of memberships) {
  const r = await api(other, "PATCH", `/api/memberships/${id}`, { status: "disabled" });
  assert.deepEqual([r.status, r.body?.error], [404, "membership_not_found"], "district B changed district A's people");
}
assert.ok((await read(admin, "/api/schools")).some(s => s.id === school.id && s.name === SCHOOL), "district B changed district A's school");

// Replay the cookie from before sign-out: the server must refuse it, not just the browser drop it.
const kept = staff["teacher-a"].go.cookies(APP);
const out = await api(staff["teacher-a"], "POST", "/auth/logout");
assert.equal(out.status, 204, "sign-out failed");
const replay = await fetch(`${APP}/api/me`, { headers: { cookie: kept }, signal: AbortSignal.timeout(20_000) });
assert.equal(replay.status, 401, "the session still works after sign-out");

console.log("PASS: superintendents, a principal and a teacher sign in; district B can't see or change district A; "
  + "sign-out ends the session; an account that was never set up and a wrong password are refused.");
