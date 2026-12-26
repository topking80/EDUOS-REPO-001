// DIST-LINKS 03: the federal (NCES) district list on the Select a District screens (db/338).
//
//   GET  /api/district/federal-directory     superintendent, IT admin: the release held, and whether the key is set
//   POST /api/district/federal-directory     superintendent: the signed file from Master Control, as issued
//   GET  /api/directory/districts?state=TN&q=knox&offset=0   everyone signed in: one state's districts, 25 a page
//
// The file is checked against MC_POLICY_PUBLIC_KEY (the same key ring as policy bundles)
// and must be newer than the release held. A website is kept only when the federal list
// published it as https with a real host; EduOS never adds https:// or guesses an address.
import express from "express";
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, HttpError, sendError } from "./role-app-util.js";
import { verifyDirectory } from "./federation/district-directory.js";
import { mcKeyRing, verifyWithRing } from "./federation/key-ring.js";
import { officialUrl } from "./district-page-routes.js";

export const DIRECTORY_UPLOAD_PATH = "/api/district/federal-directory";
const PAGE = 25, MAX_OFFSET = 5000;
const STATES = new Set("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR VI GU AS MP".split(" "));
const releaseOut = r => r && ({ releaseId: r.release_id, reportingYear: r.reporting_year, sourceUrl: r.source_url, recordCount: r.record_count,
  issuedAt: r.issued_at, loadedAt: r.loaded_at, loadedBy: r.loaded_by_name, keyFingerprint: r.key_fingerprint });

export function registerFederalDirectoryRoutes(app) {
  // The national file is a few MB; it is parsed only after the session, role and CSRF checks.
  const fileJson = express.json({ limit: "16mb", strict: true });
  const upload = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `fed-dir-up:${req.actor.userId}` });
  const search = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `fed-dir:${req.actor.userId}` });
  const roles = list => (req, res, next) => list.includes(req.actor?.role) ? next() : res.status(403).json({ error: "forbidden" });
  const run = (fn, ok = 200) => async (req, res, next) => {
    try { const out = await withTenantTransaction(req.actor, c => fn(c, req)); res.setHeader("Cache-Control", "no-store"); res.status(out?.status || ok).json({ data: out?.data ?? out }); }
    catch (e) { sendError(res, next, e); }
  };
  const held = c => one(c, `SELECT r.*,u.display_name AS loaded_by_name FROM federal_directory_releases r JOIN users u ON u.id=r.loaded_by
      ORDER BY r.reporting_year DESC, r.issued_at DESC, r.loaded_at DESC LIMIT 1`);

  app.get(DIRECTORY_UPLOAD_PATH, requireSession, roles(["superintendent", "it_admin"]), run(async c => {
    const ring = mcKeyRing();
    return { configured: ring.configured, release: releaseOut(await held(c)) };
  }));

  app.post(DIRECTORY_UPLOAD_PATH, requireSession, upload, requireCsrf, roles(["superintendent"]), fileJson, run(async (c, req) => {
    const ring = mcKeyRing();
    if (!ring.configured) throw new HttpError(503, "policy_key_not_configured");
    const v = verifyWithRing(verifyDirectory, req.body, ring);
    if (!v.ok) throw new HttpError(400, v.reason);
    // Hold the same district lock as the loader through the chronology check and audit.
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended('eduos:federal-directory:' || eduos_ctx_district()::text, 0))");
    const b = v.body, cur = await held(c);
    if (cur && cur.release_id === b.release.id) return { status: 200, data: { ...releaseOut(cur), existing: true } };
    if (cur && (b.release.reporting_year < cur.reporting_year || (b.release.reporting_year === cur.reporting_year && Date.parse(b.issued_at) <= new Date(cur.issued_at).getTime())))
      throw new HttpError(409, "older_than_held", { held: cur.reporting_year });
    const records = b.records.map(x => ({ nces_lea_id: x.nces_lea_id, jurisdiction: x.jurisdiction, name: x.name.trim(), city: x.city?.trim() || null,
      website: x.website && officialUrl(x.website.trim()) ? x.website.trim() : null }));
    const id = (await one(c, "SELECT eduos_load_federal_directory($1::jsonb, $2::jsonb) AS id", [JSON.stringify({ release_id: b.release.id, reporting_year: b.release.reporting_year,
      source_url: b.release.source_url, source_sha256: b.release.source_sha256, file_sha256: v.sha256, key_fingerprint: req.body.signature.keyFingerprint, issued_at: b.issued_at }), JSON.stringify(records)])).id;
    await audit(c, req, "receive", "federal_directory", id, `release=${b.release.id};year=${b.release.reporting_year};records=${records.length};sha256=${v.sha256}`);
    return { status: 201, data: { ...releaseOut(await held(c)), existing: false, linked: records.filter(r => r.website).length } };
  }));

  app.get("/api/directory/districts", requireSession, search, run(async (c, req) => {
    const state = String(req.query.state || "").toUpperCase(), q = req.query.q == null ? "" : req.query.q, offset = req.query.offset == null ? 0 : Number(req.query.offset);
    if (!STATES.has(state) || typeof q !== "string" || q.length > 120 || q.includes("\0") || !Number.isInteger(offset) || offset < 0 || offset > MAX_OFFSET || offset % PAGE)
      throw new HttpError(400, "invalid_query");
    // Neither the release metadata nor its rows may change between these two reads.
    await c.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('eduos:federal-directory:' || eduos_ctx_district()::text, 0))");
    const r = await held(c);
    if (!r) return { release: null, records: [], nextOffset: null };
    const list = await rows(c, `SELECT nces_lea_id,name,city,website FROM federal_directory_districts WHERE release_row=$1 AND jurisdiction=$2
        AND ($3::text = '' OR strpos(lower(name), lower($3)) > 0) ORDER BY lower(name), nces_lea_id LIMIT $4 OFFSET $5`, [r.id, state, q.trim(), PAGE + 1, offset]);
    return { release: { reportingYear: r.reporting_year }, records: list.slice(0, PAGE).map(x => ({ ncesId: x.nces_lea_id, name: x.name, city: x.city, website: x.website })),
      nextOffset: list.length > PAGE && offset + PAGE <= MAX_OFFSET ? offset + PAGE : null };
  }));
}
