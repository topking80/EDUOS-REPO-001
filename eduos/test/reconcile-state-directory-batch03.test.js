import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {reconcileState,sources} from "../scripts/reconcile-state-directory.js";
const hash=b=>createHash("sha256").update(b).digest("hex");
const states=[["HI","1500001","001"],["ID","1600001","001"],["IL","1700001","001"],["IN","1800001","001"],["IA","1900001","001"]];
const federalBytes=Buffer.from("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n"+states.map(([code,id,stateId])=>[id,"Synthetic "+code,code,stateId,"2024-2025"].join(",")).join("\n"));
for(const [code,id,stateId] of states){
 test("Batch 03 exact identity and source isolation: "+code,()=>{
  const stateBytes=Buffer.from("state_lea_id,nces_lea_id,name,status,website\n"+stateId+","+id+",Synthetic "+code+",active,");
  const args={federalBytes,stateBytes,jurisdiction:code,sourceUrl:sources[code],stateAsOf:"2026-12-20",expectedFederalSha256:hash(federalBytes),expectedStateSha256:hash(stateBytes)};
  const report=reconcileState(args);
  assert.equal(report.records[0].matchedNcesLeaId,id);
  assert.equal(report.records[0].stateLeaId,stateId);
  assert.equal(report.summary.federalRecords,1);
  assert.equal(report.sourceCompletenessVerified,false);
  assert.equal(report.productionAuthorized,false);
  assert.throws(()=>reconcileState({...args,sourceUrl:sources.AL}),/Reviewed state source/);
 });
}
