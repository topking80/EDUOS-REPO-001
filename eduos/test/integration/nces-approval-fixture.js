import {generateKeyPairSync,sign} from "node:crypto";
import {targetFingerprint} from "../../scripts/nces-import-authorization.js";
const {privateKey,publicKey}=generateKeyPairSync("ml-dsa-65");
let sequence=0;
export function testApproval(databaseUrl,operation,inputSha256,directoryReleaseId=null){
 const now=Date.now();
 const payload=Buffer.from(JSON.stringify({version:1,purpose:"eduos-nces-import",operation,reportingYear:"2024-2025",sourceRelease:"1a",targetSha256:targetFingerprint(databaseUrl),inputSha256,directoryReleaseId,validationSha256:"a".repeat(64),preflightSha256:"b".repeat(64),changeId:"synthetic-"+(++sequence),issuedAt:now-1000,expiresAt:now+3600000}));
 return {approvalBytes:Buffer.from(JSON.stringify({payload:payload.toString("base64"),signature:sign(null,payload,privateKey).toString("base64")})),approvalPublicKey:publicKey.export({type:"spki",format:"pem"})};
}
