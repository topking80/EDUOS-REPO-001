// WATCH-01 slice 1b: the WebAuthn (passkey) checks EduOS needs, with Node's own
// crypto and no extra dependency. EduOS asks for no attestation ("none"), so
// the attestation statement is never trusted or verified: a registration is
// checked for the challenge, origin, relying party, user presence and
// verification, and the credential's public key. Keys: ML-DSA-65 and ML-DSA-44
// (SEC-09, quantum-safe), ES256 (P-256) and RS256.
import crypto from "node:crypto";

/** In order of preference: a passkey provider makes the first kind it can. */
export const COSE_ALGS = [-49, -48, -7, -257];
const ML_DSA = { "-49": ["ML-DSA-65", 1952], "-48": ["ML-DSA-44", 1312] };
const b64url = buf => Buffer.from(buf).toString("base64url");
const sha256 = buf => crypto.createHash("sha256").update(buf).digest();

/** Decode one CBOR item from buf at offset. Returns [value, nextOffset]. Only the types WebAuthn uses. */
export function cborDecode(buf, offset = 0, depth = 0) {
  if (depth > 8) throw new Error("cbor too deep");
  if (offset >= buf.length) throw new Error("cbor truncated");
  const first = buf[offset++], major = first >> 5, info = first & 31;
  let len;
  if (info < 24) len = info;
  else if (info === 24) { len = buf.readUInt8(offset); offset += 1; }
  else if (info === 25) { len = buf.readUInt16BE(offset); offset += 2; }
  else if (info === 26) { len = buf.readUInt32BE(offset); offset += 4; }
  else if (info === 27) { const big = buf.readBigUInt64BE(offset); offset += 8; if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("cbor number too large"); len = Number(big); }
  else throw new Error("cbor indefinite lengths are not supported");
  switch (major) {
    case 0: return [len, offset];
    case 1: return [-1 - len, offset];
    case 2: case 3: {
      if (offset + len > buf.length) throw new Error("cbor truncated");
      const bytes = buf.subarray(offset, offset + len);
      return [major === 2 ? Buffer.from(bytes) : bytes.toString("utf8"), offset + len];
    }
    case 4: {
      if (len > 64) throw new Error("cbor array too long");
      const out = [];
      for (let i = 0; i < len; i++) { let v; [v, offset] = cborDecode(buf, offset, depth + 1); out.push(v); }
      return [out, offset];
    }
    case 5: {
      if (len > 64) throw new Error("cbor map too long");
      const out = new Map();
      for (let i = 0; i < len; i++) { let k, v; [k, offset] = cborDecode(buf, offset, depth + 1); [v, offset] = cborDecode(buf, offset, depth + 1); out.set(k, v); }
      return [out, offset];
    }
    case 7: if (info === 20) return [false, offset]; if (info === 21) return [true, offset]; if (info === 22) return [null, offset];
  }
  throw new Error("cbor type not supported");
}

/** The authenticator data: relying party hash, flags, counter and (on registration) the credential. */
export function parseAuthData(buf) {
  if (buf.length < 37) throw new Error("authenticator data too short");
  const flags = buf[32];
  const out = { rpIdHash: buf.subarray(0, 32), up: Boolean(flags & 0x01), uv: Boolean(flags & 0x04), signCount: buf.readUInt32BE(33) };
  if (flags & 0x40) {
    if (buf.length < 55) throw new Error("authenticator data too short");
    const idLen = buf.readUInt16BE(53);
    if (idLen < 16 || idLen > 1023 || 55 + idLen > buf.length) throw new Error("credential id length");
    out.credentialId = Buffer.from(buf.subarray(55, 55 + idLen));
    const [key] = cborDecode(buf, 55 + idLen);
    out.publicKey = key;
  }
  return out;
}

/** A COSE public key as a JWK and its algorithm: ML-DSA (RFC 9964), P-256/ES256 or RSA/RS256. */
export function coseToJwk(cose) {
  if (!(cose instanceof Map)) throw new Error("credential public key");
  const kty = cose.get(1), alg = cose.get(3);
  if (kty === 2 && alg === -7 && cose.get(-1) === 1 && cose.get(-2)?.length === 32 && cose.get(-3)?.length === 32)
    return { alg, jwk: { kty: "EC", crv: "P-256", x: b64url(cose.get(-2)), y: b64url(cose.get(-3)) } };
  if (kty === 3 && alg === -257 && Buffer.isBuffer(cose.get(-1)) && cose.get(-1).length >= 256 && Buffer.isBuffer(cose.get(-2)))
    return { alg, jwk: { kty: "RSA", n: b64url(cose.get(-1)), e: b64url(cose.get(-2)) } };
  const [name, size] = kty === 7 && ML_DSA[alg] || [];
  if (name && cose.get(-1)?.length === size && Buffer.isBuffer(cose.get(-1))) return { alg, jwk: { kty: "AKP", alg: name, pub: b64url(cose.get(-1)) } };
  throw new Error("passkey key type not supported");
}

const fromB64url = (value, what, max = 16384) => {
  if (typeof value !== "string" || !value || value.length > max || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error(`${what} missing`);
  return Buffer.from(value, "base64url");
};

// The browser's client data: its type, our challenge, our origin, and not from an embedded frame.
function checkClientData(clientDataJSON, type, expected) {
  let client;
  try { client = JSON.parse(clientDataJSON.toString("utf8")); } catch { throw new Error("client data"); }
  if (client?.type !== type) throw new Error("client data type");
  if (typeof client.challenge !== "string" || !crypto.timingSafeEqual(sha256(client.challenge), sha256(expected.challenge))) throw new Error("challenge");
  if (client.origin !== expected.origin) throw new Error("origin");
  if (client.crossOrigin === true) throw new Error("cross-origin");
}
function checkAuthData(auth, expected) {
  if (!crypto.timingSafeEqual(auth.rpIdHash, sha256(expected.rpId))) throw new Error("relying party");
  if (!auth.up || !auth.uv) throw new Error("user verification");
}

/** The challenge a browser answered with, read before the full check so it can be looked up. */
export function clientChallenge(clientDataJSON) {
  try { const c = JSON.parse(fromB64url(clientDataJSON, "client data").toString("utf8")).challenge; return typeof c === "string" && c.length <= 128 ? c : null; }
  catch { return null; }
}

/** Check a new passkey (navigator.credentials.create's answer). */
export function verifyRegistration(credential, expected) {
  const r = credential?.response || {};
  const clientDataJSON = fromB64url(r.clientDataJSON, "client data");
  checkClientData(clientDataJSON, "webauthn.create", expected);
  const [att] = cborDecode(fromB64url(r.attestationObject, "attestation", 65536));
  if (!(att instanceof Map) || !Buffer.isBuffer(att.get("authData"))) throw new Error("attestation");
  const auth = parseAuthData(att.get("authData"));
  checkAuthData(auth, expected);
  if (!auth.credentialId || b64url(auth.credentialId) !== credential.id) throw new Error("credential id");
  const { alg, jwk } = coseToJwk(auth.publicKey);
  crypto.createPublicKey({ key: jwk, format: "jwk" }); // refuses a point off the curve
  return { credentialId: credential.id, alg, jwk, signCount: auth.signCount };
}

/** Check a passkey sign-in (navigator.credentials.get's answer) against the stored key and counter. */
export function verifyAssertion(credential, passkey, expected) {
  const r = credential?.response || {};
  const clientDataJSON = fromB64url(r.clientDataJSON, "client data");
  const authData = fromB64url(r.authenticatorData, "authenticator data");
  const signature = fromB64url(r.signature, "signature", 4500);
  checkClientData(clientDataJSON, "webauthn.get", expected);
  const auth = parseAuthData(authData);
  checkAuthData(auth, expected);
  const key = crypto.createPublicKey({ key: passkey.jwk, format: "jwk" });
  const signed = Buffer.concat([authData, sha256(clientDataJSON)]);
  const ok = passkey.alg === -7 ? crypto.verify("sha256", signed, { key, dsaEncoding: "der" }, signature)
    : passkey.alg === -257 ? crypto.verify("sha256", signed, { key, padding: crypto.constants.RSA_PKCS1_PADDING }, signature)
    : ML_DSA[passkey.alg] ? crypto.verify(null, signed, key, signature) : false;
  if (!ok) throw new Error("signature");
  // A counter that doesn't go up (when either side counts) means a copied key.
  if ((auth.signCount > 0 || passkey.signCount > 0) && auth.signCount <= passkey.signCount) throw new Error("counter");
  return { signCount: auth.signCount };
}
