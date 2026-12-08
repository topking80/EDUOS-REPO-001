// SAFE-10 slices 2 and 3: school-specific emergency response plans (db/269) and
// their approval (db/274).
//
// A school's leaders (principal, vice principal; the superintendent for any school of
// the district) publish a plan for an incident kind. Every publication is a new
// version, never changed or deleted. Leaders and the school's teachers read the plans;
// families and pupils do not. A plan is procedure: the database refuses one that names
// a student of the school. A version counts as approved once a leader of the school
// other than its author approves it; only the newest version of a kind can be approved.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { requirePermission } from "./policy.js";
import { withTenantTransaction } from "./db.js";
import { config } from "./config.js";
import { audit, rows, one, validId, HttpError, sendError, trimmedText as text } from "./role-app-util.js";
import { INCIDENT_KINDS } from "./safety-model.js";

const COLS = `id,school_id AS "schoolId",kind,version,title,body,created_at AS "createdAt"`;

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

  app.post("/api/safety/plans/:id/approve", requireSession, limiter, requireCsrf, requirePermission("safety", "lead"), async (req, res, next) => {
    const a = req.actor, id = req.params.id;
    if (!validId(id) || (req.body !== undefined && (!req.body || typeof req.body !== "object" || Array.isArray(req.body) || Object.keys(req.body).length)))
      return res.status(400).json({ error: "invalid_approval" });
    try {
      const out = await withTenantTransaction(a, async client => {
        const p = await one(client, `SELECT p.id,p.school_id,p.created_by,
          EXISTS (SELECT 1 FROM safety_school_plans n WHERE n.district_id=p.district_id AND n.school_id=p.school_id AND n.kind=p.kind AND n.version>p.version) AS superseded,
          EXISTS (SELECT 1 FROM safety_school_plan_approvals x WHERE x.plan_id=p.id) AS approved
          FROM safety_school_plans p WHERE p.id=$1 AND p.district_id=$2`, [id, a.districtId]);
        if (!p || (a.role !== "superintendent" && p.school_id !== a.schoolId)) throw new HttpError(404, "plan_not_found");
        if (p.created_by === a.userId) throw new HttpError(403, "plan_author_cannot_approve");
        if (p.superseded || p.approved) throw new HttpError(409, p.superseded ? "plan_superseded" : "plan_already_approved");
        const approval = await one(client, `INSERT INTO safety_school_plan_approvals(district_id,school_id,plan_id)
          VALUES($1,$2,$3) RETURNING approved_at AS "approvedAt",approved_by AS "approvedBy"`, [a.districtId, p.school_id, p.id]);
        await audit(client, req, "approve", "safety_plan", p.id, "count=1");
        return approval;
      });
      res.json({ data: out });
    } catch (e) {
      // A rival approval or a new version landed after the checks above.
      if (e?.code === "23505" || e?.code === "42501") return res.status(409).json({ error: "plan_changed" });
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
        const cols = `p.${COLS.replaceAll(",", ",p.")},x.approved_at AS "approvedAt",x.approved_by AS "approvedBy"`;
        const from = "FROM safety_school_plans p LEFT JOIN safety_school_plan_approvals x ON x.plan_id=p.id WHERE p.district_id=$1 AND p.school_id=$2";
        const list = kind
          ? await rows(client, `SELECT ${cols} ${from} AND p.kind=$3 ORDER BY p.version DESC LIMIT 50`, [a.districtId, schoolId, kind])
          : await rows(client, `SELECT DISTINCT ON (p.kind) ${cols} ${from} ORDER BY p.kind, p.version DESC`, [a.districtId, schoolId]);
        for (const p of list) {
          p.approved = p.approvedAt !== null;
          if (!p.approved) { delete p.approvedAt; delete p.approvedBy; }
        }
        await audit(client, req, "read", "safety_plan", null, `count=${list.length}`);
        return list;
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });
}
