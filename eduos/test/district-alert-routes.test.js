// SAFE-06 slice 1: static guards on the district alert migration, routes and fixed message list.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";
import { isCalendarDate } from "../src/csv.js";
import { HttpError, sendError } from "../src/role-app-util.js";
import { DISTRICT_ALERT_CODES, DISTRICT_ALERT_LABEL, districtAlertMessage, validDistrictAlertExpiry } from "../src/district-alert-model.js";

const read = f => fs.readFileSync(new URL(f, import.meta.url), "utf8");
const sql = read("../db/282_district_safety_alerts.sql");
const routes = read("../src/district-alert-routes.js");
const code = s => s.split("\n").filter(l => !/^\s*(--|\/\/)/.test(l)).join("\n");

test("migration names no runtime role and grants nothing", () => {
  assert.doesNotMatch(code(sql), /eduos_app|\bGRANT\b/i);
});

test("all three tables force row level security, and every definer pins its search path", () => {
  for (const t of ["district_safety_leads", "district_safety_alerts", "district_safety_alert_schools"]) assert.match(sql, new RegExp(`'${t}'`));
  assert.match(sql, /FORCE ROW LEVEL SECURITY/);
  const defs = sql.split("CREATE FUNCTION").slice(1);
  assert.equal(defs.length, 6);
  for (const d of defs) assert.match(d.split(/\$\$;?\s*\n/)[0] + d, /SET search_path = public, pg_temp/);
});

test("senders are checked with eduos_ctx_role, never a helper that trusts the table owner", () => {
  assert.doesNotMatch(code(sql), /eduos_safety_lead\(|eduos_is_table_owner\(\)\s*\)\s*THEN/);
  assert.match(sql, /eduos_ctx_role\(\) = 'superintendent'/);
});

test("the message list is fixed, every message has text for each audience, and none names a student or place", () => {
  assert.deepEqual(DISTRICT_ALERT_CODES, ["weather", "intruder", "utility_outage", "secure_area"]);
  for (const c of DISTRICT_ALERT_CODES) {
    assert.ok(DISTRICT_ALERT_LABEL[c]);
    for (const a of ["staff", "family", "student"]) {
      const t = districtAlertMessage(c, a);
      assert.ok(t.length > 10, `${c}/${a}`);
      assert.doesNotMatch(t, /gun|weapon|shoot|armed|threat|knife|bomb|intruder/i, `${c}/${a} stays generic`);
      // A name of a student, school or room would be a capital inside a sentence, a digit or a value to fill in.
      assert.doesNotMatch(t, /[a-z,;:'"] +[A-Z]|\d|[{}]/, `${c}/${a} names nobody and nowhere`);
    }
  }
  assert.match(sql, /message_code IN \('weather', 'intruder', 'utility_outage', 'secure_area'\)/);
});

test("rate limiter runs after requireSession and every write needs CSRF", () => {
  for (const m of routes.matchAll(/app\.(?:get|put|post)\([^\n]*\)/g)) {
    assert.ok(m[0].indexOf("requireSession") < m[0].indexOf("limiter"), m[0]);
    if (/app\.(put|post)/.test(m[0])) assert.match(m[0], /requireCsrf/, m[0]);
  }
});

test("weather expiry is mandatory and bounded; other messages refuse expiry", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  assert.equal(validDistrictAlertExpiry("weather", undefined, now), false);
  assert.equal(validDistrictAlertExpiry("weather", "2026-12-11T11:59:00Z", now), false);
  assert.equal(validDistrictAlertExpiry("weather", "2026-12-11T12:00:00Z", now), false);
  assert.equal(validDistrictAlertExpiry("weather", "2026-12-18T12:00:01Z", now), false);
  assert.equal(validDistrictAlertExpiry("weather", "2026-12-18T12:00:00Z", now), true);
  assert.equal(validDistrictAlertExpiry("intruder", undefined, now), true);
  assert.equal(validDistrictAlertExpiry("intruder", "2026-12-12T12:00:00Z", now), false);
});

test("slice 2 keeps expiry and scope checks in PostgreSQL and uses only guarded functions", () => {
  const migration = read("../db/296_safe06_communication.sql");
  const definitions = migration.split(/CREATE(?: OR REPLACE)? FUNCTION/i).slice(1);
  assert.ok(definitions.length >= 15);
  for (const definition of definitions) assert.match(definition.slice(0, definition.indexOf("AS $$")), /SET search_path\s*=\s*public,\s*pg_temp/i);
  assert.match(migration, /district_safety_alert_expiry_after_start/);
  assert.match(migration, /district_safety_alert_expiry_guard/);
  assert.match(migration, /expires_at>now\(\)/);
  for (const table of ["school_safety_messages", "school_safety_notices", "school_safety_notice_schools", "district_notice_settings", "district_calendar_notices", "district_calendar_notice_schools"])
    assert.match(migration, new RegExp(`'${table}'`));
  assert.match(migration, /CREATE POLICY school_notice_clear[\s\S]*sender_school_id/);
  assert.match(migration, /school_id<>eduos_ctx_school\(\)/);
  assert.match(migration, /REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC/);
  assert.doesNotMatch(code(migration), /eduos_app|\bGRANT\b/i);
});

test("direct calendar requests default to the district day and validate both endpoints", async () => {
  let handler, range, transactions = 0;
  const noop = () => {};
  const app = { post: noop, put: noop, get(path, ...args) {
    if (path === "/api/district-calendar-notices") handler = args.at(-1);
  } };
  runInNewContext(routes.replace(/^import .*;$/gm, "").replace("export function", "function") + "\nregisterDistrictAlertRoutes(app);", {
    app, rateLimit: noop, requirePermission: noop, requireSession: noop, requireCsrf: noop, HttpError, sendError, isCalendarDate,
    withTenantTransaction: (_, fn) => { transactions++; return fn({}); },
    one: async (_, sql, params) => {
      if (sql.includes("district_sender")) return { ok: false };
      assert.match(sql, /eduos_district_today\(\$1\)/);
      assert.deepEqual([...params], ["district"]);
      return { today: "2026-01-02" };
    },
    rows: async (_, sql, params) => { range = [...params]; return []; }
  });
  const request = async query => {
    const res = { status(n) { this.code = n; return this; }, json(body) { this.body = body; }, setHeader: noop };
    await handler({ query, actor: { districtId: "district" } }, res, assert.fail);
    return res;
  };
  for (const query of [{ from: "" }, { to: "2026-02-30" }]) assert.equal((await request(query)).code, 400);
  assert.equal(transactions, 0);
  await request({});
  assert.deepEqual(range, ["2026-01-02", "2026-01-02"]);
  const bad = await request({ to: "2026-01-01" });
  assert.equal(bad.code, 400);
  assert.equal(bad.body.error, "invalid_date_range");
  await request({ from: "2026-01-03" });
  assert.deepEqual(range, ["2026-01-03", "2026-01-03"]);
});
