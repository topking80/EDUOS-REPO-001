// ATH-14 part B slice 1 (db/345) and slice 3 (db/346): open challenges and games between districts
// on this EduOS deployment, as a signed exchange.
//
// Superintendent (district office):
//   GET/PUT /api/district/athletic-exchange            setup: on or off, the state's model, retention, eligibility sharing
//   POST /api/athletics/cross-district-games/:id/approve
// The school's athletic director (the principal and superintendent read):
//   GET/POST /api/athletics/challenges                 this district's challenges; post one
//   POST /api/athletics/challenges/:id/withdraw        {reasonCode}
//   GET  /api/athletics/challenge-board                open challenges in other opted-in districts
//   POST /api/athletics/challenge-board/:id/accept     proposes a game on both sides; no contest
//   GET  /api/athletics/cross-district-games
//   POST /api/athletics/cross-district-games/:id/confirm | decline {reasonCode} | schedule {eventId, contestKind}
//   POST /api/athletics/cross-district-games/:id/roster  share this team's roster (name and eligible) for an agreed game
//   GET  /api/athletics/cross-district-games/:id/roster  the other team's roster, or {shared:false}
//   POST /api/athletics/cross-district-games/:id/score   the host school sends its district-verified result to the other district
//   GET  /api/athletics/cross-district-games/:id/score   the verified score the host sent, or {received:false}
//   GET  /api/athletics/cross-district-games/:id/oversight  the overseeing state association and the choices both districts link to
//   POST /api/athletics/cross-district-games/:id/oversight  {associationId, playoff} the host side marks a scheduled game state-overseen (playoff defaults to false)
//   GET  /api/athletics/cross-district-games/:id/association-officials  the officials the association assigned to this playoff game (name, role, assignedAt)
//   POST /api/athletics/cross-district-games/:id/send-association-roster  this team's roster to that association
//
// A challenge holds no student data. Every change that reaches the other
// district is a message signed with this deployment's exchange key and
// delivered by eduos_athletic_challenge_deliver, which checks that both
// districts are opted in at that moment.
//
// Slice 3 ("District decides"): another district sees an athlete only as
// {name, eligible}, only while the sending district's superintendent shares
// eligibility, and only its receiving school's athletic director reads it.
// Pending athletes (not enough records) are left out.
//
// State association slice 2 (db/356): the association overseeing a game gets
// each district's own roster, each athlete as {name, school, grade, eligible},
// only athletes whose guardian granted the district sports slip, never a reason.
// Slice 3 (db/359): the host marks whether the overseen game is a playoff game;
// on one, the association assigns the officials and both districts receive
// each change (name, role) as a signed association_official message.
import crypto from "node:crypto";
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";
import { validText } from "./association-membership-routes.js";
import { exchangeKeys } from "./federation/exchange.js";
import { CHALLENGE_FORMAT, signChallengeMessage, verifyChallengeMessage } from "./federation/challenge.js";
import { exchangeSecret } from "./exchange-routes.js";
import { contestErrorStatus, scheduleContest } from "./athletic-contest-routes.js";
import { evaluateTeam } from "./sports-eligibility.js";

export const STATE_MODELS = ["signed_exchange", "shared_table"];
export const GENDER_DIVISIONS = ["boys", "girls", "coed"];
export const HOME_AWAY = ["home", "away", "either"];
export const WITHDRAW_REASONS = ["schedule_filled", "team_unavailable", "posted_in_error", "other"];
export const DECLINE_REASONS = ["date_unavailable", "schedule_filled", "team_unavailable", "not_approved", "other"];
const CONTEST_KINDS = ["conference", "non_conference", "tournament", "scrimmage"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = v => typeof v === "string" && DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
  && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const PHONE = /^\+?[0-9 ().-]{7,30}$/;
const validPhone = v => typeof v === "string" && PHONE.test(v.trim()) && v.replace(/\D/g, "").length >= 7;
const supt = actor => actor.role === "superintendent" && !actor.schoolId;

const errorStatus = {
  ...contestErrorStatus,
  challenge_registration_not_found: 404, challenge_registration_ineligible: 400, challenge_window_outside_season: 400,
  challenge_not_open: 409, challenge_immutable: 409, game_registration_ineligible: 400, game_start_past: 400,
  game_not_proposed: 409, game_not_agreed: 409, game_contest_mismatch: 400, game_immutable: 409, roster_two_fields: 500,
};
const deliverStatus = { game_not_found: 404, exchange_not_enabled: 409, challenge_not_open: 409, game_outside_window: 400,
  game_host_mismatch: 400, game_registration_ineligible: 400, already_delivered: 409, game_not_proposed: 409, message_mismatch: 409,
  game_not_agreed: 409, eligibility_sharing_off: 409, host_only: 403, not_scheduled: 409, not_linked: 409, already_overseen: 409,
  game_over: 409, not_overseen: 409 };

// ---- Input (checked before any database call) ------------------------------
export function parseSettings(b) {
  if (!keysOnly(b, ["enabled", "stateModel", "closedRetentionDays", "stateRuleReference", "shareEligibility"]) || typeof b.enabled !== "boolean"
      || (b.shareEligibility != null && typeof b.shareEligibility !== "boolean") || !STATE_MODELS.includes(b.stateModel) || !Number.isInteger(b.closedRetentionDays) || b.closedRetentionDays < 1 || b.closedRetentionDays > 36500
      || (b.stateRuleReference != null && !validText(b.stateRuleReference, 200))) throw new HttpError(400, "invalid_exchange_settings");
  if (b.enabled && b.stateModel !== "signed_exchange") throw new HttpError(400, "shared_table_not_built");
  // Left out means off: sharing is never kept on by omission.
  return { enabled: b.enabled, stateModel: b.stateModel, closedRetentionDays: b.closedRetentionDays,
    stateRuleReference: b.stateRuleReference == null ? null : b.stateRuleReference.trim(), shareEligibility: b.shareEligibility === true };
}

const parseContact = b => {
  if (typeof b.shareEmail !== "boolean" || (b.phone != null && !validPhone(b.phone))) throw new HttpError(400, "invalid_contact");
  if (!b.shareEmail && b.phone == null) throw new HttpError(400, "contact_required");
  return { shareEmail: b.shareEmail, phone: b.phone == null ? null : b.phone.trim() };
};

export function parseChallenge(b) {
  if (!keysOnly(b, ["registrationId", "genderDivision", "windowFrom", "windowTo", "homeAway", "note", "shareEmail", "phone"])
      || !validId(b.registrationId) || !GENDER_DIVISIONS.includes(b.genderDivision) || !validDay(b.windowFrom) || !validDay(b.windowTo)
      || b.windowTo < b.windowFrom || !HOME_AWAY.includes(b.homeAway) || (b.note != null && !validText(b.note, 500))) {
    throw new HttpError(400, "invalid_challenge");
  }
  if ((Date.parse(b.windowTo) - Date.parse(b.windowFrom)) / 86_400_000 > 366) throw new HttpError(400, "invalid_challenge");
  return { registrationId: b.registrationId, genderDivision: b.genderDivision, windowFrom: b.windowFrom, windowTo: b.windowTo,
    homeAway: b.homeAway, note: b.note == null ? null : b.note.trim(), ...parseContact(b) };
}

export function parseAcceptance(b) {
  if (!keysOnly(b, ["registrationId", "startsAt", "weHost", "shareEmail", "phone"]) || !validId(b.registrationId)
      || typeof b.startsAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(b.startsAt)
      || Number.isNaN(Date.parse(b.startsAt)) || (b.weHost != null && typeof b.weHost !== "boolean")) throw new HttpError(400, "invalid_acceptance");
  // Whole minutes, so the signed time and the stored one read the same.
  const at = new Date(Math.floor(Date.parse(b.startsAt) / 60_000) * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  return { registrationId: b.registrationId, startsAt: at, weHost: b.weHost ?? null, ...parseContact(b) };
}

export const parseReason = list => b => {
  if (!keysOnly(b, ["reasonCode"]) || !list.includes(b.reasonCode)) throw new HttpError(400, "reason_code_required", { reasonCodes: list });
  return b.reasonCode;
};

export function parseSchedule(b) {
  if (!keysOnly(b, ["eventId", "contestKind"]) || !validId(b.eventId) || !CONTEST_KINDS.includes(b.contestKind)) throw new HttpError(400, "invalid_schedule");
  return { eventId: b.eventId, contestKind: b.contestKind };
}

export function parseOversight(b) {
  if (!keysOnly(b, ["associationId", "playoff"]) || !validId(b.associationId) || (b.playoff !== undefined && typeof b.playoff !== "boolean")) {
    throw new HttpError(400, "invalid_oversight");
  }
  // Left out means not a playoff game, so slice 2 callers keep working.
  return { associationId: b.associationId, playoff: b.playoff === true };
}

const none = () => null;

// ---- Output -------------------------------------------------------------------
// today is the district's own day (the board uses the same one).
const TODAY = "to_char(eduos_district_today(eduos_ctx_district()),'YYYY-MM-DD') AS today";
const challengeOut = c => ({
  id: c.id, schoolId: c.school_id, schoolName: c.school_name, activityId: c.activity_id, sport: c.sport, registrationId: c.registration_id,
  level: c.level, associationRef: c.association_ref, genderDivision: c.gender_division, groupingName: c.grouping_name,
  windowFrom: c.window_from, windowTo: c.window_to, homeAway: c.home_away, note: c.note, contact: c.contact,
  status: c.status === "open" && c.window_to < c.today ? "expired" : c.status, reasonCode: c.reason_code,
  postedAt: c.posted_at, closedAt: c.closed_at, sha256: c.sha256,
});
// The board's fields, and nothing else: no student data, no internal ids but the challenge's and its district's.
export const BOARD_FIELDS = ["id", "districtId", "districtName", "schoolName", "sport", "level", "associationRef", "genderDivision",
  "groupingName", "windowFrom", "windowTo", "homeAway", "note", "contact", "postedAt"];
const boardOut = b => ({
  id: b.id, districtId: b.district_id, districtName: b.district_name, schoolName: b.school_name, sport: b.sport, level: b.level,
  associationRef: b.association_ref, genderDivision: b.gender_division, groupingName: b.grouping_name, windowFrom: b.window_from,
  windowTo: b.window_to, homeAway: b.home_away, note: b.note, contact: b.contact, postedAt: b.posted_at,
});
const gameOut = g => ({
  id: g.id, schoolId: g.school_id, schoolName: g.school_name, sport: g.sport, activityId: g.activity_id, registrationId: g.registration_id,
  level: g.level, posted: g.challenge_id !== null, otherDistrictName: g.other_district_name, otherSchoolName: g.other_school_name,
  otherContact: g.other_contact, ownContact: g.own_contact, isHost: g.is_host, proposedStartsAt: g.proposed_starts_at, status: g.status,
  reasonCode: g.reason_code, confirmedAt: g.own_confirmed_at, otherConfirmedAt: g.other_confirmed_at, approvedAt: g.own_approved_at,
  otherApprovedAt: g.other_approved_at, contestId: g.contest_id, createdAt: g.created_at,
});
const GAMES = `SELECT g.*, s.name AS school_name, a.title AS sport, a.id AS activity_id, r.level, d.name AS other_district_name
  FROM athletic_cross_district_games g JOIN schools s ON s.id = g.school_id
  JOIN athletic_team_registrations r ON r.id = g.registration_id
  JOIN school_activities a ON a.id = r.activity_id JOIN districts d ON d.id = g.other_district_id`;

export function registerAthleticChallengeRoutes(app, { keys = () => exchangeKeys(exchangeSecret()) } = {}) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `ach:${req.actor.userId}` });
  const run = (parse, handle, status = 200) => async (req, res, next) => {
    try {
      if (!req.actor.districtId) throw new HttpError(403, "district_membership_required");
      if (req.params.id !== undefined && !validId(req.params.id)) throw new HttpError(400, "invalid_id");
      const input = parse(req.body ?? {});
      const data = await withTenantTransaction(req.actor, c => handle(c, req, input));
      res.setHeader("Cache-Control", "no-store");
      res.status(status).json({ data });
    } catch (e) {
      sendError(res, next, Object.hasOwn(errorStatus, e.constraint) ? new HttpError(errorStatus[e.constraint], e.constraint) : e);
    }
  };
  const director = async (c, actor) => Boolean(actor.schoolId) && (await one(c, "SELECT eduos_is_athletic_director($1) AS ok", [actor.schoolId])).ok;
  const reader = async (c, actor) => supt(actor) || (actor.role === "principal" && Boolean(actor.schoolId)) || director(c, actor);
  const enabled = async c => Boolean((await one(c, "SELECT enabled FROM athletic_exchange_settings WHERE district_id = eduos_ctx_district()"))?.enabled);
  const signer = () => { const k = keys(); if (!k) throw new HttpError(503, "exchange_signing_not_configured"); return k; };
  const needDirector = async (c, actor) => { if (!await director(c, actor)) throw new HttpError(403, "athletic_director_only"); };
  const contactOf = async (c, req, input) => {
    const out = {};
    if (input.shareEmail) {
      const me = await one(c, "SELECT email FROM users WHERE id = $1", [req.actor.userId]);
      if (!me?.email) throw new HttpError(400, "no_work_email");
      out.email = me.email;
    }
    if (input.phone) out.phone = input.phone;
    return out;
  };
  // Sign, check and deliver one message about the caller's own game row.
  const deliver = async (c, req, game, kind, extra) => {
    const k = signer();
    const signed = signChallengeMessage({ format: CHALLENGE_FORMAT, kind, gameRef: game.game_ref, challengeRef: game.challenge_ref,
      fromDistrictId: req.actor.districtId, toDistrictId: game.other_district_id, sentAt: new Date().toISOString(), ...extra }, k);
    const v = verifyChallengeMessage(signed, k.public, kind);
    if (!v.ok) throw new HttpError(500, "message_check_failed");
    const out = (await one(c, "SELECT eduos_athletic_challenge_deliver($1,$2,$3,$4,$5) AS out", [kind, game.id, signed, v.sha256, v.fingerprint])).out;
    if (out.error) throw new HttpError(deliverStatus[out.error] || 409, out.error);
    return v.sha256;
  };
  const ownGame = async (c, id) => {
    const g = await one(c, "SELECT * FROM athletic_cross_district_games WHERE id = $1", [id]);
    if (!g) throw new HttpError(404, "game_not_found");
    if (g.status !== "proposed") throw new HttpError(409, "game_not_proposed");
    return g;
  };

  // ---- District setup ---------------------------------------------------------
  app.get("/api/district/athletic-exchange", requireSession, limiter, run(none, async (c, req) => {
    if (!supt(req.actor)) throw new HttpError(403, "district_superintendent_only");
    const s = await one(c, "SELECT * FROM athletic_exchange_settings WHERE district_id = eduos_ctx_district()");
    const k = keys();
    return { configured: Boolean(s), enabled: Boolean(s?.enabled), stateModel: s?.state_model ?? null, closedRetentionDays: s?.closed_retention_days ?? null,
      stateRuleReference: s?.state_rule_reference ?? null, shareEligibility: Boolean(s?.share_eligibility), changedAt: s?.changed_at ?? null, signingReady: Boolean(k), keyFingerprint: k?.fingerprint ?? null,
      stateModels: STATE_MODELS };
  }));
  app.put("/api/district/athletic-exchange", requireSession, limiter, requireCsrf, run(parseSettings, async (c, req, v) => {
    if (!supt(req.actor)) throw new HttpError(403, "district_superintendent_only");
    const args = [req.actor.districtId, v.enabled, v.stateModel, v.closedRetentionDays, v.stateRuleReference, req.actor.userId, v.shareEligibility];
    const updated = await one(c, `UPDATE athletic_exchange_settings SET enabled=$2, state_model=$3, closed_retention_days=$4, state_rule_reference=$5,
      changed_by=$6, share_eligibility=$7, changed_at=now() WHERE district_id=$1 RETURNING district_id`, args);
    if (!updated) await c.query(`INSERT INTO athletic_exchange_settings(district_id, enabled, state_model, closed_retention_days, state_rule_reference, changed_by,
      share_eligibility) VALUES ($1,$2,$3,$4,$5,$6,$7)`, args);
    // Not sharing now: the rosters already sent are removed from the other districts.
    const removed = v.enabled && v.shareEligibility ? 0 : (await one(c, "SELECT eduos_athletic_roster_withdraw_all() AS n")).n;
    await audit(c, req, v.enabled ? "exchange_on" : "exchange_off", "athletic_exchange_settings", req.actor.districtId,
      `model=${v.stateModel};retention_days=${v.closedRetentionDays};share_eligibility=${v.shareEligibility};rosters_removed=${removed}`);
    return v;
  }));

  // ---- This district's challenges ---------------------------------------------
  app.get("/api/athletics/challenges", requireSession, limiter, run(none, async (c, req) => {
    if (!await reader(c, req.actor)) throw new HttpError(403, "challenge_read_forbidden");
    const list = await rows(c, `SELECT *, ${TODAY} FROM athletic_challenges ORDER BY posted_at DESC, id LIMIT 200`);
    return { enabled: await enabled(c), signingReady: Boolean(keys()), director: await director(c, req.actor), challenges: list.map(challengeOut) };
  }));

  app.post("/api/athletics/challenges", requireSession, limiter, requireCsrf, run(parseChallenge, async (c, req, v) => {
    await needDirector(c, req.actor);
    const k = signer();
    if (!await enabled(c)) throw new HttpError(409, "exchange_not_enabled");
    const r = await one(c, `SELECT r.*, a.title AS sport, s.name AS school_name, d.name AS district_name,
        (SELECT g.name FROM school_competition_placements p JOIN athletic_competition_groupings g ON g.id = p.grouping_id
          WHERE p.id = r.placement_id AND p.district_id = r.district_id) AS grouping_name
      FROM athletic_team_registrations r JOIN school_activities a ON a.id = r.activity_id
      JOIN schools s ON s.id = r.school_id JOIN districts d ON d.id = r.district_id
      WHERE r.id = $1 AND r.school_id = $2`, [v.registrationId, req.actor.schoolId]);
    if (!r) throw new HttpError(404, "challenge_registration_not_found");
    if (r.status !== "approved") throw new HttpError(400, "challenge_registration_ineligible");
    const id = crypto.randomUUID(), contact = await contactOf(c, req, v), postedAt = new Date().toISOString();
    const body = { format: CHALLENGE_FORMAT, kind: "challenge", challengeId: id, districtId: req.actor.districtId, districtName: r.district_name,
      schoolName: r.school_name, sport: r.sport, level: r.level, associationRef: r.association_ref, genderDivision: v.genderDivision,
      windowFrom: v.windowFrom, windowTo: v.windowTo, homeAway: v.homeAway, contact, postedAt,
      ...(r.grouping_name ? { groupingName: r.grouping_name } : {}), ...(v.note ? { note: v.note } : {}) };
    const signed = signChallengeMessage(body, k);
    const x = await one(c, `INSERT INTO athletic_challenges(id, district_id, school_id, activity_id, registration_id, school_name, sport, level, association_ref,
        gender_division, grouping_name, window_from, window_to, home_away, note, contact, posted_by, envelope, sha256)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING *, ${TODAY}`,
    [id, req.actor.districtId, req.actor.schoolId, r.activity_id, r.id, r.school_name, r.sport, r.level, r.association_ref, v.genderDivision, r.grouping_name,
      v.windowFrom, v.windowTo, v.homeAway, v.note, contact, req.actor.userId, signed, signed.signature.sha256]);
    await audit(c, req, "post", "athletic_challenge", id, `level=${r.level};window=${v.windowFrom}..${v.windowTo};sha256=${signed.signature.sha256}`);
    return challengeOut(x);
  }, 201));

  app.post("/api/athletics/challenges/:id/withdraw", requireSession, limiter, requireCsrf, run(parseReason(WITHDRAW_REASONS), async (c, req, reasonCode) => {
    await needDirector(c, req.actor);
    if (!await enabled(c)) throw new HttpError(409, "exchange_not_enabled");
    const x = await one(c, "SELECT * FROM athletic_challenges WHERE id = $1 AND school_id = $2", [req.params.id, req.actor.schoolId]);
    if (!x) throw new HttpError(404, "challenge_not_found");
    if (x.status !== "open") throw new HttpError(409, "challenge_not_open");
    const w = await one(c, `UPDATE athletic_challenges SET status='withdrawn', reason_code=$2, closed_by=$3 WHERE id=$1 AND status='open' RETURNING *`,
      [x.id, reasonCode, req.actor.userId]);
    if (!w) throw new HttpError(409, "challenge_not_open");
    await audit(c, req, "withdraw", "athletic_challenge", w.id, `reason=${reasonCode}`);
    return { id: w.id, status: w.status, reasonCode: w.reason_code, closedAt: w.closed_at };
  }));

  // ---- The board: other districts' open challenges -----------------------------
  app.get("/api/athletics/challenge-board", requireSession, limiter, run(none, async (c, req) => {
    await needDirector(c, req.actor);
    // The definer also answers only an athletic director in an opted-in district.
    return { enabled: await enabled(c), challenges: (await rows(c, "SELECT * FROM eduos_athletic_challenge_board()")).map(boardOut) };
  }));

  app.post("/api/athletics/challenge-board/:id/accept", requireSession, limiter, requireCsrf, run(parseAcceptance, async (c, req, v) => {
    await needDirector(c, req.actor);
    signer();
    if (!await enabled(c)) throw new HttpError(409, "exchange_not_enabled");
    const b = await one(c, "SELECT * FROM eduos_athletic_challenge_board() WHERE id = $1", [req.params.id]);
    if (!b) throw new HttpError(404, "challenge_not_found");
    const weHost = b.home_away === "home" ? false : b.home_away === "away" ? true : v.weHost;
    if (weHost === null) throw new HttpError(400, "host_required");
    if (b.home_away !== "either" && v.weHost !== null && v.weHost !== weHost) throw new HttpError(400, "game_host_mismatch");
    const mine = await one(c, "SELECT r.*, s.name AS school_name FROM athletic_team_registrations r JOIN schools s ON s.id = r.school_id WHERE r.id = $1 AND r.school_id = $2",
      [v.registrationId, req.actor.schoolId]);
    if (!mine) throw new HttpError(404, "game_registration_not_found");
    if (mine.status !== "approved" || mine.level !== b.level) throw new HttpError(400, "game_registration_ineligible");
    const contact = await contactOf(c, req, v), gameRef = crypto.randomUUID();
    const game = await one(c, `INSERT INTO athletic_cross_district_games(district_id, school_id, challenge_ref, game_ref, other_district_id,
        other_school_name, other_contact, own_contact, is_host, proposed_starts_at, registration_id, own_confirmed_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [req.actor.districtId, req.actor.schoolId, b.id, gameRef, b.district_id, b.school_name.slice(0, 120), b.contact, contact, weHost, v.startsAt,
      mine.id, req.actor.userId]);
    const sha = await deliver(c, req, game, "acceptance", { fromSchoolName: mine.school_name, startsAt: v.startsAt, senderHosts: weHost, contact });
    await audit(c, req, "accept", "athletic_cross_district_game", game.id, `challenge=${b.id};to=${b.district_id};sha256=${sha}`);
    return { id: game.id, status: game.status, proposedStartsAt: v.startsAt, isHost: weHost };
  }, 201));

  // ---- Games with other districts ---------------------------------------------
  app.get("/api/athletics/cross-district-games", requireSession, limiter, run(none, async (c, req) => {
    if (!await reader(c, req.actor)) throw new HttpError(403, "game_read_forbidden");
    return (await rows(c, `${GAMES} ORDER BY g.proposed_starts_at, g.id LIMIT 200`)).map(gameOut);
  }));

  app.post("/api/athletics/cross-district-games/:id/confirm", requireSession, limiter, requireCsrf, run(b => { if (!keysOnly(b, [])) throw new HttpError(400, "invalid_body"); return null; },
    async (c, req) => {
      await needDirector(c, req.actor);
      const g = await ownGame(c, req.params.id);
      if (g.own_confirmed_at) throw new HttpError(409, "already_confirmed");
      const u = await one(c, "UPDATE athletic_cross_district_games SET own_confirmed_by=$2 WHERE id=$1 AND own_confirmed_by IS NULL RETURNING *", [g.id, req.actor.userId]);
      if (!u) throw new HttpError(404, "game_not_found");
      const sha = await deliver(c, req, u, "decision", { decision: "confirm" });
      await audit(c, req, "confirm", "athletic_cross_district_game", g.id, `sha256=${sha}`);
      return { id: g.id, confirmedAt: u.own_confirmed_at };
    }));

  app.post("/api/athletics/cross-district-games/:id/decline", requireSession, limiter, requireCsrf, run(parseReason(DECLINE_REASONS), async (c, req, reasonCode) => {
    await needDirector(c, req.actor);
    const g = await ownGame(c, req.params.id);
    const u = await one(c, "UPDATE athletic_cross_district_games SET status='declined', reason_code=$2, closed_by=$3 WHERE id=$1 AND status='proposed' RETURNING *",
      [g.id, reasonCode, req.actor.userId]);
    if (!u) throw new HttpError(404, "game_not_found");
    const sha = await deliver(c, req, u, "decision", { decision: "decline", reasonCode });
    await audit(c, req, "decline", "athletic_cross_district_game", g.id, `reason=${reasonCode};sha256=${sha}`);
    return { id: g.id, status: u.status, reasonCode };
  }));

  app.post("/api/athletics/cross-district-games/:id/approve", requireSession, limiter, requireCsrf, run(b => { if (!keysOnly(b, [])) throw new HttpError(400, "invalid_body"); return null; },
    async (c, req) => {
      if (!supt(req.actor)) throw new HttpError(403, "district_superintendent_only");
      const g = await ownGame(c, req.params.id);
      if (g.own_approved_at) throw new HttpError(409, "already_approved");
      const u = await one(c, "UPDATE athletic_cross_district_games SET own_approved_by=$2 WHERE id=$1 AND own_approved_by IS NULL RETURNING *", [g.id, req.actor.userId]);
      if (!u) throw new HttpError(404, "game_not_found");
      const sha = await deliver(c, req, u, "district_approval", {});
      await audit(c, req, "approve", "athletic_cross_district_game", g.id, `sha256=${sha}`);
      return { id: g.id, approvedAt: u.own_approved_at };
    }));

  app.post("/api/athletics/cross-district-games/:id/schedule", requireSession, limiter, requireCsrf, run(parseSchedule, async (c, req, v) => {
    await needDirector(c, req.actor);
    const g = await ownGame(c, req.params.id);
    if ([g.own_confirmed_at, g.other_confirmed_at, g.own_approved_at, g.other_approved_at].some(x => x === null)) throw new HttpError(409, "game_not_agreed");
    // The side's own ATH-10 contest, through ATH-10's own checks and triggers.
    const contest = await scheduleContest(c, req, { eventId: v.eventId, hostRegistrationId: g.registration_id, opponentName: g.other_school_name, contestKind: v.contestKind });
    const u = await one(c, "UPDATE athletic_cross_district_games SET status='scheduled', contest_id=$2, closed_by=$3 WHERE id=$1 AND status='proposed' RETURNING *",
      [g.id, contest.id, req.actor.userId]);
    if (!u) throw new HttpError(409, "game_not_proposed");
    await audit(c, req, "schedule", "athletic_cross_district_game", g.id, `contest=${contest.id}`);
    return { id: g.id, status: u.status, contestId: contest.id };
  }));

  // ---- Rosters: name and eligible only (slice 3) ---------------------------------
  const agreed = g => g.status !== "declined" && [g.own_confirmed_at, g.other_confirmed_at, g.own_approved_at, g.other_approved_at].every(x => x !== null);
  const directorsGame = async (c, req) => {
    await needDirector(c, req.actor);
    const g = await one(c, "SELECT g.*, r.activity_id FROM athletic_cross_district_games g JOIN athletic_team_registrations r ON r.id = g.registration_id WHERE g.id = $1 AND g.school_id = $2",
      [req.params.id, req.actor.schoolId]);
    if (!g) throw new HttpError(404, "game_not_found");
    return g;
  };
  const sharing = async c => Boolean((await one(c, "SELECT enabled AND share_eligibility AS on FROM athletic_exchange_settings WHERE district_id = eduos_ctx_district()"))?.on);

  app.post("/api/athletics/cross-district-games/:id/roster", requireSession, limiter, requireCsrf, run(b => { if (!keysOnly(b, [])) throw new HttpError(400, "invalid_body"); return null; },
    async (c, req) => {
      const g = await directorsGame(c, req);
      const k = signer();
      if (!agreed(g)) throw new HttpError(409, "game_not_agreed");
      if (!await sharing(c)) throw new HttpError(409, "eligibility_sharing_off");
      // The same inputs and rules as the home view (GET /api/activities/:id/eligibility); pending is left out.
      const team = evaluateTeam((await one(c, "SELECT eduos_sports_eligibility_inputs($1) AS j", [g.activity_id])).j);
      const athletes = team.students.filter(st => st.status === "eligible" || st.status === "not_eligible")
        .map(st => ({ name: st.name, eligible: st.status === "eligible" })).sort((a, b) => a.name.localeCompare(b.name));
      const at = new Date().toISOString();
      const signed = signChallengeMessage({ format: CHALLENGE_FORMAT, kind: "eligibility_roster", gameRef: g.game_ref, challengeRef: g.challenge_ref,
        fromDistrictId: req.actor.districtId, toDistrictId: g.other_district_id, sentAt: at, asOf: at, athletes }, k);
      const v = verifyChallengeMessage(signed, k.public, "eligibility_roster");
      if (!v.ok) throw new HttpError(500, "message_check_failed");
      const out = (await one(c, "SELECT eduos_athletic_roster_deliver($1,$2,$3) AS out", [g.id, signed, v.sha256])).out;
      if (out.error) throw new HttpError(deliverStatus[out.error] || 409, out.error);
      await audit(c, req, "share_roster", "athletic_cross_district_game", g.id, `to=${g.other_district_id};athletes=${athletes.length};sha256=${v.sha256}`);
      return { asOf: at, athletes: athletes.length };
    }, 201));

  app.get("/api/athletics/cross-district-games/:id/roster", requireSession, limiter, run(none, async (c, req) => {
    const g = await directorsGame(c, req);
    const canShare = agreed(g) && await sharing(c);
    const r = await one(c, "SELECT as_of, athletes FROM athletic_cross_district_rosters WHERE game_id = $1", [g.id]);
    if (!r || g.status === "declined" || !(await one(c, "SELECT eduos_athletic_eligibility_shared($1) AS ok", [g.other_district_id])).ok) {
      return { shared: false, canShare };
    }
    // Rebuilt from the two allowed keys, whatever is stored.
    return { shared: true, canShare, asOf: r.as_of, athletes: r.athletes.map(a => ({ name: a.name, eligible: a.eligible === true })) };
  }));

  // ---- State-overseen games and the association roster (state association slice 2) ----
  const answer = out => { if (out.error) throw new HttpError(deliverStatus[out.error] || 409, out.error); return out; };
  const emptyBody = b => { if (!keysOnly(b, [])) throw new HttpError(400, "invalid_body"); return null; };

  // ---- The verified score (slice 2): two team numbers and an outcome, never a student ----
  const gameRead = async (c, id) => {
    const g = await one(c, "SELECT * FROM athletic_cross_district_games WHERE id = $1", [id]);
    if (!g) throw new HttpError(404, "game_not_found");
    return g;
  };
  app.post("/api/athletics/cross-district-games/:id/score", requireSession, limiter, requireCsrf, run(emptyBody, async (c, req) => {
    const g = await directorsGame(c, req);
    const k = signer();
    if (!g.is_host) throw new HttpError(403, "host_only");
    if (g.status !== "scheduled") throw new HttpError(409, "not_scheduled");
    // The contest's current result, only once the host's superintendent verified it (ATH-10).
    const r = await one(c, "SELECT home_score, away_score, outcome FROM athletic_contest_results WHERE contest_id = $1 AND status = 'verified'", [g.contest_id]);
    if (!r) throw new HttpError(409, "result_not_verified");
    const signed = signChallengeMessage({ format: CHALLENGE_FORMAT, kind: "game_score", gameRef: g.game_ref, challengeRef: g.challenge_ref,
      fromDistrictId: req.actor.districtId, toDistrictId: g.other_district_id, sentAt: new Date().toISOString(),
      homeScore: r.home_score, awayScore: r.away_score, outcome: r.outcome }, k);
    const v = verifyChallengeMessage(signed, k.public, "game_score");
    if (!v.ok) throw new HttpError(500, "message_check_failed");
    answer((await one(c, "SELECT eduos_athletic_score_deliver($1,$2,$3) AS out", [g.id, signed, v.sha256])).out);
    await audit(c, req, "send_score", "athletic_cross_district_game", g.id, `to=${g.other_district_id};outcome=${r.outcome};sha256=${v.sha256}`);
    return { homeScore: r.home_score, awayScore: r.away_score, outcome: r.outcome };
  }, 201));

  app.get("/api/athletics/cross-district-games/:id/score", requireSession, limiter, run(none, async (c, req) => {
    const g = await gameRead(c, req.params.id);
    const r = await one(c, "SELECT home_score, away_score, outcome, sent_at FROM athletic_cross_district_scores WHERE game_id = $1", [g.id]);
    // Rebuilt from the stored numbers, whatever else the row holds.
    return r ? { received: true, homeScore: r.home_score, awayScore: r.away_score, outcome: r.outcome, sentAt: r.sent_at } : { received: false };
  }));

  app.get("/api/athletics/cross-district-games/:id/oversight", requireSession, limiter, run(none, async (c, req) => {
    await needDirector(c, req.actor);
    return answer((await one(c, "SELECT eduos_athletic_association_oversight($1) AS out", [req.params.id])).out);
  }));

  app.post("/api/athletics/cross-district-games/:id/oversight", requireSession, limiter, requireCsrf, run(parseOversight, async (c, req, v) => {
    await needDirector(c, req.actor);
    const out = answer((await one(c, "SELECT eduos_athletic_association_oversee($1,$2,$3) AS out", [req.params.id, v.associationId, v.playoff])).out);
    await audit(c, req, "association_oversight", "athletic_cross_district_game", req.params.id, `association=${v.associationId};playoff=${v.playoff}`);
    return { overseenBy: out.overseenBy, playoff: out.playoff };
  }));

  // State association slice 3: the officials the association assigned to a playoff game it oversees, as this district received them.
  app.get("/api/athletics/cross-district-games/:id/association-officials", requireSession, limiter, run(none, async (c, req) => {
    if (!await reader(c, req.actor)) throw new HttpError(403, "game_read_forbidden");
    return answer((await one(c, "SELECT eduos_athletic_association_officials($1) AS out", [req.params.id])).out).officials;
  }));

  app.post("/api/athletics/cross-district-games/:id/send-association-roster", requireSession, limiter, requireCsrf, run(emptyBody, async (c, req) => {
    const g = await directorsGame(c, req);
    const k = signer();
    const granted = answer((await one(c, "SELECT eduos_athletic_association_roster_athletes($1) AS out", [g.id])).out);
    const ids = new Map(granted.athletes.map(a => [a.studentId, a]));
    // The same rules as the home view; pending athletes and those without a granted slip are left out. Never a reason.
    const team = evaluateTeam((await one(c, "SELECT eduos_sports_eligibility_inputs($1) AS j", [g.activity_id])).j);
    const athletes = team.students.filter(st => ids.has(st.studentId) && (st.status === "eligible" || st.status === "not_eligible"))
      .map(st => { const a = ids.get(st.studentId); return { name: a.name, school: a.school, grade: a.grade?.trim() || null, eligible: st.status === "eligible" }; })
      .sort((a, b) => a.name.localeCompare(b.name));
    const signed = signChallengeMessage({ format: CHALLENGE_FORMAT, kind: "association_roster", gameRef: g.game_ref, fromDistrictId: req.actor.districtId,
      associationId: granted.associationId, sentAt: new Date().toISOString(), school: granted.school, athletes }, k);
    const v = verifyChallengeMessage(signed, k.public, "association_roster");
    if (!v.ok) throw new HttpError(500, "message_check_failed");
    const out = answer((await one(c, "SELECT eduos_athletic_association_roster_deliver($1,$2,$3) AS out", [g.id, signed, v.sha256])).out);
    await audit(c, req, "send_association_roster", "athletic_cross_district_game", g.id,
      `association=${granted.associationId};athletes=${out.sent};sha256=${v.sha256}`);
    return { sent: out.sent };
  }));
}
