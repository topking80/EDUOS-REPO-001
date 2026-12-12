import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { schoolAccess, validDate, validText } from "./association-membership-routes.js";
import { audit, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

const groupings = "/api/athletics/competition-groupings";
const placements = "/api/athletics/competition-placements";
const groupingTypes = ["conference", "league", "region", "district", "section", "division", "subdivision"];
const bases = ["alignment", "classification", "conference_vote", "appeal"];
const dates = ["effectiveFrom", "effectiveTo"];
const groupingKeys = ["associationRef", "groupingType", "name", "parentGroupingId", "activityScope",
  "exclusive", ...dates, "recognitionEvidence"];
const placementKeys = ["schoolId", "groupingId", "activityId", ...dates, "basis", "basisEvidence"];
const validAssociation = ref => typeof ref === "string" && /^[a-z0-9][a-z0-9-]{1,79}$/.test(ref);
const validPeriod = b => validDate(b.effectiveFrom) && validDate(b.effectiveTo) && b.effectiveTo >= b.effectiveFrom;
const superintendent = actor => actor.role === "superintendent" && !actor.schoolId;

export function parseGrouping(body) {
  if (!keysOnly(body, groupingKeys) || !validAssociation(body.associationRef)
      || !groupingTypes.includes(body.groupingType) || !validText(body.name, 200)
      || (body.parentGroupingId != null && !validId(body.parentGroupingId))
      || !Array.isArray(body.activityScope) || body.activityScope.length < 1 || body.activityScope.length > 100
      || !body.activityScope.every(validId) || typeof body.exclusive !== "boolean"
      || !validPeriod(body) || !validText(body.recognitionEvidence, 500, 3)) {
    throw new HttpError(400, "invalid_competition_grouping");
  }
  const activityScope = body.activityScope.map(id => id.toLowerCase());
  if (new Set(activityScope).size !== activityScope.length) throw new HttpError(400, "competition_grouping_scope");
  const { parentGroupingId, ...grouping } = body;
  return { ...grouping, name: body.name.trim(), activityScope, recognitionEvidence: body.recognitionEvidence.trim(),
    ...(parentGroupingId == null ? {} : { parentGroupingId: parentGroupingId.toLowerCase() }) };
}

export function parsePlacement(body) {
  if (!keysOnly(body, placementKeys) || !validId(body.schoolId) || !validId(body.groupingId)
      || !validId(body.activityId) || !validPeriod(body)
      || !bases.includes(body.basis) || !validText(body.basisEvidence, 500, 3)) {
    throw new HttpError(400, "invalid_competition_placement");
  }
  return { ...body, schoolId: body.schoolId.toLowerCase(), groupingId: body.groupingId.toLowerCase(),
    activityId: body.activityId.toLowerCase(), basisEvidence: body.basisEvidence.trim() };
}

const groupingOut = g => ({
  id: g.id, associationRef: g.association_ref, groupingType: g.grouping_type, name: g.name,
  ...(g.parent_grouping_id === null ? {} : { parentGroupingId: g.parent_grouping_id }),
  activityScope: g.activity_scope, exclusive: g.exclusive, effectiveFrom: g.effective_from, effectiveTo: g.effective_to,
  recognitionEvidence: g.recognition_evidence, status: g.status, recordedBy: g.recorded_by, recordedAt: g.recorded_at,
  ...(g.retired_by === null ? {} : { retiredBy: g.retired_by, retiredAt: g.retired_at, retireReason: g.retire_reason }),
});

const placementOut = p => ({
  id: p.id, schoolId: p.school_id, groupingId: p.grouping_id, activityId: p.activity_id,
  effectiveFrom: p.effective_from, effectiveTo: p.effective_to, basis: p.basis, basisEvidence: p.basis_evidence,
  status: p.status, requestedBy: p.requested_by, requestedAt: p.requested_at,
  ...(p.approved_by === null ? {} : { approvedBy: p.approved_by, approvedAt: p.approved_at }),
  ...(p.withdrawn_by === null ? {} : { withdrawnBy: p.withdrawn_by, withdrawnAt: p.withdrawn_at, withdrawReason: p.withdraw_reason }),
});

const inputErrors = new Set(["competition_grouping_scope", "competition_grouping_parent", "competition_grouping_not_found",
  "competition_grouping_retired", "placement_outside_grouping_period", "invalid_placement_activity",
  "placement_expired", "placement_membership_required"]);
const inputError = code => new HttpError(
  code === "competition_grouping_not_found" ? 404 : code === "competition_placement_overlap" ? 409 : 400, code);

const run = (parse, handle, status = 200) => async (req, res, next) => {
  try {
    if (!req.actor.districtId) throw new HttpError(403, "district_membership_required");
    const input = parse(req);
    const data = await withTenantTransaction(req.actor, c => handle(c, req, input));
    res.setHeader("Cache-Control", "no-store");
    res.status(status).json({ data });
  } catch (e) {
    if (inputErrors.has(e.constraint)) e = inputError(e.constraint);
    if (e.code === "23P01") e = new HttpError(409, "competition_placement_overlap");
    sendError(res, next, e);
  }
};

const filter = (field, valid) => req => {
  if (Object.keys(req.query).some(key => key !== field) || !valid(req.query[field])) {
    throw new HttpError(400, "invalid_competition_filter");
  }
  return req.query[field].toLowerCase();
};

const action = needsReason => req => {
  if (!validId(req.params.id) || !keysOnly(req.body, needsReason ? ["reason"] : [])
      || (needsReason && !validText(req.body.reason, 500, 3))) {
    throw new HttpError(400, "invalid_competition_action");
  }
  return req.body.reason?.trim();
};

async function checkPlacement(c, districtId, schoolId, groupingId, activityId, from, to, approvalId) {
  const { issue } = await one(c, "SELECT eduos_competition_placement_error($1,$2,$3,$4,$5,$6,$7) AS issue",
    [districtId, schoolId, groupingId, activityId, from, to, approvalId]);
  if (issue) throw inputError(issue);
}

async function changePlacement(c, req, reason, approve) {
  const actor = req.actor;
  const p = await one(c, `SELECT *, eduos_is_athletic_director(school_id) AS director
    FROM school_competition_placements WHERE id=$1`, [req.params.id]);
  if (!p) throw new HttpError(404, "competition_placement_not_found");
  if (approve ? !superintendent(actor) || actor.userId === p.requested_by : !superintendent(actor) && !p.director) {
    throw new HttpError(403, "competition_placement_action_forbidden");
  }
  if (approve ? p.status !== "requested" : p.status === "withdrawn") {
    throw new HttpError(409, "invalid_competition_placement_transition");
  }
  if (approve) {
    await checkPlacement(c, actor.districtId, p.school_id, p.grouping_id, p.activity_id, p.effective_from, p.effective_to, p.id);
  }
  const updated = await one(c, approve
    ? `UPDATE school_competition_placements SET status='active', approved_by=$2
       WHERE id=$1 AND status=$3 RETURNING *`
    : `UPDATE school_competition_placements SET status='withdrawn', withdrawn_by=$2, withdraw_reason=$4
       WHERE id=$1 AND status=$3 RETURNING *`,
  approve ? [p.id, actor.userId, p.status] : [p.id, actor.userId, p.status, reason]);
  if (!updated) throw new HttpError(409, "invalid_competition_placement_transition");
  await audit(c, req, approve ? "approve" : "withdraw", "school_competition_placement", p.id);
  return placementOut(updated);
}

export function registerCompetitionGroupingRoutes(app) {
  const limiter = resource => rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => `${resource}:${req.actor.userId}` });

  const groupingLimit = limiter("competition-groupings");
  const placementLimit = limiter("competition-placements");

  app.get(groupings, requireSession, groupingLimit, run(filter("associationRef", validAssociation), async (c, req, ref) => {
    if (!["principal", "superintendent"].includes(req.actor.role)
        && !(await one(c, "SELECT eduos_is_athletic_director(eduos_ctx_school()) AS director")).director) {
      throw new HttpError(403, "competition_grouping_read_forbidden");
    }
    return (await rows(c, `SELECT * FROM athletic_competition_groupings WHERE association_ref=$1
      ORDER BY recorded_at DESC, id`, [ref])).map(groupingOut);
  }));

  app.post(groupings, requireSession, groupingLimit, requireCsrf, run(req => parseGrouping(req.body), async (c, req, b) => {
    const actor = req.actor;
    if (!superintendent(actor)) throw new HttpError(403, "district_superintendent_only");
    if (b.parentGroupingId) {
      const parent = await one(c, "SELECT association_ref, activity_scope FROM athletic_competition_groupings WHERE id=$1",
        [b.parentGroupingId]);
      if (!parent) throw new HttpError(404, "competition_grouping_not_found");
      if (parent.association_ref !== b.associationRef || !b.activityScope.every(id => parent.activity_scope.includes(id))) {
        throw new HttpError(400, "competition_grouping_parent");
      }
    }
    const g = await one(c, `INSERT INTO athletic_competition_groupings
      (district_id,association_ref,grouping_type,name,parent_grouping_id,activity_scope,exclusive,
       effective_from,effective_to,recognition_evidence,recorded_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [actor.districtId, b.associationRef, b.groupingType, b.name, b.parentGroupingId ?? null, b.activityScope, b.exclusive,
      b.effectiveFrom, b.effectiveTo, b.recognitionEvidence, actor.userId]);
    await audit(c, req, "record", "athletic_competition_grouping", g.id);
    return groupingOut(g);
  }, 201));

  app.post("/api/athletics/competition-groupings/:id/retire", requireSession, groupingLimit, requireCsrf, run(action(true), async (c, req, reason) => {
    const { id } = req.params;
    const g = await one(c, "SELECT status FROM athletic_competition_groupings WHERE id=$1", [id]);
    if (!g) throw new HttpError(404, "competition_grouping_not_found");
    if (!superintendent(req.actor)) throw new HttpError(403, "district_superintendent_only");
    if (g.status !== "active") throw new HttpError(409, "invalid_competition_grouping_transition");
    const retired = await one(c, `UPDATE athletic_competition_groupings SET status='retired', retired_by=$2, retire_reason=$3
      WHERE id=$1 AND status='active' RETURNING *`, [id, req.actor.userId, reason]);
    if (!retired) throw new HttpError(409, "invalid_competition_grouping_transition");
    await audit(c, req, "retire", "athletic_competition_grouping", retired.id);
    return groupingOut(retired);
  }));

  app.get(placements, requireSession, placementLimit, run(filter("schoolId", validId), async (c, req, schoolId) => {
    const school = await schoolAccess(c, req.actor, schoolId);
    if (!school.director && !["principal", "superintendent"].includes(req.actor.role)) {
      throw new HttpError(403, "competition_placement_read_forbidden");
    }
    return (await rows(c, `SELECT * FROM school_competition_placements WHERE school_id=$1
      ORDER BY requested_at DESC, id`, [schoolId])).map(placementOut);
  }));

  app.post(placements, requireSession, placementLimit, requireCsrf, run(req => parsePlacement(req.body), async (c, req, b) => {
    const actor = req.actor;
    if (!(await schoolAccess(c, actor, b.schoolId)).director) throw new HttpError(403, "athletic_director_only");
    await checkPlacement(c, actor.districtId, b.schoolId, b.groupingId, b.activityId, b.effectiveFrom, b.effectiveTo, null);
    const p = await one(c, `INSERT INTO school_competition_placements
      (district_id,school_id,grouping_id,activity_id,effective_from,effective_to,basis,basis_evidence,requested_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [actor.districtId, b.schoolId, b.groupingId, b.activityId, b.effectiveFrom, b.effectiveTo, b.basis, b.basisEvidence, actor.userId]);
    await audit(c, req, "request", "school_competition_placement", p.id);
    return placementOut(p);
  }, 201));

  app.post("/api/athletics/competition-placements/:id/approve", requireSession, placementLimit, requireCsrf,
    run(action(false), (c, req) => changePlacement(c, req, null, true)));
  app.post("/api/athletics/competition-placements/:id/withdraw", requireSession, placementLimit, requireCsrf,
    run(action(true), (c, req, reason) => changePlacement(c, req, reason, false)));
}
