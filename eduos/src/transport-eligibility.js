// TRN-06 slice 1: input checks for bus eligibility rules and decisions (db/386 holds the same rules).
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

// TRN-06 slice 2: the learner's home address (db/388 holds the same rules). One line per field, no control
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

// TRN-06 slice 3: guardian requests and the one second look (db/389 holds the same rules). A note is up to 500
// characters; line breaks are allowed, no other control characters.
const note = v => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length >= 1 && t.length <= 500 && /^(?:[^\p{Cc}]|\n)+$/u.test(t) ? t : null;
};
const SCHOOL_YEAR = v => typeof v === "string" && /^\d{4}-\d{4}$/.test(v) && Number(v.slice(0, 4)) + 1 === Number(v.slice(5));

/** A request: the school year, the home address, an optional program and an optional note; or { error }. */
export function normalizeBusRequest(body) {
  if (!keysOnly(body, ["schoolYear", "address", "program", "note"])) return { error: "invalid_request" };
  if (!SCHOOL_YEAR(body.schoolYear)) return { error: "invalid_school_year" };
  const address = normalizeHomeAddress(body.address);
  if (!address) return { error: "invalid_address" };
  const blank = v => v === undefined || v === null || (typeof v === "string" && v.trim() === "");
  const program = blank(body.program) ? null : name(body.program), text = blank(body.note) ? null : note(body.note);
  if ((!blank(body.program) && !program) || (!blank(body.note) && !text)) return { error: "invalid_request" };
  return { schoolYear: body.schoolYear, address, program, note: text };
}

/** A second look's note (required), or null. */
export function normalizeSecondLook(body) {
  return keysOnly(body, ["note"]) ? note(body.note) : null;
}

/** The answer and its basis in plain words, for the family (requirements section 8, "User experience"). */
export function answerWords({ outcome, basis, name: basisName, limitMiles, schoolYear }) {
  if (outcome === "not_eligible") return "Not eligible for the bus.";
  if (basis === "courtesy") return `Courtesy seat for ${schoolYear.slice(0, 5)}${schoolYear.slice(7)}.`;
  const why = basis === "distance" ? (limitMiles == null ? "lives too far from school to walk" : `lives more than ${Number(limitMiles)} miles from school`)
    : basis === "hazard" ? `the walk crosses ${basisName}`
    : `attends ${/^the\s/i.test(basisName) ? basisName : `the ${basisName}`}`;
  return `Eligible for the bus: ${why}.`;
}
