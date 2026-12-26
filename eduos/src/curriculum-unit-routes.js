import { lessonDraft } from "./lesson-handoff.js";
import { rateLimit } from "express-rate-limit";
import { validText } from "./association-membership-routes.js";
import { requireCsrf, requireSession } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

const view = row => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));
// Each unit with its state standard tags, under both tables' row-level policies.
const UNIT_SELECT = `SELECT u.*, coalesce((SELECT jsonb_agg(jsonb_build_object('id', st.id, 'code', st.code,
    'grade_level', st.grade_level, 'description', st.description) ORDER BY st.code)
  FROM curriculum_unit_standards t JOIN state_standards st ON (st.district_id, st.id) = (t.district_id, t.state_standard_id)
  WHERE (t.district_id, t.unit_id) = (u.district_id, u.id)), '[]'::jsonb) AS standards FROM curriculum_units u`;
const content = ["title", "summary", "body"];
// A syllabus or unit outline is enough unless the district asks for full units.
const KINDS = ["syllabus", "outline", "unit"];
const validContent = (body, required) => content.every(key => body[key] === undefined
  ? !(required && key !== "summary") : validText(body[key], { title: 200, summary: 2000, body: 50000 }[key]));

export function parseCurriculumUnitInput(action, body = {}) {
  if (action === "from_lesson" || action === "edit_from_lesson") {
    let input = body, revision;
    if (action === "edit_from_lesson") {
      if (!keysOnly(body, ["confirm", "kind", "lesson", "revision"]) || !KINDS.includes(body.kind) ||
          typeof body.revision !== "string" || !/^\d{1,10}$/.test(body.revision) || Number(body.revision) > 4294967295)
        throw new HttpError(400, "invalid_curriculum_unit_input");
      ({ revision, ...input } = body);
    }
    const { omitted, ...unit } = lessonDraft(input);
    const parsed = { ...parseCurriculumUnitInput("create", unit), omitted };
    return action === "edit_from_lesson" ? { ...parsed, revision } : parsed;
  }
  const valid = action === "create"
    ? keysOnly(body, [...content, "kind"]) && validContent(body, true) && (body.kind === undefined || KINDS.includes(body.kind))
    : action === "edit"
      ? keysOnly(body, content) && Object.keys(body).length > 0 && validContent(body, false)
      : action === "return"
        ? keysOnly(body, ["return_reason"]) && validText(body.return_reason, 500)
        : action === "retire"
          ? keysOnly(body, ["retire_reason"]) && validText(body.retire_reason, 500)
          : action === "settings"
            ? keysOnly(body, ["full_units_required"]) && typeof body.full_units_required === "boolean"
          : action === "tag"
            ? keysOnly(body, ["state_standard_ids"]) && Array.isArray(body.state_standard_ids)
              && body.state_standard_ids.length <= 100 && body.state_standard_ids.every(validId)
              && new Set(body.state_standard_ids).size === body.state_standard_ids.length
            : keysOnly(body, []);
  if (!valid) throw new HttpError(400, "invalid_curriculum_unit_input");
  return body;
}

async function access(client, write) {
  return (await one(client, "SELECT eduos_state_standards_access($1) AS allowed", [write])).allowed;
}

async function fullUnitsRequired(client) {
  return (await one(client, "SELECT eduos_curriculum_full_units_required() AS required")).required;
}

async function schoolReviewer(client, unit) {
  return (await one(client, "SELECT eduos_curriculum_school_reviewer($1) AS allowed", [unit.course_id])).allowed;
}

async function lockUnit(client, id) {
  const unit = await one(client, "SELECT * FROM curriculum_units WHERE id = $1 FOR UPDATE", [id]);
  if (!unit) throw new HttpError(404, "curriculum_unit_not_found");
  return unit;
}

export function registerCurriculumUnitRoutes(app) {
  const readLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  const writeLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  const read = [requireSession, readLimiter];
  const write = [requireSession, requireCsrf, writeLimiter];

  const wrap = (handler, action, status = 200) => async (req, res, next) => {
    try {
      if (!req.actor.districtId) throw new HttpError(403, "forbidden");
      if (!validId(req.params.id)) throw new HttpError(400, "invalid_id");
      const body = action ? parseCurriculumUnitInput(action, req.body) : undefined;
      if (action === "edit_from_lesson" && req.actor.role !== "teacher") throw new HttpError(403, "teachers_only");
      const data = await withTenantTransaction(req.actor, async client => {
        if (!await access(client, false)) throw new HttpError(403, "forbidden");
        const result = await handler(client, req, body);
        if (!action) return result;
        await audit(client, req, `curriculum_unit_${action}`, "curriculum_unit", result.id);
        return view(result);
      });
      res.status(status).json({ data });
    } catch (error) {
      if (error.code === "23505") return res.status(409).json({ error: "open_version_exists" });
      if (error.code === "23514") return res.status(409).json({ error: "curriculum_unit_conflict" });
      if (error.code === "23503") return res.status(404).json({ error: "curriculum_unit_target_not_found" });
      sendError(res, next, error);
    }
  };

  const coursePath = "/api/learning/courses/:id/curriculum-units";
  const unitPath = "/api/learning/curriculum-units/:id";

  async function create(client, req, body) {
    const course = await one(client, `SELECT id FROM courses WHERE id = $1
      AND (eduos_can_manage_course(id) OR (SELECT eduos_state_standards_access(true)))`, [req.params.id]);
    if (!course) throw new HttpError(404, "course_not_found");
    if (body.kind && body.kind !== "unit" && await fullUnitsRequired(client)) throw new HttpError(409, "full_units_required");
    if (body.omitted) {
      // Serialize simultaneous saves for this author and course before checking open drafts.
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [course.id, req.actor.userId]);
      if (await one(client, `SELECT id FROM curriculum_units WHERE course_id = $1 AND authored_by = $2
          AND status IN ('draft','submitted') AND body = $3 LIMIT 1`, [course.id, req.actor.userId, body.body])) {
        throw new HttpError(409, "lesson_already_handed_off");
      }
    }
    const unit = await one(client, `INSERT INTO curriculum_units
      (district_id, course_id, version, title, summary, body, authored_by, kind)
      VALUES ($1,$2,1,$3,$4,$5,$6,$7) RETURNING *${body.omitted ? ", xmin::text AS revision" : ""}`,
    [req.actor.districtId, course.id, body.title.trim(), body.summary?.trim() ?? null, body.body, req.actor.userId, body.kind ?? "unit"]);
    return body.omitted ? { ...unit, omitted: body.omitted } : unit;
  }
  app.post(coursePath, ...write, wrap(create, "create", 201));
  app.post(`${coursePath}/from-lesson`, ...write, wrap(create, "from_lesson", 201));

  app.post(`${unitPath}/versions`, ...write, wrap(async (client, req) => {
    const prior = await one(client, "SELECT * FROM curriculum_units WHERE id = $1", [req.params.id]);
    if (!prior) throw new HttpError(404, "curriculum_unit_not_found");
    if (prior.status !== "published") throw new HttpError(409, "curriculum_unit_not_published");
    const draft = await one(client, `INSERT INTO curriculum_units
      (district_id, course_id, lineage_id, version, supersedes_id, title, summary, body, authored_by, kind)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [prior.district_id, prior.course_id, prior.lineage_id, prior.version + 1, prior.id,
      prior.title, prior.summary, prior.body, req.actor.userId, prior.kind]);
    // Carry over the tags that are still in an approved set; the guard refuses the rest.
    await client.query(`INSERT INTO curriculum_unit_standards (district_id, unit_id, state_standard_id)
      SELECT t.district_id, $2, t.state_standard_id FROM curriculum_unit_standards t
      JOIN state_standards st ON (st.district_id, st.id) = (t.district_id, t.state_standard_id)
      JOIN state_standard_sets s ON (s.district_id, s.id) = (st.district_id, st.set_id) AND s.status = 'published'
      JOIN course_curriculum_alignments a ON (a.district_id, a.state_standard_set_id) = (s.district_id, s.id)
        AND a.course_id = $3 AND a.status = 'approved'
      WHERE (t.district_id, t.unit_id) = ($1, $4)`, [prior.district_id, draft.id, prior.course_id, prior.id]);
    return draft;
  }, "version", 201));

  app.patch(unitPath, ...write, wrap(async (client, req, body) => {
    const unit = await lockUnit(client, req.params.id);
    if (unit.authored_by !== req.actor.userId) throw new HttpError(403, "author_only");
    if (unit.status !== "draft") throw new HttpError(409, "curriculum_unit_not_draft");
    const next = Object.fromEntries(content.map(key => [key, body[key] === undefined ? unit[key] : body[key].trim()]));
    return one(client, `UPDATE curriculum_units SET title = $2, summary = $3, body = $4 WHERE id = $1 RETURNING *`,
      [unit.id, next.title, next.summary, next.body]);
  }, "edit"));

  // Studio updates use the same server-side lesson transformation as creation.
  // An opaque row revision from the create/update receipt protects only this
  // short-lived working copy; ordinary Curriculum callers keep their contract.
  app.patch(`${unitPath}/from-lesson`, ...write, wrap(async (client, req, body) => {
    const unit = await one(client, "SELECT *, xmin::text AS revision FROM curriculum_units WHERE id = $1 FOR UPDATE", [req.params.id]);
    if (!unit) throw new HttpError(404, "curriculum_unit_not_found");
    if (unit.authored_by !== req.actor.userId) throw new HttpError(403, "author_only");
    if (unit.status !== "draft") throw new HttpError(409, "curriculum_unit_not_draft");
    if (!await one(client, "SELECT id FROM courses WHERE id = $1 AND eduos_can_manage_course(id)", [unit.course_id]))
      throw new HttpError(404, "course_not_found");
    if (body.revision !== unit.revision) throw new HttpError(409, "stale_curriculum_unit");
    if (body.kind !== unit.kind) throw new HttpError(409, "curriculum_unit_kind_changed");
    if (unit.kind !== "unit" && await fullUnitsRequired(client)) throw new HttpError(409, "full_units_required");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [unit.course_id, req.actor.userId]);
    if (await one(client, `SELECT id FROM curriculum_units WHERE course_id = $1 AND authored_by = $2
        AND status IN ('draft','submitted') AND body = $3 AND id <> $4 LIMIT 1`,
      [unit.course_id, req.actor.userId, body.body, unit.id])) throw new HttpError(409, "lesson_already_handed_off");
    const updated = await one(client, `UPDATE curriculum_units SET title = $2, summary = $3, body = $4
      WHERE id = $1 RETURNING *, xmin::text AS revision`, [unit.id, body.title.trim(), body.summary?.trim() ?? null, body.body]);
    return { ...updated, omitted: body.omitted };
  }, "edit_from_lesson"));

  const step = (action, check, sql, args = () => []) => wrap(async (client, req, body) => {
    const unit = await lockUnit(client, req.params.id);
    await check(client, req, unit);
    return one(client, sql, [unit.id, ...args(body, req)]);
  }, action);
  // The district curriculum lead has the final say; the school's principal may only review.
  const lead = async (client, req, unit, from, school = false) => {
    if (!from.includes(unit.status)) throw new HttpError(409, "invalid_curriculum_unit_transition");
    if (!await access(client, true) && !(school && await schoolReviewer(client, unit))) throw new HttpError(403, "forbidden");
  };

  app.post(`${unitPath}/submit`, ...write, step("submit", async (_client, req, unit) => {
    if (unit.authored_by !== req.actor.userId) throw new HttpError(403, "author_only");
    if (unit.status !== "draft") throw new HttpError(409, "curriculum_unit_not_draft");
  }, "UPDATE curriculum_units SET status = 'submitted' WHERE id = $1 RETURNING *"));

  app.post(`${unitPath}/return`, ...write, step("return", async (client, req, unit) => {
    await lead(client, req, unit, ["submitted"], true);
    if (unit.authored_by === req.actor.userId) throw new HttpError(403, "independent_reviewer_required");
  }, `UPDATE curriculum_units SET status = 'draft', returned_by = $2, return_reason = $3 WHERE id = $1 RETURNING *`,
  (body, req) => [req.actor.userId, body.return_reason.trim()]));

  app.post(`${unitPath}/school-review`, ...write, step("school_review", async (client, req, unit) => {
    if (unit.status !== "submitted") throw new HttpError(409, "invalid_curriculum_unit_transition");
    if (!await schoolReviewer(client, unit)) throw new HttpError(403, "forbidden");
    if (unit.authored_by === req.actor.userId) throw new HttpError(403, "independent_reviewer_required");
    if (unit.school_reviewed_by) throw new HttpError(409, "already_school_reviewed");
  }, "UPDATE curriculum_units SET school_reviewed_by = $2 WHERE id = $1 RETURNING *", (_body, req) => [req.actor.userId]));

  app.post(`${unitPath}/publish`, ...write, wrap(async (client, req) => {
    const unit = await lockUnit(client, req.params.id);
    await lead(client, req, unit, ["submitted"]);
    if (unit.authored_by === req.actor.userId) throw new HttpError(403, "independent_publisher_required");
    // Retire the live version first: the published-version index allows one per unit.
    await client.query(`UPDATE curriculum_units SET status = 'retired', retired_by = $3, retire_reason = $4
      WHERE district_id = $1 AND lineage_id = $2 AND status = 'published'`,
    [unit.district_id, unit.lineage_id, req.actor.userId, `Superseded by version ${unit.version}`]);
    return one(client, "UPDATE curriculum_units SET status = 'published', published_by = $2 WHERE id = $1 RETURNING *",
      [unit.id, req.actor.userId]);
  }, "publish"));

  app.post(`${unitPath}/retire`, ...write, step("retire", (client, req, unit) =>
    lead(client, req, unit, ["draft", "submitted", "published"]),
  "UPDATE curriculum_units SET status = 'retired', retired_by = $2, retire_reason = $3 WHERE id = $1 RETURNING *",
  (body, req) => [req.actor.userId, body.retire_reason.trim()]));

  app.put(`${unitPath}/standards`, ...write, wrap(async (client, req, body) => {
    const unit = await lockUnit(client, req.params.id);
    if (unit.authored_by !== req.actor.userId) throw new HttpError(403, "author_only");
    if (unit.status !== "draft") throw new HttpError(409, "curriculum_unit_not_draft");
    const ids = body.state_standard_ids;
    await client.query(`DELETE FROM curriculum_unit_standards WHERE district_id = $1 AND unit_id = $2
      AND NOT (state_standard_id = ANY($3::uuid[]))`, [unit.district_id, unit.id, ids]);
    await client.query(`INSERT INTO curriculum_unit_standards (district_id, unit_id, state_standard_id)
      SELECT $1, $2, x FROM unnest($3::uuid[]) AS x ON CONFLICT DO NOTHING`, [unit.district_id, unit.id, ids]);
    return one(client, `${UNIT_SELECT} WHERE u.id = $1`, [unit.id]);
  }, "tag"));

  const settings = (action) => async (req, res, next) => {
    try {
      if (!req.actor.districtId) throw new HttpError(403, "forbidden");
      const body = action ? parseCurriculumUnitInput(action, req.body) : undefined;
      const data = await withTenantTransaction(req.actor, async client => {
        if (!await access(client, Boolean(action))) throw new HttpError(403, "forbidden");
        if (action) {
          await client.query(`INSERT INTO district_settings (district_id, curriculum_full_units_required, updated_by, updated_at)
            VALUES ($1,$2,$3,now()) ON CONFLICT (district_id) DO UPDATE
            SET curriculum_full_units_required = EXCLUDED.curriculum_full_units_required, updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [req.actor.districtId, body.full_units_required, req.actor.userId]);
          await audit(client, req, "curriculum_settings_update", "district_settings", req.actor.districtId, body);
        }
        return { full_units_required: await fullUnitsRequired(client) };
      });
      res.json({ data });
    } catch (error) { sendError(res, next, error); }
  };
  app.get("/api/learning/curriculum-settings", ...read, settings());
  app.put("/api/learning/curriculum-settings", ...write, settings("settings"));

  app.get(coursePath, ...read, wrap(async (client, req) => {
    const course = await one(client, `SELECT id FROM courses WHERE id = $1
      AND (eduos_can_manage_course(id) OR (SELECT eduos_state_standards_access(true)))`, [req.params.id]);
    if (!course) throw new HttpError(404, "course_not_found");
    return (await rows(client, `${UNIT_SELECT} WHERE u.district_id = $1 AND u.course_id = $2
      ORDER BY u.lineage_id, u.version`, [req.actor.districtId, course.id])).map(view);
  }));

  app.get(unitPath, ...read, wrap(async (client, req) => {
    const unit = await one(client, `${UNIT_SELECT} WHERE u.id = $1`, [req.params.id]);
    if (!unit) throw new HttpError(404, "curriculum_unit_not_found");
    return view(unit);
  }));
}
