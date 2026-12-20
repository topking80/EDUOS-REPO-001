// DIST-LINKS 03: the federal (NCES) district list as a signed file from Master
// Control to each district's EduOS (docs/product/dist-links-03-federal-district-list-on-picker.md).
//
// Master Control signs one directory release with the same Ed25519 key it signs
// policy bundles with (FED-05, MC_POLICY_SIGNING_SECRET); a district's EduOS
// checks it against MC_POLICY_PUBLIC_KEY. The file is the same for every
// district. Pure functions; no I/O.
import crypto from "node:crypto";
import { canonical, sha256 } from "./policy-bundle.js";

export const DIRECTORY_FORMAT = "eduos-district-directory-1";
export const MAX_RECORDS = 25000;
const JURISDICTIONS = new Set("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR VI GU AS MP".split(" "));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (v, max) => typeof v === "string" && v.trim().length >= 1 && v.length <= max;
const optText = (v, max) => v == null || (typeof v === "string" && v.length <= max);

export function signDirectory(body, keys) {
  if (body?.format !== DIRECTORY_FORMAT) throw new TypeError("not a district directory");
  if (!keys) throw new Error("policy_signing_not_configured");
  const t = canonical(body);
  return { ...body, signature: { alg: "Ed25519", keyFingerprint: keys.fingerprint, sha256: sha256(t), value: crypto.sign(null, Buffer.from(t), keys.private).toString("base64") } };
}

function wellFormed(body) {
  const r = body.release;
  if (!r || !UUID.test(String(r.id)) || !/^\d{4}-\d{4}$/.test(String(r.reporting_year)) || !text(r.source_url, 2048) || !/^https:\/\//.test(r.source_url)
      || !/^[0-9a-f]{64}$/.test(String(r.source_sha256)) || typeof body.issued_at !== "string" || Number.isNaN(Date.parse(body.issued_at))) return false;
  if (!Array.isArray(body.records) || body.records.length > MAX_RECORDS) return false;
  const seen = new Set();
  for (const x of body.records) {
    if (!x || !/^\d{7}$/.test(String(x.nces_lea_id)) || !JURISDICTIONS.has(x.jurisdiction) || !text(x.name, 512) || !optText(x.city, 128) || !optText(x.website, 2048)) return false;
    if (seen.has(x.nces_lea_id)) return false;
    seen.add(x.nces_lea_id);
  }
  return true;
}

/**
 * Check a directory file against the trusted public key. Returns {ok, body, sha256}
 * or {ok:false, reason}: not_a_district_directory, malformed, altered, wrong_key, bad_signature.
 * Same shape as verifyBundle, so verifyWithRing (key-ring.js) works with it.
 */
export function verifyDirectory(pkg, trusted) {
  if (!pkg || typeof pkg !== "object" || pkg.format !== DIRECTORY_FORMAT) return { ok: false, reason: "not_a_district_directory" };
  const { signature, ...body } = pkg;
  if (!signature || signature.alg !== "Ed25519" || typeof signature.value !== "string" || typeof signature.sha256 !== "string") return { ok: false, reason: "malformed" };
  let t; try { t = canonical(body); } catch { return { ok: false, reason: "malformed" }; }
  if (sha256(t) !== signature.sha256) return { ok: false, reason: "altered" };
  if (!trusted || signature.keyFingerprint !== trusted.fingerprint) return { ok: false, reason: "wrong_key" };
  let good = false;
  try { good = crypto.verify(null, Buffer.from(t), trusted.key, Buffer.from(signature.value, "base64")); } catch { good = false; }
  if (!good) return { ok: false, reason: "bad_signature" };
  return wellFormed(body) ? { ok: true, body, sha256: signature.sha256 } : { ok: false, reason: "malformed" };
}
