// OPS-06 (slice 1): each school's equipment and asset register. The school's
// maintenance staff and principals keep it; the district reads every school.
// An asset is retired, never deleted, and a retired asset no longer changes.
// db/245 holds the same rules.
//
//   GET   /api/facilities/assets?schoolId=&status=
//   POST  /api/facilities/assets       {tag, name, category, location?, condition?}
//   PATCH /api/facilities/assets/:id   {location?, condition?, status?}  (location null clears it)
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, HttpError, sendError, trimmedText as text } from "./role-app-util.js";

const DISTRICT = ["superintendent", "it_admin"];
const SCHOOL = ["principal", "maintenance"];
const CATEGORIES = ["furniture", "audio_visual", "sports", "instructional", "kitchen", "grounds", "other"];
const CONDITIONS = ["good", "fair", "poor"];
const STATUSES = ["in_service", "in_repair", "retired"];
const COLUMNS = "id,school_id,tag,name,category,location,condition,status,retired_at,created_at";

const keeper = a => SCHOOL.includes(a.role) && a.schoolId;
const present = r => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null));

export function registerSchoolAssetRoutes(app) {
  app.get("/api/facilities/assets", requireSession, async (req, res, next) => {
    const a = req.actor, { schoolId, status } = req.query, district = DISTRICT.includes(a.role);
    if (!(district || keeper(a)) || (schoolId !== undefined && !district)) return res.status(403).json({ error: "assets_forbidden" });
    if ((schoolId !== undefined && !validId(schoolId)) || (status !== undefined && !STATUSES.includes(status)))
      return res.status(400).json({ error: "invalid_asset_query" });
    const { limit, offset } = req.query;
    const bounded = (v, max) => typeof v === "string" && /^(0|[1-9][0-9]{0,9})$/.test(v) && Number(v) <= max;
    if ((limit !== undefined && (!bounded(limit, 200) || limit === "0")) ||
        (offset !== undefined && (!bounded(offset, 2147483647) || limit === undefined)))
      return res.status(400).json({ error: "invalid_asset_query" });
    // Legacy callers retain their 2,000-row array. Pages describe a live list, not a snapshot.
    const size = limit === undefined ? 2000 : Number(limit), start = Number(offset ?? 0);
    try {
      const data = await withTenantTransaction(a, async c => {
        const list = await rows(c, `SELECT ${COLUMNS} FROM school_assets WHERE district_id=$1 AND ($2::uuid IS NULL OR school_id=$2)
          AND ($3::text IS NULL OR status=$3) ORDER BY school_id, lower(tag) LIMIT $4 OFFSET $5`, [a.districtId, district ? schoolId ?? null : a.schoolId, status ?? null, size + 1, start]);
        const more = list.length > size;
        if (more) list.pop();
        await audit(c, req, "read", "school_assets", null, `count=${list.length}`);
        return { data: list.map(present), nextOffset: more ? start + size : null };
      });
      res.setHeader("Cache-Control", "no-store"); res.json(data);
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/facilities/assets", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!keeper(a)) return res.status(403).json({ error: "assets_forbidden" });
    const tag = text(b.tag, 40), name = text(b.name, 120), location = b.location === undefined ? null : text(b.location, 80);
    const condition = b.condition ?? "good";
    if (!tag || !name || !CATEGORIES.includes(b.category) || (b.location !== undefined && !location) || !CONDITIONS.includes(condition))
      return res.status(400).json({ error: "invalid_asset" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const r = await one(c, `INSERT INTO school_assets(district_id,school_id,tag,name,category,location,condition,created_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${COLUMNS}`, [a.districtId, a.schoolId, tag, name, b.category, location, condition, a.userId]);
        await audit(c, req, "create", "school_asset", r.id);
        return present(r);
      });
      res.status(201).json({ data });
    } catch (e) {
      if (e?.code === "23505") return res.status(409).json({ error: "asset_tag_exists" });
      sendError(res, next, e);
    }
  });

  app.patch("/api/facilities/assets/:id", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!keeper(a)) return res.status(403).json({ error: "assets_forbidden" });
    const location = b.location === undefined || b.location === null ? null : text(b.location, 80);
    const keys = Object.keys(b);
    if (!validId(req.params.id) || keys.length === 0 || keys.some(k => !["location", "condition", "status"].includes(k))
      || (b.location !== undefined && b.location !== null && !location)
      || (b.condition !== undefined && !CONDITIONS.includes(b.condition)) || (b.status !== undefined && !STATUSES.includes(b.status)))
      return res.status(400).json({ error: "invalid_asset" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const cur = await one(c, "SELECT id,status FROM school_assets WHERE id=$1 AND district_id=$2 AND school_id=$3 FOR UPDATE",
          [req.params.id, a.districtId, a.schoolId]);
        if (!cur) throw new HttpError(404, "asset_not_found");
        if (cur.status === "retired") throw new HttpError(409, "asset_retired");
        const r = await one(c, `UPDATE school_assets SET location=CASE WHEN $2 THEN $3 ELSE location END,
          condition=coalesce($4,condition), status=coalesce($5,status) WHERE id=$1 RETURNING ${COLUMNS}`,
          [cur.id, "location" in b, location, b.condition ?? null, b.status ?? null]);
        await audit(c, req, "update", "school_asset", r.id, keys.sort().join(","));
        return present(r);
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });
}
