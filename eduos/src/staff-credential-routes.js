// OPS-04: staff credentials and certification expiry (db/263). The people who
// review a staff account (the district, or the principal for their school's
// staff; never for oneself) record, renew and end credentials of a fixed kind
// with an expiry date; each staff member reads their own. No licence numbers or
// documents are kept. A status of valid, expiring (within 60 days) or expired is
// worked out on read, on the school's own date.
//
//   POST /api/staff-credentials                {userId, kind, expiresOn: YYYY-MM-DD}   (leads)
//   GET  /api/staff-credentials?userId=&within=N   leads: the school's staff (within = days, default every live one); a staff member: their own
//   POST /api/staff-credentials/:id/renew      {expiresOn}  (leads; ends this one and records the next)
//   POST /api/staff-credentials/:id/end        (leads)
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";

const KINDS = ["teaching_license", "background_check", "first_aid_cpr", "commercial_driver_license", "nursing_license", "food_handler", "mandated_reporter_training", "safety_training"];
const lead = a => ["superintendent", "it_admin"].includes(a.role) || (a.role === "principal" && Boolean(a.schoolId));
const FAMILY = ["parent", "pupil", "volunteer"];
const date = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
const SOON_DAYS = 60;

export function registerStaffCredentialRoutes(app) {
  // Per account, after requireSession (test/limiter-order.test.js).
  const limit = rateLimit({ windowMs: 60000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `credentials:${req.actor?.userId}` });
  const refused = (res, next, e) => {
    if (e?.code === "23514" || e?.code === "23503") return res.status(409).json({ error: "credential_refused" });
    if (e?.code === "23505") return res.status(409).json({ error: "credential_exists" });
    sendError(res, next, e);
  };

  app.post("/api/staff-credentials", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!lead(a)) return res.status(403).json({ error: "credentials_forbidden" });
    if (Object.keys(b).length !== 3 || !validId(b.userId) || !KINDS.includes(b.kind) || !date(b.expiresOn)) return res.status(400).json({ error: "invalid_credential" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const made = await one(c, "INSERT INTO staff_credentials(district_id,user_id,kind,expires_on,recorded_by) VALUES($1,$2,$3,$4::date,$5) RETURNING id", [a.districtId, b.userId, b.kind, b.expiresOn, a.userId]);
        await audit(c, req, "record", "staff_credential", made.id, `kind=${b.kind}`);
        return { id: made.id };
      });
      res.status(201).json({ data });
    } catch (e) { refused(res, next, e); }
  });

  app.get("/api/staff-credentials", requireSession, async (req, res, next) => {
    const a = req.actor, { userId, within } = req.query;
    if (FAMILY.includes(a.role)) return res.status(403).json({ error: "credentials_forbidden" });
    const days = within === undefined ? null : Number(within);
    if (Object.keys(req.query).some(k => !["userId", "within"].includes(k)) || (userId !== undefined && !validId(userId))
      || (days !== null && !(Number.isInteger(days) && days >= 0 && days <= 3660))) return res.status(400).json({ error: "invalid_credential_query" });
    if (!lead(a) && userId !== undefined && userId !== a.userId) return res.status(403).json({ error: "credentials_forbidden" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const mine = !lead(a);
        const list = await rows(c, `SELECT x.id, x.user_id, u.display_name AS name, x.kind, to_char(x.expires_on,'YYYY-MM-DD') AS expires_on,
            (x.expires_on - coalesce(eduos_school_today(x.school_id), current_date)) AS days_left
          FROM staff_credentials x JOIN users u ON u.id = x.user_id
          WHERE x.district_id=$1 AND x.ended_at IS NULL AND ($2::uuid IS NULL OR x.user_id=$2) AND ($3::uuid IS NULL OR x.user_id=$3)
            AND ($4::int IS NULL OR (x.expires_on - coalesce(eduos_school_today(x.school_id), current_date)) <= $4)
          ORDER BY x.expires_on, u.display_name LIMIT 500`, [a.districtId, userId ?? null, mine ? a.userId : null, days]);
        await audit(c, req, "read", "staff_credential", null, `count=${list.length}`);
        return list.map(x => ({ id: x.id, userId: x.user_id, name: x.name, kind: x.kind, expiresOn: x.expires_on, daysLeft: x.days_left,
          status: x.days_left < 0 ? "expired" : x.days_left <= SOON_DAYS ? "expiring" : "valid" }));
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/staff-credentials/:id/renew", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!lead(a)) return res.status(403).json({ error: "credentials_forbidden" });
    if (!validId(req.params.id) || Object.keys(b).length !== 1 || !date(b.expiresOn)) return res.status(400).json({ error: "invalid_credential" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const old = await one(c, "UPDATE staff_credentials SET ended_at = clock_timestamp() WHERE id=$1 AND ended_at IS NULL RETURNING user_id, kind", [req.params.id]);
        if (!old) throw new HttpError(404, "credential_not_found");
        const made = await one(c, "INSERT INTO staff_credentials(district_id,user_id,kind,expires_on,recorded_by) VALUES($1,$2,$3,$4::date,$5) RETURNING id", [a.districtId, old.user_id, old.kind, b.expiresOn, a.userId]);
        await audit(c, req, "renew", "staff_credential", made.id, `kind=${old.kind}`);
        return { id: made.id };
      });
      res.status(201).json({ data });
    } catch (e) { refused(res, next, e); }
  });

  app.post("/api/staff-credentials/:id/end", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor;
    if (!lead(a)) return res.status(403).json({ error: "credentials_forbidden" });
    if (!validId(req.params.id) || Object.keys(req.body || {}).length) return res.status(400).json({ error: "invalid_credential" });
    try {
      const done = await withTenantTransaction(a, async c => {
        const r = await c.query("UPDATE staff_credentials SET ended_at = clock_timestamp() WHERE id=$1 AND ended_at IS NULL RETURNING id", [req.params.id]);
        if (r.rowCount) await audit(c, req, "end", "staff_credential", req.params.id);
        return r.rowCount;
      });
      if (!done) return res.status(404).json({ error: "credential_not_found" });
      res.json({ data: { id: req.params.id, ended: true } });
    } catch (e) { refused(res, next, e); }
  });
}
