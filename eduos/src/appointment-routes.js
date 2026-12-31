// APP-02: parent-teacher appointments (db/434, docs/APP-02-APPOINTMENTS-REQUIREMENTS.md). District schools only.
//   GET  /api/appointments                      a guardian's bookings, a teacher's times, or a school's bookings
//   GET  /api/appointments/open?studentId=      guardian: the times their child's teachers offer
//   POST /api/appointments/times {day, starts, ends, place}   teacher offers a time (school's local time)
//   POST /api/appointments/times/:id/withdraw                 teacher takes a time back
//   POST /api/appointments {timeId, studentId}                guardian books
//   POST /api/appointments/:id/cancel                         guardian, teacher, principal or vice principal
// Who may see or change what is decided in the database functions; the runtime role can't read the tables.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, keysOnly, trimmedText, roleIn, HttpError, sendError, schoolClock } from "./role-app-util.js";
import { enqueueNotifications, registerNotificationKind } from "./notify.js";

registerNotificationKind("appointment");

const STATUS = { time_not_found: 404, appointment_not_found: 404, time_skipped: 400, time_length: 400, time_past: 400,
  time_overlaps: 409, time_not_open: 409, time_taken: 409, guardian_busy: 409 };
const isDay = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
  && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
const isTime = v => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

export function registerAppointmentRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `appt:${req.actor.userId}` });
  const run = (fn, code = () => 200) => async (req, res, next) => {
    try {
      if (req.actor.tenantKind && req.actor.tenantKind !== "district") throw new HttpError(403, "district_context_required");
      const data = await withTenantTransaction(req.actor, c => fn(c, req));
      res.setHeader("Cache-Control", "no-store"); res.status(code(data)).json({ data });
    } catch (e) {
      if (e.code === "AP001") return sendError(res, next, new HttpError(STATUS[e.message] || 409, e.message));
      sendError(res, next, e);
    }
  };
  const id = value => { if (!validId(value)) throw new HttpError(400, "invalid_id"); return value; };
  // The notice says only that something changed; the person reads the rest after signing in.
  const tell = (c, req, schoolId, userIds, title, refId) => userIds.length && enqueueNotifications(c, {
    districtId: req.actor.districtId, schoolId, kind: "appointment", title, body: null, refType: "appointment", refId,
    recipients: userIds.map(userId => ({ userId })) });

  app.get("/api/appointments", requireSession, roleIn("parent", "teacher", "principal"), limiter, run(async c =>
    (await rows(c, "SELECT * FROM eduos_appointment_list()")).map(r => ({
      timeId: r.time_id, bookingId: r.booking_id, status: r.status, startsAt: r.starts_at, endsAt: r.ends_at, place: r.place,
      timezone: r.timezone, local: schoolClock(r.starts_at, r.ends_at, r.timezone), school: r.school_name,
      teacherUserId: r.teacher_user_id, teacher: r.teacher_name,
      studentId: r.student_id, student: r.student_name, guardian: r.guardian_name }))));

  app.get("/api/appointments/open", requireSession, roleIn("parent"), limiter, run(async (c, req) =>
    (await rows(c, "SELECT * FROM eduos_appointment_open_times($1)", [id(req.query.studentId)])).map(r => ({
      timeId: r.id, teacherUserId: r.teacher_user_id, teacher: r.teacher_name, startsAt: r.starts_at, endsAt: r.ends_at,
      place: r.place, timezone: r.timezone, local: schoolClock(r.starts_at, r.ends_at, r.timezone) }))));

  app.post("/api/appointments/times", requireSession, requireCsrf, roleIn("teacher"), limiter, run(async (c, req) => {
    const b = req.body;
    if (!keysOnly(b, ["day", "starts", "ends", "place"]) || !isDay(b.day) || !isTime(b.starts) || !isTime(b.ends)
      || !trimmedText(b.place, 60)) throw new HttpError(400, "invalid_appointment_time");
    const made = await one(c, "SELECT eduos_appointment_offer($1::date, $2::time, $3::time, $4) AS id",
      [b.day, b.starts, b.ends, b.place.trim()]);
    await audit(c, req, "offer", "appointment_time", made.id);
    return { timeId: made.id };
  }, () => 201));

  app.post("/api/appointments/times/:id/withdraw", requireSession, requireCsrf, roleIn("teacher"), limiter, run(async (c, req) => {
    const timeId = id(req.params.id);
    const { r } = await one(c, "SELECT eduos_appointment_withdraw($1) AS r", [timeId]);
    await audit(c, req, "withdraw", "appointment_time", timeId);
    await tell(c, req, r.schoolId, r.tell ? [r.tell] : [], "Appointment cancelled", timeId);
    return { timeId };
  }));

  app.post("/api/appointments", requireSession, requireCsrf, roleIn("parent"), limiter, run(async (c, req) => {
    const b = req.body;
    if (!keysOnly(b, ["timeId", "studentId"])) throw new HttpError(400, "invalid_booking");
    const { r } = await one(c, "SELECT eduos_appointment_book($1, $2) AS r", [id(b.timeId), id(b.studentId)]);
    if (r.created) {
      await audit(c, req, "book", "appointment", r.id);
      await tell(c, req, r.schoolId, [r.teacherId], "Appointment booked", r.id);
    }
    return { bookingId: r.id, created: r.created };
  }, data => data.created ? 201 : 200));

  app.post("/api/appointments/:id/cancel", requireSession, requireCsrf, roleIn("parent", "teacher", "principal"), limiter, run(async (c, req) => {
    const bookingId = id(req.params.id);
    const { r } = await one(c, "SELECT eduos_appointment_cancel($1) AS r", [bookingId]);
    await audit(c, req, "cancel", "appointment", bookingId);
    await tell(c, req, r.schoolId, r.tell, "Appointment cancelled", bookingId);
    return { bookingId };
  }));
}
