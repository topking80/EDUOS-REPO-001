#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { open, readFile, writeFile, mkdir, rm, chmod, readdir, readlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import crypto from 'node:crypto';
import pg from '../../../eduos/node_modules/pg/lib/index.js';
import { USERS, DISTRICT, TRANSPORT_ROUTES } from '../../../eduos/dev/demo-fixture.js';

const args = process.argv.slice(2);
const value = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const APP = path.join(REPO, 'eduos');
const STATE_DIR = path.join(HERE, 'run');
const STATE = path.join(STATE_DIR, 'state.json');
const EVIDENCE = path.join(HERE, 'evidence');
const HELP = `EduOS real-stack verification helper

Usage:
  control-eduos.mjs launch --pg-url <superuser-url> [--dry-run]
  control-eduos.mjs doctor
  control-eduos.mjs seed [--dry-run]
  control-eduos.mjs login|auth --as <demo-account>
  control-eduos.mjs api <METHOD> <path> [--as <account>] [--data <json>]
  control-eduos.mjs db-check [<read-only SQL>]
  control-eduos.mjs evidence
  control-eduos.mjs cleanup [--dry-run]

Accounts: ${Object.keys(USERS).join(', ')}
State: ${STATE}
Evidence: .cursor/skills/verify-eduos/evidence/<run-id>/ (outside run state)
PostgreSQL actions create a unique DB and roles. Never target shared/prod app DBs.
All commands emit one JSON result on stdout; errors go to stderr with non-zero exit.`;
const flag = name => args.includes(name);
const json = x => process.stdout.write(JSON.stringify(x, null, 2) + '\n');
const fail = message => { throw new Error(message); };
async function state(required = true) {
  try { return JSON.parse(await readFile(STATE, 'utf8')); }
  catch (e) { if (!required && e.code === 'ENOENT') return null; fail(`No run state at ${STATE}; launch first.`); }
}
async function save(state) {
  await mkdir(STATE_DIR, { recursive: true, mode: 0o700 });
  await writeFile(STATE, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
  await chmod(STATE, 0o600);
}
const pgClient = url => new pg.Client({ connectionString: url, connectionTimeoutMillis: 3000 });
const baseEnv = extra => ({
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  NODE_ENV: 'development',
  PUBLIC_ORIGIN: 'http://127.0.0.1',
  OIDC_ISSUER: 'http://127.0.0.1:9',
  OIDC_CLIENT_ID: 'eduos-verify',
  OIDC_CLIENT_SECRET: 'eduos-verify-local-secret',
  OIDC_REDIRECT_URI: 'http://127.0.0.1/auth/callback',
  TIME_SERVER: 'off',
  MISSING_CHILD_INTERVAL_SECONDS: '0',
  CREDENTIAL_REMINDER_INTERVAL_SECONDS: '0',
  PS_CREDENTIAL_REMINDER_INTERVAL_SECONDS: '0',
  ...extra
});
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) =>
    server.listen(0, '127.0.0.1', error => error ? reject(error) : resolve())
  );
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function wait(url, pid, needle = 'ok') {
  for (let i = 0; i < 100; i++) {
    try {
      const response = await fetch(url);
      if (response.ok && (await response.text()).includes(needle)) return;
    } catch {}
    if (pid && !alive(pid)) fail(`Process ${pid} exited before ${url} became ready.`);
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  fail(`Timed out waiting for ${url}`);
}
function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch { return false; }
}
async function child(command, argv, env, log) {
  const fd = await open(log, 'a', 0o600);
  const p = spawn(process.execPath, [command, ...argv], {
    cwd: APP,
    env,
    detached: true,
    stdio: ['ignore', fd.fd, fd.fd]
  });
  p.unref();
  await fd.close();
  return p;
}
async function launch() {
  if (await state(false)) fail('Run state already exists; clean it up before launching another instance.');
  const pgUrl = value('--pg-url') || process.env.EDUOS_TEST_PG_URL;
  if (!pgUrl) fail('Pass --pg-url or EDUOS_TEST_PG_URL for a local PostgreSQL superuser connection.');
  if (flag('--dry-run')) return json({ dryRun: true, wouldCreate: 'unique database and roles; migrate, seed, start API and dev IdP' });
  // A failed prior launch may have left logs but no recoverable run state.
  await rm(STATE_DIR, { recursive: true, force: true });
  let db;
  let s;
  try {
    db = await createDatabaseFor(pgUrl);
    const runId = `${new Date().toISOString().replace(/[-:.TZ]/g, '')}-${process.pid}`;
    const idpPort = await freePort(), apiPort = await freePort();
    const issuer = `http://127.0.0.1:${idpPort}`;
    const idpEnv = {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(idpPort),
      DEV_IDP_ISSUER: issuer,
      DEV_IDP_PUBLIC_URL: issuer,
      DEV_IDP_CLIENT_ID: 'eduos-local-verify',
      DEV_IDP_CLIENT_SECRET: `verify-${runId}-secret-0123456789`,
      DEV_IDP_REDIRECT_URIS: `http://127.0.0.1:${apiPort}/auth/callback`,
      DEV_IDP_BIND: '127.0.0.1'
    };
    s = {
      runId,
      createdAt: new Date().toISOString(),
      pgUrl,
      names: db.names,
      ownerUrl: db.ownerUrl,
      appUrl: db.appUrl,
      adminUrl: db.adminUrl,
      ports: { idp: idpPort, api: apiPort },
      pids: {},
      issuer,
      base: `http://127.0.0.1:${apiPort}`,
      log: path.join(STATE_DIR, 'process.log'),
      evidence: path.join(EVIDENCE, runId),
      cookies: {}
    };
    await save(s);
    const migrationEnv = baseEnv({ DATABASE_URL: db.ownerUrl, EDUOS_APP_ROLE: db.names.app });
    const mig = spawnSyncNode(path.join(APP, 'src/migrate.js'), migrationEnv);
    if (mig.code) fail(`Migration failed (${mig.code}): ${mig.output}`);
    const seedEnv = baseEnv({ DATABASE_URL: db.ownerUrl, OIDC_ISSUER: issuer, EDUOS_ALLOW_DEMO_SEED: 'true' });
    const seeded = spawnSyncNode(path.join(APP, 'dev/seed-demo.js'), seedEnv);
    if (seeded.code) fail(`Demo seed failed (${seeded.code}): ${seeded.output}`);
    const i = await child(path.join(APP, 'dev/dev-idp.js'), [], idpEnv, s.log); s.pids.idp = i.pid; await save(s);
    await wait(`${issuer}/health`, i.pid, 'devOnly');
    const env = baseEnv({
      NODE_ENV: 'development',
      DATABASE_URL: db.appUrl,
      EDUOS_APP_ROLE: db.names.app,
      PORT: String(apiPort),
      PUBLIC_ORIGIN: `http://127.0.0.1:${apiPort}`,
      OIDC_ISSUER: issuer,
      OIDC_CLIENT_ID: idpEnv.DEV_IDP_CLIENT_ID,
      OIDC_CLIENT_SECRET: idpEnv.DEV_IDP_CLIENT_SECRET,
      OIDC_REDIRECT_URI: `http://127.0.0.1:${apiPort}/auth/callback`,
      EDUOS_DEMO_MODE: 'true',
      SESSION_COOKIE_SECURE: 'false'
    });
    const a = await child(path.join(APP, 'src/server.js'), [], env, s.log); s.pids.api = a.pid; await save(s);
    await wait(`${s.base}/health`, a.pid, '"status":"ok"');
    await authenticated(s, 'driver');
    const migrated = await migrationCheck(s);
    json({ runId, base: s.base, idp: issuer, database: db.names.db, roles: [db.names.owner, db.names.app], pids: s.pids, migrations: migrated });
  } catch (e) {
    if (s) {
      try { await cleanup(s); }
      catch (cleanupError) { throw new Error(`${e.message}; cleanup failed: ${cleanupError.message}; state retained at ${STATE}`); }
    } else if (db) await dropDatabase(db, pgUrl);
    throw e;
  }
}
function spawnSyncNode(file, env) {
  const result = spawnSync(process.execPath, [file], {
    cwd: APP, env, encoding: 'utf8', timeout: 180000
  });
  return { code: result.status, output: `${result.stdout || ''}${result.stderr || ''}` };
}
async function createDatabaseFor(pgUrl) {
  const suffix = crypto.randomBytes(6).toString('hex');
  const names = {
    db: `eduos_vfy_${suffix}`,
    owner: `eduos_vfy_owner_${suffix}`,
    app: `eduos_vfy_app_${suffix}`
  };
  const ownerPassword = `owner-${suffix}-verify`;
  const appPassword = `app-${suffix}-verify`;
  const admin = pgClient(pgUrl);
  await admin.connect();
  try {
    await admin.query(`CREATE ROLE ${names.owner} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${ownerPassword}'`);
    await admin.query(`CREATE ROLE ${names.app} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${appPassword}'`);
    await admin.query(`CREATE DATABASE ${names.db} OWNER ${names.owner}`);
  } catch (error) {
    await admin.query(`DROP DATABASE IF EXISTS ${names.db}`).catch(() => {});
    await admin.query(`DROP ROLE IF EXISTS ${names.app}`).catch(() => {});
    await admin.query(`DROP ROLE IF EXISTS ${names.owner}`).catch(() => {});
    throw error;
  } finally {
    await admin.end();
  }
  const target = new URL(pgUrl);
  const make = (user, password) => {
    const url = new URL(target);
    url.username = user;
    url.password = password;
    url.pathname = `/${names.db}`;
    return url.toString();
  };
  const adminUrl = new URL(target);
  adminUrl.pathname = `/${names.db}`;
  return {
    names, pgUrl,
    ownerUrl: make(names.owner, ownerPassword),
    appUrl: make(names.app, appPassword),
    adminUrl: adminUrl.toString()
  };
}
async function dropDatabase(db, pgUrl = db.pgUrl) {
  const client = pgClient(pgUrl);
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS "${db.names.db}" WITH (FORCE)`);
    await client.query(`DROP ROLE IF EXISTS "${db.names.app}"`);
    await client.query(`DROP ROLE IF EXISTS "${db.names.owner}"`);
  } finally {
    await client.end();
  }
}
async function migrationCheck(s) {
  const c = pgClient(s.adminUrl);
  await c.connect();
  try {
    const applied = new Set(
      (await c.query('SELECT name FROM schema_migrations')).rows.map(row => row.name)
    );
    const expected = (await readdir(path.join(APP, 'db')))
      .filter(name => /^\d{3}_[a-z0-9_]+\.sql$/.test(name))
      .sort();
    const missing = expected.filter(name => !applied.has(name));
    if (missing.length) fail(`Migrations missing: ${missing.join(', ')}`);
    return { applied: applied.size, expected: expected.length };
  } finally {
    await c.end();
  }
}
async function seed(s) {
  const env = baseEnv({
    DATABASE_URL: s.ownerUrl,
    OIDC_ISSUER: s.issuer,
    EDUOS_ALLOW_DEMO_SEED: 'true'
  });
  const result = spawnSyncNode(path.join(APP, 'dev/seed-demo.js'), env);
  if (result.code) fail(`Seed failed (${result.code}): ${result.output}`);
  json({ seeded: DISTRICT.name, route: TRANSPORT_ROUTES[0].name });
}
async function authenticated(s, account) {
  const user = USERS[account];
  if (!user) fail(`Unknown demo account '${account}'. Valid accounts: ${Object.keys(USERS).join(', ')}`);
  const start = await fetch(`${s.base}/auth/login`, { redirect: 'manual' });
  if (start.status !== 302) fail(`OIDC login start failed: ${start.status}`);
  const authUrl = new URL(start.headers.get('location'));
  const cookie = start.headers.getSetCookie()
    .map(value => value.split(';')[0])
    .filter(value => value.startsWith('eduos_oidc_state_'))
    .join('; ');
  const page = await fetch(authUrl);
  if (!page.ok) fail(`Dev IdP authorize failed: ${page.status}`);
  const form = new URLSearchParams(authUrl.search);
  form.set('sub', user.sub);
  const approved = await fetch(`${s.issuer}/authorize/approve`, {
    method: 'POST', body: form, redirect: 'manual'
  });
  if (approved.status !== 302) fail(`Dev IdP approval failed: ${approved.status}`);
  const callback = new URL(approved.headers.get('location'));
  const done = await fetch(callback, { redirect: 'manual', headers: { cookie } });
  if (done.status !== 303) {
    fail(`EduOS OIDC callback failed: ${done.status} ${await done.text()}`);
  }
  const session = done.headers.getSetCookie()
    .map(value => value.split(';')[0])
    .find(value => value.startsWith('eduos_session='));
  if (!session) fail('OIDC callback returned no EduOS session cookie.');
  const csrfResponse = await fetch(`${s.base}/api/csrf`, { headers: { cookie: session } });
  if (!csrfResponse.ok) fail(`CSRF token fetch failed: ${csrfResponse.status}`);
  const csrf = (await csrfResponse.json()).csrfToken;
  s.cookies[account] = { cookie: session, csrf };
  await save(s);
  return { cookie: session, csrf };
}
async function login(s, account) {
  const session = await authenticated(s, account);
  const response = await fetch(`${s.base}/api/me`, {
    headers: { cookie: session.cookie }
  });
  const body = await response.json();
  if (!response.ok) fail(`Authenticated /api/me failed: ${response.status}`);
  json({ account, authenticated: true, me: body });
}
async function api(s) {
  const method = (args[1] || '').toUpperCase();
  const endpoint = args[2];
  if (!/^(GET|POST|PUT|PATCH|DELETE)$/.test(method) || !endpoint?.startsWith('/')) {
    fail('Use api <GET|POST|PUT|PATCH|DELETE> /api/path [--as account] [--data JSON].');
  }
  const account = value('--as') || 'driver';
  const data = value('--data');
  let body;
  if (data) {
    try { body = JSON.parse(data); }
    catch { fail('--data must contain valid JSON.'); }
  }
  if (flag('--dry-run') && method !== 'GET') {
    return json({ dryRun: true, method, path: endpoint, account, body: body ?? null, requestSent: false });
  }
  const session = s.cookies[account] || await authenticated(s, account);
  const response = await fetch(`${s.base}${endpoint}`, {
    method,
    redirect: 'manual',
    headers: {
      cookie: session.cookie,
      ...(method === 'GET' ? {} : { 'x-csrf-token': session.csrf }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' })
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const raw = await response.text();
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch { parsed = raw; }
  await mkdir(s.evidence, { recursive: true });
  const file = path.join(s.evidence, `api-${Date.now()}.json`);
  await writeFile(file, JSON.stringify({
    command: args, method, path: endpoint, account,
    status: response.status, body: parsed
  }, null, 2) + '\n');
  json({ method, path: endpoint, account, status: response.status, body: parsed, evidence: file });
  if (!response.ok) process.exitCode = 1;
}
async function dbCheck(s) {
  const sql = args[1] || `SELECT count(*)::int AS routes FROM transport_routes WHERE district_id='${DISTRICT.id}'`;
  if (!/^\s*(select|with)\b/i.test(sql) || /;|--|\/\*/.test(sql)) {
    fail('db-check accepts one read-only SELECT statement only.');
  }
  // This connects as the server's superuser, and READ ONLY doesn't stop a function that ends
  // another session, reads a server file or opens a connection.
  if (/\b(pg_|lo_|dblink|set_config)\w*"?\s*\(/i.test(sql)) fail('db-check does not run server functions (pg_*, lo_*, dblink*, set_config).');
  const client = pgClient(s.adminUrl);
  await client.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const result = await client.query(sql);
    json({ rows: result.rows, rowCount: result.rowCount, database: s.names.db });
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    await client.end();
  }
}
async function doctor(s) {
  const checks = {};
  for (const [name, pid] of Object.entries(s.pids)) checks[`${name}Pid`] = alive(pid);
  for (const [name, port] of Object.entries(s.ports)) {
    checks[`${name}PortOwned`] = await portOwned(port, s.pids[name === 'idp' ? 'idp' : 'api']);
  }
  const client = pgClient(s.adminUrl);
  await client.connect();
  try {
    checks.database = (await client.query('SELECT 1')).rowCount === 1;
    const migrations = await migrationCheck(s);
    checks.migrations = migrations.applied === migrations.expected;
    checks.seed = (await client.query(
      'SELECT 1 FROM transport_routes WHERE id=$1', [TRANSPORT_ROUTES[0].id]
    )).rowCount === 1;
  } finally {
    await client.end();
  }
  const cookie = s.cookies.driver;
  if (cookie) {
    const response = await fetch(`${s.base}/api/me`, { headers: { cookie: cookie.cookie } });
    checks.session = response.status === 200 && (await response.json()).role === 'driver';
  } else {
    checks.session = false;
  }
  json({ runId: s.runId, checks });
  if (Object.values(checks).some(value => !value)) process.exitCode = 1;
}
async function portOwned(port, pid) {
  if (!pid) return false;
  const hex = Number(port).toString(16).toUpperCase().padStart(4, '0');
  const inodes = new Set();
  for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
    const contents = await readFile(file, 'utf8').catch(() => '');
    for (const line of contents.split('\n').slice(1)) {
      const columns = line.trim().split(/\s+/);
      if (columns[1]?.endsWith(`:${hex}`) && columns[3] === '0A') inodes.add(columns[9]);
    }
  }
  const descriptors = await readdir(`/proc/${pid}/fd`).catch(() => []);
  for (const descriptor of descriptors) {
    const target = await readlink(`/proc/${pid}/fd/${descriptor}`).catch(() => '');
    const inode = /^socket:\[(\d+)\]$/.exec(target)?.[1];
    if (inode && inodes.has(inode)) return true;
  }
  return false;
}
async function cleanup(s) {
  for (const pid of Object.values(s.pids || {})) {
    if (!alive(pid)) continue;
    try { process.kill(-pid, 'SIGTERM'); }
    catch {
      try { process.kill(pid, 'SIGTERM'); }
      catch {}
    }
  }
  for (const pid of Object.values(s.pids || {})) {
    for (let i = 0; i < 40 && alive(pid); i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  const running = Object.values(s.pids || {}).filter(alive);
  if (running.length) {
    fail(`Processes still running (${running.join(', ')}); run state retained for retry.`);
  }
  await dropDatabase(s);
  await rm(STATE_DIR, { recursive: true, force: true });
}
async function main() {
  const command = args[0];
  if (!command || command === '--help' || command === '-h') {
    return process.stdout.write(HELP + '\n');
  }
  if (command === 'launch') return launch();
  if (command === 'doctor') return doctor(await state());
  if (command === 'seed') {
    if (flag('--dry-run')) return json({ dryRun: true, wouldSeed: DISTRICT.name });
    return seed(await state());
  }
  if (command === 'login' || command === 'auth') {
    return login(await state(), value('--as') || 'driver');
  }
  if (command === 'api') return api(await state());
  if (command === 'db-check') return dbCheck(await state());
  if (command === 'evidence') {
    const s = await state();
    const files = await readdir(s.evidence).catch(() => []);
    json({ directory: s.evidence, files });
    return;
  }
  if (command === 'cleanup') {
    const s = await state();
    if (flag('--dry-run')) {
      return json({
        dryRun: true, pids: s.pids, database: s.names.db,
        roles: [s.names.app, s.names.owner], evidenceKept: s.evidence
      });
    }
    await cleanup(s);
    return json({
      cleaned: s.runId, droppedDatabase: s.names.db,
      droppedRoles: [s.names.app, s.names.owner], evidenceKept: s.evidence
    });
  }
  fail(`Unknown subcommand '${command}'. Run --help.`);
}
main().catch(e => { process.stderr.write(`verify-eduos: ${e.message}\n`); process.exitCode = 1; });
