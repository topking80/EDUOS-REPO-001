// SIGN-01: user verification for signings (owner decision, 6 December). Before
// a person signs an agreement they sign in again with the district's own
// sign-in provider; the proof is a short-lived, single-use row tied to the
// user, the session and the exact agreement (db/247). The signing route sends
// that proof's id with the signature, and the database refuses a signature
// without it.
//
//   POST /api/signing/verifications   {kind, subject, next?, appRedirect?}  -> {authorizeUrl, expiresAt}
//     kind permission_slip: subject {slipId, studentId, decision: granted | declined}
//     kind district_sports_slip: subject {slipId, studentId} (a yes; declining needs none)
//   The person's browser then goes to authorizeUrl, signs in again, and comes
//   back to `next` ("/" or "/app/") with ?verification=<id>. The phone app sends
//   next "native" and its appRedirect, which must be in NATIVE_APP_REDIRECT_URIS.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf, beginSigningVerification } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { config } from "./config.js";
import { audit, one, validId, HttpError, sendError } from "./role-app-util.js";
import { SERVICES } from "./sports-sharing.js";
import { MAX_VALID_DAYS } from "./federation/eligibility.js";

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
  district_sports_slip: async (c, a, s) => {
    if (a.role !== "parent") throw new HttpError(403, "guardian_only");
    if (!s || typeof s !== "object" || !validId(s.slipId) || !validId(s.studentId)) throw new HttpError(400, "invalid_signing_subject");
    // The definer returns nothing unless this is their own child (custody applied) and the slip is open.
    return (await one(c, "SELECT eduos_sports_slip_signing_sha256($1,$2) AS sha", [s.slipId, s.studentId]))?.sha ?? null;
  },
  trip_permission: async (c, a, s) => {
    if (a.role !== "parent") throw new HttpError(403, "guardian_only");
    if (!s || typeof s !== "object" || !validId(s.permissionId) || !["granted", "declined"].includes(s.decision)) throw new HttpError(400, "invalid_signing_subject");
    // RLS hides another family's row, so it reads as not found.
    const p = await one(c, "SELECT student_id FROM trip_permissions WHERE id=$1 AND district_id=$2", [s.permissionId, a.districtId]);
    if (!p || !(await one(c, "SELECT eduos_pickup_family($1) AS ok", [p.student_id]))?.ok) throw new HttpError(404, "signing_subject_not_found");
    const r = await one(c, "SELECT eduos_trip_signing_sha256($1,$2) AS sha", [s.permissionId, s.decision]);
    return r?.sha ?? null;
  },
  media_consent: async (c, a, s) => {
    if (a.role !== "parent") throw new HttpError(403, "guardian_only");
    if (!s || typeof s !== "object" || !validId(s.mediaAssetId) || !validId(s.studentId)) throw new HttpError(400, "invalid_signing_subject");
    // Their own child, registered on this item (RLS shows a family only its own child's row).
    const own = await one(c, "SELECT 1 AS ok FROM activity_media_participants WHERE media_asset_id=$1 AND student_id=$2 AND district_id=$3", [s.mediaAssetId, s.studentId, a.districtId]);
    if (!own || !(await one(c, "SELECT eduos_is_linked_student($1) AS ok", [s.studentId]))?.ok) throw new HttpError(404, "signing_subject_not_found");
    return (await one(c, "SELECT eduos_media_signing_sha256($1,$2) AS sha", [s.mediaAssetId, s.studentId]))?.sha ?? null;
  },
  classroom_media_consent: async (c, a, s) => {
    if (a.role !== "parent") throw new HttpError(403, "guardian_only");
    if (!s || typeof s !== "object" || !validId(s.assetId) || !validId(s.studentId)) throw new HttpError(400, "invalid_signing_subject");
    // The definer returns nothing unless this is their own child, on this asset's roster.
    return (await one(c, "SELECT eduos_classroom_media_signing_sha256($1,$2) AS sha", [s.assetId, s.studentId]))?.sha ?? null;
  },
  wellbeing_consent: async (c, a, s) => {
    if (!s || typeof s !== "object" || !validId(s.studentId) || typeof s.noticeVersion !== "string") throw new HttpError(400, "invalid_signing_subject");
    if (!(await one(c, "SELECT eduos_is_linked_student($1) AS ok", [s.studentId]))?.ok) throw new HttpError(404, "signing_subject_not_found");
    // Nothing for a notice version that is no longer the current one.
    return (await one(c, "SELECT eduos_wellbeing_signing_sha256($1,$2) AS sha", [s.studentId, s.noticeVersion]))?.sha ?? null;
  },
  athlete_sharing: async (c, a, s) => {
    if (a.role !== "parent") throw new HttpError(403, "guardian_only");
    if (!s || typeof s !== "object" || !validId(s.studentId) || !SERVICES.includes(s.service)) throw new HttpError(400, "invalid_signing_subject");
    if (!(await one(c, "SELECT eduos_is_family_of($1) AS ok", [s.studentId]))?.ok) throw new HttpError(404, "signing_subject_not_found");
    return (await one(c, "SELECT eduos_sharing_signing_sha256($1,$2) AS sha", [s.studentId, s.service]))?.sha ?? null;
  },
  association_consent: async (c, a, s) => {
    if (a.role !== "parent") throw new HttpError(403, "guardian_only");
    if (!s || typeof s !== "object" || !validId(s.studentId) || !validId(s.agreementId)) throw new HttpError(400, "invalid_signing_subject");
    if (!(await one(c, "SELECT eduos_is_family_of($1) AS ok", [s.studentId]))?.ok) throw new HttpError(404, "signing_subject_not_found");
    return (await one(c, "SELECT eduos_association_signing_sha256($1,$2) AS sha", [s.studentId, s.agreementId]))?.sha ?? null;
  },
  eligibility_attestation: async (c, a, s) => {
    if (!s || typeof s !== "object" || !validId(s.activityId) || !validId(s.agreementId) || !Number.isInteger(s.validDays) || s.validDays < 1 || s.validDays > MAX_VALID_DAYS) throw new HttpError(400, "invalid_signing_subject");
    const team = await one(c, "SELECT id, school_id FROM school_activities WHERE id=$1 AND district_id=$2 AND kind='sport'", [s.activityId, a.districtId]);
    if (!team) throw new HttpError(404, "signing_subject_not_found");
    if (!(await one(c, "SELECT eduos_is_athletic_director($1) AS ok", [team.school_id]))?.ok) throw new HttpError(403, "athletic_director_only");
    // The same UTC date the attestation route stamps it with.
    return (await one(c, "SELECT eduos_attestation_signing_sha256($1,$2,d,d + $3::int) AS sha FROM (SELECT (now() AT TIME ZONE 'UTC')::date AS d) t", [team.id, s.agreementId, s.validDays]))?.sha ?? null;
  }
};

// Never dispatch on the client's string: each known kind is named here.
const handlerFor = kind => kind === "permission_slip" ? KINDS.permission_slip
  : kind === "district_sports_slip" ? KINDS.district_sports_slip
  : kind === "trip_permission" ? KINDS.trip_permission
  : kind === "media_consent" ? KINDS.media_consent
  : kind === "classroom_media_consent" ? KINDS.classroom_media_consent
  : kind === "wellbeing_consent" ? KINDS.wellbeing_consent
  : kind === "athlete_sharing" ? KINDS.athlete_sharing
  : kind === "association_consent" ? KINDS.association_consent
  : kind === "eligibility_attestation" ? KINDS.eligibility_attestation : null;

export function registerSigningRoutes(app) {
  // Per account, after requireSession (test/limiter-order.test.js).
  const limit = rateLimit({ windowMs: 60000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `signing:${req.actor?.userId}` });
  app.post("/api/signing/verifications", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!a.districtId || !a.sessionId) return res.status(403).json({ error: "district_session_required" });
    if (typeof b.kind !== "string" || !handlerFor(b.kind) || (b.next !== undefined && !["/", "/app/", "native"].includes(b.next))
      || (b.next === "native" ? !config.nativeAppRedirectUris.includes(b.appRedirect) : b.appRedirect !== undefined)
      || Object.keys(b).some(k => !["kind", "subject", "next", "appRedirect"].includes(k))) return res.status(400).json({ error: "invalid_signing_request" });
    try {
      const sha = await withTenantTransaction(a, async c => {
        const h = await handlerFor(b.kind)(c, a, b.subject);
        if (!h) throw new HttpError(404, "signing_subject_not_found");
        await audit(c, req, "verify_request", "signing_verification", null, `kind=${b.kind}`);
        return h;
      });
      const data = await beginSigningVerification(a, b.kind, sha, b.next, b.appRedirect);
      res.setHeader("Cache-Control", "no-store");
      res.status(201).json({ data: { authorizeUrl: data.url, expiresAt: data.expiresAt } });
    } catch (e) { sendError(res, next, e); }
  });
}
