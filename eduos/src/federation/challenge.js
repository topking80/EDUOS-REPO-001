// ATH-14 part B slice 1: the signed messages between two districts on this
// EduOS deployment about an open challenge and the game it becomes. PURE: no I/O.
//
// Every message is signed with this deployment's exchange key (FED-06,
// EXCHANGE_SIGNING_SECRET) and carries only the keys allowed for its kind.
// None carries student data (no names, rosters, eligibility or results) except
// slice 3's eligibility_roster: each athlete as exactly {name, eligible}, and
// part C's medical_card: one athlete's name and their HO-02 action card (the
// condition's plain name, what to do, where the medicine is, who to call) and
// nothing else: never the clinical text; and the state association slice 2's
// association_roster, from a district to the association overseeing a game:
// each athlete as exactly {name, school, grade, eligible}; and slice 3's
// association_official, from the association to both districts of a playoff
// game it oversees: one official's name, role, and assigned or removed; and
// ATH-13's association_members, from a district to an association it links
// to: each member school's id, name, sports and teams (sport, level, season
// dates), names only; and association_sanction, from the association to the
// sanctioned district: the sanction's target (a school, team or adult coach),
// kind, terms, reason code and summary, and the change; and ATH-13 slice 2's
// association_appeal, from the sanctioned district to the association: the
// appeal's reference, the sanction and version, filed (with its grounds) or
// withdrawn (with a reason); and association_appeal_update, back to the
// district: hearing_set (the hearing date), decided (upheld, reduced or
// overturned, with a reason) or superseded by an amendment. None names a student.
import crypto from "node:crypto";
import { canonical, sha256, parsePublicKey } from "./policy-bundle.js";

export const CHALLENGE_FORMAT = "eduos-athletic-challenge-1";

const ROUTE = ["format", "kind", "gameRef", "challengeRef", "fromDistrictId", "toDistrictId", "sentAt"];
/** [required keys, optional keys] for each kind. */
export const KINDS = {
  challenge: [["format", "kind", "challengeId", "districtId", "districtName", "schoolName", "sport", "level", "associationRef",
    "genderDivision", "windowFrom", "windowTo", "homeAway", "contact", "postedAt"], ["groupingName", "note"]],
  acceptance: [[...ROUTE, "fromSchoolName", "startsAt", "senderHosts", "contact"], []],
  decision: [[...ROUTE, "decision"], ["reasonCode"]],
  district_approval: [[...ROUTE], []],
  eligibility_roster: [[...ROUTE, "asOf", "athletes"], []],
  medical_card: [[...ROUTE, "cardRef", "athleteName", "conditionName", "whatToDo"], ["medicineLocation", "whoToCall"]],
  association_roster: [["format", "kind", "gameRef", "fromDistrictId", "associationId", "sentAt", "school", "athletes"], []],
  association_official: [["format", "kind", "gameRef", "associationId", "sentAt", "officialName", "role", "change"], []],
  association_members: [["format", "kind", "associationId", "fromDistrictId", "sentAt", "associationRef", "schools"], []],
  association_sanction: [["format", "kind", "sanctionRef", "associationId", "associationName", "toDistrictId", "version", "change", "sentAt",
    "targetKind", "schoolRef", "schoolName", "sanctionKind", "reasonCode", "summary", "appealBy"],
  ["note", "teamRef", "teamSport", "teamLevel", "teamFrom", "teamTo", "coachName", "startsOn", "endsOn", "games", "fineAmountCents", "fineDueOn",
    "fineStatus", "gameOn", "gameOpponent", "gameRef"]],
  association_appeal: [["format", "kind", "appealRef", "sanctionRef", "associationId", "fromDistrictId", "version", "change", "sentAt"], ["grounds", "note"]],
  association_appeal_update: [["format", "kind", "appealRef", "sanctionRef", "associationId", "toDistrictId", "version", "change", "sentAt"],
    ["hearingOn", "decision", "note"]],
};
export const SANCTION_KINDS = ["warning", "fine", "probation", "forfeit", "postseason_ban", "coach_suspension"];
export const SANCTION_REASONS = ["ineligible_participant", "conduct", "rule_violation", "administrative", "other"];
export const SANCTION_CHANGES = ["issued", "amended", "rescinded", "closed", "fine_paid", "fine_waived"];
export const SANCTION_TARGETS = ["school", "team", "coach"];
export const APPEAL_CHANGES = ["filed", "withdrawn"];
export const APPEAL_UPDATES = ["hearing_set", "decided", "superseded"];
export const APPEAL_DECISIONS = ["upheld", "reduced", "overturned"];
export const MEMBER_SCHOOL_KEYS = ["name", "schoolRef", "sports", "teams"];
export const MEMBER_TEAM_KEYS = ["from", "level", "sport", "teamRef", "to"];
export const OFFICIAL_ROLES = ["referee", "umpire", "judge", "line", "other"];
export const OFFICIAL_CHANGES = ["assigned", "removed"];
/** Each medical_card text field and its longest length (the HO-02 card's own limits). */
export const CARD_TEXT = { athleteName: 200, conditionName: 80, whatToDo: 1500, medicineLocation: 200, whoToCall: 200 };
const CONTACT_KEYS = ["email", "phone"];
export const ATHLETE_KEYS = ["eligible", "name"];
const validAthlete = a => a !== null && typeof a === "object" && !Array.isArray(a)
  && Object.keys(a).sort().join() === ATHLETE_KEYS.join() && typeof a.name === "string" && a.name.trim().length > 0
  && a.name.length <= 200 && typeof a.eligible === "boolean";
export const ASSOCIATION_ATHLETE_KEYS = ["eligible", "grade", "name", "school"];
const text = (v, max) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const keysAre = (o, keys) => o !== null && typeof o === "object" && !Array.isArray(o) && Object.keys(o).sort().join() === keys.join();
const validMemberSchool = s => keysAre(s, MEMBER_SCHOOL_KEYS) && typeof s.schoolRef === "string" && text(s.name, 200)
  && Array.isArray(s.sports) && s.sports.every(x => text(x, 160)) && Array.isArray(s.teams) && s.teams.length <= 200
  && s.teams.every(t => keysAre(t, MEMBER_TEAM_KEYS) && typeof t.teamRef === "string" && text(t.sport, 160) && typeof t.level === "string"
    && typeof t.from === "string" && typeof t.to === "string");
const validAssociationAthlete = a => a !== null && typeof a === "object" && !Array.isArray(a)
  && Object.keys(a).sort().join() === ASSOCIATION_ATHLETE_KEYS.join() && text(a.name, 200) && text(a.school, 200)
  && (a.grade === null || text(a.grade, 40)) && typeof a.eligible === "boolean";

/** Null when the body has exactly the keys its kind allows, else the reason. */
export function shapeError(body, kind) {
  if (!body || typeof body !== "object" || Array.isArray(body) || body.format !== CHALLENGE_FORMAT) return "not_a_challenge_message";
  if (!Object.hasOwn(KINDS, body.kind) || (kind && body.kind !== kind)) return "wrong_kind";
  const [required, optional] = KINDS[body.kind];
  if (Object.keys(body).some(k => !required.includes(k) && !optional.includes(k))) return "field_not_allowed";
  if (required.some(k => body[k] === undefined || body[k] === null)) return "missing_field";
  if (Object.hasOwn(body, "contact")) {
    const c = body.contact;
    if (!c || typeof c !== "object" || Array.isArray(c) || Object.keys(c).some(k => !CONTACT_KEYS.includes(k))
        || Object.values(c).some(v => typeof v !== "string")) return "field_not_allowed";
  }
  if (Object.hasOwn(body, "athletes")) {
    if (!Array.isArray(body.athletes) || body.athletes.length > 500) return "malformed";
    if (!body.athletes.every(body.kind === "association_roster" ? validAssociationAthlete : validAthlete)) return "field_not_allowed";
  }
  if (body.kind === "association_members" && (!Array.isArray(body.schools) || body.schools.length > 500 || !body.schools.every(validMemberSchool))) return "field_not_allowed";
  for (const [k, v] of Object.entries(body))
    if (k !== "contact" && k !== "athletes" && !(k === "schools" && body.kind === "association_members") && v !== null && typeof v === "object") return "malformed";
  if (body.kind === "medical_card" && Object.entries(CARD_TEXT).some(([k, max]) => Object.hasOwn(body, k)
      && (typeof body[k] !== "string" || body[k].trim().length === 0 || body[k].length > max))) return "malformed";
  if (body.kind === "association_roster" && (typeof body.school !== "string" || body.school.trim().length === 0 || body.school.length > 200)) return "malformed";
  if (body.kind === "association_official" && (!text(body.officialName, 200) || !OFFICIAL_ROLES.includes(body.role)
      || !OFFICIAL_CHANGES.includes(body.change))) return "malformed";
  if (body.kind === "association_sanction" && (!SANCTION_KINDS.includes(body.sanctionKind) || !SANCTION_REASONS.includes(body.reasonCode)
      || !SANCTION_CHANGES.includes(body.change) || !SANCTION_TARGETS.includes(body.targetKind) || !Number.isInteger(body.version)
      || !text(body.summary, 500) || (body.note !== undefined && !text(body.note, 500)))) return "malformed";
  // A filing carries its grounds and a withdrawal its reason; a decision its outcome and reason; a hearing its date.
  if (body.kind === "association_appeal" && (!APPEAL_CHANGES.includes(body.change) || !Number.isInteger(body.version)
      || (body.change === "filed") !== (body.grounds !== undefined) || (body.change === "withdrawn") !== (body.note !== undefined)
      || (body.grounds !== undefined && !text(body.grounds, 2000)) || (body.note !== undefined && !text(body.note, 500)))) return "malformed";
  if (body.kind === "association_appeal_update" && (!APPEAL_UPDATES.includes(body.change) || !Number.isInteger(body.version)
      || (body.change === "decided") !== (body.decision !== undefined) || (body.change === "decided") !== (body.note !== undefined)
      || (body.change === "hearing_set" && body.hearingOn === undefined)
      || (body.decision !== undefined && !APPEAL_DECISIONS.includes(body.decision)) || (body.note !== undefined && !text(body.note, 500))
      || (body.hearingOn !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(body.hearingOn)))) return "malformed";
  if (body.kind === "decision" && !["confirm", "decline"].includes(body.decision)) return "malformed";
  return null;
}

/** Sign a message with the exchange keys ({private, fingerprint}). */
export function signChallengeMessage(body, keys) {
  const bad = shapeError(body);
  if (bad) throw new TypeError(bad);
  if (!keys) throw new Error("exchange_signing_not_configured");
  const text = canonical(body);
  return { ...body, signature: { alg: "Ed25519", keyFingerprint: keys.fingerprint, sha256: sha256(text),
    value: crypto.sign(null, Buffer.from(text), keys.private).toString("base64") } };
}

/**
 * Check a message against a public key (base64 SPKI or PEM) and, when given,
 * the kind it must be. Returns {ok, body, sha256, fingerprint} or {ok:false, reason}:
 * not_a_challenge_message, wrong_kind, field_not_allowed, missing_field,
 * malformed, altered, wrong_key, bad_signature.
 */
export function verifyChallengeMessage(pkg, publicKey, kind) {
  if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) return { ok: false, reason: "not_a_challenge_message" };
  const { signature, ...body } = pkg;
  const bad = shapeError(body, kind);
  if (bad) return { ok: false, reason: bad };
  if (!signature || signature.alg !== "Ed25519" || typeof signature.value !== "string") return { ok: false, reason: "malformed" };
  let text; try { text = canonical(body); } catch { return { ok: false, reason: "malformed" }; }
  if (sha256(text) !== signature.sha256) return { ok: false, reason: "altered" };
  const key = parsePublicKey(publicKey || "");
  if (!key || signature.keyFingerprint !== key.fingerprint) return { ok: false, reason: "wrong_key" };
  let good = false; try { good = crypto.verify(null, Buffer.from(text), key.key, Buffer.from(signature.value, "base64")); } catch { good = false; }
  if (!good) return { ok: false, reason: "bad_signature" };
  return { ok: true, body, sha256: signature.sha256, fingerprint: key.fingerprint };
}
