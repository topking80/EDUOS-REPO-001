export const VEHICLE_INSPECTION_ITEMS = Object.freeze([
  "brakes", "tires", "lights", "mirrors", "horn", "doors", "lift",
  "emergency_equipment", "cleanliness"
]);
const CRITICAL_INSPECTION_ITEMS = new Set([
  "brakes", "tires", "lights", "mirrors", "horn", "doors", "lift", "emergency_equipment"
]);

export function normalizeVehicleInspection(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const checks = input.checks;
  if (!checks || typeof checks !== "object" || Array.isArray(checks)) return null;
  const keys = Object.keys(checks).sort();
  if (keys.join("|") !== [...VEHICLE_INSPECTION_ITEMS].sort().join("|") ||
      VEHICLE_INSPECTION_ITEMS.some(k => typeof checks[k] !== "boolean")) return null;
  const failed = VEHICLE_INSPECTION_ITEMS.filter(k => checks[k] === false);
  const criticalFailure = failed.some(k => CRITICAL_INSPECTION_ITEMS.has(k));
  const result = criticalFailure ? "out_of_service" : failed.length ? "needs_attention" : "pass";
  const notes = input.notes == null ? null : typeof input.notes === "string" ? input.notes.trim() : null;
  if (input.notes != null && (notes === null || notes.length > 500)) return null;
  if (result !== "pass" && !notes) return null;
  return { checks: Object.fromEntries(VEHICLE_INSPECTION_ITEMS.map(k => [k, checks[k]])), result, notes };
}
