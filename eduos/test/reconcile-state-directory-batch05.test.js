import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {reconcileState,sources} from "../scripts/reconcile-state-directory.js";
const hash=b=>createHash("sha256").update(b).digest("hex");
const states=[["MA","2500001","00100000"],["MI","2600001","00100"],["MN","2700001","001-01"],["MS","2800001","0010"],["MO","2900001","001-001"]];
const federalBytes=Buffer.from("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n"+states.map(([code,id,sid])=>[id,"Synthetic "+code,code,sid,"2024-2025"].join(",")).join("\n"));
for(const [code,id,sid] of states){
 test("Batch 05 exact state identifiers: "+code,()=>{
  const run=(rows,sourceUrl=sources[code])=>{
   const stateBytes=Buffer.from("state_lea_id,nces_lea_id,name,status,website\n"+rows);
   return reconcileState({federalBytes,stateBytes,jurisdiction:code,sourceUrl,stateAsOf:"2026-12-20",expectedFederalSha256:hash(federalBytes),expectedStateSha256:hash(stateBytes)});
  };
  const report=run(sid+",,Synthetic "+code+",active,");
  assert.equal(report.records[0].matchedNcesLeaId,id);
  assert.equal(report.records[0].stateLeaId,sid);
  assert.equal(report.summary.federalRecords,1);
  assert.equal(report.sourceCompletenessVerified,false);
  assert.equal(report.productionAuthorized,false);
  assert.equal(run(sid+","+states.find(([other])=>other!==code)[1]+",Synthetic "+code+",active,").records[0].disposition,"identifier_conflict");
  assert.equal(run(sid+"X,,Synthetic "+code+",active,").records[0].disposition,"state_only");
  assert.throws(()=>run(sid+",,Synthetic "+code+",active,",sources.AL),/Reviewed state source/);
 });
}
