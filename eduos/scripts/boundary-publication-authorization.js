import {createHash,createPublicKey,verify} from "node:crypto";
import {targetFingerprint} from "./nces-import-authorization.js";
const hex=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const sha=b=>createHash("sha256").update(b).digest("hex");
const decode=b=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b));
const hashes=["archiveSha256","crosswalkSha256","normalizedSha256","validationSha256","preflightSha256"];
export function verifyBoundaryPublication({approvalBytes,publicKey,databaseUrl,expected,now=Date.now()}){
 if(!approvalBytes||approvalBytes.length>16384||!publicKey||!expected||!Number.isSafeInteger(now))throw Error("Explicit approval and trusted scope required");
 const envelope=decode(approvalBytes);
 if(typeof envelope.payload!=="string"||typeof envelope.signature!=="string")throw Error("Invalid envelope");
 const payload=Buffer.from(envelope.payload,"base64"),signature=Buffer.from(envelope.signature,"base64");
 const key=createPublicKey(publicKey);
 if(key.asymmetricKeyType!=="ed25519"||signature.length!==64||!verify(null,payload,key,signature))throw Error("Invalid signature");
 const p=decode(payload);
 if(p.version!==1||p.purpose!=="eduos-boundary-publication"||p.targetSha256!==targetFingerprint(databaseUrl))throw Error("Approval scope mismatch");
 for(const k of ["boundaryReleaseId","directoryReleaseId"]){
  if(typeof expected[k]!=="string"||!uuid.test(expected[k])||p[k]!==expected[k])throw Error("Release scope mismatch");
 }
 for(const k of hashes){
  if(typeof expected[k]!=="string"||!hex.test(expected[k])||p[k]!==expected[k])throw Error("Evidence scope mismatch");
 }
 if(typeof expected.sourceUrl!=="string"||!expected.sourceUrl.startsWith("https://")||expected.sourceUrl.length>2048||p.sourceUrl!==expected.sourceUrl)throw Error("Source scope mismatch");
 if(typeof p.changeId!=="string"||!p.changeId.trim()||p.changeId.length>200)throw Error("Invalid change reference");
 if(!Number.isSafeInteger(p.issuedAt)||!Number.isSafeInteger(p.expiresAt)||p.issuedAt>now||p.expiresAt<=now||p.expiresAt<=p.issuedAt||p.expiresAt-p.issuedAt>86400000)throw Error("Invalid validity window");
 return {scope:p,approvalSha256:sha(Buffer.concat([payload,signature]))};
}
