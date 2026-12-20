// CLI approval boundary. Database owners remain privileged and can bypass CLI controls.
import {createHash,createPublicKey,verify} from "node:crypto";
const sha=b=>createHash("sha256").update(b).digest("hex");
const hex=/^[a-f0-9]{64}$/;
export function targetFingerprint(databaseUrl){
  const u=new URL(databaseUrl);
  if(!["postgres:","postgresql:"].includes(u.protocol)||!u.hostname||!u.pathname.slice(1))throw Error("Explicit PostgreSQL target required");
  return sha(JSON.stringify([u.hostname,u.port||"5432",decodeURIComponent(u.pathname.slice(1)),decodeURIComponent(u.username)]));
}
export function verifyImportApproval({approvalBytes,publicKey,databaseUrl,operation,inputSha256,directoryReleaseId=null,now=Date.now()}){
  if(!approvalBytes||!publicKey||!databaseUrl)throw Error("Signed NCES import approval, trusted public key and database target required");
  const envelope=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(approvalBytes));
  if(typeof envelope.payload!=="string"||typeof envelope.signature!=="string")throw Error("Invalid approval envelope");
  const payload=Buffer.from(envelope.payload,"base64");
  const signature=Buffer.from(envelope.signature,"base64");
  const key=createPublicKey(publicKey);
  if(key.asymmetricKeyType!=="ed25519"||signature.length!==64||!verify(null,payload,key,signature))throw Error("Invalid import approval signature");
  const p=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(payload));
  if(p.version!==1||p.purpose!=="eduos-nces-import"||p.operation!==operation||p.reportingYear!=="2024-2025"||p.sourceRelease!=="1a"||p.targetSha256!==targetFingerprint(databaseUrl)||p.inputSha256!==inputSha256||!hex.test(inputSha256)||p.directoryReleaseId!==directoryReleaseId)throw Error("Approval scope mismatch");
  if(!hex.test(p.validationSha256??"")||!hex.test(p.preflightSha256??"")||typeof p.changeId!=="string"||!p.changeId.trim())throw Error("Approval evidence references required");
  if(!Number.isSafeInteger(p.issuedAt)||!Number.isSafeInteger(p.expiresAt)||p.issuedAt>now||p.expiresAt<=now||p.expiresAt-p.issuedAt>86400000||p.expiresAt<=p.issuedAt)throw Error("Approval expired or invalid validity window");
  return {changeId:p.changeId,approvalSha256:sha(approvalBytes)};
}
