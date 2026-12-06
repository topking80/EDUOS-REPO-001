// APP-13 (1.3a): facilities inspections. The school's maintenance staff and
// principals record a check of an area: pass, or needs work, which opens a
// facilities work order. The district reads every school. db/242 holds the
// same scope, the school's date and the server clock on direct SQL.
//
//   GET  /api/facilities/inspections?schoolId=   last 100, newest first
//   POST /api/facilities/inspections             {area, result, note?, priority?}
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, sendError } from "./role-app-util.js";

const DISTRICT = ["superintendent", "it_admin"];
const SCHOOL = ["principal", "maintenance"];
const PRIORITIES = ["low", "normal", "high", "urgent"];

const present = r => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null));

export function registerFacilityInspectionRoutes(app) {
  app.get("/api/facilities/inspections", requireSession, async (req, res, next) => {
    const a = req.actor, schoolId = req.query.schoolId;
    const district = DISTRICT.includes(a.role);
    if (!district && !(SCHOOL.includes(a.role) && a.schoolId)) return res.status(403).json({ error: "inspections_forbidden" });
    if (schoolId !== undefined && (!district || !validId(schoolId))) return res.status(district ? 400 : 403).json({ error: district ? "invalid_school_id" : "inspections_forbidden" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const list = await rows(c, `SELECT id,school_id,area,result,note,inspected_on,inspected_by,created_at,work_id FROM facility_inspections
          WHERE district_id=$1 AND ($2::uuid IS NULL OR school_id=$2) ORDER BY created_at DESC LIMIT 100`, [a.districtId, district ? schoolId ?? null : a.schoolId]);
        await audit(c, req, "read", "facility_inspections", null, `count=${list.length}`);
        return list.map(present);
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/facilities/inspections", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!SCHOOL.includes(a.role) || !a.schoolId) return res.status(403).json({ error: "inspections_forbidden" });
    const area = typeof b.area === "string" ? b.area.trim() : "";
    const note = b.note === undefined ? null : typeof b.note === "string" ? b.note.trim() : undefined;
    if (!area || area.length > 120 || !["pass", "needs_work"].includes(b.result) || note === undefined || note?.length > 500 || note === ""
        || (b.priority !== undefined && (b.result !== "needs_work" || !PRIORITIES.includes(b.priority))))
      return res.status(400).json({ error: "invalid_inspection" });
    try {
      const data = await withTenantTransaction(a, async c => {
        let workId = null;
        if (b.result === "needs_work") {
          const w = await one(c, `INSERT INTO school_service_work(district_id,school_id,domain,kind,priority,summary,details,created_by)
            VALUES($1,$2,'facilities','inspection',$3,$4,$5,$6) RETURNING id`,
            [a.districtId, a.schoolId, b.priority ?? "normal", `Inspection: ${area}`.slice(0, 300), note, a.userId]);
          workId = w.id;
          await audit(c, req, "create", "school_service_work", workId, "domain=facilities; kind=inspection");
        }
        const r = await one(c, `INSERT INTO facility_inspections(district_id,school_id,area,result,note,inspected_by,work_id) VALUES($1,$2,$3,$4,$5,$6,$7)
          RETURNING id,school_id,area,result,note,inspected_on,inspected_by,created_at,work_id`, [a.districtId, a.schoolId, area, b.result, note, a.userId, workId]);
        await audit(c, req, "create", "facility_inspection", r.id, `result=${r.result}`);
        return present(r);
      });
      res.status(201).json({ data });
    } catch (e) { sendError(res, next, e); }
  });
}
