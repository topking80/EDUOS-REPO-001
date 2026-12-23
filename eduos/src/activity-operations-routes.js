// Clubs & sports operations (db/152): attendance at an activity's meetings,
// practices and games, and athletic physical clearance dates and forms.
import crypto from "node:crypto";
import express from "express";
import { sha256 } from "./oidc.js";
import { detectKind } from "./class-share-files.js";
import { historyMedia } from "./history-media-routes.js";
import { rateLimit } from "express-rate-limit";
import { physicalExpiry } from "./sports-eligibility.js";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, HttpError, sendError, dayIn } from "./role-app-util.js";
import { ATTENDANCE_STATUSES, physicalStatus, validMarks } from "./activity-operations.js";

const DISTRICT = role => ["superintendent", "it_admin"].includes(role);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const validDate = v => typeof v === "string" && DATE.test(v) && v >= "0001-01-01" && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

const wrap = fn => async (req, res, next) => {
  try {
    const data = await withTenantTransaction(req.actor, c => fn(c, req));
    res.setHeader("Cache-Control", "no-store");
    res.json({ data });
  } catch (e) { sendError(res, next, e); }
};

async function managedEvent(c, a, eventId) {
  const ev = await one(c, `SELECT e.id,e.title,e.starts_at,e.ends_at,e.status,e.activity_id,a.school_id,a.kind,a.title AS activity_title
      FROM school_events e JOIN school_activities a ON a.id=e.activity_id AND a.district_id=e.district_id
     WHERE e.id=$1 AND e.district_id=$2 AND ($3::uuid IS NULL OR a.school_id=$3)`, [eventId, a.districtId, DISTRICT(a.role) ? null : a.schoolId]);
  if (!ev) throw new HttpError(404, "event_not_found");
  const ok = await one(c, "SELECT eduos_can_manage_roster($1,$2) AS ok", [ev.activity_id, ev.school_id]);
  if (!ok?.ok) throw new HttpError(404, "event_not_found");
  return ev;
}

// Learners on the activity: the sport roster, plus club members through their pupil link.
function participants(c, districtId, activityId) {
  return rows(c, `SELECT s.id AS student_id,s.display_name,s.grade_level FROM students s
     WHERE s.district_id=$1 AND (
       EXISTS(SELECT 1 FROM activity_roster_entries r WHERE r.district_id=$1 AND r.activity_id=$2 AND r.student_id=s.id AND r.status='active')
       OR EXISTS(SELECT 1 FROM activity_memberships m JOIN student_user_links l ON l.user_id=m.user_id AND l.district_id=m.district_id
                  AND l.relationship='pupil' AND l.status='active'
                 WHERE m.district_id=$1 AND m.activity_id=$2 AND m.status='active' AND l.student_id=s.id))
     ORDER BY s.display_name LIMIT 500`, [districtId, activityId]);
}

export function registerActivityOperationsRoutes(app) {
  app.get("/api/events/:id/attendance", requireSession, wrap(async (c, req) => {
    const a = req.actor; if (!validId(req.params.id)) throw new HttpError(400, "invalid_event_id");
    const ev = await managedEvent(c, a, req.params.id);
    const people = await participants(c, a.districtId, ev.activity_id);
    const marks = await rows(c, "SELECT student_id,status,marked_at FROM activity_event_attendance WHERE district_id=$1 AND event_id=$2", [a.districtId, ev.id]);
    const byStudent = new Map(marks.map(m => [m.student_id, m]));
    const students = people.map(p => ({ studentId: p.student_id, name: p.display_name, grade: p.grade_level, status: byStudent.get(p.student_id)?.status || null, markedAt: byStudent.get(p.student_id)?.marked_at || null }));
    const counts = Object.fromEntries(ATTENDANCE_STATUSES.map(s => [s, students.filter(x => x.status === s).length]));
    return { event: { id: ev.id, title: ev.title, startsAt: ev.starts_at, activityId: ev.activity_id, activityTitle: ev.activity_title, kind: ev.kind }, students, counts, unmarked: students.filter(x => !x.status).length };
  }));

  app.put("/api/events/:id/attendance", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!validId(req.params.id) || !validMarks(b.marks)) return res.status(400).json({ error: "invalid_attendance" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const ev = await managedEvent(c, a, req.params.id);
        if (ev.status === "cancelled") throw new HttpError(409, "event_cancelled");
        if (new Date(ev.starts_at).getTime() > Date.now() + 60 * 60 * 1000) throw new HttpError(409, "event_not_started");
        const allowed = new Set((await participants(c, a.districtId, ev.activity_id)).map(p => p.student_id));
        for (const m of b.marks) if (!allowed.has(m.studentId)) throw new HttpError(409, "student_not_on_activity");
        for (const m of b.marks) {
          await c.query(`INSERT INTO activity_event_attendance(district_id,school_id,activity_id,event_id,student_id,status,marked_by)
              VALUES($1,$2,$3,$4,$5,$6,$7)
              ON CONFLICT(district_id,event_id,student_id) DO UPDATE SET status=EXCLUDED.status,marked_by=EXCLUDED.marked_by,marked_at=now()`,
            [a.districtId, ev.school_id, ev.activity_id, ev.id, m.studentId, m.status, a.userId]);
        }
        const counts = Object.fromEntries(ATTENDANCE_STATUSES.map(s => [s, b.marks.filter(m => m.status === s).length]));
        await audit(c, req, "mark", "activity_event_attendance", ev.id, `activity=${ev.activity_id};${ATTENDANCE_STATUSES.map(s => `${s}=${counts[s]}`).join(";")}`);
        return { eventId: ev.id, saved: b.marks.length, counts };
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  const recorder = role => ["nurse", "athletic_trainer"].includes(role);
  const statusFor = (role, row) => {
    const dates = physicalStatus(row.cleared_on ? row : null);
    return recorder(role) || ["parent", "pupil"].includes(role) ? dates : { status: dates.status, expiresOn: dates.expiresOn };
  };
  app.get("/api/sports/physical-teams", requireSession, wrap(async (c, req) => {
    if (!(await one(c, "SELECT eduos_can_record_physical($1) AS ok", [req.actor.schoolId])).ok) throw new HttpError(403, "school_staff_required");
    return rows(c, "SELECT * FROM eduos_physical_teams()");
  }));

  app.get("/api/activities/:id/physicals", requireSession, wrap(async (c, req) => {
    const a = req.actor; if (!validId(req.params.id)) throw new HttpError(400, "invalid_activity_id");
    let act, list;
    if (recorder(a.role)) {
      act = await one(c, "SELECT id FROM eduos_physical_teams() WHERE id=$1", [req.params.id]);
      if (!act) throw new HttpError(404, "activity_not_found");
      list = await rows(c, "SELECT * FROM eduos_team_physicals($1)", [act.id]);
    } else {
      act = await one(c, "SELECT id,school_id,kind FROM school_activities WHERE id=$1 AND district_id=$2 AND ($3::uuid IS NULL OR school_id=$3)", [req.params.id, a.districtId, DISTRICT(a.role) ? null : a.schoolId]);
      if (!act) throw new HttpError(404, "activity_not_found");
      if (!(await one(c, "SELECT eduos_can_manage_roster($1,$2) AS ok", [act.id, act.school_id]))?.ok) throw new HttpError(404, "activity_not_found");
      if (act.kind !== "sport") throw new HttpError(400, "physicals_require_sport_team");
      if (a.role === "superintendent") {
        const summary = await one(c, "SELECT * FROM eduos_school_physical_counts($1)", [act.school_id]);
        await audit(c, req, "view", "physical_clearance_status", act.school_id, "school totals");
        return { activityId: act.id, countsOnly: true, students: [], summary };
      }
      list = await rows(c, `SELECT r.student_id,s.display_name,s.grade_level,r.jersey_number,p.cleared_on,p.expires_on
          FROM activity_roster_entries r JOIN students s ON s.id=r.student_id AND s.district_id=r.district_id AND s.school_id=r.school_id
          LEFT JOIN LATERAL (SELECT cleared_on,expires_on FROM student_physical_clearances x WHERE x.district_id=r.district_id AND x.student_id=r.student_id AND x.school_id=r.school_id ORDER BY recorded_at DESC LIMIT 1) p ON true
         WHERE r.district_id=$1 AND r.activity_id=$2 AND r.status='active' ORDER BY s.display_name LIMIT 500`, [a.districtId, act.id]);
    }
    const students = list.map(r => ({ studentId: r.student_id, name: r.display_name, grade: r.grade_level, jersey: r.jersey_number, ...statusFor(a.role, r) }));
    const summary = Object.fromEntries(["cleared", "expiring", "expired", "missing"].map(s => [s, students.filter(x => x.status === s).length]));
    await audit(c, req, "view", "physical_clearance_status", act.id, Object.entries(summary).map(([k, v]) => `${k}=${v}`).join(";"));
    return { activityId: act.id, students, summary };
  }));

  const formLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  const missing = () => new HttpError(404, "form_not_found");
  const key = (actor, id) => `health/${actor.districtId}/physicals/${id}`;
  async function checkStudent(c, req, uploading) {
    if (!validId(req.params.id) ||
      !(await one(c, "SELECT eduos_physical_form_school($1,$2) AS school", [req.params.id, uploading])).school) throw missing();
  }

  app.get("/api/students/:id/physical-forms", requireSession, formLimit, wrap(async (c, req) => {
    await checkStudent(c, req, false);
    return rows(c, `SELECT id, scanned_at AS "scannedAt", mime_type AS "mimeType", size_bytes AS "sizeBytes", credential, waiting
      FROM eduos_physical_forms($1)`, [req.params.id]);
  }));

  const parseFile = express.raw({ type: () => true, limit: "10mb", inflate: false });
  app.post("/api/students/:id/physical-forms", requireSession, requireCsrf, formLimit, async (req, res, next) => {
    try {
      await withTenantTransaction(req.actor, c => checkStudent(c, req, true));
      const { storage, scanner } = historyMedia();
      if (!storage) throw new HttpError(503, "file_storage_not_configured");
      if (!scanner) throw new HttpError(503, "scanning_not_configured");
      const credential = req.get("X-Clinician-Credential") ?? null;
      if (credential !== null && !["MD", "DO", "NP", "PA", "other"].includes(credential)) throw new HttpError(400, "invalid_credential");
      const blocked = async (status, code) => {
        await withTenantTransaction(req.actor, c => audit(c, req, "blocked", "physical_form", null, null, "failure"));
        res.status(status).json({ error: code });
      };
      const error = await new Promise(resolve => parseFile(req, res, resolve));
      if (error?.status === 413) return await blocked(413, "file_too_large");
      const body = req.body;
      if (error || Array.isArray(body) || !Buffer.isBuffer(body) || !body.length) return await blocked(400, "file_required");
      const mime = ["pdf", "png", "jpg"].map(ext => detectKind(body, "form." + ext)?.mime).find(Boolean);
      if (!mime) return await blocked(400, "file_type_not_allowed");
      const scan = await scanner.scan(body).catch(() => null);
      if (scan?.verdict === "infected") return await blocked(422, "file_failed_virus_scan");
      if (scan?.verdict !== "clean") return await blocked(503, "scanning_unavailable");
      const data = await withTenantTransaction(req.actor, async c => {
        const form = await one(c, "SELECT * FROM eduos_add_physical_form($1,$2,$3,$4,$5)",
          [req.params.id, mime, body.length, sha256(body), credential]);
        if (!form) throw missing();
        await audit(c, req, "upload", "physical_form", form.id);
        await storage.put(key(req.actor, form.id), body, mime).catch(() => { throw new HttpError(503, "storage_unavailable"); });
        return form;
      });
      res.set("Cache-Control", "no-store").status(201).json({ data });
    } catch (e) {
      if (e.code === "P0001" && e.message === "retention_not_set") return res.status(409).json({ error: e.message });
      sendError(res, next, e);
    }
  });

  app.post("/api/physical-forms/:id/link", requireSession, requireCsrf, formLimit, wrap(async (c, req) => {
    const token = crypto.randomBytes(32).toString("base64url");
    if (!validId(req.params.id) || !(await one(c, "SELECT eduos_physical_link($1,$2) AS id", [req.params.id, sha256(token)])).id) throw missing();
    return { url: `/api/physical-forms/files/${token}`, expiresInSeconds: 60 };
  }));

  app.get("/api/physical-forms/files/:token", requireSession, formLimit, async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    try {
      if (!/^[A-Za-z0-9_-]{43}$/.test(req.params.token)) throw missing();
      const f = await withTenantTransaction(req.actor, c => one(c, "SELECT * FROM eduos_open_physical_form($1)", [sha256(req.params.token)]));
      if (!f) throw missing();
      const { storage } = historyMedia();
      if (!storage) throw new HttpError(503, "file_storage_not_configured");
      const body = await storage.get(key(req.actor, f.id), f.size_bytes).catch(() => null);
      if (!body || body.length !== f.size_bytes || sha256(body) !== f.sha256) throw new HttpError(503, "file_unavailable");
      res.set({ "Content-Type": f.mime_type, "Content-Disposition": "attachment; filename=physical." + (f.mime_type === "application/pdf" ? "pdf" : f.mime_type.slice(6)),
        "X-Content-Type-Options": "nosniff" }).send(body);
    } catch (e) { sendError(res, next, e); }
  });

  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  app.post("/api/students/:id/physical-clearance", requireSession, requireCsrf, limiter, async (req, res, next) => {
    const a = req.actor, { clearedOn, expiresOn, formId } = req.body || {};
    if (!recorder(a.role)) return res.status(403).json({ error: "physical_recorder_required" });
    const explicit = expiresOn != null && expiresOn !== "";
    if (!validId(req.params.id) || (formId !== undefined && !validId(formId)) || !validDate(clearedOn) || (explicit && (!validDate(expiresOn) || expiresOn <= clearedOn)))
      return res.status(400).json({ error: "invalid_physical_clearance" });
    try {
      const data = await withTenantTransaction(a, async c => {
        if (clearedOn > dayIn((await one(c, "SELECT timezone FROM schools WHERE id=$1", [a.schoolId]))?.timezone)) throw new HttpError(400, "cleared_on_in_future");
        const expiry = explicit ? expiresOn : physicalExpiry(clearedOn, await one(c, "SELECT * FROM eduos_physical_length()") ?? {});
        const r = await one(c, "SELECT * FROM eduos_record_physical($1,$2,$3)", [req.params.id, clearedOn, expiry]);
        if (!r) throw new HttpError(404, "student_not_found");
        // The event names the clearance record, which only clearance readers can tie to a learner;
        // the audit log itself carries no student ID (2026-11-29 audit).
        if (formId && !(await one(c, "SELECT eduos_review_physical_form($1,$2) AS id", [formId, r.id])).id) throw missing();
        await audit(c, req, "record", "physical_clearance", r.id, `expires=${physicalStatus(r).expiresOn}`);
        return { id: r.id, studentId: req.params.id, ...physicalStatus(r) };
      });
      res.status(201).json({ data });
    } catch (e) { if (e?.code === "23514") return res.status(400).json({ error: "invalid_physical_clearance" }); sendError(res, next, e); }
  });

  // Family view: their learner's clearance status without the form.
  app.get("/api/students/:id/physical-clearance", requireSession, wrap(async (c, req) => {
    const a = req.actor; if (!validId(req.params.id)) throw new HttpError(400, "invalid_student_id");
    const latest = await one(c, "SELECT * FROM eduos_physical_status($1)", [req.params.id]);
    if (!latest) throw new HttpError(404, "student_not_found");
    return { studentId: req.params.id, ...statusFor(a.role, latest) };
  }));

  // Guardian consent for clubs below high school (db/051, db/152).
  app.get("/api/my/club-approvals", requireSession, wrap(async (c, req) => {
    const a = req.actor;
    if (!["parent", "pupil"].includes(a.role)) throw new HttpError(403, "family_access_required");
    if (a.role === "pupil") {
      return rows(c, `SELECT m.id,m.activity_id,a.title AS activity_title,m.status,m.joined_at
          FROM activity_memberships m JOIN school_activities a ON a.id=m.activity_id AND a.district_id=m.district_id
         WHERE m.district_id=$1 AND m.user_id=$2 AND a.kind='club' ORDER BY m.joined_at DESC LIMIT 100`, [a.districtId, a.userId]);
    }
    return rows(c, `SELECT m.id,m.activity_id,a.title AS activity_title,m.status,m.joined_at,s.id AS student_id,s.display_name AS student_name,s.grade_level
        FROM activity_memberships m
        JOIN school_activities a ON a.id=m.activity_id AND a.district_id=m.district_id
        JOIN student_user_links kp ON kp.district_id=m.district_id AND kp.user_id=m.user_id AND kp.relationship='pupil' AND kp.status='active'
        JOIN student_user_links gp ON gp.district_id=m.district_id AND gp.student_id=kp.student_id AND gp.user_id=$2 AND gp.relationship IN ('parent','guardian') AND gp.status='active'
        JOIN students s ON s.id=kp.student_id AND s.district_id=m.district_id
       WHERE m.district_id=$1 AND a.kind='club' ORDER BY (m.status='pending') DESC,m.joined_at DESC LIMIT 100`, [a.districtId, a.userId]);
  }));

  app.post("/api/activity-memberships/:id/consent", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, decision = req.body?.decision;
    if (a.role !== "parent") return res.status(403).json({ error: "guardian_consent_only" });
    if (!validId(req.params.id) || !["active", "declined"].includes(decision)) return res.status(400).json({ error: "invalid_club_consent" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const m = await one(c, `SELECT m.id,m.activity_id,m.user_id,m.status,a.kind,eduos_guardian_of_member(m.user_id) AS ok
            FROM activity_memberships m JOIN school_activities a ON a.id=m.activity_id AND a.district_id=m.district_id
           WHERE m.id=$1 AND m.district_id=$2 FOR UPDATE OF m`, [req.params.id, a.districtId]);
        if (!m || !m.ok) throw new HttpError(404, "membership_not_found");
        if (m.kind !== "club") throw new HttpError(400, "club_membership_required");
        const r = await one(c, `UPDATE activity_memberships SET status=$2,reviewed_by=$3 WHERE id=$1 RETURNING id,activity_id,status,reviewed_by`,
          [m.id, decision, a.userId]);
        await audit(c, req, "consent", "activity_membership", r.id, `activity=${m.activity_id};decision=${decision}`);
        return r;
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });
}
