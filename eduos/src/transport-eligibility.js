// TRN-06 slice 1: input checks for bus eligibility rules and decisions (db/385 holds the same rules).
// No location is accepted anywhere: the distance is the walk a person measured, in miles.
import { keysOnly } from "./role-app-util.js";

export const GRADES = Object.freeze(["PK", "K", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"]);
export const BASES = Object.freeze(["distance", "hazard", "program", "courtesy"]);

// At most two decimals (numeric(5,2)), allowing for binary floating point (1.15 * 100 is 114.999…).
const miles = v => typeof v === "number" && Number.isFinite(v) && Math.abs(Math.round(v * 100) - v * 100) < 1e-6;
const name = v => typeof v === "string" && /^[^\p{Cc}]{1,80}$/u.test(v.trim()) ? v.trim() : null;
function names(list) {
  if (!Array.isArray(list) || list.length > 50) return null;
  const out = list.map(name);
  return out.every(Boolean) && new Set(out).size === out.length ? out : null;
}

/** The district's rules, all fields required (a full replace), or null. */
export function normalizeEligibilityRules(body) {
  if (!keysOnly(body, ["distanceLimits", "hazards", "programs", "courtesyAllowed", "riderCheck"]) || Object.keys(body).length !== 5) return null;
  const limits = body.distanceLimits;
  if (!keysOnly(limits, GRADES) || !Object.values(limits).every(v => miles(v) && v > 0 && v <= 100)) return null;
  const hazards = names(body.hazards), programs = names(body.programs);
  if (!hazards || !programs || typeof body.courtesyAllowed !== "boolean" || !["warn", "require"].includes(body.riderCheck)) return null;
  return { distanceLimits: { ...limits }, hazards, programs, courtesyAllowed: body.courtesyAllowed, riderCheck: body.riderCheck };
}

/** One decision, or { error }. Whether a hazard, program, courtesy or distance fits the rules is the database's check. */
export function normalizeEligibilityDecision(body) {
  if (!keysOnly(body, ["schoolYear", "outcome", "basis", "name", "distanceMiles"])) return { error: "invalid_decision" };
  const { schoolYear, outcome, basis = null, distanceMiles = null } = body;
  if (typeof schoolYear !== "string" || !/^\d{4}-\d{4}$/.test(schoolYear) || Number(schoolYear.slice(0, 4)) + 1 !== Number(schoolYear.slice(5)))
    return { error: "invalid_school_year" };
  if (!["eligible", "not_eligible"].includes(outcome) || (outcome === "eligible") !== BASES.includes(basis) || (outcome === "not_eligible" && basis !== null))
    return { error: "invalid_decision" };
  const named = basis === "hazard" || basis === "program";
  const basisName = body.name === undefined ? null : name(body.name);
  if (named !== (basisName !== null) || (!named && body.name !== undefined)) return { error: "invalid_decision" };
  if (distanceMiles !== null && !(miles(distanceMiles) && distanceMiles >= 0 && distanceMiles <= 100)) return { error: "invalid_distance" };
  if (basis === "distance" && distanceMiles === null) return { error: "invalid_distance" };
  return { schoolYear, outcome, basis, name: basisName, distanceMiles };
}

// TRN-06 slice 2: the learner's home address (db/386 holds the same rules). One line per field, no control
// characters, no markup; no coordinates or any other key. Nothing geocodes it or measures from it.
const line = (v, max) => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length >= 1 && t.length <= max && /^[^\p{Cc}<>]+$/u.test(t) ? t : null;
};

/** Street, optional unit, city and postal code, or null. */
export function normalizeHomeAddress(body) {
  if (!keysOnly(body, ["street", "unit", "city", "postalCode"])) return null;
  const blank = v => v === undefined || v === null || (typeof v === "string" && v.trim() === "");
  const street = line(body.street, 120), city = line(body.city, 80), unit = blank(body.unit) ? null : line(body.unit, 40);
  const postalCode = typeof body.postalCode === "string" && /^[A-Za-z0-9 -]{2,12}$/.test(body.postalCode.trim()) ? body.postalCode.trim() : null;
  if (!street || !city || !postalCode || (!blank(body.unit) && !unit)) return null;
  return { street, unit, city, postalCode };
}
