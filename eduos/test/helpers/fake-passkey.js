// A software passkey for tests (WATCH-01 slice 1b): makes the answers a
// browser's navigator.credentials.create() and .get() return, with a real
// P-256, RSA or ML-DSA key, so src/webauthn.js is checked against real signatures.
import crypto from "node:crypto";

const b64 = buf => Buffer.from(buf).toString("base64url");
const sha256 = data => crypto.createHash("sha256").update(data).digest();

// Just enough CBOR to write an attestation object and a COSE key.
function head(major, n) {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  if (n < 65536) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b; }
  const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(n, 1); return b;
}
export function cbor(v) {
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === "string") { const s = Buffer.from(v, "utf8"); return Buffer.concat([head(3, s.length), s]); }
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error("unsupported");
}

export function fakePasskey({ rpId, origin, kind = "ec" } = {}) {
  const mlDsa = { "ml-dsa-65": -49, "ml-dsa-44": -48 }[kind];
  const { privateKey, publicKey } = mlDsa ? crypto.generateKeyPairSync(kind) : kind === "rsa" ? crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }) : crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const cose = mlDsa ? new Map([[1, 7], [3, mlDsa], [-1, Buffer.from(jwk.pub, "base64url")]]) : kind === "rsa"
    ? new Map([[1, 3], [3, -257], [-1, Buffer.from(jwk.n, "base64url")], [-2, Buffer.from(jwk.e, "base64url")]])
    : new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")]]);
  const credentialId = crypto.randomBytes(32);
  let counter = 0;
  const authData = ({ flags = 0x05, count = counter, attested = false, rp = rpId } = {}) => {
    const c = Buffer.alloc(4); c.writeUInt32BE(count);
    const parts = [sha256(rp), Buffer.from([flags | (attested ? 0x40 : 0)]), c];
    if (attested) { const len = Buffer.alloc(2); len.writeUInt16BE(credentialId.length); parts.push(Buffer.alloc(16), len, credentialId, cbor(cose)); }
    return Buffer.concat(parts);
  };
  const clientData = (type, challenge, o = origin) => Buffer.from(JSON.stringify({ type, challenge, origin: o, crossOrigin: false }));
  return {
    id: b64(credentialId),
    /** navigator.credentials.create()'s answer to these options. */
    create(challenge, { flags, origin: o, rp } = {}) {
      const attestationObject = cbor(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", authData({ flags, count: 0, attested: true, rp })]]));
      return { id: b64(credentialId), rawId: b64(credentialId), type: "public-key",
        response: { clientDataJSON: b64(clientData("webauthn.create", challenge, o)), attestationObject: b64(attestationObject) } };
    },
    /** navigator.credentials.get()'s answer; the counter goes up unless count is given. */
    get(challenge, { count, flags, origin: o, userHandle, rp } = {}) {
      counter = count ?? counter + 1;
      const data = authData({ flags, count: counter, rp });
      const client = clientData("webauthn.get", challenge, o);
      const signature = crypto.sign(mlDsa ? null : "sha256", Buffer.concat([data, sha256(client)]), mlDsa || kind === "rsa" ? privateKey : { key: privateKey, dsaEncoding: "der" });
      return { id: b64(credentialId), rawId: b64(credentialId), type: "public-key",
        response: { clientDataJSON: b64(client), authenticatorData: b64(data), signature: b64(signature), ...(userHandle ? { userHandle } : {}) } };
    }
  };
}
