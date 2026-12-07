// OPS-11 slice 4: drop-off and pick-up records for a program or a field trip
// (owner decisions, 6 December). The activity's staff, or the school's principal
// or vice principal (or the superintendent), record a child's drop-off, and
// release a child to an adult at pick-up. A release runs the school's own
// checks (src/pickup-routes.js, src/safety-model.js): the pass, the approved
// adult, a do-not-release flag, a custody order and a photo-ID check, and it is
// written to the school's pick-up log; the program record points at it, so
// there is one list of who may collect a child. db/256 holds the same rules.
//
//   GET  /api/activities/:id/movements   today's drop-offs and pick-ups for this activity
//   POST /api/activities/:id/drop-offs   {studentIds: [..]}  (children on the activity today)
//   POST /api/activities/:id/pickups     {code, studentIds, idChecked: true, custodyAcknowledged?}  (children marked present or late today)
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { enqueueNotifications } from "./notify.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";
import { releaseDecision } from "./safety-model.js";
import { lookup, liveIncident, leadsOf, guardiansOf } from "./pickup-routes.js";
import { rollable } from "./day-roll-routes.js";

const ids = v => Array.isArray(v) && v.length >= 1 && v.length <= 10 && new Set(v).size === v.length && v.every(validId);

export function registerActivityMovementRoutes(app) {
  // Per account, after requireSession (test/limiter-order.test.js).
  const limit = rateLimit({ windowMs: 60000, limit: 120, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `movements:${req.actor?.userId}` });

  app.get("/api/activities/:id/movements", requireSession, async (req, res, next) => {
    const a = req.actor;
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_activity_id" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const act = await rollable(c, a, req.params.id);
        const list = await rows(c, `SELECT m.student_id, s.display_name AS name, m.kind, m.recorded_at FROM activity_movements m
          JOIN students s ON s.id=m.student_id AND s.district_id=m.district_id
          WHERE m.activity_id=$1 AND m.movement_date=$2::date ORDER BY m.recorded_at LIMIT 1000`, [act.id, act.today]);
        await audit(c, req, "read", "activity_movements", act.id, `count=${list.length}`);
        return { date: act.today, movements: list.map(m => ({ studentId: m.student_id, name: m.name, kind: m.kind, at: m.recorded_at })) };
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/activities/:id/drop-offs", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, studentIds = req.body?.studentIds;
    if (!validId(req.params.id) || Object.keys(req.body || {}).length !== 1 || !ids(studentIds)) return res.status(400).json({ error: "invalid_drop_off" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const act = await rollable(c, a, req.params.id);
        for (const sid of studentIds) await c.query(`INSERT INTO activity_movements(district_id,school_id,activity_id,movement_date,student_id,kind,recorded_by)
          VALUES($1,$2,$3,$4::date,$5,'drop_off',$6)`, [a.districtId, act.school_id, act.id, act.today, sid, a.userId]);
        await audit(c, req, "drop_off", "activity_movements", act.id, `date=${act.today};count=${studentIds.length}`);
        return { date: act.today, recorded: studentIds.length };
      });
      res.status(201).json({ data });
    } catch (e) { refused(res, next, e); }
  });

  app.post("/api/activities/:id/pickups", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, { code, studentIds, idChecked, custodyAcknowledged = false } = req.body || {};
    if (!validId(req.params.id) || typeof code !== "string" || code.length > 64 || !ids(studentIds) || typeof custodyAcknowledged !== "boolean"
      || Object.keys(req.body || {}).some(k => !["code", "studentIds", "idChecked", "custodyAcknowledged"].includes(k))) return res.status(400).json({ error: "invalid_pickup" });
    if (idChecked !== true) return res.status(400).json({ error: "photo_id_check_required" });
    try {
      const out = await withTenantTransaction(a, async c => {
        const act = await rollable(c, a, req.params.id);
        const found = await lookup(c, code);
        if (!found) throw new HttpError(404, "unknown_pass");
        const incident = await liveIncident(c, act.school_id);
        const released = [];
        for (const sid of studentIds) {
          const row = found.find(r => r.student_id === sid);
          if (!row) throw new HttpError(403, "adult_not_authorized_for_student");
          // The child must be at this activity today, marked present or late on its roll.
          if (!(await one(c, `SELECT 1 AS ok FROM activity_day_roll WHERE activity_id=$1 AND roll_date=$2::date AND student_id=$3 AND status IN ('present','late')`, [act.id, act.today, sid])))
            throw new HttpError(409, "child_not_present_at_activity");
          const d = releaseDecision(row, { incidentStatus: incident?.status });
          if (!d.ok) {
            if (!d.blocked) throw new HttpError(409, d.reason);
            // A do-not-release flag: log it and tell the office, as the pick-up desk does, then refuse.
            await c.query(`INSERT INTO pickup_events(district_id,school_id,student_id,adult_id,tag_id,event,reason,recorded_by,service_date)
              VALUES($1,$2,$3,$4,$5,'blocked',$6,$7,$8::date)`, [a.districtId, act.school_id, sid, row.adult_id, row.tag_id, d.reason, a.userId, act.today]);
            await enqueueNotifications(c, { districtId: a.districtId, schoolId: act.school_id, recipients: await leadsOf(c), kind: "pickup",
              title: "Pick-up blocked: do-not-release flag", body: "A pass was presented at a program pick-up. Go to the pick-up point now.", refType: "pickup_tag", refId: row.tag_id });
            return { blocked: true };
          }
          if (d.custodyOrder && custodyAcknowledged !== true) throw new HttpError(409, "custody_order_acknowledgement_required");
          const ev = await one(c, `INSERT INTO pickup_events(district_id,school_id,student_id,adult_id,tag_id,event,id_checked,incident_id,reason,recorded_by,service_date)
            VALUES($1,$2,$3,$4,$5,'released',true,$6,$7,$8,$9::date) RETURNING id`, [a.districtId, act.school_id, sid, row.adult_id, row.tag_id,
            incident?.status === "reunification" ? incident.id : null, d.custodyOrder ? "custody order acknowledged" : null, a.userId, act.today]);
          await c.query(`INSERT INTO activity_movements(district_id,school_id,activity_id,movement_date,student_id,kind,pickup_event_id,recorded_by)
            VALUES($1,$2,$3,$4::date,$5,'pick_up',$6,$7)`, [a.districtId, act.school_id, act.id, act.today, sid, ev.id, a.userId]);
          await audit(c, req, "pick_up", "activity_movements", act.id, `tag=${row.tag_id};custody=${d.custodyOrder}`);
          // Neutral: names, times and the adult stay in EduOS.
          await enqueueNotifications(c, { districtId: a.districtId, schoolId: act.school_id, recipients: await guardiansOf(c, sid), kind: "pickup",
            title: "A pick-up was recorded. Open EduOS for details.", refType: "pickup_event", refId: ev.id });
          released.push(sid);
        }
        return { released: released.length };
      });
      if (out.blocked) return res.status(409).json({ error: "release_blocked" });
      res.status(201).json({ data: out });
    } catch (e) { refused(res, next, e); }
  });
}

function refused(res, next, e) {
  // db/256's guards (not today, not on the activity, not marked present) and a repeat.
  if (e?.code === "23514" || e?.code === "23503") return res.status(409).json({ error: "child_not_on_activity_today" });
  if (e?.code === "23505") return res.status(409).json({ error: "already_recorded" });
  sendError(res, next, e);
}
