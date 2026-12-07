// SAFE-10 slice 2: school-specific emergency response plans (db/269).
//
// A school's leaders (principal, vice principal; the superintendent for any school of
// the district) publish a plan for an incident kind. Every publication is a new
// version, never changed or deleted. Leaders and the school's teachers read the plans;
// families and pupils do not. A plan is procedure: the database refuses one that names
// a student of the school.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { requirePermission } from "./policy.js";
import { withTenantTransaction } from "./db.js";
import { config } from "./config.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";
import { INCIDENT_KINDS } from "./safety-model.js";

const COLS = `id,school_id AS "schoolId",kind,version,title,body,created_at AS "createdAt"`;
const text = (v, max) => typeof v === "string" && v.trim().length >= 1 && v.trim().length <= max ? v.trim() : null;

export function registerSafetyPlanRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: config.safetyRateLimit, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `safety-plans:${req.actor?.userId}` });
  const schoolOf = (a, given) => a.role === "superintendent" ? given : a.schoolId;
  const schoolCheck = async (client, a, schoolId) => {
    if (!(await one(client, "SELECT 1 AS ok FROM schools WHERE id=$1 AND district_id=$2", [schoolId, a.districtId]))) throw new HttpError(404, "school_not_found");
  };

  app.post("/api/safety/plans", requireSession, limiter, requireCsrf, requirePermission("safety", "lead"), async (req, res, next) => {
    const a = req.actor, b = req.body, title = text(b?.title, 120), body = text(b?.body, 8000), schoolId = schoolOf(a, b?.schoolId);
    const keys = ["kind", "title", "body", ...(a.role === "superintendent" ? ["schoolId"] : [])];
    if (!b || typeof b !== "object" || Array.isArray(b) || Object.keys(b).some(k => !keys.includes(k)) || !INCIDENT_KINDS.includes(b.kind) || !title || !body || !validId(schoolId))
      return res.status(400).json({ error: "invalid_plan", kinds: INCIDENT_KINDS });
    try {
      const out = await withTenantTransaction(a, async client => {
        await schoolCheck(client, a, schoolId);
        const p = await one(client, `INSERT INTO safety_school_plans(district_id,school_id,kind,title,body) VALUES($1,$2,$3,$4,$5) RETURNING ${COLS}`, [a.districtId, schoolId, b.kind, title, body]);
        await audit(client, req, "publish", "safety_plan", p.id, `kind=${b.kind} version=${p.version}`);
        return p;
      });
      res.status(201).json({ data: out });
    } catch (e) {
      if (e?.code === "23514") return res.status(400).json({ error: "plan_refused", message: "A plan can't name a student." });
      if (e?.code === "23505") return res.status(409).json({ error: "plan_conflict" }); // two leaders published at once: try again
      sendError(res, next, e);
    }
  });

  // The plan in force for each kind; with ?kind=, every version of that kind, newest first.
  app.get("/api/safety/plans", requireSession, limiter, requirePermission("safety", "initiate"), async (req, res, next) => {
    const a = req.actor, { kind } = req.query, schoolId = schoolOf(a, req.query.schoolId);
    if (!validId(schoolId) || (kind !== undefined && !INCIDENT_KINDS.includes(kind))) return res.status(400).json({ error: "invalid_plan_query" });
    try {
      const data = await withTenantTransaction(a, async client => {
        await schoolCheck(client, a, schoolId);
        // shortcut: a kind's newest 50 versions only; add paging if a school publishes more.
        const list = kind
          ? await rows(client, `SELECT ${COLS} FROM safety_school_plans WHERE district_id=$1 AND school_id=$2 AND kind=$3 ORDER BY version DESC LIMIT 50`, [a.districtId, schoolId, kind])
          : await rows(client, `SELECT DISTINCT ON (kind) ${COLS} FROM safety_school_plans WHERE district_id=$1 AND school_id=$2 ORDER BY kind, version DESC`, [a.districtId, schoolId]);
        await audit(client, req, "read", "safety_plan", null, `count=${list.length}`);
        return list;
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });
}
