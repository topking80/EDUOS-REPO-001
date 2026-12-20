import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {reconcileState,sources} from "../scripts/reconcile-state-directory.js";
const hash=b=>createHash("sha256").update(b).digest("hex");
const federalBytes=Buffer.from("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR,WEBSITE\n0100001,First,AL,001,2024-2025,https://first.example\n0100002,Second,AL,002,2024-2025,\n0100003,Third,AL,003,2024-2025,\n0200001,Other,AK,001,2024-2025,");
const header="state_lea_id,nces_lea_id,name,status,website\n";
function run(rows,overrides={}){
 const stateBytes=Buffer.from(header+rows);
 return reconcileState({federalBytes,stateBytes,jurisdiction:"AL",sourceUrl:sources.AL,stateAsOf:"2026-12-20",expectedFederalSha256:hash(federalBytes),expectedStateSha256:hash(stateBytes),...overrides});
}
test("reconciles exact IDs and exposes differences without authorizing changes",()=>{
 const r=run("001,0100001,First renamed,active,https://new.example\n002,,Second,closed,\n004,,New,active,\n005,0200001,Other,active,");
 assert.deepEqual(r.summary,{stateRecords:4,federalRecords:3,matched:2,review:4,federalOnly:1});
 assert.deepEqual(r.records[0].flags,["name_difference","website_difference"]);
 assert.equal(r.records[1].matchedNcesLeaId,"0100002");
 assert.equal(r.records[2].disposition,"state_only");
 assert.equal(r.records[3].disposition,"identifier_conflict");
 assert.equal(r.federalOnly[0].ncesLeaId,"0100003");
 assert.equal(r.productionAuthorized,false);
});
test("rejects tampered extracts, invalid dates, duplicate state IDs and unreviewed sources",()=>{
 const row="001,0100001,First,active,";
 assert.throws(()=>run(row,{expectedStateSha256:"0".repeat(64)}),/SHA-256/);
 assert.throws(()=>run(row,{stateAsOf:"2026-02-30"}),/date required/);
 assert.throws(()=>run(row+"\n"+row),/duplicate/);
 assert.throws(()=>run(row,{sourceUrl:"https://unreviewed.example"}),/Reviewed state source/);
});

test("Batch 02 preserves exact state identifiers and jurisdiction scope",()=>{
 const states=[["CO","0800001","0010"],["CT","0900001","0010011"],["DE","1000001","001"],["FL","1200001","01"],["GA","1300001","601"]];
 const federalBytes=Buffer.from("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n"+states.map(([code,id,stateId])=>[id,"Fixture "+code,code,stateId,"2024-2025"].join(",")).join("\n"));
 for(const [code,id,stateId] of states){
   const stateBytes=Buffer.from(header+stateId+",,"+"Fixture "+code+",active,");
   const args={federalBytes,stateBytes,jurisdiction:code,sourceUrl:sources[code],stateAsOf:"2026-12-20",expectedFederalSha256:hash(federalBytes),expectedStateSha256:hash(stateBytes)};
   const report=reconcileState(args);
   assert.equal(report.records[0].matchedNcesLeaId,id);
   assert.equal(report.records[0].stateLeaId,stateId);
   assert.equal(report.summary.federalRecords,1);
   assert.equal(report.sourceCompletenessVerified,false);
   assert.equal(report.productionAuthorized,false);
   assert.throws(()=>reconcileState({...args,sourceUrl:sources.AL}),/Reviewed state source/);
 }
});
