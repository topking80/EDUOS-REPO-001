// 32.4.0 transport: routes, stops, rider assignments, driver runs and
// board/alight check-ins. Check-ins and inspections accept no location. The
// only location is TRN-GPS: the bus's latest position, posted by the run's
// assigned driver from the EduOS phone app during that driver's in-progress
// run, stored per run (never per student) and cleared when the run ends.
// TRN-ETA arrival notices are computed from the bus position against stop locations and name no rider.
// Only the run's driver, the school's principal and vice principals, and the superintendent read that position;
// no family does (owner, 24 December 2026, db/398). Families get only the preset arrival notices.
// Student GPS and off-duty/background driver tracking stay forbidden.
// A check-in is the driver tapping "On board" or "Off" for a rider at a named stop.
//
// Read scope (API, then RLS again in migration 012):
//   driver       only routes assigned to them and those riders (name, grade, stop)
//   principal    their school; superintendent: the district
//   teacher      their roster learners who ride
//   parent/pupil only their own linked children
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { requirePermission } from "./policy.js";
import { withTenantTransaction } from "./db.js";
import { config } from "./config.js";
import { enqueueNotifications } from "./notify.js";
import { audit, rows, one, validId, cleanText, keysOnly, HttpError, sendError, roleIn } from "./role-app-util.js";
import { queuedAt, idempotencyKey, claimReplay } from "./offline-replay.js";
import { groupTransportEvents } from "./transport-rider-events.js";
import { normalizeVehicleInspection } from "./transport-inspections.js";
import { crewOr } from "./dismissal-crew-routes.js";
import { normalizeEligibilityRules, normalizeEligibilityDecision, normalizeHomeAddress, normalizeBusRequest, normalizeSecondLook, answerWords } from "./transport-eligibility.js";

const EVENTS = ["boarded", "alighted", "not_riding"];

const EVENT_TEXT = { boarded: "boarded", alighted: "got off", not_riding: "is not riding today" };
// Without a reliable moving speed, use a conservative city-bus estimate.
// The estimate uses straight-line distance, which is never longer than the road distance, so a notice can come early but not late; each stop and preset still fires at most once per run.
const ARRIVAL_FALLBACK_SPEED_MPS = 8;

// The same check db/229's trigger makes: an active driver account and membership at that school.
async function requireEligibleDriver(client, actor, schoolId, userId) {
  const ok = await one(client, "SELECT eduos_transport_driver_eligible($1,$2,$3) AS ok", [actor.districtId, schoolId, userId]);
  if (!ok?.ok) throw new HttpError(400, "driver_not_in_school");
}

// TRN-GPS: when a run stops taking the bus's position. 3 hours from its start (owner, 25 December 2026). On a field trip's
// date, a run on a route linked to the approved trip (db/405) shares until 1 hour after the trip's planned return in the
// school's time zone, if that is later (owner, 26 December 2026). A cancelled trip, or a run on another date, adds nothing.
// Every run still ends: a trip returns the same day. Needs the run as x.
const SHARING_ENDS = `greatest(x.started_at + interval '3 hours', (SELECT max(((t.trip_date + t.returns_at) AT TIME ZONE
    eduos_zone_or_utc(sc.timezone)) + interval '1 hour') FROM field_trip_buses b JOIN field_trips t ON t.activity_id=b.activity_id
    JOIN schools sc ON sc.id=t.school_id WHERE b.route_id=x.route_id AND t.status='approved' AND t.trip_date=x.service_date))`;

async function driversOpenRun(client, actor, runId) {
  const run = await one(client, `SELECT x.id,x.status,x.school_id,x.route_id,x.driver_user_id,r.driver_user_id AS route_driver,
    r.status AS route_status,x.service_date=eduos_school_today(x.school_id) AS today,x.arrival_alert_minutes,r.bus_label,
    now() >= ${SHARING_ENDS} AS sharing_time_up
    FROM transport_runs x JOIN transport_routes r ON r.id=x.route_id WHERE x.id=$1`, [runId]);
  if (!run) throw new HttpError(404, "run_not_found");
  if (run.driver_user_id !== actor.userId || run.route_driver !== actor.userId || run.school_id !== actor.schoolId || run.route_status !== "active") throw new HttpError(403, "not_your_run");
  if (run.status !== "in_progress" || !run.today) throw new HttpError(409, "run_not_in_progress");
  return run;
}

async function evaluateArrivalAlerts(client, req, run, position) {
  if (!run.arrival_alert_minutes?.length) return 0;
  const speed = position.speedMps >= 3 ? position.speedMps : ARRIVAL_FALLBACK_SPEED_MPS;
  // db/403: the distance from the position just stored for this run to each located stop with riders; never a stop's coordinates.
  const stops = await rows(client, "SELECT stop_id AS id,stop_name AS name,metres FROM eduos_transport_arrival_distances($1)", [run.id]);
  let sent = 0, alerts = 0, recipientsTotal = 0;
  for (const stop of stops) {
    const eta = stop.metres / speed / 60;
    const fired = await rows(client, `INSERT INTO transport_arrival_alerts(run_id,district_id,school_id,route_id,stop_id,minutes)
      SELECT $1,$2,$3,$4,$5,due.minutes FROM unnest($6::smallint[]) AS due(minutes) WHERE $7::double precision <= due.minutes
      ON CONFLICT (run_id,stop_id,minutes) DO NOTHING RETURNING minutes`,
      [run.id, req.actor.districtId, run.school_id, run.route_id, stop.id, run.arrival_alert_minutes, eta]);
    if (!fired.length) continue;
    // Only guardians who may still see a child riding to this stop (custody, db/202).
    const recipients = (await rows(client, `SELECT r.user_id FROM eduos_transport_arrival_recipients($1,$2) AS r(user_id)
      WHERE EXISTS (SELECT 1 FROM transport_rider_assignments a WHERE a.route_id=$3 AND a.stop_id=$2 AND a.revoked_at IS NULL
        AND eduos_family_member_ok(a.student_id, r.user_id))`, [run.id, stop.id, run.route_id])).map(x => x.user_id);
    const minutes = Math.min(...fired.map(x => Number(x.minutes)));
    await enqueueNotifications(client, { districtId: req.actor.districtId, schoolId: run.school_id, recipients, kind: "transport",
      title: `${run.bus_label} is about ${minutes} minutes from ${stop.name}`, body: null, refType: "transport_run", refId: run.id });
    sent++; alerts += fired.length; recipientsTotal += recipients.length;
  }
  if (alerts) await audit(client, req, "notify", "transport_arrival_alerts", run.id,
    `route=${run.route_id};stops=${sent};alerts=${alerts};recipients=${recipientsTotal}`);
  return sent;
}

// Latest event per rider for one run.
const LATEST = `SELECT DISTINCT ON (c.student_id) c.student_id, c.event, c.recorded_at, c.stop_id
                  FROM transport_checkins c WHERE c.run_id=$1 ORDER BY c.student_id, coalesce(c.observed_at, c.recorded_at) DESC, c.id DESC`;

// Hydrate a whole authorized route set with a fixed number of queries.
// The route list is selected inside the caller's tenant transaction; all child
// queries are constrained to those route/run IDs and remain under the same RLS.
// withLocation adds each stop's typed lat/lng: only for the stop editors (transport manage), never a driver's or family's read.
// The runtime role can't select those columns; eduos_transport_stop_locations (db/403) gives them to a manager in scope only.
export async function routeDetails(client, routes, { withRiders, withLocation = false }) {
  if (!routes.length) return [];
  const routeIds = routes.map(r => r.id);
  const stops = await rows(client, `SELECT id,route_id,seq,name,to_char(scheduled_time,'HH24:MI') AS time,is_school
    FROM transport_stops WHERE route_id=ANY($1::uuid[]) AND active ORDER BY route_id,seq`, [routeIds]);
  if (withLocation) {
    const located = new Map((await rows(client, "SELECT stop_id,lat,lng FROM eduos_transport_stop_locations($1::uuid[])", [routeIds])).map(l => [l.stop_id, l]));
    for (const stop of stops) { const l = located.get(stop.id); stop.lat = l?.lat ?? null; stop.lng = l?.lng ?? null; }
  }
  const runs = await rows(client, `SELECT x.id,x.route_id,x.status,x.started_at,x.completed_at
    FROM transport_runs x JOIN transport_routes r ON r.id=x.route_id
    WHERE x.route_id=ANY($1::uuid[]) AND x.service_date=eduos_school_today(r.school_id)`, [routeIds]);
  const stopsByRoute = new Map();
  for (const { route_id: routeId, ...stop } of stops) {
    // Same stop shape as before batching (no route_id on each stop).
    if (!stopsByRoute.has(routeId)) stopsByRoute.set(routeId, []);
    stopsByRoute.get(routeId).push(stop);
  }
  const runByRoute = new Map(runs.map(run => [run.route_id, run]));
  if (!withRiders) return routes.map(route => ({
    ...route, stops: stopsByRoute.get(route.id) || [], run: runByRoute.get(route.id) || null
  }));

  const riders = await rows(client, `SELECT a.route_id,a.student_id,a.stop_id,s.display_name,s.grade_level
    FROM transport_rider_assignments a JOIN students s ON s.id=a.student_id
    WHERE a.route_id=ANY($1::uuid[]) AND a.revoked_at IS NULL
    UNION SELECT * FROM eduos_substitute_riders($1::uuid[])
    ORDER BY route_id,display_name`, [routeIds]);
  const ridersByRoute = new Map();
  for (const rider of riders) {
    if (!ridersByRoute.has(rider.route_id)) ridersByRoute.set(rider.route_id, []);
    ridersByRoute.get(rider.route_id).push(rider);
  }
  const runIds = runs.map(run => run.id);
  const latest = runIds.length ? await rows(client, `SELECT DISTINCT ON (c.run_id,c.student_id)
      c.run_id,c.student_id,c.event,c.recorded_at,c.stop_id
    FROM transport_checkins c WHERE c.run_id=ANY($1::uuid[])
    ORDER BY c.run_id,c.student_id,coalesce(c.observed_at,c.recorded_at) DESC,c.id DESC`, [runIds]) : [];
  const latestByRun = new Map();
  for (const event of latest) {
    if (!latestByRun.has(event.run_id)) latestByRun.set(event.run_id, new Map());
    latestByRun.get(event.run_id).set(event.student_id, event);
  }
  return routes.map(route => {
    const routeStops = stopsByRoute.get(route.id) || [];
    const routeRiders = ridersByRoute.get(route.id) || [];
    const run = runByRoute.get(route.id) || null;
    const latestForRun = run ? latestByRun.get(run.id) || new Map() : new Map();
    for (const stop of routeStops) stop.riders = routeRiders.filter(r => r.stop_id === stop.id).map(r => {
      const event = latestForRun.get(r.student_id);
      return { studentId: r.student_id, name: r.display_name, grade: r.grade_level,
        status: event?.event || "expected", at: event?.recorded_at || null };
    });
    const latestEvents = [...latestForRun.values()];
    const counts = {
      riders: routeRiders.length,
      boarded: latestEvents.filter(e => e.event === "boarded").length,
      alighted: latestEvents.filter(e => e.event === "alighted").length,
      notRiding: latestEvents.filter(e => e.event === "not_riding").length
    };
    counts.onBoard = counts.boarded;
    counts.expected = routeRiders.length - latestEvents.length;
    return { ...route, stops: routeStops, run, counts };
  });
}

export function registerTransportRoutes(app) {
  // Per account, after requireSession: drivers behind one depot address replaying offline check-ins must not share a budget.
  const checkinLimiter = rateLimit({ windowMs: 60_000, limit: config.transportCheckinRateLimit, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `trn-checkin:${req.actor.userId}` });
  const gpsLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `trn-gps:${req.actor?.userId}` });
  const etaLimiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `trn-eta:${req.actor?.userId}` });
  const stopEditLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `trn-stop-edit:${req.actor?.userId}` });

  app.post("/api/transport/runs/:runId/bus-location", requireSession, gpsLimiter, requireCsrf, roleIn("driver"), async (req, res, next) => {
    if (req._sessionViaBearer !== true) return res.status(403).json({ error: "app_session_required" });
    const body = req.body;
    const keys = ["lat", "lng", "accuracyM", "headingDeg", "speedMps"];
    const validOptional = (key, min, max, exclusiveMax = false) => body[key] == null || (typeof body[key] === "number" && Number.isFinite(body[key]) && body[key] >= min && (exclusiveMax ? body[key] < max : body[key] <= max));
    if (!validId(req.params.runId) || !body || typeof body !== "object" || Array.isArray(body) ||
        Object.getPrototypeOf(body) !== Object.prototype || Object.keys(body).some(k => !keys.includes(k)) ||
        typeof body.lat !== "number" || !Number.isFinite(body.lat) || body.lat < -90 || body.lat > 90 ||
        typeof body.lng !== "number" || !Number.isFinite(body.lng) || body.lng < -180 || body.lng > 180 ||
        !validOptional("accuracyM", 0, 10000) || !validOptional("headingDeg", 0, 360, true) || !validOptional("speedMps", 0, 100))
      return res.status(400).json({ error: "invalid_bus_location" });
    try {
      const result = await withTenantTransaction(req.actor, async client => {
        const run = await driversOpenRun(client, req.actor, req.params.runId);
        // TRN-GPS: a run takes positions until SHARING_ENDS and no longer, so a run left open after the driver goes off
        // duty stops collecting. The phone stops itself at the same time (sharingEndsAt on GET /api/transport/today).
        if (run.sharing_time_up) throw new HttpError(409, "sharing_time_up");
        const saved = await one(client, `INSERT INTO transport_bus_positions
          (run_id,district_id,school_id,route_id,driver_user_id,lat,lng,accuracy_m,heading_deg,speed_mps)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
          ON CONFLICT (run_id) DO UPDATE SET lat=EXCLUDED.lat,lng=EXCLUDED.lng,accuracy_m=EXCLUDED.accuracy_m,
            heading_deg=EXCLUDED.heading_deg,speed_mps=EXCLUDED.speed_mps,recorded_at=now()
          RETURNING recorded_at,(xmax=0) AS started`, [run.id, req.actor.districtId, run.school_id, run.route_id, req.actor.userId,
          body.lat, body.lng, body.accuracyM ?? null, body.headingDeg ?? null, body.speedMps ?? null]);
        if (saved.started) await audit(client, req, "share_start", "transport_bus_position", run.id, `route=${run.route_id}`);
        const alertsSent = await evaluateArrivalAlerts(client, req, run, body);
        return { ...saved, alertsSent };
      });
      res.json({ data: { recordedAt: result.recorded_at, alertsSent: result.alertsSent } });
    } catch (e) { sendError(res, next, e); }
  });

  app.put("/api/transport/runs/:runId/arrival-alerts", requireSession, etaLimiter, requireCsrf, roleIn("driver"), async (req, res, next) => {
    const body = req.body;
    if (!validId(req.params.runId) || !body || typeof body !== "object" || Array.isArray(body) || Object.getPrototypeOf(body) !== Object.prototype ||
        Object.keys(body).length !== 1 || !Object.hasOwn(body, "minutes") || !Array.isArray(body.minutes) || body.minutes.length > 3 ||
        !body.minutes.every(m => Number.isInteger(m) && m >= 1 && m <= 30) || new Set(body.minutes).size !== body.minutes.length)
      return res.status(400).json({ error: "invalid_arrival_alerts" });
    const minutes = [...body.minutes].sort((a, b) => a - b);
    try {
      await withTenantTransaction(req.actor, async client => {
        const run = await driversOpenRun(client, req.actor, req.params.runId);
        await client.query("UPDATE transport_runs SET arrival_alert_minutes=$2::smallint[] WHERE id=$1", [run.id, minutes]);
        await audit(client, req, "update", "transport_arrival_alerts", run.id, `route=${run.route_id};presets=${minutes.length}`);
      });
      res.json({ data: { minutes } });
    } catch (e) { sendError(res, next, e); }
  });

  app.get("/api/transport/arrival-alerts/preference", requireSession, etaLimiter, roleIn("parent"), async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const enabled = await withTenantTransaction(req.actor, async client => {
        const row = await one(client, "SELECT transport_arrival_alerts_enabled AS enabled FROM user_preferences WHERE user_id=$1 AND district_id=$2", [req.actor.userId, req.actor.districtId]);
        return row?.enabled ?? true;
      });
      res.json({ data: { enabled } });
    } catch (e) { sendError(res, next, e); }
  });
  app.put("/api/transport/arrival-alerts/preference", requireSession, etaLimiter, requireCsrf, roleIn("parent"), async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.getPrototypeOf(body) !== Object.prototype || Object.keys(body).length !== 1 || typeof body.enabled !== "boolean")
      return res.status(400).json({ error: "invalid_arrival_alert_preference" });
    try {
      await withTenantTransaction(req.actor, async client => {
        await client.query(`INSERT INTO user_preferences(user_id,district_id,transport_arrival_alerts_enabled)
          VALUES($1,$2,$3) ON CONFLICT (user_id,district_id) DO UPDATE
          SET transport_arrival_alerts_enabled=EXCLUDED.transport_arrival_alerts_enabled, updated_at=now()`,
        [req.actor.userId, req.actor.districtId, body.enabled]);
        await audit(client, req, "update", "transport_arrival_alert_preference", req.actor.userId, `enabled=${body.enabled}`);
      });
      res.json({ data: { enabled: body.enabled } });
    } catch (e) { sendError(res, next, e); }
  });

  app.get("/api/transport/runs/:runId/bus-location", requireSession, gpsLimiter, requirePermission("transport", "read"), async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (!validId(req.params.runId)) return res.status(400).json({ error: "invalid_run_id" });
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const run = await one(client, `SELECT x.id,x.status,x.school_id,x.route_id,x.driver_user_id,r.bus_label,
          x.service_date=eduos_school_today(x.school_id) AS today FROM transport_runs x JOIN transport_routes r ON r.id=x.route_id WHERE x.id=$1`, [req.params.runId]);
        if (!run) throw new HttpError(404, "run_not_found");
        const a = req.actor;
        let allowed = false;
        if (a.role === "driver") allowed = run.driver_user_id === a.userId && run.school_id === a.schoolId;
        else if (["principal", "vice_principal"].includes(a.role)) allowed = run.school_id === a.schoolId;
        else if (a.role === "superintendent") allowed = true;
        // TRN-GPS (owner, 24 December 2026): no family reads a bus's position; they get only the preset arrival notices.
        if (!allowed) throw new HttpError(403, "bus_location_denied");
        let position = null;
        if (run.status === "in_progress" && run.today)
          position = await one(client, `SELECT lat,lng,accuracy_m,heading_deg,speed_mps,recorded_at FROM transport_bus_positions WHERE run_id=$1`, [run.id]);
        await audit(client, req, "read", "transport_bus_position", run.id, `positions=${position ? 1 : 0}`);
        if (!position) return null;
        const out = { runId: run.id, busLabel: run.bus_label, lat: position.lat, lng: position.lng, recordedAt: position.recorded_at };
        if (position.accuracy_m !== null) out.accuracyM = position.accuracy_m;
        if (position.heading_deg !== null) out.headingDeg = position.heading_deg;
        if (position.speed_mps !== null) out.speedMps = position.speed_mps;
        return out;
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  const handoffLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `trn-handoff:${req.actor.userId}` });

  app.get("/api/transport/substitute-handoffs", requireSession, roleIn("principal", "superintendent", "driver"), async (req, res, next) => {
    try {
      const data = await withTenantTransaction(req.actor, client => rows(client, `
        SELECT jsonb_strip_nulls(to_jsonb(h)) AS handoff FROM transport_substitute_handoffs h
        WHERE eduos_handoff_manager(school_id) OR (substitute_user_id=eduos_ctx_user()
          AND status='active' AND service_date=eduos_school_today(school_id) AND eduos_transport_substitute_active(route_id))
        ORDER BY service_date DESC,handed_off_at DESC`));
      res.setHeader("Cache-Control", "no-store");
      res.json({ data: data.map(row => row.handoff) });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/transport/routes/:routeId/substitute-handoff", requireSession, handoffLimiter, requireCsrf, requirePermission("transport", "manage"), async (req, res, next) => {
    const { shiftId, notes } = req.body || {};
    if (!validId(req.params.routeId) || !keysOnly(req.body, ["shiftId", "notes"]) || !validId(shiftId) ||
        (notes !== undefined && !cleanText(notes, 500))) return res.status(400).json({ error: "invalid_handoff" });
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const route = await one(client, `SELECT school_id FROM transport_routes
          WHERE id=$1 AND status='active' AND eduos_handoff_manager(school_id) FOR UPDATE`, [req.params.routeId]);
        if (!route) throw new HttpError(404, "route_not_found");
        const shift = await one(client, `SELECT substitute_user_id,shift_date::text,
            eduos_coverage_note_issue(school_id,$3) AS issue FROM coverage_shifts
          WHERE id=$1 AND school_id=$2 AND role_needed='bus_driver' AND status='assigned'
            AND eduos_coverage_eligible(substitute_user_id,school_id,'bus_driver') FOR UPDATE`,
        [shiftId, route.school_id, notes?.trim()]);
        if (!shift || shift.issue) throw new HttpError(400, "invalid_handoff");
        await requireEligibleDriver(client, req.actor, route.school_id, shift.substitute_user_id);
        const handoff = await one(client, `INSERT INTO transport_substitute_handoffs
          (district_id,school_id,route_id,shift_id,substitute_user_id,service_date,notes,handed_off_by)
          SELECT $1,$2,$3,$4,$5,$6,$7,$8 WHERE NOT EXISTS (
            SELECT 1 FROM transport_runs WHERE route_id=$3 AND service_date=$6 AND status='in_progress')
          RETURNING id,route_id,shift_id,substitute_user_id,service_date::text,status`,
        [req.actor.districtId, route.school_id, req.params.routeId, shiftId, shift.substitute_user_id, shift.shift_date, notes?.trim(), req.actor.userId]);
        if (!handoff) throw new HttpError(409, "run_in_progress");
        await audit(client, req, "create", "transport_substitute_handoff", handoff.id);
        return handoff;
      });
      res.status(201).json({ data });
    } catch (e) {
      if (e.code === "23505") return res.status(409).json({ error: "handoff_exists" });
      if (e.code === "23514") return res.status(409).json({ error: "run_in_progress" });
      sendError(res, next, e);
    }
  });

  app.post("/api/transport/substitute-handoffs/:handoffId/end", requireSession, handoffLimiter, requireCsrf, requirePermission("transport", "manage"), async (req, res, next) => {
    const { status = "ended" } = req.body || {};
    if (!validId(req.params.handoffId) || !keysOnly(req.body ?? {}, ["status"]) || !["ended", "revoked"].includes(status))
      return res.status(400).json({ error: "invalid_handoff" });
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const handoff = await one(client, `UPDATE transport_substitute_handoffs h SET status=$2,ended_by=$3,ended_at=now()
          WHERE id=$1 AND status='active' AND handed_off_at<=now() AND eduos_handoff_manager(school_id)
            AND NOT EXISTS (SELECT 1 FROM transport_runs x WHERE x.route_id=h.route_id
              AND x.service_date=h.service_date AND x.status='in_progress') RETURNING id,status,ended_at`,
        [req.params.handoffId, status, req.actor.userId]);
        if (!handoff) throw new HttpError(409, "handoff_not_closable");
        await audit(client, req, status, "transport_substitute_handoff", handoff.id);
        return handoff;
      });
      res.json({ data });
    } catch (e) {
      if (e.code === "23514") return res.status(409).json({ error: "run_in_progress" });
      sendError(res, next, e);
    }
  });

  // ---- today's view for the signed-in role ----
  app.get("/api/transport/today", requireSession, crewOr(requirePermission("transport", "read")), async (req, res, next) => {
    const a = req.actor;
    try {
      const data = await withTenantTransaction(a, async client => {
        if (a.role === "driver") {
          const routes = await rows(client, `SELECT r.id,r.name,r.bus_label,r.direction,r.school_id,sc.name AS school_name FROM transport_routes r
              JOIN schools sc ON sc.id=r.school_id WHERE (r.driver_user_id=$1 OR eduos_transport_substitute_active(r.id)) AND r.status='active' AND r.school_id=$2 ORDER BY r.direction,r.name`, [a.userId, a.schoolId]);
          const out = await routeDetails(client, routes, { withRiders: true });
          // PHOTO-01: a rider's approved photo, only while the route's run is in progress (db/313). Display only.
          const ids = [...new Set(out.flatMap(d => d.stops.flatMap(s => (s.riders || []).map(r => r.studentId))))];
          const photos = new Map(ids.length ? (await rows(client, `SELECT student_id,asset_id,alt_text FROM eduos_student_photos_for($1::uuid[])`, [ids])).map(p => [p.student_id, { assetId: p.asset_id, alt: p.alt_text }]) : []);
          for (const d of out) for (const s of d.stops) for (const r of s.riders || []) r.photo = photos.get(r.studentId) ?? null;
          // TRN-ETA: the run's arrival-notice presets, and TRN-GPS: when its sharing ends, only on a run whose driver and
          // route driver are both this driver (the same test as driversOpenRun), so a substitute or a reassigned driver never gets them.
          const runIds = out.map(d => d.run?.id).filter(Boolean);
          const own = new Map(runIds.length ? (await rows(client, `SELECT x.id,x.arrival_alert_minutes,${SHARING_ENDS} AS sharing_ends_at
              FROM transport_runs x JOIN transport_routes r ON r.id=x.route_id
              WHERE x.id=ANY($1::uuid[]) AND x.driver_user_id=$2 AND r.driver_user_id=$2`, [runIds, a.userId])).map(p => [p.id, p]) : []);
          for (const d of out) if (d.run && own.has(d.run.id)) {
            const p = own.get(d.run.id);
            d.run.arrivalAlertMinutes = p.arrival_alert_minutes.map(Number);
            d.run.sharingEndsAt = p.sharing_ends_at.toISOString();
          }
          await audit(client, req, "read", "transport_manifest", null, `routes=${out.length}`);
          return { role: a.role, routes: out };
        }
        // School leaders: their school's runs (the superintendent: any school).
        // The school's named dismissal crew (db/227) gets the same view of its own school.
        if (["principal", "vice_principal", "superintendent"].includes(a.role) || req.crew) {
          const schoolId = a.role === "superintendent" ? (validId(req.query.schoolId) ? req.query.schoolId : null) : a.schoolId;
          const routes = await rows(client, `SELECT r.id,r.name,r.bus_label,r.direction,r.school_id,sc.name AS school_name,u.display_name AS driver_name
              FROM transport_routes r JOIN schools sc ON sc.id=r.school_id LEFT JOIN users u ON u.id=r.driver_user_id
             WHERE r.status='active' AND ($1::uuid IS NULL OR r.school_id=$1) ORDER BY sc.name,r.direction,r.name`, [schoolId]);
          const out = await routeDetails(client, routes, { withRiders: true });
          for (const d of out) for (const s of d.stops) delete s.riders;
          await audit(client, req, "read", "transport_status", schoolId, `routes=${out.length}`);
          return { role: a.role, routes: out };
        }
        // teacher (roster learners), parent/pupil (linked children); no other role sees riders.
        if (!["teacher", "parent", "pupil"].includes(a.role)) return { role: a.role, riders: [] };
        const scope = a.role === "teacher"
          ? `s.school_id=$2::uuid AND EXISTS(SELECT 1 FROM teacher_student_rosters tr WHERE tr.student_id=s.id AND tr.teacher_user_id=$1)`
          : `EXISTS(SELECT 1 FROM student_user_links l WHERE l.student_id=s.id AND l.user_id=$1 AND l.status='active'
               AND l.relationship = ANY($2::text[]))`;
        const scopeArg = a.role === "teacher" ? a.schoolId : (a.role === "pupil" ? ["pupil"] : ["parent", "guardian"]);
        const kids = await rows(client, `SELECT s.id,s.display_name,s.grade_level,ra.route_id,r.name AS route_name,r.bus_label,r.direction,
              st.id AS stop_id,st.name AS stop_name,to_char(st.scheduled_time,'HH24:MI') AS stop_time,
              x.id AS run_id,x.status AS run_status,
              CASE WHEN x.status='in_progress' THEN r.driver_user_id END AS driver_user_id
            FROM students s
            JOIN transport_rider_assignments ra ON ra.student_id=s.id AND ra.revoked_at IS NULL
            JOIN transport_routes r ON r.id=ra.route_id AND r.status='active'
            JOIN transport_stops st ON st.id=ra.stop_id
            LEFT JOIN transport_runs x ON x.route_id=r.id AND x.service_date=eduos_school_today(r.school_id)
           WHERE ${scope} ORDER BY s.display_name,r.direction`, [a.userId, scopeArg]);
        // Fetch every visible rider's events in one round trip instead of
        // issuing one sequential query per child. The target pairs come only
        // from the already-authorized, tenant-scoped rider query above.
        const activeRiders = kids.filter(k => k.run_id);
        const eventsByRider = new Map();
        if (activeRiders.length) {
          const eventRows = await rows(client, `SELECT c.run_id,c.student_id,c.event,c.recorded_at,st.name AS stop_name,st.is_school
              FROM unnest($1::uuid[],$2::uuid[]) AS target(run_id,student_id)
              JOIN transport_checkins c ON c.run_id=target.run_id AND c.student_id=target.student_id
              JOIN transport_stops st ON st.id=c.stop_id
             ORDER BY c.run_id,c.student_id,c.recorded_at,c.id`,
            [activeRiders.map(k => k.run_id), activeRiders.map(k => k.id)]);
          for (const [key, events] of groupTransportEvents(eventRows)) eventsByRider.set(key, events);
        }
        // PHOTO-01 slice 7b: the assigned driver's approved photo while the run is in progress, only where the database lets this reader see it (db/408).
        const driverIds = [...new Set(kids.map(k => k.driver_user_id).filter(Boolean))];
        const driverPhotos = new Map(driverIds.length ? (await rows(client, `SELECT user_id,asset_id,alt_text FROM eduos_user_photos_for($1::uuid[])`, [driverIds]))
          .map(p => [p.user_id, { assetId: p.asset_id, alt: p.alt_text }]) : []);
        for (const k of kids) {
          k.driverPhoto = driverPhotos.get(k.driver_user_id) ?? null;
          delete k.driver_user_id;
          k.events = k.run_id ? (eventsByRider.get(`${k.run_id}:${k.id}`) || []) : [];
          k.status = k.events.length ? k.events[k.events.length - 1].event : (k.run_id ? "expected" : "not_started");
        }
        await audit(client, req, "read", "transport_rider_status", null, `learners=${new Set(kids.map(k => k.id)).size}`);
        return { role: a.role, riders: kids };
      });
      res.setHeader("Cache-Control", "no-store");
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });


  // Vehicle inspections are online-only: an unconfirmed safety check must never
  // be replayed later as permission to operate a bus.
  app.get("/api/transport/routes/:routeId/inspections", requireSession, requirePermission("transport", "read"), async (req, res, next) => {
    if (!validId(req.params.routeId)) return res.status(400).json({ error: "invalid_route_id" });
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const route = await one(client, "SELECT id,school_id FROM transport_routes WHERE id=$1 AND status='active'", [req.params.routeId]);
        if (!route) throw new HttpError(404, "route_not_found");
        let allowed = false;
        if (req.actor.role === "driver") {
          allowed = route.school_id === req.actor.schoolId &&
            Boolean(await one(client, "SELECT 1 FROM transport_routes WHERE id=$1 AND (driver_user_id=$2 OR eduos_transport_substitute_active(id))", [route.id, req.actor.userId]));
        } else if (["principal", "superintendent"].includes(req.actor.role)) {
          allowed = req.actor.role === "superintendent" || route.school_id === req.actor.schoolId;
        }
        if (!allowed) throw new HttpError(403, "inspection_access_denied");
        const inspections = await rows(client, `SELECT id,route_id,run_id,bus_label,inspection_type,result,checks,notes,service_date,created_at
          FROM transport_vehicle_inspections WHERE route_id=$1 ORDER BY created_at DESC,id DESC LIMIT 20`, [route.id]);
        await audit(client, req, "read", "transport_vehicle_inspections", route.id, `count=${inspections.length}`);
        return inspections;
      });
      res.setHeader("Cache-Control", "no-store");
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/transport/routes/:routeId/inspections", requireSession, requireCsrf, requirePermission("transport", "checkin"), async (req, res, next) => {
    if (!validId(req.params.routeId)) return res.status(400).json({ error: "invalid_route_id" });
    for (const key of ["lat", "lng", "latitude", "longitude", "location", "coords", "gps"])
      if (key in (req.body || {})) return res.status(400).json({ error: "location_not_accepted" });
    const inspectionType = req.body?.inspectionType;
    const runId = req.body?.runId ?? null;
    const inspection = normalizeVehicleInspection(req.body);
    if (!["pre_trip", "post_trip"].includes(inspectionType) ||
        (inspectionType === "pre_trip" && runId !== null) ||
        (inspectionType === "post_trip" && !validId(runId)) || !inspection)
      return res.status(400).json({ error: "invalid_vehicle_inspection" });
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const route = await one(client, `SELECT id,school_id,bus_label FROM transport_routes
          WHERE id=$1 AND (driver_user_id=$2 OR eduos_transport_substitute_active(id)) AND school_id=$3 AND status='active'`,
          [req.params.routeId, req.actor.userId, req.actor.schoolId]);
        if (!route) throw new HttpError(404, "route_not_assigned");
        if (inspectionType === "post_trip") {
          const run = await one(client, `SELECT id,status FROM transport_runs
            WHERE id=$1 AND route_id=$2 AND driver_user_id=$3 AND school_id=$4`,
            [runId, route.id, req.actor.userId, route.school_id]);
          if (!run) throw new HttpError(404, "run_not_found");
          if (run.status !== "completed") throw new HttpError(409, "run_must_be_completed_for_post_trip_inspection");
        }
        const saved = await one(client, `INSERT INTO transport_vehicle_inspections
          (district_id,school_id,route_id,run_id,driver_user_id,bus_label,service_date,inspection_type,result,checks,notes)
          VALUES($1,$2,$3,$4,$5,$6,eduos_school_today($2),$7,$8,$9::jsonb,$10)
          RETURNING id,route_id,run_id,bus_label,service_date,inspection_type,result,checks,notes,created_at`,
          [req.actor.districtId, route.school_id, route.id, runId, req.actor.userId, route.bus_label,
            inspectionType, inspection.result, JSON.stringify(inspection.checks), inspection.notes]);
        await audit(client, req, "record", "transport_vehicle_inspection", saved.id,
          `route=${route.id};type=${inspectionType};result=${inspection.result}`);
        return saved;
      });
      res.status(201).json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  // ---- driver: start today's run (idempotent) ----
  app.post("/api/transport/runs", requireSession, requireCsrf, requirePermission("transport", "checkin"), async (req, res, next) => {
    const { routeId } = req.body || {};
    if (!validId(routeId)) return res.status(400).json({ error: "invalid_route_id" });
    try {
      const run = await withTenantTransaction(req.actor, async client => {
        const route = await one(client, `SELECT id,school_id FROM transport_routes WHERE id=$1 AND (driver_user_id=$2 OR eduos_transport_substitute_active(id)) AND status='active' AND school_id=$3`, [routeId, req.actor.userId, req.actor.schoolId]);
        if (!route) throw new HttpError(404, "route_not_assigned");
        const existing = await one(client, `SELECT id,status,started_at FROM transport_runs WHERE route_id=$1 AND service_date=eduos_school_today($2)`, [routeId, route.school_id]);
        if (existing) return { ...existing, created: false };
        const inspection = await one(client, `SELECT id FROM transport_vehicle_inspections
          WHERE route_id=$1 AND driver_user_id=$2 AND service_date=eduos_school_today($3) AND inspection_type='pre_trip'
          ORDER BY created_at DESC,id DESC LIMIT 1`, [routeId, req.actor.userId, route.school_id]);
        if (!inspection) throw new HttpError(409, "pre_trip_inspection_required");
        const outOfService = await one(client, `SELECT id FROM transport_vehicle_inspections
          WHERE route_id=$1 AND driver_user_id=$2 AND service_date=eduos_school_today($3)
            AND inspection_type='pre_trip' AND result='out_of_service' LIMIT 1`, [routeId, req.actor.userId, route.school_id]);
        if (outOfService) throw new HttpError(409, "vehicle_out_of_service");
        const r = await one(client, `INSERT INTO transport_runs(district_id,school_id,route_id,driver_user_id,service_date) VALUES($1,$2,$3,$4,eduos_school_today($2)) RETURNING id,status,started_at`,
          [req.actor.districtId, route.school_id, routeId, req.actor.userId]);
        await audit(client, req, "create", "transport_run", r.id, `route=${routeId}`);
        return { ...r, created: true };
      });
      res.status(run.created ? 201 : 200).json({ data: run });
    } catch (e) { sendError(res, next, e); }
  });

  // ---- driver (or principal, for corrections): ON BOARD / OFF check-in ----
  app.post("/api/transport/runs/:runId/checkins", requireSession, checkinLimiter, requireCsrf, roleIn("driver", "principal"), async (req, res, next) => {
    const { studentId, stopId, event, note = null } = req.body || {};
    if (!validId(req.params.runId) || !validId(studentId) || !validId(stopId) || !EVENTS.includes(event) || (note !== null && !cleanText(note, 200)))
      return res.status(400).json({ error: "invalid_checkin", events: EVENTS });
    for (const k of ["lat", "lng", "latitude", "longitude", "location", "coords", "gps"])
      if (k in (req.body || {})) return res.status(400).json({ error: "location_not_accepted" });
    let observed;
    try { observed = queuedAt(req); idempotencyKey(req); } catch (e) { return res.status(e.status).json({ error: e.code }); }
    try {
      const out = await withTenantTransaction(req.actor, async client => {
        const run = await one(client, `SELECT x.id,x.status,x.route_id,x.school_id,x.driver_user_id,x.started_at,x.completed_at,r.bus_label FROM transport_runs x JOIN transport_routes r ON r.id=x.route_id WHERE x.id=$1`, [req.params.runId]);
        if (!run) throw new HttpError(404, "run_not_found");
        if (req.actor.role === "driver" && run.driver_user_id !== req.actor.userId) throw new HttpError(403, "not_your_run");
        if (req.actor.role === "principal" && run.school_id !== req.actor.schoolId) throw new HttpError(404, "run_not_found");
        // 32.7.0: a check-in queued offline during the run is accepted after it completed.
        const lateButValid = observed && run.completed_at && observed <= new Date(run.completed_at) && observed >= new Date(run.started_at);
        if (run.status !== "in_progress" && !lateButValid) throw new HttpError(409, "run_not_in_progress");
        if (await claimReplay(client, req, "checkin", observed)) return { duplicate: true };
        const assignment = await one(client, `SELECT s.display_name FROM transport_rider_assignments a JOIN students s ON s.id=a.student_id
            WHERE a.route_id=$1 AND a.student_id=$2 AND a.revoked_at IS NULL
            UNION SELECT display_name FROM eduos_substitute_riders(ARRAY[$1::uuid]) WHERE student_id=$2`, [run.route_id, studentId]);
        if (!assignment) throw new HttpError(404, "rider_not_on_route");
        const stop = await one(client, `SELECT id,name,is_school FROM transport_stops WHERE id=$1 AND route_id=$2 AND active`, [stopId, run.route_id]);
        if (!stop) throw new HttpError(400, "stop_not_on_route");
        const c = await one(client, `INSERT INTO transport_checkins(district_id,school_id,run_id,student_id,stop_id,event,recorded_by,note,observed_at,queued)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id,event,recorded_at,observed_at,queued`,
          [req.actor.districtId, run.school_id, run.id, studentId, stopId, event, req.actor.userId, note, observed, Boolean(observed)]);
        await audit(client, req, "checkin", "transport_checkin", c.id, `run=${run.id};event=${event}`);
        // Tell the learner's guardians in the app (external channels get generic text only).
        // eduos_family_member_ok also leaves out a guardian the school's custody choice keeps from this child (db/202).
        const guardians = await rows(client, `SELECT user_id FROM student_user_links WHERE student_id=$1 AND status='active' AND relationship IN ('parent','guardian') AND eduos_family_member_ok($1, user_id)`, [studentId]);
        const first = assignment.display_name.split(/\s+/)[0];
        const where = stop.is_school ? "at school" : `at ${stop.name}`;
        await enqueueNotifications(client, { districtId: req.actor.districtId, schoolId: run.school_id, recipients: guardians.map(g => g.user_id), kind: "transport",
          title: event === "not_riding" ? `${first} is not riding ${run.bus_label} today` : `${first} ${EVENT_TEXT[event]} ${run.bus_label} ${where}`,
          body: null, refType: "transport_checkin", refId: c.id });
        return c;
      });
      res.status(201).json({ data: out });
    } catch (e) { sendError(res, next, e); }
  });

  // ---- driver: finish the run; refuses while riders are still on board ----
  app.post("/api/transport/runs/:runId/complete", requireSession, requireCsrf, roleIn("driver", "principal"), async (req, res, next) => {
    if (!validId(req.params.runId)) return res.status(400).json({ error: "invalid_run_id" });
    const confirm = req.body?.confirmRidersOnBoard === true;
    try {
      const out = await withTenantTransaction(req.actor, async client => {
        const run = await one(client, `SELECT id,status,driver_user_id,school_id FROM transport_runs WHERE id=$1`, [req.params.runId]);
        if (!run || (req.actor.role === "principal" && run.school_id !== req.actor.schoolId)) throw new HttpError(404, "run_not_found");
        if (req.actor.role === "driver" && run.driver_user_id !== req.actor.userId) throw new HttpError(403, "not_your_run");
        if (run.status === "completed") return { id: run.id, status: "completed" };
        const onBoard = (await rows(client, LATEST, [run.id])).filter(l => l.event === "boarded").length;
        if (onBoard > 0 && !confirm) throw new HttpError(409, "riders_still_on_board", { onBoard });
        await client.query(`UPDATE transport_runs SET status='completed',completed_at=now() WHERE id=$1`, [run.id]);
        await audit(client, req, "complete", "transport_run", run.id, `on_board_at_completion=${onBoard}`);
        return { id: run.id, status: "completed", onBoardAtCompletion: onBoard };
      });
      res.json({ data: out });
    } catch (e) { sendError(res, next, e); }
  });

  // ---- principal / superintendent: manage routes, stops and riders ----
  app.get("/api/transport/routes", requireSession, requirePermission("transport", "manage"), async (req, res, next) => {
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const list = await rows(client, `SELECT r.id,r.name,r.bus_label,r.direction,r.school_id,r.driver_user_id,u.display_name AS driver_name,r.status
            FROM transport_routes r LEFT JOIN users u ON u.id=r.driver_user_id
           WHERE ($1='superintendent' OR r.school_id=$2) ORDER BY r.name`, [req.actor.role, req.actor.schoolId]);
        const out = await routeDetails(client, list, { withRiders: true, withLocation: true });
        await audit(client, req, "read", "transport_routes", null, `routes=${out.length}`);
        return out;
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/transport/routes", requireSession, requireCsrf, requirePermission("transport", "manage"), async (req, res, next) => {
    const { name, busLabel, direction, driverUserId = null, stops, schoolId: bodySchool } = req.body || {};
    const schoolId = req.actor.role === "principal" ? req.actor.schoolId : bodySchool;
    if (!cleanText(name, 80) || !cleanText(busLabel, 40) || !["am", "pm"].includes(direction) || !validId(schoolId) ||
        (driverUserId !== null && !validId(driverUserId)) || !Array.isArray(stops) || stops.length < 1 || stops.length > 60 ||
        !stops.every(s => cleanText(s?.name, 120) && (s.time === undefined || s.time === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time)) &&
          ((s.lat === undefined && s.lng === undefined) || (typeof s.lat === "number" && Number.isFinite(s.lat) && s.lat >= -90 && s.lat <= 90 && typeof s.lng === "number" && Number.isFinite(s.lng) && s.lng >= -180 && s.lng <= 180))))
      return res.status(400).json({ error: "invalid_route" });
    try {
      const route = await withTenantTransaction(req.actor, async client => {
        if (driverUserId) await requireEligibleDriver(client, req.actor, schoolId, driverUserId);
        const r = await one(client, `INSERT INTO transport_routes(district_id,school_id,name,bus_label,direction,driver_user_id,created_by)
            VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,name,bus_label,direction,driver_user_id`,
          [req.actor.districtId, schoolId, name.trim(), busLabel.trim(), direction, driverUserId, req.actor.userId]);
        let seq = 1;
        for (const s of stops)
          await client.query(`INSERT INTO transport_stops(district_id,school_id,route_id,seq,name,scheduled_time,is_school,lat,lng) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [req.actor.districtId, schoolId, r.id, seq++, s.name.trim(), s.time || null, s.isSchool === true, s.lat ?? null, s.lng ?? null]);
        await audit(client, req, "create", "transport_route", r.id, `stops=${stops.length}`);
        return r;
      });
      res.status(201).json({ data: route });
    } catch (e) {
      if (e?.code === "23505") return res.status(409).json({ error: "route_name_taken" });
      sendError(res, next, e);
    }
  });

  // TRN-02: assign, reassign or clear (null) a route's driver. Not while today's
  // run is in progress: a mid-run handover isn't supported, so the run's driver
  // stays the route's driver until the run is completed. db/229 enforces the same.
  app.put("/api/transport/routes/:routeId/driver", requireSession, requireCsrf, requirePermission("transport", "manage"), async (req, res, next) => {
    const raw = req.body?.driverUserId;
    if (!validId(req.params.routeId) || (raw !== null && !validId(raw))) return res.status(400).json({ error: "invalid_driver" });
    const driverUserId = raw && raw.toLowerCase(); // compared with the stored id below
    try {
      const out = await withTenantTransaction(req.actor, async client => {
        const route = await one(client, `SELECT id,school_id,driver_user_id FROM transport_routes
            WHERE id=$1 AND status='active' AND ($2='superintendent' OR school_id=$3) FOR UPDATE`, [req.params.routeId, req.actor.role, req.actor.schoolId]);
        if (!route) throw new HttpError(404, "route_not_found");
        if (route.driver_user_id === driverUserId) return { id: route.id, driverUserId, changed: false };
        if (driverUserId) await requireEligibleDriver(client, req.actor, route.school_id, driverUserId);
        const running = await one(client, `SELECT 1 FROM transport_runs WHERE route_id=$1 AND status='in_progress' AND service_date=eduos_school_today($2)`, [route.id, route.school_id]);
        if (running) throw new HttpError(409, "run_in_progress");
        await client.query(`UPDATE transport_routes SET driver_user_id=$2 WHERE id=$1`, [route.id, driverUserId]);
        await audit(client, req, "assign_driver", "transport_route", route.id, `from=${route.driver_user_id ?? "none"};to=${driverUserId ?? "none"}`);
        return { id: route.id, driverUserId, changed: true };
      });
      res.json({ data: out });
    } catch (e) {
      // db/229's guard: a run started, or the driver left, between the checks above and the update.
      if (e?.code === "23514") return res.status(409).json({ error: "driver_change_refused" });
      sendError(res, next, e);
    }
  });

  // TRN-01: edit or retire a route, with history (db/265). Not while today's run
  // is in progress; nothing changes on a retired route; a route with riders still
  // assigned is not retired. The database enforces the same rules.
  const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
  // A staff note kept with the change's history row (db/352): plain text, line breaks allowed, no other control characters.
  const validComment = c => c === undefined || (cleanText(c, 500) && !/[\u0000-\u0009\u000B-\u001F\u007F]/.test(c));
  // The history triggers read it for this transaction only (set_config(..., true)).
  const setComment = (client, c) => client.query("SELECT set_config('app.route_change_comment',$1,true)", [c === undefined ? "" : c.trim()]);
  const commentAudit = c => (c === undefined ? "" : ";comment=1");
  const onlyKeys = (body, keys) => body && typeof body === "object" && !Array.isArray(body) && Object.keys(body).length > 0 && Object.keys(body).every(k => keys.includes(k));
  const editableRoute = async (client, req, forUpdate = true) => {
    const route = await one(client, `SELECT id,school_id,name,bus_label FROM transport_routes
        WHERE id=$1 AND status='active' AND ($2='superintendent' OR school_id=$3)${forUpdate ? " FOR UPDATE" : ""}`, [req.params.routeId, req.actor.role, req.actor.schoolId]);
    if (!route) throw new HttpError(404, "route_not_found");
    if (await one(client, `SELECT 1 FROM transport_runs WHERE route_id=$1 AND status='in_progress' AND service_date=eduos_school_today($2)`, [route.id, route.school_id])) throw new HttpError(409, "run_in_progress");
    return route;
  };
  const editRefused = (e, res, next) => {
    if (e?.code === "23505") return res.status(409).json({ error: "route_name_taken" });
    if (e?.code === "23514") return res.status(409).json({ error: "route_change_refused" }); // a run started, or the route changed, since the checks
    return sendError(res, next, e);
  };
  const stopEditRefused = (e, res, next) => {
    if (e?.code === "22023") return res.status(422).json({ error: "invalid_stop_change" });
    if (e?.code === "42501") return res.status(403).json({ error: "stop_change_forbidden" });
    if (e?.code === "23514" || e?.code === "23505") return res.status(409).json({ error: "stop_change_refused" });
    return sendError(res, next, e);
  };

  app.patch("/api/transport/routes/:routeId", requireSession, requireCsrf, requirePermission("transport", "manage"), async (req, res, next) => {
    const { name, busLabel, comment } = req.body || {};
    if (!validId(req.params.routeId) || !onlyKeys(req.body, ["name", "busLabel", "comment"]) || (name === undefined && busLabel === undefined) ||
        (name !== undefined && !cleanText(name, 80)) || (busLabel !== undefined && !cleanText(busLabel, 40)) || !validComment(comment))
      return res.status(400).json({ error: "invalid_route" });
    try {
      const out = await withTenantTransaction(req.actor, async client => {
        const route = await editableRoute(client, req);
        const want = { name: name === undefined ? route.name : name.trim(), busLabel: busLabel === undefined ? route.bus_label : busLabel.trim() };
        if (want.name === route.name && want.busLabel === route.bus_label) return { id: route.id, ...want, changed: false };
        await setComment(client, comment);
        await client.query("UPDATE transport_routes SET name=$2,bus_label=$3 WHERE id=$1", [route.id, want.name, want.busLabel]);
        await audit(client, req, "edit", "transport_route", route.id, `fields=${[want.name !== route.name && "name", want.busLabel !== route.bus_label && "bus_label"].filter(Boolean).join(",")}${commentAudit(comment)}`);
        return { id: route.id, ...want, changed: true };
      });
      res.json({ data: out });
    } catch (e) { editRefused(e, res, next); }
  });

  app.patch("/api/transport/routes/:routeId/stops/:stopId", requireSession, requireCsrf, requirePermission("transport", "manage"), async (req, res, next) => {
    const { name, time, lat, lng, comment } = req.body || {};
    // TRN-ETA: a typed location is both lat and lng, or both null to clear it.
    const located = lat !== undefined || lng !== undefined;
    const coord = (v, max) => v === null || (typeof v === "number" && Number.isFinite(v) && v >= -max && v <= max);
    if (!validId(req.params.routeId) || !validId(req.params.stopId) || !onlyKeys(req.body, ["name", "time", "lat", "lng", "comment"]) || (name === undefined && time === undefined && !located) ||
        (name !== undefined && !cleanText(name, 120)) || (time !== undefined && time !== null && !TIME.test(time)) || !validComment(comment) ||
        (located && (!coord(lat, 90) || !coord(lng, 180) || (lat === null) !== (lng === null)))) return res.status(400).json({ error: "invalid_stop" });
    const round = v => (v === null ? null : Math.round(v * 1e5) / 1e5); // 5 decimals, about 1 m
    try {
      const out = await withTenantTransaction(req.actor, async client => {
        const route = await editableRoute(client, req, false);
        const stop = await one(client, "SELECT id,name,scheduled_time::text AS t FROM transport_stops WHERE id=$1 AND route_id=$2 AND active FOR UPDATE", [req.params.stopId, route.id]);
        const loc = stop && await one(client, "SELECT lat,lng FROM eduos_transport_stop_locations($1::uuid[]) WHERE stop_id=$2", [[route.id], stop.id]);
        if (!loc) throw new HttpError(404, "stop_not_found");
        Object.assign(stop, loc);
        const cur = stop.t ? stop.t.slice(0, 5) : null;
        const want = { name: name === undefined ? stop.name : name.trim(), time: time === undefined ? cur : time,
          lat: located ? round(lat) : stop.lat, lng: located ? round(lng) : stop.lng };
        const moved = want.lat !== stop.lat || want.lng !== stop.lng;
        if (want.name === stop.name && want.time === cur && !moved) return { id: stop.id, ...want, changed: false };
        await setComment(client, comment);
        await client.query("UPDATE transport_stops SET name=$2,scheduled_time=$3,lat=$4,lng=$5 WHERE id=$1", [stop.id, want.name, want.time, want.lat, want.lng]);
        // The audit names the fields, never the coordinates.
        await audit(client, req, "edit", "transport_stop", stop.id, `fields=${[want.name !== stop.name && "name", want.time !== cur && "time", moved && "location"].filter(Boolean).join(",")}${commentAudit(comment)}`);
        return { id: stop.id, ...want, changed: true };
      });
      res.json({ data: out });
    } catch (e) { editRefused(e, res, next); }
  });

  app.post("/api/transport/routes/:routeId/stops", requireSession, stopEditLimiter, requireCsrf, requirePermission("transport", "manage"), async (req, res, next) => {
    const { name, time, comment } = req.body || {};
    if (!validId(req.params.routeId) || !onlyKeys(req.body, ["name", "time", "comment"]) || !cleanText(name, 120) || (time !== undefined && time !== null && !TIME.test(time)) || !validComment(comment)) return res.status(400).json({ error: "invalid_stop" });
    try {
      const out = await withTenantTransaction(req.actor, async client => {
        await setComment(client, comment);
        const result = await client.query("SELECT * FROM eduos_transport_stop_edit($1,'add',$2,$3,NULL)", [req.params.routeId, name.trim(), time ?? null]);
        const stop = result.rows[0];
        await audit(client, req, "create", "transport_stop", stop.stop_id, `route=${req.params.routeId};count=1${commentAudit(comment)}`);
        return { id: stop.stop_id, position: stop.stop_position };
      });
      res.status(201).json({ data: out });
    } catch (e) { stopEditRefused(e, res, next); }
  });

  app.post("/api/transport/routes/:routeId/stops/:stopId/retire", requireSession, stopEditLimiter, requireCsrf, requirePermission("transport", "manage"), async (req, res, next) => {
    const comment = req.body?.comment;
    if (!validId(req.params.routeId) || !validId(req.params.stopId) || !keysOnly(req.body ?? {}, ["comment"]) || !validComment(comment)) return res.status(400).json({ error: "invalid_stop" });
    try {
      const out = await withTenantTransaction(req.actor, async client => {
        await setComment(client, comment);
        await client.query("SELECT * FROM eduos_transport_stop_edit($1,'remove',NULL,NULL,$2::uuid[])", [req.params.routeId, [req.params.stopId]]);
        await audit(client, req, "retire", "transport_stop", req.params.stopId, `route=${req.params.routeId};count=1${commentAudit(comment)}`);
        return { id: req.params.stopId, active: false };
      });
      res.json({ data: out });
    } catch (e) { stopEditRefused(e, res, next); }
  });

  app.put("/api/transport/routes/:routeId/stops/order", requireSession, stopEditLimiter, requireCsrf, requirePermission("transport", "manage"), async (req, res, next) => {
    const { stopIds, comment } = req.body || {};
    if (!validId(req.params.routeId) || !onlyKeys(req.body, ["stopIds", "comment"]) || !validComment(comment) || !Array.isArray(stopIds) || stopIds.length > 200 || stopIds.some(id => !validId(id)) || new Set(stopIds).size !== stopIds.length) return res.status(400).json({ error: "invalid_stop_order" });
    try {
      const out = await withTenantTransaction(req.actor, async client => {
        await setComment(client, comment);
        const result = await client.query("SELECT * FROM eduos_transport_stop_edit($1,'reorder',NULL,NULL,$2::uuid[])", [req.params.routeId, stopIds]);
        await audit(client, req, "reorder", "transport_route_stops", req.params.routeId, `count=${result.rowCount}${commentAudit(comment)}`);
        return { count: result.rowCount };
      });
      res.json({ data: out });
    } catch (e) { stopEditRefused(e, res, next); }
  });

  app.post("/api/transport/routes/:routeId/retire", requireSession, requireCsrf, requirePermission("transport", "manage"), async (req, res, next) => {
    // The comment is the reason, and required here (db/352 refuses a retirement without one).
    if (!validId(req.params.routeId) || !keysOnly(req.body ?? {}, ["comment"])) return res.status(400).json({ error: "invalid_route" });
    const comment = req.body?.comment;
    if (comment === undefined || !validComment(comment)) return res.status(400).json({ error: "retire_reason_required" });
    try {
      const out = await withTenantTransaction(req.actor, async client => {
        const route = await editableRoute(client, req);
        if (await one(client, "SELECT 1 FROM transport_rider_assignments WHERE route_id=$1 AND revoked_at IS NULL", [route.id])) throw new HttpError(409, "route_has_riders");
        await setComment(client, comment);
        await client.query("UPDATE transport_routes SET status='retired' WHERE id=$1", [route.id]);
        await audit(client, req, "retire", "transport_route", route.id, "comment=1");
        return { id: route.id, status: "retired" };
      });
      res.json({ data: out });
    } catch (e) { editRefused(e, res, next); }
  });

  app.get("/api/transport/routes/:routeId/history", requireSession, requirePermission("transport", "manage"), async (req, res, next) => {
    if (!validId(req.params.routeId)) return res.status(400).json({ error: "invalid_route" });
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const route = await one(client, "SELECT id FROM transport_routes WHERE id=$1 AND ($2='superintendent' OR school_id=$3)", [req.params.routeId, req.actor.role, req.actor.schoolId]);
        if (!route) throw new HttpError(404, "route_not_found");
        const list = await rows(client, `SELECT c.id,c.kind,c.stop_id AS "stopId",c.changes,c.comment,c.changed_at AS "changedAt",u.display_name AS "changedBy"
            FROM transport_route_changes c LEFT JOIN users u ON u.id=c.changed_by WHERE c.route_id=$1 ORDER BY c.changed_at DESC,c.id LIMIT 200`, [route.id]);
        await audit(client, req, "read", "transport_route_changes", route.id, `count=${list.length}`);
        return list;
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/transport/routes/:routeId/riders", requireSession, requireCsrf, requirePermission("transport", "manage"), async (req, res, next) => {
    const { studentId, stopId } = req.body || {};
    if (!validId(req.params.routeId) || !validId(studentId) || !validId(stopId)) return res.status(400).json({ error: "invalid_rider" });
    try {
      const out = await withTenantTransaction(req.actor, async client => {
        const route = await one(client, `SELECT id,school_id FROM transport_routes WHERE id=$1 AND status='active' AND ($2='superintendent' OR school_id=$3)`, [req.params.routeId, req.actor.role, req.actor.schoolId]);
        if (!route) throw new HttpError(404, "route_not_found");
        const student = await one(client, `SELECT id FROM students WHERE id=$1 AND school_id=$2 AND records_deleted_at IS NULL`, [studentId, route.school_id]);
        if (!student) throw new HttpError(404, "student_not_in_school");
        const stop = await one(client, `SELECT id FROM transport_stops WHERE id=$1 AND route_id=$2 AND active`, [stopId, route.id]);
        if (!stop) throw new HttpError(400, "stop_not_on_route");
        // TRN-06 (db/386): without a current eligible decision, "require" refuses and "warn" answers with a warning.
        const check = (await one(client, "SELECT eduos_trn_elig_rider_check($1,$2) AS c", [studentId, route.school_id]))?.c;
        if (check === "require") throw new HttpError(409, "eligibility_required");
        const a = await one(client, `INSERT INTO transport_rider_assignments(district_id,school_id,route_id,stop_id,student_id,created_by)
            VALUES($1,$2,$3,$4,$5,$6) RETURNING id`, [req.actor.districtId, route.school_id, route.id, stopId, studentId, req.actor.userId]);
        await audit(client, req, "create", "transport_rider_assignment", a.id, `route=${route.id}`);
        return check === "warn" ? { ...a, warning: "no_current_eligibility" } : a;
      });
      res.status(201).json({ data: out });
    } catch (e) {
      if (e?.code === "23505") return res.status(409).json({ error: "already_assigned" });
      // db/231's guard: the route, stop, learner or eligibility setting changed between the checks above and the insert.
      if (e?.code === "23514") return res.status(409).json({ error: e.message === "eligibility_required" ? e.message : "rider_change_refused" });
      sendError(res, next, e);
    }
  });

  app.delete("/api/transport/routes/:routeId/riders/:studentId", requireSession, requireCsrf, requirePermission("transport", "manage"), async (req, res, next) => {
    if (!validId(req.params.routeId) || !validId(req.params.studentId)) return res.status(400).json({ error: "invalid_rider" });
    try {
      const n = await withTenantTransaction(req.actor, async client => {
        const r = await client.query(`UPDATE transport_rider_assignments SET revoked_at=now(),revoked_by=$3
            WHERE route_id=$1 AND student_id=$2 AND revoked_at IS NULL RETURNING id`, [req.params.routeId, req.params.studentId, req.actor.userId]);
        if (r.rowCount) await audit(client, req, "revoke", "transport_rider_assignment", r.rows[0].id);
        return r.rowCount;
      });
      if (!n) return res.status(404).json({ error: "assignment_not_found" });
      res.json({ data: { revoked: true } });
    } catch (e) {
      if (e?.code === "23514") return res.status(409).json({ error: "rider_change_refused" });
      sendError(res, next, e);
    }
  });

  // ---- TRN-06 slice 1: bus eligibility rules and decisions (db/386) ----
  // Transport managers only: the principal or vice principal at the learner's school, the
  // superintendent at any school. Everyone else gets 404, and the definers return nothing to
  // them either. A decision never puts a learner on a route or takes one off (owner's answer 4).
  const eligibilityLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `trn-elig:${req.actor.userId}` });
  const eligibilityRoles = (...roles) => (req, res, next) => roles.includes(req.actor?.role) ? next() : res.status(404).json({ error: "not_found" });
  const RULE_REFUSALS = new Set(["invalid_school_year", "basis_not_listed", "courtesy_not_allowed", "no_limit_for_grade", "distance_within_limit"]);
  // TRN-06 slice 3: notices say only that something changed; the answer stays in EduOS.
  const requestUpdateNotice = (client, req, studentId, n) => n?.notify?.length ? enqueueNotifications(client, { districtId: req.actor.districtId,
    schoolId: n.school_id, recipients: n.notify, kind: "transport", title: `There's an update on your bus request for ${n.first_name}. Open EduOS to see it.`,
    body: null, refType: "transport_eligibility", refId: studentId }) : 0;
  const decisionOut = d => ({ id: d.id, schoolId: d.school_id, schoolYear: d.school_year, outcome: d.outcome, basis: d.basis, name: d.basis_name,
    distanceMiles: d.distance_miles === null ? null : Number(d.distance_miles), decidedBy: d.decided_by, decidedAt: d.decided_at });

  app.get("/api/transport/eligibility/rules", requireSession, eligibilityLimiter, eligibilityRoles("principal", "superintendent"), async (req, res, next) => {
    try {
      const r = await withTenantTransaction(req.actor, client => one(client, "SELECT * FROM eduos_trn_elig_rules()"));
      if (!r) return res.status(404).json({ error: "not_found" });
      res.json({ data: { distanceLimits: r.distance_limits, hazards: r.hazards, programs: r.programs,
        courtesyAllowed: r.courtesy_allowed, riderCheck: r.rider_check, updatedAt: r.updated_at } });
    } catch (e) { sendError(res, next, e); }
  });

  app.put("/api/transport/eligibility/rules", requireSession, eligibilityLimiter, requireCsrf, eligibilityRoles("superintendent"), async (req, res, next) => {
    const rules = normalizeEligibilityRules(req.body);
    if (!rules) return res.status(400).json({ error: "invalid_rules" });
    try {
      await withTenantTransaction(req.actor, async client => {
        await client.query("SELECT eduos_trn_elig_save_rules($1::jsonb,$2::text[],$3::text[],$4,$5)",
          [JSON.stringify(rules.distanceLimits), rules.hazards, rules.programs, rules.courtesyAllowed, rules.riderCheck]);
        await audit(client, req, "update", "transport_eligibility_rules", req.actor.districtId,
          `grades=${Object.keys(rules.distanceLimits).length};hazards=${rules.hazards.length};programs=${rules.programs.length};courtesy=${rules.courtesyAllowed};check=${rules.riderCheck}`);
      });
      res.json({ data: rules });
    } catch (e) {
      if (e?.code === "23505") return res.status(409).json({ error: "rules_changed" }); // two first saves at once
      sendError(res, next, e);
    }
  });

  app.get("/api/transport/eligibility/students/:studentId/decisions", requireSession, eligibilityLimiter, eligibilityRoles("principal", "superintendent"), async (req, res, next) => {
    const studentId = req.params.studentId;
    if (!validId(studentId)) return res.status(400).json({ error: "invalid_student_id" });
    res.setHeader("Cache-Control", "no-store");
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const learner = await one(client, "SELECT * FROM eduos_trn_elig_learner($1)", [studentId]);
        if (!learner) throw new HttpError(404, "student_not_found");
        const decisions = (await rows(client, "SELECT * FROM eduos_trn_elig_history($1)", [studentId])).map(decisionOut);
        const current = decisions.find(d => d.schoolId === learner.school_id && d.schoolYear === learner.school_year) || null;
        await audit(client, req, "read", "transport_eligibility_decisions", studentId, `year=${learner.school_year};count=${decisions.length}`);
        return { studentId, schoolId: learner.school_id, schoolYear: learner.school_year, current, eligibleNow: current?.outcome === "eligible", decisions };
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/transport/eligibility/students/:studentId/decisions", requireSession, eligibilityLimiter, requireCsrf, eligibilityRoles("principal", "superintendent"), async (req, res, next) => {
    const studentId = req.params.studentId;
    if (!validId(studentId)) return res.status(400).json({ error: "invalid_student_id" });
    const d = normalizeEligibilityDecision(req.body);
    if (d.error) return res.status(400).json({ error: d.error });
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const row = await one(client, "SELECT eduos_trn_elig_decide($1,$2,$3,$4,$5,$6) AS id", [studentId, d.schoolYear, d.outcome, d.basis, d.name, d.distanceMiles]);
        if (!row?.id) throw new HttpError(404, "student_not_found");
        await audit(client, req, "create", "transport_eligibility_decision", row.id, `student=${studentId};year=${d.schoolYear}`);
        // TRN-06 slice 3 (db/389): a decision answers the family's request for that year; they get a neutral notice.
        await requestUpdateNotice(client, req, studentId, await one(client, "SELECT * FROM eduos_trn_req_notice($1)", [row.id]));
        return { id: row.id, ...d };
      });
      res.status(201).json({ data });
    } catch (e) {
      if (e?.code === "22023" && RULE_REFUSALS.has(e.message)) return res.status(422).json({ error: e.message });
      sendError(res, next, e);
    }
  });

  // Riding without current eligibility: a principal's own school; the superintendent's counts per
  // school, or one school's list with ?schoolId=. Managers revoke by hand through the TRN-03 route.
  app.get("/api/transport/eligibility/riders-without-current", requireSession, eligibilityLimiter, eligibilityRoles("principal", "superintendent"), async (req, res, next) => {
    const a = req.actor, asked = req.query.schoolId;
    if (asked !== undefined && !validId(asked)) return res.status(400).json({ error: "invalid_school_id" });
    if (a.role === "principal" && asked !== undefined && asked !== a.schoolId) return res.status(404).json({ error: "not_found" });
    const schoolId = a.role === "principal" ? a.schoolId : asked ?? null;
    res.setHeader("Cache-Control", "no-store");
    try {
      const data = await withTenantTransaction(a, async client => {
        if (!schoolId) {
          const counts = await rows(client, "SELECT school_id AS \"schoolId\", school_name AS \"schoolName\", riders FROM eduos_trn_elig_unmatched_counts()");
          await audit(client, req, "read", "transport_eligibility_unmatched", null, `schools=${counts.length}`);
          return { counts };
        }
        if (!(await one(client, "SELECT 1 FROM schools WHERE id=$1 AND district_id=$2", [schoolId, a.districtId]))) throw new HttpError(404, "not_found");
        const riders = await rows(client, `SELECT student_id AS "studentId", display_name AS name, grade_level AS grade, route_id AS "routeId",
            route_name AS "routeName", school_year AS "schoolYear", status FROM eduos_trn_elig_unmatched($1)`, [schoolId]);
        await audit(client, req, "read", "transport_eligibility_unmatched", schoolId, `riders=${riders.length}`);
        return { schoolId, riders };
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  // ---- TRN-06 slice 2: the learner's home address, a closed record (db/388) ----
  // The linked parent or guardian (no custody restriction), the principal or vice principal at the
  // learner's school, and the superintendent. Everyone else gets 404. Audit rows carry IDs only.
  const addressOut = (studentId, a) => ({ studentId, address: a.street === null ? null
    : { street: a.street, unit: a.unit, city: a.city, postalCode: a.postal_code, givenAt: a.given_at } });

  app.get("/api/transport/eligibility/students/:studentId/home-address", requireSession, eligibilityLimiter, eligibilityRoles("parent", "principal", "superintendent"), async (req, res, next) => {
    const studentId = req.params.studentId;
    if (!validId(studentId)) return res.status(400).json({ error: "invalid_student_id" });
    res.setHeader("Cache-Control", "no-store");
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const a = await one(client, "SELECT * FROM eduos_trn_addr_get($1)", [studentId]);
        if (!a) throw new HttpError(404, "student_not_found");
        await audit(client, req, "read", "transport_home_address", studentId, `on_file=${a.street !== null}`);
        return addressOut(studentId, a);
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.put("/api/transport/eligibility/students/:studentId/home-address", requireSession, eligibilityLimiter, requireCsrf, eligibilityRoles("parent", "principal", "superintendent"), async (req, res, next) => {
    const studentId = req.params.studentId;
    if (!validId(studentId)) return res.status(400).json({ error: "invalid_student_id" });
    const addr = normalizeHomeAddress(req.body);
    if (!addr) return res.status(400).json({ error: "invalid_address" });
    res.setHeader("Cache-Control", "no-store");
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const r = await one(client, "SELECT eduos_trn_addr_set($1,$2,$3,$4,$5) AS n", [studentId, addr.street, addr.unit, addr.city, addr.postalCode]);
        if (r?.n == null) throw new HttpError(404, "student_not_found");
        await audit(client, req, r.n ? "update" : "create", "transport_home_address", studentId, `replaced=${r.n}`);
        return { studentId, address: addr, replaced: r.n === 1 };
      });
      res.json({ data });
    } catch (e) {
      if (e?.code === "23514") return res.status(400).json({ error: "invalid_address" }); // db/388's CHECKs, the same rules
      sendError(res, next, e);
    }
  });

  // ---- TRN-06 slice 3: guardian requests and the one second look (db/389) ----
  // The guardian (linked, no custody restriction) asks per child and school year with the home address (saved
  // through slice 2's closed record), the program if one applies and a note; the school's principal or vice
  // principal, or the superintendent, may enter a paper request. The manager's decision (slice 1's route) answers
  // it. The guardian asks one second look at a "not eligible" decision; the superintendent decides it. Nothing
  // here adds or removes a rider. Everyone else gets 404. Audit rows carry IDs, the year and counts only.
  const REQUEST_REFUSALS = new Set(["invalid_school_year", "program_not_listed", "not_eligible_only", "decision_replaced", "answer_stands",
    "basis_not_listed", "courtesy_not_allowed", "no_limit_for_grade", "distance_within_limit"]);
  const CONFLICTS = new Set(["request_open", "second_look_answered"]);
  const refusal = (res, next, e) => {
    if (e?.code === "22023" && CONFLICTS.has(e.message)) return res.status(409).json({ error: e.message });
    if (e?.code === "22023" && REQUEST_REFUSALS.has(e.message)) return res.status(422).json({ error: e.message });
    sendError(res, next, e);
  };
  const answerOut = (a, decisionId, schoolYear) => a.outcome == null ? null : { decisionId, outcome: a.outcome, basis: a.basis,
    name: a.basis_name, distanceMiles: a.distance_miles === null ? null : Number(a.distance_miles), decidedAt: a.decided_at,
    words: answerWords({ outcome: a.outcome, basis: a.basis, name: a.basis_name, limitMiles: a.limit_miles, schoolYear }) };

  app.get("/api/transport/eligibility/students/:studentId/requests", requireSession, eligibilityLimiter, eligibilityRoles("parent", "principal", "superintendent"), async (req, res, next) => {
    const studentId = req.params.studentId;
    if (!validId(studentId)) return res.status(400).json({ error: "invalid_student_id" });
    res.setHeader("Cache-Control", "no-store");
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        // The same access as the address (db/388); the lists below give an outsider no rows either.
        if (!(await one(client, "SELECT eduos_trn_req_can($1) AS ok", [studentId]))?.ok) throw new HttpError(404, "student_not_found");
        const requests = (await rows(client, "SELECT * FROM eduos_trn_req_list($1)", [studentId])).map(r => {
          const answer = answerOut(r, r.decision_id, r.school_year);
          return { id: r.id, schoolYear: r.school_year, program: r.program, note: r.note, enteredBySchool: r.entered_by_school, requestedAt: r.requested_at,
            status: answer ? "answered" : "received", words: answer ? answer.words : "Received", answer, secondLookAllowed: r.second_look_allowed };
        });
        const secondLooks = (await rows(client, "SELECT * FROM eduos_trn_second_look_list($1)", [studentId])).map(x => {
          const answer = answerOut(x, x.answer_decision_id, x.school_year);
          return { id: x.id, decisionId: x.decision_id, schoolYear: x.school_year, note: x.note, askedAt: x.asked_at,
            status: answer ? "answered" : "received", words: answer ? answer.words : "Received", answer };
        });
        await audit(client, req, "read", "transport_eligibility_requests", studentId, `requests=${requests.length};second_looks=${secondLooks.length}`);
        return { studentId, requests, secondLooks };
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/transport/eligibility/students/:studentId/requests", requireSession, eligibilityLimiter, requireCsrf, eligibilityRoles("parent", "principal", "superintendent"), async (req, res, next) => {
    const studentId = req.params.studentId;
    if (!validId(studentId)) return res.status(400).json({ error: "invalid_student_id" });
    const r = normalizeBusRequest(req.body);
    if (r.error) return res.status(400).json({ error: r.error });
    res.setHeader("Cache-Control", "no-store");
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const a = r.address;
        const row = await one(client, "SELECT * FROM eduos_trn_req_file($1,$2,$3,$4,$5,$6,$7,$8)", [studentId, r.schoolYear, r.program, r.note, a.street, a.unit, a.city, a.postalCode]);
        if (!row) throw new HttpError(404, "student_not_found");
        await audit(client, req, "create", "transport_eligibility_request", row.id, `student=${studentId};year=${r.schoolYear}`);
        await audit(client, req, row.replaced ? "update" : "create", "transport_home_address", studentId, `replaced=${row.replaced}`);
        if (row.notify.length) await enqueueNotifications(client, { districtId: req.actor.districtId, schoolId: row.school_id,
          recipients: row.notify, kind: "transport", title: "A new bus request is waiting.", body: null, refType: "transport_eligibility", refId: studentId });
        return { id: row.id, studentId, schoolYear: r.schoolYear, program: r.program, note: r.note, status: "received", words: "Received" };
      });
      res.status(201).json({ data });
    } catch (e) {
      if (e?.code === "23514") return res.status(400).json({ error: "invalid_request" }); // db/388's and db/389's CHECKs, the same rules
      refusal(res, next, e);
    }
  });

  // Waiting requests: a principal's own school; the superintendent's district, or one school with ?schoolId=.
  app.get("/api/transport/eligibility/requests", requireSession, eligibilityLimiter, eligibilityRoles("principal", "superintendent"), async (req, res, next) => {
    const a = req.actor, asked = req.query.schoolId;
    if (asked !== undefined && !validId(asked)) return res.status(400).json({ error: "invalid_school_id" });
    if (a.role === "principal" && asked !== undefined && asked !== a.schoolId) return res.status(404).json({ error: "not_found" });
    const schoolId = a.role === "principal" ? a.schoolId : asked ?? null;
    res.setHeader("Cache-Control", "no-store");
    try {
      const data = await withTenantTransaction(a, async client => {
        const list = await rows(client, `SELECT id, student_id AS "studentId", display_name AS name, grade_level AS grade, school_id AS "schoolId",
            school_year AS "schoolYear", program, note, entered_by_school AS "enteredBySchool", requested_at AS "requestedAt" FROM eduos_trn_req_open($1)`, [schoolId]);
        await audit(client, req, "read", "transport_eligibility_requests_waiting", schoolId, `count=${list.length}`);
        return { schoolId, requests: list.map(x => ({ ...x, status: "received" })) };
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/transport/eligibility/students/:studentId/decisions/:decisionId/second-look", requireSession, eligibilityLimiter, requireCsrf, eligibilityRoles("parent"), async (req, res, next) => {
    const { studentId, decisionId } = req.params;
    if (!validId(studentId) || !validId(decisionId)) return res.status(400).json({ error: "invalid_id" });
    const text = normalizeSecondLook(req.body);
    if (!text) return res.status(400).json({ error: "invalid_note" });
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const row = await one(client, "SELECT * FROM eduos_trn_second_look_ask($1,$2,$3)", [studentId, decisionId, text]);
        if (!row) throw new HttpError(404, "decision_not_found");
        await audit(client, req, "create", "transport_eligibility_second_look", row.id, `student=${studentId};decision=${decisionId}`);
        if (row.notify.length) await enqueueNotifications(client, { districtId: req.actor.districtId, schoolId: null, recipients: row.notify, kind: "transport",
          title: "A bus decision is waiting for a second look.", body: null, refType: "transport_eligibility", refId: studentId });
        return { id: row.id, studentId, decisionId, status: "received", words: "Received" };
      });
      res.status(201).json({ data });
    } catch (e) {
      if (e?.code === "23505") return res.status(409).json({ error: "second_look_taken" }); // one per decision
      if (e?.code === "23514") return res.status(400).json({ error: "invalid_note" });
      refusal(res, next, e);
    }
  });

  app.get("/api/transport/eligibility/second-looks", requireSession, eligibilityLimiter, eligibilityRoles("superintendent"), async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const list = await rows(client, `SELECT id, student_id AS "studentId", display_name AS name, grade_level AS grade, school_id AS "schoolId",
            school_name AS "schoolName", decision_id AS "decisionId", school_year AS "schoolYear", distance_miles AS "distanceMiles", note, asked_at AS "askedAt"
            FROM eduos_trn_second_look_open()`);
        await audit(client, req, "read", "transport_eligibility_second_looks_waiting", null, `count=${list.length}`);
        return { secondLooks: list.map(x => ({ ...x, distanceMiles: x.distanceMiles === null ? null : Number(x.distanceMiles) })) };
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  // The superintendent's answer is a new decision for the same school year (slice 1's checks); it stands.
  app.post("/api/transport/eligibility/second-looks/:secondLookId/answer", requireSession, eligibilityLimiter, requireCsrf, eligibilityRoles("superintendent"), async (req, res, next) => {
    const id = req.params.secondLookId;
    if (!validId(id)) return res.status(400).json({ error: "invalid_id" });
    const d = normalizeEligibilityDecision(req.body);
    if (d.error) return res.status(400).json({ error: d.error });
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const row = await one(client, "SELECT * FROM eduos_trn_second_look_answer($1,$2,$3,$4,$5,$6)", [id, d.schoolYear, d.outcome, d.basis, d.name, d.distanceMiles]);
        if (!row) throw new HttpError(404, "second_look_not_found");
        await audit(client, req, "create", "transport_eligibility_decision", row.decision_id, `student=${row.student_id};year=${d.schoolYear}`);
        await audit(client, req, "create", "transport_eligibility_second_look_answer", id, `decision=${row.decision_id}`);
        await requestUpdateNotice(client, req, row.student_id, row);
        return { secondLookId: id, decisionId: row.decision_id, ...d };
      });
      res.status(201).json({ data });
    } catch (e) { refusal(res, next, e); }
  });
}
