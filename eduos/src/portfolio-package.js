// TEACH-05: the portable teacher package. Its manifest is canonical JSON,
// hashed with SHA-256 and, when PORTFOLIO_SIGNING_SECRET (32+ characters) is
// set, signed with this deployment's Ed25519 and (SEC-09) ML-DSA-65 keys, both
// derived from the secret; no private key is stored. The two signatures, and
// the two public keys, are kept joined by a dot. Any EduOS can check the hash
// and the signatures; a district still reviews what it lets in.
import { canonical, sha256 } from "./eden/crypto.js";
import { signerKeys, signText, parsePublicKey, checkText, OLDER_SIGNATURE_ENDS } from "./federation/policy-bundle.js";

export const FORMAT = "EDUOS-PORTFOLIO-1";

export function signingKeys(secret = process.env.PORTFOLIO_SIGNING_SECRET || "") {
  if (!secret) return null;
  if (secret.length < 32) throw new Error("PORTFOLIO_SIGNING_SECRET must be at least 32 characters");
  return signerKeys(secret, "eduos-portfolio-signing-v1");
}

/** Hash and (if keys are given) sign a manifest. */
export function seal(manifest, keys = signingKeys()) {
  if (manifest?.format !== FORMAT) throw new TypeError("not a portfolio manifest");
  const text = canonical(manifest);
  return { sha256: sha256(text), signature: keys ? signText(text, keys) : null, publicKey: keys ? keys.public : null };
}

/** Check a manifest against its hash and, if signed, its signature. */
export function check(manifest, { sha256: hash, signature = null, publicKey = null }) {
  let text; try { text = canonical(manifest); } catch { return { ok: false, signed: false }; }
  if (manifest?.format !== FORMAT || sha256(text) !== hash) return { ok: false, signed: false };
  if (!signature) return { ok: true, signed: false };
  const key = parsePublicKey(publicKey), ok = Boolean(key) && checkText(text, signature, key);
  return { ok, signed: true, quantumSafe: ok && Boolean(key.pq) };
}

/** Whether a package from outside (check's answer) has only the older signature and that no longer counts. One already kept here stays usable. */
export const olderSignatureEnded = v => v.signed && !v.quantumSafe && Date.now() >= OLDER_SIGNATURE_ENDS;

/** A sealed package as it goes into a file: versions before SEC-09 read `signature` and `publicKey`, and ignore `pq`. */
export function toFile({ manifest, sha256: hash, signature, publicKey }) {
  const [sig, pqSig] = (signature || "").split("."), [pub, pqPub] = (publicKey || "").split(".");
  return { manifest, sha256: hash, signature: sig || null, publicKey: pub || null, ...(pqSig && pqPub && { pq: { alg: "ML-DSA-65", signature: pqSig, publicKey: pqPub } }) };
}
/** The reverse. Anything off-format comes back as something check() refuses. */
export function fromFile(p) {
  const join = (a, b) => a && p.pq ? `${a}.${b}` : a || null;
  return { manifest: p.manifest, sha256: p.sha256, signature: join(p.signature, p.pq?.signature), publicKey: join(p.publicKey, p.pq?.publicKey) };
}

/** Plain text of an item, for the student-name check. */
export function itemText(item) {
  const b = item.body || {};
  if (item.kind === "lesson") return [item.title, b.objective, b.content].join("\n");
  if (item.kind === "unit") return [item.title, b.summary, ...(b.lessons || []).flatMap(l => [l.title, l.objective, l.content])].join("\n");
  return [item.title, b.summary, ...(b.items || []).flatMap(i => [i.title, i.description, i.equipment])].filter(Boolean).join("\n");
}
