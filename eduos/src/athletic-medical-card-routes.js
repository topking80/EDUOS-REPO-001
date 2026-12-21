// ATH-14 part C (db/349): medical action cards for traveling teams. For an
// agreed game between two districts, the traveling school's nurse or athletic
// trainer sends the HO-02 action card of athletes whose guardian signed the
// district sports slip (db/348). Only the host school's athletic director and
// the trainer that director assigns to the game read them.
//
// The traveling school's nurse or athletic trainer:
//   GET  /api/athletics/medical-cards/games                        games to send for (and, for a host trainer, games assigned to read)
//   GET  /api/athletics/cross-district-games/:id/medical-cards/athletes   the team: slip signed, shared cards, sent (names and counts; logged)
//   POST /api/athletics/cross-district-games/:id/medical-cards     {studentIds}: sign and send each athlete's shared cards
// The host school's athletic director or the game's assigned trainer:
//   GET  /api/athletics/cross-district-games/:id/medical-cards     the cards received (logged)
//   POST /api/athletics/medical-cards/:id/treated                  the athlete was treated: kept until the home nurse updates the log
// The host school's athletic director:
//   GET/PUT /api/athletics/cross-district-games/:id/trainer        {trainerId | null}
// An athletic trainer at its own school (db/353):
//   GET  /api/athletics/medical-cards/home                         its school's athletes' shared action cards (logged)
// The traveling school's nurse:
//   GET  /api/athletics/medical-cards/follow-ups                   treated athletes waiting for a log update (logged)
//   POST /api/athletics/medical-cards/:id/log-updated              deletes the card on both sides
//
// Every check also happens in the definers; the routes check the input first.
// Nothing here compares states: games may cross state lines.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";
import { exchangeKeys } from "./federation/exchange.js";
import { CHALLENGE_FORMAT, signChallengeMessage, verifyChallengeMessage } from "./federation/challenge.js";
import { exchangeSecret } from "./exchange-routes.js";

const REFUSALS = { game_not_found: 404, game_not_agreed: 409, exchange_not_enabled: 409, game_over: 409, not_on_team: 400, slip_not_signed: 409,
  no_shared_card: 409, card_treated: 409, message_mismatch: 409 };

export function parseSend(b) {
  if (!keysOnly(b, ["studentIds"]) || !Array.isArray(b.studentIds) || b.studentIds.length < 1 || b.studentIds.length > 100
      || !b.studentIds.every(validId) || new Set(b.studentIds).size !== b.studentIds.length) throw new HttpError(400, "invalid_medical_card_request");
  return b.studentIds;
}
export function parseTrainer(b) {
  if (!keysOnly(b, ["trainerId"]) || !(b.trainerId === null || validId(b.trainerId))) throw new HttpError(400, "invalid_trainer");
  return b.trainerId;
}
const none = b => { if (!keysOnly(b, [])) throw new HttpError(400, "invalid_body"); return null; };

/** A received card, rebuilt from its allowed fields only. */
export const cardOut = c => ({ id: c.id, athleteName: c.athlete_name, conditionName: c.condition_name, whatToDo: c.what_to_do,
  medicineLocation: c.medicine_location, whoToCall: c.who_to_call, receivedAt: c.received_at, expiresAt: c.expires_at,
  treatedAt: c.treated_at, treatedBy: c.treated_by });

/** A home athlete's card, rebuilt from the four card fields only. */
export const homeCardOut = c => ({ id: c.id, studentId: c.student_id, athleteName: c.athlete_name, teams: c.teams, conditionName: c.condition_name,
  whatToDo: c.what_to_do, medicineLocation: c.medicine_location, whoToCall: c.who_to_call, updatedAt: c.updated_at });

export function registerAthleticMedicalCardRoutes(app, { keys = () => exchangeKeys(exchangeSecret()) } = {}) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `amc:${req.actor.userId}` });
  const run = (parse, handle, status = 200) => async (req, res, next) => {
    try {
      if (!req.actor.districtId || (req.actor.tenantKind && req.actor.tenantKind !== "district")) throw new HttpError(403, "district_membership_required");
      if (req.params.id !== undefined && !validId(req.params.id)) throw new HttpError(400, "invalid_id");
      const input = parse(req.body ?? {});
      const data = await withTenantTransaction(req.actor, c => handle(c, req, input));
      res.setHeader("Cache-Control", "no-store");
      res.status(status).json({ data });
    } catch (e) {
      if (e.code === "42501") return sendError(res, next, new HttpError(403, "not_allowed"));
      if (e.code === "P0002") return sendError(res, next, new HttpError(404, e.message));
      if (e.code === "P0001") return sendError(res, next, new HttpError(409, e.message));
      sendError(res, next, e);
    }
  };
  const sender = a => ["nurse", "athletic_trainer"].includes(a.role) && Boolean(a.schoolId);

  app.get("/api/athletics/medical-cards/games", requireSession, limiter, run(() => null, async (c, req) => {
    if (!sender(req.actor)) throw new HttpError(403, "nurse_or_trainer_only");
    return (await rows(c, "SELECT * FROM eduos_athletic_medical_card_games()")).map(g => ({ id: g.game_id, side: g.side, sport: g.sport, level: g.level,
      otherSchoolName: g.other_school_name, otherDistrictName: g.other_district_name, startsAt: g.starts_at, expiresAt: g.expires_at }));
  }));

  app.get("/api/athletics/cross-district-games/:id/medical-cards/athletes", requireSession, limiter, run(() => null, async (c, req) => {
    if (!sender(req.actor)) throw new HttpError(403, "nurse_or_trainer_only");
    return (await rows(c, "SELECT * FROM eduos_athletic_medical_card_athletes($1)", [req.params.id])).map(a => ({ studentId: a.student_id, name: a.name,
      slipSigned: a.slip_signed, cards: a.cards, sentAt: a.sent_at, treatedAt: a.treated_at }));
  }));

  app.post("/api/athletics/cross-district-games/:id/medical-cards", requireSession, limiter, requireCsrf, run(parseSend, async (c, req, studentIds) => {
    if (!sender(req.actor)) throw new HttpError(403, "nurse_or_trainer_only");
    const k = keys();
    if (!k) throw new HttpError(503, "exchange_signing_not_configured");
    const sent = [], refused = [];
    let read = false; // a card's text was read (and logged): keep the transaction
    for (const studentId of studentIds) {
      const p = (await one(c, "SELECT eduos_athletic_medical_card_prepare($1,$2) AS p", [req.params.id, studentId])).p;
      if (p.error === "game_not_found") throw new HttpError(404, "game_not_found");
      if (p.error) { refused.push({ studentId, reason: p.error }); continue; }
      let n = 0;
      if (p.cards.length) read = true;
      for (const card of p.cards) {
        const signed = signChallengeMessage({ format: CHALLENGE_FORMAT, kind: "medical_card", gameRef: p.gameRef, challengeRef: p.challengeRef,
          fromDistrictId: req.actor.districtId, toDistrictId: p.toDistrictId, sentAt: new Date().toISOString(), cardRef: card.cardRef,
          athleteName: card.athleteName, conditionName: card.conditionName, whatToDo: card.whatToDo,
          ...(card.medicineLocation != null ? { medicineLocation: card.medicineLocation } : {}), ...(card.whoToCall != null ? { whoToCall: card.whoToCall } : {}) }, k);
        const v = verifyChallengeMessage(signed, k.public, "medical_card");
        if (!v.ok) throw new HttpError(500, "message_check_failed");
        const out = (await one(c, "SELECT eduos_athletic_medical_card_deliver($1,$2,$3,$4,$5,$6) AS out",
          [req.params.id, studentId, card.carePlanId, signed, v.sha256, v.fingerprint])).out;
        if (out.error) { refused.push({ studentId, reason: out.error }); continue; }
        n++;
      }
      if (n) sent.push({ studentId, cards: n });
      else if (!refused.some(r => r.studentId === studentId)) refused.push({ studentId, reason: "card_treated" });
    }
    // The audit names the learners by id and how many cards went; nothing on the card.
    await audit(c, req, "send_medical_cards", "athletic_cross_district_game", req.params.id,
      `sent=${sent.map(s => `${s.studentId}:${s.cards}`).join(",")};refused=${refused.map(r => `${r.studentId}:${r.reason}`).join(",")}`.slice(0, 1000));
    if (!read && !sent.length && refused.length && refused.every(r => r.reason === refused[0].reason)) {
      throw new HttpError(REFUSALS[refused[0].reason] || 409, refused[0].reason, { refused });
    }
    return { sent, refused };
  }, 201));

  app.get("/api/athletics/cross-district-games/:id/medical-cards", requireSession, limiter, run(() => null, async (c, req) =>
    (await rows(c, "SELECT * FROM eduos_athletic_medical_cards($1)", [req.params.id])).map(cardOut)));

  app.post("/api/athletics/medical-cards/:id/treated", requireSession, limiter, requireCsrf, run(none, async (c, req) => {
    const at = (await one(c, "SELECT eduos_athletic_medical_card_treated($1) AS at", [req.params.id])).at;
    await audit(c, req, "treated", "athletic_medical_card", req.params.id, null);
    return { id: req.params.id, treatedAt: at };
  }));

  app.get("/api/athletics/cross-district-games/:id/trainer", requireSession, limiter, run(() => null, async (c, req) =>
    (await one(c, "SELECT eduos_athletic_game_trainer($1) AS t", [req.params.id])).t));
  app.put("/api/athletics/cross-district-games/:id/trainer", requireSession, limiter, requireCsrf, run(parseTrainer, async (c, req, trainerId) => {
    await c.query("SELECT eduos_athletic_game_trainer_set($1,$2)", [req.params.id, trainerId]);
    await audit(c, req, trainerId ? "assign_trainer" : "clear_trainer", "athletic_cross_district_game", req.params.id, trainerId ? `trainer=${trainerId}` : null);
    return (await one(c, "SELECT eduos_athletic_game_trainer($1) AS t", [req.params.id])).t;
  }));

  app.get("/api/athletics/medical-cards/home", requireSession, limiter, run(() => null, async (c, req) => {
    if (req.actor.role !== "athletic_trainer" || !req.actor.schoolId) throw new HttpError(403, "trainers_only");
    return (await rows(c, "SELECT * FROM eduos_athletic_home_cards()")).map(homeCardOut);
  }));

  app.get("/api/athletics/medical-cards/follow-ups", requireSession, limiter, run(() => null, async (c, req) => {
    if (req.actor.role !== "nurse") throw new HttpError(403, "nurses_only");
    return (await rows(c, "SELECT * FROM eduos_athletic_medical_card_follow_ups()")).map(f => ({ id: f.id, studentId: f.student_id, athleteName: f.athlete_name,
      gameId: f.game_id, otherSchoolName: f.other_school_name, startsAt: f.starts_at, treatedAt: f.treated_at }));
  }));
  app.post("/api/athletics/medical-cards/:id/log-updated", requireSession, limiter, requireCsrf, run(none, async (c, req) => {
    if (req.actor.role !== "nurse") throw new HttpError(403, "nurses_only");
    const student = (await one(c, "SELECT eduos_athletic_medical_card_log_updated($1) AS s", [req.params.id])).s;
    await audit(c, req, "log_updated", "athletic_medical_card", req.params.id, `student=${student}`);
    return { id: req.params.id, deleted: true };
  }));
}
