import { rateLimit } from "express-rate-limit";
import { validDate } from "./association-membership-routes.js";
import { requireCsrf, requireSession } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

const labels = {
  topic_code: {
    literacy_instruction: "Literacy instruction",
    mathematics_instruction: "Mathematics instruction",
    science_instruction: "Science instruction",
    special_education: "Special education",
    english_learner_support: "English learner support",
    instructional_technology: "Instructional technology",
    classroom_management: "Classroom management",
    assessment_literacy: "Assessment literacy",
    student_safety_and_wellbeing: "Student safety and wellbeing",
    mandated_reporter_training: "Mandated reporter training",
    family_engagement: "Family engagement",
    school_leadership: "School leadership",
    content_knowledge: "Content knowledge",
  },
  credit_type: { contact_hours: "Contact hours", ceu: "Continuing education units", graduate_credit: "Graduate credit" },
  delivery_code: { in_person: "In person", online_live: "Live online", online_self_paced: "Self-paced online", blended: "Blended" },
  provider_code: { district: "District", state_education_agency: "State education agency",
    accredited_university: "Accredited university", approved_provider: "Approved provider" },
  verification_code: { certificate_viewed: "Certificate viewed", provider_report_received: "Provider report received",
    attendance_roster_verified: "Attendance roster verified" },
  void_reason_code: { entered_in_error: "Entered in error", wrong_staff_member: "Wrong staff member", wrong_activity: "Wrong activity",
    duplicate_record: "Duplicate record", provider_revoked: "Provider revoked" },
};
const validCode = (field, value) => typeof value === "string" && Object.hasOwn(labels[field], value);
const validCredit = value => typeof value === "number" && value > 0 && value <= 60 && /^\d+(\.\d{1,2})?$/.test(String(value));
const validSchoolYear = value => {
  if (typeof value !== "string" || !/^(0|[1-9]\d{0,3})-[1-9]\d{0,3}$/.test(value)) return false;
  const [start, end] = value.split("-").map(Number);
  return end === start + 1;
};

function view(row) {
  const data = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));
  for (const [field, options] of Object.entries(labels)) {
    if (Object.hasOwn(data, field)) data[`${field.replace(/_code$/, "")}_label`] = options[data[field]];
  }
  return data;
}

function parseInput(action, body = {}) {
  let valid;
  switch (action) {
    case "continuing_education_activity_create":
      valid = keysOnly(body, ["topic_code", "credit_type", "credit_amount", "delivery_code", "provider_code"])
        && validCode("topic_code", body.topic_code) && validCode("credit_type", body.credit_type)
        && validCredit(body.credit_amount) && validCode("delivery_code", body.delivery_code)
        && validCode("provider_code", body.provider_code);
      break;
    case "continuing_education_completion_create":
      valid = keysOnly(body, ["staff_user_id", "completed_on", "verification_code"])
        && validId(body.staff_user_id) && validDate(body.completed_on) && validCode("verification_code", body.verification_code);
      break;
    case "continuing_education_completion_void":
      valid = keysOnly(body, ["reason_code"]) && validCode("void_reason_code", body.reason_code);
      break;
    default:
      valid = keysOnly(body, []);
  }
  if (!valid) throw new HttpError(400, "invalid_continuing_education_input");
  return body;
}

async function getActivity(client, id) {
  const activity = await one(client, "SELECT * FROM continuing_education_activities WHERE id = $1", [id]);
  if (!activity) throw new HttpError(404, "continuing_education_activity_not_found");
  return activity;
}

async function listCompletions(client, req) {
  await getActivity(client, req.params.id);
  return rows(client, `SELECT * FROM staff_continuing_education_completions WHERE district_id = eduos_ctx_district() AND activity_id = $1
    AND ($2::text IS NULL OR school_year = $2) ORDER BY completed_on DESC, id`, [req.params.id, req.query.school_year ?? null]);
}

async function staffCompletions(client, req, body, manager) {
  const id = req.params.userId?.toLowerCase() ?? req.actor.userId;
  const self = id === req.actor.userId;
  if (!self && !manager) throw new HttpError(404, "continuing_education_staff_not_found");
  const records = await rows(client, `SELECT c.*, (sum(credit_amount) FILTER (WHERE voided_at IS NULL)
      OVER (PARTITION BY school_year, credit_type))::text AS credit_total
    FROM staff_continuing_education_completions c
    WHERE district_id = eduos_ctx_district() AND staff_user_id = $1 ORDER BY completed_on DESC, id`, [id]);
  if (!self && !records.length && !await one(client, `SELECT 1 FROM memberships
    WHERE district_id = $1 AND user_id = $2 AND role NOT IN ('parent', 'pupil', 'coach', 'volunteer', 'chief_of_staff')`,
  [req.actor.districtId, id])) throw new HttpError(404, "continuing_education_staff_not_found");
  const totals = new Map();
  const completions = records.map(({ credit_total, ...record }) => {
    const { school_year, credit_type } = record;
    if (credit_total !== null) totals.set(`${school_year}:${credit_type}`, view({ school_year, credit_type, credit_amount: credit_total }));
    return view(record);
  });
  return { completions, totals: [...totals.values()] };
}

export function registerContinuingEducationRoutes(app) {
  const readLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  const writeLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });

  const wrap = (handler, { managerOnly = false, record = false, action, status = 200 } = {}) => async (req, res, next) => {
    try {
      if (!req.actor.districtId) throw new HttpError(403, "forbidden");
      if (Object.values(req.params).some(id => !validId(id))) throw new HttpError(400, "invalid_id");
      if (Object.keys(req.query).some(key => handler !== listCompletions || key !== "school_year")
        || (req.query.school_year !== undefined && !validSchoolYear(req.query.school_year))) {
        throw new HttpError(400, "invalid_continuing_education_query");
      }
      const body = parseInput(action, req.body);
      const data = await withTenantTransaction(req.actor, async client => {
        const access = await one(client, `SELECT eduos_continuing_education_staff() AS staff,
          eduos_continuing_education_manager() AS manager`);
        if (!access.staff || ((action || managerOnly) && !access.manager)) throw new HttpError(403, "forbidden");
        const value = await handler(client, req, body, access.manager);
        if (action) await audit(client, req, action, record ? "continuing_education_completion" : "continuing_education_activity", value.id);
        return Array.isArray(value) ? value.map(view) : view(value);
      });
      res.setHeader("Cache-Control", "no-store");
      res.status(status).json({ data });
    } catch (error) {
      if (["23505", "23514", "40001", "40P01"].includes(error.code)) {
        return res.status(409).json({ error: "continuing_education_conflict" });
      }
      if (error.code === "23503") return res.status(404).json({ error: "continuing_education_target_not_found" });
      sendError(res, next, error);
    }
  };

  const path = "/api/staff/continuing-education";
  const activities = `${path}/activities`;
  const completions = `${activities}/:id/completions`;
  app.get(activities, requireSession, readLimiter, wrap(client =>
    rows(client, "SELECT * FROM continuing_education_activities WHERE district_id = eduos_ctx_district() ORDER BY topic_code, id")));
  app.post(activities, requireSession, requireCsrf, writeLimiter, wrap((client, req, body) => one(client, `INSERT INTO continuing_education_activities
    (district_id, topic_code, credit_type, credit_amount, delivery_code, provider_code, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [req.actor.districtId, body.topic_code, body.credit_type, body.credit_amount,
    body.delivery_code, body.provider_code, req.actor.userId]), { action: "continuing_education_activity_create", status: 201 }));
  app.get(`${activities}/:id`, requireSession, readLimiter, wrap((client, req) => getActivity(client, req.params.id)));

  const transition = statement => async (client, req) => {
    const { id } = req.params;
    const activity = await one(client, statement, [id, req.actor.userId]);
    if (activity) return activity;
    await getActivity(client, id);
    throw new HttpError(409, "continuing_education_conflict");
  };
  app.post(`${activities}/:id/publish`, requireSession, requireCsrf, writeLimiter, wrap(transition(`UPDATE continuing_education_activities
    SET status = 'published', published_by = $2 WHERE id = $1 AND status = 'draft' RETURNING *`),
  { action: "continuing_education_activity_publish" }));
  app.post(`${activities}/:id/retire`, requireSession, requireCsrf, writeLimiter, wrap(transition(`UPDATE continuing_education_activities
    SET status = 'retired', retired_by = $2 WHERE id = $1 AND status = 'published' RETURNING *`),
  { action: "continuing_education_activity_retire" }));

  app.get(completions, requireSession, readLimiter, wrap(listCompletions, { managerOnly: true }));
  app.post(completions, requireSession, requireCsrf, writeLimiter, wrap(async (client, req, body) => {
    if (body.staff_user_id.toLowerCase() === req.actor.userId) throw new HttpError(400, "continuing_education_self_record");
    const { target, date_valid } = await one(client, `SELECT eduos_continuing_education_target($1) AS target,
      $2::date <= eduos_district_today($3) AS date_valid`, [body.staff_user_id, body.completed_on, req.actor.districtId]);
    if (!target) throw new HttpError(404, "continuing_education_staff_not_found");
    if (!date_valid) throw new HttpError(400, "invalid_continuing_education_date");
    const activity = await getActivity(client, req.params.id);
    if (activity.status !== "published") throw new HttpError(409, "continuing_education_activity_not_published");
    return one(client, `INSERT INTO staff_continuing_education_completions
      (district_id, staff_user_id, activity_id, completed_on, verification_code, recorded_by)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [req.actor.districtId, body.staff_user_id, activity.id, body.completed_on, body.verification_code, req.actor.userId]);
  }, { record: true, action: "continuing_education_completion_create", status: 201 }));

  app.post(`${path}/completions/:id/void`, requireSession, requireCsrf, writeLimiter, wrap(async (client, req, body) => {
    const { id } = req.params;
    const checkVoidScope = async () => {
      const existing = await one(client, `SELECT voided_at, eduos_continuing_education_target(staff_user_id, false) AS target
        FROM staff_continuing_education_completions WHERE id = $1`, [id]);
      if (!existing) throw new HttpError(404, "continuing_education_completion_not_found");
      if (existing.voided_at) throw new HttpError(409, "continuing_education_conflict");
      if (!existing.target) throw new HttpError(403, "forbidden");
    };
    await checkVoidScope();
    const completion = await one(client, `UPDATE staff_continuing_education_completions
      SET voided_by = $2, void_reason_code = $3 WHERE id = $1 AND voided_at IS NULL RETURNING *`, [id, req.actor.userId, body.reason_code]);
    if (completion) return completion;
    await checkVoidScope();
    throw new HttpError(409, "continuing_education_conflict");
  }, { record: true, action: "continuing_education_completion_void" }));

  app.get(`${path}/staff/:userId`, requireSession, readLimiter, wrap(staffCompletions));
  app.get(`${path}/me`, requireSession, readLimiter, wrap(staffCompletions));
}
