import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, cleanText, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

const requestKeys = ["schoolId", "associationRef", "associationName", "activityScope",
  "membershipClass", "effectiveFrom", "effectiveTo"];
export const validDate = value => typeof value === "string" && /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
export const validText = (value, max, min = 1) => cleanText(value, max) && !value.includes("\0")
  && value.isWellFormed() && [...value.trim()].length >= min;

export function parseMembershipRequest(body) {
  if (!keysOnly(body, requestKeys) || !validId(body.schoolId)
      || typeof body.associationRef !== "string"
      || !/^[a-z0-9][a-z0-9-]{1,79}$/.test(body.associationRef)
      || !validText(body.associationName, 200, 2)
      || !Array.isArray(body.activityScope) || body.activityScope.length < 1 || body.activityScope.length > 100
      || !body.activityScope.every(validId)
      || (body.membershipClass != null && !validText(body.membershipClass, 100))
      || !validDate(body.effectiveFrom) || !validDate(body.effectiveTo) || body.effectiveTo < body.effectiveFrom) {
    throw new HttpError(400, "invalid_membership");
  }
  const activityScope = body.activityScope.map(id => id.toLowerCase());
  if (new Set(activityScope).size !== activityScope.length) throw new HttpError(400, "invalid_activity_scope");
  const { membershipClass, ...request } = body;
  return { ...request, schoolId: body.schoolId.toLowerCase(), associationName: body.associationName.trim(),
    activityScope, ...(membershipClass == null ? {} : { membershipClass: membershipClass.trim() }) };
}

const membershipOut = m => ({
  id: m.id, schoolId: m.school_id, associationRef: m.association_ref, associationName: m.association_name,
  activityScope: m.activity_scope, effectiveFrom: m.effective_from, effectiveTo: m.effective_to,
  status: m.status, requestedBy: m.requested_by, requestedAt: m.requested_at,
  ...(m.membership_class === null ? {} : { membershipClass: m.membership_class }),
  ...(m.approved_by === null ? {} : { approvedBy: m.approved_by, approvedAt: m.approved_at, approvalEvidence: m.approval_evidence }),
  ...(m.withdrawn_by === null ? {} : { withdrawnBy: m.withdrawn_by, withdrawnAt: m.withdrawn_at, withdrawReason: m.withdraw_reason }),
});

const run = (parse, handle, status = 200) => async (req, res, next) => {
  try {
    if (!req.actor.districtId) throw new HttpError(403, "district_membership_required");
    const input = parse(req);
    const data = await withTenantTransaction(req.actor, c => handle(c, req, input));
    res.setHeader("Cache-Control", "no-store");
    res.status(status).json({ data });
  } catch (e) {
    if (e.constraint === "membership_activity_scope") e = new HttpError(400, "invalid_activity_scope");
    if (e.constraint === "membership_expired") e = new HttpError(400, "membership_expired");
    if (e.code === "23P01") e = new HttpError(409, "membership_overlap");
    sendError(res, next, e);
  }
};

export async function schoolAccess(c, actor, id) {
  if (actor.role !== "superintendent" && actor.schoolId !== id) throw new HttpError(404, "school_not_found");
  const school = await one(c, "SELECT eduos_is_athletic_director(id) AS director FROM schools WHERE id=$1 AND district_id=$2",
    [id, actor.districtId]);
  if (!school) throw new HttpError(404, "school_not_found");
  return school;
}

const parseAction = field => req => {
  if (!validId(req.params.id) || !keysOnly(req.body, [field]) || !validText(req.body[field], 500, 3)) {
    throw new HttpError(400, "invalid_membership_action");
  }
  return req.body[field].trim();
};

async function changeMembership(c, req, text, approve) {
  const actor = req.actor;
  const m = await one(c, `SELECT status, requested_by, effective_to < eduos_school_today(school_id) AS expired,
      eduos_is_athletic_director(school_id) AS director
    FROM school_association_memberships WHERE id=$1`, [req.params.id]);
  if (!m) throw new HttpError(404, "membership_not_found");
  if (approve ? actor.role !== "superintendent" || actor.userId === m.requested_by
    : actor.role !== "superintendent" && !m.director) throw new HttpError(403, "membership_action_forbidden");
  if (approve ? m.status !== "requested" : m.status === "withdrawn") {
    throw new HttpError(409, "invalid_membership_transition");
  }
  if (approve && m.expired) throw new HttpError(400, "membership_expired");

  const updated = await one(c, approve
    ? `UPDATE school_association_memberships SET status='active', approved_by=$2, approval_evidence=$3
       WHERE id=$1 AND status=$4 RETURNING *`
    : `UPDATE school_association_memberships SET status='withdrawn', withdrawn_by=$2, withdraw_reason=$3
       WHERE id=$1 AND status=$4 RETURNING *`, [req.params.id, actor.userId, text, m.status]);
  if (!updated) throw new HttpError(409, "invalid_membership_transition");
  await audit(c, req, approve ? "approve" : "withdraw", "school_association_membership", updated.id);
  return membershipOut(updated);
}

export function registerAssociationMembershipRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => `association-memberships:${req.actor.userId}` });

  app.get("/api/athletics/association-memberships", requireSession, limiter, run(req => {
    if (Object.keys(req.query).some(key => key !== "schoolId") || !validId(req.query.schoolId)) {
      throw new HttpError(400, "invalid_school_id");
    }
    return req.query.schoolId.toLowerCase();
  }, async (c, req, schoolId) => {
    const school = await schoolAccess(c, req.actor, schoolId);
    if (!school.director && !["principal", "superintendent"].includes(req.actor.role)) {
      throw new HttpError(403, "membership_read_forbidden");
    }
    return (await rows(c, `SELECT * FROM school_association_memberships WHERE school_id=$1
      ORDER BY requested_at DESC, id`, [schoolId])).map(membershipOut);
  }));

  app.post("/api/athletics/association-memberships", requireSession, limiter, requireCsrf, run(
    req => parseMembershipRequest(req.body), async (c, req, b) => {
      if (!(await schoolAccess(c, req.actor, b.schoolId)).director) throw new HttpError(403, "athletic_director_only");
      const m = await one(c, `INSERT INTO school_association_memberships
        (district_id,school_id,association_ref,association_name,activity_scope,membership_class,effective_from,effective_to,requested_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [req.actor.districtId, b.schoolId, b.associationRef, b.associationName, b.activityScope,
        b.membershipClass ?? null, b.effectiveFrom, b.effectiveTo, req.actor.userId]);
      await audit(c, req, "request", "school_association_membership", m.id);
      return membershipOut(m);
    }, 201));

  app.post("/api/athletics/association-memberships/:id/approve", requireSession, limiter, requireCsrf,
    run(parseAction("approvalEvidence"), (c, req, text) => changeMembership(c, req, text, true)));
  app.post("/api/athletics/association-memberships/:id/withdraw", requireSession, limiter, requireCsrf,
    run(parseAction("reason"), (c, req, text) => changeMembership(c, req, text, false)));
}
