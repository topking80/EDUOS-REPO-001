import { rateLimit } from "express-rate-limit";
import { validDate, validText } from "./association-membership-routes.js";
import { requireCsrf, requireSession } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

const stateCodes = new Set(("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT " +
  "NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP PR VI UM").split(" "));
const relations = ["exact", "partial", "broader", "narrower"];
const view = row => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));

function httpsUrl(value) {
  if (typeof value !== "string" || !value.isWellFormed() || !/^https:\/\/[^\s\u0000-\u001f\u007f]{1,255}$/.test(value)) return false;
  const url = URL.parse(value);
  return Boolean(url?.hostname && !url.username && !url.password);
}

export function parseStateStandardsInput(action, body = {}) {
  let valid;
  switch (action) {
    case "set":
      valid = keysOnly(body, ["state_code", "subject", "title", "version", "adopted_on", "source_url"])
        && stateCodes.has(body.state_code) && validText(body.subject, 40) && validText(body.title, 120)
        && validText(body.version, 40) && validDate(body.adopted_on)
        && (body.source_url === undefined || httpsUrl(body.source_url));
      break;
    case "standards":
      valid = keysOnly(body, ["standards"]) && Array.isArray(body.standards)
        && body.standards.length >= 1 && body.standards.length <= 500
        && body.standards.every(s => keysOnly(s, ["code", "grade_level", "description"])
          && typeof s.code === "string" && /^[A-Za-z0-9._-]{1,60}$/.test(s.code)
          && validText(s.grade_level, 4) && validText(s.description, 500))
        && new Set(body.standards.map(s => s.code)).size === body.standards.length;
      break;
    case "mapping":
      valid = keysOnly(body, ["learning_standard_id", "state_standard_id", "relation", "note"])
        && validId(body.learning_standard_id) && validId(body.state_standard_id)
        && relations.includes(body.relation) && (body.note === undefined || validText(body.note, 500));
      break;
    case "retire":
      valid = keysOnly(body, ["retire_reason"]) && validText(body.retire_reason, 500);
      break;
    default:
      valid = keysOnly(body, []);
  }
  if (!valid) throw new HttpError(400, "invalid_state_standards_input");
  return body;
}

async function requireRow(client, query, params) {
  const row = await one(client, query, params);
  if (!row) throw new HttpError(404, "state_standards_record_not_found");
  return row;
}

export function registerLearningStandardsMappingRoutes(app) {
  const readLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  const writeLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  const read = [requireSession, readLimiter];
  const write = [requireSession, requireCsrf, writeLimiter];
  const wrap = (handler, { action, status = 200 } = {}) => async (req, res, next) => {
    try {
      if (!req.actor.districtId) throw new HttpError(403, "forbidden");
      const { id } = req.params;
      if (id !== undefined && !validId(id)) throw new HttpError(400, "invalid_id");
      const body = action ? parseStateStandardsInput(action, req.body) : undefined;
      const data = await withTenantTransaction(req.actor, async client => {
        const { allowed } = await one(client, "SELECT eduos_state_standards_access($1) AS allowed", [Boolean(action)]);
        if (!allowed) throw new HttpError(403, "forbidden");
        return handler(client, req, body);
      });
      res.status(status).json({ data });
    } catch (error) {
      if (error.code === "23505") return res.status(409).json({ error: "state_standards_duplicate" });
      if (error.code === "23514") return res.status(409).json({ error: "state_standards_conflict" });
      if (error.code === "23503") return res.status(404).json({ error: "state_standards_record_not_found" });
      sendError(res, next, error);
    }
  };

  app.get("/api/learning/state-standard-sets", ...read, wrap(async client =>
    (await rows(client, "SELECT *, adopted_on::text FROM state_standard_sets ORDER BY state_code, subject, version")).map(view)));

  app.get("/api/learning/state-standard-sets/:id", ...read, wrap(async (client, req) => {
    const { id } = req.params;
    const set = await requireRow(client, `SELECT s.*, s.adopted_on::text, ARRAY(
      SELECT to_jsonb(st) FROM state_standards st WHERE st.set_id = s.id ORDER BY st.code
    ) AS standards FROM state_standard_sets s WHERE s.id = $1`, [id]);
    return view(set);
  }));

  app.post("/api/learning/state-standard-sets", ...write, wrap(async (client, req, body) => {
    const { districtId, userId } = req.actor;
    const { future } = await one(client, "SELECT $1::date > eduos_district_today($2) AS future", [body.adopted_on, districtId]);
    if (future) throw new HttpError(400, "future_adopted_on");
    const set = await one(client, `INSERT INTO state_standard_sets
      (district_id,state_code,subject,title,version,adopted_on,source_url,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *, adopted_on::text`,
    [districtId, body.state_code, body.subject.trim(), body.title.trim(), body.version.trim(),
      body.adopted_on, body.source_url ?? null, userId]);
    await audit(client, req, "create", "state_standard_set", set.id);
    return view(set);
  }, { action: "set", status: 201 }));

  app.post("/api/learning/state-standard-sets/:id/standards", ...write, wrap(async (client, req, body) => {
    const { id } = req.params;
    const set = await requireRow(client, "SELECT status FROM state_standard_sets WHERE id = $1 FOR SHARE", [id]);
    if (set.status !== "draft") throw new HttpError(409, "state_standard_set_not_draft");
    const standards = await rows(client, `INSERT INTO state_standards (district_id,set_id,code,grade_level,description)
      SELECT $1,$2,s.code,btrim(s.grade_level),btrim(s.description)
      FROM jsonb_to_recordset($3::jsonb) AS s(code text, grade_level text, description text) RETURNING *`,
    [req.actor.districtId, id, JSON.stringify(body.standards.map(s => ({
      code: s.code, grade_level: s.grade_level.trim(), description: s.description.trim()
    })))]);
    await audit(client, req, "add_standards", "state_standard_set", id);
    return standards;
  }, { action: "standards", status: 201 }));

  app.post("/api/learning/state-standard-sets/:id/publish", ...write, wrap(async (client, req) => {
    const { id } = req.params;
    const set = await requireRow(client, "SELECT status FROM state_standard_sets WHERE id = $1 FOR UPDATE", [id]);
    if (set.status !== "draft") throw new HttpError(409, "state_standard_set_not_draft");
    const { present } = await one(client, "SELECT EXISTS (SELECT 1 FROM state_standards WHERE set_id = $1) AS present", [id]);
    if (!present) throw new HttpError(409, "empty_state_standard_set");
    const saved = await one(client, "UPDATE state_standard_sets SET status = 'published' WHERE id = $1 RETURNING *, adopted_on::text", [id]);
    await audit(client, req, "publish", "state_standard_set", id);
    return view(saved);
  }, { action: "publish" }));

  app.post("/api/learning/state-standard-sets/:id/retire", ...write, wrap(async (client, req, body) => {
    const set = await requireRow(client, `UPDATE state_standard_sets SET status = 'retired', retire_reason = $2
      WHERE id = $1 RETURNING *, adopted_on::text`, [req.params.id, body.retire_reason.trim()]);
    await audit(client, req, "retire", "state_standard_set", set.id);
    return view(set);
  }, { action: "retire" }));

  app.post("/api/learning/standard-mappings", ...write, wrap(async (client, req, body) => {
    const set = await requireRow(client, `SELECT s.status FROM state_standard_sets s
      JOIN state_standards st ON (st.district_id, st.set_id) = (s.district_id, s.id)
      WHERE st.id = $1 FOR SHARE OF s`, [body.state_standard_id]);
    if (set.status !== "published") throw new HttpError(409, "state_standard_set_not_published");
    const mapping = await one(client, `INSERT INTO standard_mappings
      (district_id,learning_standard_id,state_standard_id,relation,note,proposed_by)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [req.actor.districtId, body.learning_standard_id,
      body.state_standard_id, body.relation, body.note?.trim() ?? null, req.actor.userId]);
    await audit(client, req, "propose", "standard_mapping", mapping.id);
    return view(mapping);
  }, { action: "mapping", status: 201 }));

  app.post("/api/learning/standard-mappings/:id/approve", ...write, wrap(async (client, req) => {
    const { id } = req.params;
    const { proposed_by } = await requireRow(client, "SELECT proposed_by FROM standard_mappings WHERE id = $1 FOR UPDATE", [id]);
    if (proposed_by === req.actor.userId) throw new HttpError(403, "independent_approver_required");
    const mapping = await one(client, `UPDATE standard_mappings SET status = 'approved', approved_by = $2
      WHERE id = $1 RETURNING *`, [id, req.actor.userId]);
    await audit(client, req, "approve", "standard_mapping", id);
    return view(mapping);
  }, { action: "approve" }));

  app.post("/api/learning/standard-mappings/:id/retire", ...write, wrap(async (client, req, body) => {
    const mapping = await requireRow(client, `UPDATE standard_mappings SET status = 'retired', retire_reason = $2
      WHERE id = $1 RETURNING *`, [req.params.id, body.retire_reason.trim()]);
    await audit(client, req, "retire", "standard_mapping", mapping.id);
    return view(mapping);
  }, { action: "retire" }));

  // Every mapping to a set's standards, proposed, approved or retired, so a second leader can find one to approve.
  app.get("/api/learning/state-standard-sets/:id/mappings", ...read, wrap(async (client, req) => {
    const { id } = req.params;
    await requireRow(client, "SELECT id FROM state_standard_sets WHERE id = $1", [id]);
    return (await rows(client, `SELECT m.* FROM standard_mappings m
      JOIN state_standards st ON st.district_id = m.district_id AND st.id = m.state_standard_id
      WHERE st.set_id = $1 ORDER BY m.proposed_at, m.id`, [id])).map(view);
  }));

  app.get("/api/learning/state-standard-sets/:id/coverage", ...read, wrap(async (client, req) => {
    const { id } = req.params;
    const standards = await rows(client, `SELECT st.id, st.code, st.grade_level, st.description, ARRAY(
      SELECT jsonb_strip_nulls(to_jsonb(m)) FROM standard_mappings m
      WHERE m.district_id = st.district_id AND m.state_standard_id = st.id AND m.status = 'approved'
      ORDER BY m.learning_standard_id
    ) AS mappings FROM state_standard_sets s
    JOIN state_standards st ON (st.district_id, st.set_id) = (s.district_id, s.id)
    WHERE s.id = $1 AND s.status = 'published' ORDER BY st.code`, [id]);
    if (!standards.length) throw new HttpError(404, "published_state_standard_set_not_found");
    const covered = standards.filter(s => s.mappings.length > 0).length;
    return { set_id: id, standards, covered, uncovered: standards.length - covered };
  }));
}
