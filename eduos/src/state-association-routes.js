// ATH-14 state association accounts, slice 1 (db/355,
// docs/ATH-14-STATE-ASSOCIATION-ACCOUNTS-REQUIREMENTS.md). An association
// (UIL, TAPPS, FHSAA...) lives outside every district. No student data, and
// no association function returns a district table's rows.
//
// Public, no session:
//   GET  /api/associations                       active associations
//   GET  /api/associations/:id                   one active association's page
// A district's superintendent or district IT (it_admin):
//   GET  /api/district/associations              pending and active, with vouch counts
//   POST /api/district/associations              propose one (pending) with its first admin's invite
//   POST /api/district/associations/:id/vouch    one vouch per district; the third district activates it
// The district's superintendent only (slice 2, db/356):
//   GET  /api/district/association-links         the associations this district links to
//   POST /api/district/association-links         {associationId} link to an active association
//   POST /api/district/association-links/:associationId/remove  {reason} unlink; the association's copies of this district's rosters go at once
// Association staff, signed in as viewer accounts (src/viewer-auth.js):
//   GET  /api/viewer/associations                memberships and invites to the viewer's verified email
//   POST /api/viewer/associations/invites/:staffId/accept
//   GET  /api/viewer/associations/:id/admin      and the admin group's POSTs: page, titles, staff, chairs
//   GET/POST /api/viewer/associations/:id/my-contact   any active staff member, own entry only
//   GET  /api/viewer/associations/:id/overseen-games    Eligibility and admin groups: overseen games and the rosters sent (slice 2)
//
// Input is checked here first; who may do what is checked again in the definers.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { pool, withTenantTransaction } from "./db.js";
import { audit, HttpError, keysOnly, sendError, validId } from "./role-app-util.js";
import { JURISDICTIONS } from "./state-index-data.js";

export const ROLE_GROUPS = ["admin", "athletics", "officials", "eligibility", "staff"];
export const STATES = [...JURISDICTIONS.map(([code]) => code), "AS", "GU", "MP", "PR", "VI"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PHONE = /^\+?[0-9 ().-]{7,30}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const bad = code => { throw new HttpError(400, code); };
/** Trimmed text of 1..max characters, without control characters, or null. */
const text = (v, max) => {
  if (typeof v !== "string" || /[\u0000-\u001f\u007f]/.test(v) || !v.isWellFormed()) return null;
  const t = v.trim();
  return t.length >= 1 && [...t].length <= max ? t : null;
};
const email = v => { const t = typeof v === "string" ? v.trim().toLowerCase() : ""; return t.length <= 320 && EMAIL.test(t) ? t : null; };
const https = v => {
  if (typeof v !== "string" || v.length > 500 || /\s/.test(v)) return null;
  try { return new URL(v).protocol === "https:" ? v : null; } catch { return null; }
};
const day = v => typeof v === "string" && DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
  && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v ? v : null;
const sports = v => {
  if (!Array.isArray(v) || v.length > 30) return null;
  const out = v.map(s => text(s, 60));
  return out.every(Boolean) ? out : null;
};

// ---- Input (checked before any database call) ------------------------------
export function parseProposal(b) {
  if (!keysOnly(b, ["name", "shortName", "state", "website", "staffPageUrl", "sports", "firstAdminName", "firstAdminEmail"])) bad("invalid_association");
  const v = { name: text(b.name, 160), shortName: text(b.shortName, 20), state: STATES.includes(b.state) ? b.state : null, website: https(b.website),
    staffPageUrl: https(b.staffPageUrl), sports: sports(b.sports), firstAdminName: text(b.firstAdminName, 160), firstAdminEmail: email(b.firstAdminEmail) };
  if (Object.values(v).some(x => x === null)) bad("invalid_association");
  return v;
}
export function parsePage(b) {
  if (!keysOnly(b, ["website", "staffPageUrl", "staffPageReadOn", "sports"])) bad("invalid_page");
  const v = { website: https(b.website), staffPageUrl: https(b.staffPageUrl), staffPageReadOn: day(b.staffPageReadOn), sports: sports(b.sports) };
  if (Object.values(v).some(x => x === null)) bad("invalid_page");
  return v;
}
export function parseTitle(b) {
  if (!keysOnly(b, ["title", "roleGroup"]) || !text(b.title, 120) || !ROLE_GROUPS.includes(b.roleGroup)) bad("invalid_title");
  return { title: text(b.title, 120), roleGroup: b.roleGroup };
}
export function parseStaff(b) {
  if (!keysOnly(b, ["displayName", "email", "titleId"]) || !text(b.displayName, 160) || !email(b.email) || !validId(b.titleId)) bad("invalid_staff");
  return { displayName: text(b.displayName, 160), email: email(b.email), titleId: b.titleId };
}
export function parseRemoval(b) {
  if (!keysOnly(b, ["reason"]) || !text(b.reason, 500)) bad("reason_required");
  return text(b.reason, 500);
}
export function parseChair(b) {
  if (!keysOnly(b, ["staffId", "sport", "grouping"]) || !validId(b.staffId) || !text(b.sport, 60) || !text(b.grouping, 80)) bad("invalid_chair");
  return { staffId: b.staffId, sport: text(b.sport, 60), grouping: text(b.grouping, 80) };
}
export function parseContact(b) {
  if (!keysOnly(b, ["showName", "showEmail", "showPhone", "workEmail", "workPhone"])
      || ![b.showName, b.showEmail, b.showPhone].every(x => typeof x === "boolean")
      || (b.workEmail != null && !email(b.workEmail))
      || (b.workPhone != null && (typeof b.workPhone !== "string" || !PHONE.test(b.workPhone.trim()) || b.workPhone.replace(/\D/g, "").length < 7))) bad("invalid_contact");
  return { showName: b.showName, showEmail: b.showEmail, showPhone: b.showPhone,
    workEmail: b.workEmail == null ? null : email(b.workEmail), workPhone: b.workPhone == null ? null : b.workPhone.trim() };
}
export function parseLink(b) {
  if (!keysOnly(b, ["associationId"]) || !validId(b.associationId)) bad("invalid_link");
  return b.associationId;
}
const none = b => { if (!keysOnly(b, [])) bad("invalid_body"); return null; };

const listOut = a => ({ id: a.id, name: a.name, shortName: a.short_name, state: a.state, website: a.website });
const linkOut = l => ({ associationId: l.association_id, name: l.name, shortName: l.short_name, state: l.state, linkedAt: l.linked_at });
const districtOut = a => ({ id: a.id, name: a.name, shortName: a.short_name, state: a.state, status: a.status, vouches: a.vouches,
  vouchedByUs: a.vouched_by_us, proposedByUs: a.proposed_by_us });

// Definer errors: P0002 not found, P0001 conflict, 42501 not allowed; the message is the error code.
function answerError(res, next, e) {
  const status = { P0002: 404, P0001: 409, 42501: 403 }[e?.code];
  if (status && /^[a-z_]{3,40}$/.test(e.message)) return res.status(status).json({ error: e.message });
  sendError(res, next, e);
}

export function registerStateAssociationRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => `state-association:${req.actor.userId || req.actor.viewerId}` });
  const ids = req => Object.values(req.params).every(validId);

  // ---- Public --------------------------------------------------------------
  app.get("/api/associations", async (_req, res, next) => {
    try { res.json({ data: (await pool.query("SELECT * FROM eduos_state_associations_public()")).rows.map(listOut) }); }
    catch (e) { next(e); }
  });
  app.get("/api/associations/:id", async (req, res, next) => {
    try {
      if (!validId(req.params.id)) return res.status(404).json({ error: "association_not_found" });
      const page = (await pool.query("SELECT eduos_state_association_page($1) AS p", [req.params.id])).rows[0].p;
      if (!page) return res.status(404).json({ error: "association_not_found" });
      res.json({ data: page });
    } catch (e) { next(e); }
  });

  // ---- District: superintendent or district IT ------------------------------
  const district = (parse, handle, status = 200) => async (req, res, next) => {
    try {
      const a = req.actor;
      if (a.tenantKind !== "district" || !["superintendent", "it_admin"].includes(a.role) || a.schoolId) throw new HttpError(403, "district_leader_required");
      if (!ids(req)) throw new HttpError(404, "association_not_found");
      const input = parse(req.body ?? {});
      res.status(status).json({ data: await withTenantTransaction(a, c => handle(c, req, input)) });
    } catch (e) { answerError(res, next, e); }
  };
  app.get("/api/district/associations", requireSession, limiter, district(() => null, async c =>
    (await c.query("SELECT * FROM eduos_state_associations_district()")).rows.map(districtOut)));
  app.post("/api/district/associations", requireSession, limiter, requireCsrf, district(parseProposal, async (c, _req, v) => {
    const id = (await c.query("SELECT eduos_state_association_propose($1,$2,$3,$4,$5,$6,$7,$8) AS id",
      [v.name, v.shortName, v.state, v.website, v.staffPageUrl, v.sports, v.firstAdminName, v.firstAdminEmail])).rows[0].id;
    return { id, status: "pending" };
  }, 201));
  app.post("/api/district/associations/:id/vouch", requireSession, limiter, requireCsrf, district(none, async (c, req) =>
    (await c.query("SELECT eduos_state_association_vouch($1) AS r", [req.params.id])).rows[0].r));

  // ---- District: the superintendent's links (slice 2) -------------------------
  const superintendent = (parse, handle, status = 200) => async (req, res, next) => {
    try {
      const a = req.actor;
      if (a.tenantKind !== "district" || a.role !== "superintendent" || a.schoolId) throw new HttpError(403, "district_superintendent_only");
      if (!ids(req)) throw new HttpError(404, "association_not_found");
      const input = parse(req.body ?? {});
      res.status(status).json({ data: await withTenantTransaction(a, c => handle(c, req, input)) });
    } catch (e) { answerError(res, next, e); }
  };
  const links = async c => (await c.query("SELECT * FROM eduos_district_association_links()")).rows.map(linkOut);
  app.get("/api/district/association-links", requireSession, limiter, superintendent(() => null, links));
  app.post("/api/district/association-links", requireSession, limiter, requireCsrf, superintendent(parseLink, async (c, req, id) => {
    await c.query("SELECT eduos_district_association_link($1)", [id]);
    await audit(c, req, "association_linked", "state_association", id, null);
    return (await links(c)).find(l => l.associationId === id);
  }, 201));
  app.post("/api/district/association-links/:associationId/remove", requireSession, limiter, requireCsrf, superintendent(parseRemoval, async (c, req, reason) => {
    const n = (await c.query("SELECT eduos_district_association_unlink($1) AS n", [req.params.associationId])).rows[0].n;
    await audit(c, req, "association_unlinked", "state_association", req.params.associationId, `rosters_removed=${n};reason=${reason}`);
    return { removedRosters: n };
  }));

  // ---- Association staff (viewer accounts) ----------------------------------
  const viewer = (parse, handle, status = 200) => async (req, res, next) => {
    try {
      if (req.actor.tenantKind !== "viewer" || !validId(req.actor.viewerId)) throw new HttpError(403, "viewer_required");
      if (!ids(req)) throw new HttpError(404, "association_not_found");
      const input = parse(req.body ?? {});
      res.status(status).json({ data: await handle(req.actor.viewerId, req.params, input) });
    } catch (e) { answerError(res, next, e); }
  };
  const call = async (sql, params) => (await pool.query(sql, params)).rows[0]?.r ?? null;
  const done = { ok: true };

  app.get("/api/viewer/associations", requireSession, limiter, viewer(() => null, async v =>
    (await call("SELECT eduos_state_association_viewer($1) AS r", [v])) ?? { memberships: [], invites: [] }));
  app.post("/api/viewer/associations/invites/:staffId/accept", requireSession, limiter, requireCsrf, viewer(none, async (v, p) =>
    ({ associationId: await call("SELECT eduos_state_association_accept($1,$2) AS r", [v, p.staffId]) })));
  app.get("/api/viewer/associations/:id/admin", requireSession, limiter, viewer(() => null, (v, p) =>
    call("SELECT eduos_state_association_admin($1,$2) AS r", [v, p.id])));
  app.post("/api/viewer/associations/:id/page", requireSession, limiter, requireCsrf, viewer(parsePage, async (v, p, b) => {
    await call("SELECT eduos_state_association_set_page($1,$2,$3,$4,$5,$6) AS r", [v, p.id, b.website, b.staffPageUrl, b.staffPageReadOn, b.sports]);
    return done;
  }));
  app.post("/api/viewer/associations/:id/titles", requireSession, limiter, requireCsrf, viewer(parseTitle, async (v, p, b) =>
    ({ id: await call("SELECT eduos_state_association_title_add($1,$2,$3,$4) AS r", [v, p.id, b.title, b.roleGroup]) }), 201));
  app.post("/api/viewer/associations/:id/titles/:titleId", requireSession, limiter, requireCsrf, viewer(parseTitle, async (v, p, b) => {
    await call("SELECT eduos_state_association_title_set($1,$2,$3,$4,$5) AS r", [v, p.id, p.titleId, b.title, b.roleGroup]);
    return done;
  }));
  app.post("/api/viewer/associations/:id/staff", requireSession, limiter, requireCsrf, viewer(parseStaff, async (v, p, b) =>
    ({ id: await call("SELECT eduos_state_association_staff_add($1,$2,$3,$4,$5) AS r", [v, p.id, b.displayName, b.email, b.titleId]) }), 201));
  app.post("/api/viewer/associations/:id/staff/:staffId/remove", requireSession, limiter, requireCsrf, viewer(parseRemoval, async (v, p, reason) => {
    await call("SELECT eduos_state_association_staff_remove($1,$2,$3,$4) AS r", [v, p.id, p.staffId, reason]);
    return done;
  }));
  app.post("/api/viewer/associations/:id/chairs", requireSession, limiter, requireCsrf, viewer(parseChair, async (v, p, b) =>
    ({ id: await call("SELECT eduos_state_association_chair_add($1,$2,$3,$4,$5) AS r", [v, p.id, b.staffId, b.sport, b.grouping]) }), 201));
  app.post("/api/viewer/associations/:id/chairs/:chairId/remove", requireSession, limiter, requireCsrf, viewer(none, async (v, p) => {
    await call("SELECT eduos_state_association_chair_remove($1,$2,$3) AS r", [v, p.id, p.chairId]);
    return done;
  }));
  app.get("/api/viewer/associations/:id/overseen-games", requireSession, limiter, viewer(() => null, async (v, p) =>
    (await call("SELECT eduos_state_association_overseen_games($1,$2) AS r", [v, p.id])) ?? []));
  app.get("/api/viewer/associations/:id/my-contact", requireSession, limiter, viewer(() => null, (v, p) =>
    call("SELECT eduos_state_association_my_contact($1,$2) AS r", [v, p.id])));
  app.post("/api/viewer/associations/:id/my-contact", requireSession, limiter, requireCsrf, viewer(parseContact, async (v, p, b) => {
    await call("SELECT eduos_state_association_set_my_contact($1,$2,$3,$4,$5,$6,$7) AS r", [v, p.id, b.showName, b.showEmail, b.showPhone, b.workEmail, b.workPhone]);
    return done;
  }));
}
