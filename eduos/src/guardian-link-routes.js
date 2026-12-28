// Guardian relationship revocation (db/182). The student's school leaders (the
// principal or vice principal) and the superintendent see a student's family
// links and can end a parent's or guardian's link, with a reason, or restore
// it. Every family view of that child stops at once, because each one checks
// for an active link. A court order or do-not-release instruction still goes
// in pick-up restrictions (src/pickup-routes.js). Ending a link stops portal
// access and cancels that guardian's pick-up passes; the pass lookup also
// refuses a guardian whose link has ended (db/200).
//
//   GET  /api/students/:studentId/guardians
//   POST /api/students/:studentId/guardians/:userId/disable {reason}
//   POST /api/students/:studentId/guardians/:userId/enable {reason}
//
// A learner's own account (relationship 'pupil'). The school's principal or the
// superintendent links a student account to the student record, which is what
// lets the learner see it, and can end a wrong link with a reason. One account
// per learner and one learner per account.
//
//   GET  /api/student-accounts
//   POST /api/students/:studentId/account {userId}
//   POST /api/students/:studentId/account/:userId/unlink {reason}
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf, principalOnly } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, cleanText, HttpError, sendError } from "./role-app-util.js";
import { pageOf, pageSql, paged } from "./paging.js";

const LEADS = ["principal", "vice_principal", "superintendent"];
// Student accounts are principal-only work (db/121): a vice principal, who otherwise
// acts as the principal, is refused on the writes by principalOnly.
const ACCOUNT_LINKERS = ["principal", "superintendent"];

export function registerGuardianLinkRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `gl:${req.actor?.userId}` });
  const allow = (req, roles) => {
    if (req.actor?.tenantKind && req.actor.tenantKind !== "district") throw new HttpError(403, "district_context_required");
    if (!roles.includes(req.actor.role)) throw new HttpError(403, "school_leaders_only");
  };
  const run = (fn, roles = LEADS) => async (req, res, next) => {
    try {
      allow(req, roles);
      if (!validId(req.params.studentId) || (req.params.userId !== undefined && !validId(req.params.userId))) throw new HttpError(400, "invalid_id");
      const data = await withTenantTransaction(req.actor, async c => {
        const st = await one(c, "SELECT id, school_id, display_name, records_deleted_at FROM students WHERE id=$1", [req.params.studentId]);
        if (!st || (req.actor.role !== "superintendent" && st.school_id !== req.actor.schoolId)) throw new HttpError(404, "student_not_found");
        return fn(c, req, st);
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  };
  const change = enable => run(async (c, req, st) => {
    const reason = req.body?.reason;
    if (!cleanText(reason, 500, 3)) throw new HttpError(400, "reason_required");
    const r = await one(c, `UPDATE student_user_links SET status=$3,
        disabled_by=CASE WHEN $3='disabled' THEN $4::uuid END, disabled_at=CASE WHEN $3='disabled' THEN now() END, disabled_reason=CASE WHEN $3='disabled' THEN $5 END
      WHERE student_id=$1 AND user_id=$2 AND relationship IN ('parent','guardian') AND status<>$3 RETURNING relationship`,
      [st.id, req.params.userId, enable ? "active" : "disabled", req.actor.userId, reason.trim()]);
    if (!r) throw new HttpError(404, enable ? "no_disabled_guardian_link" : "no_active_guardian_link");
    // Ending the link also ends their pick-up passes for this child (the lookup
    // refuses a guardian whose link has ended in any case; db/200).
    const passes = enable ? 0 : (await one(c, `WITH t AS (UPDATE pickup_tags SET revoked_at=now() WHERE revoked_at IS NULL
        AND adult_id IN (SELECT id FROM pickup_adults WHERE student_id=$1 AND user_id=$2 AND kind='guardian') RETURNING 1) SELECT count(*)::int AS n FROM t`,
      [st.id, req.params.userId])).n;
    await audit(c, req, enable ? "enable_guardian_link" : "disable_guardian_link", "student", st.id, `guardian=${req.params.userId};${reason.trim().slice(0, 200)}`);
    return { studentId: st.id, userId: req.params.userId, status: enable ? "active" : "disabled",
      ...(enable ? {} : { passesCancelled: passes,
        note: "Portal access and pick-up passes for this child ended. For a court order or do-not-release instruction, also add a pick-up restriction or a custody restriction." }) };
  });

  const link = run(async (c, req, st) => {
    const userId = req.body?.userId;
    if (!validId(userId)) throw new HttpError(400, "invalid_id");
    if (st.records_deleted_at) throw new HttpError(404, "student_not_found");
    // Two links at once must not both pass the one-to-one check below.
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1 || ':student-account', 0))", [req.actor.districtId]);
    const account = await one(c, `SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id
        WHERE m.user_id=$1 AND m.district_id=$2 AND m.school_id=$3 AND m.role='pupil' AND m.status='active' AND u.status='active'`,
      [userId, req.actor.districtId, st.school_id]);
    if (!account) throw new HttpError(400, "student_account_not_at_school");
    const taken = await rows(c, `SELECT student_id, user_id FROM student_user_links
        WHERE relationship='pupil' AND status='active' AND (student_id=$1 OR user_id=$2)`, [st.id, userId]);
    if (taken.some(l => l.user_id === userId && l.student_id !== st.id)) throw new HttpError(409, "account_already_linked");
    if (taken.some(l => l.user_id !== userId)) throw new HttpError(409, "student_already_linked");
    if (!taken.length) {
      await c.query(`INSERT INTO student_user_links(district_id,user_id,student_id,relationship,status) VALUES($1,$2,$3,'pupil','active')
          ON CONFLICT(user_id,student_id,relationship) DO UPDATE SET status='active',disabled_by=NULL,disabled_at=NULL,disabled_reason=NULL`,
        [req.actor.districtId, userId, st.id]);
      await audit(c, req, "link_student_account", "student", st.id, `account=${userId}`);
    }
    return { studentId: st.id, userId, status: "active" };
  }, ACCOUNT_LINKERS);
  const unlink = run(async (c, req, st) => {
    const reason = req.body?.reason;
    if (!cleanText(reason, 500, 3)) throw new HttpError(400, "reason_required");
    const r = await one(c, `UPDATE student_user_links SET status='disabled', disabled_by=$3, disabled_at=now(), disabled_reason=$4
        WHERE student_id=$1 AND user_id=$2 AND relationship='pupil' AND status='active' RETURNING 1`,
      [st.id, req.params.userId, req.actor.userId, reason.trim()]);
    if (!r) throw new HttpError(404, "no_active_student_account");
    await audit(c, req, "unlink_student_account", "student", st.id, `account=${req.params.userId};${reason.trim().slice(0, 200)}`);
    return { studentId: st.id, userId: req.params.userId, status: "disabled" };
  }, ACCOUNT_LINKERS);
  app.post("/api/students/:studentId/account", requireSession, limiter, principalOnly, requireCsrf, link);
  app.post("/api/students/:studentId/account/:userId/unlink", requireSession, limiter, principalOnly, requireCsrf, unlink);
  app.get("/api/student-accounts", requireSession, async (req, res, next) => {
    try {
      allow(req, ACCOUNT_LINKERS);
      const { schoolId = null, q = "", ids } = req.query;
      const filter = typeof ids === "string" ? ids.split(",") : null;
      if ((schoolId !== null && !validId(schoolId)) || typeof q !== "string" || q.length > 100 ||
          (ids !== undefined && (!filter || filter.length > 25 || !filter.every(id => validId(id)))))
        throw new HttpError(400, "invalid_account_filter");
      const pgn = pageOf(req);
      const found = await withTenantTransaction(req.actor, c => rows(c, `SELECT l.student_id, st.display_name AS student_name, l.user_id, u.display_name AS account_name
          FROM student_user_links l JOIN students st ON st.id=l.student_id JOIN users u ON u.id=l.user_id
         WHERE l.relationship='pupil' AND l.status='active' AND st.records_deleted_at IS NULL AND ($1='superintendent' OR st.school_id=$2)
           AND ($3::uuid IS NULL OR st.school_id=$3)
           AND ($4='' OR strpos(lower(st.display_name),lower($4))>0 OR strpos(lower(u.display_name),lower($4))>0)
           AND ($5::uuid[] IS NULL OR l.user_id=ANY($5) OR l.student_id=ANY($5))
         ORDER BY st.display_name, st.id, l.user_id ${pageSql(pgn)}`, [req.actor.role, req.actor.schoolId, schoolId, q.trim(), filter]));
      res.setHeader("Cache-Control", "no-store"); res.json(paged(found, pgn));
    } catch (e) { sendError(res, next, e); }
  });

  app.get("/api/students/:studentId/guardians", requireSession, run(async (c, req, st) =>
    (await rows(c, `SELECT l.user_id, u.display_name, l.relationship, l.status, l.disabled_at, l.disabled_reason
        FROM student_user_links l JOIN users u ON u.id=l.user_id WHERE l.student_id=$1 AND l.relationship IN ('parent','guardian') ORDER BY l.status, u.display_name`, [st.id]))
      .map(l => ({ userId: l.user_id, name: l.display_name, relationship: l.relationship, status: l.status, disabledAt: l.disabled_at, disabledReason: l.disabled_reason }))));
  app.post("/api/students/:studentId/guardians/:userId/disable", requireSession, limiter, requireCsrf, change(false));
  app.post("/api/students/:studentId/guardians/:userId/enable", requireSession, limiter, requireCsrf, change(true));
}
