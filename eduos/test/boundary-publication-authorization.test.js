import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {targetFingerprint} from "../scripts/nces-import-authorization.js";
import {verifyBoundaryPublication} from "../scripts/boundary-publication-authorization.js";
const {privateKey,publicKey}=generateKeyPairSync("ed25519");
const databaseUrl="postgres://owner@localhost/fixture";
const now=1800000000000;
const expected={boundaryReleaseId:"00000000-0000-4000-8000-000000000001",directoryReleaseId:"00000000-0000-4000-8000-000000000002",sourceUrl:"https://www2.census.gov/fixture.zip",archiveSha256:"a".repeat(64),crosswalkSha256:"b".repeat(64),normalizedSha256:"c".repeat(64),validationSha256:"d".repeat(64),preflightSha256:"e".repeat(64)};
const scope={...expected,version:1,purpose:"eduos-boundary-publication",targetSha256:targetFingerprint(databaseUrl),changeId:"fixture",issuedAt:now-1000,expiresAt:now+1000};
function envelope(p=scope){const payload=Buffer.from(JSON.stringify(p));return Buffer.from(JSON.stringify({payload:payload.toString("base64"),signature:sign(null,payload,privateKey).toString("base64")}));}
const check=(approvalBytes=envelope(),extra={})=>verifyBoundaryPublication({approvalBytes,publicKey:publicKey.export({type:"spki",format:"pem"}),databaseUrl,expected,now,...extra});
test("valid approval and stable fingerprint across envelope formatting",()=>{
 const a=check();assert.deepEqual(a.scope,scope);
 assert.equal(a.approvalSha256,check(Buffer.from(JSON.stringify(JSON.parse(envelope()),null,2))).approvalSha256);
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
 const other=generateKeyPairSync("ed25519").publicKey.export({type:"spki",format:"pem"});
 assert.throws(()=>check(envelope(),{publicKey:other}),/signature/);
});
