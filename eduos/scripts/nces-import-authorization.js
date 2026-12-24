// CLI approval boundary. SEC-09: approvals are signed offline with an ML-DSA-65 (quantum-safe) key;
// `openssl genpkey -algorithm ML-DSA-65` (OpenSSL 3.5 or later) makes one. Database owners remain privileged and can bypass CLI controls.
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
  if(key.asymmetricKeyType!=="ml-dsa-65"||signature.length!==3309||!verify(null,payload,key,signature))throw Error("Invalid import approval signature");
  const p=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(payload));
  if(p.version!==1||p.purpose!=="eduos-nces-import"||p.operation!==operation||p.reportingYear!=="2024-2025"||p.sourceRelease!=="1a"||p.targetSha256!==targetFingerprint(databaseUrl)||p.inputSha256!==inputSha256||!hex.test(inputSha256)||p.directoryReleaseId!==directoryReleaseId)throw Error("Approval scope mismatch");
  if(!hex.test(p.validationSha256??"")||!hex.test(p.preflightSha256??"")||typeof p.changeId!=="string"||!p.changeId.trim())throw Error("Approval evidence references required");
  if(!Number.isSafeInteger(p.issuedAt)||!Number.isSafeInteger(p.expiresAt)||p.issuedAt>now||p.expiresAt<=now||p.expiresAt-p.issuedAt>86400000||p.expiresAt<=p.issuedAt)throw Error("Approval expired or invalid validity window");
  return {scope:p,changeId:p.changeId,approvalSha256:sha(Buffer.concat([payload,signature]))};
}

 // Registration and consumption must share the import transaction.
export async function registerImportApproval(client,proof){
  const p=proof.scope;
  const {rows:[a]}=await client.query(`INSERT INTO master_control.nces_import_approvals
    (approval_sha256,operation,reporting_year,source_release,input_sha256,target_sha256,validation_sha256,preflight_sha256,change_id,directory_release_id,issued_at,expires_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [proof.approvalSha256,p.operation,p.reportingYear,p.sourceRelease,p.inputSha256,p.targetSha256,p.validationSha256,p.preflightSha256,p.changeId,p.directoryReleaseId,new Date(p.issuedAt),new Date(p.expiresAt)]);
  return a.id;
}
export async function consumeImportApproval(client,proof,id,directoryReleaseId,statisticsReleaseId=null){
  const p=proof.scope;
  await client.query("SELECT master_control.consume_nces_import_approval($1,$2,$3,$4,$5,$6)",
    [id,p.operation,p.inputSha256,p.targetSha256,directoryReleaseId,statisticsReleaseId]);
}
