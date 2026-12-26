import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";
import { CREW_ROLES, onCrew } from "./dismissal-crew-routes.js";

const limiter = rateLimit({ windowMs: 60_000, limit: 60, keyGenerator: req => req.actor.userId,
  standardHeaders: true, legacyHeaders: false });
// SROs, counselors and secretaries take part only while named on the school's crew (db/227).
const STAFF = ["superintendent", "principal", "vice_principal", "teacher", "nurse", ...CREW_ROLES];
const LEADS = ["superintendent", "principal", "vice_principal"];
const METHODS = ["photo_id", "pickup_pass", "known_to_staff"];
const object = value => value && typeof value === "object" && !Array.isArray(value);
const id = value => { if (!validId(value)) throw new HttpError(400, "invalid_id"); return value; };
const validTimestamp = value => {
  if (typeof value !== "string") return false;
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!m || +m[2] > 23 || +m[3] > 59 || +m[4] > 59) return false;
  const d = new Date(`${m[1]}T00:00:00Z`);
  return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === m[1] && Number.isFinite(Date.parse(value));
};
const timestamp = value => {
  if (value === undefined) return null;
  if (!validTimestamp(value)) throw new HttpError(400, "invalid_timestamp");
  const d = new Date(value);
  if (d > new Date()) throw new HttpError(400, "future_timestamp");
  return d.toISOString();
};
const wrap = fn => async (req, res, next) => {
  try {
    const data = await withTenantTransaction(req.actor, async client => {
      if (CREW_ROLES.includes(req.actor.role) && !(await onCrew(client, req.actor.schoolId))) throw new HttpError(403, "forbidden");
      return fn(client, req);
    });
    res.setHeader("Cache-Control", "no-store"); res.status(req.method === "POST" ? 201 : 200).json({ data });
  } catch (e) {
    if (e?.code === "23514") return res.status(409).json({ error: /records still open/i.test(e.message) ? "records_still_open" : /custody acknowledgement/i.test(e.message) ? "custody_order_acknowledgement_required" : /invalid .*adult/i.test(e.message) ? "adult_not_eligible" : /invalid handoff driver/i.test(e.message) ? "forbidden" : /invalid boarding/i.test(e.message) ? "invalid_boarding" : "invalid_transition" });
    if (e?.code === "23505") return res.status(409).json({ error: "already_exists" });
    if (e?.code === "23503") return res.status(404).json({ error: "not_found" });
    if (e?.code === "42501") return res.status(403).json({ error: "forbidden" });
    if (e?.code?.startsWith("22")) return res.status(400).json({ error: "invalid_value" });
    sendError(res, next, e);
  }
};
const custodyOnFile = async (client, studentId, schoolId) => (await one(client,
  "SELECT eduos_reunification_custody_order($1,$2) AS found", [studentId, schoolId])).found;
const eligibleAdult = async (client, studentId, adultId) => {
  const eligible = await one(client, "SELECT eduos_release_adult_ok($1,$2) AS ok", [studentId, adultId]);
  if (!eligible?.ok) throw new HttpError(409, "adult_not_eligible");
};
export function registerReunificationHandoffRoutes(app) {
  app.get("/api/reunification/events", requireSession, limiter, wrap(async (client, req) => {
    if (!STAFF.includes(req.actor.role)) throw new HttpError(403, "forbidden");
    if (req.actor.role === "superintendent" && req.query.schoolId) id(req.query.schoolId);
    return rows(client, `SELECT e.id,e.school_id,e.incident_id,e.site_label,e.status,e.opened_at,e.closed_at,
      count(r.id)::int AS record_count,count(r.id) FILTER(WHERE r.status='released')::int AS released_count
      FROM reunification_events e LEFT JOIN reunification_records r ON r.event_id=e.id
      WHERE ($1::uuid IS NULL OR e.school_id=$1) GROUP BY e.id ORDER BY e.opened_at DESC`,
    [req.actor.role === "superintendent" && req.query.schoolId ? req.query.schoolId : req.actor.schoolId]);
  }));
  app.post("/api/reunification/events", requireSession, limiter, requireCsrf, wrap(async (client, req) => {
    if (!LEADS.includes(req.actor.role)) throw new HttpError(403, "forbidden");
    if (!object(req.body) || typeof req.body.siteLabel !== "string" || !req.body.siteLabel.trim() || req.body.siteLabel.trim().length > 120) throw new HttpError(400, "invalid_event");
    const schoolId = req.actor.role === "superintendent" ? id(req.body.schoolId) : req.actor.schoolId;
    const incidentId = req.body.incidentId == null ? null : id(req.body.incidentId);
    const event = await one(client, `INSERT INTO reunification_events(district_id,school_id,incident_id,site_label,status,opened_by)
      VALUES($1,$2,$3,$4,'active',$5) RETURNING id,school_id,incident_id,site_label,status,opened_at`,
    [req.actor.districtId, schoolId, incidentId, req.body.siteLabel.trim(), req.actor.userId]);
    await audit(client, req, "reunification.event.open", "reunification_event", event.id, event.status); return event;
  }));
  app.get("/api/reunification/events/:id", requireSession, limiter, wrap(async (client, req) => {
    const eventId = id(req.params.id), event = await one(client, "SELECT * FROM reunification_events WHERE id=$1", [eventId]);
    if (!event) throw new HttpError(404, "not_found");
    const records = await rows(client, `SELECT r.id,r.student_id,s.display_name,r.status,r.accounted_at,r.verified_at,r.released_at
      FROM reunification_records r LEFT JOIN students s ON s.id=r.student_id WHERE r.event_id=$1 ORDER BY r.accounted_at`, [eventId]);
    return { ...event, records, counts: Object.fromEntries(["accounted", "guardian_verified", "released", "exception", "transferred"].map(s => [s, records.filter(r => r.status === s).length])) };
  }));
  app.get("/api/reunification/events/:id/records", requireSession, limiter, wrap(async (client, req) => {
    if (!STAFF.includes(req.actor.role)) throw new HttpError(403, "forbidden");
    const eventId = id(req.params.id);
    if (!await one(client, "SELECT id FROM reunification_events WHERE id=$1", [eventId])) throw new HttpError(404, "not_found");
    // The name comes through the caller's own student row policies (null where they can't read it).
    return rows(client, `SELECT r.id,r.student_id,s.display_name,r.status,r.accounted_at,r.verified_at,r.released_at
      FROM reunification_records r LEFT JOIN students s ON s.id=r.student_id WHERE r.event_id=$1 ORDER BY r.accounted_at`, [eventId]);
  }));
  app.get("/api/reunification/events/:id/adults", requireSession, limiter, wrap(async (client, req) => {
    const eventId = id(req.params.id), studentId = id(req.query.studentId), event = await one(client, "SELECT school_id FROM reunification_events WHERE id=$1", [eventId]);
    if (!event) throw new HttpError(404, "not_found");
    if (!STAFF.includes(req.actor.role)) throw new HttpError(403, "forbidden");
    return { adults: await rows(client, "SELECT * FROM eduos_reunification_adults($1,$2) ORDER BY name", [studentId, event.school_id]),
      custodyOrderOnFile: await custodyOnFile(client, studentId, event.school_id) };
  }));
  app.post("/api/reunification/events/:id/close", requireSession, limiter, requireCsrf, wrap(async (client, req) => {
    const eventId = id(req.params.id), event = await one(client, "SELECT id FROM reunification_events WHERE id=$1 FOR UPDATE", [eventId]);
    if (!event) throw new HttpError(404, "not_found");
    const row = await one(client, `UPDATE reunification_events SET status='closed',closed_by=$2,closed_at=now()
      WHERE id=$1 RETURNING id,status,closed_at`, [eventId, req.actor.userId]);
    await audit(client, req, "reunification.event.close", "reunification_event", eventId, "closed"); return row;
  }));
  app.post("/api/reunification/events/:id/records", requireSession, limiter, requireCsrf, wrap(async (client, req) => {
    if (!STAFF.includes(req.actor.role) || !object(req.body)) throw new HttpError(403, "forbidden");
    const eventId = id(req.params.id), studentId = id(req.body.studentId);
    const row = await one(client, `INSERT INTO reunification_records(district_id,school_id,event_id,student_id,accounted_by)
      SELECT e.district_id,e.school_id,e.id,s.id,$3 FROM reunification_events e JOIN students s ON s.id=$2
        AND s.district_id=e.district_id AND s.school_id=e.school_id AND s.records_deleted_at IS NULL
      WHERE e.id=$1 RETURNING id,student_id,status,accounted_at`, [eventId, studentId, req.actor.userId]);
    if (!row) throw new HttpError(404, "not_found");
    await audit(client, req, "reunification.record.account", "reunification_record", row.id, row.status); return row;
  }));
  app.post("/api/reunification/records/:id/verify", requireSession, limiter, requireCsrf, wrap(async (client, req) => {
    if (!STAFF.includes(req.actor.role) || !object(req.body) || !METHODS.includes(req.body.verificationMethod) || req.body.idChecked !== true
      || (req.body.custodyAcknowledged !== undefined && typeof req.body.custodyAcknowledged !== "boolean")) throw new HttpError(400, "invalid_verification");
    const recordId = id(req.params.id), adultId = id(req.body.pickupAdultId), current = await one(client,
      "SELECT status FROM reunification_records WHERE id=$1 FOR UPDATE", [recordId]);
    if (!current) throw new HttpError(404, "not_found");
    if (current.status !== "accounted") throw new HttpError(409, "invalid_transition");
    const row = await one(client, `UPDATE reunification_records SET status='guardian_verified',pickup_adult_id=$2,
      verification_method=$3,id_checked=true,custody_acknowledged=$4,
      verified_by=$5,verified_at=now() WHERE id=$1 AND status='accounted' RETURNING id,status,verified_at`,
    [recordId, adultId, req.body.verificationMethod, req.body.custodyAcknowledged === true, req.actor.userId]);
    if (!row) throw new HttpError(404, "not_found");
    await audit(client, req, "reunification.record.verify", "reunification_record", recordId, row.status); return row;
  }));
  app.post("/api/reunification/records/:id/release", requireSession, limiter, requireCsrf, wrap(async (client, req) => {
    if (!STAFF.includes(req.actor.role)) throw new HttpError(403, "forbidden");
    if (!object(req.body) || (req.body.custodyAcknowledged !== undefined && typeof req.body.custodyAcknowledged !== "boolean")) throw new HttpError(400, "invalid_release");
    const recordId = id(req.params.id), current = await one(client, "SELECT student_id,school_id,pickup_adult_id,status FROM reunification_records WHERE id=$1 FOR UPDATE", [recordId]);
    if (!current) throw new HttpError(404, "not_found");
    if (current.status !== "guardian_verified") throw new HttpError(409, "invalid_transition");
    if (await custodyOnFile(client, current.student_id, current.school_id) && req.body?.custodyAcknowledged !== true) throw new HttpError(409, "custody_order_acknowledgement_required");
    await eligibleAdult(client, current.student_id, current.pickup_adult_id);
    const row = await one(client, `UPDATE reunification_records SET status='released',released_by=$2,released_at=now(),
      custody_acknowledged=custody_acknowledged OR $3 WHERE id=$1 AND status='guardian_verified' RETURNING id,status,released_at`,
    [recordId, req.actor.userId, req.body?.custodyAcknowledged === true]);
    if (!row) throw new HttpError(409, "invalid_transition");
    await audit(client, req, "reunification.record.release", "reunification_record", recordId, row.status); return row;
  }));
  for (const [action, status, column] of [["exception", "exception", "exception_note"], ["transfer", "transferred", "transfer_note"]]) {
    app.post(`/api/reunification/records/:id/${action}`, requireSession, limiter, requireCsrf, wrap(async (client, req) => {
      if (!STAFF.includes(req.actor.role)) throw new HttpError(403, "forbidden");
      const recordId = id(req.params.id), note = req.body?.note;
      if (typeof note !== "string" || !note.trim() || note.trim().length > 500) throw new HttpError(400, "invalid_note");
      const current = await one(client, "SELECT status FROM reunification_records WHERE id=$1 FOR UPDATE", [recordId]);
      if (!current) throw new HttpError(404, "not_found");
      if (!["accounted", "guardian_verified"].includes(current.status)) throw new HttpError(409, "invalid_transition");
      const row = await one(client, `UPDATE reunification_records SET status=$2,${column}=$3
        WHERE id=$1 AND status IN ('accounted','guardian_verified') RETURNING id,status,updated_at`, [recordId, status, note.trim()]);
      if (!row) throw new HttpError(409, "invalid_transition");
      await audit(client, req, `reunification.record.${action}`, "reunification_record", recordId, status); return row;
    }));
  }
  app.get("/api/transport/handoffs", requireSession, limiter, wrap(async (client, req) => {
    if (![...STAFF, "driver"].includes(req.actor.role)) throw new HttpError(403, "forbidden");
    if (!req.query.runId) throw new HttpError(400, "run_id_required");
    return rows(client, `SELECT h.id,h.run_id,h.student_id,s.display_name,h.status,h.boarded_at,h.released_at,h.returned_at
      FROM transport_handoffs h LEFT JOIN students s ON s.id=h.student_id WHERE h.run_id=$1 ORDER BY h.boarded_at`, [id(req.query.runId)]);
  }));
  app.get("/api/transport/handoffs/:id/adults", requireSession, limiter, wrap(async (client, req) => {
    if (req.actor.role !== "driver") throw new HttpError(403, "forbidden");
    const handoff = await one(client, "SELECT id,run_id,student_id,school_id FROM transport_handoffs WHERE id=$1", [id(req.params.id)]);
    if (!handoff) throw new HttpError(404, "not_found");
    const access = await one(client, "SELECT eduos_reunification_driver($1) AS ok", [handoff.run_id]);
    if (!access?.ok) throw new HttpError(404, "not_found");
    return {
      adults: await rows(client, "SELECT * FROM eduos_transport_handoff_adults($1,$2) ORDER BY name", [handoff.run_id, handoff.student_id]),
      custodyOrderOnFile: await custodyOnFile(client, handoff.student_id, handoff.school_id)
    };
  }));
  app.get("/api/transport/handoffs/family", requireSession, limiter, wrap(async (client, req) => {
    if (req.actor.role !== "parent") throw new HttpError(403, "forbidden");
    return rows(client, `SELECT id,run_id,student_id,status,boarded_at,released_at,returned_at FROM transport_handoffs h
      WHERE eduos_pickup_family(student_id) AND service_date=eduos_school_today(school_id) ORDER BY boarded_at`);
  }));
  app.post("/api/transport/handoffs", requireSession, limiter, requireCsrf, wrap(async (client, req) => {
    if (!STAFF.includes(req.actor.role) || !object(req.body)) throw new HttpError(403, "forbidden");
    const runId = id(req.body.runId), studentId = id(req.body.studentId), at = timestamp(req.body.boardedAt);
    const row = await one(client, `INSERT INTO transport_handoffs(district_id,school_id,run_id,route_id,service_date,student_id,school_staff_id,driver_user_id,boarded_at)
      SELECT r.district_id,r.school_id,r.id,r.route_id,r.service_date,$2,$3,r.driver_user_id,coalesce($4::timestamptz,now())
      FROM transport_runs r WHERE r.id=$1 RETURNING id,run_id,student_id,status,boarded_at`, [runId, studentId, req.actor.userId, at]);
    if (!row) throw new HttpError(404, "not_found");
    await audit(client, req, "transport.handoff.board", "transport_handoff", row.id, row.status); return row;
  }));
  app.post("/api/transport/handoffs/:id/release", requireSession, limiter, requireCsrf, wrap(async (client, req) => {
    if (req.actor.role !== "driver") throw new HttpError(403, "forbidden");
    if (!object(req.body) || !METHODS.includes(req.body.verificationMethod) || req.body.idChecked !== true
      || (req.body.custodyAcknowledged !== undefined && typeof req.body.custodyAcknowledged !== "boolean")) throw new HttpError(400, "invalid_release");
    const handoffId = id(req.params.id), adultId = id(req.body.pickupAdultId), at = timestamp(req.body.releasedAt);
    // Terminal rows are not updatable (RLS), so read the status first to answer 409; the UPDATE below re-checks it under its row lock.
    const current = await one(client, "SELECT student_id,school_id,status FROM transport_handoffs WHERE id=$1", [handoffId]);
    if (!current) throw new HttpError(404, "not_found");
    if (current.status !== "boarded") throw new HttpError(409, "invalid_transition");
    if (await custodyOnFile(client, current.student_id, current.school_id) && req.body.custodyAcknowledged !== true) throw new HttpError(409, "custody_order_acknowledgement_required");
    await eligibleAdult(client, current.student_id, adultId);
    const row = await one(client, `UPDATE transport_handoffs SET status='released_to_guardian',pickup_adult_id=$2,
      verification_method=$3,id_checked=true,
      custody_acknowledged=$4,released_at=coalesce($5::timestamptz,now()) WHERE id=$1 AND status='boarded'
      RETURNING id,status,released_at`, [handoffId, adultId, req.body.verificationMethod, req.body.custodyAcknowledged === true, at]);
    if (!row) throw new HttpError(409, "invalid_transition");
    await audit(client, req, "transport.handoff.release", "transport_handoff", handoffId, row.status); return row;
  }));
  app.post("/api/transport/handoffs/:id/return", requireSession, limiter, requireCsrf, wrap(async (client, req) => {
    if (!STAFF.includes(req.actor.role)) throw new HttpError(403, "forbidden");
    const handoffId = id(req.params.id), at = timestamp(req.body?.returnedAt), note = req.body?.note;
    if (note !== undefined && (typeof note !== "string" || note.trim().length > 500)) throw new HttpError(400, "invalid_note");
    const current = await one(client, "SELECT status FROM transport_handoffs WHERE id=$1", [handoffId]);
    if (!current) throw new HttpError(404, "not_found");
    if (current.status !== "boarded") throw new HttpError(409, "invalid_transition");
    const row = await one(client, `UPDATE transport_handoffs SET status='returned_to_school',returned_at=coalesce($3::timestamptz,now()),
      received_by_staff_id=$2,return_note=$4 WHERE id=$1 AND status='boarded' RETURNING id,status,returned_at`,
    [handoffId, req.actor.userId, at, note?.trim() || null]);
    if (!row) throw new HttpError(409, "invalid_transition");
    await audit(client, req, "transport.handoff.return", "transport_handoff", handoffId, row.status); return row;
  }));
}
