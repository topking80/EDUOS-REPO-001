import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";
import { enqueueNotifications, registerNotificationKind } from "./notify.js";

const STAFF = ["teacher", "aide", "nurse", "driver", "bus_driver", "sro", "librarian",
  "counselor", "maintenance", "lunch_staff", "coach", "school_secretary", "principal"];
const MANAGERS = ["superintendent", "principal", "counselor"];
const CATEGORIES = ["academic", "attendance", "behavior", "social_emotional", "family", "health", "other"];
const TEAM_TYPES = ["mtss", "rti", "student_support", "other"];
const REFERRAL_STATES = ["open", "triaged", "assigned", "in_progress", "resolved", "closed", "declined"];
const PLAN_STATES = ["draft", "active", "on_hold", "completed", "closed"];
const own = (value, key) => Object.hasOwn(value, key);
const isRecord = value => value && typeof value === "object" && !Array.isArray(value)
  && Object.getPrototypeOf(value) === Object.prototype;
const validKeys = (value, keys) => isRecord(value) && Object.keys(value).every(key => keys.includes(key));
const clean = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const validDate = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const validTimestamp = value => {
  if (typeof value !== "string") return false;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  return Boolean(match && validDate(match[1]) && Number(match[2]) < 24
    && Number(match[3]) < 60 && Number(match[4]) < 60 && Number.isFinite(Date.parse(value)));
};
const isManager = actor => MANAGERS.includes(actor?.role);
const isCounselor = actor => actor?.role === "counselor";
const isStaff = actor => STAFF.includes(actor?.role);

const teamResult = row => ({
  id: row.id,
  schoolId: row.school_id,
  name: row.name,
  teamType: row.team_type,
  status: row.status,
  ...(row.members ? { members: row.members.map(member => ({
    userId: member.user_id,
    teamRole: member.team_role,
    status: member.status
  })) } : {})
});
const referralResult = row => ({
  id: row.id,
  schoolId: row.school_id,
  studentId: row.student_id,
  ...(row.student_name ? { studentName: row.student_name } : {}),
  referredBy: row.referred_by,
  category: row.category,
  urgency: row.urgency,
  description: row.description,
  status: row.status,
  ...(row.assigned_to ? { assignedTo: row.assigned_to } : {}),
  ...(row.team_id ? { teamId: row.team_id } : {}),
  ...(row.outcome_note ? { outcomeNote: row.outcome_note } : {}),
  ...(row.triaged_at ? { triagedAt: row.triaged_at } : {}),
  ...(row.assigned_at ? { assignedAt: row.assigned_at } : {}),
  ...(row.resolved_at ? { resolvedAt: row.resolved_at } : {}),
  ...(row.closed_at ? { closedAt: row.closed_at } : {}),
  createdAt: row.created_at,
  updatedAt: row.updated_at
});
const planResult = row => ({
  id: row.id,
  schoolId: row.school_id,
  studentId: row.student_id,
  ...(row.student_name ? { studentName: row.student_name } : {}),
  ...(row.referral_id ? { referralId: row.referral_id } : {}),
  ...(row.team_id ? { teamId: row.team_id } : {}),
  leadUserId: row.lead_user_id,
  tier: row.tier,
  focusArea: row.focus_area,
  goals: row.goals,
  startDate: row.start_date,
  reviewDate: row.review_date,
  status: row.status,
  ...(row.activated_at ? { activatedAt: row.activated_at } : {}),
  ...(row.completed_at ? { completedAt: row.completed_at } : {}),
  ...(row.closed_at ? { closedAt: row.closed_at } : {}),
  createdAt: row.created_at,
  updatedAt: row.updated_at
});
const sessionResult = row => ({
  id: row.id,
  studentId: row.student_id,
  planId: row.plan_id,
  loggedBy: row.logged_by,
  sessionKind: row.session_kind,
  startedAt: row.started_at,
  ...(row.ended_at ? { endedAt: row.ended_at } : {}),
  ...(row.summary !== null ? { summary: row.summary } : {}),
  createdAt: row.created_at
});
const noteResult = row => ({
  id: row.id,
  studentId: row.student_id,
  ...(row.referral_id ? { referralId: row.referral_id } : {}),
  ...(row.plan_id ? { planId: row.plan_id } : {}),
  authorUserId: row.author_user_id,
  note: row.note,
  createdAt: row.created_at
});

const validMeasurement = value => Number.isFinite(value) && Math.abs(value) <= 1e9;
const progressText = (value, max) => clean(value, max) && value.isWellFormed() && !value.includes("\0");

export function validateInterventionProgress(action, params, body) {
  if (!validId(params.id) || ((action === "retire" || action === "point") && !validId(params.measureId))) {
    throw new HttpError(400, "invalid_id");
  }
  if (action === "create" && (!validKeys(body, ["name", "unit", "baseline", "target", "direction"])
    || !progressText(body.name, 120) || !progressText(body.unit, 40)
    || !validMeasurement(body.baseline) || !validMeasurement(body.target)
    || !((body.direction === "increase" && body.target > body.baseline)
      || (body.direction === "decrease" && body.target < body.baseline)))) {
    throw new HttpError(400, "invalid_measure");
  }
  if (action === "retire" && (!validKeys(body, ["retire_reason"]) || !progressText(body.retire_reason, 500))) {
    throw new HttpError(400, "invalid_retire_reason");
  }
  if (action === "point" && (!validKeys(body, ["observed_on", "value", "note"])
    || !validDate(body.observed_on) || body.observed_on.startsWith("0000")
    || !validMeasurement(body.value) || (own(body, "note") && !progressText(body.note, 500)))) {
    throw new HttpError(400, "invalid_point");
  }
}

const measureResult = ({ active_slot, retire_reason, retired_by, retired_at, ...measure }) => ({
  ...measure,
  baseline: Number(measure.baseline),
  target: Number(measure.target),
  ...(retired_at ? { retired_at, retired_by, retire_reason } : {})
});
const pointResult = ({ note, recorded_at, ...point }) => ({
  ...point,
  recorded_at: new Date(recorded_at).toISOString(),
  value: Number(point.value),
  ...(note === null ? {} : { note })
});

async function progressPlan(client, id) {
  const plan = await one(client, `
    SELECT id, district_id, school_id, student_id, status, start_date::text, eduos_school_today(school_id)::text AS today
    FROM student_support_plans
    WHERE id = $1 AND eduos_intervention_progress_access(school_id, lead_user_id, team_id)
  `, [id]);
  if (!plan) throw new HttpError(404, "plan_not_found");
  return plan;
}

async function progressMeasure(client, planId, measureId) {
  const measure = await one(client, `
    SELECT status FROM support_plan_measures WHERE plan_id = $1 AND id = $2
  `, [planId, measureId]);
  if (!measure) throw new HttpError(404, "measure_not_found");
  if (measure.status !== "active") throw new HttpError(409, "measure_not_active");
}

const wrap = fn => async (req, res, next) => {
  try {
    const data = await withTenantTransaction(req.actor, client => fn(client, req));
    res.setHeader("Cache-Control", "no-store");
    res.status(req.method === "POST" ? 201 : 200).json({ data });
  } catch (error) {
    if (error?.code === "23514") {
      if (error.constraint === "plan_start_after_first_observation") {
        return res.status(409).json({ error: "plan_start_after_first_observation" });
      }
      const code = /plan review date/i.test(error.message) ? "invalid_review_date"
        : /plan not active|session.*active/i.test(error.message) ? "plan_not_active"
          : /outcome required/i.test(error.message) ? "outcome_required"
            : /transition|terminal/i.test(error.message) ? "invalid_transition" : "invalid_state";
      return res.status(409).json({ error: code });
    }
    if (error?.code === "23505") return res.status(409).json({ error: "duplicate" });
    if (error?.code === "23503") return res.status(400).json({ error: "invalid_reference" });
    if (error?.code === "42501") return res.status(403).json({ error: "forbidden" });
    if (error?.code?.startsWith("22")) return res.status(400).json({ error: "invalid_input" });
    sendError(res, next, error);
  }
};

export function registerCounselorInterventionsRoutes(app) {
  registerNotificationKind("student_support");
  const limit = rateLimit({
    windowMs: 60000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: req => `interventions:${req.actor?.userId}`
  });
  const route = (method, path, handler, write = false) => app[method](path,
    requireSession, limit, ...(write ? [requireCsrf] : []), wrap(handler));
  const requireManager = req => {
    if (!isManager(req.actor)) throw new HttpError(403, "forbidden");
  };
  const requireStaff = req => {
    if (!isStaff(req.actor)) throw new HttpError(403, "forbidden");
  };
  const requireCounselor = req => {
    if (!isCounselor(req.actor)) throw new HttpError(403, "forbidden");
  };

  route("get", "/api/interventions/people", async (client, req) => {
    if (!isStaff(req.actor) && !isManager(req.actor)) throw new HttpError(403, "forbidden");
    if (req.query.schoolId && !validId(req.query.schoolId)) throw new HttpError(400, "invalid_school");
    const schoolId = req.actor.role === "superintendent" ? req.query.schoolId ?? null : req.actor.schoolId;
    if (!schoolId && req.actor.role !== "superintendent") throw new HttpError(403, "forbidden");
    const students = await rows(client, `
      SELECT s.id, s.school_id, s.grade_level, s.display_name
      FROM students s
      WHERE s.district_id = $1 AND s.records_deleted_at IS NULL
        AND ($2::uuid IS NULL OR s.school_id = $2)
      ORDER BY s.display_name
    `, [req.actor.districtId, schoolId]);
    const staff = await rows(client, `
      SELECT u.id, m.school_id, m.role, u.display_name
      FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.district_id = $1 AND m.status = 'active' AND u.status = 'active'
        AND m.role NOT IN ('parent', 'pupil', 'chief_of_staff')
        AND ($2::uuid IS NULL OR m.school_id = $2)
      ORDER BY u.display_name
    `, [req.actor.districtId, schoolId]);
    await audit(client, req, "read", "intervention_people", schoolId ?? req.actor.districtId);
    return {
      students: students.map(row => ({ id: row.id, displayName: row.display_name, schoolId: row.school_id, ...(row.grade_level == null ? {} : { grade: row.grade_level }) })),
      staff: staff.map(row => ({ id: row.id, displayName: row.display_name, role: row.role, schoolId: row.school_id }))
    };
  });

  route("get", "/api/interventions/teams", async (client, req) => {
    if (!isManager(req.actor) && !isStaff(req.actor)) throw new HttpError(403, "forbidden");
    const teams = await rows(client, `
      SELECT id, school_id, name, team_type, status
      FROM support_teams
      ORDER BY name
    `);
    const members = await rows(client, `
      SELECT team_id, user_id, team_role, status
      FROM support_team_members
      ORDER BY team_id, user_id
    `);
    const byTeam = new Map();
    for (const member of members) {
      if (!byTeam.has(member.team_id)) byTeam.set(member.team_id, []);
      byTeam.get(member.team_id).push(member);
    }
    return teams.map(team => teamResult({ ...team, members: byTeam.get(team.id) ?? [] }));
  });

  route("post", "/api/interventions/teams", async (client, req) => {
    const body = req.body;
    if (!validKeys(body, ["schoolId", "name", "teamType"]) || !clean(body.name, 120)
      || !TEAM_TYPES.includes(body.teamType) || (body.schoolId !== undefined && !validId(body.schoolId))) {
      throw new HttpError(400, "invalid_team");
    }
    requireManager(req);
    const schoolId = req.actor.role === "superintendent" ? body.schoolId : req.actor.schoolId;
    if (!schoolId) throw new HttpError(400, "school_required");
    const team = await one(client, `
      INSERT INTO support_teams (district_id, school_id, name, team_type, created_by)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING id, school_id, name, team_type, status
    `, [req.actor.districtId, schoolId, body.name.trim(), body.teamType, req.actor.userId]);
    await audit(client, req, "create", "support_teams", team.id);
    return teamResult(team);
  }, true);

  route("patch", "/api/interventions/teams/:id", async (client, req) => {
    const body = req.body;
    if (!validId(req.params.id) || !validKeys(body, ["name", "teamType", "status"]) || !Object.keys(body).length
      || (own(body, "name") && !clean(body.name, 120))
      || (own(body, "teamType") && !TEAM_TYPES.includes(body.teamType))
      || (own(body, "status") && !["active", "inactive"].includes(body.status))) {
      throw new HttpError(400, "invalid_team");
    }
    requireManager(req);
    const team = await one(client, `
      UPDATE support_teams
      SET name = coalesce($2, name), team_type = coalesce($3, team_type),
          status = coalesce($4, status), updated_at = now()
      WHERE id = $1
      RETURNING id, school_id, name, team_type, status
    `, [req.params.id, body.name?.trim() ?? null, body.teamType ?? null, body.status ?? null]);
    if (!team) throw new HttpError(404, "team_not_found");
    await audit(client, req, "update", "support_teams", team.id);
    return teamResult(team);
  }, true);

  route("post", "/api/interventions/teams/:id/members", async (client, req) => {
    const body = req.body;
    if (!validId(req.params.id) || !validKeys(body, ["userId", "teamRole"])
      || !validId(body.userId) || !["lead", "member"].includes(body.teamRole)) {
      throw new HttpError(400, "invalid_member");
    }
    requireManager(req);
    const eligible = await one(client, `
      SELECT eduos_intervention_staff(t.school_id, $2) AS active_staff
      FROM support_teams t
      WHERE t.id = $1
    `, [req.params.id, body.userId]);
    if (!eligible) throw new HttpError(404, "team_not_found");
    if (!eligible.active_staff) throw new HttpError(400, "active_staff_required");
    const member = await one(client, `
      INSERT INTO support_team_members (
        team_id, district_id, school_id, user_id, team_role, added_by
      )
      SELECT id, district_id, school_id, $2, $3, $4
      FROM support_teams
      WHERE id = $1
      RETURNING team_id, user_id, team_role, status
    `, [req.params.id, body.userId, body.teamRole, req.actor.userId]);
    if (!member) throw new HttpError(404, "team_not_found");
    await audit(client, req, "create", "support_team_members", member.team_id);
    return { teamId: member.team_id, userId: member.user_id, teamRole: member.team_role, status: member.status };
  }, true);

  route("patch", "/api/interventions/teams/:id/members/:userId", async (client, req) => {
    const body = req.body;
    if (!validId(req.params.id) || !validId(req.params.userId)
      || !validKeys(body, ["teamRole", "status"]) || !Object.keys(body).length
      || (own(body, "teamRole") && !["lead", "member"].includes(body.teamRole))
      || (own(body, "status") && !["active", "inactive"].includes(body.status))) {
      throw new HttpError(400, "invalid_member");
    }
    requireManager(req);
    const member = await one(client, `
      UPDATE support_team_members
      SET team_role = coalesce($3, team_role), status = coalesce($4, status), updated_at = now()
      WHERE team_id = $1 AND user_id = $2
      RETURNING team_id, user_id, team_role, status
    `, [req.params.id, req.params.userId, body.teamRole ?? null, body.status ?? null]);
    if (!member) throw new HttpError(404, "member_not_found");
    await audit(client, req, "update", "support_team_members", member.team_id);
    return { teamId: member.team_id, userId: member.user_id, teamRole: member.team_role, status: member.status };
  }, true);

  route("get", "/api/interventions/referrals", async (client, req) => {
    if (!isStaff(req.actor) && !isManager(req.actor)) throw new HttpError(403, "forbidden");
    if (req.query.status && !REFERRAL_STATES.includes(req.query.status)) throw new HttpError(400, "invalid_status");
    if (req.query.studentId && !validId(req.query.studentId)) throw new HttpError(400, "invalid_student");
    const result = await rows(client, `
      SELECT r.id, r.school_id, r.student_id, s.display_name AS student_name, r.referred_by, r.category,
        r.urgency, r.description, r.status, r.assigned_to, r.team_id, r.outcome_note, r.triaged_at,
        r.assigned_at, r.resolved_at, r.closed_at, r.created_at, r.updated_at
      FROM student_referrals r LEFT JOIN students s ON s.id = r.student_id
      WHERE ($1::text IS NULL OR r.status = $1)
        AND ($2::uuid IS NULL OR r.student_id = $2)
      ORDER BY r.created_at DESC
    `, [req.query.status ?? null, req.query.studentId ?? null]);
    return result.map(referralResult);
  });

  route("post", "/api/interventions/referrals", async (client, req) => {
    const body = req.body;
    if (!validKeys(body, ["studentId", "category", "urgency", "description"])
      || !validId(body.studentId) || !CATEGORIES.includes(body.category)
      || !["routine", "priority", "urgent"].includes(body.urgency) || !clean(body.description, 2000)) {
      throw new HttpError(400, "invalid_referral");
    }
    requireStaff(req);
    if (!req.actor.schoolId) throw new HttpError(403, "forbidden");
    const referral = await one(client, `
      INSERT INTO student_referrals (
        district_id, school_id, student_id, referred_by, category, urgency, description
      )
      SELECT $1, s.school_id, s.id, $2, $3, $4, $5
      FROM students s
      WHERE s.id = $6 AND s.district_id = $1 AND s.school_id = $7
        AND s.records_deleted_at IS NULL
      RETURNING id, school_id, student_id, referred_by, category, urgency, description, status,
        assigned_to, team_id, outcome_note, triaged_at, assigned_at, resolved_at, closed_at,
        created_at, updated_at
    `, [req.actor.districtId, req.actor.userId, body.category, body.urgency,
      body.description.trim(), body.studentId, req.actor.schoolId]);
    if (!referral) throw new HttpError(404, "student_not_found");
    await audit(client, req, "create", "student_referrals", referral.id);
    return referralResult(referral);
  }, true);

  route("patch", "/api/interventions/referrals/:id", async (client, req) => {
    const body = req.body;
    if (!validId(req.params.id) || !validKeys(body, ["status", "assignedTo", "teamId", "outcomeNote"])
      || !REFERRAL_STATES.includes(body.status)
      || (own(body, "assignedTo") && body.assignedTo !== null && !validId(body.assignedTo))
      || (own(body, "teamId") && body.teamId !== null && !validId(body.teamId))
      || (own(body, "outcomeNote") && body.outcomeNote !== null && !clean(body.outcomeNote, 1000))) {
      throw new HttpError(400, "invalid_referral");
    }
    if (!isManager(req.actor) && !isStaff(req.actor)) {
      throw new HttpError(403, "forbidden");
    }
    const updated = await one(client, `
      WITH prev AS MATERIALIZED (
        SELECT id, assigned_to FROM student_referrals WHERE id = $1 FOR UPDATE
      )
      UPDATE student_referrals AS current
      SET status = $2,
          assigned_to = CASE WHEN $3 THEN $4::uuid ELSE current.assigned_to END,
          team_id = CASE WHEN $5 THEN $6::uuid ELSE current.team_id END,
          outcome_note = CASE WHEN $7 THEN $8::text ELSE current.outcome_note END
      FROM prev
      WHERE current.id = prev.id
      RETURNING current.id, current.district_id, current.school_id, current.student_id,
        current.referred_by, current.category, current.urgency, current.description, current.status,
        current.assigned_to, current.team_id, current.outcome_note, current.triaged_at,
        current.assigned_at, current.resolved_at, current.closed_at, current.created_at,
        current.updated_at, prev.assigned_to AS previous_assignee
    `, [req.params.id, body.status, own(body, "assignedTo"), body.assignedTo ?? null,
      own(body, "teamId"), body.teamId ?? null, own(body, "outcomeNote"), body.outcomeNote ?? null]);
    if (!updated) throw new HttpError(404, "referral_not_found");
    const { previous_assignee: previousAssignee, ...referral } = updated;
    if (own(body, "assignedTo") && body.assignedTo
      && body.assignedTo !== previousAssignee && body.assignedTo !== req.actor.userId) {
      await enqueueNotifications(client, {
        districtId: referral.district_id,
        schoolId: referral.school_id,
        recipients: [body.assignedTo],
        kind: "student_support",
        title: "A student support referral was assigned",
        body: "A student support referral has been assigned to you.",
        refType: "student_referral",
        refId: referral.id
      });
    }
    await audit(client, req, "update", "student_referrals", referral.id);
    return referralResult(referral);
  }, true);

  route("get", "/api/interventions/plans", async (client, req) => {
    if (!isStaff(req.actor) && !isManager(req.actor)) throw new HttpError(403, "forbidden");
    if (req.query.status && !PLAN_STATES.includes(req.query.status)) throw new HttpError(400, "invalid_status");
    if (req.query.studentId && !validId(req.query.studentId)) throw new HttpError(400, "invalid_student");
    const plans = await rows(client, `
      SELECT p.id, p.school_id, p.student_id, s.display_name AS student_name, p.referral_id, p.team_id,
        p.lead_user_id, p.tier, p.focus_area, p.goals, p.start_date, p.review_date, p.status,
        p.activated_at, p.completed_at, p.closed_at, p.created_at, p.updated_at
      FROM student_support_plans p LEFT JOIN students s ON s.id = p.student_id
      WHERE ($1::text IS NULL OR p.status = $1)
        AND ($2::uuid IS NULL OR p.student_id = $2)
      ORDER BY p.created_at DESC
    `, [req.query.status ?? null, req.query.studentId ?? null]);
    return plans.map(planResult);
  });

  route("post", "/api/interventions/plans", async (client, req) => {
    const body = req.body;
    if (!validKeys(body, ["studentId", "referralId", "teamId", "leadUserId", "tier", "focusArea",
      "goals", "startDate", "reviewDate", "status"]) || !validId(body.studentId)
      || !validId(body.leadUserId) || !CATEGORIES.includes(body.focusArea)
      || !Number.isInteger(body.tier) || body.tier < 1 || body.tier > 3 || !clean(body.goals, 2000)
      || !validDate(body.startDate) || !validDate(body.reviewDate) || body.reviewDate < body.startDate
      || (body.referralId != null && !validId(body.referralId))
      || (body.teamId != null && !validId(body.teamId))
      || (body.status !== undefined && !["draft", "active"].includes(body.status))) {
      throw new HttpError(400, "invalid_plan");
    }
    requireManager(req);
    const plan = await one(client, `
      INSERT INTO student_support_plans (
        district_id, school_id, student_id, referral_id, team_id, lead_user_id, tier,
        focus_area, goals, start_date, review_date, status, created_by
      )
      SELECT $1, s.school_id, s.id, $3, $4, $5, $6, $7, $8, $9, $10, coalesce($11, 'draft'), $2
      FROM students s
      WHERE s.id = $12 AND s.district_id = $1
        AND s.records_deleted_at IS NULL
        AND ($13::uuid IS NULL OR s.school_id = $13)
      RETURNING id, school_id, student_id, referral_id, team_id, lead_user_id, tier, focus_area,
        goals, start_date, review_date, status, activated_at, completed_at, closed_at,
        created_at, updated_at
    `, [req.actor.districtId, req.actor.userId, body.referralId ?? null, body.teamId ?? null,
      body.leadUserId, body.tier, body.focusArea, body.goals.trim(), body.startDate,
      body.reviewDate, body.status ?? null, body.studentId, req.actor.schoolId]);
    if (!plan) throw new HttpError(404, "student_not_found");
    await audit(client, req, "create", "student_support_plans", plan.id);
    return planResult(plan);
  }, true);

  route("patch", "/api/interventions/plans/:id", async (client, req) => {
    const body = req.body;
    const keys = ["status", "goals", "reviewDate", "startDate", "tier", "focusArea", "teamId", "leadUserId"];
    if (!validId(req.params.id) || !validKeys(body, keys) || !Object.keys(body).length
      || (own(body, "status") && !PLAN_STATES.includes(body.status))
      || (own(body, "goals") && !clean(body.goals, 2000))
      || (own(body, "reviewDate") && !validDate(body.reviewDate))
      || (own(body, "startDate") && !validDate(body.startDate))
      || (own(body, "tier") && (!Number.isInteger(body.tier) || body.tier < 1 || body.tier > 3))
      || (own(body, "focusArea") && !CATEGORIES.includes(body.focusArea))
      || (own(body, "teamId") && body.teamId !== null && !validId(body.teamId))
      || (own(body, "leadUserId") && !validId(body.leadUserId))) {
      throw new HttpError(400, "invalid_plan");
    }
    const current = await one(client, `
      SELECT start_date, review_date
      FROM student_support_plans
      WHERE id = $1
    `, [req.params.id]);
    if (!current) throw new HttpError(404, "plan_not_found");
    const startDate = body.startDate ?? String(current.start_date).slice(0, 10);
    const reviewDate = body.reviewDate ?? String(current.review_date).slice(0, 10);
    if (reviewDate < startDate) throw new HttpError(400, "invalid_review_date");
    const plan = await one(client, `
      UPDATE student_support_plans
      SET status = coalesce($2, status), goals = coalesce($3, goals),
          review_date = coalesce($4::date, review_date), start_date = coalesce($5::date, start_date),
          tier = coalesce($6, tier), focus_area = coalesce($7, focus_area),
          team_id = CASE WHEN $8 THEN $9::uuid ELSE team_id END,
          lead_user_id = coalesce($10, lead_user_id)
      WHERE id = $1
      RETURNING id, school_id, student_id, referral_id, team_id, lead_user_id, tier, focus_area,
        goals, start_date, review_date, status, activated_at, completed_at, closed_at,
        created_at, updated_at
    `, [req.params.id, body.status ?? null, body.goals?.trim() ?? null,
      body.reviewDate ?? null, body.startDate ?? null, body.tier ?? null, body.focusArea ?? null,
      own(body, "teamId"), body.teamId ?? null, body.leadUserId ?? null]);
    if (!plan) throw new HttpError(404, "plan_not_found");
    await audit(client, req, "update", "student_support_plans", plan.id);
    return planResult(plan);
  }, true);

  route("get", "/api/interventions/plans/:id/sessions", async (client, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_plan");
    const visiblePlan = await one(client, `
      SELECT id FROM student_support_plans WHERE id = $1
    `, [req.params.id]);
    if (!visiblePlan) throw new HttpError(404, "plan_not_found");
    const sessions = await rows(client, `
      SELECT id, student_id, plan_id, logged_by, session_kind, started_at, ended_at, summary, created_at
      FROM support_plan_sessions
      WHERE plan_id = $1
      ORDER BY started_at DESC
    `, [req.params.id]);
    return sessions.map(sessionResult);
  });

  route("post", "/api/interventions/plans/:id/sessions", async (client, req) => {
    const body = req.body;
    if (!validId(req.params.id) || !validKeys(body, ["sessionKind", "startedAt", "endedAt", "summary"])
      || !["session", "check_in", "group", "observation"].includes(body.sessionKind)
      || !validTimestamp(body.startedAt)
      || (own(body, "endedAt") && body.endedAt !== null
        && validTimestamp(body.startedAt) && Date.parse(body.endedAt) <= Date.parse(body.startedAt))
      || (own(body, "endedAt") && body.endedAt !== null && !validTimestamp(body.endedAt))
      || (body.summary !== undefined && body.summary !== null
        && (typeof body.summary !== "string" || body.summary.length > 1000))) {
      throw new HttpError(400, "invalid_session");
    }
    const visiblePlan = await one(client, `
      SELECT status FROM student_support_plans WHERE id = $1
    `, [req.params.id]);
    if (!visiblePlan) throw new HttpError(404, "plan_not_found");
    if (visiblePlan.status !== "active") throw new HttpError(409, "plan_not_active");
    const session = await one(client, `
      INSERT INTO support_plan_sessions (
        district_id, school_id, student_id, plan_id, logged_by, session_kind,
        started_at, ended_at, summary
      )
      SELECT district_id, school_id, student_id, id, $2, $3, $4, $5, $6
      FROM student_support_plans
      WHERE id = $1 AND status = 'active'
      RETURNING id, student_id, plan_id, logged_by, session_kind, started_at, ended_at, summary, created_at
    `, [req.params.id, req.actor.userId, body.sessionKind, body.startedAt,
      body.endedAt ?? null, body.summary?.trim() ?? null]);
    if (!session) throw new HttpError(404, "plan_not_found");
    await audit(client, req, "create", "support_plan_sessions", session.id);
    return sessionResult(session);
  }, true);

  route("get", "/api/interventions/plans/:id/measures", async (client, req) => {
    validateInterventionProgress("list", req.params);
    const plan = await progressPlan(client, req.params.id);
    const result = await rows(client, `
      SELECT m.*, to_jsonb(p) AS point,
        CASE WHEN m.direction = 'increase' THEN p.value >= m.target ELSE p.value <= m.target END AS met_target
      FROM support_plan_measures m
      LEFT JOIN support_plan_progress_points p ON p.measure_id = m.id
      WHERE m.plan_id = $1
      ORDER BY m.created_at, m.id, p.observed_on
    `, [plan.id]);
    const measures = new Map();
    for (const { point, met_target, ...row } of result) {
      if (!measures.has(row.id)) {
        measures.set(row.id, { ...measureResult(row), points: [], summary: { points_count: 0, met_target: false } });
      }
      if (point) {
        const measure = measures.get(row.id);
        const observed = pointResult(point);
        measure.points.push(observed);
        measure.summary = { points_count: measure.points.length, latest_value: observed.value, met_target };
      }
    }
    return [...measures.values()];
  });

  route("post", "/api/interventions/plans/:id/measures", async (client, req) => {
    validateInterventionProgress("create", req.params, req.body);
    const plan = await progressPlan(client, req.params.id);
    if (plan.status !== "active") throw new HttpError(409, "plan_not_active");
    const { count } = await one(client, `
      SELECT count(*) FROM support_plan_measures WHERE plan_id = $1 AND status = 'active'
    `, [plan.id]);
    if (Number(count) >= 5) throw new HttpError(409, "measure_limit_reached");
    const { name, unit, baseline, target, direction } = req.body;
    const measure = await one(client, `
      INSERT INTO support_plan_measures
        (district_id, school_id, student_id, plan_id, created_by, name, unit, baseline, target, direction)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING *
    `, [plan.district_id, plan.school_id, plan.student_id, plan.id, req.actor.userId,
      name.trim(), unit.trim(), baseline, target, direction]);
    await audit(client, req, "create", "support_plan_measures", measure.id);
    return measureResult(measure);
  }, true);

  route("post", "/api/interventions/plans/:id/measures/:measureId/retire", async (client, req) => {
    validateInterventionProgress("retire", req.params, req.body);
    const plan = await progressPlan(client, req.params.id);
    await progressMeasure(client, plan.id, req.params.measureId);
    const measure = await one(client, `
      UPDATE support_plan_measures SET status = 'retired', retired_by = $3, retire_reason = $4
      WHERE plan_id = $1 AND id = $2 AND status = 'active'
      RETURNING *
    `, [plan.id, req.params.measureId, req.actor.userId, req.body.retire_reason.trim()]);
    if (!measure) throw new HttpError(409, "measure_not_active");
    await audit(client, req, "retire", "support_plan_measures", measure.id);
    return measureResult(measure);
  }, true);

  route("post", "/api/interventions/plans/:id/measures/:measureId/points", async (client, req) => {
    validateInterventionProgress("point", req.params, req.body);
    const plan = await progressPlan(client, req.params.id);
    if (plan.status !== "active") throw new HttpError(409, "plan_not_active");
    await progressMeasure(client, plan.id, req.params.measureId);
    const { observed_on, value, note } = req.body;
    if (observed_on < plan.start_date || observed_on > plan.today) {
      throw new HttpError(400, "invalid_observation_date");
    }
    const point = await one(client, `
      INSERT INTO support_plan_progress_points
        (district_id, school_id, student_id, plan_id, measure_id, recorded_by, observed_on, value, note)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *, observed_on::text AS observed_on
    `, [plan.district_id, plan.school_id, plan.student_id, plan.id, req.params.measureId, req.actor.userId,
      observed_on, value, note?.trim() ?? null]);
    await audit(client, req, "create", "support_plan_progress_points", point.id);
    return pointResult(point);
  }, true);

  route("get", "/api/interventions/case-notes", async (client, req) => {
    requireCounselor(req);
    if (!validId(req.query.studentId)) throw new HttpError(400, "student_required");
    const activeCounselor = await one(client, `
      SELECT eduos_intervention_staff($1, $2) AS active_staff
    `, [req.actor.schoolId, req.actor.userId]);
    if (!activeCounselor?.active_staff) throw new HttpError(403, "forbidden");
    const visibleStudent = await one(client, `
      SELECT id
      FROM students
      WHERE id = $1 AND district_id = $2 AND school_id = $3
        AND records_deleted_at IS NULL
    `, [req.query.studentId, req.actor.districtId, req.actor.schoolId]);
    if (!visibleStudent) throw new HttpError(403, "forbidden");
    const notes = await rows(client, `
      SELECT id, student_id, referral_id, plan_id, author_user_id, note, created_at
      FROM counselor_case_notes
      WHERE student_id = $1
      ORDER BY created_at DESC
    `, [req.query.studentId]);
    await audit(client, req, "read", "counselor_case_notes", req.query.studentId);
    return notes.map(noteResult);
  });

  route("post", "/api/interventions/case-notes", async (client, req) => {
    const body = req.body;
    if (!validKeys(body, ["studentId", "note", "referralId", "planId"])
      || !validId(body.studentId) || !clean(body.note, 4000)
      || (body.referralId != null && !validId(body.referralId))
      || (body.planId != null && !validId(body.planId))) {
      throw new HttpError(400, "invalid_note");
    }
    requireCounselor(req);
    const note = await one(client, `
      INSERT INTO counselor_case_notes (
        district_id, school_id, student_id, referral_id, plan_id, author_user_id, note
      )
      SELECT $1, s.school_id, s.id, $3, $4, $2, $5
      FROM students s
      WHERE s.id = $6 AND s.district_id = $1 AND s.school_id = $7
        AND s.records_deleted_at IS NULL
      RETURNING id, student_id, referral_id, plan_id, author_user_id, note, created_at
    `, [req.actor.districtId, req.actor.userId, body.referralId ?? null, body.planId ?? null,
      body.note.trim(), body.studentId, req.actor.schoolId]);
    if (!note) throw new HttpError(404, "student_not_found");
    await audit(client, req, "create", "counselor_case_notes", note.id);
    return noteResult(note);
  }, true);
}
