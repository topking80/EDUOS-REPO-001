// TEACH-08: server-derived roster and explicit classroom-media participant selection.
// Asset creation writes metadata only; uploads and delivery remain disabled.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { requirePermission } from "./policy.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, cleanText, HttpError, sendError } from "./role-app-util.js";

const STAFF = new Set(["teacher", "principal"]);
const onlyClassroomMediaStaff = (req, res, next) =>
  STAFF.has(req.actor?.role) ? next() : res.status(403).json({ error: "classroom_media_staff_only" });

export function registerClassroomMediaRoutes(app) {
  const limiter = rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: req => `classroom-media:${req.actor?.userId}`
  });

  const guardianLimiter = rateLimit({
    windowMs: 60_000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: req => `classroom-media-guardian:${req.actor?.userId}`
  });

  // The active course roster is the candidate set, not a claim that every
  // enrolled learner is depicted. The teacher must explicitly select people.
  app.get("/api/classroom-media/courses/:courseId/roster",
    requireSession, limiter, requirePermission("learning", "read"), onlyClassroomMediaStaff,
    async (req, res, next) => {
      if (!validId(req.params.courseId)) return res.status(400).json({ error: "invalid_course_id" });
      try {
        const data = await withTenantTransaction(req.actor, async client => {
          const course = await one(client, `SELECT id,title,school_id
              FROM courses
             WHERE id=$1 AND status='active' AND eduos_can_manage_course(id)`, [req.params.courseId]);
          if (!course) throw new HttpError(404, "course_not_found");

          const students = await rows(client, `SELECT s.id,s.display_name,s.grade_level
              FROM course_enrollments e
              JOIN students s ON s.id=e.student_id AND s.district_id=e.district_id
             WHERE e.course_id=$1 AND e.district_id=$2 AND e.status='active'
               AND s.school_id=$3 AND s.records_deleted_at IS NULL
             ORDER BY s.display_name,s.id`, [course.id, req.actor.districtId, course.school_id]);

          await audit(client, req, "read", "classroom_media_roster", course.id, `students=${students.length}`);
          return { course: { id: course.id, title: course.title }, students };
        });
        res.setHeader("Cache-Control", "no-store");
        res.json({ data });
      } catch (e) { sendError(res, next, e); }
    });

  // The database definer creates a server-generated asset UUID and accepts
  // only an explicit subset of the current active course roster. It writes
  // no file/object and does not enable upload, moderation, or delivery.
  app.post("/api/classroom-media/courses/:courseId/assets",
    requireSession, limiter, requireCsrf, requirePermission("learning", "teach"), onlyClassroomMediaStaff,
    async (req, res, next) => {
      const body = req.body || {};
      if (!validId(req.params.courseId)
          || Object.keys(body).some(key => !["studentIds", "audience", "altText", "caption"].includes(key))
          || !Array.isArray(body.studentIds) || body.studentIds.length < 1 || body.studentIds.length > 100
          || body.studentIds.some(id => !validId(id))
          || new Set(body.studentIds).size !== body.studentIds.length
          || !["teacher_only", "course_students"].includes(body.audience ?? "teacher_only")
          || !cleanText(body.altText, 500, 1)
          || (body.caption !== undefined && body.caption !== null && !cleanText(body.caption, 500, 0))) {
        return res.status(400).json({ error: "invalid_classroom_media_asset" });
      }

      try {
        const data = await withTenantTransaction(req.actor, async client => {
          const created = await one(client,
            "SELECT eduos_classroom_media_asset_create($1,$2::uuid[],$3,$4,$5) AS asset_id",
            [req.params.courseId, body.studentIds, body.audience ?? "teacher_only", body.altText.trim(), body.caption?.trim() || null]);
          await audit(client, req, "create", "classroom_media_asset", created.asset_id,
            `participants=${body.studentIds.length};audience=${body.audience ?? "teacher_only"};upload=disabled`);
          return { assetId: created.asset_id, lifecycleStatus: "pending_upload", uploadEnabled: false };
        });
        res.setHeader("Cache-Control", "no-store");
        res.status(201).json({ data });
      } catch (e) { sendError(res, next, e); }
    });

  // Guardian decisions are asset-, learner-, and audience-specific. The
  // database derives the guardian from the authenticated context and rechecks
  // the active family link plus custody scope; no delivery is enabled here.
  app.post("/api/classroom-media/assets/:assetId/consent",
    requireSession, guardianLimiter, requireCsrf,
    async (req, res, next) => {
      const body = req.body || {};
      if (req.actor?.role !== "parent") return res.status(403).json({ error: "classroom_media_guardian_only" });
      if (!validId(req.params.assetId)
          || Object.keys(body).some(key => !["studentId", "decision", "verificationId"].includes(key))
          || !validId(body.studentId)
          || !["approved", "denied", "withdrawn"].includes(body.decision)
          // SIGN-01: approving is a signing and carries the fresh sign-in made for it; denying and withdrawing don't wait on one.
          || (body.decision === "approved" ? !validId(body.verificationId) : body.verificationId !== undefined)) {
        return res.status(400).json({ error: "invalid_classroom_media_consent" });
      }

      try {
        const data = await withTenantTransaction(req.actor, async client => {
          const result = await one(client,
            "SELECT eduos_classroom_media_consent_signed($1,$2,$3,$4) AS decision",
            [req.params.assetId, body.studentId, body.decision, body.verificationId ?? null])
            .catch(e => { throw e?.code === "23514" && /fresh sign-in/.test(e.message) ? new HttpError(403, "signing_verification_required") : e; });
          await audit(client, req,
            body.decision === "approved" ? "approve_classroom_media_consent"
              : body.decision === "denied" ? "deny_classroom_media_consent"
                : "withdraw_classroom_media_consent",
            "classroom_media_asset", req.params.assetId,
            `student=${body.studentId};decision=${body.decision};delivery=disabled`);
          return {
            assetId: req.params.assetId,
            studentId: body.studentId,
            decision: result.decision,
            deliveryEnabled: false
          };
        });
        res.setHeader("Cache-Control", "no-store");
        res.json({ data });
      } catch (e) { sendError(res, next, e); }
    });
}
