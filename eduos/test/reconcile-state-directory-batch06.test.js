import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {reconcileState,sources} from "../scripts/reconcile-state-directory.js";
const hash=b=>createHash("sha256").update(b).digest("hex");
// Synthetic identifiers exercise preservation, not a production crosswalk.
const states=[["MT","3000001","001"],["NE","3100001","01-0001-000"],["NV","3200001","01"],["NH","3300001","001"],["NJ","3400001","01-0010"]];
const federalBytes=Buffer.from("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n"+states.map(([code,id,sid])=>[id,"Synthetic "+code,code,sid,"2024-2025"].join(",")).join("\n"));
for(const [code,id,sid] of states){
 test("Batch 06 exact state identity and isolation: "+code,()=>{
  const run=(rows,sourceUrl=sources[code])=>{
   const stateBytes=Buffer.from("state_lea_id,nces_lea_id,name,status,website\n"+rows);
   return reconcileState({federalBytes,stateBytes,jurisdiction:code,sourceUrl,stateAsOf:"2026-12-20",expectedFederalSha256:hash(federalBytes),expectedStateSha256:hash(stateBytes)});
  };
  const r=run(sid+",,Synthetic "+code+",active,");
  assert.equal(r.records[0].matchedNcesLeaId,id);
  assert.equal(r.records[0].stateLeaId,sid);
  assert.equal(r.summary.federalRecords,1);
  assert.equal(r.productionAuthorized,false);
  assert.equal(r.sourceCompletenessVerified,false);
  assert.equal(run(sid+","+states.find(([other])=>other!==code)[1]+",Synthetic "+code+",active,").records[0].disposition,"identifier_conflict");
  assert.equal(run(sid+"X,,Synthetic "+code+",active,").records[0].disposition,"state_only");
  assert.throws(()=>run(sid+",,Synthetic "+code+",active,",sources.AL),/Reviewed state source/);
 });
}
