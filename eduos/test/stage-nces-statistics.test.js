import test from "node:test";
import assert from "node:assert/strict";
import { stageStatistics } from "../scripts/stage-nces-statistics.js";

const d="reporting_year,lea_id\n2024-2025,0100001\n2024-2025,0100002\n2024-2025,0100003";
const s="reporting_year,lea_id,school_id,operational_status\n2024-2025,0100001,010000100001,operational\n2024-2025,0100001,010000100002,nonoperational\n2024-2025,0100002,010000200001,unknown";
const t="reporting_year,lea_id,metric,value,status\n2024-2025,0100001,enrollment,0,reported\n2024-2025,0100001,teacher_fte,2.5,reported\n2024-2025,0100002,enrollment,,suppressed";
const run=(schools=s,totals=t,districts=d)=>stageStatistics({districtBytes:Buffer.from(districts),schoolBytes:Buffer.from(schools),totalsBytes:Buffer.from(totals)});

test("counts operational schools and distinguishes unknown from reported zero",()=>{
  const result=run();
  assert.equal(result.reportingYear,"2024-2025");
  const [a,b,c]=result.records;
  assert.equal(a.ncesLeaId,"0100001");
  assert.deepEqual(a.schoolCount,{value:1,status:"reported"});
  assert.deepEqual(a.metrics.enrollment,{value:0,status:"reported"});
  assert.deepEqual(a.metrics.teacher_fte,{value:2.5,status:"reported"});
  assert.deepEqual(b.metrics.enrollment,{value:null,status:"suppressed"});
  assert.deepEqual(b.schoolCount,{value:null,status:"missing"});
  assert.deepEqual(c.schoolCount,{value:null,status:"missing"});
  assert.deepEqual(c.metrics.staff_fte,{value:null,status:"missing"});
  assert.match(result.inputSha256.schools,/^[a-f0-9]{64}$/);
});
test("rejects duplicate school and metric rows",()=>{
  assert.throws(()=>run(s+"\n"+s.split("\n")[1]),/Duplicate school/);
  assert.throws(()=>run(s,t+"\n"+t.split("\n")[1]),/Duplicate district metric/);
});
test("rejects unknown LEAs, mismatched years and invalid unavailable values",()=>{
  assert.throws(()=>run(s.replaceAll("0100002","0100009")),/Unknown school LEA/);
  assert.throws(()=>run(s,t.replace("2024-2025","2023-2024")),/Invalid year/);
  assert.throws(()=>run(s,t.replace(",,suppressed",",10,suppressed")),/must be blank/);
  assert.throws(()=>run(s,t.replace("enrollment,0","enrollment,1.5")),/Invalid metric value/);
  assert.throws(()=>run(s,t,d+"\n2024-2025,0100001"),/Duplicate district/);
});
