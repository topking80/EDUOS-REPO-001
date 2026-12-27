// FED-03: Master Control against real PostgreSQL, a mock OIDC provider and
// the real server process. Federation administration only: nodes, roles,
// delegations, policies and a hash-chained audit of every decision. Its
// database login can't reach any EduOS table, and it refuses to start if it
// could.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import pg from "pg";
import { PG_URL, ROOT, startIdp, baseEnv, run, createDatabase, freePort } from "./harness.js";
import { verifyBundle, parsePublicKey, bundleKeys } from "../../src/federation/policy-bundle.js";
import { verifyDirectory } from "../../src/federation/district-directory.js";
import { verifyIntegrity } from "../../src/master-control/integrity.js";
import { registerSigningKey } from "../../src/master-control/security.js";
import { ENVELOPE_FORMAT, DATASETS, minimize, exchangeKeys, signEnvelope, verifyTerms } from "../../src/federation/exchange.js";

// Read the date when it's used: a value fixed at load goes stale if a run crosses UTC midnight, and an
// agreement created after midnight starts the next day (the server's today()).
const today = () => new Date().toISOString().slice(0, 10);
const exec = promisify(execFile);
const pgTool = name => [process.env.PG_BIN, ...(existsSync("/usr/lib/postgresql") ? readdirSync("/usr/lib/postgresql").sort().reverse().map(v => `/usr/lib/postgresql/${v}/bin`) : []), "/usr/bin", "/usr/local/bin"]
  .filter(Boolean).map(d => path.join(d, name)).find(existsSync);
const resign = (env, over, keys) => { const { signature, ...body } = env; return signEnvelope({ ...body, ...over }, keys); };
const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("FED-03 Master Control against real PostgreSQL", { skip }, () => {
  let db, idp, idpTx, idpD1, admin, mc, mcRole, mcUrl, env, s = {}, ids = {};
  const mcPw = `mc-${crypto.randomBytes(4).toString("hex")}-pw`;

  async function startMc(extra = {}) {
    const child = spawn(process.execPath, ["src/master-control/server.js"], { cwd: ROOT, env: { ...env, MC_PORT: String(await freePort()), ...extra } });
    let out = "";
    const port = await new Promise((resolve, reject) => {
      const on = d => { out += d; const m = /master control listening on (\d+)/.exec(out); if (m) resolve(Number(m[1])); };
      child.stdout.on("data", on); child.stderr.on("data", on);
      child.on("exit", code => reject(new Error(`exited ${code}: ${out}`)));
    });
    return { base: `http://127.0.0.1:${port}`, log: () => out, stop: () => new Promise(r => { child.removeAllListeners("exit"); child.on("exit", r); child.kill(); }) };
  }
  const pick = (res, prefix) => res.headers.getSetCookie().map(c => c.split(";")[0]).find(c => c.startsWith(prefix) && !c.endsWith("="));
  async function signIn(sub, { via = "primary", invite, claims = {}, base = mc.base } = {}) {
    const start = await fetch(`${base}/mc/auth/login?idp=${via}${invite ? `&invite=${encodeURIComponent(invite)}` : ""}`, { redirect: "manual" });
    if (start.status !== 302) return { status: start.status };
    const loc = new URL(start.headers.get("location"));
    const code = crypto.randomBytes(8).toString("hex");
    const mock = [idp, idpTx, idpD1].find(x => x && loc.href.startsWith(x.issuer));
    mock.codes.set(code, { sub, nonce: loc.searchParams.get("nonce"), ...claims });
    const cb = await fetch(`${base}/mc/auth/callback?code=${code}&state=${encodeURIComponent(loc.searchParams.get("state"))}`,
      { redirect: "manual", headers: { cookie: pick(start, "eduos_mc_state=") } });
    const cookie = pick(cb, "eduos_mc=");
    if (cb.status !== 303 || !cookie) return { status: cb.status };
    const me = (await (await fetch(`${base}/mc/api/me`, { headers: { cookie: `bad=%E0%A4%A; stray; ${cookie}` } })).json()).data;
    return { status: 303, cookie, csrf: me.csrfToken, me };
  }
  const as = (who, base = mc.base) => async (method, path, body, { csrf = true } = {}) => {
    const r = await fetch(`${base}/mc/api${path}`, { method, headers: { cookie: s[who].cookie, ...(body ? { "content-type": "application/json" } : {}), ...(method !== "GET" && csrf ? { "x-csrf-token": s[who].csrf } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const check = async (who, capability, nodeId) => ok(await as(who)("GET", `/check?capability=${capability}&nodeId=${nodeId}`));

  before(async () => {
    db = await createDatabase();
    idp = await startIdp(); idpTx = await startIdp(); idpD1 = await startIdp();
    const eduEnv = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...eduEnv, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    mcRole = `mc_it_${crypto.randomBytes(4).toString("hex")}`;
    await admin.query(`CREATE ROLE ${mcRole} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${mcPw}'`);
    const u = new URL(db.ownerUrl); u.username = mcRole; u.password = mcPw; mcUrl = u.toString();
    env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "development", MC_DATABASE_URL: mcUrl, MC_PUBLIC_ORIGIN: "http://localhost",
      MC_OIDC_ISSUER: idp.issuer, MC_OIDC_CLIENT_ID: "eduos-it", MC_OIDC_CLIENT_SECRET: "it-secret", MC_OIDC_REDIRECT_URI: "http://localhost/mc/auth/callback",
      MC_IDP_SECRET_TX: "it-secret", MC_IDP_SECRET_D1: "it-secret", MC_POLICY_SIGNING_SECRET: crypto.randomBytes(24).toString("hex"),
      MC_METRICS_TOKEN: crypto.randomBytes(24).toString("hex"),
      MC_RATE_LIMIT_PER_MINUTE: "600", MC_LOGIN_RATE_LIMIT_PER_15M: "1000", MC_CHANGE_RATE_LIMIT_PER_MINUTE: "600" }; // on a fast machine this suite passes the defaults
    const m = await run(["src/master-control/migrate.js"], { ...env, MC_MIGRATE_DATABASE_URL: db.ownerUrl, MC_APP_ROLE: mcRole });
    assert.equal(m.code, 0, m.out);
    const b = await run(["src/master-control/bootstrap.js", "--subject", "op", "--name", "Platform Operator", "--approval", "board-2026-01"], env);
    assert.equal(b.code, 0, b.out);
    assert.notEqual((await run(["src/master-control/bootstrap.js", "--subject", "x", "--name", "X", "--approval", "y"], env)).code, 0, "bootstrap runs once");
    mc = await startMc();
  });
  after(async () => {
    await mc?.stop();
    await admin?.query(`DROP OWNED BY ${mcRole}`).catch(() => {});
    await admin?.end();
    await db?.drop();
    const c = new pg.Client(PG_URL); await c.connect();
    await c.query(`DROP ROLE IF EXISTS ${mcRole}`).catch(() => {}); await c.end();
    await idp?.close(); await idpTx?.close(); await idpD1?.close();
  });

  it("its database login can't read EduOS tables, and it refuses to start if it could", async () => {
    const c = new pg.Client(mcUrl); await c.connect();
    try {
      await assert.rejects(c.query("SELECT * FROM public.students"), /permission denied/);
      await assert.rejects(c.query("SELECT * FROM public.users"), /permission denied/);
      await assert.rejects(c.query("UPDATE master_control.audit_log SET actor='x'"), /permission denied|append-only/);
    } finally { await c.end(); }
    await admin.query(`GRANT SELECT ON public.students TO ${mcRole}`);
    try { await assert.rejects(startMc(), /can reach tables outside its schema \(students\)/); }
    finally { await admin.query(`REVOKE SELECT ON public.students FROM ${mcRole}`); }
  });

  it("only registered operators sign in; changes need the CSRF token", async () => {
    assert.equal((await signIn("stranger")).status, 403);
    s.op = await signIn("op");
    assert.equal(s.op.status, 303);
    assert.deepEqual(s.op.me.roles.map(r => [r.role_id, r.node_id, r.inForce]), [["platform-operator", "platform", true]]);
    assert.equal((await as("op")("POST", "/nodes", { parentId: "platform", kind: "state_education_authority", name: "x", approvalReference: "y" }, { csrf: false })).status, 403);
  });

  it("national directory is authenticated, read-only and release-scoped", async () => {
    const anonymous = await fetch(mc.base + "/mc/api/directory/districts");
    assert.equal(anonymous.status, 401);
    const release = (await admin.query("INSERT INTO master_control.district_directory_releases(reporting_year,source_url,source_sha256) VALUES ($1,$2,$3) RETURNING id",["2024-2025","https://nces.ed.gov/fixture.zip","a".repeat(64)])).rows[0].id;
    await admin.query("INSERT INTO master_control.district_directory_agencies(release_id,nces_lea_id,jurisdiction,name) VALUES ($1,'0100001','AL','Fixture Alpha'),($1,'0100002','AL','Fixture Beta'),($1,'6600002','GU','Fixture Guam')",[release]);
    const first=ok(await as("op")("GET","/directory/districts?jurisdiction=AL&limit=1"));
    assert.equal(first.records[0].nces_lea_id,"0100001");
    assert.equal(first.nextCursor,"0100001");
    const second=ok(await as("op")("GET","/directory/districts?jurisdiction=AL&limit=1&after="+first.nextCursor+"&releaseId="+release));
    assert.equal(second.records[0].nces_lea_id,"0100002");
    assert.equal(second.nextCursor,null);
    const lookup=ok(await as("op")("GET","/directory/districts/6600002?releaseId="+release));
    assert.equal(lookup.record.jurisdiction,"GU");
    assert.equal((await as("op")("GET","/directory/districts?limit=101")).status,400);
    // DIST-LINKS 03: the release as the signed file a district's superintendent uploads.
    const fileRes=await as("op")("GET","/directory/releases/"+release+"/file");
    assert.equal(fileRes.status,200,JSON.stringify(fileRes.body));
    const checked=verifyDirectory(fileRes.body,parsePublicKey(bundleKeys(env.MC_POLICY_SIGNING_SECRET).public));
    assert.equal(checked.ok,true,checked.reason);
    assert.deepEqual(checked.body.records.map(r=>[r.nces_lea_id,r.jurisdiction]),[["0100001","AL"],["0100002","AL"],["6600002","GU"]]);
    assert.equal(checked.body.release.id,release);
    ids.directoryRelease=release;
    const c=new pg.Client(mcUrl);await c.connect();
    try {
      assert.equal((await c.query("SELECT * FROM master_control.district_directory_agencies")).rowCount,0);
      await assert.rejects(c.query("DELETE FROM master_control.district_directory_agencies"),/permission denied/);
    } finally {await c.end();}
  });

  it("the platform enrols state authorities, districts and schools; the model check refuses bad shapes", async () => {
    ids.tx = ok(await as("op")("POST", "/nodes", { parentId: "platform", kind: "state_education_authority", name: "Texas Education Agency", jurisdictionId: "US-TX", approvalReference: "mou-tx-1" }), 201).id;
    ids.d1 = ok(await as("op")("POST", "/nodes", { parentId: ids.tx, kind: "district", name: "Lakeside ISD", jurisdictionId: "US-TX", tenantRef: "tenant-lakeside", approvalReference: "enrol-1" }), 201).id;
    ids.k1 = ok(await as("op")("POST", "/nodes", { parentId: ids.d1, kind: "school", name: "Elm Elementary", jurisdictionId: "US-TX", approvalReference: "enrol-2" }), 201).id;
    const bad = await as("op")("POST", "/nodes", { parentId: ids.tx, kind: "district", name: "No tenant", jurisdictionId: "US-TX", approvalReference: "x" });
    assert.equal(bad.status, 422); assert.match(bad.body.errors.join(";"), /tenant_ref is required/);
    const wrong = await as("op")("POST", "/nodes", { parentId: ids.tx, kind: "district", name: "Wrong state", jurisdictionId: "US-OK", tenantRef: "t", approvalReference: "x" });
    assert.match(wrong.body.errors.join(";"), /must share its parent's jurisdiction/);
  });

  it("platform/state roles use federation.roles.assign; district roles only the district assigns, apart from its first superintendent", async () => {
    ok(await as("op")("POST", "/assignments", { nodeId: ids.tx, roleId: "state-oversight", subject: "tea", displayName: "State Analyst", approvalReference: "tea-letter-7" }), 201);
    const first = ok(await as("op")("POST", "/assignments", { nodeId: ids.d1, roleId: "district-superintendent", subject: "sup1", displayName: "Dr. Lake", approvalReference: "board-res-12" }), 201);
    assert.equal(first.role_id, "district-superintendent");
    const second = await as("op")("POST", "/assignments", { nodeId: ids.d1, roleId: "district-it-admin", subject: "it1", displayName: "IT", approvalReference: "x" });
    assert.equal(second.status, 403); assert.equal(second.body.reason, "no_grant", "after that, the district decides");
    s.tea = await signIn("tea"); s.sup1 = await signIn("sup1");
    ok(await as("sup1")("POST", "/assignments", { nodeId: ids.k1, roleId: "school-principal", subject: "pr1", displayName: "Principal Elm", approvalReference: "hr-55" }), 201);
    assert.equal((await as("tea")("POST", "/assignments", { nodeId: ids.d1, roleId: "district-it-admin", subject: "it2", displayName: "IT", approvalReference: "x" })).status, 403, "the state can't staff a district");
    assert.equal((await as("sup1")("POST", "/assignments", { nodeId: ids.d1, roleId: "district-it-admin", principalId: s.sup1.me.principalId, approvalReference: "x" })).body.error, "cannot_assign_yourself");
    const roleMismatch = await as("sup1")("POST", "/assignments", { nodeId: ids.k1, roleId: "district-it-admin", subject: "it3", displayName: "IT", approvalReference: "x" });
    assert.equal(roleMismatch.status, 422);
  });

  it("no one in Master Control reaches student records", async () => {
    for (const who of ["op", "tea"]) for (const n of [ids.d1, ids.k1]) assert.equal((await check(who, "student.records.read", n)).allowed, false, `${who}`);
    assert.equal((await check("sup1", "student.records.read", ids.k1)).allowed, true, "the district's own authority, enforced in EduOS");
    const leak = await as("sup1")("POST", "/delegations", { fromAssignmentId: s.sup1.me.roles[0]?.id || (await as("sup1")("GET", "/me")).body.data.roles[0].id,
      delegatePrincipalId: s.tea.me.principalId, delegateHomeNodeId: ids.tx, nodeId: ids.d1, capabilities: ["student.records.read"], purpose: "audit", effectiveTo: "2099-01-01", approvalReference: "x" });
    assert.equal(leak.status, 422); assert.match(leak.body.errors.join(";"), /student data; it can only be delegated within the same district/);
  });

  it("a district can hand its state a specific job for a while, and take it back", async () => {
    const sup1 = (await as("sup1")("GET", "/me")).body.data;
    const dl = ok(await as("sup1")("POST", "/delegations", { fromAssignmentId: sup1.roles[0].id, delegatePrincipalId: s.tea.me.principalId, delegateHomeNodeId: ids.tx,
      nodeId: ids.d1, capabilities: ["school.operations.manage"], purpose: "storm recovery coordination", effectiveTo: "2099-01-01", approvalReference: "board-res-13" }), 201);
    assert.equal((await check("tea", "school.operations.manage", ids.k1)).allowed, true);
    assert.equal((await check("tea", "tenant.users.manage", ids.k1)).allowed, false, "only what was handed over");
    const hijack = await as("tea")("POST", "/delegations", { fromAssignmentId: sup1.roles[0].id, delegatePrincipalId: s.op.me.principalId, delegateHomeNodeId: ids.tx,
      nodeId: ids.d1, capabilities: ["tenant.users.manage"], purpose: "help out", effectiveTo: "2099-01-01", approvalReference: "x" });
    assert.equal(hijack.status, 403); assert.equal(hijack.body.reason, "not_your_authority");
    ok(await as("sup1")("POST", `/delegations/${dl.id}/revoke`, { reason: "storm over" }));
    assert.equal((await check("tea", "school.operations.manage", ids.k1)).allowed, false);
  });

  it("policies: the state locks staff MFA; the district can't undo it; quotas stay with the district", async () => {
    ok(await as("tea")("POST", "/policy-settings", { policyId: "security.mfa.required_for_staff", nodeId: ids.tx, value: true, lockDescendants: true, reason: "state rule 19" }), 201);
    ok(await as("sup1")("POST", "/policy-settings", { policyId: "security.mfa.required_for_staff", nodeId: ids.d1, value: false, reason: "trying" }), 201);
    const mfa = ok(await as("sup1")("GET", `/policies/security.mfa.required_for_staff/resolve?nodeId=${ids.k1}`));
    assert.equal(mfa.value, true); assert.match(mfa.conflicts[0].reason, /^locked_by:/);
    ok(await as("sup1")("POST", "/policy-settings", { policyId: "student.storage_quota_mb_per_pupil", nodeId: ids.d1, value: 500, reason: "board budget" }), 201);
    const quota = await as("tea")("POST", "/policy-settings", { policyId: "student.storage_quota_mb_per_pupil", nodeId: ids.tx, value: 50, reason: "state cap" });
    assert.equal(quota.status, 422); assert.match(quota.body.errors.join(";"), /can't be set at a state_education_authority/);
    assert.equal((await as("tea")("POST", "/policy-settings", { policyId: "history.retention.minimum_years", nodeId: ids.d1, value: 9, reason: "state minimum" })).status, 403, "a state sets its own node, not the district's");
    // A new version replaces the old one from its start date.
    ok(await as("sup1")("POST", "/policy-settings", { policyId: "student.storage_quota_mb_per_pupil", nodeId: ids.d1, value: 750, reason: "new budget" }), 201);
    assert.equal(ok(await as("sup1")("GET", `/policies/student.storage_quota_mb_per_pupil/resolve?nodeId=${ids.k1}`)).value, 750);
  });

  it("every decision is in a hash-chained audit log that shows tampering", async () => {
    const txLog = ok(await as("tea")("GET", `/audit?nodeId=${ids.tx}`));
    assert.ok(txLog.some(e => e.action === "set_policy" && e.decision === "allowed"));
    assert.ok(txLog.some(e => e.action === "set_policy" && e.decision === "rejected"), "rejected changes are logged too");
    const d1Log = ok(await as("sup1")("GET", `/audit?nodeId=${ids.d1}`));
    assert.ok(d1Log.some(e => e.action === "assign_role" && e.decision === "denied" && e.reason === "no_grant"));
    assert.ok(d1Log.some(e => e.action === "assign_role" && e.basis?.bootstrap === "first_district_superintendent"));
    assert.equal((await as("sup1")("GET", `/audit?nodeId=${ids.tx}`)).status, 403, "a district doesn't read the state's log");
    const v = ok(await as("op")("GET", "/audit/verify"));
    assert.equal(v.ok, true); assert.ok(v.entries > 15, String(v.entries));
    assert.equal((await as("tea")("GET", "/audit/verify")).status, 403);
    await admin.query("ALTER TABLE master_control.audit_log DISABLE TRIGGER audit_log_append_only");
    await admin.query("UPDATE master_control.audit_log SET reason='edited' WHERE seq = 3");
    await admin.query("ALTER TABLE master_control.audit_log ENABLE TRIGGER audit_log_append_only");
    const broken = ok(await as("op")("GET", "/audit/verify"));
    assert.equal(broken.ok, false); assert.equal(broken.brokenAt, 3);
  });

  // ---- FED-04: identity federation ----------------------------------------
  it("trusted providers are registered by whoever governs their scope, after discovery confirms them", async () => {
    const providers = (await (await fetch(`${mc.base}/mc/auth/providers`)).json()).data;
    assert.deepEqual(providers.map(p => p.id), ["primary"], "the configured provider, created at start-up");
    const tx = { id: "tx-idp", issuer: idpTx.issuer, displayName: "Texas state sign-in", clientId: "eduos-it", clientSecretEnv: "MC_IDP_SECRET_TX",
      scopeNodeId: ids.tx, requireMfa: true, allowedEmailDomains: ["tea.texas.gov"] };
    assert.equal((await as("tea")("POST", "/identity-providers", { ...tx, scopeNodeId: "platform" })).status, 403, "a state can't vouch for the platform");
    assert.equal((await as("sup1")("POST", "/identity-providers", tx)).status, 403, "a district can't register the state's provider");
    const dead = await as("tea")("POST", "/identity-providers", { ...tx, id: "dead", issuer: "http://127.0.0.1:9" });
    assert.equal(dead.status, 422); assert.match(dead.body.errors.join(";"), /discovery failed/);
    ok(await as("tea")("POST", "/identity-providers", tx), 201);
    const d1 = { id: "lakeside-idp", issuer: idpD1.issuer, displayName: "Lakeside staff sign-in", clientId: "eduos-it", clientSecretEnv: "MC_IDP_SECRET_D1", scopeNodeId: ids.d1 };
    assert.equal((await as("tea")("POST", "/identity-providers", d1)).status, 403, "a district's provider is the district's to register");
    ok(await as("sup1")("POST", "/identity-providers", d1), 201);
    assert.equal((await as("op")("POST", "/identity-providers/primary/status", { status: "suspended", reason: "test lockout" })).status, 409);
  });

  it("invitations provision an account on first sign-in, with the provider's MFA and domain rules, once", async () => {
    const inv = ok(await as("tea")("POST", "/invitations", { nodeId: ids.tx, roleId: "state-oversight", idpId: "tx-idp", displayName: "Ana Analyst", approvalReference: "hr-tx-9" }), 201);
    assert.match(inv.signInUrl, /\/mc\/auth\/login\?idp=tx-idp&invite=/);
    const claims = { email: "ana@tea.texas.gov", email_verified: true };
    assert.equal((await signIn("ana", { via: "tx-idp", invite: inv.code, claims })).status, 403, "no second factor");
    assert.equal((await signIn("ana", { via: "tx-idp", invite: inv.code, claims: { ...claims, amr: ["pwd", "mfa"], email: "ana@gmail.com" } })).status, 403, "wrong domain");
    assert.equal((await signIn("ana", { via: "primary", invite: inv.code })).status, 403, "the provider named in the invitation");
    s.ana = await signIn("ana", { via: "tx-idp", invite: inv.code, claims: { ...claims, amr: ["pwd", "mfa"] } });
    assert.equal(s.ana.status, 303);
    assert.deepEqual(s.ana.me.roles.map(r => [r.role_id, r.node_id]), [["state-oversight", ids.tx]]);
    assert.equal(s.ana.me.idp, "tx-idp");
    assert.equal((await signIn("mallory", { via: "tx-idp", invite: inv.code, claims: { ...claims, amr: ["mfa"] } })).status, 403, "used once");
    const again = await signIn("ana", { via: "tx-idp", claims: { ...claims, amr: ["mfa"] } });
    assert.equal(again.status, 303, "and then signs in normally");
    // A provider vouches only inside its scope.
    const outside = await as("op")("POST", "/invitations", { nodeId: "platform", roleId: "platform-operator", idpId: "tx-idp", displayName: "X", approvalReference: "x" });
    assert.equal(outside.status, 422); assert.match(outside.body.errors.join(";"), /outside what tx-idp may vouch for/);
    const district = ok(await as("sup1")("POST", "/invitations", { nodeId: ids.k1, roleId: "school-principal", idpId: "lakeside-idp", displayName: "Vice Elm", approvalReference: "hr-56" }), 201);
    s.vp = await signIn("vice-elm", { via: "lakeside-idp", invite: district.code });
    assert.equal(s.vp.status, 303); assert.equal(s.vp.me.roles[0].node_id, ids.k1);
    const tooHigh = await as("sup1")("POST", "/assignments", { nodeId: ids.d1, roleId: "district-it-admin", principalId: s.vp.me.principalId, approvalReference: "x" });
    assert.equal(tooHigh.status, 201, "the district's provider covers the district too");
    const stateRole = await as("tea")("POST", "/assignments", { nodeId: ids.tx, roleId: "state-oversight", principalId: s.vp.me.principalId, approvalReference: "x" });
    assert.equal(stateRole.status, 422, "but not the state"); assert.match(stateRole.body.errors.join(";"), /outside what this person's identity provider may vouch for/);
  });

  it("an invitation is honored only while the inviter can still give the role; it can be revoked", async () => {
    const inv = ok(await as("ana")("POST", "/invitations", { nodeId: ids.tx, roleId: "state-oversight", idpId: "tx-idp", displayName: "Ben", approvalReference: "x" }), 201);
    const inv2 = ok(await as("ana")("POST", "/invitations", { nodeId: ids.tx, roleId: "state-oversight", idpId: "tx-idp", displayName: "Cy", approvalReference: "x" }), 201);
    ok(await as("ana")("POST", `/invitations/${inv2.id}/revoke`, { reason: "role filled" }));
    const claims = { email: "x@tea.texas.gov", email_verified: true, amr: ["mfa"] };
    assert.equal((await signIn("cy", { via: "tx-idp", invite: inv2.code, claims })).status, 403);
    ok(await as("tea")("POST", `/operators/${s.ana.me.principalId}/disable`, { reason: "left the agency" }));
    assert.equal((await as("ana")("GET", "/me")).status, 401, "signed out everywhere at once");
    assert.equal((await signIn("ana", { via: "tx-idp", claims: { ...claims, email: "ana@tea.texas.gov" } })).status, 403);
    assert.equal((await signIn("ben", { via: "tx-idp", invite: inv.code, claims })).status, 403, "the inviter no longer has authority");
    const list = ok(await as("tea")("GET", `/invitations?nodeId=${ids.tx}`));
    assert.deepEqual(list.filter(i => [inv.id, inv2.id].includes(i.id)).map(i => i.state).sort(), ["pending", "revoked"]);
    ok(await as("tea")("POST", `/operators/${s.ana.me.principalId}/enable`, { reason: "returned" }));
    assert.equal((await signIn("ben", { via: "tx-idp", invite: inv.code, claims })).status, 303, "and is honored again once they can");
  });

  it("account lifecycle: self-service limits, provider suspension, and stale-account review", async () => {
    s.ana = await signIn("ana", { via: "tx-idp", claims: { email: "ana@tea.texas.gov", email_verified: true, amr: ["mfa"] } });
    assert.equal((await as("ana")("POST", `/operators/${s.ana.me.principalId}/enable`, { reason: "back again" })).body.error, "cannot_enable_yourself");
    assert.equal((await as("sup1")("POST", `/operators/${s.ana.me.principalId}/disable`, { reason: "not ours" })).status, 403, "a district doesn't manage state accounts");
    ok(await as("tea")("POST", "/identity-providers/tx-idp/status", { status: "suspended", reason: "key compromise drill" }));
    assert.equal((await as("ana")("GET", "/me")).status, 401);
    assert.equal((await signIn("ana", { via: "tx-idp" })).status, 404, "the option disappears");
    ok(await as("tea")("POST", "/identity-providers/tx-idp/status", { status: "active", reason: "drill over" }));
    const review = ok(await as("op")("GET", "/operators/review?days=30"));
    const names = review.accounts.map(a => a.name);
    assert.ok(names.includes("Principal Elm"), "assigned but never signed in");
    assert.ok(!names.includes("Dr. Lake"), "signed in recently");
    const sup1Review = ok(await as("sup1")("GET", "/operators/review?days=30"));
    assert.ok(sup1Review.accounts.every(a => !["State Analyst", "Ben"].includes(a.name)), "a district sees only its own people");
    const log = ok(await as("tea")("GET", `/audit?nodeId=${ids.tx}`));
    for (const a of ["register_identity_provider", "invite", "disable_operator", "enable_operator", "set_identity_provider_status", "revoke_invitation"]) assert.ok(log.some(e => e.action === a), a);
    assert.equal(ok(await as("op")("GET", "/audit/verify")).ok, false, "still shows the earlier tampering");
  });

  // ---- FED-05: signed policy distribution -----------------------------------
  it("a state releases signed policies through a pilot district; the district answers; promotion waits for it", async () => {
    ids.d2 = ok(await as("op")("POST", "/nodes", { parentId: ids.tx, kind: "district", name: "Hill Country ISD", jurisdictionId: "US-TX", tenantRef: "tenant-hill", approvalReference: "enrol-3" }), 201).id;
    ok(await as("tea")("POST", "/policy-settings", { policyId: "history.retention.minimum_years", nodeId: ids.tx, value: 5, reason: "state records rule" }), 201);
    assert.equal((await as("sup1")("POST", "/policy-releases", { nodeId: ids.tx, reason: "try" })).status, 403, "districts don't distribute");
    const bad = await as("tea")("POST", "/policy-releases", { nodeId: ids.tx, reason: "pilot everyone", pilotDistrictIds: [ids.d1, ids.d2] });
    assert.equal(bad.status, 422);
    const rel = ok(await as("tea")("POST", "/policy-releases", { nodeId: ids.tx, reason: "Fall policy update", pilotDistrictIds: [ids.d1] }), 201);
    assert.equal(rel.status, "piloting"); assert.deepEqual(rel.issued.map(x => [x.district, x.version]), [[ids.d1, 1]]);
    ids.rel1 = rel.id;
    const promoteEarly = await as("tea")("POST", `/policy-releases/${rel.id}/promote`, {});
    assert.equal(promoteEarly.status, 409); assert.deepEqual(promoteEarly.body.pilots, [{ district: ids.d1, state: "no_response" }]);
    const d1Bundles = ok(await as("sup1")("GET", `/districts/${ids.d1}/policy-bundles`));
    assert.equal(d1Bundles.length, 1);
    const pol = Object.fromEntries(d1Bundles[0].policies.map(p => [p.id, p]));
    assert.equal(pol["security.mfa.required_for_staff"].value, true); assert.ok(pol["security.mfa.required_for_staff"].locked_by, "the state's lock travels with it");
    assert.equal(pol["history.retention.minimum_years"].value, 5);
    assert.equal(pol["student.storage_quota_mb_per_pupil"].value, 750, "the district's own quota, as the district set it");
    assert.equal((await as("tea")("POST", `/policy-bundles/${d1Bundles[0].id}/acknowledge`, { decision: "accepted" })).status, 403, "only the district answers for itself");
    assert.equal((await as("sup1")("POST", `/policy-bundles/${d1Bundles[0].id}/acknowledge`, { decision: "objected" })).status, 400, "an objection needs a note");
    ok(await as("sup1")("POST", `/policy-bundles/${d1Bundles[0].id}/acknowledge`, { decision: "objected", note: "Retention conflicts with our board policy" }), 201);
    assert.equal((await as("tea")("POST", `/policy-releases/${rel.id}/promote`, {})).body.pilots[0].state, "objected");
    ok(await as("sup1")("POST", `/policy-bundles/${d1Bundles[0].id}/acknowledge`, { decision: "accepted", note: "Board amended its policy" }), 201);
    const promoted = ok(await as("tea")("POST", `/policy-releases/${rel.id}/promote`, {}));
    assert.equal(promoted.status, "published"); assert.deepEqual(promoted.issued.map(x => [x.district, x.version]), [[ids.d2, 1]]);
  });

  it("bundles are signed for their district, versions only go up, and a rollback re-issues the earlier content", async () => {
    const key = ok(await as("op")("GET", "/policy-signing-key"));
    assert.equal(key.configured, true);
    const list = ok(await as("sup1")("GET", `/districts/${ids.d1}/policy-bundles`));
    const file = await (await fetch(`${mc.base}/mc/api/policy-bundles/${list[0].id}/file`, { headers: { cookie: s.sup1.cookie } })).json();
    const v = verifyBundle(file, parsePublicKey(key.publicKey));
    assert.equal(v.ok, true); assert.equal(v.body.district.tenant_ref, "tenant-lakeside"); assert.equal(v.body.version, 1); assert.equal(v.body.previous_sha256, null);
    assert.equal((await fetch(`${mc.base}/mc/api/policy-bundles/${list[0].id}/file`, { headers: { cookie: s.vp.cookie } })).status, 200, "the district's own people can fetch it");
    // A second release, then roll it back.
    ok(await as("tea")("POST", "/policy-settings", { policyId: "history.retention.minimum_years", nodeId: ids.tx, value: 99, reason: "typo, meant 9" }), 201);
    const r2 = ok(await as("tea")("POST", "/policy-releases", { nodeId: ids.tx, reason: "Winter update" }), 201);
    assert.equal(r2.status, "published"); assert.deepEqual(r2.issued.map(x => x.version), [2, 2]);
    const back = ok(await as("tea")("POST", `/policy-releases/${r2.id}/rollback`, { reason: "retention typo" }));
    assert.equal(back.status, "rolled_back"); assert.deepEqual(back.issued.map(x => x.version), [3, 3]);
    const after = ok(await as("sup1")("GET", `/districts/${ids.d1}/policy-bundles`));
    assert.deepEqual(after.map(b => [b.version, b.stage]), [[3, "rollback"], [2, "general"], [1, "pilot"]]);
    const ret = b => b.policies.find(p => p.id === "history.retention.minimum_years").value;
    assert.deepEqual([ret(after[2]), ret(after[1]), ret(after[0])], [5, 99, 5], "the rollback carries version 1's content");
    const v3 = await (await fetch(`${mc.base}/mc/api/policy-bundles/${after[0].id}/file`, { headers: { cookie: s.sup1.cookie } })).json();
    assert.equal(v3.previous_sha256, after[1].sha256, "each version points at the one before");
    assert.equal((await as("tea")("POST", `/policy-releases/${r2.id}/rollback`, { reason: "again" })).status, 409);
    const rels = ok(await as("tea")("GET", `/policy-releases?nodeId=${ids.tx}`));
    assert.deepEqual(rels.map(r => [r.kind, r.status]), [["rollback", "published"], ["release", "rolled_back"], ["release", "published"]]);
    await assert.rejects(admin.query("UPDATE master_control.policy_bundles SET version=9"), /append-only/);
    const log = ok(await as("tea")("GET", `/audit?nodeId=${ids.tx}`));
    for (const a of ["release_policies", "promote_policy_release", "rollback_policy_release"]) assert.ok(log.some(e => e.action === a && e.decision === "allowed"), a);
    assert.ok(log.some(e => e.action === "release_policies" && e.decision === "denied"));
  });

  it("refuses to roll back a release that a newer release already superseded", async () => {
    const ret = b => b.policies.find(p => p.id === "history.retention.minimum_years").value;
    ok(await as("tea")("POST", "/policy-settings", { policyId: "history.retention.minimum_years", nodeId: ids.tx, value: 7, reason: "set R1 value" }), 201);
    const r1 = ok(await as("tea")("POST", "/policy-releases", { nodeId: ids.tx, reason: "release R1" }), 201);
    ok(await as("tea")("POST", "/policy-settings", { policyId: "history.retention.minimum_years", nodeId: ids.tx, value: 11, reason: "set R2 value" }), 201);
    const r2 = ok(await as("tea")("POST", "/policy-releases", { nodeId: ids.tx, reason: "release R2" }), 201);
    const stale = await as("tea")("POST", `/policy-releases/${r1.id}/rollback`, { reason: "stale rollback" });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, "release_superseded");
    const rels = ok(await as("tea")("GET", `/policy-releases?nodeId=${ids.tx}`));
    assert.equal(rels.find(r => r.id === r1.id).status, "published");
    const latest = ok(await as("sup1")("GET", `/districts/${ids.d1}/policy-bundles`))[0];
    assert.equal(ret(latest), 11);
    const back = ok(await as("tea")("POST", `/policy-releases/${r2.id}/rollback`, { reason: "roll back R2" }));
    assert.equal(back.status, "rolled_back");
    const after = ok(await as("sup1")("GET", `/districts/${ids.d1}/policy-bundles`))[0];
    assert.equal(ret(after), 7);
  });

  it("a release can't start in the past; promotion past an unanswered pilot needs force and a written note, and is audited", async () => {
    const yesterday = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
    const back = await as("tea")("POST", "/policy-releases", { nodeId: ids.tx, reason: "backdated", effectiveFrom: yesterday });
    assert.equal(back.status, 400); assert.equal(back.body.error, "cannot_release_in_the_past");
    const rel = ok(await as("tea")("POST", "/policy-releases", { nodeId: ids.tx, reason: "Spring update", pilotDistrictIds: [ids.d1] }), 201);
    assert.equal(rel.status, "piloting");
    assert.equal((await as("tea")("POST", `/policy-releases/${rel.id}/promote`, { force: true })).status, 409, "force without a note is refused");
    assert.equal((await as("tea")("POST", `/policy-releases/${rel.id}/promote`, { note: "we waited long enough" })).status, 409, "a note without force is refused");
    assert.equal((await as("sup1")("POST", `/policy-releases/${rel.id}/promote`, { force: true, note: "district tries to push" })).status, 403, "districts don't distribute");
    const done = ok(await as("tea")("POST", `/policy-releases/${rel.id}/promote`, { force: true, note: "pilot district unreachable" }));
    assert.equal(done.status, "published");
    const log = ok(await as("tea")("GET", `/audit?nodeId=${ids.tx}`));
    const e = log.find(x => x.action === "promote_policy_release" && x.target_id === rel.id && x.decision === "allowed");
    assert.ok(e, "the override is in the audit log");
    assert.deepEqual(e.detail.overridden, [{ district: ids.d1, state: "no_response" }]); assert.equal(e.detail.note, "pilot district unreachable");
  });

  it("a missing signing key refuses release, promotion and rollback, and signs again when restored", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "mc-signing-key-"));
    const file = path.join(dir, "policy-signing-secret");
    const secret = crypto.randomBytes(24).toString("hex");
    writeFileSync(file, secret);
    const savedMc = mc, savedTea = s.tea;
    let extra;
    try {
      // A dedicated server whose key comes from the file, so emptying the file
      // removes the key without stopping it. It shares the database.
      extra = await startMc({ MC_POLICY_SIGNING_SECRET_FILE: file });
      mc = extra; s.tea = await signIn("tea"); assert.equal(s.tea.status, 303);
      const pilot = ok(await as("tea")("POST", "/policy-releases", { nodeId: ids.tx, reason: "pilot without a key", pilotDistrictIds: [ids.d1] }), 201);
      assert.equal(pilot.status, "piloting");
      const rels = ok(await as("tea")("GET", `/policy-releases?nodeId=${ids.tx}`));
      const published = rels.find(r => r.kind === "release" && r.status === "published");
      assert.ok(published, "a published release to roll back");
      const bundleCount = async district => (await admin.query("SELECT count(*)::int AS n FROM master_control.policy_bundles WHERE ($1::text IS NULL OR district_node_id=$1)", [district])).rows[0].n;
      const allowedAudits = async () => Object.fromEntries((await admin.query(`SELECT action, count(*)::int AS n FROM master_control.audit_log
        WHERE decision='allowed' AND action = ANY($1) GROUP BY action`, [["release_policies", "promote_policy_release", "rollback_policy_release"]])).rows.map(r => [r.action, r.n]));
      const before = { d1: await bundleCount(ids.d1), all: await bundleCount(null), allowed: await allowedAudits() };

      writeFileSync(file, "");
      assert.deepEqual(ok(await as("tea")("GET", "/policy-signing-key")), { configured: false });
      const release = await as("tea")("POST", "/policy-releases", { nodeId: ids.tx, reason: "no key on the box" });
      assert.equal(release.status, 503); assert.equal(release.body.error, "policy_signing_not_configured");
      const promote = await as("tea")("POST", `/policy-releases/${pilot.id}/promote`, { force: true, note: "pilot unreachable" });
      assert.equal(promote.status, 503); assert.equal(promote.body.error, "policy_signing_not_configured");
      const rollback = await as("tea")("POST", `/policy-releases/${published.id}/rollback`, { reason: "no key to re-sign with" });
      assert.equal(rollback.status, 503); assert.equal(rollback.body.error, "policy_signing_not_configured");

      assert.equal(await bundleCount(ids.d1), before.d1, "no bundle for the pilot district");
      assert.equal(await bundleCount(null), before.all, "nothing was issued anywhere");
      assert.deepEqual(await allowedAudits(), before.allowed, "none of the attempts was audited as allowed");
      const after = ok(await as("tea")("GET", `/policy-releases?nodeId=${ids.tx}`));
      assert.equal(after.find(r => r.id === pilot.id).status, "piloting", "nothing was published");
      assert.equal(after.find(r => r.id === published.id).status, "published", "nothing was rolled back");

      writeFileSync(file, secret);
      const promoted = ok(await as("tea")("POST", `/policy-releases/${pilot.id}/promote`, { force: true, note: "pilot unreachable" }));
      assert.equal(promoted.status, "published");
      const newest = ok(await as("tea")("GET", `/districts/${ids.d2}/policy-bundles`))[0];
      const signed = await (await fetch(`${mc.base}/mc/api/policy-bundles/${newest.id}/file`, { headers: { cookie: s.tea.cookie } })).json();
      const check = verifyBundle(signed, parsePublicKey(bundleKeys(secret).public));
      assert.equal(check.ok, true, check.reason);
      assert.equal(check.body.district.tenant_ref, "tenant-hill", "the promote is signed with the restored key");
    } finally {
      mc = savedMc; s.tea = savedTea;
      await extra?.stop();
      // The file secret registered itself in the registry; put the main key back
      // so later tests see the registry as they left it.
      const c = new pg.Client(db.adminUrl); await c.connect();
      try {
        await c.query("SET search_path = master_control");
        await registerSigningKey(c, bundleKeys(env.MC_POLICY_SIGNING_SECRET));
        await c.query("DELETE FROM signing_keys WHERE fingerprint=$1", [bundleKeys(secret).fingerprint]);
      } finally { await c.end(); }
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // ---- FED-06: exchange gateway (aggregates only) ---------------------------
  it("an aggregate exchange needs both sides' approval, the district's key, and only minimized data", async () => {
    const xkeys = exchangeKeys(crypto.randomBytes(24).toString("hex"));
    const propose = (who, extra = {}) => as(who)("POST", "/exchange-agreements", { producerNodeId: ids.d1, recipientNodeId: ids.tx, dataset: "enrollment_by_grade",
      purpose: "state_reporting", legalBasis: "State education code reporting requirement", minCellSize: 10, effectiveTo: "2099-12-31", ...extra });
    assert.equal((await propose("tea", { producerNodeId: ids.tx })).status, 422, "only a district produces");
    assert.match((await propose("tea", { minCellSize: 3 })).body.errors.join(";"), /at least 5/);
    assert.match((await propose("tea", { fields: ["school_id", "student_id"] })).body.errors.join(";"), /fields outside/);
    assert.equal((await propose("op")).status, 403, "the platform can't ask for a district's data");
    const ag = ok(await propose("tea"), 201);
    ids.xa = ag.id;
    assert.equal((await as("sup1")("POST", `/exchange-agreements/${ag.id}/approve`, {})).status, 422, "the district supplies its EduOS key");
    ok(await as("sup1")("POST", `/exchange-agreements/${ag.id}/approve`, { publicKey: xkeys.public }));
    assert.equal(ok(await as("tea")("POST", `/exchange-agreements/${ag.id}/approve`, {})).status, "active");
    const raw = [{ school_id: "s1", school_name: "Elm", grade_level: "3", student_count: 42 }, { school_id: "s1", school_name: "Elm", grade_level: "4", student_count: 6 },
      { school_id: "s1", school_name: "Elm", grade_level: "5", student_count: 25 }];
    const env = (rows, day = today()) => signEnvelope({ format: ENVELOPE_FORMAT, agreement_id: ag.id, producer: { tenant_ref: "tenant-lakeside", name: "Lakeside ISD" }, dataset: "enrollment_by_grade",
      fields: DATASETS.enrollment_by_grade.fields, purpose: "state_reporting", snapshot: true, as_of: day, period: { from: day, to: day },
      suppression: { min_cell_size: 10, suppressed_cells: rows.filter(r => r.suppressed).length, secondary: true }, generated_at: day, rows }, xkeys);
    ids.xkeys = xkeys; ids.xenv = () => env(minimize("enrollment_by_grade", raw, DATASETS.enrollment_by_grade.fields, 10));
    const past = resign(ids.xenv(), { period: { from: "2025-08-01", to: today() } }, xkeys);
    assert.equal((await as("sup1")("POST", `/exchange-agreements/${ag.id}/deliveries`, past)).body.error, "not_a_snapshot", "today's counts can't be labelled as an earlier period");
    const unmin = await as("sup1")("POST", `/exchange-agreements/${ag.id}/deliveries`, env(raw));
    assert.equal(unmin.status, 422); assert.equal(unmin.body.error, "not_minimized");
    assert.equal((await as("vp")("POST", `/exchange-agreements/${ag.id}/deliveries`, env(minimize("enrollment_by_grade", raw, DATASETS.enrollment_by_grade.fields, 10)))).status, 403, "only whoever shares for the district delivers");
    const d1 = ok(await as("sup1")("POST", `/exchange-agreements/${ag.id}/deliveries`, env(minimize("enrollment_by_grade", raw, DATASETS.enrollment_by_grade.fields, 10))), 201);
    assert.deepEqual([d1.version, d1.rows, d1.suppressed], [1, 3, 2]);
    assert.equal((await as("sup1")("POST", `/exchange-agreements/${ag.id}/deliveries`, env(minimize("enrollment_by_grade", raw, DATASETS.enrollment_by_grade.fields, 10)))).body.error, "already_delivered");
    const corrected = raw.map(r => ({ ...r, student_count: r.student_count + 10 }));
    const d2 = ok(await as("sup1")("POST", `/exchange-agreements/${ag.id}/deliveries`, env(minimize("enrollment_by_grade", corrected, DATASETS.enrollment_by_grade.fields, 10))), 201);
    assert.equal(d2.version, 2, "a correction for the same period is a new version");
    ids.xd = d2.id;
  });

  it("signed terms carry exactly the agreed fields, only for the producing district's sharer", async () => {
    const partial = ok(await as("tea")("POST", "/exchange-agreements", { producerNodeId: ids.d1, recipientNodeId: ids.tx, dataset: "enrollment_by_grade",
      fields: ["school_id", "grade_level", "student_count"], purpose: "operations_planning", legalBasis: "State education code reporting requirement", minCellSize: 12, effectiveTo: "2099-12-31" }), 201);
    ids.xpartial = partial.id;
    assert.equal((await as("sup1")("GET", `/exchange-agreements/${partial.id}/terms`)).body.error, "agreement_proposed", "no terms before both sides approve");
    ok(await as("sup1")("POST", `/exchange-agreements/${partial.id}/approve`, { publicKey: ids.xkeys.public }));
    ok(await as("tea")("POST", `/exchange-agreements/${partial.id}/approve`, {}));
    assert.equal((await as("tea")("GET", `/exchange-agreements/${partial.id}/terms`)).status, 403, "the recipient can't issue the producer's terms");
    assert.equal((await as("vp")("GET", `/exchange-agreements/${partial.id}/terms`)).status, 403);
    const t = await as("sup1")("GET", `/exchange-agreements/${partial.id}/terms`);
    assert.equal(t.status, 200);
    const key = ok(await as("op")("GET", "/policy-signing-key"));
    const v = verifyTerms(t.body, parsePublicKey(key.publicKey), "tenant-lakeside", today());
    assert.equal(v.ok, true, v.reason);
    assert.deepEqual([v.terms.agreement_id, v.terms.fields, v.terms.purpose, v.terms.min_cell_size], [partial.id, ["school_id", "grade_level", "student_count"], "operations_planning", 12]);
    // A report with every field is refused for an agreement that approved fewer.
    const all = resign(ids.xenv(), { agreement_id: partial.id, purpose: "operations_planning" }, ids.xkeys);
    assert.equal((await as("sup1")("POST", `/exchange-agreements/${partial.id}/deliveries`, all)).body.error, "wrong_fields");
  });

  it("an agreement that hasn't started can't take deliveries, be read, or issue terms", async () => {
    const later = ok(await as("tea")("POST", "/exchange-agreements", { producerNodeId: ids.d1, recipientNodeId: ids.tx, dataset: "enrollment_by_grade",
      purpose: "state_reporting", legalBasis: "State education code reporting requirement", minCellSize: 10, effectiveFrom: "2099-01-01", effectiveTo: "2099-12-31" }), 201);
    ok(await as("sup1")("POST", `/exchange-agreements/${later.id}/approve`, { publicKey: ids.xkeys.public }));
    assert.equal(ok(await as("tea")("POST", `/exchange-agreements/${later.id}/approve`, {})).status, "active");
    const env = resign(ids.xenv(), { agreement_id: later.id }, ids.xkeys);
    assert.equal((await as("sup1")("POST", `/exchange-agreements/${later.id}/deliveries`, env)).body.error, "agreement_not_started");
    assert.equal((await as("sup1")("GET", `/exchange-agreements/${later.id}/terms`)).body.error, "agreement_not_started");
    // A delivery that exists (made while it was in force) still can't be read before the start date.
    const now = ok(await as("tea")("POST", "/exchange-agreements", { producerNodeId: ids.d1, recipientNodeId: ids.tx, dataset: "enrollment_by_grade",
      purpose: "state_reporting", legalBasis: "State education code reporting requirement", minCellSize: 10, effectiveTo: "2099-12-31" }), 201);
    ok(await as("sup1")("POST", `/exchange-agreements/${now.id}/approve`, { publicKey: ids.xkeys.public }));
    ok(await as("tea")("POST", `/exchange-agreements/${now.id}/approve`, {}));
    const d = ok(await as("sup1")("POST", `/exchange-agreements/${now.id}/deliveries`, resign(ids.xenv(), { agreement_id: now.id }, ids.xkeys)), 201);
    await admin.query("UPDATE master_control.exchange_agreements SET effective_from='2099-01-01' WHERE id=$1", [now.id]);
    const r = await as("tea")("GET", `/exchange-deliveries/${d.id}`);
    assert.equal(r.status, 410); assert.equal(r.body.reason, "agreement_not_started");
  });

  it("an agreement past its end date takes no deliveries and issues no terms; a report can't be dated in the future", async () => {
    const mk = ok(await as("tea")("POST", "/exchange-agreements", { producerNodeId: ids.d1, recipientNodeId: ids.tx, dataset: "enrollment_by_grade",
      purpose: "state_reporting", legalBasis: "State education code reporting requirement", minCellSize: 10, effectiveTo: "2099-12-31" }), 201);
    ok(await as("sup1")("POST", `/exchange-agreements/${mk.id}/approve`, { publicKey: ids.xkeys.public }));
    ok(await as("tea")("POST", `/exchange-agreements/${mk.id}/approve`, {}));
    const tomorrow = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
    const future = resign(ids.xenv(), { agreement_id: mk.id, as_of: tomorrow, period: { from: tomorrow, to: tomorrow } }, ids.xkeys);
    assert.equal((await as("sup1")("POST", `/exchange-agreements/${mk.id}/deliveries`, future)).body.error, "dated_in_the_future");
    await admin.query("UPDATE master_control.exchange_agreements SET effective_from='2020-01-01', effective_to='2020-12-31' WHERE id=$1", [mk.id]);
    assert.equal((await as("sup1")("POST", `/exchange-agreements/${mk.id}/deliveries`, resign(ids.xenv(), { agreement_id: mk.id }, ids.xkeys))).body.error, "agreement_expired");
    assert.equal((await as("sup1")("GET", `/exchange-agreements/${mk.id}/terms`)).body.error, "agreement_expired");
  });

  it("only the parties read deliveries, while the agreement is in force; every read is audited; revoking stops it", async () => {
    const read = await as("tea")("GET", `/exchange-deliveries/${ids.xd}`);
    assert.equal(read.status, 200); assert.deepEqual(read.body.data.envelope.rows.map(r => r.student_count), [52, 16, 35]);
    assert.equal((await as("op")("GET", `/exchange-deliveries/${ids.xd}`)).status, 403, "no global access, even to aggregates");
    assert.equal((await as("vp")("GET", `/exchange-deliveries/${ids.xd}`)).status, 403);
    const list = ok(await as("sup1")("GET", `/exchange-agreements?nodeId=${ids.d1}`));
    assert.equal(list.find(a => a.id === ids.xa).deliveries, 2);
    ok(await as("sup1")("POST", `/exchange-agreements/${ids.xa}/revoke`, { reason: "Board withdrew consent" }));
    assert.equal((await as("tea")("GET", `/exchange-deliveries/${ids.xd}`)).status, 410);
    assert.equal((await as("sup1")("POST", `/exchange-agreements/${ids.xa}/deliveries`, {})).body.error, "agreement_revoked");
    const log = ok(await as("sup1")("GET", `/audit?nodeId=${ids.d1}&limit=500`));
    const reads = log.filter(e => e.action === "read_exchange_delivery" && e.target_id === ids.xd);
    assert.deepEqual(reads.map(e => e.decision).sort(), ["allowed", "denied", "denied", "denied"]);
    for (const a of ["propose_exchange", "approve_exchange", "deliver_exchange", "revoke_exchange"]) assert.ok(log.some(e => e.action === a), a);
    await assert.rejects(admin.query("DELETE FROM master_control.exchange_deliveries"), /append-only/);
  });

  // ---- FED-07: jurisdiction rules ---------------------------------------------
  it("a district's consent and residency rules bind its exchange agreements", async () => {
    ok(await as("sup1")("POST", "/policy-settings", { policyId: "exchange.consent_reference.required", nodeId: ids.d1, value: true, reason: "board policy 7.12" }), 201);
    assert.equal((await as("sup1")("GET", `/exchange-agreements/${ids.xpartial}/terms`)).body.error, "consent_reference_required", "an agreement approved without one issues no terms now");
    const base = { producerNodeId: ids.d1, recipientNodeId: ids.tx, dataset: "enrollment_by_grade", purpose: "state_reporting", legalBasis: "State education code reporting requirement", minCellSize: 10, effectiveTo: "2099-12-31" };
    const ag = ok(await as("tea")("POST", "/exchange-agreements", base), 201);
    const noConsent = await as("sup1")("POST", `/exchange-agreements/${ag.id}/approve`, { publicKey: ids.xkeys.public });
    assert.equal(noConsent.status, 422); assert.match(noConsent.body.errors.join(";"), /consent or authorization/);
    ok(await as("sup1")("POST", `/exchange-agreements/${ag.id}/approve`, { publicKey: ids.xkeys.public, consentReference: "Board resolution 2026-14" }));
    ok(await as("tea")("POST", `/exchange-agreements/${ag.id}/approve`, {}));
    ids.xconsent = ag.id;
    const tr = await as("sup1")("GET", `/exchange-agreements/${ag.id}/terms`), t = tr.body;
    assert.equal(tr.status, 200, JSON.stringify(t));
    assert.equal(t.consent_reference, "Board resolution 2026-14"); assert.equal(t.recipient.jurisdiction_id, "US-TX");

    // Residency: the state narrows it to in-state; the district can't widen it back.
    ok(await as("tea")("POST", "/policy-settings", { policyId: "data.residency.scope", nodeId: ids.tx, value: "in_state", reason: "state data residency rule" }), 201);
    ok(await as("sup1")("POST", "/policy-settings", { policyId: "data.residency.scope", nodeId: ids.d1, value: "us", reason: "trying to widen" }), 201);
    const r = ok(await as("sup1")("GET", `/policies/data.residency.scope/resolve?nodeId=${ids.d1}`));
    assert.equal(r.value, "in_state"); assert.ok(r.conflicts.some(c => c.reason === "looser_than_inherited"));
    const out = await as("sup1")("POST", "/exchange-agreements", { ...base, recipientNodeId: "platform" });
    assert.equal(out.status, 422); assert.match(out.body.errors.join(";"), /residency/);
    ok(await as("tea")("POST", "/exchange-agreements", base), 201, "an in-state recipient is fine");
  });

  // ---- FED-08: security operations -------------------------------------------
  it("a district replaces its exchange key; reports signed with the old one are refused", async () => {
    const next = exchangeKeys(crypto.randomBytes(24).toString("hex"));
    assert.equal((await as("tea")("POST", `/exchange-agreements/${ids.xconsent}/rotate-key`, { publicKey: next.public, reason: "planned rotation" })).status, 403, "only the producer's sharer");
    assert.equal((await as("sup1")("POST", `/exchange-agreements/${ids.xconsent}/rotate-key`, { publicKey: ids.xkeys.public, reason: "same key" })).status, 422);
    const rotate = (publicKey, reason) => as("sup1")("POST", `/exchange-agreements/${ids.xconsent}/rotate-key`, { publicKey, reason });
    const old = next.public.split(".")[0];
    ok(await rotate(old, "planned yearly rotation"));
    ok(await rotate(next.public, "SEC-09: add the quantum-safe half"));
    assert.equal((await rotate(old, "take it away again")).status, 422);
    const oneSignature = resign(ids.xenv(), { agreement_id: ids.xconsent }, next); delete oneSignature.signature.pq;
    assert.equal((await as("sup1")("POST", `/exchange-agreements/${ids.xconsent}/deliveries`, oneSignature)).body.error, "missing_quantum_safe_signature");
    assert.equal((await as("sup1")("POST", `/exchange-agreements/${ids.xconsent}/deliveries`, resign(ids.xenv(), { agreement_id: ids.xconsent }, ids.xkeys))).body.error, "wrong_key");
    ids.xdnew = ok(await as("sup1")("POST", `/exchange-agreements/${ids.xconsent}/deliveries`, resign(ids.xenv(), { agreement_id: ids.xconsent }, next)), 201).id;
    ids.xnext = next;
  });

  it("an incident freezes exchanges under its node and signs out everyone with a role there", async () => {
    assert.equal((await as("vp")("GET", "/me")).status, 200);
    assert.equal((await as("vp")("POST", "/incidents", { nodeId: ids.tx, severity: "high", summary: "Suspected stolen credentials" })).status, 403, "only within your own scope");
    const inc = ok(await as("sup1")("POST", "/incidents", { nodeId: ids.d1, severity: "high", summary: "Suspected stolen credentials at Lakeside", freezeExchange: true, signOut: true }), 201);
    assert.ok(inc.sessionsEnded >= 1);
    assert.equal((await as("vp")("GET", "/me")).status, 401, "signed out");
    assert.equal((await as("sup1")("GET", "/me")).status, 200, "not whoever opened it");
    assert.equal((await as("tea")("GET", `/exchange-deliveries/${ids.xdnew}`)).status, 423);
    assert.equal((await as("sup1")("GET", `/exchange-agreements/${ids.xconsent}/terms`)).body.error, "incident_freeze");
    assert.equal((await as("sup1")("POST", `/exchange-agreements/${ids.xconsent}/deliveries`, resign(ids.xenv(), { agreement_id: ids.xconsent, generated_at: "2026-01-02" }, ids.xnext))).body.error, "incident_freeze");
    const alerts = ok(await as("op")("GET", "/security/alerts"));
    assert.ok(alerts.some(a => a.kind === "open_incident" && a.detail.id === inc.id && a.severity === "high"));
    assert.ok(alerts.some(a => a.kind === "audit_chain_broken" && a.severity === "critical"), "the tampering test above broke the chain, and it stays broken");
    assert.equal((await as("sup1")("GET", "/security/alerts")).status, 403, "platform only");
    assert.deepEqual(ok(await as("tea")("GET", `/incidents?nodeId=${ids.tx}`)).map(i => [i.id, i.status]), [[inc.id, "open"]]);
    ok(await as("tea")("POST", `/incidents/${inc.id}/close`, { note: "Credentials reset; no data accessed" }));
    assert.equal((await as("tea")("GET", `/exchange-deliveries/${ids.xdnew}`)).status, 200, "the freeze ends with the incident");
    const log = ok(await as("sup1")("GET", `/audit?nodeId=${ids.d1}&limit=500`));
    for (const a of ["open_incident", "close_incident", "rotate_exchange_key"]) assert.ok(log.some(e => e.action === a && e.decision === "allowed"), a);
  });

  it("FED-09 records closed-period allocations with exact shares and independent approval", async t => {
    const isolated = await startMc();
    t.after(isolated.stop);
    const call = who => as(who, isolated.base);
    ok(await call("op")("POST", "/assignments", { nodeId: "platform", roleId: "platform-operator",
      subject: "catalog-reviewer", displayName: "Catalog Reviewer", approvalReference: "fed09-test" }), 201);
    s.catalogReviewer = await signIn("catalog-reviewer", { base: isolated.base });
    assert.equal(s.catalogReviewer.status, 303);
    const service = { key: "regional-support", name: "Regional support", description: "Shared support", billingUnit: "flat" };
    const catalogPath = "/service-catalog";
    const allocations = "/cost-allocations";
    const districtEntitlements = id => `/districts/${id}/service-entitlements`;
    assert.equal((await fetch(`${isolated.base}/mc/api${allocations}`)).status, 401);
    assert.equal((await call("sup1")("POST", catalogPath, service)).status, 403);
    assert.equal((await call("sup1")("GET", districtEntitlements(ids.d1))).status, 403);
    assert.equal((await call("op")("POST", catalogPath, service, { csrf: false })).body.error, "csrf_failed");
    ok(await call("op")("POST", catalogPath, service), 201);
    const entitlement = { serviceKey: service.key, effectiveFrom: "2020-01-01", effectiveTo: "2020-01-31" };
    const e1 = ok(await call("op")("POST", districtEntitlements(ids.d1), entitlement), 201);
    ok(await call("op")("POST", districtEntitlements(ids.d2), { ...entitlement, effectiveFrom: "2020-01-15", effectiveTo: undefined }), 201);
    assert.equal((await call("op")("POST", districtEntitlements(ids.d1), { ...entitlement, effectiveFrom: "2020-01-31", effectiveTo: undefined })).status, 409);
    assert.equal((await call("op")("POST", districtEntitlements(ids.k1), entitlement)).status, 400);
    const nextEntitlement = ok(await call("op")("POST", districtEntitlements(ids.d1), { ...entitlement, effectiveFrom: "2020-02-01", effectiveTo: "2020-02-28" }), 201);
    assert.ok(!("revoked_at" in nextEntitlement));
    assert.deepEqual(ok(await call("op")("GET", districtEntitlements(ids.d1))).map(e => e.id), [e1.id, nextEntitlement.id]);
    const past = ok(await call("op")("POST", districtEntitlements(ids.d1), { ...entitlement, effectiveFrom: "1900-01-01", effectiveTo: "1900-01-01" }), 201);
    assert.equal(ok(await call("op")("POST", `/service-entitlements/${past.id}/revoke`, { reason: "Historical correction" })).effective_to, "1900-01-01");
    const future = ok(await call("op")("POST", districtEntitlements(ids.d1), { serviceKey: service.key, effectiveFrom: "9999-12-31" }), 201);
    assert.ok(!("effective_to" in future));
    assert.equal(ok(await call("op")("POST", `/service-entitlements/${future.id}/revoke`, { reason: "Future grant canceled" })).effective_to, "9999-12-30");

    const clients = [new pg.Client(mcUrl), new pg.Client(mcUrl)];
    try {
      for (const client of clients) {
        await client.connect();
        await client.query("SELECT set_config('mc.principal_id', $1, false)", [s.op.me.principalId]);
      }
      const sql = `INSERT INTO master_control.service_entitlements(id,district_node_id,service_key,effective_from,effective_to,granted_by)
        VALUES ($1,$2,$3,'2000-01-01','2000-01-31',$4)`;
      const results = await Promise.allSettled(clients.map((client, i) => client.query(sql,
        [`ent-000000000000000${i + 1}`, ids.d1, service.key, s.op.me.principalId])));
      assert.deepEqual(results.map(result => result.status === "fulfilled" ? "inserted" : result.reason.code).sort(), ["23P01", "inserted"]);
    } finally { await Promise.all(clients.map(client => client.end())); }
    ok(await call("op")("POST", `${catalogPath}/${service.key}/retire`, { reason: "Program ended" }));
    assert.equal((await call("op")("POST", districtEntitlements(ids.d1), entitlement)).status, 400);

    const record = { serviceKey: service.key, periodStart: "2020-01-01", periodEnd: "2020-01-31", totalCents: 5, basis: "equal" };
    for (const change of [{ periodEnd: today() }, { periodEnd: "9999-12-31" }, { periodEnd: "2020-02-30" }, { totalCents: 1.5 },
      { currency: "EUR" }, { basis: "per_student", studentCounts: { [ids.d1]: 5 } },
      { basis: "per_student", studentCounts: { [ids.d1]: 5, [ids.k1]: 1 } },
      { basis: "per_student", studentCounts: { [ids.d1]: 0, [ids.d2]: 0 } }]) {
      assert.equal((await call("op")("POST", allocations, { ...record, ...change })).status, 400, JSON.stringify(change));
    }
    assert.equal((await call("op")("POST", allocations, { ...record, periodStart: "2010-01-01", periodEnd: "2010-01-31" })).status, 400);
    const equal = ok(await call("op")("POST", allocations, record), 201);
    assert.equal(equal.status, "draft");
    assert.ok(!("approved_by" in equal));
    assert.deepEqual(equal.lines.map(line => line.district_node_id), [ids.d1, ids.d2].sort());
    assert.deepEqual(equal.lines.map(line => line.share_cents), ["3", "2"]);
    const weighted = ok(await call("op")("POST", allocations, { ...record, periodEnd: "2020-02-01",
      totalCents: "9223372036854775807", basis: "per_student", studentCounts: { [ids.d1]: 1, [ids.d2]: 2 } }), 201);
    assert.deepEqual(Object.fromEntries(weighted.lines.map(line => [line.district_node_id, line.share_cents])),
      { [ids.d1]: "3074457345618258602", [ids.d2]: "6148914691236517205" });
    assert.equal(weighted.lines.reduce((sum, line) => sum + BigInt(line.share_cents), 0n), BigInt(weighted.total_cents));

    const actor = s.op.me.principalId, reviewer = s.catalogReviewer.me.principalId;
    const c = new pg.Client(mcUrl);
    await c.connect();
    try {
      await c.query("SET search_path = master_control, pg_temp");
      const context = principal => c.query("SELECT set_config('mc.principal_id', $1, false)", [principal]);
      assert.equal((await c.query("SELECT * FROM cost_allocations")).rowCount, 0);
      await context(s.sup1.me.principalId);
      assert.equal((await c.query("SELECT * FROM service_entitlements")).rowCount, 0);
      await assert.rejects(c.query("INSERT INTO service_catalog(key,name,description,billing_unit) VALUES ('denied','Test','Test','flat')"), { code: "42501" });
      await context(actor);
      assert.equal((await c.query("SELECT count(*)::int AS n FROM cost_allocations")).rows[0].n, 2);
      const insert = `INSERT INTO cost_allocations(id,service_key,period_start,period_end,total_cents,basis,recorded_by)
        VALUES ('ca-0000000000000000',$1,'2020-01-01',$2,5,'equal',$3)`;
      for (const end of [today(), "9999-12-31"]) await assert.rejects(c.query(insert, [service.key, end, actor]), { code: "23514" });
      await assert.rejects(c.query(`INSERT INTO service_entitlements(id,district_node_id,service_key,effective_from,granted_by)
        VALUES ('ent-0000000000000000',$1,$2,'2020-01-01',$3)`, [ids.d1, service.key, actor]), /active_service_required/);
      await assert.rejects(c.query("UPDATE cost_allocations SET status='approved', approved_by=$2 WHERE id=$1", [equal.id, actor]), { code: "23514" });
      await assert.rejects(c.query("UPDATE cost_allocations SET status='approved', approved_by=$2 WHERE id=$1", [equal.id, reviewer]), { code: "42501" });
      assert.equal((await call("op")("POST", `${allocations}/${equal.id}/approve`)).body.error, "different_operator_required");
      assert.equal((await call("sup1")("POST", `${allocations}/${equal.id}/approve`)).status, 403);
      assert.equal(ok(await call("catalogReviewer")("POST", `${allocations}/${equal.id}/approve`)).approved_by, reviewer);
      await context(reviewer);
      await assert.rejects(c.query("UPDATE cost_allocations SET total_cents=8 WHERE id=$1", [equal.id]), { code: "42501" });
      await assert.rejects(c.query("UPDATE cost_allocations SET status='approved', approved_by=$2 WHERE id=$1", [equal.id, reviewer]), /invalid_allocation_transition/);
      await assert.rejects(c.query("UPDATE cost_allocation_lines SET share_cents=8 WHERE allocation_id=$1", [equal.id]), { code: "42501" });
      await assert.rejects(c.query("INSERT INTO cost_allocation_lines VALUES ($1,$2,1,1)", [equal.id, ids.k1]), { code: "42501" });
      await assert.rejects(c.query("DELETE FROM service_catalog WHERE key=$1", [service.key]), { code: "42501" });
      await assert.rejects(c.query("UPDATE service_entitlements SET district_node_id=$2 WHERE id=$1", [e1.id, ids.d2]), { code: "42501" });
    } finally { await c.end(); }

    assert.equal(ok(await call("op")("POST", `${allocations}/${weighted.id}/void`, { reason: "Draft withdrawn" })).status, "void");
    const voided = ok(await call("catalogReviewer")("POST", `${allocations}/${equal.id}/void`, { reason: "Ledger correction" }));
    assert.equal(voided.approved_by, reviewer);
    assert.equal((await call("op")("POST", `${allocations}/${equal.id}/void`, { reason: "Duplicate void" })).status, 409);
    assert.equal(ok(await call("op")("GET", `${allocations}/${equal.id}`)).status, "void");
    assert.ok(ok(await call("op")("GET", allocations)).some(row => row.id === equal.id));
    const { rows: audit } = await admin.query(`SELECT target_id, decision, reason, detail FROM master_control.audit_log
      WHERE action IN ('create_service','void_cost_allocation','approve_cost_allocation') ORDER BY seq`);
    assert.ok(audit.some(row => row.target_id === equal.id && row.decision === "allowed"));
    assert.ok(audit.some(row => row.reason === "different_operator_required" && row.decision === "denied"));
    assert.ok(audit.every(row => row.detail === null && row.reason !== "Ledger correction"));
  });

  it("FED-09 limits each signed-in operator independently", async t => {
    const isolated = await startMc();
    t.after(isolated.stop);
    const call = who => as(who, isolated.base);
    for (const subject of ["catalog-limit-one", "catalog-limit-two"]) {
      ok(await call("op")("POST", "/assignments", { nodeId: "platform", roleId: "platform-operator",
        subject, displayName: "Catalog Rate Test", approvalReference: "fed09-test" }), 201);
      s[subject] = await signIn(subject, { base: isolated.base });
      assert.equal(s[subject].status, 303);
    }
    const get = who => fetch(`${isolated.base}/mc/api/cost-allocations`, { headers: who ? { cookie: s[who].cookie } : {} });
    assert.equal((await get()).status, 401);
    for (let i = 0; i < 60; i++) assert.equal((await get("catalog-limit-one")).status, 200);
    assert.equal((await get("catalog-limit-one")).status, 429);
    assert.equal((await get("catalog-limit-two")).status, 200);
  });

  // ---- FED-10: resilience ------------------------------------------------------
  it("a backup of the master_control schema restores into a new database and checks out the same", async () => {
    const PG_DUMP = pgTool("pg_dump"), PG_RESTORE = pgTool("pg_restore");
    if (!PG_DUMP || !PG_RESTORE) { assert.ok(!process.env.CI, "pg_dump and pg_restore are required in CI"); return; }
    const dir = mkdtempSync(path.join(os.tmpdir(), "mc-backup-"));
    const restored = `${new URL(db.adminUrl).pathname.slice(1)}_mc_restored`;
    const sup = new pg.Client(PG_URL); await sup.connect();
    try {
      await exec(PG_DUMP, ["-Fc", "-n", "master_control", "-f", path.join(dir, "mc.dump"), db.adminUrl]);
      await sup.query(`CREATE DATABASE ${restored}`);
      const ru = new URL(db.adminUrl); ru.pathname = `/${restored}`;
      await exec(PG_RESTORE, ["--exit-on-error", "-d", ru.toString(), path.join(dir, "mc.dump")]);
      const mcRestored = new URL(mcUrl); mcRestored.pathname = `/${restored}`;
      const verify = async url => { const r = await run(["src/master-control/verify.js"], { ...env, MC_DATABASE_URL: url }); return { code: r.code, report: JSON.parse(r.out.trim().split("\n").at(-1)) }; };
      const [a, b] = await Promise.all([verify(mcUrl), verify(mcRestored.toString())]);
      assert.deepEqual(b.report, a.report, "the copy checks out exactly like the original");
      assert.equal(a.report.audit.ok, false, "the tampering test broke the chain; the check says so");
      assert.equal(a.code, 1);
      assert.ok(a.report.bundles.checked > 0); assert.deepEqual(a.report.bundles.problems, []);
      assert.ok(a.report.deliveries.checked > 0); assert.deepEqual(a.report.deliveries.problems, []);
      assert.equal(a.report.model.ok, true);
      // A changed delivery on the copy is caught.
      const rc = new pg.Client(ru.toString()); await rc.connect();
      try {
        await rc.query("ALTER TABLE master_control.exchange_deliveries DISABLE TRIGGER USER");
        await rc.query("UPDATE master_control.exchange_deliveries SET envelope = jsonb_set(envelope, '{rows,0,student_count}', '999') WHERE id = (SELECT id FROM master_control.exchange_deliveries ORDER BY delivered_at LIMIT 1)");
      } finally { await rc.end(); }
      assert.equal((await verify(mcRestored.toString())).report.deliveries.problems[0].problem, "altered");
    } finally {
      await sup.query(`DROP DATABASE IF EXISTS ${restored} WITH (FORCE)`).catch(() => {}); await sup.end();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("after a restore is recorded, every district's next bundle version jumps past what it may already hold", async () => {
    const before = ok(await as("sup1")("GET", `/districts/${ids.d1}/policy-bundles`))[0];
    const rec = await run(["src/master-control/after-restore.js", "--note", "Restored from the 02:00 backup (drill)", "--skip", "100"], env);
    assert.equal(rec.code, 0, rec.out);
    assert.equal((await run(["src/master-control/after-restore.js", "--note", "x"], env)).code, 1, "a note is required");
    ok(await as("tea")("POST", "/policy-releases", { nodeId: ids.tx, reason: "re-issue after restore drill" }), 201);
    const after = ok(await as("sup1")("GET", `/districts/${ids.d1}/policy-bundles`));
    assert.equal(after[0].version, before.version + 101);
    const file = await (await fetch(`${mc.base}/mc/api/policy-bundles/${after[0].id}/file`, { headers: { cookie: s.sup1.cookie } })).json();
    assert.equal(file.previous_sha256, before.sha256, "Master Control's own chain stays unbroken");
    const v = await run(["src/master-control/verify.js"], env);
    const report = JSON.parse(v.out.trim().split("\n").at(-1));
    assert.deepEqual(report.bundles.problems, [], "the jump is expected after the recorded restore");
    assert.equal(report.restores.length, 1);
    const log = ok(await as("op")("GET", "/audit/verify"));
    assert.ok(log.entries > 0);
    await assert.rejects(admin.query("DELETE FROM master_control.restore_events"), /append-only/);
  });

  it("SEC-09: a key registered before its quantum-safe half gains it, older bundles still check out, and a stripped one doesn't", async () => {
    const keys = bundleKeys(env.MC_POLICY_SIGNING_SECRET);
    const c = new pg.Client(db.adminUrl); await c.connect();
    try {
      await c.query("SET search_path = master_control"); await c.query("BEGIN");
      const problems = async () => (await verifyIntegrity(c)).bundles.problems.map(p => [p.version, p.problem]);
      const { rows: chain } = await c.query(`SELECT id, version FROM policy_bundles WHERE district_node_id=$1 ORDER BY version`, [ids.d1]);
      assert.ok(chain.length > 2); assert.deepEqual(await problems(), []);
      await c.query("SET LOCAL session_replication_role = replica"); // past the append-only trigger, in this rolled-back transaction only
      const strip = b => c.query("UPDATE policy_bundles SET bundle = bundle #- '{signature,pq}' WHERE id=$1", [b.id]);
      await strip(chain[0]);
      await c.query("UPDATE policy_bundles SET issued_at='2026-12-01' WHERE id=$1", [chain[0].id]); // before the older signature's last day
      assert.deepEqual(await problems(), [], "the first ones were issued before the second key");
      await c.query("UPDATE signing_keys SET public_key=$2 WHERE fingerprint=$1", [keys.fingerprint, keys.public.split(".")[0]]);
      assert.deepEqual(await registerSigningKey(c, keys), { rotated: false });
      assert.equal((await c.query("SELECT public_key FROM signing_keys WHERE fingerprint=$1", [keys.fingerprint])).rows[0].public_key, keys.public);
      await strip(chain.at(-1));
      assert.deepEqual(await problems(), [[chain.at(-1).version, "missing_quantum_safe_signature"]], "once the chain has two signatures it keeps them");
    } finally { await c.query("ROLLBACK").catch(() => {}); await c.end(); }
  });

  it("signing keys rotate in the registry; a revoked key is never used again", async () => {
    const configured = bundleKeys(env.MC_POLICY_SIGNING_SECRET);
    let keys = ok(await as("op")("GET", "/signing-keys"));
    assert.equal(keys.configured, configured.fingerprint);
    assert.deepEqual(keys.keys.map(k => [k.fingerprint, k.status]), [[configured.fingerprint, "active"]]);
    assert.ok(keys.keys[0].bundles > 0);
    assert.equal((await as("tea")("GET", "/signing-keys")).status, 403);
    // A rotation, as the server does when its secret changes: the new key becomes active, the old one retired.
    const c = new pg.Client(db.adminUrl); await c.connect();
    try {
      await c.query("SET search_path = master_control");
      const other = bundleKeys(crypto.randomBytes(24).toString("hex"));
      assert.deepEqual(await registerSigningKey(c, other), { rotated: true });
      assert.deepEqual(await registerSigningKey(c, other), { rotated: false });
      keys = ok(await as("op")("GET", "/signing-keys"));
      assert.deepEqual(Object.fromEntries(keys.keys.map(k => [k.fingerprint, k.status])), { [configured.fingerprint]: "retired", [other.fingerprint]: "active" });
      await registerSigningKey(c, configured); // back to the configured one
    } finally { await c.end(); }
    assert.equal((await as("tea")("POST", `/signing-keys/${configured.fingerprint}/revoke`, { reason: "nope" })).status, 403);
    const rv = ok(await as("op")("POST", `/signing-keys/${configured.fingerprint}/revoke`, { reason: "Secret exposed in a support ticket" }));
    assert.equal(rv.stillConfigured, true); assert.ok(rv.bundlesSigned > 0);
    const rel = await as("tea")("POST", "/policy-releases", { nodeId: ids.tx, reason: "after revocation" });
    assert.equal(rel.status, 503); assert.equal(rel.body.error, "policy_key_revoked");
    const list = await as("op")("GET", `/directory/releases/${ids.directoryRelease}/file`);
    assert.deepEqual([list.status, list.body], [503, { error: "policy_key_revoked" }], "the district list file is refused too");
    const shown = (await as("op")("GET", "/policy-signing-key")).body.data;
    assert.deepEqual([shown.status, shown.publicKey, shown.fingerprint], ["revoked", configured.public, configured.fullFingerprint]);
    const alerts = ok(await as("op")("GET", "/security/alerts"));
    assert.ok(alerts.some(a => a.kind === "revoked_key_configured" && a.severity === "critical"));
    const check = await run(["src/master-control/security-check.js"], { ...env });
    assert.equal(check.code, 1, check.out);
    assert.ok(JSON.parse(check.out.trim().split("\n").at(-1)).alerts.some(a => a.kind === "revoked_key_configured"));
  });

  // ---- FED-09: observability ---------------------------------------------------
  it("metrics need the token, report federation state as counts, and name nobody", async () => {
    assert.equal((await fetch(`${mc.base}/mc/readyz`)).status, 200);
    assert.equal((await fetch(`${mc.base}/mc/metrics`)).status, 401);
    assert.equal((await fetch(`${mc.base}/mc/metrics`, { headers: { authorization: "Bearer wrong" } })).status, 401);
    const res = await fetch(`${mc.base}/mc/metrics`, { headers: { authorization: `Bearer ${env.MC_METRICS_TOKEN}` } });
    assert.equal(res.status, 200);
    const text = await res.text();
    const v = name => Number(text.split("\n").find(l => l.startsWith(`${name} `))?.split(" ")[1]);
    assert.equal(v("mc_federation_up"), 1);
    assert.equal(v("mc_audit_chain_ok"), 0, "the tampering test broke it");
    assert.ok(v("mc_audit_entries") > 50);
    assert.equal(v('mc_signing_key_status{status="revoked"}'), 1, "FED-08 revoked the configured key");
    assert.equal(v('mc_incidents_open{severity="high"}'), 0, "the FED-08 incident was closed");
    assert.ok(v('mc_exchange_agreements{status="active"}') >= 1);
    assert.ok(v("mc_sessions_active") >= 1);
    assert.match(text, /^mc_http_requests_total\{method="GET",route="\/mc\/api\/me",status="2xx"\} \d+$/m);
    assert.ok(!/^eduos_/m.test(text), "every name has the mc_ prefix");
    for (const x of [ids.d1, ids.tx, ids.xconsent, "Lakeside", "tenant-lakeside", "op-"]) assert.ok(!text.includes(x), `${x} isn't in the metrics`);
  });

  it("the console loads with a strict content security policy", async () => {
    const page = await fetch(`${mc.base}/mc/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Master Control/);
    assert.match(page.headers.get("content-security-policy"), /default-src 'self'/);
    assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  });

  // ---- coverage: controls that had no route-level test ------------------------------
  it("assignment revoke, node close, operator sign-out, logout, dataset list and health each work for who may, and refuse the rest", async () => {
    assert.equal((await fetch(`${mc.base}/mc/healthz`)).status, 200, "health needs no sign-in");
    assert.equal((await fetch(`${mc.base}/mc/api/exchange/datasets`)).status, 401, "datasets need a sign-in");
    const sets = ok(await as("op")("GET", "/exchange/datasets"));
    assert.ok(Object.keys(sets.datasets).length >= 1 && sets.purposes && sets.minCellFloor >= 1);

    // revoke an assignment: needs a reason, a real id and a date that is not in the past
    const a = ok(await as("sup1")("POST", "/assignments", { nodeId: ids.k1, roleId: "school-principal", subject: "pr-cover", displayName: "Cover Principal", approvalReference: "hr-cover" }), 201);
    const rev = (who, id, body, opts) => as(who)("POST", `/assignments/${id}/revoke`, body, opts);
    assert.equal((await rev("sup1", a.id, {}, { csrf: false })).status, 403, "no CSRF token");
    assert.equal((await rev("sup1", a.id, {})).status, 400, "a reason is required");
    assert.equal((await rev("sup1", a.id, { reason: "x" })).status, 400, "a reason of three characters or more");
    assert.equal((await rev("sup1", "no-such-assignment", { reason: "left the school" })).status, 404);
    assert.equal((await rev("sup1", a.id, { reason: "left the school", revokedOn: "2020-01-01" })).body.error, "cannot_revoke_in_the_past");
    assert.equal((await rev("tea", a.id, { reason: "not the state's to revoke" })).status, 403, "the state does not manage a district's roles");
    const before = (await admin.query("SELECT count(*)::int AS n FROM master_control.audit_log WHERE action='revoke_role'")).rows[0].n;
    ok(await rev("sup1", a.id, { reason: "left the school" }));
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM master_control.audit_log WHERE action='revoke_role'")).rows[0].n, before + 1, "the revoke is audited");
    assert.equal((await admin.query("SELECT status FROM master_control.role_assignments WHERE id=$1", [a.id])).rows[0].status, "revoked");
    // a second revoke is refused and leaves the first date and the audit log as they were
    const first = (await admin.query("SELECT revoked_on::text AS d FROM master_control.role_assignments WHERE id=$1", [a.id])).rows[0].d;
    const again = await rev("sup1", a.id, { reason: "left the school again", revokedOn: "2099-01-01" });
    assert.deepEqual([again.status, again.body.error], [409, "assignment_already_revoked"]);
    assert.equal((await admin.query("SELECT revoked_on::text AS d FROM master_control.role_assignments WHERE id=$1", [a.id])).rows[0].d, first, "the earlier revoked date stands");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM master_control.audit_log WHERE action='revoke_role'")).rows[0].n, before + 1, "the refused revoke is not audited as a change");
    assert.equal((await rev("tea", a.id, { reason: "not the state's to revoke" })).status, 403, "someone not allowed to revoke it is refused, not told it is already revoked");

    // close a node: needs an end date and a reason; the platform root cannot be closed
    const n = ok(await as("op")("POST", "/nodes", { parentId: ids.tx, kind: "district", name: "Closing ISD", jurisdictionId: "US-TX", tenantRef: "tenant-closing", approvalReference: "enrol-close" }), 201).id;
    const close = (who, id, body, opts) => as(who)("POST", `/nodes/${id}/close`, body, opts);
    assert.equal((await close("op", n, { effectiveTo: today(), reason: "merged" }, { csrf: false })).status, 403, "no CSRF token");
    assert.equal((await close("op", n, { reason: "merged" })).status, 400, "an end date is required");
    assert.equal((await close("op", n, { effectiveTo: today() })).status, 400, "a reason is required");
    assert.equal((await close("op", "platform", { effectiveTo: today(), reason: "no" })).status, 400, "the platform root cannot be closed");
    assert.equal((await close("op", "no-such-node", { effectiveTo: today(), reason: "merged" })).status, 404);
    assert.equal((await close("sup1", n, { effectiveTo: today(), reason: "a district does not close a state's child" })).status, 403);
    assert.equal((await admin.query("SELECT status FROM master_control.nodes WHERE id=$1", [n])).rows[0].status, "active", "unchanged after every refusal");
    ok(await close("op", n, { effectiveTo: today(), reason: "merged into another district" }));
    assert.equal((await admin.query("SELECT status FROM master_control.nodes WHERE id=$1", [n])).rows[0].status, "expired");

    // sign an account out everywhere: needs a reason and the right to manage that account
    const second = await signIn("ana", { via: "tx-idp", claims: { email: "ana@tea.texas.gov", email_verified: true, amr: ["mfa"] } });
    assert.equal(second.status, 303, "ana can sign in a second time");
    const out = (who, id, body) => as(who)("POST", `/operators/${id}/sign-out`, body);
    assert.equal((await out("tea", s.ana.me.principalId, {})).status, 400, "a reason is required");
    assert.equal((await out("tea", "no-such-account", { reason: "lost laptop" })).status, 404);
    assert.equal((await out("sup1", s.ana.me.principalId, { reason: "not ours" })).status, 403, "a district does not manage a state account");
    assert.equal((await fetch(`${mc.base}/mc/api/me`, { headers: { cookie: second.cookie } })).status, 200, "still signed in after every refusal");
    ok(await out("tea", s.ana.me.principalId, { reason: "lost laptop" }));
    for (const cookie of [second.cookie, s.ana.cookie]) assert.equal((await fetch(`${mc.base}/mc/api/me`, { headers: { cookie } })).status, 401, "every session of the account is gone");
    s.ana = await signIn("ana", { via: "tx-idp", claims: { email: "ana@tea.texas.gov", email_verified: true, amr: ["mfa"] } }); assert.equal(s.ana.status, 303, "the account itself is not disabled");

    // logout ends only this session
    const one = await signIn("tea");
    assert.equal((await fetch(`${mc.base}/mc/auth/logout`, { method: "POST" })).status, 401, "logout needs a session");
    const res = await fetch(`${mc.base}/mc/auth/logout`, { method: "POST", headers: { cookie: one.cookie, "x-csrf-token": one.csrf } });
    assert.equal(res.status, 200);
    assert.equal((await fetch(`${mc.base}/mc/api/me`, { headers: { cookie: one.cookie } })).status, 401, "that session is gone");
    assert.equal((await fetch(`${mc.base}/mc/api/me`, { headers: { cookie: s.tea.cookie } })).status, 200, "another session of the same account is not");
  });
  it("an expired invitation is refused and listed as expired", async () => {
    const inv = ok(await as("tea")("POST", "/invitations", { nodeId: ids.tx, roleId: "state-oversight", idpId: "tx-idp", displayName: "Late Lee", approvalReference: "x" }), 201);
    await admin.query("UPDATE master_control.invitations SET expires_at = now() - interval '1 day' WHERE id = $1", [inv.id]);
    const claims = { email: "lee@tea.texas.gov", email_verified: true, amr: ["mfa"] };
    assert.equal((await signIn("lee", { via: "tx-idp", invite: inv.code, claims })).status, 403);
    const row = ok(await as("tea")("GET", `/invitations?nodeId=${ids.tx}`)).find(i => i.id === inv.id);
    assert.equal(row.state, "expired");
  });
  it("one account's changes are limited without holding up another's, and sign-in attempts are limited by address", async () => {
    const audited = async () => (await admin.query("SELECT count(*)::int AS n FROM master_control.audit_log")).rows[0].n;
    const extra = await startMc({ MC_CHANGE_RATE_LIMIT_PER_MINUTE: "2", MC_LOGIN_RATE_LIMIT_PER_15M: "3", MC_TRUSTED_PROXY_IPS: "loopback" });
    try {
      const attempt = who => as(who, extra.base)("POST", "/policy-settings", { policyId: "no-such-policy", nodeId: ids.d1, value: true, reason: "limit" });
      for (let i = 0; i < 2; i++) assert.notEqual((await attempt("sup1")).status, 429, "within the limit");
      const before = await audited(), over = await attempt("sup1");
      assert.deepEqual([over.status, over.body], [429, { error: "too_many_changes" }]);
      // The limit is the account's, not the route's, and refuses before anything is decided or written.
      assert.equal((await as("sup1", extra.base)("POST", "/operators/no-such/disable", { reason: "limit" })).status, 429);
      assert.equal(await audited(), before);
      assert.equal((await as("sup1", extra.base)("GET", "/me")).status, 200, "reading still works");
      assert.notEqual((await attempt("tea")).status, 429, "another account at the same address");

      const login = (ip, path = "login") => fetch(`${extra.base}/mc/auth/${path}`, { redirect: "manual", headers: { "x-forwarded-for": ip } }).then(r => r.status);
      assert.deepEqual([await login("203.0.113.5"), await login("203.0.113.5", "callback"), await login("203.0.113.5"), await login("203.0.113.5"), await login("203.0.113.5", "callback")],
        [302, 400, 302, 429, 429], "the start and the return count together");
      assert.equal(await login("203.0.113.6"), 302, "another address behind the same proxy");
    } finally { await extra.stop(); }
    // Without the proxy setting, a caller can't pick a new address to get a new limit.
    const direct = await startMc({ MC_LOGIN_RATE_LIMIT_PER_15M: "1" });
    try {
      const login = ip => fetch(`${direct.base}/mc/auth/login`, { redirect: "manual", headers: { "x-forwarded-for": ip } }).then(r => r.status);
      assert.deepEqual([await login("203.0.113.7"), await login("203.0.113.8")], [302, 429]);
    } finally { await direct.stop(); }
  });
  it("nobody delegates authority to themselves", async () => {
    const me = (await as("sup1")("GET", "/me")).body.data;
    const r = await as("sup1")("POST", "/delegations", { fromAssignmentId: me.roles[0].id, delegatePrincipalId: s.sup1.me.principalId, delegateHomeNodeId: ids.d1,
      nodeId: ids.d1, capabilities: ["school.operations.manage"], purpose: "self", effectiveTo: "2099-01-01", approvalReference: "x" });
    assert.equal(r.status, 403); assert.equal(r.body.error, "cannot_delegate_to_yourself");
  });
});
