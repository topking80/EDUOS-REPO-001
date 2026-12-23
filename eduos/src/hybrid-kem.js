// SEC-09: a secret key only the holder of a public key pair can work out again,
// from X25519 and ML-KEM-768 together, so it holds while either of them does.
//
// A public pair is the two keys (base64 SPKI) joined by a dot. HKDF-SHA256 gets
// both shared secrets, and through a hash both public keys and both exchange
// values, as NIST SP 800-227 asks when two key exchanges are combined.
import crypto from "node:crypto";

const PKCS8_X25519 = Buffer.from("302e020100300506032b656e04220420", "hex");
const PKCS8_ML_KEM_768 = Buffer.from("3054020100300b060960864801650304040204428040", "hex"); // seed-only form, RFC 9935
const b64 = b => Buffer.from(b).toString("base64");
const spki = k => b64(k.export({ type: "spki", format: "der" }));
const pkcs8 = (prefix, seed) => crypto.createPrivateKey({ key: Buffer.concat([prefix, seed]), format: "der", type: "pkcs8" });
function publicKey(text, type) {
  const key = crypto.createPublicKey({ key: Buffer.from(text, "base64"), format: "der", type: "spki" });
  if (key.asymmetricKeyType !== type) throw new TypeError("wrong key type");
  return key;
}

/** Both private keys from one 32-byte seed, and the public pair. The seed can't be worked out from either key. */
export function hybridKeys(seed, label) {
  const derive = (name, n) => Buffer.from(crypto.hkdfSync("sha256", seed, Buffer.alloc(0), `${label}/${name}`, n));
  const x = pkcs8(PKCS8_X25519, derive("x25519", 32)), kem = pkcs8(PKCS8_ML_KEM_768, derive("ml-kem-768", 64));
  return { x, kem, public: `${spki(crypto.createPublicKey(x))}.${spki(crypto.createPublicKey(kem))}` };
}

function combine({ kemSecret, xSecret, epk, kemCt, pair, salt, label }) {
  const seen = crypto.createHash("sha256").update(JSON.stringify([epk, kemCt, pair])).digest();
  return Buffer.from(crypto.hkdfSync("sha256", Buffer.concat([kemSecret, xSecret]), salt, Buffer.concat([Buffer.from(label), seen]), 32));
}

/** A new 32-byte key for the holder of `pair`, and the two values (base64) that let them work it out. */
export function wrapFor(pair, salt, label) {
  const parts = String(pair).split(".");
  if (parts.length !== 2) throw new TypeError("not a key pair");
  const x = publicKey(parts[0], "x25519"), kem = publicKey(parts[1], "ml-kem-768"), eph = crypto.generateKeyPairSync("x25519");
  const { sharedKey, ciphertext } = crypto.encapsulate(kem);
  const epk = spki(eph.publicKey), kemCt = b64(ciphertext);
  return { epk, kemCt, key: combine({ kemSecret: sharedKey, xSecret: crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: x }), epk, kemCt, pair, salt, label }) };
}

/** The same key again, from the private keys (hybridKeys). */
export function unwrap(keys, { epk, kemCt }, salt, label) {
  return combine({ kemSecret: crypto.decapsulate(keys.kem, Buffer.from(kemCt, "base64")),
    xSecret: crypto.diffieHellman({ privateKey: keys.x, publicKey: publicKey(epk, "x25519") }), epk, kemCt, pair: keys.public, salt, label });
}
