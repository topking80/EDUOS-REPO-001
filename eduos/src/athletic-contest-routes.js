import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { validText } from "./association-membership-routes.js";
import { audit, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

const contests = "/api/athletics/contests";
const results = "/api/athletics/contest-results";
const kinds = ["conference", "non_conference", "tournament", "scrimmage", "championship"];
const statuses = ["scheduled", "cancelled"];
const outcomes = ["final", "forfeit_by_host", "forfeit_by_opponent", "no_contest"];
const districtApprover = actor => actor.role === "superintendent" && !actor.schoolId;
const validScore = value => Number.isInteger(value) && value >= 0 && value <= 999;

export function parseContest(body) {
  if (!keysOnly(body, ["eventId", "hostRegistrationId", "opponentRegistrationId", "opponentName", "contestKind", "championshipId"])
      || !validId(body.eventId) || !validId(body.hostRegistrationId) || !kinds.includes(body.contestKind)
      || (body.contestKind === "championship") !== (body.championshipId != null)
      || (body.championshipId != null && (!validId(body.championshipId) || body.opponentRegistrationId == null))
      || (body.opponentRegistrationId == null) === (body.opponentName == null)
      || (body.opponentRegistrationId != null && !validId(body.opponentRegistrationId))
      || (body.opponentName != null && !validText(body.opponentName, 120))) {
    throw new HttpError(400, "invalid_contest");
  }
  const { eventId, hostRegistrationId, opponentRegistrationId, opponentName, contestKind, championshipId } = body;
  return { eventId, hostRegistrationId, contestKind, ...(championshipId == null ? {} : { championshipId }),
    ...(opponentRegistrationId == null ? { opponentName: opponentName.trim() } : { opponentRegistrationId }) };
}

export function parseContestFilter(query) {
  const { registrationId, status } = query;
  if (Object.keys(query).some(key => !["registrationId", "status"].includes(key))
      || (registrationId !== undefined && !validId(registrationId))
      || (status !== undefined && !statuses.includes(status))) {
    throw new HttpError(400, "invalid_contest_filter");
  }
  return { registrationId, status };
}

export function parseContestResult(body, correction = false) {
  const keys = ["homeScore", "awayScore", "outcome"];
  // ATH-13: a correction may name the state association sanction (a forfeit) it applies; db/366 checks it.
  if (correction) keys.push("reason", "sanctionRef");
  if (!keysOnly(body, keys) || !validScore(body.homeScore) || !validScore(body.awayScore)
      || !outcomes.includes(body.outcome) || (correction && !validText(body.reason, 500, 3))
      || (body.sanctionRef !== undefined && (!validId(body.sanctionRef) || !body.outcome.startsWith("forfeit_")))) {
    throw new HttpError(400, "invalid_contest_result");
  }
  if (!correction) return body;
  const { sanctionRef, ...rest } = body;
  return { ...rest, reason: body.reason.trim(), ...(sanctionRef ? { sanctionRef: sanctionRef.toLowerCase() } : {}) };
}

const parseAction = field => body => {
  if (!keysOnly(body, [field]) || !validText(body[field], 500, 3)) {
    throw new HttpError(400, "invalid_contest_action");
  }
  return body[field].trim();
};

const contestOut = c => ({
  id: c.id, schoolId: c.school_id, eventId: c.event_id, hostRegistrationId: c.host_registration_id,
  contestKind: c.contest_kind, status: c.status, scheduledBy: c.scheduled_by, scheduledAt: c.scheduled_at,
  ...(c.championship_id == null ? {} : { championshipId: c.championship_id }),
  ...(c.opponent_registration_id === null ? { opponentName: c.opponent_name } : { opponentRegistrationId: c.opponent_registration_id }),
  ...(c.cancelled_by === null ? {} : { cancelledBy: c.cancelled_by, cancelledAt: c.cancelled_at, cancelReason: c.cancel_reason }),
});

const resultOut = r => ({
  id: r.id, contestId: r.contest_id, homeScore: r.home_score, awayScore: r.away_score, outcome: r.outcome,
  status: r.status, reportedBy: r.reported_by, reportedAt: r.reported_at,
  ...(r.verified_by === null ? {} : { verifiedBy: r.verified_by, verifiedAt: r.verified_at, verificationEvidence: r.verification_evidence }),
  ...(r.supersedes_id === null ? {} : { supersedesId: r.supersedes_id, correctionReason: r.correction_reason }),
  ...(r.sanction_ref == null ? {} : { sanctionRef: r.sanction_ref }),
});

export const contestErrorStatus = {
  championship_not_found: 404, championship_not_published: 409, championship_contest_date: 400, championship_contest_entries: 400,
  contest_not_found: 404, contest_event_not_found: 404, contest_registration_not_found: 404,
  contest_event_cancelled: 400, contest_host_ineligible: 400, contest_opponent_ineligible: 400,
  athletic_contest_event_current: 409, athletic_contest_result_current: 409,
  contest_not_scheduled: 409, contest_verified: 409, contest_event_not_ended: 409,
  contest_result_not_reported: 409, contest_result_not_current: 409, contest_self_verification: 403,
  contest_sanction_not_found: 404, contest_sanction_mismatch: 400, contest_sanction_outcome: 400,
};

const run = (parse, handle, status = 200) => async (req, res, next) => {
  try {
    if (!req.actor.districtId) throw new HttpError(403, "district_membership_required");
    if (req.params.id !== undefined && !validId(req.params.id)) throw new HttpError(400, "invalid_contest_id");
    const input = parse(req);
    const data = await withTenantTransaction(req.actor, c => handle(c, req, input));
    res.setHeader("Cache-Control", "no-store");
    res.status(status).json({ data });
  } catch (e) {
    sendError(res, next, Object.hasOwn(contestErrorStatus, e.constraint)
      ? new HttpError(contestErrorStatus[e.constraint], e.constraint) : e);
  }
};

async function schoolWriter(c, actor) {
  return Boolean(actor.schoolId) && (await one(c, "SELECT eduos_contest_host_writer($1) AS writer", [actor.schoolId])).writer;
}

async function findContest(c, req, id, district = false) {
  if (!district && !await schoolWriter(c, req.actor)) throw new HttpError(403, "contest_action_forbidden");
  const contest = await one(c, "SELECT * FROM athletic_contests WHERE id=$1 AND ($2::uuid IS NULL OR school_id=$2)",
    [id, district ? null : req.actor.schoolId]);
  if (!contest) throw new HttpError(404, "contest_not_found");
  if (contest.status !== "scheduled") throw new HttpError(409, "contest_not_scheduled");
  return contest;
}

async function findResult(c, req, district = false) {
  if (!district && !await schoolWriter(c, req.actor)) throw new HttpError(403, "contest_action_forbidden");
  const result = await one(c, "SELECT * FROM athletic_contest_results WHERE id=$1 AND ($2::uuid IS NULL OR school_id=$2)",
    [req.params.id, district ? null : req.actor.schoolId]);
  if (!result) throw new HttpError(404, "contest_result_not_found");
  return result;
}

async function report(c, req, contest, value, supersedes = null) {
  if (!(await one(c, "SELECT 1 FROM school_events WHERE id=$1 AND ends_at <= now()", [contest.event_id]))) {
    throw new HttpError(409, "contest_event_not_ended");
  }
  const r = await one(c, `INSERT INTO athletic_contest_results
    (district_id, school_id, contest_id, home_score, away_score, outcome, reported_by, supersedes_id, correction_reason, sanction_ref)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
  [contest.district_id, contest.school_id, contest.id, value.homeScore, value.awayScore, value.outcome,
    req.actor.userId, supersedes, value.reason ?? null, value.sanctionRef ?? null]);
  await audit(c, req, supersedes ? "correct" : "report", "athletic_contest_result", r.id, value.sanctionRef ? `sanction=${value.sanctionRef}` : undefined);
  return resultOut(r);
}

/**
 * Schedule a contest for the caller's school with ATH-10's checks (and its
 * triggers): the schedule path of POST /api/athletics/contests, also used for a
 * game with another district (ATH-14 part B). `value` is parseContest output.
 */
export async function scheduleContest(c, req, value) {
  const actor = req.actor;
  if (!await schoolWriter(c, actor)) throw new HttpError(403, "contest_action_forbidden");
  const scope = [actor.districtId, actor.schoolId, value.eventId, value.hostRegistrationId, value.opponentRegistrationId ?? null];
  const { issue } = await one(c, "SELECT eduos_contest_schedule_error($1,$2,$3,$4,$5) AS issue", scope);
  if (issue) throw new HttpError(contestErrorStatus[issue], issue);
  if (value.championshipId) {
    const { issue: championshipIssue } = await one(c, "SELECT eduos_championship_contest_error($1,$2,$3,$4) AS issue",
      [value.championshipId, value.eventId, value.hostRegistrationId, value.opponentRegistrationId]);
    if (championshipIssue) throw new HttpError(contestErrorStatus[championshipIssue], championshipIssue);
  }
  const contest = await one(c, `INSERT INTO athletic_contests
    (district_id, school_id, event_id, host_registration_id, opponent_registration_id, opponent_name, contest_kind, scheduled_by, championship_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
  [...scope, value.opponentName ?? null, value.contestKind, actor.userId, value.championshipId ?? null]);
  await audit(c, req, "schedule", "athletic_contest", contest.id);
  return contestOut(contest);
}

export function registerAthleticContestRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });

  app.get(contests, requireSession, limiter, run(req => parseContestFilter(req.query), async (c, req, filter) => {
    if (req.actor.role !== "superintendent" && !await schoolWriter(c, req.actor)) {
      throw new HttpError(403, "contest_read_forbidden");
    }
    const contestsWithHistory = await rows(c, `SELECT a.*,
      ARRAY(SELECT to_jsonb(r) FROM athletic_contest_results r WHERE r.contest_id=a.id ORDER BY r.reported_at,r.id) AS results
      FROM athletic_contests a
      WHERE ($1::uuid IS NULL OR $1 IN (a.host_registration_id,a.opponent_registration_id))
        AND ($2::text IS NULL OR a.status=$2) ORDER BY a.scheduled_at DESC,a.id`,
    [filter.registrationId ?? null, filter.status ?? null]);
    return contestsWithHistory.map(a => ({ ...contestOut(a), results: a.results.map(resultOut) }));
  }));

  app.post(contests, requireSession, limiter, requireCsrf, run(req => parseContest(req.body),
    (c, req, value) => scheduleContest(c, req, value), 201));

  app.post(`${contests}/:id/cancel`, requireSession, limiter, requireCsrf, run(req => parseAction("reason")(req.body),
    async (c, req, reason) => {
      const contest = await findContest(c, req, req.params.id, districtApprover(req.actor));
      if (await one(c, "SELECT 1 FROM athletic_contest_results WHERE contest_id=$1 AND verified_by IS NOT NULL LIMIT 1", [contest.id])) {
        throw new HttpError(409, "contest_verified");
      }
      const r = await one(c, `UPDATE athletic_contests SET status='cancelled',cancelled_by=$2,cancel_reason=$3
        WHERE id=$1 AND status='scheduled' RETURNING *`, [contest.id, req.actor.userId, reason]);
      if (!r) throw new HttpError(409, "contest_not_scheduled");
      await audit(c, req, "cancel", "athletic_contest", r.id);
      return contestOut(r);
    }));

  app.post(`${contests}/:id/results`, requireSession, limiter, requireCsrf, run(req => parseContestResult(req.body),
    async (c, req, value) => report(c, req, await findContest(c, req, req.params.id), value), 201));

  app.post(`${results}/:id/verify`, requireSession, limiter, requireCsrf, run(req => parseAction("verificationEvidence")(req.body),
    async (c, req, evidence) => {
      if (!districtApprover(req.actor)) throw new HttpError(403, "contest_action_forbidden");
      const result = await findResult(c, req, true);
      if (result.reported_by === req.actor.userId) throw new HttpError(403, "contest_self_verification");
      await findContest(c, req, result.contest_id, true);
      const r = await one(c, `UPDATE athletic_contest_results SET status='verified',verified_by=$2,verification_evidence=$3
        WHERE id=$1 AND status='reported' RETURNING *`, [result.id, req.actor.userId, evidence]);
      if (!r) throw new HttpError(409, "contest_result_not_reported");
      await audit(c, req, "verify", "athletic_contest_result", r.id);
      return resultOut(r);
    }));

  app.post(`${results}/:id/correct`, requireSession, limiter, requireCsrf, run(req => parseContestResult(req.body, true),
    async (c, req, value) => {
      const result = await findResult(c, req);
      if (result.status === "superseded") throw new HttpError(409, "contest_result_not_current");
      return report(c, req, await findContest(c, req, result.contest_id), value, result.id);
    }, 201));
}
