// APP-13 (1.4): maintenance parts inventory. The school's maintenance staff
// and principals keep their school's parts; stock moves only through a ledger
// (received, used on a facilities work order, count correction) and never goes
// below zero. The district reads every school. db/243 holds the same rules.
//
//   GET   /api/facilities/parts?schoolId=           parts with on_hand and low
//   POST  /api/facilities/parts                     {name, unit?, reorderAt?}
//   PATCH /api/facilities/parts/:id                 {reorderAt}
//   GET   /api/facilities/parts/:id/movements       last 100, newest first
//   POST  /api/facilities/parts/:id/movements       {reason, change, workId?, note?}
//         With an Idempotency-Key header the same entry sent again writes nothing: {duplicate, on_hand}.
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { idempotencyKey, claimReplay } from "./offline-replay.js";
import { audit, rows, one, validId, HttpError, sendError, trimmedText as text } from "./role-app-util.js";

const DISTRICT = ["superintendent", "it_admin"];
const SCHOOL = ["principal", "maintenance"];
const PART_COLUMNS = `p.id,p.school_id,p.name,p.unit,p.reorder_at,p.created_at,
  (SELECT coalesce(sum(m.change),0)::int FROM facility_part_movements m WHERE m.part_id=p.id) AS on_hand`;

const keeper = a => SCHOOL.includes(a.role) && a.schoolId;
const reader = a => DISTRICT.includes(a.role) || keeper(a);
const count = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const present = r => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null));
const withLow = r => ({ ...r, low: r.on_hand <= r.reorder_at });

function refused(res, next, e) {
  if (e?.code === "23505") return res.status(409).json({ error: "part_exists" });
  // db/243's guard, after the checks below raced.
  if (e?.code === "23514") return res.status(409).json({ error: "part_movement_refused" });
  sendError(res, next, e);
}

// The part, if the caller reads its school.
const findPart = (c, a, id) => one(c, `SELECT ${PART_COLUMNS} FROM facility_parts p WHERE p.id=$1 AND p.district_id=$2 AND ($3::uuid IS NULL OR p.school_id=$3)`,
  [id, a.districtId, DISTRICT.includes(a.role) ? null : a.schoolId]);

export function registerFacilityPartsRoutes(app) {
  app.get("/api/facilities/parts", requireSession, async (req, res, next) => {
    const a = req.actor, schoolId = req.query.schoolId, district = DISTRICT.includes(a.role);
    if (!reader(a) || (schoolId !== undefined && !district)) return res.status(403).json({ error: "parts_forbidden" });
    if (schoolId !== undefined && !validId(schoolId)) return res.status(400).json({ error: "invalid_school_id" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const list = await rows(c, `SELECT ${PART_COLUMNS} FROM facility_parts p WHERE p.district_id=$1 AND ($2::uuid IS NULL OR p.school_id=$2)
          ORDER BY p.school_id, lower(p.name) LIMIT 1000`, [a.districtId, district ? schoolId ?? null : a.schoolId]);
        await audit(c, req, "read", "facility_parts", null, `count=${list.length}`);
        return list.map(withLow);
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/facilities/parts", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!keeper(a)) return res.status(403).json({ error: "parts_forbidden" });
    const name = text(b.name, 120), unit = b.unit === undefined ? "each" : text(b.unit, 30), reorderAt = b.reorderAt ?? 0;
    if (!name || !unit || !count(reorderAt, 0, 100000)) return res.status(400).json({ error: "invalid_part" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const r = await one(c, `INSERT INTO facility_parts(district_id,school_id,name,unit,reorder_at,created_by) VALUES($1,$2,$3,$4,$5,$6)
          RETURNING id,school_id,name,unit,reorder_at,created_at`, [a.districtId, a.schoolId, name, unit, reorderAt, a.userId]);
        await audit(c, req, "create", "facility_part", r.id);
        return withLow({ ...r, on_hand: 0 });
      });
      res.status(201).json({ data });
    } catch (e) { refused(res, next, e); }
  });

  app.patch("/api/facilities/parts/:id", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, reorderAt = req.body?.reorderAt;
    if (!keeper(a)) return res.status(403).json({ error: "parts_forbidden" });
    if (!validId(req.params.id) || !count(reorderAt, 0, 100000)) return res.status(400).json({ error: "invalid_part" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const r = await one(c, "UPDATE facility_parts SET reorder_at=$4 WHERE id=$1 AND district_id=$2 AND school_id=$3 RETURNING id",
          [req.params.id, a.districtId, a.schoolId, reorderAt]);
        if (!r) throw new HttpError(404, "part_not_found");
        await audit(c, req, "update", "facility_part", r.id, `reorder_at=${reorderAt}`);
        return withLow(await findPart(c, a, r.id));
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.get("/api/facilities/parts/:id/movements", requireSession, async (req, res, next) => {
    const a = req.actor;
    if (!reader(a)) return res.status(403).json({ error: "parts_forbidden" });
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_part" });
    try {
      const data = await withTenantTransaction(a, async c => {
        if (!(await findPart(c, a, req.params.id))) throw new HttpError(404, "part_not_found");
        const list = await rows(c, `SELECT id,change,reason,work_id,note,recorded_by,recorded_at FROM facility_part_movements
          WHERE part_id=$1 ORDER BY recorded_at DESC LIMIT 100`, [req.params.id]);
        await audit(c, req, "read", "facility_part_movements", req.params.id, `count=${list.length}`);
        return list.map(present);
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/facilities/parts/:id/movements", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!keeper(a)) return res.status(403).json({ error: "parts_forbidden" });
    const note = b.note === undefined ? null : text(b.note, 200);
    const ok = validId(req.params.id) && count(b.change, -100000, 100000) && b.change !== 0 && (b.note === undefined || note !== null)
      && ((b.reason === "received" && b.change > 0 && b.workId === undefined)
        || (b.reason === "used" && b.change < 0 && validId(b.workId))
        || (b.reason === "correction" && b.workId === undefined));
    if (!ok) return res.status(400).json({ error: "invalid_part_movement" });
    try { idempotencyKey(req); } catch (e) { return res.status(e.status).json({ error: e.code }); }
    try {
      const data = await withTenantTransaction(a, async c => {
        const part = await findPart(c, a, req.params.id);
        if (!part) throw new HttpError(404, "part_not_found");
        // Before the stock check: the first copy may have used the last of it.
        if (await claimReplay(c, req, "part_movement")) return { duplicate: true, on_hand: (await findPart(c, a, part.id)).on_hand }; // read again: the first copy may have just committed
        if (b.workId && !(await one(c, "SELECT id FROM school_service_work WHERE id=$1 AND district_id=$2 AND school_id=$3 AND domain='facilities'",
          [b.workId, a.districtId, a.schoolId]))) throw new HttpError(404, "work_order_not_found");
        if (part.on_hand + b.change < 0) throw new HttpError(409, "not_enough_stock");
        const r = await one(c, `INSERT INTO facility_part_movements(district_id,school_id,part_id,change,reason,work_id,note,recorded_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,change,reason,work_id,note,recorded_by,recorded_at`,
          [a.districtId, a.schoolId, part.id, b.change, b.reason, b.workId ?? null, note, a.userId]);
        await audit(c, req, b.reason, "facility_part_movement", r.id, `part=${part.id};change=${b.change}`);
        return { ...present(r), on_hand: part.on_hand + b.change };
      });
      res.status(data.duplicate ? 200 : 201).json({ data });
    } catch (e) { refused(res, next, e); }
  });
}
