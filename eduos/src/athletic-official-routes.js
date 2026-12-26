import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { schoolAccess, validDate, validText } from "./association-membership-routes.js";
import { audit, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

const officials = "/api/athletics/officials";
const assignments = "/api/athletics/official-assignments";
const roles = ["referee", "umpire", "judge", "line", "other"];
const officialKeys = ["associationRef", "registrationRef", "displayName", "activityScope",
  "certifiedFrom", "certifiedTo", "certificationEvidence", "staffUserId"];
const superintendent = actor => actor.role === "superintendent" && !actor.schoolId;

export function parseOfficial(body) {
  if (!keysOnly(body, officialKeys) || typeof body.associationRef !== "string"
      || !/^[a-z0-9][a-z0-9-]{1,79}$/.test(body.associationRef)
      || !validText(body.registrationRef, 100) || !validText(body.displayName, 200)
      || !Array.isArray(body.activityScope) || body.activityScope.length < 1 || body.activityScope.length > 100
      || !body.activityScope.every(validId) || !validDate(body.certifiedFrom) || !validDate(body.certifiedTo)
      || body.certifiedTo < body.certifiedFrom || !validText(body.certificationEvidence, 500, 3)
      || (body.staffUserId != null && !validId(body.staffUserId))) {
    throw new HttpError(400, "invalid_official");
  }
  const activityScope = body.activityScope.map(id => id.toLowerCase());
  if (new Set(activityScope).size !== activityScope.length) throw new HttpError(400, "official_activity_scope");
  const { staffUserId, ...official } = body;
  return { ...official, registrationRef: body.registrationRef.trim(), displayName: body.displayName.trim(),
    activityScope, certificationEvidence: body.certificationEvidence.trim(),
    ...(staffUserId == null ? {} : { staffUserId: staffUserId.toLowerCase() }) };
}

export function parseAssignment(body) {
  if (!keysOnly(body, ["contestId", "officialId", "role"]) || !validId(body.contestId)
      || !validId(body.officialId) || !roles.includes(body.role)) {
    throw new HttpError(400, "invalid_official_assignment");
  }
  return { contestId: body.contestId.toLowerCase(), officialId: body.officialId.toLowerCase(), role: body.role };
}

const officialOut = o => ({
  id: o.id, associationRef: o.association_ref, registrationRef: o.registration_ref, displayName: o.display_name,
  activityScope: o.activity_scope, certifiedFrom: o.certified_from, certifiedTo: o.certified_to,
  certificationEvidence: o.certification_evidence, recordedBy: o.recorded_by, recordedAt: o.recorded_at, status: o.status,
  ...(o.staff_user_id === null ? {} : { staffUserId: o.staff_user_id }),
  ...(o.retired_by === null ? {} : { retiredBy: o.retired_by, retiredAt: o.retired_at, retireReason: o.retire_reason }),
});

const assignmentOut = a => ({
  id: a.id, schoolId: a.school_id, contestId: a.contest_id, officialId: a.official_id, role: a.role,
  status: a.status, requestedBy: a.requested_by, requestedAt: a.requested_at,
  ...(a.approved_by === null ? {} : { approvedBy: a.approved_by, approvedAt: a.approved_at }),
  ...(a.withdrawn_by === null ? {} : { withdrawnBy: a.withdrawn_by, withdrawnAt: a.withdrawn_at, withdrawReason: a.withdraw_reason }),
});

const errorStatus = {
  official_not_found: 404, official_contest_not_found: 404, official_assignment_not_found: 404,
  official_staff_membership: 400, official_activity_scope: 400, official_retired: 400,
  official_activity_uncertified: 400, official_certification_outside_period: 400, official_contest_past: 400,
  official_staff_conflict: 400, official_assignment_overlap: 409, invalid_official_transition: 409,
  invalid_official_assignment_transition: 409,
  // ATH-14 state associations slice 3 (db/359): on an overseen playoff game the association assigns the officials.
  playoff_officials_by_association: 409,
};
const inputError = code => new HttpError(errorStatus[code], code);

const run = (parse, handle, status = 200) => async (req, res, next) => {
  try {
    if (!req.actor.districtId) throw new HttpError(403, "district_membership_required");
    const input = parse(req);
    const data = await withTenantTransaction(req.actor, c => handle(c, req, input));
    res.setHeader("Cache-Control", "no-store");
    res.status(status).json({ data });
  } catch (e) {
    const code = e.constraint === "official_contest_scope_fk" ? "official_contest_not_found"
      : e.constraint === "official_credential_scope_fk" ? "official_not_found" : e.constraint;
    sendError(res, next, Object.hasOwn(errorStatus, code) ? inputError(code) : e);
  }
};

const action = needsReason => req => {
  if (!validId(req.params.id) || !keysOnly(req.body, needsReason ? ["reason"] : [])
      || (needsReason && !validText(req.body.reason, 500, 3))) {
    throw new HttpError(400, "invalid_official_action");
  }
  return req.body.reason?.trim();
};

async function contestAccess(c, actor, id) {
  const event = await one(c, "SELECT school_id FROM eduos_official_contest($1) WHERE district_id=$2",
    [id, actor.districtId]);
  if (!event || (actor.role !== "superintendent" && event.school_id !== actor.schoolId)) {
    throw inputError("official_contest_not_found");
  }
  return { ...event, ...await schoolAccess(c, actor, event.school_id) };
}

async function changeAssignment(c, req, reason, approve) {
  const actor = req.actor;
  const a = await one(c, `SELECT *, eduos_is_athletic_director(school_id) AS director
    FROM athletic_official_assignments WHERE id=$1`, [req.params.id]);
  if (!a) throw inputError("official_assignment_not_found");
  if (approve ? !superintendent(actor) || actor.userId === a.requested_by : !superintendent(actor) && !a.director) {
    throw new HttpError(403, "official_assignment_action_forbidden");
  }
  if (approve ? a.status !== "requested" : a.status === "withdrawn") {
    throw inputError("invalid_official_assignment_transition");
  }
  if (approve) {
    const { issue } = await one(c, "SELECT eduos_official_approval_error($1) AS issue", [a.id]);
    if (issue) throw inputError(issue);
  }
  const updated = await one(c, approve
    ? `UPDATE athletic_official_assignments SET status='approved', approved_by=$2
       WHERE id=$1 AND status=$3 RETURNING *`
    : `UPDATE athletic_official_assignments SET status='withdrawn', withdrawn_by=$2, withdraw_reason=$4
       WHERE id=$1 AND status=$3 RETURNING *`,
  approve ? [a.id, actor.userId, a.status] : [a.id, actor.userId, a.status, reason]);
  if (!updated) throw inputError("invalid_official_assignment_transition");
  await audit(c, req, approve ? "approve" : "withdraw", "athletic_official_assignment", a.id);
  return assignmentOut(updated);
}

export function registerAthleticOfficialRoutes(app) {
  const limiter = resource => rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => `${resource}:${req.actor.userId}` });
  const officialLimit = limiter("officials");
  const assignmentLimit = limiter("official-assignments");

  app.get(officials, requireSession, officialLimit, run(req => {
    if (Object.keys(req.query).length) throw new HttpError(400, "invalid_official_filter");
  }, async (c, req) => {
    if (!["principal", "superintendent"].includes(req.actor.role)
        && !(await one(c, "SELECT eduos_is_athletic_director(eduos_ctx_school()) AS director")).director) {
      throw new HttpError(403, "official_read_forbidden");
    }
    return (await rows(c, "SELECT * FROM athletic_officials ORDER BY recorded_at DESC, id")).map(officialOut);
  }));

  app.post(officials, requireSession, officialLimit, requireCsrf, run(req => parseOfficial(req.body), async (c, req, b) => {
    const actor = req.actor;
    if (!superintendent(actor)) throw new HttpError(403, "district_superintendent_only");
    if (b.staffUserId && !(await one(c, "SELECT eduos_official_staff_member($1,$2,NULL) AS staff",
      [actor.districtId, b.staffUserId])).staff) throw inputError("official_staff_membership");
    const o = await one(c, `INSERT INTO athletic_officials
      (district_id,association_ref,registration_ref,display_name,activity_scope,certified_from,certified_to,
       certification_evidence,staff_user_id,recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [actor.districtId, b.associationRef, b.registrationRef, b.displayName, b.activityScope, b.certifiedFrom,
      b.certifiedTo, b.certificationEvidence, b.staffUserId ?? null, actor.userId]);
    await audit(c, req, "record", "athletic_official", o.id);
    return officialOut(o);
  }, 201));

  app.post("/api/athletics/officials/:id/retire", requireSession, officialLimit, requireCsrf, run(action(true), async (c, req, reason) => {
    const { id } = req.params;
    const o = await one(c, "SELECT status FROM athletic_officials WHERE id=$1", [id]);
    if (!o) throw inputError("official_not_found");
    if (!superintendent(req.actor)) throw new HttpError(403, "district_superintendent_only");
    if (o.status !== "active") throw inputError("invalid_official_transition");
    const retired = await one(c, `UPDATE athletic_officials SET status='retired', retired_by=$2, retire_reason=$3
      WHERE id=$1 AND status='active' RETURNING *`, [id, req.actor.userId, reason]);
    if (!retired) throw inputError("invalid_official_transition");
    await audit(c, req, "retire", "athletic_official", retired.id);
    return officialOut(retired);
  }));

  app.get(assignments, requireSession, assignmentLimit, run(req => {
    if (Object.keys(req.query).some(key => key !== "contestId") || !validId(req.query.contestId)) {
      throw new HttpError(400, "invalid_official_assignment_filter");
    }
    return req.query.contestId;
  }, async (c, req, contestId) => {
    const event = await contestAccess(c, req.actor, contestId);
    if (!event.director && !["principal", "superintendent"].includes(req.actor.role)) {
      throw new HttpError(403, "official_assignment_read_forbidden");
    }
    return (await rows(c, `SELECT * FROM athletic_official_assignments WHERE contest_id=$1
      ORDER BY requested_at DESC, id`, [contestId])).map(assignmentOut);
  }));

  app.post(assignments, requireSession, assignmentLimit, requireCsrf, run(req => parseAssignment(req.body), async (c, req, b) => {
    const actor = req.actor;
    const event = await contestAccess(c, actor, b.contestId);
    if (!event.director) throw new HttpError(403, "athletic_director_only");
    if (!(await one(c, "SELECT id FROM athletic_officials WHERE id=$1", [b.officialId]))) throw inputError("official_not_found");
    const a = await one(c, `INSERT INTO athletic_official_assignments
      (district_id,school_id,contest_id,official_id,role,requested_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [actor.districtId, event.school_id, b.contestId, b.officialId, b.role, actor.userId]);
    await audit(c, req, "request", "athletic_official_assignment", a.id);
    return assignmentOut(a);
  }, 201));

  app.post("/api/athletics/official-assignments/:id/approve", requireSession, assignmentLimit, requireCsrf,
    run(action(false), (c, req) => changeAssignment(c, req, null, true)));
  app.post("/api/athletics/official-assignments/:id/withdraw", requireSession, assignmentLimit, requireCsrf,
    run(action(true), (c, req, reason) => changeAssignment(c, req, reason, false)));
}
