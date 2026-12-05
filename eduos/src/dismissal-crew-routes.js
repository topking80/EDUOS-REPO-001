// SAFE-07 / TRN-08: the school's dismissal and transport crew (db/227).
//
//   GET  /api/dismissal-crew?schoolId=          principal / vice principal (own school), superintendent (a named school)
//   POST /api/dismissal-crew                    principal / vice principal: { userId, role }
//   POST /api/dismissal-crew/:id/remove         principal / vice principal: { reason }
//   GET  /api/dismissal-crew/me                 anyone: am I on my school's crew?
//   GET  /api/dismissal-crew/learners?q=        crew: name, grade and student number at their school
//
// A principal names SROs, counselors and secretaries; being named (not the
// role) opens the pick-up desk, bus boarding and reunification for them.
// Audit rows carry ids and counts only.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";

export const CREW_ROLES = ["sro", "counselor", "school_secretary"];
const isRecord = v => v && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const onlyKeys = (v, keys) => isRecord(v) && Object.keys(v).every(k => keys.includes(k));

export const onCrew = async (client, schoolId) => Boolean((await one(client, "SELECT eduos_dismissal_crew($1) AS ok", [schoolId]))?.ok);

// For a route an SRO, counselor or secretary may use only while on the crew:
// a named crew member passes (req.crew); everyone else goes through `gate`.
export const crewOr = gate => async (req, res, next) => {
  if (CREW_ROLES.includes(req.actor?.role) && req.actor.schoolId) {
    try {
      if (await withTenantTransaction(req.actor, c => onCrew(c, req.actor.schoolId))) { req.crew = true; return next(); }
    } catch (e) { return next(e); }
  }
  return gate(req, res, next);
};

const crewRow = r => ({
  id: r.id, schoolId: r.school_id, userId: r.user_id, role: r.role, addedBy: r.added_by, addedAt: r.added_at,
  ...(r.display_name ? { displayName: r.display_name } : {}),
  ...(r.removed_at ? { removedBy: r.removed_by, removedAt: r.removed_at } : {})
});

const wrap = (fn, status = 200) => async (req, res, next) => {
  try {
    const data = await withTenantTransaction(req.actor, c => fn(c, req));
    res.setHeader("Cache-Control", "no-store");
    res.status(status).json({ data });
  } catch (e) {
    if (e?.code === "23505") return res.status(409).json({ error: "already_on_crew" });
    if (e?.code === "23514") return res.status(409).json({ error: /eligible/.test(e.message) ? "not_eligible" : "invalid_state" });
    if (e?.code === "42501") return res.status(403).json({ error: "forbidden" });
    if (e?.code?.startsWith("22")) return res.status(400).json({ error: "invalid_input" });
    sendError(res, next, e);
  }
};

const manager = req => {
  if (req.actor.role !== "principal" || !req.actor.schoolId) throw new HttpError(403, "forbidden");
  return req.actor.schoolId;
};

export function registerDismissalCrewRoutes(app) {
  // After requireSession: the key is the account.
  const limit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => `dismissal-crew:${req.actor?.userId}` });

  app.get("/api/dismissal-crew", requireSession, limit, wrap(async (c, req) => {
    const a = req.actor, q = req.query.schoolId;
    if (q !== undefined && !validId(q)) throw new HttpError(400, "invalid_school_id");
    let school;
    if (a.role === "principal") {
      if (q !== undefined && q !== a.schoolId) throw new HttpError(403, "forbidden");
      school = manager(req);
    } else if (a.role === "superintendent") {
      if (q === undefined) throw new HttpError(400, "school_id_required");
      school = q;
    } else throw new HttpError(403, "forbidden");
    const crew = await rows(c, `SELECT c.*, u.display_name FROM school_dismissal_crew c JOIN users u ON u.id = c.user_id
        WHERE c.district_id = $1 AND c.school_id = $2 AND c.removed_at IS NULL ORDER BY u.display_name, c.role`, [a.districtId, school]);
    // Who could be named: active SROs, counselors and secretaries at the school (principals only).
    const eligible = a.role !== "principal" ? [] : await rows(c, `SELECT m.user_id, m.role, u.display_name FROM memberships m
        JOIN users u ON u.id = m.user_id AND u.status = 'active'
        WHERE m.district_id = $1 AND m.school_id = $2 AND m.status = 'active' AND m.role = ANY($3::text[])
        ORDER BY u.display_name, m.role`, [a.districtId, school, CREW_ROLES]);
    return { crew: crew.map(crewRow), eligible: eligible.map(r => ({ userId: r.user_id, role: r.role, displayName: r.display_name })) };
  }));

  app.post("/api/dismissal-crew", requireSession, limit, requireCsrf, wrap(async (c, req) => {
    const school = manager(req), b = req.body;
    if (!onlyKeys(b, ["userId", "role"]) || !validId(b.userId) || !CREW_ROLES.includes(b.role))
      throw new HttpError(400, "invalid_crew_member", { hint: "userId and role (sro, counselor or school_secretary)" });
    const ok = await one(c, "SELECT eduos_crew_member_eligible($1, $2, $3, $4) AS ok", [req.actor.districtId, school, b.userId, b.role]);
    if (!ok?.ok) throw new HttpError(409, "not_eligible");
    const row = await one(c, `INSERT INTO school_dismissal_crew(district_id, school_id, user_id, role, added_by)
        VALUES($1, $2, $3, $4, $5) RETURNING *`, [req.actor.districtId, school, b.userId, b.role, req.actor.userId]);
    await audit(c, req, "add", "school_dismissal_crew", row.id, null);
    return crewRow(row);
  }, 201));

  app.post("/api/dismissal-crew/:id/remove", requireSession, limit, requireCsrf, wrap(async (c, req) => {
    const school = manager(req);
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_id");
    const reason = req.body?.reason;
    if (!onlyKeys(req.body, ["reason"]) || typeof reason !== "string" || !reason.trim() || reason.trim().length > 300)
      throw new HttpError(400, "reason_required");
    const cur = await one(c, "SELECT removed_at FROM school_dismissal_crew WHERE id = $1 AND school_id = $2", [req.params.id, school]);
    if (!cur) throw new HttpError(404, "not_found");
    if (cur.removed_at) throw new HttpError(409, "already_removed");
    const row = await one(c, `UPDATE school_dismissal_crew SET removed_by = $2, removal_reason = $3
        WHERE id = $1 AND removed_at IS NULL RETURNING *`, [req.params.id, req.actor.userId, reason.trim()]);
    if (!row) throw new HttpError(409, "already_removed");
    await audit(c, req, "remove", "school_dismissal_crew", row.id, null);
    return crewRow(row);
  }));

  app.get("/api/dismissal-crew/me", requireSession, limit, wrap(async (c, req) => ({
    onCrew: CREW_ROLES.includes(req.actor.role) && Boolean(req.actor.schoolId) && await onCrew(c, req.actor.schoolId)
  })));

  app.get("/api/dismissal-crew/learners", requireSession, limit, wrap(async (c, req) => {
    const q = req.query.q;
    if (typeof q !== "string" || q.trim().length < 2 || q.length > 100) throw new HttpError(400, "query_required");
    if (!CREW_ROLES.includes(req.actor.role) || !req.actor.schoolId || !(await onCrew(c, req.actor.schoolId))) throw new HttpError(403, "forbidden");
    const list = await rows(c, "SELECT * FROM eduos_crew_learners($1)", [q]);
    await audit(c, req, "read", "crew_learner_lookup", req.actor.schoolId, `count=${list.length}`);
    return list.map(r => ({ id: r.id, displayName: r.display_name, localStudentNumber: r.local_student_number,
      ...(r.grade_level ? { grade: r.grade_level } : {}) }));
  }));
}
