// HSP-04 slice 3a: outside learning sites a school's principal has approved (db/272).
//
// Link-out only: EduOS stores the address, never a login for the site, and shares no student
// data with it. A member of a school's staff proposes a site. The school's principal, or the
// superintendent, approves or declines it (a decline needs a note). The proposer withdraws it
// while it waits; a principal or the superintendent withdraws an approved site (a note is
// needed). Nobody decides their own proposal. Pupils, families and staff of the school read
// only approved sites; a proposer also sees their own; leaders see their school's.
// Audit detail carries ids and status only: never an address or a note.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { config } from "./config.js";
import { audit, rows, one, validId, HttpError, sendError, roleIn, trimmedText as text, keysOnly } from "./role-app-util.js";

const PROPOSERS = ["teacher", "counselor", "nurse", "librarian", "coach", "maintenance", "lunch_staff", "school_secretary", "principal"];
const APPROVERS = ["principal", "superintendent"];
const READERS = [...PROPOSERS, "pupil", "parent", "superintendent"];
const STATUSES = ["proposed", "approved", "declined", "withdrawn"];
// Same shape as the database check: https, no login in the address, no spaces.
const urlOk = v => {
  if (typeof v !== "string" || v.length > 2000 || !/^https:\/\/[^/@\s]+(\/\S*)?$/.test(v)) return false;
  try { return new URL(v).protocol === "https:"; } catch { return false; }
};

const shape = (r, a) => ({
  id: r.id, mine: r.proposed_by === a.userId, schoolId: r.school_id, title: r.title, url: r.url, status: r.status, proposedAt: r.proposed_at,
  ...(r.provider ? { provider: r.provider } : {}),
  ...(r.notes ? { notes: r.notes } : {}),
  ...(r.decision_note ? { decisionNote: r.decision_note } : {}),
  ...(r.decided_at ? { decidedAt: r.decided_at } : {})
});

export function registerSchoolSiteRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: config.safetyRateLimit, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `school-sites:${req.actor?.userId}` });
  const BASE = "/api/school-sites";

  app.post(BASE, requireSession, limiter, requireCsrf, roleIn(...PROPOSERS), async (req, res, next) => {
    const a = req.actor, b = req.body, title = text(b?.title, 160);
    const provider = b?.provider === undefined ? null : text(b.provider, 120, 2), notes = b?.notes === undefined ? null : text(b.notes, 500);
    if (!keysOnly(b, ["title", "url", "provider", "notes"]) || !title || !urlOk(b.url) || (b.provider !== undefined && (!provider || provider.length < 2)) || (b.notes !== undefined && !notes))
      return res.status(400).json({ error: "invalid_site", hint: "title, an https url with no login in it, provider, notes" });
    try {
      const data = await withTenantTransaction(a, async client => {
        const r = await one(client, "INSERT INTO school_external_sites(district_id,title,url,provider,notes) VALUES($1,$2,$3,$4,$5) RETURNING *", [a.districtId, title, b.url, provider, notes]);
        await audit(client, req, "create", "school_external_site", r.id);
        return shape(r, a);
      });
      res.status(201).json({ data });
    } catch (e) {
      if (e?.code === "23505") return res.status(409).json({ error: "site_already_listed" });
      e?.code === "23514" ? res.status(400).json({ error: "site_refused", message: "A site can't name a student." }) : sendError(res, next, e);
    }
  });

  app.get(BASE, requireSession, limiter, roleIn(...READERS), async (req, res, next) => {
    const a = req.actor, status = req.query.status;
    if (status !== undefined && !STATUSES.includes(status)) return res.status(400).json({ error: "invalid_status" });
    try {
      const data = await withTenantTransaction(a, async client => {
        // Row security shows everyone the approved sites of their school, a proposer their own, and a leader their school's (the district's, for the superintendent).
        // shortcut: newest 200 only, no paging; add a `before` cursor when a district nears it.
        const list = await rows(client, "SELECT * FROM school_external_sites WHERE district_id=$1 AND ($2::text IS NULL OR status=$2) ORDER BY proposed_at DESC LIMIT 200", [a.districtId, status ?? null]);
        return list.map(r => shape(r, a));
      });
      res.setHeader("Cache-Control", "no-store");
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  // action: decide (body: decision, note) or withdraw (body: note).
  const step = action => async (req, res, next) => {
    const a = req.actor, b = req.body ?? {};
    const decision = action === "decide" ? b.decision : null, note = b.note === undefined ? null : text(b.note, 500);
    if (!validId(req.params.id) || !keysOnly(b, action === "decide" ? ["decision", "note"] : ["note"]) || (b.note !== undefined && !note)
      || (action === "decide" && (!["approved", "declined"].includes(decision) || (decision === "declined" && !note))))
      return res.status(400).json({ error: "invalid_step" });
    const to = action === "decide" ? decision : "withdrawn";
    try {
      const data = await withTenantTransaction(a, async client => {
        const cur = await one(client, "SELECT status,proposed_by FROM school_external_sites WHERE id=$1 AND district_id=$2", [req.params.id, a.districtId]);
        if (!cur) throw new HttpError(404, "site_not_found");
        if (action === "decide") {
          if (cur.status !== "proposed") throw new HttpError(409, "wrong_status");
          if (!APPROVERS.includes(a.role)) throw new HttpError(403, "not_allowed");
          if (cur.proposed_by === a.userId) throw new HttpError(403, "own_proposal");
        } else if (cur.status === "proposed") {
          if (cur.proposed_by !== a.userId) throw new HttpError(403, "not_allowed");
        } else if (cur.status === "approved") {
          if (!APPROVERS.includes(a.role)) throw new HttpError(403, "not_allowed");
          if (!note) throw new HttpError(400, "note_required");
        } else throw new HttpError(409, "wrong_status");
        const r = await one(client, "UPDATE school_external_sites SET status=$3, decision_note=COALESCE($4, decision_note) WHERE id=$1 AND district_id=$2 RETURNING *", [req.params.id, a.districtId, to, note]);
        await audit(client, req, action, "school_external_site", r.id, `status=${r.status}`);
        return shape(r, a);
      });
      res.json({ data });
    } catch (e) {
      if (e?.code === "23505") return res.status(409).json({ error: "site_already_listed" });
      e?.code === "23514" ? res.status(400).json({ error: "step_refused" }) : sendError(res, next, e);
    }
  };
  app.post(`${BASE}/:id/decide`, requireSession, limiter, requireCsrf, roleIn(...APPROVERS), step("decide"));
  app.post(`${BASE}/:id/withdraw`, requireSession, limiter, requireCsrf, roleIn(...PROPOSERS, "superintendent"), step("withdraw"));
}
