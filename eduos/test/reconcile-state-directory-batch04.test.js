import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {reconcileState,sources} from "../scripts/reconcile-state-directory.js";
const hash=b=>createHash("sha256").update(b).digest("hex");
const states=[["KS","2000001"],["KY","2100001"],["LA","2200001"],["ME","2300001"],["MD","2400001"]];
const federalBytes=Buffer.from("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n"+states.map(([code,id])=>[id,"Synthetic "+code,code,"001","2024-2025"].join(",")).join("\n"));
for(const [code,id] of states){
 test("Batch 04 source and identity isolation: "+code,()=>{
  const run=(otherId,sourceUrl=sources[code])=>{
   const stateBytes=Buffer.from("state_lea_id,nces_lea_id,name,status,website\n001,"+otherId+",Synthetic "+code+",active,");
   return reconcileState({federalBytes,stateBytes,jurisdiction:code,sourceUrl,stateAsOf:"2026-12-20",expectedFederalSha256:hash(federalBytes),expectedStateSha256:hash(stateBytes)});
  };
  const report=run(id);
  assert.equal(report.records[0].matchedNcesLeaId,id);
  assert.equal(report.records[0].stateLeaId,"001");
  assert.equal(report.summary.federalRecords,1);
  assert.equal(report.sourceCompletenessVerified,false);
  assert.equal(report.productionAuthorized,false);
  assert.equal(run(states.find(([other])=>other!==code)[1]).records[0].disposition,"identifier_conflict");
  assert.throws(()=>run(id,sources.AL),/Reviewed state source/);
 });
}
