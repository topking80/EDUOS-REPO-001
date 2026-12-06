// APP-14 (1.11): staff access reviews. Standings: green (good standing),
// yellow (up for review), red (suspended), black (cancelled or old account).
// The district opens a window (before term, mid-year, or on request) that
// turns green staff accounts yellow; the principal sets green or yellow and
// proposes red or black for their school's staff; the district signs off.
// Red and black disable the membership, so sign-in and sessions stop; black
// is final. db/241 enforces the same on direct SQL.
//
//   GET  /api/access-reviews?schoolId=                    {staff, windows}
//   POST /api/access-reviews/windows                      {kind, schoolId?}
//   POST /api/access-reviews/memberships/:membershipId    {standing}
//   POST /api/access-reviews/standings/:id/decision       {decision: confirm | decline}
import { requireSession, requireCsrf, principalOnly } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";

const DISTRICT = ["superintendent", "it_admin"];
const STANDINGS = ["green", "yellow", "red", "black"];
const KINDS = ["term_start", "mid_year", "requested"];

function refused(res, next, e) {
  // db/241: a waiting proposal (23505) or the guard (23514) after the checks below raced.
  if (e?.code === "23505" || e?.code === "23514") return res.status(409).json({ error: "access_review_refused" });
  sendError(res, next, e);
}

// Staff memberships the caller reviews, with their standing and any waiting proposal.
const STAFF_SQL = `SELECT m.id AS membership_id, m.user_id, u.display_name, m.role, m.school_id, m.status AS membership_status,
    eduos_access_standing(m.id) AS standing, p.id AS proposal_id, p.standing AS proposed_standing, p.set_by AS proposed_by, p.set_at AS proposed_at
  FROM memberships m JOIN users u ON u.id = m.user_id
  LEFT JOIN access_review_standings p ON p.membership_id = m.id AND p.state = 'proposed'
  WHERE m.district_id = $1 AND eduos_access_reviewer(m) AND ($2::uuid IS NULL OR m.school_id = $2)`;

export function registerAccessReviewRoutes(app) {
  app.get("/api/access-reviews", requireSession, principalOnly, async (req, res, next) => {
    const a = req.actor, schoolId = req.query.schoolId;
    if (!DISTRICT.includes(a.role) && a.role !== "principal") return res.status(403).json({ error: "access_review_forbidden" });
    if (schoolId !== undefined && !validId(schoolId)) return res.status(400).json({ error: "invalid_school_id" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const staff = await rows(c, `${STAFF_SQL} ORDER BY m.school_id NULLS FIRST, u.display_name LIMIT 5000`, [a.districtId, schoolId ?? null]);
        const windows = await rows(c, "SELECT id,school_id,kind,opened_by,opened_at FROM access_review_windows WHERE district_id=$1 ORDER BY opened_at DESC LIMIT 20", [a.districtId]);
        await audit(c, req, "read", "access_review_standings", null, `staff=${staff.length}`);
        return { staff, windows };
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/access-reviews/windows", requireSession, principalOnly, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!DISTRICT.includes(a.role)) return res.status(403).json({ error: "district_opens_reviews" });
    if (!KINDS.includes(b.kind) || (b.schoolId !== undefined && !validId(b.schoolId))) return res.status(400).json({ error: "invalid_review_window" });
    try {
      const data = await withTenantTransaction(a, async c => {
        if (b.schoolId && !(await one(c, "SELECT id FROM schools WHERE id=$1 AND district_id=$2", [b.schoolId, a.districtId])))
          throw new HttpError(404, "school_not_found");
        const w = await one(c, "INSERT INTO access_review_windows(district_id,school_id,kind,opened_by) VALUES($1,$2,$3,$4) RETURNING id,school_id,kind,opened_at",
          [a.districtId, b.schoolId ?? null, b.kind, a.userId]);
        // Every active green account in scope turns yellow, with no waiting proposal.
        const marked = await c.query(`INSERT INTO access_review_standings(district_id,membership_id,standing,state,window_id,set_by)
          SELECT $1, s.membership_id, 'yellow', 'in_effect', $3, $4 FROM (${STAFF_SQL}) s
          WHERE s.standing = 'green' AND s.membership_status = 'active' AND s.proposal_id IS NULL`, [a.districtId, b.schoolId ?? null, w.id, a.userId]);
        await audit(c, req, "open", "access_review_window", w.id, `kind=${w.kind};yellow=${marked.rowCount}`);
        return { ...w, markedYellow: marked.rowCount };
      });
      res.status(201).json({ data });
    } catch (e) { refused(res, next, e); }
  });

  app.post("/api/access-reviews/memberships/:membershipId", requireSession, principalOnly, requireCsrf, async (req, res, next) => {
    const a = req.actor, standing = req.body?.standing;
    if (!DISTRICT.includes(a.role) && a.role !== "principal") return res.status(403).json({ error: "access_review_forbidden" });
    if (!validId(req.params.membershipId) || !STANDINGS.includes(standing)) return res.status(400).json({ error: "invalid_standing" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const m = await one(c, `${STAFF_SQL} AND m.id=$3`, [a.districtId, null, req.params.membershipId]);
        if (!m) throw new HttpError(404, "membership_not_found");
        if (m.proposal_id) throw new HttpError(409, "access_review_pending");
        if (m.standing === "black") throw new HttpError(409, "account_cancelled");
        const district = DISTRICT.includes(a.role);
        if (!district && !["green", "yellow"].includes(m.standing)) throw new HttpError(409, "district_decides_this_account");
        const state = district || ["green", "yellow"].includes(standing) ? "in_effect" : "proposed";
        const r = await one(c, `INSERT INTO access_review_standings(district_id,membership_id,standing,state,set_by) VALUES($1,$2,$3,$4,$5)
          RETURNING id,membership_id,standing,state,set_at`, [a.districtId, m.membership_id, standing, state, a.userId]);
        await audit(c, req, state === "proposed" ? "propose" : "set", "access_review_standing", r.id, `membership=${m.membership_id};standing=${standing}`);
        return r;
      });
      res.status(201).json({ data });
    } catch (e) { refused(res, next, e); }
  });

  app.post("/api/access-reviews/standings/:id/decision", requireSession, principalOnly, requireCsrf, async (req, res, next) => {
    const a = req.actor, decision = req.body?.decision;
    if (!DISTRICT.includes(a.role)) return res.status(403).json({ error: "district_signs_off" });
    if (!validId(req.params.id) || !["confirm", "decline"].includes(decision)) return res.status(400).json({ error: "invalid_review_decision" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const p = await one(c, `SELECT s.id,s.membership_id,s.state FROM access_review_standings s JOIN memberships m ON m.id=s.membership_id
          WHERE s.id=$1 AND s.district_id=$2 AND eduos_access_reviewer(m) FOR UPDATE OF s`, [req.params.id, a.districtId]);
        if (!p) throw new HttpError(404, "proposal_not_found");
        if (p.state !== "proposed") throw new HttpError(409, "proposal_already_decided");
        const r = await one(c, "UPDATE access_review_standings SET state=$2,decided_by=$3 WHERE id=$1 RETURNING id,membership_id,standing,state,decided_at",
          [p.id, decision === "confirm" ? "in_effect" : "declined", a.userId]);
        await audit(c, req, decision, "access_review_standing", p.id, `membership=${p.membership_id};standing=${r.standing}`);
        return r;
      });
      res.json({ data });
    } catch (e) { refused(res, next, e); }
  });
}
