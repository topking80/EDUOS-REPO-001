// TEACH-08: server-derived candidate roster for explicit classroom-media participant selection.
// This endpoint does not create assets, accept uploads, or grant media access.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { requirePermission } from "./policy.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";

const STAFF = new Set(["teacher", "principal"]);
const onlyClassroomMediaStaff = (req, res, next) =>
  STAFF.has(req.actor?.role) ? next() : res.status(403).json({ error: "classroom_media_staff_only" });

export function registerClassroomMediaRoutes(app) {
  const limiter = rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: req => `classroom-media-roster:${req.actor?.userId}`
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
}
