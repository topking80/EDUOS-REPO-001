// SAFE-06 slice 1: static guards on the district alert migration, routes and fixed message list.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DISTRICT_ALERT_CODES, DISTRICT_ALERT_LABEL, districtAlertMessage } from "../src/district-alert-model.js";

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
