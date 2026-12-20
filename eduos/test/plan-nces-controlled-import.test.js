import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {stageDirectory} from "../scripts/stage-nces-directory.js";
import {planControlledImport} from "../scripts/plan-nces-controlled-import.js";
const hash=b=>createHash("sha256").update(b).digest("hex");
const json=x=>Buffer.from(JSON.stringify(x));
const codes="AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR VI GU AS MP".split(" ");
function fixture(){
 const directoryBytes=Buffer.from("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n"+codes.map((c,i)=>String(i+1).padStart(7,"0")+",Fixture "+c+","+c+",1,2024-2025").join("\n"));
 const directory=stageDirectory(directoryBytes.toString(),hash(directoryBytes));
 const missing={status:"missing",value:null};
 const statisticsBytes=json({reportingYear:"2024-2025",sourceFormat:"normalized-input-v1",inputSha256:{districts:"a".repeat(64),schools:"b".repeat(64),totals:"c".repeat(64)},records:directory.records.map(r=>({ncesLeaId:r.ncesLeaId,schoolCount:missing,metrics:{enrollment:missing,teacher_fte:missing,staff_fte:missing}}))});
 const validationBytes=json({reportingYear:"2024-2025",release:"1a",structuralValidationPassed:true,nationalDirectoryCoveragePassed:true,agencyCount:56,counts:directory.counts,rawSha256:{directory:hash(directoryBytes)},stagedSha256:hash(statisticsBytes)});
 return {directoryBytes,statisticsBytes,validationBytes,expectedDigests:{directory:hash(directoryBytes),statistics:hash(statisticsBytes),validation:hash(validationBytes)}};
}
test("preflight never authorizes production",()=>{
 const p=planControlledImport(fixture());
 assert.equal(p.agencyCount,56);assert.equal(p.metricCount,224);assert.equal(p.productionAuthorized,false);
});
test("rejects wrong digest and validation input mismatch",()=>{
 const f=fixture();
 assert.throws(()=>planControlledImport({...f,expectedDigests:{...f.expectedDigests,directory:"0".repeat(64)}}),/SHA-256 mismatch/);
 const r=JSON.parse(f.validationBytes);r.stagedSha256="0".repeat(64);
 const validationBytes=json(r);
 assert.throws(()=>planControlledImport({...f,validationBytes,expectedDigests:{...f.expectedDigests,validation:hash(validationBytes)}}),/not bound/);
 r.nationalDirectoryCoveragePassed=false;
 const v=json(r);
 assert.throws(()=>planControlledImport({...f,validationBytes:v,expectedDigests:{...f.expectedDigests,validation:hash(v)}}),/coverage/);
});
