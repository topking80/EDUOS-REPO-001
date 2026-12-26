import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {reconcileState,sources} from "../scripts/reconcile-state-directory.js";
const hash=b=>createHash("sha256").update(b).digest("hex");
// Synthetic fixtures, not verified counts or production crosswalks.
const agencies=[["DC","1100001","001","District system"],["DC","1100002","002","Charter LEA"],["PR","7200001","001","Central system"],["VI","7800001","001","Territory system"],["GU","6600001","001","Unified system"],["AS","6000001","001","Central system"],["MP","6900001","001","Public school system"]];
const federalBytes=Buffer.from("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n"+agencies.map(([code,id,sid,name])=>[id,name,code,sid,"2024-2025"].join(",")).join("\n"));
const run=(code,rows,sourceUrl=sources[code])=>{
 const stateBytes=Buffer.from("state_lea_id,nces_lea_id,name,status,website\n"+rows);
 return reconcileState({federalBytes,stateBytes,jurisdiction:code,sourceUrl,stateAsOf:"2026-12-20",expectedFederalSha256:hash(federalBytes),expectedStateSha256:hash(stateBytes)});
};
for(const code of ["DC","PR","VI","GU","AS","MP"]){
 test("Batch 11 exact LEA identities and jurisdiction isolation: "+code,()=>{
  const own=agencies.filter(a=>a[0]===code);
  const other=agencies.find(a=>a[0]!==code);
  const rows=own.map(([,id,sid,name])=>[sid,id,name,"active",""].join(",")).join("\n");
  const r=run(code,rows);
  assert.equal(r.summary.matched,own.length);
  assert.equal(r.summary.federalRecords,own.length);
  assert.equal(r.productionAuthorized,false);
  assert.equal(r.sourceCompletenessVerified,false);
  assert.equal(run(code,"001,"+other[1]+",Other,active,").records[0].disposition,"identifier_conflict");
  assert.throws(()=>run(code,rows,sources.AL),/Reviewed state source/);
  const unmatched=run(code,rows+"\nREGION-01,,Administrative subdivision,unknown,");
  assert.equal(unmatched.records.at(-1).disposition,"state_only");
  assert.equal(unmatched.records.at(-1).matchedNcesLeaId,null);
  assert.equal(unmatched.productionAuthorized,false);
 });
}
