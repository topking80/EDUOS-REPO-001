// OPS-11 slice 2a: field trips (owner decision 6, 6 December). A trip is a
// school activity of kind 'field_trip' with a date, departure and return times
// and a destination. The school's principal or vice principal (or the
// superintendent) plans, approves or cancels it, and asks a parent for each
// child; the parent grants or declines. A child goes only with a granted
// permission. db/247 holds the same rules.
//
//   GET  /api/field-trips?schoolId=                    trips with counts (non-leads see approved trips)
//   POST /api/field-trips                              {title, description?, destination, tripDate, departsAt, returnsAt, schoolId?}
//   POST /api/field-trips/:id/decision                 {decision: approve | cancel}
//   GET  /api/field-trips/:id/permissions              leads and the trip's staff: all; a family: their own children
//   POST /api/field-trips/:id/permissions              {studentIds: [..]}  (a lead; an approved trip)
//   POST /api/field-trips/permissions/:id/answer       {answer: grant | decline, verificationId}  (the family; a fresh sign-in, SIGN-01)
//   GET  /api/field-trips/:id/buses                    a lead: the school's bus routes, each with linked true or false
//   POST /api/field-trips/:id/buses                    {routeId}  (a lead; a planned or approved trip that hasn't passed)
//   DELETE /api/field-trips/:id/buses/:routeId         (the same)
// TRN-GPS (owner, 26 December 2026, db/405): on an approved trip's date, a linked route's run shares the bus's position
// until 1 hour after the trip's planned return (src/transport-routes.js SHARING_ENDS).
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, cleanText, HttpError, sendError } from "./role-app-util.js";

const lead = a => a.role === "superintendent" || (a.role === "principal" && Boolean(a.schoolId));
const district = a => ["superintendent", "it_admin"].includes(a.role);
const time = v => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const day = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
// The trip's school's own day, not the UTC day.
const schoolToday = async (c, school) => (await one(c, "SELECT to_char(eduos_school_today($1),'YYYY-MM-DD') AS today", [school])).today;
const TRIP = `a.id,a.school_id,a.title,a.description,t.destination,to_char(t.trip_date,'YYYY-MM-DD') AS trip_date,
  to_char(t.departs_at,'HH24:MI') AS departs_at,to_char(t.returns_at,'HH24:MI') AS returns_at,t.status,
  (SELECT count(*)::int FROM trip_permissions p WHERE p.activity_id=a.id AND p.status='granted') AS granted,
  (SELECT count(*)::int FROM trip_permissions p WHERE p.activity_id=a.id AND p.status='asked') AS asked,
  (SELECT count(*)::int FROM trip_permissions p WHERE p.activity_id=a.id AND p.status='declined') AS declined`;
const present = r => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null && v !== ""));

function refused(res, next, e) {
  if (e?.code === "23505") return res.status(409).json({ error: "permission_exists" });
  // db/247's guards, after the checks below raced.
  if (e?.code === "23514") return res.status(409).json({ error: "trip_not_open" });
  sendError(res, next, e);
}

// The trip, if the caller's school (or district) has it. Non-leads see approved trips only.
const findTrip = async (c, a, id) => {
  const t = await one(c, `SELECT ${TRIP} FROM school_activities a JOIN field_trips t ON t.activity_id=a.id
    WHERE a.id=$1 AND a.district_id=$2 AND a.kind='field_trip' AND ($3::uuid IS NULL OR a.school_id=$3)`,
    [id, a.districtId, district(a) ? null : a.schoolId]);
  return t && (lead(a) || district(a) || t.status === "approved") ? t : null;
};

export function registerFieldTripRoutes(app) {
  // Per account, after requireSession (test/limiter-order.test.js).
  const limit = rateLimit({ windowMs: 60000, limit: 120, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `field-trips:${req.actor?.userId}` });

  app.get("/api/field-trips", requireSession, async (req, res, next) => {
    const a = req.actor, schoolId = req.query.schoolId;
    if (schoolId !== undefined && (!district(a) || !validId(schoolId))) return res.status(400).json({ error: "invalid_trip_query" });
    if (!district(a) && !a.schoolId) return res.status(403).json({ error: "field_trips_forbidden" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const list = await rows(c, `SELECT ${TRIP} FROM school_activities a JOIN field_trips t ON t.activity_id=a.id
          WHERE a.district_id=$1 AND a.kind='field_trip' AND ($2::uuid IS NULL OR a.school_id=$2) AND (t.status='approved' OR $3)
          ORDER BY t.trip_date DESC, a.title LIMIT 500`, [a.districtId, district(a) ? schoolId ?? null : a.schoolId, lead(a) || district(a)]);
        return list.map(present);
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/field-trips", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!lead(a)) return res.status(403).json({ error: "trip_lead_required" });
    const schoolId = a.role === "superintendent" ? b.schoolId : a.schoolId;
    if (!cleanText(b.title, 160, 2) || (b.description !== undefined && !cleanText(b.description, 4000, 0)) || !cleanText(b.destination, 200, 2)
      || !day(b.tripDate) || !time(b.departsAt) || !time(b.returnsAt) || b.returnsAt <= b.departsAt || !validId(schoolId))
      return res.status(400).json({ error: "invalid_field_trip" });
    try {
      const data = await withTenantTransaction(a, async c => {
        if (!(await one(c, "SELECT id FROM schools WHERE id=$1 AND district_id=$2", [schoolId, a.districtId]))) throw new HttpError(404, "school_not_found");
        if (b.tripDate < await schoolToday(c, schoolId)) throw new HttpError(400, "invalid_field_trip");
        const act = await one(c, `INSERT INTO school_activities(district_id,school_id,kind,title,description,status,created_by)
          VALUES($1,$2,'field_trip',$3,$4,'draft',$5) RETURNING id`, [a.districtId, schoolId, b.title.trim(), (b.description ?? "").trim(), a.userId]);
        await c.query(`INSERT INTO field_trips(activity_id,district_id,school_id,destination,trip_date,departs_at,returns_at,planned_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [act.id, a.districtId, schoolId, b.destination.trim(), b.tripDate, b.departsAt, b.returnsAt, a.userId]);
        await audit(c, req, "create", "field_trip", act.id, `date=${b.tripDate}`);
        return present(await findTrip(c, a, act.id));
      });
      res.status(201).json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/field-trips/:id/decision", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, decision = req.body?.decision;
    if (!lead(a)) return res.status(403).json({ error: "trip_lead_required" });
    if (!validId(req.params.id) || !["approve", "cancel"].includes(decision) || Object.keys(req.body || {}).length !== 1) return res.status(400).json({ error: "invalid_decision" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const t = await findTrip(c, a, req.params.id);
        if (!t) throw new HttpError(404, "trip_not_found");
        const status = decision === "approve" ? "approved" : "cancelled";
        if (t.status === "cancelled" || t.status === status || (status === "approved" && t.trip_date < await schoolToday(c, t.school_id))) throw new HttpError(409, "trip_already_decided");
        await c.query("UPDATE field_trips SET status=$2,decided_by=$3 WHERE activity_id=$1", [t.id, status, a.userId]);
        await audit(c, req, decision, "field_trip", t.id, `granted=${t.granted}`);
        return present(await findTrip(c, a, t.id));
      });
      res.json({ data });
    } catch (e) { refused(res, next, e); }
  });

  app.get("/api/field-trips/:id/permissions", requireSession, async (req, res, next) => {
    const a = req.actor;
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_trip_id" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const t = await findTrip(c, a, req.params.id);
        if (!t) throw new HttpError(404, "trip_not_found");
        const staff = ["teacher", "coach"].includes(a.role) && (await one(c, "SELECT eduos_is_activity_staff($1) AS ok", [t.id]))?.ok;
        if (!lead(a) && a.role !== "parent" && !staff) throw new HttpError(403, "trip_permissions_forbidden");
        // RLS narrows a family to their own children (db/247).
        const list = await rows(c, `SELECT p.id,p.student_id,s.display_name,p.status,p.asked_at,p.answered_at
          FROM trip_permissions p JOIN students s ON s.id=p.student_id AND s.district_id=p.district_id
          WHERE p.activity_id=$1 AND p.district_id=$2 ORDER BY p.status, s.display_name LIMIT 1000`, [t.id, a.districtId]);
        await audit(c, req, "read", "trip_permissions", t.id, `count=${list.length}`);
        return list.map(present);
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/field-trips/:id/permissions", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, ids = req.body?.studentIds;
    if (!lead(a)) return res.status(403).json({ error: "trip_lead_required" });
    if (!validId(req.params.id) || Object.keys(req.body || {}).length !== 1 || !Array.isArray(ids) || ids.length < 1 || ids.length > 100
      || new Set(ids).size !== ids.length || !ids.every(validId)) return res.status(400).json({ error: "invalid_permission_request" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const t = await findTrip(c, a, req.params.id);
        if (!t) throw new HttpError(404, "trip_not_found");
        if (t.status !== "approved" || t.trip_date < await schoolToday(c, t.school_id)) throw new HttpError(409, "trip_not_open");
        const school = await one(c, "SELECT school_id FROM school_activities WHERE id=$1", [t.id]);
        const found = await rows(c, "SELECT id FROM students WHERE id = ANY($1) AND district_id=$2 AND school_id=$3 AND records_deleted_at IS NULL", [ids, a.districtId, school.school_id]);
        if (found.length !== ids.length) throw new HttpError(404, "student_not_found_in_school");
        const made = [];
        for (const sid of ids) made.push((await one(c, `INSERT INTO trip_permissions(district_id,school_id,activity_id,student_id,asked_by)
          VALUES($1,$2,$3,$4,$5) RETURNING id,student_id,status,asked_at`, [a.districtId, school.school_id, t.id, sid, a.userId])));
        await audit(c, req, "ask", "trip_permissions", t.id, `count=${made.length}`);
        return made;
      });
      res.status(201).json({ data });
    } catch (e) { refused(res, next, e); }
  });

  // A lead's trip that is planned or approved and hasn't passed at its school (db/405's policies make the same test).
  const openTripForBuses = async (c, a, id) => {
    const t = await findTrip(c, a, id);
    if (!t) throw new HttpError(404, "trip_not_found");
    if (t.status === "cancelled" || t.trip_date < await schoolToday(c, t.school_id)) throw new HttpError(409, "trip_not_open");
    return t;
  };
  const busRefused = (res, next, e) => {
    if (e?.code === "23505") return res.status(409).json({ error: "bus_already_linked" });
    // db/405's policies, after the checks below raced with a decision or midnight.
    if (e?.code === "42501") return res.status(409).json({ error: "trip_not_open" });
    sendError(res, next, e);
  };

  app.get("/api/field-trips/:id/buses", requireSession, limit, async (req, res, next) => {
    const a = req.actor;
    if (!lead(a)) return res.status(403).json({ error: "trip_lead_required" });
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_trip_id" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const t = await findTrip(c, a, req.params.id);
        if (!t) throw new HttpError(404, "trip_not_found");
        return rows(c, `SELECT r.id AS route_id,r.name,r.bus_label,r.direction,(b.route_id IS NOT NULL) AS linked
          FROM transport_routes r LEFT JOIN field_trip_buses b ON b.route_id=r.id AND b.activity_id=$1
          WHERE r.district_id=$2 AND r.school_id=$3 AND r.status='active' ORDER BY r.direction,r.name LIMIT 200`, [t.id, a.districtId, t.school_id]);
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/field-trips/:id/buses", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, routeId = req.body?.routeId;
    if (!lead(a)) return res.status(403).json({ error: "trip_lead_required" });
    if (!validId(req.params.id) || !validId(routeId) || Object.keys(req.body || {}).length !== 1) return res.status(400).json({ error: "invalid_trip_bus" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const t = await openTripForBuses(c, a, req.params.id);
        if (!(await one(c, "SELECT id FROM transport_routes WHERE id=$1 AND district_id=$2 AND school_id=$3 AND status='active'", [routeId, a.districtId, t.school_id])))
          throw new HttpError(404, "route_not_found");
        const r = await one(c, `INSERT INTO field_trip_buses(district_id,school_id,activity_id,route_id,linked_by)
          VALUES($1,$2,$3,$4,$5) RETURNING route_id,linked_at`, [a.districtId, t.school_id, t.id, routeId, a.userId]);
        await audit(c, req, "link", "field_trip_bus", t.id, `route=${routeId}`);
        return r;
      });
      res.status(201).json({ data });
    } catch (e) { busRefused(res, next, e); }
  });

  app.delete("/api/field-trips/:id/buses/:routeId", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor;
    if (!lead(a)) return res.status(403).json({ error: "trip_lead_required" });
    if (!validId(req.params.id) || !validId(req.params.routeId)) return res.status(400).json({ error: "invalid_trip_bus" });
    try {
      await withTenantTransaction(a, async c => {
        const t = await openTripForBuses(c, a, req.params.id);
        const r = await one(c, "DELETE FROM field_trip_buses WHERE activity_id=$1 AND route_id=$2 AND district_id=$3 RETURNING route_id", [t.id, req.params.routeId, a.districtId]);
        if (!r) throw new HttpError(404, "bus_not_linked");
        await audit(c, req, "unlink", "field_trip_bus", t.id, `route=${req.params.routeId}`);
      });
      res.json({ data: { routeId: req.params.routeId, linked: false } });
    } catch (e) { busRefused(res, next, e); }
  });

  app.post("/api/field-trips/permissions/:id/answer", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, answer = req.body?.answer, verificationId = req.body?.verificationId;
    if (a.role !== "parent") return res.status(403).json({ error: "family_answer_only" });
    // SIGN-01: the answer is a signing; verificationId is the fresh sign-in made for it.
    if (!validId(req.params.id) || !["grant", "decline"].includes(answer) || !validId(verificationId) || Object.keys(req.body || {}).length !== 2) return res.status(400).json({ error: "invalid_answer" });
    try {
      const data = await withTenantTransaction(a, async c => {
        // RLS hides another family's row, so it reads as not found.
        const p = await one(c, "SELECT id,activity_id,student_id FROM trip_permissions WHERE id=$1 AND district_id=$2 FOR UPDATE", [req.params.id, a.districtId]);
        if (!p || !(await one(c, "SELECT eduos_pickup_family($1) AS ok", [p.student_id]))?.ok) throw new HttpError(404, "permission_not_found");
        const t = await findTrip(c, a, p.activity_id);
        if (!t || t.status !== "approved" || t.trip_date < await schoolToday(c, t.school_id)) throw new HttpError(409, "trip_not_open");
        const r = await one(c, "UPDATE trip_permissions SET status=$2,answered_by=$3,signing_verification_id=$4 WHERE id=$1 RETURNING id,student_id,status,answered_at",
          [p.id, answer === "grant" ? "granted" : "declined", a.userId, verificationId])
          .catch(e => { throw e?.code === "23514" && /fresh sign-in/.test(e.message) ? new HttpError(403, "signing_verification_required") : e; });
        await audit(c, req, answer, "trip_permission", p.id, `trip=${p.activity_id}`);
        return r;
      });
      res.json({ data });
    } catch (e) { refused(res, next, e); }
  });
}
