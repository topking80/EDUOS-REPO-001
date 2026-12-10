import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const migration = fs.readFileSync("db/285_transport_stop_editing.sql", "utf8");
it("owner seeding bypasses stop editing policies while runtime checks remain", () => {
  for (const policy of ["active_manager_insert", "active_manager_update", "active_stop_assignment_insert"]) {
    const start = migration.indexOf(`CREATE POLICY ${policy}`);
    const end = migration.indexOf("CREATE POLICY", start + 1);
    assert.match(migration.slice(start, end < 0 ? undefined : end), /eduos_is_table_owner\(\) OR/);
  }
});
it("stop-editing functions pin search_path and revoke PUBLIC", () => {
  for (const fn of ["eduos_transport_stop_order_guard", "eduos_transport_stop_edit", "eduos_transport_stop_order_history"]) {
    assert.match(migration, new RegExp(`CREATE FUNCTION ${fn}\\([\\s\\S]*?SET search_path = public, pg_temp`));
    assert.match(migration, new RegExp(`REVOKE ALL ON FUNCTION ${fn}\\(`));
  }
});
it("stop-editing migration keeps grants in the template and never grants deletion", () => {
  assert.doesNotMatch(migration.replace(/--[^\n]*/g, ""), /\beduos_app\b|\bGRANT\b/i);
  assert.match(migration, /DEFERRABLE INITIALLY DEFERRED/);
  const grants = fs.readFileSync("db/runtime_grants.template.sql", "utf8");
  assert.match(grants, /GRANT EXECUTE ON FUNCTION eduos_transport_stop_edit/);
  assert.match(grants, /REVOKE UPDATE \(active, seq\) ON transport_stops/);
  assert.match(grants, /REVOKE DELETE, TRUNCATE ON transport_routes, transport_stops/);
});
