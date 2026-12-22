// ATH-14 state association accounts, slice 1 (db/355,
// docs/ATH-14-STATE-ASSOCIATION-ACCOUNTS-REQUIREMENTS.md). An association
// (UIL, TAPPS, FHSAA...) lives outside every district. No student data, and
// no association function returns a district table's rows.
//
// Public, no session:
//   GET  /api/associations                       active associations
//   GET  /api/associations/:id                   one active association's page
// A district's superintendent or district IT (it_admin):
//   GET  /api/district/associations              pending and active, with vouch counts
//   POST /api/district/associations              propose one (pending) with its first admin's invite
//   POST /api/district/associations/:id/vouch    one vouch per district; the third district activates it
// The district's superintendent only (slice 2, db/356):
//   GET  /api/district/association-links         the associations this district links to
//   POST /api/district/association-links         {associationId} link to an active association
//   POST /api/district/association-links/:associationId/remove  {reason} unlink; the association's copies of this district's rosters go at once
// Association staff, signed in as viewer accounts (src/viewer-auth.js):
//   GET  /api/viewer/associations                memberships and invites to the viewer's verified email
//   POST /api/viewer/associations/invites/:staffId/accept
//   GET  /api/viewer/associations/:id/admin      and the admin group's POSTs: page, titles, staff, chairs
//   GET/POST /api/viewer/associations/:id/my-contact   any active staff member, own entry only
//   GET  /api/viewer/associations/:id/overseen-games    Eligibility and admin groups: overseen games and the rosters sent (slice 2)
// Officials and admin groups (slice 3, db/359):
//   GET/POST /api/viewer/associations/:id/officials     the association's officials (name, registration, sports, certified dates)
//   POST /api/viewer/associations/:id/officials/:officialId/retire  {reason}
//   GET  /api/viewer/associations/:id/playoff-games     the playoff games it oversees, with their assignments
//   POST /api/viewer/associations/:id/playoff-games/:gameRef/assignments  {officialId, role}; signed to both districts
//   POST /api/viewer/associations/:id/playoff-games/:gameRef/assignments/:assignmentId/remove  {reason}; signed to both districts
// ATH-13 sanctions, slice 1 (db/367):
//   POST /api/district/association-links/:associationId/members  {associationRef} superintendent: the signed member list (schools, sports, teams; names only)
//   GET  /api/athletics/association-notices      the district's received sanctions: superintendent all; the school's principal and athletic
//                                                director that school's; a coach only a suspension naming them; everyone else none
//   GET  /api/viewer/associations/:id/sanctions  athletics and admin groups: linked districts' member lists and the association's sanctions
//   POST /api/viewer/associations/:id/sanctions  {districtId, targetKind, schoolRef, teamRef?, coachName?, kind, terms}; signed to the district
//   POST /api/viewer/associations/:id/sanctions/:sanctionId/amend    {terms, reason}  a new version
//   POST /api/viewer/associations/:id/sanctions/:sanctionId/rescind  {reason}
//   POST /api/viewer/associations/:id/sanctions/:sanctionId/close    {reason}
//   POST /api/viewer/associations/:id/sanctions/:sanctionId/fine     {mark: paid|waived, reason}  a record only; no money moves
// ATH-13 appeals, slice 2 (db/370):
//   GET  /api/athletics/association-notices      each notice now carries its appeals, canAppeal and canWithdraw
//   POST /api/athletics/association-notices/:sanctionRef/appeal           {grounds}  superintendent, or the sanctioned school's principal,
//                                                by the version's appealBy day; signed to the association
//   POST /api/athletics/association-notices/:sanctionRef/appeal/withdraw  {reason}   the open appeal; signed to the association
//   GET  /api/viewer/associations/:id/sanctions  each sanction now carries its appeals (grounds, hearing, decision, history, canDecide)
//   POST /api/viewer/associations/:id/appeals/:appealId/hearing  {hearingOn}  athletics and admin groups; signed to the district
//   POST /api/viewer/associations/:id/appeals/:appealId/decide   {decision: upheld|reduced|overturned, reason, terms (reduced only)}
//                                                the admin group, never the appealed version's issuer; reduced amends and overturned
//                                                rescinds the sanction through slice 1's paths, each signed to the district
//   An amendment closes an open appeal as superseded (signed to the district).
//
// Input is checked here first; who may do what is checked again in the definers.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { pool, withTenantTransaction } from "./db.js";
import { audit, HttpError, keysOnly, sendError, validId } from "./role-app-util.js";
import { JURISDICTIONS } from "./state-index-data.js";
import { exchangeKeys } from "./federation/exchange.js";
import { randomUUID } from "node:crypto";
import { APPEAL_DECISIONS, CHALLENGE_FORMAT, OFFICIAL_ROLES, SANCTION_KINDS, SANCTION_REASONS, SANCTION_TARGETS, signChallengeMessage,
  verifyChallengeMessage } from "./federation/challenge.js";
import { exchangeSecret } from "./exchange-routes.js";

export const ROLE_GROUPS = ["admin", "athletics", "officials", "eligibility", "staff"];
export const STATES = [...JURISDICTIONS.map(([code]) => code), "AS", "GU", "MP", "PR", "VI"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PHONE = /^\+?[0-9 ().-]{7,30}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const bad = code => { throw new HttpError(400, code); };
/** Trimmed text of 1..max characters, without control characters, or null. */
const text = (v, max) => {
  if (typeof v !== "string" || /[\u0000-\u001f\u007f]/.test(v) || !v.isWellFormed()) return null;
  const t = v.trim();
  return t.length >= 1 && [...t].length <= max ? t : null;
};
const email = v => { const t = typeof v === "string" ? v.trim().toLowerCase() : ""; return t.length <= 320 && EMAIL.test(t) ? t : null; };
const https = v => {
  if (typeof v !== "string" || v.length > 500 || /\s/.test(v)) return null;
  try { return new URL(v).protocol === "https:" ? v : null; } catch { return null; }
};
const day = v => typeof v === "string" && DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
  && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v ? v : null;
const sports = v => {
  if (!Array.isArray(v) || v.length > 30) return null;
  const out = v.map(s => text(s, 60));
  return out.every(Boolean) ? out : null;
};

// ---- Input (checked before any database call) ------------------------------
export function parseProposal(b) {
  if (!keysOnly(b, ["name", "shortName", "state", "website", "staffPageUrl", "sports", "firstAdminName", "firstAdminEmail"])) bad("invalid_association");
  const v = { name: text(b.name, 160), shortName: text(b.shortName, 20), state: STATES.includes(b.state) ? b.state : null, website: https(b.website),
    staffPageUrl: https(b.staffPageUrl), sports: sports(b.sports), firstAdminName: text(b.firstAdminName, 160), firstAdminEmail: email(b.firstAdminEmail) };
  if (Object.values(v).some(x => x === null)) bad("invalid_association");
  return v;
}
export function parsePage(b) {
  if (!keysOnly(b, ["website", "staffPageUrl", "staffPageReadOn", "sports"])) bad("invalid_page");
  const v = { website: https(b.website), staffPageUrl: https(b.staffPageUrl), staffPageReadOn: day(b.staffPageReadOn), sports: sports(b.sports) };
  if (Object.values(v).some(x => x === null)) bad("invalid_page");
  return v;
}
export function parseTitle(b) {
  if (!keysOnly(b, ["title", "roleGroup"]) || !text(b.title, 120) || !ROLE_GROUPS.includes(b.roleGroup)) bad("invalid_title");
  return { title: text(b.title, 120), roleGroup: b.roleGroup };
}
export function parseStaff(b) {
  if (!keysOnly(b, ["displayName", "email", "titleId"]) || !text(b.displayName, 160) || !email(b.email) || !validId(b.titleId)) bad("invalid_staff");
  return { displayName: text(b.displayName, 160), email: email(b.email), titleId: b.titleId };
}
export function parseRemoval(b) {
  if (!keysOnly(b, ["reason"]) || !text(b.reason, 500)) bad("reason_required");
  return text(b.reason, 500);
}
export function parseChair(b) {
  if (!keysOnly(b, ["staffId", "sport", "grouping"]) || !validId(b.staffId) || !text(b.sport, 60) || !text(b.grouping, 80)) bad("invalid_chair");
  return { staffId: b.staffId, sport: text(b.sport, 60), grouping: text(b.grouping, 80) };
}
export function parseContact(b) {
  if (!keysOnly(b, ["showName", "showEmail", "showPhone", "workEmail", "workPhone"])
      || ![b.showName, b.showEmail, b.showPhone].every(x => typeof x === "boolean")
      || (b.workEmail != null && !email(b.workEmail))
      || (b.workPhone != null && (typeof b.workPhone !== "string" || !PHONE.test(b.workPhone.trim()) || b.workPhone.replace(/\D/g, "").length < 7))) bad("invalid_contact");
  return { showName: b.showName, showEmail: b.showEmail, showPhone: b.showPhone,
    workEmail: b.workEmail == null ? null : email(b.workEmail), workPhone: b.workPhone == null ? null : b.workPhone.trim() };
}
export function parseLink(b) {
  if (!keysOnly(b, ["associationId"]) || !validId(b.associationId)) bad("invalid_link");
  return b.associationId;
}
const none = b => { if (!keysOnly(b, [])) bad("invalid_body"); return null; };
// Slice 3: an association official (an adult; no contact details) and an assignment.
export function parseOfficial(b) {
  if (!keysOnly(b, ["name", "registrationRef", "sports", "certifiedFrom", "certifiedTo"])) bad("invalid_official");
  const v = { name: text(b.name, 200), registrationRef: text(b.registrationRef, 100), sports: sports(b.sports),
    certifiedFrom: day(b.certifiedFrom), certifiedTo: day(b.certifiedTo) };
  if (Object.values(v).some(x => x === null) || !v.sports.length || v.certifiedTo < v.certifiedFrom) bad("invalid_official");
  return v;
}
export function parseOfficialAssignment(b) {
  if (!keysOnly(b, ["officialId", "role"]) || !validId(b.officialId) || !OFFICIAL_ROLES.includes(b.role)) bad("invalid_assignment");
  return { officialId: b.officialId.toLowerCase(), role: b.role };
}
export function parseReason(b) {
  const r = parseRemoval(b);
  if ([...r].length < 3) bad("reason_required");
  return r;
}

// ATH-13 slice 1: the member list's association_ref, a sanction and its terms.
const REF = /^[a-z0-9][a-z0-9-]{1,79}$/;
export function parseMembers(b) {
  if (!keysOnly(b, ["associationRef"]) || typeof b.associationRef !== "string" || !REF.test(b.associationRef)) bad("invalid_members");
  return b.associationRef;
}
const TERM_KEYS = ["reasonCode", "summary", "startsOn", "endsOn", "games", "fineAmountCents", "fineDueOn", "gameOn", "gameOpponent", "gameRef", "appealBy"];
const between = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
/** The terms each kind takes (the same rule as eduos_state_association_sanction_version_add). */
export function termsFit(kind, t) {
  const has = k => t[k] !== undefined, only = (...keys) => Object.keys(t).every(k => ["reasonCode", "summary", "appealBy", ...keys].includes(k));
  switch (kind) {
    case "warning": case "postseason_ban": return only();
    case "fine": return has("fineAmountCents") && has("fineDueOn") && only("fineAmountCents", "fineDueOn");
    case "probation": return has("startsOn") && has("endsOn") && only("startsOn", "endsOn");
    case "forfeit": return has("gameOn") && has("gameOpponent") && only("gameOn", "gameOpponent", "gameRef");
    case "coach_suspension": return has("startsOn") && has("endsOn") !== has("games") && only("startsOn", "endsOn", "games");
    default: return false;
  }
}
/** Terms with only the keys given; no student field exists to give. */
export function parseTerms(t) {
  if (!t || typeof t !== "object" || Array.isArray(t) || !keysOnly(t, TERM_KEYS)) bad("invalid_terms");
  const out = {};
  for (const [k, v] of Object.entries(t)) if (v != null) out[k] = v;
  const v = { reasonCode: SANCTION_REASONS.includes(out.reasonCode) ? out.reasonCode : null, summary: text(out.summary, 500), appealBy: day(out.appealBy) };
  if (Object.values(v).some(x => x === null) || [...v.summary].length < 3) bad("invalid_terms");
  for (const k of ["startsOn", "endsOn", "fineDueOn", "gameOn"]) if (out[k] !== undefined) { v[k] = day(out[k]); if (!v[k]) bad("invalid_terms"); }
  if (out.games !== undefined) { if (!between(out.games, 1, 100)) bad("invalid_terms"); v.games = out.games; }
  if (out.fineAmountCents !== undefined) { if (!between(out.fineAmountCents, 1, 100_000_000)) bad("invalid_terms"); v.fineAmountCents = out.fineAmountCents; }
  if (out.gameOpponent !== undefined) { v.gameOpponent = text(out.gameOpponent, 200); if (!v.gameOpponent) bad("invalid_terms"); }
  if (out.gameRef !== undefined) { if (!validId(out.gameRef)) bad("invalid_terms"); v.gameRef = out.gameRef.toLowerCase(); }
  if (v.startsOn && v.endsOn && v.endsOn < v.startsOn) bad("invalid_terms");
  return v;
}
export function parseSanction(b) {
  if (!keysOnly(b, ["districtId", "targetKind", "schoolRef", "teamRef", "coachName", "kind", "terms"]) || !validId(b.districtId) || !validId(b.schoolRef)
      || !SANCTION_TARGETS.includes(b.targetKind) || !SANCTION_KINDS.includes(b.kind)
      || (b.targetKind === "school") !== (b.teamRef == null) || (b.teamRef != null && !validId(b.teamRef))
      || (b.targetKind === "coach") !== (b.coachName != null) || (b.coachName != null && !text(b.coachName, 160))
      || (b.targetKind === "coach") !== (b.kind === "coach_suspension")
      || (["forfeit", "postseason_ban"].includes(b.kind) && b.targetKind !== "team")) bad("invalid_sanction");
  const terms = parseTerms(b.terms);
  if (!termsFit(b.kind, terms)) bad("invalid_terms");
  return { districtId: b.districtId.toLowerCase(), targetKind: b.targetKind, schoolRef: b.schoolRef.toLowerCase(), teamRef: b.teamRef?.toLowerCase() ?? null,
    coachName: b.coachName == null ? null : text(b.coachName, 160), kind: b.kind, terms };
}
export function parseAmend(b) {
  if (!keysOnly(b, ["terms", "reason"])) bad("invalid_terms");
  return { terms: parseTerms(b.terms), reason: parseReason({ reason: b.reason }) };
}
export function parseFineMark(b) {
  if (!keysOnly(b, ["mark", "reason"]) || !["paid", "waived"].includes(b.mark)) bad("invalid_fine_mark");
  return { mark: b.mark, reason: parseReason({ reason: b.reason }) };
}
// The signed message's sanction keys, as eduos_state_association_sanction_message builds them (nulls left out).
const SANCTION_FIELDS = ["sanctionRef", "associationId", "associationName", "toDistrictId", "version", "targetKind", "schoolRef", "schoolName", "teamRef",
  "teamSport", "teamLevel", "teamFrom", "teamTo", "coachName", "sanctionKind", "fineStatus", ...TERM_KEYS];
export function sanctionMessage(s, change, note) {
  const out = { format: CHALLENGE_FORMAT, kind: "association_sanction", change, ...(note ? { note } : {}) };
  for (const k of SANCTION_FIELDS) if (s[k] != null) out[k] = s[k];
  return { ...out, sentAt: new Date().toISOString() };
}

// ATH-13 slice 2: an appeal's grounds, a hearing date and a decision.
export function parseAppeal(b) {
  const grounds = keysOnly(b, ["grounds"]) ? text(b.grounds, 2000) : null;
  if (!grounds || [...grounds].length < 3) bad("invalid_appeal");
  return grounds;
}
export function parseHearing(b) {
  if (!keysOnly(b, ["hearingOn"]) || !day(b.hearingOn)) bad("invalid_hearing");
  return b.hearingOn;
}
export function parseDecision(b) {
  if (!keysOnly(b, ["decision", "reason", "terms"]) || !APPEAL_DECISIONS.includes(b.decision) || (b.decision === "reduced") !== (b.terms != null)) bad("invalid_decision");
  return { decision: b.decision, reason: parseReason({ reason: b.reason }), terms: b.decision === "reduced" ? parseTerms(b.terms) : null };
}
/** The district's association_appeal message: filed with its grounds, or withdrawn with a reason. */
export function appealMessage(a, change, { grounds, note } = {}) {
  return { format: CHALLENGE_FORMAT, kind: "association_appeal", appealRef: a.appealRef, sanctionRef: a.sanctionRef, associationId: a.associationId,
    fromDistrictId: a.fromDistrictId, version: a.version, change, ...(grounds ? { grounds } : {}), ...(note ? { note } : {}), sentAt: new Date().toISOString() };
}
/** The association's association_appeal_update message, as eduos_state_association_appeal_message builds it (nulls left out). */
export function appealUpdateMessage(a, change, note) {
  return { format: CHALLENGE_FORMAT, kind: "association_appeal_update", appealRef: a.id, sanctionRef: a.sanctionId, associationId: a.associationId,
    toDistrictId: a.districtId, version: a.version, change, ...(a.hearingOn ? { hearingOn: a.hearingOn } : {}), ...(a.decision ? { decision: a.decision } : {}),
    ...(note ? { note } : {}), sentAt: new Date().toISOString() };
}

const listOut = a => ({ id: a.id, name: a.name, shortName: a.short_name, state: a.state, website: a.website });
const linkOut = l => ({ associationId: l.association_id, name: l.name, shortName: l.short_name, state: l.state, linkedAt: l.linked_at,
  membersRef: l.members_ref, membersSentAt: l.members_sent_at });
const districtOut = a => ({ id: a.id, name: a.name, shortName: a.short_name, state: a.state, status: a.status, vouches: a.vouches,
  vouchedByUs: a.vouched_by_us, proposedByUs: a.proposed_by_us });

// Definer errors: P0002 not found, P0001 conflict, 42501 not allowed; the message is the error code.
function answerError(res, next, e) {
  const status = { P0002: 404, P0001: 409, 42501: 403 }[e?.code];
  if (status && /^[a-z_]{3,40}$/.test(e.message)) return res.status(status).json({ error: e.message });
  sendError(res, next, e);
}

export function registerStateAssociationRoutes(app, { keys = () => exchangeKeys(exchangeSecret()) } = {}) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => `state-association:${req.actor.userId || req.actor.viewerId}` });
  const ids = req => Object.values(req.params).every(validId);

  // ---- Public --------------------------------------------------------------
  app.get("/api/associations", async (_req, res, next) => {
    try { res.json({ data: (await pool.query("SELECT * FROM eduos_state_associations_public()")).rows.map(listOut) }); }
    catch (e) { next(e); }
  });
  app.get("/api/associations/:id", async (req, res, next) => {
    try {
      if (!validId(req.params.id)) return res.status(404).json({ error: "association_not_found" });
      const page = (await pool.query("SELECT eduos_state_association_page($1) AS p", [req.params.id])).rows[0].p;
      if (!page) return res.status(404).json({ error: "association_not_found" });
      res.json({ data: page });
    } catch (e) { next(e); }
  });

  // ---- District: superintendent or district IT ------------------------------
  const district = (parse, handle, status = 200) => async (req, res, next) => {
    try {
      const a = req.actor;
      if (a.tenantKind !== "district" || !["superintendent", "it_admin"].includes(a.role) || a.schoolId) throw new HttpError(403, "district_leader_required");
      if (!ids(req)) throw new HttpError(404, "association_not_found");
      const input = parse(req.body ?? {});
      res.status(status).json({ data: await withTenantTransaction(a, c => handle(c, req, input)) });
    } catch (e) { answerError(res, next, e); }
  };
  app.get("/api/district/associations", requireSession, limiter, district(() => null, async c =>
    (await c.query("SELECT * FROM eduos_state_associations_district()")).rows.map(districtOut)));
  app.post("/api/district/associations", requireSession, limiter, requireCsrf, district(parseProposal, async (c, _req, v) => {
    const id = (await c.query("SELECT eduos_state_association_propose($1,$2,$3,$4,$5,$6,$7,$8) AS id",
      [v.name, v.shortName, v.state, v.website, v.staffPageUrl, v.sports, v.firstAdminName, v.firstAdminEmail])).rows[0].id;
    return { id, status: "pending" };
  }, 201));
  app.post("/api/district/associations/:id/vouch", requireSession, limiter, requireCsrf, district(none, async (c, req) =>
    (await c.query("SELECT eduos_state_association_vouch($1) AS r", [req.params.id])).rows[0].r));

  // ---- District: the superintendent's links (slice 2) -------------------------
  const superintendent = (parse, handle, status = 200) => async (req, res, next) => {
    try {
      const a = req.actor;
      if (a.tenantKind !== "district" || a.role !== "superintendent" || a.schoolId) throw new HttpError(403, "district_superintendent_only");
      if (!ids(req)) throw new HttpError(404, "association_not_found");
      const input = parse(req.body ?? {});
      res.status(status).json({ data: await withTenantTransaction(a, c => handle(c, req, input)) });
    } catch (e) { answerError(res, next, e); }
  };
  const links = async c => (await c.query("SELECT * FROM eduos_district_association_links()")).rows.map(linkOut);
  app.get("/api/district/association-links", requireSession, limiter, superintendent(() => null, links));
  app.post("/api/district/association-links", requireSession, limiter, requireCsrf, superintendent(parseLink, async (c, req, id) => {
    await c.query("SELECT eduos_district_association_link($1)", [id]);
    await audit(c, req, "association_linked", "state_association", id, null);
    return (await links(c)).find(l => l.associationId === id);
  }, 201));
  app.post("/api/district/association-links/:associationId/remove", requireSession, limiter, requireCsrf, superintendent(parseRemoval, async (c, req, reason) => {
    const n = (await c.query("SELECT eduos_district_association_unlink($1) AS n", [req.params.associationId])).rows[0].n;
    await audit(c, req, "association_unlinked", "state_association", req.params.associationId, `rosters_removed=${n};reason=${reason}`);
    return { removedRosters: n };
  }));

  // ATH-13 slice 1: the member list the association may sanction from (names only), signed and sent in one transaction.
  app.post("/api/district/association-links/:associationId/members", requireSession, limiter, requireCsrf, superintendent(parseMembers, async (c, req, ref) => {
    const k = keys();
    if (!k) throw new HttpError(503, "exchange_signing_not_configured");
    const id = req.params.associationId.toLowerCase();
    const { schools } = (await c.query("SELECT eduos_district_association_members_preview($1,$2) AS r", [id, ref])).rows[0].r;
    const signed = signChallengeMessage({ format: CHALLENGE_FORMAT, kind: "association_members", associationId: id, fromDistrictId: req.actor.districtId.toLowerCase(),
      sentAt: new Date().toISOString(), associationRef: ref, schools }, k);
    if (!verifyChallengeMessage(signed, k.public, "association_members").ok) throw new HttpError(500, "message_check_failed");
    const out = (await c.query("SELECT eduos_district_association_members_send($1,$2,$3) AS r", [id, ref, signed])).rows[0].r;
    await audit(c, req, "association_members_sent", "state_association", id, `ref=${ref};schools=${out.schools};teams=${out.teams};sha256=${signed.signature.sha256}`);
    return out;
  }));
  // Every district role may ask; the definer answers each with what it may read, and nothing for the rest.
  // Slice 2: each notice carries its appeals and whether this reader may file or withdraw one.
  const notices = async c => {
    const list = (await c.query("SELECT eduos_athletic_association_notices() AS r")).rows[0].r;
    const appeals = new Map((await c.query("SELECT eduos_athletic_sanction_appeals() AS r")).rows[0].r.map(a => [a.sanctionRef, a]));
    return list.map(n => {
      const a = appeals.get(n.sanctionRef);
      return { ...n, appeals: a?.appeals ?? [], canAppeal: a?.canAppeal ?? false, canWithdraw: a?.canWithdraw ?? false };
    });
  };
  app.get("/api/athletics/association-notices", requireSession, limiter, async (req, res, next) => {
    try {
      if (req.actor.tenantKind !== "district" || !req.actor.districtId) throw new HttpError(403, "district_membership_required");
      res.setHeader("Cache-Control", "no-store");
      res.json({ data: await withTenantTransaction(req.actor, notices) });
    } catch (e) { answerError(res, next, e); }
  });
  // Slice 2: the superintendent, or the sanctioned school's principal, files and withdraws; the definers check both again.
  const filer = (parse, handle, status = 200) => async (req, res, next) => {
    try {
      const a = req.actor;
      if (a.tenantKind !== "district" || !a.districtId || !["superintendent", "principal"].includes(a.role)) throw new HttpError(403, "appeal_filer_required");
      if (!ids(req)) throw new HttpError(404, "sanction_not_found");
      const input = parse(req.body ?? {});
      const k = keys();
      if (!k) throw new HttpError(503, "exchange_signing_not_configured");
      res.status(status).json({ data: await withTenantTransaction(a, async c => {
        const n = (await notices(c)).find(x => x.sanctionRef === req.params.sanctionRef.toLowerCase());
        if (!n) throw new HttpError(404, "sanction_not_found");
        const sign = body => {
          const signed = signChallengeMessage(body, k);
          if (!verifyChallengeMessage(signed, k.public, "association_appeal").ok) throw new HttpError(500, "message_check_failed");
          return signed;
        };
        return handle(c, req, input, n, sign);
      }) });
    } catch (e) { answerError(res, next, e); }
  };
  const ref = (req, n, appealRef, version) => ({ appealRef, sanctionRef: n.sanctionRef, associationId: n.associationId,
    fromDistrictId: req.actor.districtId.toLowerCase(), version });
  app.post("/api/athletics/association-notices/:sanctionRef/appeal", requireSession, limiter, requireCsrf, filer(parseAppeal, async (c, req, grounds, n, sign) => {
    const appealRef = randomUUID();
    const signed = sign(appealMessage(ref(req, n, appealRef, n.version), "filed", { grounds }));
    const out = (await c.query("SELECT eduos_athletic_sanction_appeal_file($1,$2,$3,$4) AS r", [appealRef, n.sanctionRef, grounds, signed])).rows[0].r;
    await audit(c, req, "association_appeal_filed", "association_sanction", n.sanctionRef, `appeal=${appealRef};version=${n.version};sha256=${signed.signature.sha256}`);
    return out;
  }, 201));
  app.post("/api/athletics/association-notices/:sanctionRef/appeal/withdraw", requireSession, limiter, requireCsrf, filer(parseReason, async (c, req, note, n, sign) => {
    const open = n.appeals.find(x => x.status === "open");
    if (!open) throw new HttpError(409, "appeal_not_open");
    const signed = sign(appealMessage(ref(req, n, open.appealRef, open.version), "withdrawn", { note }));
    const out = (await c.query("SELECT eduos_athletic_sanction_appeal_withdraw($1,$2,$3) AS r", [open.appealRef, note, signed])).rows[0].r;
    await audit(c, req, "association_appeal_withdrawn", "association_sanction", n.sanctionRef, `appeal=${open.appealRef};sha256=${signed.signature.sha256}`);
    return out;
  }));

  // ---- Association staff (viewer accounts) ----------------------------------
  const viewer = (parse, handle, status = 200) => async (req, res, next) => {
    try {
      if (req.actor.tenantKind !== "viewer" || !validId(req.actor.viewerId)) throw new HttpError(403, "viewer_required");
      if (!ids(req)) throw new HttpError(404, "association_not_found");
      const input = parse(req.body ?? {});
      res.status(status).json({ data: await handle(req.actor.viewerId, req.params, input) });
    } catch (e) { answerError(res, next, e); }
  };
  const call = async (sql, params) => (await pool.query(sql, params)).rows[0]?.r ?? null;
  const done = { ok: true };

  app.get("/api/viewer/associations", requireSession, limiter, viewer(() => null, async v =>
    (await call("SELECT eduos_state_association_viewer($1) AS r", [v])) ?? { memberships: [], invites: [] }));
  app.post("/api/viewer/associations/invites/:staffId/accept", requireSession, limiter, requireCsrf, viewer(none, async (v, p) =>
    ({ associationId: await call("SELECT eduos_state_association_accept($1,$2) AS r", [v, p.staffId]) })));
  app.get("/api/viewer/associations/:id/admin", requireSession, limiter, viewer(() => null, (v, p) =>
    call("SELECT eduos_state_association_admin($1,$2) AS r", [v, p.id])));
  app.post("/api/viewer/associations/:id/page", requireSession, limiter, requireCsrf, viewer(parsePage, async (v, p, b) => {
    await call("SELECT eduos_state_association_set_page($1,$2,$3,$4,$5,$6) AS r", [v, p.id, b.website, b.staffPageUrl, b.staffPageReadOn, b.sports]);
    return done;
  }));
  app.post("/api/viewer/associations/:id/titles", requireSession, limiter, requireCsrf, viewer(parseTitle, async (v, p, b) =>
    ({ id: await call("SELECT eduos_state_association_title_add($1,$2,$3,$4) AS r", [v, p.id, b.title, b.roleGroup]) }), 201));
  app.post("/api/viewer/associations/:id/titles/:titleId", requireSession, limiter, requireCsrf, viewer(parseTitle, async (v, p, b) => {
    await call("SELECT eduos_state_association_title_set($1,$2,$3,$4,$5) AS r", [v, p.id, p.titleId, b.title, b.roleGroup]);
    return done;
  }));
  app.post("/api/viewer/associations/:id/staff", requireSession, limiter, requireCsrf, viewer(parseStaff, async (v, p, b) =>
    ({ id: await call("SELECT eduos_state_association_staff_add($1,$2,$3,$4,$5) AS r", [v, p.id, b.displayName, b.email, b.titleId]) }), 201));
  app.post("/api/viewer/associations/:id/staff/:staffId/remove", requireSession, limiter, requireCsrf, viewer(parseRemoval, async (v, p, reason) => {
    await call("SELECT eduos_state_association_staff_remove($1,$2,$3,$4) AS r", [v, p.id, p.staffId, reason]);
    return done;
  }));
  app.post("/api/viewer/associations/:id/chairs", requireSession, limiter, requireCsrf, viewer(parseChair, async (v, p, b) =>
    ({ id: await call("SELECT eduos_state_association_chair_add($1,$2,$3,$4,$5) AS r", [v, p.id, b.staffId, b.sport, b.grouping]) }), 201));
  app.post("/api/viewer/associations/:id/chairs/:chairId/remove", requireSession, limiter, requireCsrf, viewer(none, async (v, p) => {
    await call("SELECT eduos_state_association_chair_remove($1,$2,$3) AS r", [v, p.id, p.chairId]);
    return done;
  }));
  app.get("/api/viewer/associations/:id/overseen-games", requireSession, limiter, viewer(() => null, async (v, p) =>
    (await call("SELECT eduos_state_association_overseen_games($1,$2) AS r", [v, p.id])) ?? []));

  // ---- Officials and admin groups: officials and playoff assignments (slice 3) ----
  const officials = (v, p) => call("SELECT eduos_state_association_officials($1,$2) AS r", [v, p.id]);
  const playoffGames = async (v, p) => (await call("SELECT eduos_state_association_playoff_games($1,$2) AS r", [v, p.id])) ?? [];
  // One signed association_official message for both districts of the game.
  const signChange = (p, officialName, role, change) => {
    const k = keys();
    if (!k) throw new HttpError(503, "exchange_signing_not_configured");
    const signed = signChallengeMessage({ format: CHALLENGE_FORMAT, kind: "association_official", gameRef: p.gameRef.toLowerCase(),
      associationId: p.id.toLowerCase(), sentAt: new Date().toISOString(), officialName, role, change }, k);
    if (!verifyChallengeMessage(signed, k.public, "association_official").ok) throw new HttpError(500, "message_check_failed");
    return signed;
  };
  app.get("/api/viewer/associations/:id/officials", requireSession, limiter, viewer(() => null, async (v, p) => (await officials(v, p)) ?? []));
  app.post("/api/viewer/associations/:id/officials", requireSession, limiter, requireCsrf, viewer(parseOfficial, async (v, p, b) =>
    ({ id: await call("SELECT eduos_state_association_official_add($1,$2,$3,$4,$5,$6,$7) AS r",
      [v, p.id, b.name, b.registrationRef, b.sports, b.certifiedFrom, b.certifiedTo]) }), 201));
  app.post("/api/viewer/associations/:id/officials/:officialId/retire", requireSession, limiter, requireCsrf, viewer(parseReason, async (v, p, reason) => {
    await call("SELECT eduos_state_association_official_retire($1,$2,$3,$4) AS r", [v, p.id, p.officialId, reason]);
    return done;
  }));
  app.get("/api/viewer/associations/:id/playoff-games", requireSession, limiter, viewer(() => null, playoffGames));
  app.post("/api/viewer/associations/:id/playoff-games/:gameRef/assignments", requireSession, limiter, requireCsrf, viewer(parseOfficialAssignment, async (v, p, b) => {
    const o = ((await officials(v, p)) ?? []).find(x => x.id === b.officialId);
    if (!o) throw new HttpError(404, "official_not_found");
    const signed = signChange(p, o.name, b.role, "assigned");
    return { id: await call("SELECT eduos_state_association_official_assign($1,$2,$3,$4,$5,$6) AS r", [v, p.id, p.gameRef, b.officialId, b.role, signed]) };
  }, 201));
  app.post("/api/viewer/associations/:id/playoff-games/:gameRef/assignments/:assignmentId/remove", requireSession, limiter, requireCsrf,
    viewer(parseReason, async (v, p, reason) => {
      const g = (await playoffGames(v, p)).find(x => x.gameRef === p.gameRef.toLowerCase());
      const a = g?.assignments.find(x => x.id === p.assignmentId.toLowerCase());
      if (!a) throw new HttpError(404, "assignment_not_found");
      const signed = signChange(p, a.name, a.role, "removed");
      await call("SELECT eduos_state_association_official_unassign($1,$2,$3,$4,$5,$6) AS r", [v, p.id, p.gameRef, p.assignmentId, reason, signed]);
      return done;
    }));
  // ---- Athletics and admin groups: sanctions (ATH-13 slice 1) -----------------
  // Slice 2: each sanction carries its appeals.
  const appealsOf = async (v, p) => (await call("SELECT eduos_state_association_appeals($1,$2) AS r", [v, p.id])) ?? [];
  const sanctions = async (v, p) => {
    const r = await call("SELECT eduos_state_association_sanctions($1,$2) AS r", [v, p.id]);
    if (!r) return r;
    const appeals = await appealsOf(v, p);
    return { ...r, sanctions: r.sanctions.map(s => ({ ...s, appeals: appeals.filter(a => a.sanctionId === s.id) })) };
  };
  const signAppeal = (a, p, change, note) => {
    const k = keys();
    if (!k) throw new HttpError(503, "exchange_signing_not_configured");
    const signed = signChallengeMessage(appealUpdateMessage({ ...a, associationId: p.id.toLowerCase() }, change, note), k);
    if (!verifyChallengeMessage(signed, k.public, "association_appeal_update").ok) throw new HttpError(500, "message_check_failed");
    return signed;
  };
  const signSanction = (body, change, note) => {
    const k = keys();
    if (!k) throw new HttpError(503, "exchange_signing_not_configured");
    const signed = signChallengeMessage(sanctionMessage(body, change, note), k);
    if (!verifyChallengeMessage(signed, k.public, "association_sanction").ok) throw new HttpError(500, "message_check_failed");
    return signed;
  };
  const amended = (s, terms, reason) => {
    const kept = Object.fromEntries(Object.entries(s).filter(([k]) => !TERM_KEYS.includes(k)));
    return signSanction({ ...kept, ...terms, version: s.version + 1 }, "amended", reason);
  };
  const current = async (v, p) => {
    const s = ((await sanctions(v, p))?.sanctions ?? []).find(x => x.id === p.sanctionId.toLowerCase());
    if (!s) throw new HttpError(404, "sanction_not_found");
    return s;
  };
  app.get("/api/viewer/associations/:id/sanctions", requireSession, limiter, viewer(() => null, async (v, p) =>
    (await sanctions(v, p)) ?? { associationName: null, members: [], sanctions: [] }));
  app.post("/api/viewer/associations/:id/sanctions", requireSession, limiter, requireCsrf, viewer(parseSanction, async (v, p, b) => {
    const read = await sanctions(v, p);
    const school = read?.members.find(m => m.districtId === b.districtId)?.schools.find(x => x.schoolRef === b.schoolRef);
    const team = b.teamRef ? school?.teams.find(t => t.teamRef === b.teamRef) : null;
    if (!school || (b.teamRef && !team)) throw new HttpError(404, "target_not_member");
    const id = randomUUID();
    const signed = signSanction({ sanctionRef: id, associationId: p.id.toLowerCase(), associationName: read.associationName, toDistrictId: b.districtId, version: 1,
      targetKind: b.targetKind, schoolRef: b.schoolRef, schoolName: school.name, teamRef: team?.teamRef, teamSport: team?.sport, teamLevel: team?.level,
      teamFrom: team?.from, teamTo: team?.to, coachName: b.coachName, sanctionKind: b.kind, fineStatus: b.kind === "fine" ? "unpaid" : null, ...b.terms }, "issued");
    return call("SELECT eduos_state_association_sanction_issue($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS r",
      [v, p.id, id, b.districtId, b.targetKind, b.schoolRef, b.teamRef, b.coachName, b.kind, b.terms, signed]);
  }, 201));
  app.post("/api/viewer/associations/:id/sanctions/:sanctionId/amend", requireSession, limiter, requireCsrf, viewer(parseAmend, async (v, p, b) => {
    const s = await current(v, p);
    if (!termsFit(s.sanctionKind, b.terms)) throw new HttpError(400, "invalid_terms");
    if (s.status !== "in_force") throw new HttpError(409, "not_in_force");
    const signed = amended(s, b.terms, b.reason);
    // An open appeal on this version is closed as superseded, with its own signed message.
    const open = s.appeals.find(a => a.status === "open" && a.version === s.version);
    return call("SELECT eduos_state_association_sanction_amend($1,$2,$3,$4,$5,$6,$7) AS r",
      [v, p.id, s.id, b.terms, b.reason, signed, open ? signAppeal(open, p, "superseded", null) : null]);
  }));
  for (const [path, change] of [["rescind", "rescinded"], ["close", "closed"]])
    app.post(`/api/viewer/associations/:id/sanctions/:sanctionId/${path}`, requireSession, limiter, requireCsrf, viewer(parseReason, async (v, p, reason) => {
      const s = await current(v, p);
      const signed = signSanction({ ...s }, change, reason);
      return call("SELECT eduos_state_association_sanction_change($1,$2,$3,$4,$5,$6) AS r", [v, p.id, s.id, change, reason, signed]);
    }));
  app.post("/api/viewer/associations/:id/sanctions/:sanctionId/fine", requireSession, limiter, requireCsrf, viewer(parseFineMark, async (v, p, b) => {
    const s = await current(v, p);
    const change = `fine_${b.mark}`;
    const signed = signSanction({ ...s, fineStatus: s.sanctionKind === "fine" ? b.mark : s.fineStatus }, change, b.reason);
    return call("SELECT eduos_state_association_sanction_change($1,$2,$3,$4,$5,$6) AS r", [v, p.id, s.id, change, b.reason, signed]);
  }));
  // ---- Appeals (ATH-13 slice 2): hearing date by the athletics and admin groups; decision by the admin group only ----
  const appeal = async (v, p) => {
    const a = (await appealsOf(v, p)).find(x => x.id === p.appealId.toLowerCase());
    if (!a) throw new HttpError(404, "appeal_not_found");
    return a;
  };
  app.post("/api/viewer/associations/:id/appeals/:appealId/hearing", requireSession, limiter, requireCsrf, viewer(parseHearing, async (v, p, hearingOn) => {
    const a = await appeal(v, p);
    return call("SELECT eduos_state_association_appeal_hearing($1,$2,$3,$4,$5) AS r", [v, p.id, a.id, hearingOn, signAppeal({ ...a, hearingOn }, p, "hearing_set", null)]);
  }));
  app.post("/api/viewer/associations/:id/appeals/:appealId/decide", requireSession, limiter, requireCsrf, viewer(parseDecision, async (v, p, b) => {
    const a = await appeal(v, p);
    if (a.status !== "open") throw new HttpError(409, a.status === "decided" ? "already_decided" : "appeal_not_open");
    // The definer refuses other groups and the issuer; answer them before signing anything.
    if (!a.canDecide) throw new HttpError(403, a.issuedByYou ? "issuer_cannot_decide" : "admin_group_required");
    const s = await current(v, { ...p, sanctionId: a.sanctionId });
    if (b.decision === "reduced" && !termsFit(s.sanctionKind, b.terms)) throw new HttpError(400, "invalid_terms");
    const sanction = b.decision === "reduced" ? amended(s, b.terms, b.reason) : b.decision === "overturned" ? signSanction({ ...s }, "rescinded", b.reason) : null;
    return call("SELECT eduos_state_association_appeal_decide($1,$2,$3,$4,$5,$6,$7,$8) AS r",
      [v, p.id, a.id, b.decision, b.reason, b.terms, signAppeal({ ...a, decision: b.decision }, p, "decided", b.reason), sanction]);
  }));
  app.get("/api/viewer/associations/:id/my-contact", requireSession, limiter, viewer(() => null, (v, p) =>
    call("SELECT eduos_state_association_my_contact($1,$2) AS r", [v, p.id])));
  app.post("/api/viewer/associations/:id/my-contact", requireSession, limiter, requireCsrf, viewer(parseContact, async (v, p, b) => {
    await call("SELECT eduos_state_association_set_my_contact($1,$2,$3,$4,$5,$6,$7) AS r", [v, p.id, b.showName, b.showEmail, b.showPhone, b.workEmail, b.workPhone]);
    return done;
  }));
}
