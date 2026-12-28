// OPS-11 slice 5a: volunteers (owner decisions, 6 December). A volunteer is a
// school account (role "volunteer", created like any school account) that is
// closed to everything until the school's principal or vice principal (or the
// superintendent) certifies them with an expiry and assigns them to an
// activity. Slice 5b gives them their limited view. db/259 holds the same rules.
//
//   GET  /api/volunteers?schoolId=                    the school's certified volunteers (leads)
//   POST /api/volunteers/certifications               {userId, expiresOn: YYYY-MM-DD, adultIdSeen: true, schoolId?}  (leads; they saw photo ID showing an adult, db/425)
//   POST /api/volunteers/certifications/:id/end       (leads)
//   GET  /api/activities/:id/volunteers               the activity's volunteers (leads and the activity's staff)
//   POST /api/activities/:id/volunteers               {userId}  (leads; the volunteer needs a live certification with the ID check)
//   POST /api/activities/volunteers/:id/end           (leads)
//   GET  /api/volunteers/my-activities                (the volunteer: their own assignments)
//   GET  /api/activities/:id/volunteer-roster         (the assigned, certified volunteer: names, grade levels, forms on file; each read is logged)
//   PUT  /api/activities/:id/volunteer-roll          {marks: [{studentId, status}]}  (the assigned volunteer; today's roll)
//   POST /api/activities/:id/volunteer-drop-offs     {studentIds}  (the assigned volunteer; today)
//   GET  /api/volunteers/access-log?schoolId=         (leads: who read which activity's roster, when)
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";

const lead = a => a.role === "superintendent" || (a.role === "principal" && Boolean(a.schoolId));
const date = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
// The caller's school; the superintendent names one.
const schoolOf = (a, id) => a.role === "superintendent" ? id : a.schoolId;

export function registerVolunteerRoutes(app) {
  // Per account, after requireSession (test/limiter-order.test.js).
  const limit = rateLimit({ windowMs: 60000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `volunteers:${req.actor?.userId}` });
  const refused = (res, next, e) => {
    if (e?.code === "23514" || e?.code === "23503") return res.status(409).json({ error: "volunteer_refused" });
    if (e?.code === "23505") return res.status(409).json({ error: "volunteer_exists" });
    sendError(res, next, e);
  };

  app.get("/api/volunteers", requireSession, async (req, res, next) => {
    const a = req.actor, school = schoolOf(a, req.query.schoolId);
    if (!lead(a)) return res.status(403).json({ error: "volunteers_forbidden" });
    if (!validId(school) || (a.role !== "superintendent" && req.query.schoolId !== undefined)) return res.status(400).json({ error: "invalid_volunteer_query" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const list = await rows(c, `SELECT v.id, v.user_id, u.display_name AS name, to_char(v.expires_on,'YYYY-MM-DD') AS expires_on,
            v.expires_on < eduos_school_today(v.school_id) AS expired, v.adult_id_seen
          FROM volunteer_certifications v JOIN users u ON u.id=v.user_id
          WHERE v.school_id=$1 AND v.district_id=$2 AND v.ended_at IS NULL ORDER BY u.display_name LIMIT 500`, [school, a.districtId]);
        await audit(c, req, "read", "volunteer_certifications", school, `count=${list.length}`);
        return list.map(v => ({ id: v.id, userId: v.user_id, name: v.name, expiresOn: v.expires_on, expired: v.expired, adultIdSeen: v.adult_id_seen }));
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/volunteers/certifications", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {}, school = schoolOf(a, b.schoolId);
    if (!lead(a)) return res.status(403).json({ error: "volunteer_forbidden" });
    // Only the yes that a coordinator saw photo ID showing an adult is kept: no birth date, age or ID details (owner, 28 December).
    if (!validId(b.userId) || !date(b.expiresOn) || b.adultIdSeen !== true || !validId(school) || Object.keys(b).length !== (b.schoolId === undefined ? 3 : 4)
      || (a.role !== "superintendent" && b.schoolId !== undefined)) return res.status(400).json({ error: "invalid_certification" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const v = await one(c, `INSERT INTO volunteer_certifications(district_id,school_id,user_id,expires_on,certified_by,adult_id_seen)
          VALUES($1,$2,$3,$4::date,$5,true) RETURNING id`, [a.districtId, school, b.userId, b.expiresOn, a.userId]);
        await audit(c, req, "certify", "volunteer_certifications", v.id, `school=${school}`);
        return { id: v.id };
      });
      res.status(201).json({ data });
    } catch (e) { refused(res, next, e); }
  });

  app.post("/api/volunteers/certifications/:id/end", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor;
    if (!validId(req.params.id) || Object.keys(req.body || {}).length) return res.status(400).json({ error: "invalid_certification" });
    if (!lead(a)) return res.status(403).json({ error: "volunteer_forbidden" });
    try {
      const done = await withTenantTransaction(a, async c => {
        // Another school's row is not visible to a principal, so it ends nothing.
        const v = await one(c, "UPDATE volunteer_certifications SET ended_at=now() WHERE id=$1 AND ended_at IS NULL RETURNING id", [req.params.id]);
        if (v) await audit(c, req, "end", "volunteer_certifications", v.id, "ended");
        return v;
      });
      if (!done) return res.status(404).json({ error: "certification_not_found" });
      res.json({ data: { id: done.id } });
    } catch (e) { sendError(res, next, e); }
  });

  // The activity, if the caller's school (or district) has it.
  const find = async (c, a, id) => {
    const act = await one(c, `SELECT id, school_id FROM school_activities WHERE id=$1 AND district_id=$2 AND ($3::uuid IS NULL OR school_id=$3)`,
      [id, a.districtId, ["superintendent", "it_admin"].includes(a.role) ? null : a.schoolId]);
    if (!act) throw new HttpError(404, "activity_not_found");
    return act;
  };

  app.get("/api/activities/:id/volunteers", requireSession, async (req, res, next) => {
    const a = req.actor;
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_activity_id" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const act = await find(c, a, req.params.id);
        const staff = a.role === "teacher" && (await one(c, "SELECT eduos_is_activity_staff($1) AS ok", [act.id]))?.ok;
        if (!lead(a) && !staff) throw new HttpError(403, "volunteers_forbidden");
        const list = await rows(c, `SELECT v.id, v.user_id, u.display_name AS name FROM activity_volunteers v JOIN users u ON u.id=v.user_id
          WHERE v.activity_id=$1 AND v.ended_at IS NULL ORDER BY u.display_name LIMIT 200`, [act.id]);
        await audit(c, req, "read", "activity_volunteers", act.id, `count=${list.length}`);
        return list.map(v => ({ id: v.id, userId: v.user_id, name: v.name }));
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/activities/:id/volunteers", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!validId(req.params.id) || !validId(b.userId) || Object.keys(b).length !== 1) return res.status(400).json({ error: "invalid_volunteer" });
    if (!lead(a)) return res.status(403).json({ error: "volunteer_forbidden" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const act = await find(c, a, req.params.id);
        const v = await one(c, `INSERT INTO activity_volunteers(district_id,school_id,activity_id,user_id,assigned_by) VALUES($1,$2,$3,$4,$5) RETURNING id`,
          [a.districtId, act.school_id, act.id, b.userId, a.userId]);
        await audit(c, req, "assign", "activity_volunteers", v.id, `activity=${act.id}`);
        return { id: v.id };
      });
      res.status(201).json({ data });
    } catch (e) { refused(res, next, e); }
  });

  app.post("/api/activities/volunteers/:id/end", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor;
    if (!validId(req.params.id) || Object.keys(req.body || {}).length) return res.status(400).json({ error: "invalid_volunteer" });
    if (!lead(a)) return res.status(403).json({ error: "volunteer_forbidden" });
    try {
      const done = await withTenantTransaction(a, async c => {
        const v = await one(c, "UPDATE activity_volunteers SET ended_at=now() WHERE id=$1 AND ended_at IS NULL RETURNING id", [req.params.id]);
        if (v) await audit(c, req, "end", "activity_volunteers", v.id, "ended");
        return v;
      });
      if (!done) return res.status(404).json({ error: "assignment_not_found" });
      res.json({ data: { id: done.id } });
    } catch (e) { sendError(res, next, e); }
  });

  app.get("/api/volunteers/my-activities", requireSession, async (req, res, next) => {
    const a = req.actor;
    if (a.role !== "volunteer") return res.status(403).json({ error: "volunteers_only" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const list = await rows(c, "SELECT * FROM eduos_volunteer_activities()");
        await audit(c, req, "read", "volunteer_activities", a.userId, `count=${list.length}`);
        return list.map(l => ({ activityId: l.activity_id, title: l.title, kind: l.kind, meetsToday: l.meets_today }));
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.get("/api/activities/:id/volunteer-roster", requireSession, async (req, res, next) => {
    const a = req.actor;
    if (a.role !== "volunteer") return res.status(403).json({ error: "volunteers_only" });
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_activity_id" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const list = await rows(c, "SELECT * FROM eduos_volunteer_roster($1)", [req.params.id]);
        await audit(c, req, "read", "volunteer_roster", req.params.id, `count=${list.length}`);
        return list.map(l => ({ studentId: l.student_id, name: l.name, ...(l.grade_level && { gradeLevel: l.grade_level }),
          enrollment: l.enrollment, physicalOnFile: l.physical_on_file, slips: { total: l.slips_total, granted: l.slips_granted } }));
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { if (e?.code === "42501") return res.status(404).json({ error: "activity_not_found" }); sendError(res, next, e); }
  });

  app.get("/api/volunteers/access-log", requireSession, async (req, res, next) => {
    const a = req.actor, school = schoolOf(a, req.query.schoolId);
    if (!lead(a)) return res.status(403).json({ error: "volunteers_forbidden" });
    if (!validId(school) || (a.role !== "superintendent" && req.query.schoolId !== undefined)) return res.status(400).json({ error: "invalid_volunteer_query" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const list = await rows(c, `SELECT e.actor_user_id, u.display_name AS name, e.resource_id, e.occurred_at, e.detail
          FROM audit_events e JOIN school_activities x ON x.id::text=e.resource_id AND x.district_id=e.district_id JOIN users u ON u.id=e.actor_user_id
          WHERE e.district_id=$2 AND x.school_id=$1 AND e.actor_role='volunteer' AND e.resource_type='volunteer_roster' AND e.outcome='success'
          ORDER BY e.occurred_at DESC LIMIT 200`, [school, a.districtId]);
        await audit(c, req, "read", "volunteer_access_log", school, `count=${list.length}`);
        return list.map(l => ({ userId: l.actor_user_id, name: l.name, activityId: l.resource_id, at: l.occurred_at, detail: l.detail }));
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  // Writes go through db/261's definers; the volunteer reads and writes no roll table directly.
  const volunteerWrite = (action, work) => async (req, res, next) => {
    const a = req.actor;
    if (a.role !== "volunteer") return res.status(403).json({ error: "volunteers_only" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const n = await work(c, req.body);
        await audit(c, req, action, "volunteer_activity", req.params.id, `count=${n}`);
        return { recorded: n };
      });
      res.status(201).json({ data });
    } catch (e) {
      if (e?.code === "42501") return res.status(404).json({ error: "activity_not_found" });
      if (e?.code === "23514") return res.status(409).json({ error: "child_not_on_activity_today" });
      if (e?.code === "23505") return res.status(409).json({ error: "already_recorded" });
      sendError(res, next, e);
    }
  };
  const STATUSES = ["present", "late", "excused", "absent"];
  app.put("/api/activities/:id/volunteer-roll", requireSession, limit, requireCsrf, (req, res, next) => {
    const marks = req.body?.marks;
    if (!validId(req.params.id) || Object.keys(req.body || {}).length !== 1 || !Array.isArray(marks) || marks.length < 1 || marks.length > 200
      || !marks.every(m => m && typeof m === "object" && Object.keys(m).length === 2 && validId(m.studentId) && STATUSES.includes(m.status))
      || new Set(marks.map(m => m.studentId)).size !== marks.length) return res.status(400).json({ error: "invalid_roll" });
    return volunteerWrite("mark", async c => { for (const m of marks) await c.query("SELECT eduos_volunteer_mark($1,$2,$3)", [req.params.id, m.studentId, m.status]); return marks.length; })(req, res, next);
  });
  app.post("/api/activities/:id/volunteer-drop-offs", requireSession, limit, requireCsrf, (req, res, next) => {
    const ids = req.body?.studentIds;
    if (!validId(req.params.id) || Object.keys(req.body || {}).length !== 1 || !Array.isArray(ids) || ids.length < 1 || ids.length > 10 || new Set(ids).size !== ids.length || !ids.every(validId))
      return res.status(400).json({ error: "invalid_drop_off" });
    return volunteerWrite("drop_off", async c => { for (const id of ids) await c.query("SELECT eduos_volunteer_drop_off($1,$2)", [req.params.id, id]); return ids.length; })(req, res, next);
  });
}
