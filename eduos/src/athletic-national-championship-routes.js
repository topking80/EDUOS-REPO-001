import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { validText } from "./association-membership-routes.js";
import { parseChampionship } from "./athletic-championship-routes.js";
import { audit, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

const championships = "/api/athletics/national-championships";
const entries = "/api/athletics/national-championship-entries";
const bases = ["state_finish", "at_large", "appeal_decision"];
const statuses = ["published", "cancelled"];
const validRank = value => Number.isInteger(value) && value >= 1 && value <= 512;

export function parseNationalChampionshipEntry(body) {
  if (!keysOnly(body, ["stateEntryId", "qualificationBasis", "qualificationEvidence", "seed"])
      || !validId(body.stateEntryId) || !bases.includes(body.qualificationBasis)
      || (["appeal_decision", "at_large"].includes(body.qualificationBasis) && body.qualificationEvidence == null)
      || (body.qualificationEvidence != null && !validText(body.qualificationEvidence, 500, 3))
      || (body.seed != null && !validRank(body.seed))) {
    throw new HttpError(400, "invalid_national_championship_entry");
  }
  const { stateEntryId, qualificationBasis, qualificationEvidence, seed } = body;
  return { stateEntryId, qualificationBasis,
    ...(qualificationEvidence == null ? {} : { qualificationEvidence: qualificationEvidence.trim() }),
    ...(seed == null ? {} : { seed }) };
}

const parseText = field => req => {
  if (!keysOnly(req.body, [field]) || !validText(req.body[field], 500, 3)) {
    throw new HttpError(400, "invalid_national_championship_action");
  }
  return req.body[field].trim();
};
const parsePlacement = req => {
  if (!keysOnly(req.body, ["finalPlacement"]) || !validRank(req.body.finalPlacement)) {
    throw new HttpError(400, "invalid_national_championship_placement");
  }
  return req.body.finalPlacement;
};
const parseFilter = req => {
  const { status } = req.query;
  if (Object.keys(req.query).some(key => key !== "status") || (status !== undefined && !statuses.includes(status))) {
    throw new HttpError(400, "invalid_national_championship_filter");
  }
  return status ?? null;
};

const championshipOut = r => ({
  id: r.id, associationRef: r.association_ref, activityTitle: r.activity_title, level: r.level,
  name: r.name, format: r.format, startsOn: r.starts_on, endsOn: r.ends_on, entryLimit: r.entry_limit,
  sourceEvidence: r.source_evidence, status: r.status, recordedBy: r.recorded_by, recordedAt: r.recorded_at,
  ...(r.classification === null ? {} : { classification: r.classification }),
  ...(r.cancelled_by === null ? {} : { cancelledBy: r.cancelled_by, cancelledAt: r.cancelled_at, cancelReason: r.cancel_reason }),
});
const entryOut = r => ({
  id: r.id, championshipId: r.championship_id, schoolId: r.school_id, stateEntryId: r.state_entry_id,
  qualificationBasis: r.qualification_basis, status: r.status, enteredBy: r.entered_by, enteredAt: r.entered_at,
  ...(r.qualification_evidence === null ? {} : { qualificationEvidence: r.qualification_evidence }),
  ...(r.seed === null ? {} : { seed: r.seed }),
  ...(r.confirmed_by === null ? {} : { confirmedBy: r.confirmed_by, confirmedAt: r.confirmed_at,
    confirmationEvidence: r.confirmation_evidence }),
  ...(r.final_placement === null ? {} : { finalPlacement: r.final_placement, placedBy: r.placed_by, placedAt: r.placed_at }),
});
const championshipFields = `id, association_ref, activity_title, level, classification, name, format,
  to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on,
  entry_limit, source_evidence, status, recorded_by, recorded_at, cancelled_by, cancelled_at, cancel_reason`;

const errorStatus = {
  national_championship_not_found: 404, national_championship_state_entry_not_found: 404, national_championship_self_confirmation: 403,
  national_championship_rank_out_of_range: 400, national_championship_state_entry_ineligible: 400,
  national_championship_not_published: 409, national_championship_entry_closed: 409, national_championship_entry_limit: 409,
  national_championship_entry_school: 409, national_championship_entry_seed: 409, national_championship_not_ended: 409,
  national_championship_entry_transition: 409,
  national_championship_entry_final_placement: 409,
};

const run = (parse, handle, status = 200) => async (req, res, next) => {
  try {
    if (!req.actor.districtId) throw new HttpError(403, "district_membership_required");
    if (req.params.id !== undefined && !validId(req.params.id)) throw new HttpError(400, "invalid_national_championship_id");
    const value = parse(req);
    const data = await withTenantTransaction(req.actor, c => handle(c, req, value));
    res.setHeader("Cache-Control", "no-store");
    res.status(status).json({ data });
  } catch (error) {
    sendError(res, next, Object.hasOwn(errorStatus, error.constraint)
      ? new HttpError(errorStatus[error.constraint], error.constraint) : error);
  }
};

async function requireWriter(c, schoolId = null) {
  const { allowed } = await one(c, "SELECT eduos_national_championship_writer($1) AS allowed", [schoolId]);
  if (!allowed) throw new HttpError(403, "national_championship_action_forbidden");
}

async function findChampionship(c, id) {
  const ch = await one(c, `SELECT ${championshipFields} FROM athletic_national_championships WHERE id=$1`, [id]);
  if (!ch) throw new HttpError(404, "national_championship_not_found");
  return ch;
}

async function findEntry(c, req) {
  const entry = await one(c, "SELECT * FROM athletic_national_championship_entries WHERE id=$1", [req.params.id]);
  if (!entry) throw new HttpError(404, "national_championship_entry_not_found");
  return entry;
}

async function saveEntry(c, req, action, query, params) {
  const entry = await one(c, query, params);
  if (!entry) throw new HttpError(409, "national_championship_entry_transition");
  await audit(c, req, action, "athletic_national_championship_entry", entry.id);
  return entryOut(entry);
}

export function registerAthleticNationalChampionshipRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });

  app.get(championships, requireSession, limiter, run(parseFilter, async (c, req, status) => {
    await requireWriter(c, req.actor.schoolId);
    return (await rows(c, `SELECT ${championshipFields} FROM athletic_national_championships
      WHERE ($1::text IS NULL OR status=$1) ORDER BY athletic_national_championships.starts_on DESC,id`, [status])).map(championshipOut);
  }));

  app.post(championships, requireSession, limiter, requireCsrf, run(req => parseChampionship(req.body), async (c, req, value) => {
    await requireWriter(c);
    const r = await one(c, `INSERT INTO athletic_national_championships (district_id,association_ref,activity_title,level,
      classification,name,format,starts_on,ends_on,entry_limit,source_evidence,recorded_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ${championshipFields}`,
    [req.actor.districtId, value.associationRef, value.activityTitle, value.level, value.classification ?? null,
      value.name, value.format, value.startsOn, value.endsOn, value.entryLimit, value.sourceEvidence, req.actor.userId]);
    await audit(c, req, "record", "athletic_national_championship", r.id);
    return championshipOut(r);
  }, 201));

  app.post(`${championships}/:id/cancel`, requireSession, limiter, requireCsrf, run(parseText("reason"), async (c, req, reason) => {
    await requireWriter(c);
    await findChampionship(c, req.params.id);
    const r = await one(c, `UPDATE athletic_national_championships SET status='cancelled',cancelled_by=$2,cancel_reason=$3
      WHERE id=$1 RETURNING ${championshipFields}`, [req.params.id, req.actor.userId, reason]);
    await audit(c, req, "cancel", "athletic_national_championship", r.id);
    return championshipOut(r);
  }));

  app.get(`${championships}/:id/entries`, requireSession, limiter, run(req => {
    if (Object.keys(req.query).length) throw new HttpError(400, "invalid_national_championship_filter");
  }, async (c, req) => {
    await requireWriter(c, req.actor.schoolId);
    await findChampionship(c, req.params.id);
    return (await rows(c, `SELECT * FROM athletic_national_championship_entries WHERE championship_id=$1
      ORDER BY seed NULLS LAST,entered_at,id`, [req.params.id])).map(entryOut);
  }));

  app.post(`${championships}/:id/entries`, requireSession, limiter, requireCsrf,
    run(req => parseNationalChampionshipEntry(req.body), async (c, req, value) => {
      await requireWriter(c, req.actor.schoolId);
      const ch = await findChampionship(c, req.params.id);
      const team = await one(c, `SELECT school_id, to_char(eduos_championship_local_date(school_id,clock_timestamp()), 'YYYY-MM-DD') AS today
        FROM athletic_championship_entries WHERE id=$1`, [value.stateEntryId]);
      if (!team) throw new HttpError(404, "national_championship_state_entry_not_found");
      if (ch.status !== "published") throw new HttpError(409, "national_championship_not_published");
      if (ch.starts_on <= team.today) throw new HttpError(409, "national_championship_entry_closed");
      return saveEntry(c, req, "enter", `INSERT INTO athletic_national_championship_entries (district_id,school_id,championship_id,
        state_entry_id,qualification_basis,qualification_evidence,seed,entered_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [req.actor.districtId, team.school_id, ch.id, value.stateEntryId, value.qualificationBasis,
        value.qualificationEvidence ?? null, value.seed ?? null, req.actor.userId]);
    }, 201));

  app.post(`${entries}/:id/confirm`, requireSession, limiter, requireCsrf,
    run(parseText("confirmationEvidence"), async (c, req, evidence) => {
      await requireWriter(c);
      const entry = await findEntry(c, req);
      if (entry.entered_by === req.actor.userId) throw new HttpError(403, "national_championship_self_confirmation");
      return saveEntry(c, req, "confirm", `UPDATE athletic_national_championship_entries
        SET status='confirmed',confirmed_by=$2,confirmation_evidence=$3 WHERE id=$1 AND status='entered' RETURNING *`,
      [entry.id, req.actor.userId, evidence]);
    }));

  app.post(`${entries}/:id/placement`, requireSession, limiter, requireCsrf, run(parsePlacement, async (c, req, rank) => {
    await requireWriter(c);
    const entry = await findEntry(c, req);
    const ch = await findChampionship(c, entry.championship_id);
    const { ended } = await one(c, "SELECT $1::date < eduos_championship_local_date($2,clock_timestamp()) AS ended",
      [ch.ends_on, entry.school_id]);
    if (!ended) throw new HttpError(409, "national_championship_not_ended");
    return saveEntry(c, req, "place", `UPDATE athletic_national_championship_entries
      SET final_placement=$2,placed_by=$3 WHERE id=$1 RETURNING *`, [entry.id, rank, req.actor.userId]);
  }));
}
