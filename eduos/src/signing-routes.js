// SIGN-01: user verification for signings (owner decision, 6 December). Before
// a person signs an agreement they sign in again with the district's own
// sign-in provider; the proof is a short-lived, single-use row tied to the
// user, the session and the exact agreement (db/247). The signing route sends
// that proof's id with the signature, and the database refuses a signature
// without it.
//
//   POST /api/signing/verifications   {kind, subject, next?}  -> {authorizeUrl, expiresAt}
//     kind permission_slip: subject {slipId, studentId, decision: granted | declined}
//   The person's browser then goes to authorizeUrl, signs in again, and comes
//   back to `next` ("/" or "/app/") with ?verification=<id>.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf, beginSigningVerification } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, one, validId, HttpError, sendError } from "./role-app-util.js";

// A new kind adds a case here and in the route's check below, never a lookup by the client's string.
// Each kind says who may sign and returns the hash of the exact terms (computed
// in the database, the same function the signature trigger uses).
const KINDS = {
  permission_slip: async (c, a, s) => {
    if (a.role !== "parent") throw new HttpError(403, "guardian_only");
    if (!s || typeof s !== "object" || !validId(s.slipId) || !validId(s.studentId) || !["granted", "declined"].includes(s.decision)) throw new HttpError(400, "invalid_signing_subject");
    if (!(await one(c, "SELECT eduos_is_linked_student($1) AS ok", [s.studentId]))?.ok) throw new HttpError(404, "signing_subject_not_found");
    const r = await one(c, "SELECT eduos_slip_signing_sha256($1,$2,$3) AS sha", [s.slipId, s.studentId, s.decision]);
    return r?.sha ?? null;
  },
  trip_permission: async (c, a, s) => {
    if (a.role !== "parent") throw new HttpError(403, "guardian_only");
    if (!s || typeof s !== "object" || !validId(s.permissionId) || !["granted", "declined"].includes(s.decision)) throw new HttpError(400, "invalid_signing_subject");
    // RLS hides another family's row, so it reads as not found.
    const p = await one(c, "SELECT student_id FROM trip_permissions WHERE id=$1 AND district_id=$2", [s.permissionId, a.districtId]);
    if (!p || !(await one(c, "SELECT eduos_pickup_family($1) AS ok", [p.student_id]))?.ok) throw new HttpError(404, "signing_subject_not_found");
    const r = await one(c, "SELECT eduos_trip_signing_sha256($1,$2) AS sha", [s.permissionId, s.decision]);
    return r?.sha ?? null;
  }
};

export function registerSigningRoutes(app) {
  // Per account, after requireSession (test/limiter-order.test.js).
  const limit = rateLimit({ windowMs: 60000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `signing:${req.actor?.userId}` });
  app.post("/api/signing/verifications", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!a.districtId || !a.sessionId) return res.status(403).json({ error: "district_session_required" });
    if (typeof b.kind !== "string" || !["permission_slip", "trip_permission"].includes(b.kind) || (b.next !== undefined && !["/", "/app/"].includes(b.next))
      || Object.keys(b).some(k => !["kind", "subject", "next"].includes(k))) return res.status(400).json({ error: "invalid_signing_request" });
    try {
      const sha = await withTenantTransaction(a, async c => {
        const h = await (b.kind === "permission_slip" ? KINDS.permission_slip : KINDS.trip_permission)(c, a, b.subject);
        if (!h) throw new HttpError(404, "signing_subject_not_found");
        await audit(c, req, "verify_request", "signing_verification", null, `kind=${b.kind}`);
        return h;
      });
      const data = await beginSigningVerification(a, b.kind, sha, b.next);
      res.setHeader("Cache-Control", "no-store");
      res.status(201).json({ data: { authorizeUrl: data.url, expiresAt: data.expiresAt } });
    } catch (e) { sendError(res, next, e); }
  });
}
