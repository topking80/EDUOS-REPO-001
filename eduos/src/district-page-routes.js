// DIST-LINKS slice 1: the district's and each school's own official web pages (db/333).
//
//   GET  /api/district/pages                   everyone in the district: the district's links and each school's,
//                                              and the district's state (STATE-01) so the state screens can point here
//   POST /api/district/pages                   set one link: superintendent (district or any school), principal (own school)
//   POST /api/district/pages/:id/retire        take one down (same people)
//
// Staff type every address. Only https addresses with a real host name are kept,
// and nothing here fills in or guesses a district's address.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, trimmedText, HttpError, sendError } from "./role-app-util.js";

export const PAGE_KINDS = { home: "Home page", calendar: "Calendar", athletics: "Athletics", board: "Board meetings", enrollment: "Enrollment", report_card: "Report card", other: "Other page" };

// https only, no user name or password in it, a dotted host name that isn't a bare IP address.
export function officialUrl(u) {
  if (typeof u !== "string" || u.length > 500 || /\s/.test(u)) return null;
  try {
    const x = new URL(u);
    if (x.protocol !== "https:" || x.username || x.password || x.port) return null;
    const host = x.hostname;
    if (!host.includes(".") || host.endsWith(".") || /^[\d.]+$/.test(host) || host.startsWith("[")) return null;
    return u;
  } catch { return null; }
}

const linkOut = l => ({ id: l.id, kind: l.kind, title: l.title || PAGE_KINDS[l.kind], url: l.url, schoolId: l.school_id, addedBy: l.added_by_name, addedAt: l.created_at });

export function registerDistrictPageRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `district-pages:${req.actor.userId}` });
  const editors = (req, res, next) => ["superintendent", "principal"].includes(req.actor?.role) ? next() : res.status(403).json({ error: "forbidden" });
  const run = (fn, ok = 200) => async (req, res, next) => {
    try { const out = await withTenantTransaction(req.actor, c => fn(c, req)); res.setHeader("Cache-Control", "no-store"); res.status(ok).json({ data: out }); }
    catch (e) { sendError(res, next, e); }
  };
  // The superintendent edits the district and every school; a principal only their own school.
  const mayEdit = (actor, schoolId) => actor.role === "superintendent" || (actor.role === "principal" && schoolId != null && schoolId === actor.schoolId);

  app.get("/api/district/pages", requireSession, run(async (c, req) => {
    const links = await rows(c, `SELECT l.id,l.kind,l.title,l.url,l.school_id,l.created_at,u.display_name AS added_by_name FROM district_page_links l
        JOIN users u ON u.id=l.added_by WHERE l.retired_at IS NULL ORDER BY l.school_id NULLS FIRST, array_position($1::text[], l.kind), l.title NULLS FIRST, l.created_at`, [Object.keys(PAGE_KINDS)]);
    const district = await one(c, `SELECT d.name,s.state_code FROM districts d LEFT JOIN district_state_settings s ON s.district_id=d.id WHERE d.id=$1`, [req.actor.districtId]);
    const supt = req.actor.role === "superintendent";
    const schoolIds = [...new Set(links.filter(l => l.school_id).map(l => l.school_id).concat(supt ? [] : [req.actor.schoolId].filter(Boolean)))];
    const schools = await rows(c, `SELECT id,name FROM schools WHERE ${supt ? "status='active'" : "id = ANY($1::uuid[])"} ORDER BY name`, supt ? [] : [schoolIds]);
    const mine = req.actor.schoolId;
    schools.sort((a, b) => (b.id === mine) - (a.id === mine));
    return {
      kinds: PAGE_KINDS,
      district: { name: district?.name || null, stateCode: district?.state_code || null, links: links.filter(l => !l.school_id).map(linkOut), canEdit: supt },
      schools: schools.map(s => ({ id: s.id, name: s.name, mine: s.id === mine, links: links.filter(l => l.school_id === s.id).map(linkOut), canEdit: mayEdit(req.actor, s.id) }))
    };
  }));

  app.post("/api/district/pages", requireSession, limiter, requireCsrf, editors, run(async (c, req) => {
    const b = req.body || {};
    const schoolId = b.schoolId == null || b.schoolId === "" ? null : String(b.schoolId).toLowerCase();
    const url = officialUrl(b.url);
    const title = b.title == null || b.title === "" ? null : trimmedText(b.title, 120);
    if ((schoolId !== null && !validId(schoolId)) || !PAGE_KINDS[b.kind] || !url || (b.title != null && b.title !== "" && !title) || (b.kind === "other" && !title))
      throw new HttpError(400, "invalid_page_link");
    if (!mayEdit(req.actor, schoolId)) throw new HttpError(403, "forbidden");
    if (schoolId && !(await one(c, `SELECT 1 FROM schools WHERE id=$1 AND status='active'`, [schoolId]))) throw new HttpError(404, "school_not_found");
    // One live link per kind (except "other"): the new one replaces the old.
    const old = b.kind === "other" ? [] : await rows(c, `UPDATE district_page_links SET retired_at=now(),retired_by=$1
        WHERE school_id IS NOT DISTINCT FROM $2 AND kind=$3 AND retired_at IS NULL RETURNING id`, [req.actor.userId, schoolId, b.kind]);
    const l = await one(c, `INSERT INTO district_page_links(district_id,school_id,kind,title,url,added_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
      [req.actor.districtId, schoolId, b.kind, title, url, req.actor.userId]);
    await audit(c, req, "create", "district_page_link", l.id, `${schoolId ? "school" : "district"}/${b.kind}${old.length ? " replaced" : ""}`);
    return { id: l.id, replaced: old.length > 0 };
  }, 201));

  app.post("/api/district/pages/:id/retire", requireSession, limiter, requireCsrf, editors, run(async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_id");
    const cur = await one(c, `SELECT school_id FROM district_page_links WHERE id=$1 AND retired_at IS NULL`, [req.params.id]);
    if (!cur) throw new HttpError(404, "link_not_found");
    if (!mayEdit(req.actor, cur.school_id)) throw new HttpError(403, "forbidden");
    await c.query(`UPDATE district_page_links SET retired_at=now(),retired_by=$2 WHERE id=$1 AND retired_at IS NULL`, [req.params.id, req.actor.userId]);
    await audit(c, req, "retire", "district_page_link", req.params.id, null);
    return { retired: true };
  }));
}
