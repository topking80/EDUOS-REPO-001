import { test } from "node:test";
import assert from "node:assert/strict";
import { VEHICLE_INSPECTION_ITEMS, normalizeVehicleInspection } from "../src/transport-inspections.js";

const checks = Object.fromEntries(VEHICLE_INSPECTION_ITEMS.map(k => [k, true]));

test("vehicle inspection requires the complete, exact checklist", () => {
  assert.equal(normalizeVehicleInspection({ checks: { brakes: true } }), null);
  assert.equal(normalizeVehicleInspection({ checks: { ...checks, gps: true } }), null);
  assert.equal(normalizeVehicleInspection({ checks: { ...checks, tires: "yes" } }), null);
});

test("clean inspection passes; cleanliness issue is flagged for attention", () => {
  assert.equal(normalizeVehicleInspection({ checks }).result, "pass");
  const needsAttention = normalizeVehicleInspection({ checks: { ...checks, cleanliness: false }, notes: "Cleanliness needs attention" });
  assert.equal(needsAttention.result, "needs_attention");
});

test("any safety-critical failure takes the vehicle out of service", () => {
  for (const item of VEHICLE_INSPECTION_ITEMS.filter(k => k !== "cleanliness")) {
    const result = normalizeVehicleInspection({ checks: { ...checks, [item]: false } });
    assert.equal(result, null, "defect notes are required");
    const documented = normalizeVehicleInspection({ checks: { ...checks, [item]: false }, notes: "Defect observed" });
    assert.equal(documented.result, "out_of_service", item);
  }
});

test("notes are bounded", () => {
  assert.equal(normalizeVehicleInspection({ checks, notes: "x".repeat(501) }), null);
  assert.equal(normalizeVehicleInspection({ checks, notes: 12 }), null);
  assert.equal(normalizeVehicleInspection({ checks: { ...checks, brakes: false } }), null);
  assert.equal(normalizeVehicleInspection({ checks, notes: "mirror adjusted" }).notes, "mirror adjusted");
});

test("inspection migration is tenant-isolated, append-only, and enforces the pre-trip gate in RLS", async () => {
  const { readFile } = await import("node:fs/promises");
  const sql = await readFile(new URL("../db/199_driver_vehicle_inspections.sql", import.meta.url), "utf8");
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /FORCE ROW LEVEL SECURITY/);
  assert.match(sql, /transport_vehicle_inspections_append_only/);
  assert.match(sql, /DROP POLICY scope_insert ON transport_runs/);
  assert.match(sql, /inspection_type='pre_trip'/);
  assert.match(sql, /result='out_of_service'/);
  assert.match(sql, /FOREIGN KEY\(district_id,run_id,route_id,driver_user_id\)/);
});
