import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { VEHICLE_INSPECTION_ITEMS, normalizeVehicleInspection } from "../src/transport-inspections.js";

// Audit 12 December 2026, WEBA-28: a driver's Start run used to fail silently, and the web app had no
// way to record the pre-trip inspection the server requires first.
const app = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const routes = readFileSync(new URL("../src/transport-routes.js", import.meta.url), "utf8");
const route = app.slice(app.indexOf("VIEWS.route = async"), app.indexOf("function onBoardList"));

test("Start run records the pre-trip inspection first and says why a start was refused", () => {
  const start = route.slice(0, route.indexOf("Pre-trip inspection and start run"));
  const at = name => { const i = start.indexOf(name); assert.ok(i > 0, name); return i; };
  assert.ok(at('vehicleInspection("Pre-trip vehicle inspection")') < at('inspectionType: "pre_trip"'));
  assert.ok(at('inspectionType: "pre_trip"') < at('api.post("/api/transport/runs"'));
  assert.match(start, /if \(saved\.result === "out_of_service"\) \{[^}]*return go\(/); // never starts an out-of-service bus
  assert.match(start, /catch \(e\) \{ if \(e\.status === 401\) throw e; toast\(RUN_START_ERRORS\[e\.body\?\.error\]/);
  assert.match(route, /inspectionType: "post_trip", runId: r\.run\.id/);
});

test("every refusal the route sends has a message", () => {
  const start = routes.slice(routes.indexOf('app.post("/api/transport/runs"'), routes.indexOf("/api/transport/runs/:runId/checkins"));
  const codes = [...start.matchAll(/HttpError\(\d+, "([a-z_]+)"\)/g)].map(m => m[1]);
  assert.ok(codes.includes("pre_trip_inspection_required"));
  const table = app.slice(app.indexOf("const RUN_START_ERRORS"), app.indexOf("};", app.indexOf("const RUN_START_ERRORS")));
  for (const code of codes) assert.match(table, new RegExp(`${code}:`), code);
});

test("the form asks every item the server requires and sends a shape it accepts", () => {
  const keys = [...app.slice(app.indexOf("const VEHICLE_CHECKS"), app.indexOf("function vehicleInspection")).matchAll(/\["([a-z_]+)", "/g)].map(m => m[1]);
  assert.deepEqual(keys.sort(), [...VEHICLE_INSPECTION_ITEMS].sort());
  const all = v => Object.fromEntries(keys.map(k => [k, v]));
  assert.equal(normalizeVehicleInspection({ checks: all(true), notes: null }).result, "pass");
  assert.equal(normalizeVehicleInspection({ checks: { ...all(true), brakes: false }, notes: "Soft pedal" }).result, "out_of_service");
  assert.equal(normalizeVehicleInspection({ checks: { ...all(true), brakes: false }, notes: null }), null); // the form asks for a note
});

test("inspections are never kept in the offline queue", () => {
  const paths = app.slice(app.indexOf("PATHS: ["), app.indexOf("queueable(method, path)"));
  assert.doesNotMatch(paths, /inspections/);
});
