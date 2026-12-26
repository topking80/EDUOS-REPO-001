// TC-06: the signed history transfer package (pure; shared by the sending and
// receiving sides and their tests).
//
// When a student moves to another district, the old district's records office
// makes a package of the student's eligible history and sends it through its
// usual records channel; the new district's records office checks and accepts
// it (TC-06b). The package is canonical JSON signed with this deployment's
// Ed25519 and (SEC-09) ML-DSA-65 transfer keys, derived from
// HISTORY_TRANSFER_SIGNING_SECRET (or PORTFOLIO_SIGNING_SECRET); no private key
// is stored. The receiving side shows one fingerprint of both keys, so it can
// be confirmed with the sending district before anything is accepted.
import { signerKeys, signBody, checkBody, parsePublicKey, sha256 } from "./federation/policy-bundle.js";

export const TRANSFER_FORMAT = "eduos-history-transfer-1";

/** One 32-character number for a signer, short enough to read over the phone. For a pair it covers both keys. */
const oneFingerprint = key => key.pq ? sha256(Buffer.concat(key.spki.split(".").map(p => Buffer.from(p, "base64")))).slice(0, 32) : key.fingerprint;

/** The deployment's transfer signing keys, or null when no secret is set (transfers then stay off). */
export function transferKeys(secret = process.env.HISTORY_TRANSFER_SIGNING_SECRET || process.env.PORTFOLIO_SIGNING_SECRET || "") {
  if (!secret) return null;
  if (secret.length < 32) throw new Error("HISTORY_TRANSFER_SIGNING_SECRET must be at least 32 characters");
  const signer = signerKeys(secret, "eduos-history-transfer-signing-v1");
  // An EduOS from before SEC-09 shows the Ed25519 key's own fingerprint.
  return { signer, fingerprint: oneFingerprint(parsePublicKey(signer.public)), olderFingerprint: signer.fingerprint };
}

/** Sign a package body. */
export function signTransfer(body, keys) {
  if (body?.format !== TRANSFER_FORMAT) throw new TypeError("not a transfer package");
  if (!keys) throw new Error("transfer_signing_not_configured");
  const signed = signBody(body, keys.signer), [publicKey, pqPublicKey] = keys.signer.public.split(".");
  return { ...signed, signature: { ...signed.signature, publicKey, pq: { ...signed.signature.pq, publicKey: pqPublicKey } } };
}

/**
 * Check a package: format, hash and signatures, against the keys it carries.
 * Returns the body and the signer's fingerprint, which a person still has to
 * confirm. `quantumSafe` is false for a file signed before SEC-09; `keyId`
 * names the signer's Ed25519 key, the same in both kinds.
 */
export function verifyTransfer(pkg) {
  if (!pkg || typeof pkg !== "object" || pkg.format !== TRANSFER_FORMAT || !pkg.signature) return { ok: false, reason: "not_a_transfer_package" };
  const { publicKey, pq } = pkg.signature;
  if (typeof publicKey !== "string" || publicKey.includes(".")) return { ok: false, reason: "malformed" };
  const key = parsePublicKey(pq ? `${publicKey}.${pq.publicKey}` : publicKey);
  if (!key) return { ok: false, reason: "malformed" };
  const v = checkBody(pkg, key);
  if (!v.ok) return { ok: false, reason: v.reason === "wrong_key" ? "altered" : v.reason };
  return { ok: true, body: v.body, fingerprint: oneFingerprint(key), keyId: key.fingerprint, quantumSafe: Boolean(key.pq) };
}

/** Which kinds go on the records office's authority, and which need the family's agreement. */
export const RECORD_KINDS = ["official_record", "teacher_artifact", "system_milestone"];
export const FAMILY_KINDS = ["family_memory", "student_portfolio"];
export const TRANSFER_BASES = ["enrollment_request", "records_request", "family_request", "other"];

const ENTRY_TYPES = ["achievement", "project", "coursework", "reflection", "event", "portfolio_artifact", "educator_note", "system_milestone"];
const SOURCES = ["student", "guardian", "teacher", "school", "district", "sis", "system", "other"];
const AUDIENCES = ["student", "family", "classroom", "school"];
const str = (v, max, min = 0) => typeof v === "string" && v.trim().length >= min && v.length <= max;
const isDate = v => typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v));
export const MAX_TRANSFER_ITEMS = 2000;

/**
 * The receiving side's reading of a verified package body: what it says about
 * the sender and the student, and each item ready to be added if accepted.
 * Anything that doesn't fit the format is refused as a whole (it was signed
 * that way, so it isn't something to repair here).
 */
export function readTransfer(body) {
  const b = body || {}, src = b.source || {}, st = b.student || {};
  if (!str(b.packageId, 64, 1) || !isDate(b.createdAt) || !str(src.districtName, 200, 1) || !str(String(src.districtId ?? ""), 64, 1)
      || !str(st.name, 200, 1) || !Array.isArray(b.items) || b.items.length > MAX_TRANSFER_ITEMS) return { ok: false, reason: "malformed" };
  const items = [];
  for (const i of b.items) {
    if (!i || typeof i !== "object" || !str(i.sourceEntryId, 64, 1) || !Number.isInteger(i.revision) || i.revision < 1
        || !ENTRY_TYPES.includes(i.type) || ![...RECORD_KINDS, ...FAMILY_KINDS].includes(i.kind) || !str(i.title, 180, 1)
        || !(i.body === undefined || i.body === null || typeof i.body === "string") || !isDate(i.occurredAt)
        || !(i.schoolYear === undefined || i.schoolYear === null || str(i.schoolYear, 32))
        || !(i.photos === undefined || Array.isArray(i.photos))) return { ok: false, reason: "malformed" };
    if (FAMILY_KINDS.includes(i.kind) && b.includes?.familyItems !== true) return { ok: false, reason: "malformed" };
    // Photos aren't in the file; keep what they showed with the item.
    const photos = (i.photos || []).map(p => [p?.description, p?.caption].filter(x => typeof x === "string" && x.trim()).join(": ").slice(0, 300)).filter(Boolean);
    let text = typeof i.body === "string" ? i.body : "";
    if (photos.length) text += `${text ? "\n\n" : ""}Photos (not transferred): ${photos.join("; ")}`;
    items.push({ sourceEntryId: i.sourceEntryId, revision: i.revision, type: i.type, kind: i.kind, title: i.title.trim(),
      body: text.slice(0, 12000), occurredAt: new Date(i.occurredAt).toISOString(), schoolYear: i.schoolYear?.trim() || null,
      source: SOURCES.includes(i.source) ? i.source : "other", audience: AUDIENCES.includes(i.audience) ? i.audience : null,
      author: str(i.author, 200, 1) ? i.author.trim() : null });
  }
  const meta = { packageId: b.packageId, packagedAt: new Date(b.createdAt).toISOString(), sourceDistrictId: String(src.districtId),
    sourceDistrictName: src.districtName.trim(), sourceSchoolName: str(src.schoolName, 200) ? src.schoolName.trim() : "",
    addressedTo: str(b.receiving?.name, 200, 1) ? b.receiving.name.trim() : null,
    basis: str(b.basis?.kind, 40, 1) ? b.basis.kind : "other", basisNote: str(b.basis?.note, 500) ? b.basis.note.trim() : "",
    includesFamily: b.includes?.familyItems === true, studentName: st.name.trim(),
    studentNumber: str(st.localStudentNumber, 100, 1) ? st.localStudentNumber.trim() : null,
    studentGrade: st.gradeLevel === null || st.gradeLevel === undefined ? null : String(st.gradeLevel).slice(0, 20) };
  return { ok: true, meta, items };
}
