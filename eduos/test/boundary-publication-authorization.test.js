import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {targetFingerprint} from "../scripts/nces-import-authorization.js";
import {verifyBoundaryPublication} from "../scripts/boundary-publication-authorization.js";
const {privateKey,publicKey}=generateKeyPairSync("ml-dsa-65");
const databaseUrl="postgres://owner@localhost/fixture";
const now=1800000000000;
const expected={boundaryReleaseId:"00000000-0000-4000-8000-000000000001",directoryReleaseId:"00000000-0000-4000-8000-000000000002",sourceUrl:"https://www2.census.gov/fixture.zip",archiveSha256:"a".repeat(64),crosswalkSha256:"b".repeat(64),normalizedSha256:"c".repeat(64),validationSha256:"d".repeat(64),preflightSha256:"e".repeat(64)};
const scope={...expected,version:1,purpose:"eduos-boundary-publication",targetSha256:targetFingerprint(databaseUrl),changeId:"fixture",issuedAt:now-1000,expiresAt:now+1000};
function envelope(p=scope){const payload=Buffer.from(JSON.stringify(p));return Buffer.from(JSON.stringify({payload:payload.toString("base64"),signature:sign(null,payload,privateKey).toString("base64")}));}
const check=(approvalBytes=envelope(),extra={})=>verifyBoundaryPublication({approvalBytes,publicKey:publicKey.export({type:"spki",format:"pem"}),databaseUrl,expected,now,...extra});
test("valid approval and stable fingerprint across envelope formatting",()=>{
 const e=envelope(),a=check(e);assert.deepEqual(a.scope,scope);
 assert.equal(a.approvalSha256,check(Buffer.from(JSON.stringify(JSON.parse(e),null,2))).approvalSha256);
});
test("rejects scope mismatch and expiration",()=>{
 for(const k of Object.keys(expected))assert.throws(()=>check(envelope({...scope,[k]:"wrong"})));
 assert.throws(()=>check(envelope(),{databaseUrl:"postgres://owner@localhost/other"}));
 assert.throws(()=>check(envelope(),{now:scope.expiresAt}));
 assert.throws(()=>check(envelope({...scope,purpose:"eduos-nces-import"})));
 assert.throws(()=>check(envelope({...scope,expiresAt:now+86400001})));
});
test("rejects tampering and untrusted signing keys",()=>{
 const e=JSON.parse(envelope());e.payload=Buffer.from(JSON.stringify({...scope,changeId:"tampered"})).toString("base64");
 assert.throws(()=>check(Buffer.from(JSON.stringify(e))),/signature/);
 const other=generateKeyPairSync("ml-dsa-65").publicKey.export({type:"spki",format:"pem"});
 assert.throws(()=>check(envelope(),{publicKey:other}),/signature/);
 const old=generateKeyPairSync("ed25519"),payload=Buffer.from(JSON.stringify(scope));
 const signed=Buffer.from(JSON.stringify({payload:payload.toString("base64"),signature:sign(null,payload,old.privateKey).toString("base64")}));
 assert.throws(()=>check(signed,{publicKey:old.publicKey.export({type:"spki",format:"pem"})}),/signature/,"SEC-09: an Ed25519 approval no longer counts");
});
import {publicationExpectation} from "../scripts/boundary-publication-authorization.js";
const persisted={boundaryReleaseId:expected.boundaryReleaseId,directoryReleaseId:expected.directoryReleaseId,sourceUrl:expected.sourceUrl,
 archiveSha256:expected.archiveSha256,crosswalkSha256:expected.crosswalkSha256,normalizedSha256:expected.normalizedSha256,
 reportingYear:"2024-2025",federalSha256:"f".repeat(64),featureCount:1,preflightSha256:expected.preflightSha256};
const verified={sourceUrl:expected.sourceUrl,reportingYear:"2024-2025",normalizedSha256:expected.normalizedSha256,mappedCount:1,unmatchedGeoids:[],
 inputSha256:{federal:"f".repeat(64),archive:expected.archiveSha256,crosswalk:expected.crosswalkSha256,export:"9".repeat(64)},
 inventoryEvidence:{archiveSha256:expected.archiveSha256,exportSha256:"9".repeat(64),archiveIntegrityVerified:true,conversionVerified:true,sourceInventoryMatchVerified:true},
 archiveIntegrityVerified:true,conversionVerified:true,sourceInventoryMatchVerified:true,sourceCompletenessVerified:false,sourceAuthenticityVerified:false,productionAuthorized:false};
const bytes=v=>Buffer.from(JSON.stringify(v));
test("DIR-06F5G2 expectation comes from the persisted release and hashes the exact evidence bytes",()=>{
 const e=publicationExpectation(persisted,bytes(verified));
 assert.equal(e.preflightSha256,persisted.preflightSha256);
 assert.match(e.validationSha256,/^[a-f0-9]{64}$/);
 assert.notEqual(e.validationSha256,publicationExpectation(persisted,Buffer.from(JSON.stringify(verified,null,1))).validationSha256);
});
test("DIR-06F5G2 refuses evidence for other inputs or without verifier results",()=>{
 for(const change of [{sourceUrl:"https://example.org/other.zip"},{reportingYear:"2023-2024"},{normalizedSha256:"0".repeat(64)},{mappedCount:2},{unmatchedGeoids:["0100002"]},
   {inputSha256:{...verified.inputSha256,federal:"0".repeat(64)}},{inputSha256:{...verified.inputSha256,crosswalk:"0".repeat(64)}}])
  assert.throws(()=>publicationExpectation(persisted,bytes({...verified,...change})),/persisted release/);
 for(const change of [{conversionVerified:false},{sourceInventoryMatchVerified:false},{productionAuthorized:true},{sourceCompletenessVerified:true},
   {inventoryEvidence:{...verified.inventoryEvidence,exportSha256:"0".repeat(64)}},{inputSha256:{...verified.inputSha256,archive:"0".repeat(64)}},{inventoryEvidence:undefined}])
  assert.throws(()=>publicationExpectation(persisted,bytes({...verified,...change})),/incomplete/);
 for(const bad of [Buffer.alloc(0),null,Buffer.from("[]"),Buffer.from("\xff")])assert.throws(()=>publicationExpectation(persisted,bad));
});
