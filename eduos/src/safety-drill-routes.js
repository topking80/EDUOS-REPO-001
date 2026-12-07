// SAFE-10 slice 1: drill scheduling and completion evidence (db/266).
//
// A school's leaders (principal, vice principal; the superintendent for any school
// of the district) schedule a drill, cancel it, or complete it by naming the closed
// drill incident that was run. Only leaders can read the schedule, so an unannounced
// drill stays unannounced. The report counts completed drills from the incidents
// themselves: counts and dates, never a compliance verdict.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { requirePermission } from "./policy.js";
import { withTenantTransaction } from "./db.js";
import { config } from "./config.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";
import { INCIDENT_KINDS } from "./safety-model.js";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = s => typeof s === "string" && DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const COLS = `d.id,d.school_id AS "schoolId",d.kind,d.scheduled_for::text AS "scheduledFor",d.status,d.incident_id AS "incidentId",d.created_at AS "createdAt",d.ended_at AS "endedAt"`;

export function registerSafetyDrillRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: config.safetyRateLimit, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `safety-drills:${req.actor?.userId}` });
  const scope = a => a.role === "superintendent" ? [null] : [a.schoolId]; // null: every school in the district (row security limits it to the district)
  const refused = (e, res, next) => e?.code === "23514" ? res.status(409).json({ error: "drill_change_refused" }) : sendError(res, next, e);

  app.post("/api/safety/drills", requireSession, limiter, requireCsrf, requirePermission("safety", "lead"), async (req, res, next) => {
    const a = req.actor, { kind, scheduledFor, schoolId: bodySchool } = req.body || {};
    const schoolId = a.role === "superintendent" ? bodySchool : a.schoolId;
    if (!INCIDENT_KINDS.includes(kind) || !validDate(scheduledFor) || !validId(schoolId) || Object.keys(req.body).some(k => !["kind", "scheduledFor", ...(a.role === "superintendent" ? ["schoolId"] : [])].includes(k)))
      return res.status(400).json({ error: "invalid_drill", kinds: INCIDENT_KINDS });
    try {
      const out = await withTenantTransaction(a, async client => {
        if (!(await one(client, "SELECT 1 AS ok FROM schools WHERE id=$1 AND district_id=$2", [schoolId, a.districtId]))) throw new HttpError(404, "school_not_found");
        const d = await one(client, `INSERT INTO safety_drill_schedules(district_id,school_id,kind,scheduled_for) VALUES($1,$2,$3,$4)
            RETURNING id,school_id AS "schoolId",kind,scheduled_for::text AS "scheduledFor",status`, [a.districtId, schoolId, kind, scheduledFor]);
        await audit(client, req, "schedule", "safety_drill", d.id, `kind=${kind}`);
        return d;
      });
      res.status(201).json({ data: out });
    } catch (e) { refused(e, res, next); }
  });

  app.get("/api/safety/drills", requireSession, limiter, requirePermission("safety", "lead"), async (req, res, next) => {
    const a = req.actor, { status } = req.query;
    if (status !== undefined && !["scheduled", "completed", "cancelled"].includes(status)) return res.status(400).json({ error: "invalid_status" });
    try {
      const data = await withTenantTransaction(a, async client => {
        // shortcut: newest 200 only, no paging; add a `before` cursor when a district nears it.
        const list = await rows(client, `SELECT ${COLS} FROM safety_drill_schedules d WHERE ($1::uuid IS NULL OR d.school_id=$1) AND ($2::text IS NULL OR d.status=$2)
            ORDER BY d.scheduled_for DESC, d.id LIMIT 200`, [scope(a)[0], status ?? null]);
        await audit(client, req, "read", "safety_drill", null, `count=${list.length}`);
        return list;
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  const end = (action, body) => async (req, res, next) => {
    const a = req.actor, incidentId = req.body?.incidentId;
    if (!validId(req.params.id) || (action === "complete" ? !validId(incidentId) || Object.keys(req.body).length !== 1 : req.body && Object.keys(req.body).length))
      return res.status(400).json({ error: "invalid_drill" });
    try {
      const out = await withTenantTransaction(a, async client => {
        const d = await one(client, "SELECT id,school_id FROM safety_drill_schedules WHERE id=$1 AND status='scheduled' AND ($2::uuid IS NULL OR school_id=$2) FOR UPDATE", [req.params.id, scope(a)[0]]);
        if (!d) throw new HttpError(404, "drill_not_found");
        if (action === "complete") {
          const used = await one(client, "SELECT 1 AS ok FROM safety_drill_schedules WHERE incident_id=$1", [incidentId]);
          if (used) throw new HttpError(409, "incident_already_used");
        }
        await client.query("UPDATE safety_drill_schedules SET status=$2,incident_id=$3 WHERE id=$1", [d.id, body, action === "complete" ? incidentId : null]);
        await audit(client, req, action, "safety_drill", d.id, action === "complete" ? `incident=${incidentId}` : undefined);
        return { id: d.id, status: body };
      });
      res.json({ data: out });
    } catch (e) { refused(e, res, next); }
  };
  app.post("/api/safety/drills/:id/cancel", requireSession, limiter, requireCsrf, requirePermission("safety", "lead"), end("cancel", "cancelled"));
  app.post("/api/safety/drills/:id/complete", requireSession, limiter, requireCsrf, requirePermission("safety", "lead"), end("complete", "completed"));

  // Completed drills per school and kind in a date range (the school's own dates),
  // plus scheduled drills that are overdue. Counts and dates only.
  app.get("/api/safety/drills/report", requireSession, limiter, requirePermission("safety", "lead"), async (req, res, next) => {
    const a = req.actor, { from, to } = req.query;
    if (!validDate(from) || !validDate(to) || from > to || Date.parse(to) - Date.parse(from) > 400 * 864e5) return res.status(400).json({ error: "invalid_range" });
    try {
      const data = await withTenantTransaction(a, async client => {
        const done = await rows(client, `SELECT i.school_id AS "schoolId",sc.name AS "schoolName",i.kind,count(*)::int AS completed,max((i.closed_at AT TIME ZONE coalesce(sc.timezone,'UTC'))::date)::text AS "lastOn"
            FROM safety_incidents i JOIN schools sc ON sc.id=i.school_id
           WHERE i.is_drill AND i.status='closed' AND ($1::uuid IS NULL OR i.school_id=$1)
             AND (i.closed_at AT TIME ZONE coalesce(sc.timezone,'UTC'))::date BETWEEN $2 AND $3
           GROUP BY i.school_id,sc.name,i.kind ORDER BY sc.name,i.kind`, [scope(a)[0], from, to]);
        const overdue = await rows(client, `SELECT d.school_id AS "schoolId",d.kind,count(*)::int AS overdue FROM safety_drill_schedules d JOIN schools sc ON sc.id=d.school_id
           WHERE d.status='scheduled' AND ($1::uuid IS NULL OR d.school_id=$1) AND d.scheduled_for < eduos_school_today(d.school_id)
           GROUP BY d.school_id,d.kind`, [scope(a)[0]]);
        await audit(client, req, "read", "safety_drill_report", null, `rows=${done.length}`);
        return { from, to, completed: done, overdue };
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });
}
