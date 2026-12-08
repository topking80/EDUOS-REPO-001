// SAFE-08 slice 1: emergency contact checks (db/267).
//
// A school leader records that they verified a student's emergency contacts; a linked
// parent or guardian records that they confirmed them. A check says who and when and
// nothing else: these routes never read or return the contacts themselves (those stay
// behind the Health Office grant and read log, db/194).
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { requirePermission } from "./policy.js";
import { withTenantTransaction } from "./db.js";
import { config } from "./config.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";

export function registerEmergencyContactCheckRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: config.safetyRateLimit, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `contact-checks:${req.actor?.userId}` });
  const BASE = "/api/students/:studentId/emergency-contact-checks";

  const record = (kind, action) => async (req, res, next) => {
    const a = req.actor;
    if (!validId(req.params.studentId) || (req.body && Object.keys(req.body).length)) return res.status(400).json({ error: "invalid_check" });
    try {
      const out = await withTenantTransaction(a, async client => {
        // Row security shows a leader their school's students and a family member their own child; anyone else gets a 404.
        if (!(await one(client, "SELECT 1 AS ok FROM students WHERE id=$1 AND district_id=$2", [req.params.studentId, a.districtId]))) throw new HttpError(404, "student_not_found");
        if (!(await one(client, "SELECT 1 AS ok FROM emergency_contact_change_markers WHERE student_id=$1 AND district_id=$2", [req.params.studentId, a.districtId]))) throw new HttpError(404, "student_not_found");
        const c = await one(client, `INSERT INTO emergency_contact_checks(district_id,student_id,kind) VALUES($1,$2,$3) RETURNING id,kind,checked_at AS "checkedAt"`, [a.districtId, req.params.studentId, kind]);
        await audit(client, req, action, "emergency_contact_check", c.id);
        return c;
      });
      res.status(201).json({ data: out });
    } catch (e) { e?.code === "42501" || e?.code === "23514" ? res.status(403).json({ error: "check_refused" }) : sendError(res, next, e); }
  };
  app.post(`${BASE}/verify`, requireSession, limiter, requireCsrf, requirePermission("pickup", "manage"), record("staff_verified", "verify"));
  app.post(`${BASE}/confirm`, requireSession, limiter, requireCsrf, requirePermission("pickup", "request"), record("family_confirmed", "confirm"));

  // The latest check of each kind: when, never who.
  app.get(BASE, requireSession, limiter, requirePermission("pickup", "read"), async (req, res, next) => {
    const a = req.actor;
    if (!validId(req.params.studentId)) return res.status(400).json({ error: "invalid_student" });
    try {
      const data = await withTenantTransaction(a, async client => {
        if (!(await one(client, "SELECT 1 AS ok FROM students WHERE id=$1 AND district_id=$2", [req.params.studentId, a.districtId]))) throw new HttpError(404, "student_not_found");
        if (!(await one(client, "SELECT 1 AS ok FROM emergency_contact_change_markers WHERE student_id=$1 AND district_id=$2", [req.params.studentId, a.districtId]))) throw new HttpError(404, "student_not_found");
        const status = await one(client, `WITH source AS (
          SELECT s.id, GREATEST(m.contacts_changed_at, custody.expired_at) AS contacts_changed_at
            FROM students s
            LEFT JOIN emergency_contact_change_markers m ON m.student_id=s.id AND m.district_id=s.district_id
            LEFT JOIN LATERAL (
              -- A custody restriction also changes the visible contact set when
              -- ends_on passes, without a row write to fire a trigger.
              SELECT max((r.ends_on + 1)::timestamp AT TIME ZONE current_setting('TimeZone')) AS expired_at
                FROM student_custody_restrictions r
               WHERE r.student_id=s.id AND r.district_id=s.district_id
                 AND r.lifted_at IS NULL AND r.ends_on < current_date
            ) custody ON true
           WHERE s.id=$1 AND s.district_id=$2
        )
        SELECT
          max(c.checked_at) FILTER (WHERE c.kind='staff_verified') AS "staffVerified",
          max(c.checked_at) FILTER (WHERE c.kind='family_confirmed') AS "familyConfirmed",
          source.contacts_changed_at AS "contactsChangedAt",
          bool_or(c.kind='staff_verified' AND c.checked_at >= source.contacts_changed_at) AS "staffAfterChange",
          bool_or(c.kind='family_confirmed' AND c.checked_at >= source.contacts_changed_at) AS "familyAfterChange"
          FROM source
          LEFT JOIN emergency_contact_checks c ON c.student_id=source.id
          GROUP BY source.contacts_changed_at`, [req.params.studentId, a.districtId]);
        await audit(client, req, "read", "emergency_contact_check", req.params.studentId);
        // Compared in SQL at microsecond precision; JavaScript dates keep only milliseconds.
        const current = (checkedAt, afterChange) => Boolean(checkedAt && (!status.contactsChangedAt || afterChange));
        const staffCurrent = current(status.staffVerified, status.staffAfterChange);
        const familyCurrent = current(status.familyConfirmed, status.familyAfterChange);
        return {
          staffVerified: status.staffVerified,
          familyConfirmed: status.familyConfirmed,
          contactsChangedAt: status.contactsChangedAt,
          staffVerifiedCurrent: staffCurrent,
          familyConfirmedCurrent: familyCurrent,
          staffVerifiedLapsed: Boolean(status.staffVerified) && !staffCurrent,
          familyConfirmedLapsed: Boolean(status.familyConfirmed) && !familyCurrent
        };
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });
}
