// HO-01 (docs/HEALTH-OFFICE-ARCHITECTURE.md, db/192): Health Office visits.
//
// Clinical records are their own class of data. The runtime role has no
// access to the ho_* tables; every read and write below goes through a
// SECURITY DEFINER function that checks who is asking and logs reads of
// clinical fields in the same statement.
//
//   GET  /api/health/settings                  superintendent, nurse, principal/VP
//   PUT  /api/health/settings                  superintendent {visitRetentionDays, notifyGuardians, reasonCategories}; omitted fields keep their value
//   GET  /api/health/students?q=               nurse: learners at my school (name or student number)
//   GET  /api/health/visits?day=YYYY-MM-DD     nurse: the day's visits, open ones first (logged)
//   POST /api/health/visits                    nurse: check a learner in {studentId, reasonCategory}
//   GET  /api/health/visits/:id                nurse: one visit in full (logged)
//   PATCH /api/health/visits/:id               nurse: notes while open or within a day of check-out
//                                              {assessment?, careGiven?, familyNote?, reasonCategory?, updatedAt?}: only those sent change
//   POST /api/health/visits/:id/checkout       nurse {outcome}
//   GET  /api/health/family/visits?studentId=  guardian: own child's visits, no nurse working notes (logged)
//   GET  /api/health/courses/:id/status        the course's teacher, principal/VP: who is in the health office now (never why)
//   GET  /api/health/students/:id/reads        nurse, principal/VP: who read this learner's health records, and when
//
// Notifications never carry clinical words: "Health office update for Alice."
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";
import { enqueueNotifications, registerNotificationKind } from "./notify.js";

registerNotificationKind("health");

const OUTCOMES = ["returned_to_class", "sent_home", "emergency_services", "other"];
const NOTIFY = ["every_visit", "sent_home_or_emergency", "none"];
const CATEGORY = /^[a-z][a-z0-9_]{1,39}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// A real calendar day (2026-02-31 matches DAY but isn't one: PostgreSQL would reject it).
const isDay = v => typeof v === "string" && DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const text = (v, max) => {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") throw new HttpError(400, "text_expected");
  const t = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  if (t.length > max) throw new HttpError(400, "text_too_long", { max });
  return t || null;
};
const firstName = n => String(n || "").trim().split(/\s+/)[0] || "your child";

export function registerHealthOfficeRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `ho:${req.actor?.userId}` });
  const run = (fn, code = 200) => async (req, res, next) => {
    try {
      if (req.actor?.tenantKind && req.actor.tenantKind !== "district") throw new HttpError(403, "district_context_required");
      if (req.params.id !== undefined && !validId(req.params.id)) throw new HttpError(400, "invalid_id");
      const data = await withTenantTransaction(req.actor, c => fn(c, req));
      res.setHeader("Cache-Control", "no-store");
      res.status(code).json({ data });
    } catch (e) {
      if (e.code === "42501") return sendError(res, next, new HttpError(403, "not_allowed"));
      if (e.code === "P0002") return sendError(res, next, new HttpError(404, e.message));
      if (e.code === "P0001") return sendError(res, next, new HttpError(409, e.message));
      if (e.code === "23505" && e.constraint === "ho_visits_one_open") return sendError(res, next, new HttpError(409, "already_in_the_health_office"));
      sendError(res, next, e);
    }
  };
  const settingsView = r => ({
    retentionSet: r?.visit_retention_days != null, visitRetentionDays: r?.visit_retention_days ?? null,
    notifyGuardians: r?.notify_guardians ?? "every_visit", staffSharingNeedsGuardian: r?.staff_sharing_needs_guardian ?? true,
    learnerSeesCard: r?.learner_sees_card ?? false, breakGlassMinutes: r?.break_glass_minutes ?? 30,
    reasonCategories: r?.reason_categories ?? ["illness", "injury", "medication", "scheduled_care", "check_up", "other"] });
  const visitView = v => ({
    id: v.id, studentId: v.student_id, student: v.student_name, grade: v.grade_level ?? undefined, arrivedAt: v.arrived_at,
    reasonCategory: v.reason_category, outcome: v.outcome, leftAt: v.left_at, nurse: v.nurse_name,
    ...(v.assessment !== undefined ? { assessment: v.assessment, careGiven: v.care_given, familyNote: v.family_note,
      guardiansNotifiedAt: v.guardians_notified_at, returnNoteSentAt: v.return_note_sent_at, updatedAt: v.updated_at, versions: v.versions } : {}) });

  // What to tell whom: the current class's teacher (where, never why) and guardians per the district's choice.
  const notify = async (c, req, visitId, event) => {
    const t = await one(c, "SELECT * FROM eduos_ho_visit_targets($1)", [visitId]);
    if (!t) return;
    const name = firstName(t.student_name);
    const teacherText = {
      arrived: `${name} is in the health office.`,
      returned_to_class: `${name} may return to class from the health office.`,
      sent_home: `${name} has gone home from the health office.`,
      emergency_services: `${name} has left the health office.`,
      other: `${name} has left the health office.` }[event];
    if (t.current_teachers.length) await enqueueNotifications(c, { districtId: req.actor.districtId, schoolId: t.school_id, recipients: t.current_teachers,
      kind: "health", title: "Health office", body: teacherText, refType: "ho_status", refId: visitId });
    // Guardians hear once per visit, at check-out when the outcome is known
    // ("every visit"), or only when their child went home or emergency services were called.
    const tellGuardians = event !== "arrived" && (t.notify === "every_visit" || (t.notify === "sent_home_or_emergency" && ["sent_home", "emergency_services"].includes(event)));
    if (tellGuardians && t.guardians.length) await enqueueNotifications(c, { districtId: req.actor.districtId, schoolId: t.school_id, recipients: t.guardians,
      kind: "health", title: "Health office", body: `Health office update for ${name}. Open EduOS to see it.`, refType: "ho_visit", refId: visitId });
    await c.query("SELECT eduos_ho_mark_notified($1,$2,$3)", [visitId, Boolean(tellGuardians && t.guardians.length), event === "returned_to_class" && t.current_teachers.length > 0]);
  };

  // The SQL returns the row only to superintendents, nurses and principals/VPs; others see the defaults.
  app.get("/api/health/settings", requireSession, limiter, run(async c => settingsView(await one(c, "SELECT * FROM eduos_ho_settings()"))));
  app.put("/api/health/settings", requireSession, limiter, requireCsrf, run(async (c, req) => {
    if (req.actor.role !== "superintendent") throw new HttpError(403, "superintendent_only");
    const b = req.body || {};
    // IMP-04: a field left out keeps its current value (the default only before anything is saved).
    const cur = settingsView(await one(c, "SELECT * FROM eduos_ho_settings()"));
    const days = b.visitRetentionDays ?? cur.visitRetentionDays;
    if (!Number.isInteger(days) || days < 30 || days > 36500) throw new HttpError(400, "retention_days_30_to_36500");
    const notify = b.notifyGuardians ?? cur.notifyGuardians;
    if (!NOTIFY.includes(notify)) throw new HttpError(400, "invalid_notify_guardians");
    const cats = b.reasonCategories ?? cur.reasonCategories;
    if (!Array.isArray(cats) || !cats.length || cats.length > 30 || !cats.every(x => typeof x === "string" && CATEGORY.test(x)) || new Set(cats).size !== cats.length)
      throw new HttpError(400, "invalid_reason_categories");
    await c.query("SELECT eduos_ho_save_settings($1,$2,$3)", [days, notify, cats]);
    await audit(c, req, "update", "ho_settings", req.actor.districtId, `retention_days=${days};notify=${notify}`);
    return settingsView(await one(c, "SELECT * FROM eduos_ho_settings()"));
  }));

  app.get("/api/health/students", requireSession, limiter, run(async (c, req) => {
    if (req.actor.role !== "nurse") throw new HttpError(403, "nurses_only");
    const q = typeof req.query.q === "string" ? req.query.q.slice(0, 80) : "";
    return (await rows(c, "SELECT * FROM eduos_ho_find_students($1)", [q]))
      .map(s => ({ id: s.id, name: s.display_name, grade: s.grade_level, studentNumber: s.local_student_number, openVisitId: s.open_visit }));
  }));

  app.get("/api/health/visits", requireSession, limiter, run(async (c, req) => {
    if (req.actor.role !== "nurse") throw new HttpError(403, "nurses_only");
    if (req.query.day !== undefined && !isDay(req.query.day)) throw new HttpError(400, "invalid_day");
    const day = req.query.day ?? (await one(c, "SELECT eduos_school_today($1)::text AS d", [req.actor.schoolId])).d;
    return { day, visits: (await rows(c, "SELECT * FROM eduos_ho_day($1::date)", [day])).map(visitView) };
  }));

  app.post("/api/health/visits", requireSession, limiter, requireCsrf, run(async (c, req) => {
    const b = req.body || {};
    if (!validId(b.studentId)) throw new HttpError(400, "invalid_student");
    if (typeof b.reasonCategory !== "string" || !CATEGORY.test(b.reasonCategory)) throw new HttpError(400, "invalid_reason_category");
    const id = (await one(c, "SELECT eduos_ho_check_in($1,$2) AS id", [b.studentId, b.reasonCategory])).id;
    await audit(c, req, "check_in", "ho_visit", id, null);
    await notify(c, req, id, "arrived");
    return visitView(await one(c, "SELECT * FROM eduos_ho_visit($1)", [id]));
  }, 201));

  app.get("/api/health/visits/:id", requireSession, limiter, run(async (c, req) => {
    const v = await one(c, "SELECT * FROM eduos_ho_visit($1)", [req.params.id]);
    if (!v) throw new HttpError(404, "visit_not_found");
    return visitView(v);
  }));

  app.patch("/api/health/visits/:id", requireSession, limiter, requireCsrf, run(async (c, req) => {
    const b = req.body || {};
    if (b.reasonCategory !== undefined && (typeof b.reasonCategory !== "string" || !CATEGORY.test(b.reasonCategory))) throw new HttpError(400, "invalid_reason_category");
    // IMP-05 (db/208): only the fields sent change, under the row lock; with
    // updatedAt (what the nurse opened) a save that crossed another is refused.
    if (b.updatedAt !== undefined && (typeof b.updatedAt !== "string" || Number.isNaN(Date.parse(b.updatedAt)))) throw new HttpError(400, "invalid_updated_at");
    const set = ["reasonCategory", "assessment", "careGiven", "familyNote"].filter(k => b[k] !== undefined);
    await c.query("SELECT eduos_ho_update_visit($1,$2,$3,$4,$5,$6,$7)", [req.params.id, b.reasonCategory ?? null,
      b.assessment === undefined ? null : text(b.assessment, 4000), b.careGiven === undefined ? null : text(b.careGiven, 2000),
      b.familyNote === undefined ? null : text(b.familyNote, 1000), set, b.updatedAt ?? null]);
    await audit(c, req, "update", "ho_visit", req.params.id, null);
    return visitView(await one(c, "SELECT * FROM eduos_ho_visit($1)", [req.params.id]));
  }));

  app.post("/api/health/visits/:id/checkout", requireSession, limiter, requireCsrf, run(async (c, req) => {
    const outcome = req.body?.outcome;
    if (!OUTCOMES.includes(outcome)) throw new HttpError(400, "invalid_outcome");
    const r = await one(c, "SELECT * FROM eduos_ho_check_out($1,$2)", [req.params.id, outcome]);
    if (!r) throw new HttpError(404, "visit_not_found");
    await audit(c, req, "check_out", "ho_visit", req.params.id, `outcome=${outcome}`);
    await notify(c, req, req.params.id, outcome);
    return visitView(await one(c, "SELECT * FROM eduos_ho_visit($1)", [req.params.id]));
  }));

  app.get("/api/health/family/visits", requireSession, limiter, run(async (c, req) => {
    if (!validId(req.query.studentId)) throw new HttpError(400, "invalid_student");
    if (req.actor.role !== "parent") throw new HttpError(403, "families_only");
    return (await rows(c, "SELECT * FROM eduos_ho_family_visits($1)", [req.query.studentId])).map(v => ({
      id: v.id, arrivedAt: v.arrived_at, reasonCategory: v.reason_category, careGiven: v.care_given, familyNote: v.family_note,
      outcome: v.outcome, leftAt: v.left_at, nurse: v.nurse_name, school: v.school_name }));
  }));

  app.get("/api/health/courses/:id/status", requireSession, limiter, run(async (c, req) =>
    (await rows(c, "SELECT * FROM eduos_ho_course_status($1)", [req.params.id])).map(s => ({ studentId: s.student_id, student: s.student_name, since: s.since }))));

  app.get("/api/health/students/:id/reads", requireSession, limiter, run(async (c, req) => {
    if (!["nurse", "principal", "vice_principal"].includes(req.actor.role)) throw new HttpError(403, "not_allowed");
    return (await rows(c, "SELECT * FROM eduos_ho_reads($1)", [req.params.id]))
      .map(r => ({ user: r.user_name, role: r.role, recordType: r.record_type, rows: r.rows_read, readAt: r.read_at }));
  }));
}
