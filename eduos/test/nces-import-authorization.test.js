import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {targetFingerprint,verifyImportApproval} from "../scripts/nces-import-authorization.js";
const {privateKey,publicKey}=generateKeyPairSync("ml-dsa-65");
const key=publicKey.export({type:"spki",format:"pem"});
const databaseUrl="postgresql://owner:fixture@localhost:5432/fixture";
const now=1700000000000;
const payload={version:1,purpose:"eduos-nces-import",operation:"directory",reportingYear:"2024-2025",sourceRelease:"1a",targetSha256:targetFingerprint(databaseUrl),inputSha256:"a".repeat(64),directoryReleaseId:null,validationSha256:"b".repeat(64),preflightSha256:"c".repeat(64),changeId:"fixture",issuedAt:now-1000,expiresAt:now+1000};
function approval(p=payload){const bytes=Buffer.from(JSON.stringify(p));return Buffer.from(JSON.stringify({payload:bytes.toString("base64"),signature:sign(null,bytes,privateKey).toString("base64")}));}
const args={approvalBytes:approval(),publicKey:key,databaseUrl,operation:"directory",inputSha256:payload.inputSha256,now};
test("signed approval is bound to operation, target, digest, release and time",()=>{
 assert.equal(verifyImportApproval(args).changeId,"fixture");
 for(const change of [{operation:"statistics"},{inputSha256:"d".repeat(64)},{databaseUrl:databaseUrl+"2"},{directoryReleaseId:"other"}])assert.throws(()=>verifyImportApproval({...args,...change}),/scope mismatch/);
 assert.throws(()=>verifyImportApproval({...args,now:now+1000}),/expired/);
 assert.throws(()=>verifyImportApproval({...args,approvalBytes:approval({...payload,expiresAt:now+86400000})}),/validity/);
 assert.throws(()=>verifyImportApproval({...args,approvalBytes:approval({...payload,validationSha256:null})}),/evidence/);
});
test("rejects absent approval and forged signature",()=>{
 assert.throws(()=>verifyImportApproval({...args,approvalBytes:null}),/required/);
 const envelope=JSON.parse(args.approvalBytes);envelope.payload=Buffer.from(JSON.stringify({...payload,changeId:"forged"})).toString("base64");
 assert.throws(()=>verifyImportApproval({...args,approvalBytes:Buffer.from(JSON.stringify(envelope))}),/signature/);
 const old=generateKeyPairSync("ed25519"),bytes=Buffer.from(JSON.stringify(payload));
 const signed=Buffer.from(JSON.stringify({payload:bytes.toString("base64"),signature:sign(null,bytes,old.privateKey).toString("base64")}));
 assert.throws(()=>verifyImportApproval({...args,approvalBytes:signed,publicKey:old.publicKey.export({type:"spki",format:"pem"})}),/signature/,"SEC-09: an Ed25519 approval no longer counts");
});
