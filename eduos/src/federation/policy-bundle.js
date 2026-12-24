// FED-05: signed, versioned policy bundles from Master Control to a district.
//
// Master Control signs one bundle per district per release (Ed25519 and, since
// SEC-09, ML-DSA-65 over canonical JSON, both keys derived from
// MC_POLICY_SIGNING_SECRET). A district's EduOS checks it against the public
// key it was given (MC_POLICY_PUBLIC_KEY) and that it is addressed to that
// district. Pure functions; no I/O.
import crypto from "node:crypto";

export const BUNDLE_FORMAT = "eduos-policy-bundle-1";
const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");
const PKCS8_ML_DSA_65 = Buffer.from("3034020100300b060960864801650304031204228020", "hex"); // seed-only form, RFC 9881
const PQ_ALG = "ML-DSA-65";
const LABEL = "eduos-master-control-policy-signing-v1";
/**
 * SEC-09: files with only an Ed25519 signature are accepted until 31 December 2027
 * has ended everywhere. Once it has, delete the single-key paths and their tests.
 */
export const OLDER_SIGNATURE_ENDS = Date.UTC(2028, 0, 1, 12);

export function canonical(v) {
  if (v === null || typeof v !== "object") {
    if (typeof v === "number" && !Number.isFinite(v)) throw new TypeError("non-finite number");
    return JSON.stringify(v ?? null);
  }
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  return `{${Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
}
export const sha256 = s => crypto.createHash("sha256").update(s).digest("hex");
export const fingerprintOf = spkiB64 => sha256(Buffer.from(spkiB64, "base64")).slice(0, 32);

/** A private key from its 32-byte seed, with its public half as base64 SPKI. */
function keyFrom(prefix, seed) {
  const key = crypto.createPrivateKey({ key: Buffer.concat([prefix, seed]), format: "der", type: "pkcs8" });
  const spki = crypto.createPublicKey(key).export({ type: "spki", format: "der" }).toString("base64");
  return { private: key, public: spki, fingerprint: fingerprintOf(spki) };
}

/**
 * SEC-09: a signer's Ed25519 key and ML-DSA-65 key, both from one secret.
 * `fingerprint` is the Ed25519 one: it names the signer in signatures, registries
 * and revocation lists, as it did before the second key. `public` and
 * `fullFingerprint` hold both halves joined by a dot, for people to copy and compare.
 */
export function signerKeys(secret, label) {
  const seed = l => crypto.createHmac("sha256", secret).update(l).digest();
  const ed = keyFrom(PKCS8_ED25519, seed(label)), pq = keyFrom(PKCS8_ML_DSA_65, seed(`${label}/ml-dsa-65`));
  return { private: ed.private, public: `${ed.public}.${pq.public}`, fingerprint: ed.fingerprint, fullFingerprint: `${ed.fingerprint}.${pq.fingerprint}`, pq };
}

/** Signing keys from the secret, or null when it isn't set. */
export function bundleKeys(secret) {
  if (!secret) return null;
  if (secret.length < 32) throw new Error("MC_POLICY_SIGNING_SECRET must be at least 32 characters");
  return signerKeys(secret, LABEL);
}

/** The signatures of a text, Ed25519 then ML-DSA-65, joined by a dot: for formats that keep them as one string. */
export const signText = (text, keys) => [keys.private, keys.pq.private].map(k => crypto.sign(null, Buffer.from(text), k).toString("base64")).join(".");
/** Whether every key in a parsed public key signed the text, with no signature missing or left over. */
export function checkText(text, signature, trusted) {
  const keys = trusted.pq ? [trusted.key, trusted.pq.key] : [trusted.key], values = String(signature).split(".");
  try { return values.length === keys.length && keys.every((k, i) => crypto.verify(null, Buffer.from(text), k, Buffer.from(values[i], "base64"))); } catch { return false; }
}

/** Add the signature to a body. Versions before SEC-09 ignore `pq`. */
export function signBody(body, keys) {
  const text = canonical(body), data = Buffer.from(text);
  return { ...body, signature: { alg: "Ed25519", keyFingerprint: keys.fingerprint, sha256: sha256(text), value: crypto.sign(null, data, keys.private).toString("base64"),
    ...(keys.pq && { pq: { alg: PQ_ALG, keyFingerprint: keys.pq.fingerprint, value: crypto.sign(null, data, keys.pq.private).toString("base64") } }) } };
}

/**
 * Check a signed body against a trusted key (parsePublicKey). Returns {ok, body, sha256}
 * or {ok:false, reason}: malformed, altered, wrong_key, bad_signature,
 * missing_quantum_safe_signature, older_signature_ended. When the signer's ML-DSA-65
 * key is known both signatures must pass, so removing the second one never helps a
 * forger. `at` is when the file was accepted: now, unless it is one already kept.
 */
export function checkBody(pkg, trusted, at = Date.now()) {
  const { signature, ...body } = pkg;
  if (!signature || signature.alg !== "Ed25519" || typeof signature.value !== "string" || typeof signature.sha256 !== "string") return { ok: false, reason: "malformed" };
  let text; try { text = canonical(body); } catch { return { ok: false, reason: "malformed" }; }
  if (sha256(text) !== signature.sha256) return { ok: false, reason: "altered" };
  if (!trusted || signature.keyFingerprint !== trusted.fingerprint) return { ok: false, reason: "wrong_key" };
  const good = (key, value) => { try { return crypto.verify(null, Buffer.from(text), key, Buffer.from(value, "base64")); } catch { return false; } };
  if (!good(trusted.key, signature.value)) return { ok: false, reason: "bad_signature" };
  if (trusted.pq) {
    const pq = signature.pq;
    if (!pq) return { ok: false, reason: "missing_quantum_safe_signature" };
    if (pq.alg !== PQ_ALG || typeof pq.value !== "string") return { ok: false, reason: "malformed" };
    if (pq.keyFingerprint !== trusted.pq.fingerprint) return { ok: false, reason: "wrong_key" };
    if (!good(trusted.pq.key, pq.value)) return { ok: false, reason: "bad_signature" };
  } else if (at >= OLDER_SIGNATURE_ENDS) return { ok: false, reason: "older_signature_ended" };
  return { ok: true, body, sha256: signature.sha256 };
}

export function signBundle(body, keys) {
  if (body?.format !== BUNDLE_FORMAT) throw new TypeError("not a policy bundle");
  if (!keys) throw new Error("policy_signing_not_configured");
  return signBody(body, keys);
}

function publicHalf(input, type) {
  const key = crypto.createPublicKey(input);
  if (key.asymmetricKeyType !== type) throw new TypeError("wrong key type");
  const spki = key.export({ type: "spki", format: "der" }).toString("base64");
  return { key, spki, fingerprint: fingerprintOf(spki) };
}

/**
 * Parse a configured public key: base64 SPKI DER (Ed25519, or Ed25519 and
 * ML-DSA-65 joined by a dot), or an Ed25519 PEM block.
 */
export function parsePublicKey(text) {
  if (!text) return null;
  try {
    if (/BEGIN PUBLIC KEY/.test(text)) { const ed = publicHalf(text, "ed25519"); return { ...ed, fullFingerprint: ed.fingerprint, pq: null }; }
    const parts = text.trim().split("."), der = p => ({ key: Buffer.from(p, "base64"), format: "der", type: "spki" });
    if (parts.length > 2) return null;
    const ed = publicHalf(der(parts[0]), "ed25519");
    if (parts.length === 1) return { ...ed, fullFingerprint: ed.fingerprint, pq: null };
    const pq = publicHalf(der(parts[1]), PQ_ALG.toLowerCase());
    return { ...ed, spki: `${ed.spki}.${pq.spki}`, fullFingerprint: `${ed.fingerprint}.${pq.fingerprint}`, pq };
  } catch { return null; }
}

/**
 * Check a bundle against the trusted public key. Returns {ok, body} or
 * {ok:false, reason}: not_a_policy_bundle, or checkBody's.
 */
export function verifyBundle(pkg, trusted, at) {
  if (!pkg || typeof pkg !== "object" || pkg.format !== BUNDLE_FORMAT) return { ok: false, reason: "not_a_policy_bundle" };
  const v = checkBody(pkg, trusted, at);
  if (!v.ok) return v;
  const { body } = v;
  const ok = Number.isInteger(body.version) && body.version >= 1 && typeof body.bundle_id === "string" && body.district && typeof body.district.tenant_ref === "string"
    && Array.isArray(body.policies) && body.policies.every(p => p && typeof p.id === "string" && Object.hasOwn(p, "value"));
  return ok ? v : { ok: false, reason: "malformed" };
}
