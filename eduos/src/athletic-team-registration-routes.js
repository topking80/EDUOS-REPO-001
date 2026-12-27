import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { validDate, validText } from "./association-membership-routes.js";
import { audit, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

const registrations = "/api/athletics/team-registrations";
const statuses = ["requested", "approved", "withdrawn"];
const levels = ["varsity", "junior_varsity", "freshman", "middle_school"];
const requestKeys = ["activityId", "associationRef", "membershipId", "placementId", "headCoachId",
  "level", "effectiveFrom", "effectiveTo"];
const districtApprover = actor => actor.role === "superintendent" && !actor.schoolId;

export function parseTeamRegistration(body) {
  if (!keysOnly(body, requestKeys) || !validId(body.activityId) || !validId(body.membershipId)
      || typeof body.associationRef !== "string" || !/^[a-z0-9][a-z0-9-]{1,79}$/.test(body.associationRef)
      || !levels.includes(body.level) || !validDate(body.effectiveFrom) || !validDate(body.effectiveTo)
      || body.effectiveTo < body.effectiveFrom || (body.placementId != null && !validId(body.placementId))
      || (body.headCoachId != null && !validId(body.headCoachId))) {
    throw new HttpError(400, "invalid_team_registration");
  }
  const { placementId, headCoachId, ...registration } = body;
  return { ...registration, activityId: body.activityId.toLowerCase(), membershipId: body.membershipId.toLowerCase(),
    ...(placementId == null ? {} : { placementId: placementId.toLowerCase() }),
    ...(headCoachId == null ? {} : { headCoachId: headCoachId.toLowerCase() }) };
}

const registrationOut = r => ({
  id: r.id, schoolId: r.school_id, activityId: r.activity_id, associationRef: r.association_ref,
  membershipId: r.membership_id, level: r.level, effectiveFrom: r.effective_from, effectiveTo: r.effective_to,
  status: r.status, requestedBy: r.requested_by, requestedAt: r.requested_at,
  ...(r.placement_id === null ? {} : { placementId: r.placement_id }),
  ...(r.head_coach_id === null ? {} : { headCoachId: r.head_coach_id }),
  ...(r.approved_by === null ? {} : { approvedBy: r.approved_by, approvedAt: r.approved_at, approvalEvidence: r.approval_evidence }),
  ...(r.withdrawn_by === null ? {} : { withdrawnBy: r.withdrawn_by, withdrawnAt: r.withdrawn_at, withdrawReason: r.withdraw_reason }),
});

const errorStatus = {
  team_registration_activity_not_found: 404, team_registration_membership_not_found: 404,
  team_registration_placement_not_found: 404, team_registration_coach_not_found: 404,
  team_registration_membership_required: 400, team_registration_expired: 400, team_registration_overlap: 409,
  team_registration_has_active_usage: 409,
};
const run = (parse, handle, status = 200) => async (req, res, next) => {
  try {
    if (!req.actor.districtId) throw new HttpError(403, "district_membership_required");
    const input = parse(req);
    const data = await withTenantTransaction(req.actor, c => handle(c, req, input));
    res.setHeader("Cache-Control", "no-store");
    res.status(status).json({ data });
  } catch (e) {
    sendError(res, next, Object.hasOwn(errorStatus, e.constraint)
      ? new HttpError(errorStatus[e.constraint], e.constraint) : e);
  }
};

function parseFilter(req) {
  const { activityId, status } = req.query;
  if (Object.keys(req.query).some(key => !["activityId", "status"].includes(key))
      || (activityId !== undefined && !validId(activityId)) || (status !== undefined && !statuses.includes(status))) {
    throw new HttpError(400, "invalid_team_registration_filter");
  }
  return { activityId: activityId ?? null, status: status ?? null };
}

const parseAction = key => req => {
  if (!validId(req.params.id) || !keysOnly(req.body, [key]) || !validText(req.body[key], 500, 3)) {
    throw new HttpError(400, "invalid_team_registration_action");
  }
  return req.body[key].trim();
};

async function schoolWriter(c, actor) {
  return Boolean(actor.schoolId) && (actor.role === "principal"
    || (await one(c, "SELECT eduos_is_athletic_director(eduos_ctx_school()) AS director")).director);
}

async function findActivity(c, actor, id) {
  const activity = await one(c, `SELECT school_id FROM school_activities WHERE id=$1 AND district_id=$2
    AND kind='sport' AND ($3::uuid IS NULL OR school_id=$3)`,
  [id, actor.districtId, actor.role === "superintendent" ? null : actor.schoolId]);
  if (!activity) throw new HttpError(404, "team_registration_activity_not_found");
  return activity;
}

async function checkReferences(c, district, school, activity, association, membership, placement, coach, from, to) {
  const { issue } = await one(c, "SELECT eduos_team_registration_error($1,$2,$3,$4,$5,$6,$7,$8,$9) AS issue",
    [district, school, activity, association, membership, placement, coach, from, to]);
  if (issue) throw new HttpError(errorStatus[issue], issue);
}

async function changeRegistration(c, req, value, approve) {
  const actor = req.actor;
  const approver = districtApprover(actor);
  const writer = await schoolWriter(c, actor);
  if (!approver && !writer) throw new HttpError(403, "team_registration_action_forbidden");
  const r = await one(c, "SELECT *, effective_to < eduos_school_today(school_id) AS expired FROM athletic_team_registrations WHERE id=$1",
    [req.params.id]);
  if (!r) throw new HttpError(404, "team_registration_not_found");
  if (approve && (!approver || actor.userId === r.requested_by)) {
    throw new HttpError(403, "team_registration_action_forbidden");
  }
  if (approve ? r.status !== "requested" : r.status === "withdrawn") {
    throw new HttpError(409, "invalid_team_registration_transition");
  }
  if (approve) {
    if (r.expired) throw new HttpError(400, "team_registration_expired");
    await checkReferences(c, r.district_id, r.school_id, r.activity_id, r.association_ref, r.membership_id,
      r.placement_id, r.head_coach_id, r.effective_from, r.effective_to);
  }
  const updated = await one(c, approve
    ? `UPDATE athletic_team_registrations SET status='approved', approved_by=$2, approval_evidence=$3
       WHERE id=$1 AND status=$4 RETURNING *`
    : `UPDATE athletic_team_registrations SET status='withdrawn', withdrawn_by=$2, withdraw_reason=$3
       WHERE id=$1 AND status=$4 RETURNING *`, [r.id, actor.userId, value, r.status]);
  if (!updated) throw new HttpError(409, "invalid_team_registration_transition");
  await audit(c, req, approve ? "approve" : "withdraw", "athletic_team_registration", updated.id);
  return registrationOut(updated);
}

export function registerAthleticTeamRegistrationRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });

  app.get(registrations, requireSession, limiter, run(parseFilter, async (c, req, filter) => {
    if (req.actor.role !== "superintendent" && !await schoolWriter(c, req.actor)) {
      throw new HttpError(403, "team_registration_read_forbidden");
    }
    if (filter.activityId) await findActivity(c, req.actor, filter.activityId);
    return (await rows(c, `SELECT * FROM athletic_team_registrations
      WHERE ($1::uuid IS NULL OR activity_id=$1) AND ($2::text IS NULL OR status=$2)
      ORDER BY effective_from DESC, id`, [filter.activityId, filter.status])).map(registrationOut);
  }));

  app.post(registrations, requireSession, limiter, requireCsrf, run(req => parseTeamRegistration(req.body), async (c, req, b) => {
    const actor = req.actor;
    if (!await schoolWriter(c, actor)) throw new HttpError(403, "team_registration_request_forbidden");
    const activity = await findActivity(c, actor, b.activityId);
    await checkReferences(c, actor.districtId, activity.school_id, b.activityId, b.associationRef, b.membershipId,
      b.placementId ?? null, b.headCoachId ?? null, b.effectiveFrom, b.effectiveTo);
    const r = await one(c, `INSERT INTO athletic_team_registrations
      (district_id,school_id,activity_id,association_ref,membership_id,placement_id,head_coach_id,
        level,effective_from,effective_to,requested_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [actor.districtId, activity.school_id, b.activityId, b.associationRef, b.membershipId, b.placementId ?? null,
      b.headCoachId ?? null, b.level, b.effectiveFrom, b.effectiveTo, actor.userId]);
    await audit(c, req, "request", "athletic_team_registration", r.id);
    return registrationOut(r);
  }, 201));

  app.post("/api/athletics/team-registrations/:id/approve", requireSession, limiter, requireCsrf,
    run(parseAction("approvalEvidence"), (c, req, value) => changeRegistration(c, req, value, true)));
  app.post("/api/athletics/team-registrations/:id/withdraw", requireSession, limiter, requireCsrf,
    run(parseAction("reason"), (c, req, value) => changeRegistration(c, req, value, false)));
}
