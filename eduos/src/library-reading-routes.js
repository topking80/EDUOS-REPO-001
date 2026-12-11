// APP-09 (1.2c): a school reading log. Which books a learner has read and each
// book's grade level, for the school's staff, the learner and their family.
// It records what was read and counts books by grade level; it computes no
// score, level or prediction about the learner. db/240 enforces the same.
//
//   GET  /api/library/reading/students?q=               librarian: find a learner at their school
//   GET  /api/library/reading/:studentId                {records, byGrade}
//   POST /api/library/reading/:studentId                {itemId | title, readingGrade?, finishedOn}
//   POST /api/library/reading/records/:id/void
//   PUT  /api/library/items/:id/reading-grade           {readingGrade: 0-12 | null}
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, cleanText, HttpError, sendError } from "./role-app-util.js";

const STAFF = ["superintendent", "it_admin", "principal", "teacher", "librarian"];
const MANAGERS = ["superintendent", "it_admin", "principal", "librarian"];
const districtWide = role => role === "superintendent" || role === "it_admin";
const grade = v => Number.isInteger(v) && v >= 0 && v <= 12;
const DAY = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
  && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

// The learner, if the caller may see their reading: the school's staff, the
// district, or the learner and their family (custody restrictions apply).
async function learner(c, a, studentId) {
  if (STAFF.includes(a.role)) {
    const s = await one(c, "SELECT id,school_id FROM students WHERE id=$1 AND district_id=$2 AND records_deleted_at IS NULL", [studentId, a.districtId]);
    if (s && (districtWide(a.role) || s.school_id === a.schoolId)) return s;
  } else if (a.role === "parent" || a.role === "pupil") {
    const s = await one(c, "SELECT $1::uuid AS id, eduos_is_linked_student($1) AS linked", [studentId]);
    if (s.linked) return { id: studentId, school_id: null };
  } else throw new HttpError(403, "reading_access_forbidden");
  throw new HttpError(404, "student_not_found");
}

export function registerLibraryReadingRoutes(app) {
  // A librarian has no student-record permission (src/policy.js), so this is
  // their only way to find a learner: their own school (db/183 holds the same
  // on direct SQL), a search of at least two characters, and only the fields
  // the reading log needs. Registered before /:studentId, which it would match.
  app.get("/api/library/reading/students", requireSession, async (req, res, next) => {
    const a = req.actor, q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (a.role !== "librarian") return res.status(403).json({ error: "librarian_required" });
    if (!a.schoolId) return res.status(403).json({ error: "school_scope_denied" });
    if (q.length < 2 || q.length > 100) return res.status(400).json({ error: "invalid_student_search" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const found = await rows(c, `SELECT id,display_name,grade_level FROM students
          WHERE district_id=$1 AND school_id=$2 AND records_deleted_at IS NULL
            AND (display_name ILIKE '%'||$3||'%' OR local_student_number LIKE $3||'%')
          ORDER BY display_name,id LIMIT 20`, [a.districtId, a.schoolId, q.replace(/[\\%_]/g, m => "\\" + m)]);
        await audit(c, req, "read", "student_directory", a.schoolId, `library_reading_search;count=${found.length}`);
        return found;
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.get("/api/library/reading/:studentId", requireSession, async (req, res, next) => {
    if (!validId(req.params.studentId)) return res.status(400).json({ error: "invalid_student_id" });
    try {
      const data = await withTenantTransaction(req.actor, async c => {
        const s = await learner(c, req.actor, req.params.studentId);
        const records = await rows(c, `SELECT id,item_id,title,reading_grade,finished_on::text AS finished_on,recorded_by,recorded_at
          FROM library_reading_records WHERE district_id=$1 AND student_id=$2 AND voided_at IS NULL ORDER BY finished_on DESC, recorded_at DESC LIMIT 1000`,
          [req.actor.districtId, s.id]);
        const counts = {};
        for (const r of records) { const k = r.reading_grade ?? "unknown"; counts[k] = (counts[k] ?? 0) + 1; }
        await audit(c, req, "read", "library_reading_records", s.id, `records=${records.length}`);
        return { records, byGrade: Object.entries(counts).map(([g, books]) => ({ readingGrade: g === "unknown" ? null : Number(g), books })) };
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/library/reading/:studentId", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!STAFF.includes(a.role) && a.role !== "pupil") return res.status(403).json({ error: "reading_record_forbidden" });
    const fromItem = b.itemId !== undefined;
    if (!validId(req.params.studentId) || !DAY(b.finishedOn) || (fromItem ? (!validId(b.itemId) || b.title !== undefined || b.readingGrade !== undefined)
        : (!cleanText(b.title, 300) || (b.readingGrade !== undefined && b.readingGrade !== null && !grade(b.readingGrade)))))
      return res.status(400).json({ error: "invalid_reading_record" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const s = await learner(c, a, req.params.studentId);
        const school = s.school_id ?? (await one(c, "SELECT school_id FROM students WHERE id=$1 AND district_id=$2", [s.id, a.districtId]))?.school_id;
        if (!school) throw new HttpError(404, "student_not_found");
        const { today } = await one(c, "SELECT eduos_school_today($1)::text AS today", [school]);
        if (b.finishedOn > today || Date.parse(today) - Date.parse(b.finishedOn) > 366 * 86400000) throw new HttpError(400, "invalid_finished_on");
        const item = fromItem ? await one(c, "SELECT id,title,reading_grade FROM library_items WHERE id=$1 AND district_id=$2 AND school_id=$3", [b.itemId, a.districtId, school]) : null;
        if (fromItem && !item) throw new HttpError(404, "library_item_not_found");
        const r = await one(c, `INSERT INTO library_reading_records(district_id,school_id,student_id,item_id,title,reading_grade,finished_on,recorded_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,item_id,title,reading_grade,finished_on::text AS finished_on,recorded_at`,
          [a.districtId, school, s.id, item?.id ?? null, item?.title ?? b.title.trim(), item ? item.reading_grade : b.readingGrade ?? null, b.finishedOn, a.userId]);
        await audit(c, req, "create", "library_reading_record", r.id, `student=${s.id}`);
        return r;
      });
      res.status(201).json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/library/reading/records/:id/void", requireSession, requireCsrf, async (req, res, next) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_reading_record_id" });
    try {
      const data = await withTenantTransaction(req.actor, async c => {
        // Visible and voidable only to the school's staff or whoever recorded it (db/240).
        const r = await one(c, "SELECT id,student_id,voided_at FROM library_reading_records WHERE id=$1 AND district_id=$2 FOR UPDATE", [req.params.id, req.actor.districtId]);
        if (!r) throw new HttpError(404, "reading_record_not_found");
        if (r.voided_at) throw new HttpError(409, "reading_record_already_voided");
        const x = await one(c, "UPDATE library_reading_records SET voided_by=$2 WHERE id=$1 RETURNING id,voided_at", [r.id, req.actor.userId]);
        await audit(c, req, "void", "library_reading_record", r.id, `student=${r.student_id}`);
        return x;
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.put("/api/library/items/:id/reading-grade", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, g = req.body?.readingGrade;
    if (!MANAGERS.includes(a.role)) return res.status(403).json({ error: "library_manager_required" });
    if (!validId(req.params.id) || (g !== null && !grade(g))) return res.status(400).json({ error: "invalid_reading_grade" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const item = await one(c, "SELECT id,school_id FROM library_items WHERE id=$1 AND district_id=$2 FOR UPDATE", [req.params.id, a.districtId]);
        if (!item || (!districtWide(a.role) && item.school_id !== a.schoolId)) throw new HttpError(404, "library_item_not_found");
        const x = await one(c, "UPDATE library_items SET reading_grade=$2,updated_at=now() WHERE id=$1 RETURNING id,reading_grade", [item.id, g]);
        await audit(c, req, "update", "library_item", item.id, `reading_grade=${g ?? "none"}`);
        return x;
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });
}
