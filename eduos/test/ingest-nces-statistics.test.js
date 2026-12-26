import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ingestStatistics, prepareStatistics } from "../scripts/ingest-nces-statistics.js";
const release="01234567-1234-1234-1234-0123456789ab";
const reported=value=>({status:"reported",value});
const unavailable={status:"suppressed",value:null};
function fixture(){
  return {reportingYear:"2024-2025",sourceFormat:"normalized-input-v1",inputSha256:{districts:"a".repeat(64),schools:"b".repeat(64),totals:"c".repeat(64)},records:[
    {ncesLeaId:"0100001",schoolCount:reported(0),metrics:{enrollment:unavailable,teacher_fte:reported(2.5),staff_fte:{status:"missing",value:null}}}
  ]};
}
function input(staged=fixture()){
  const bytes=Buffer.from(JSON.stringify(staged));
  return {bytes,expectedSha256:createHash("sha256").update(bytes).digest("hex")};
}
test("validates digest and preserves zero, missing and fractional FTE",async()=>{
  const data=input();
  const result=prepareStatistics(data.bytes,data.expectedSha256);
  assert.deepEqual(result.ids,["0100001"]);
  assert.equal(result.rows.length,4);
  assert.equal(result.rows.find(r=>r.metric==="school_count").value,0);
  assert.equal(result.rows.find(r=>r.metric==="enrollment").status,"suppressed");
  assert.equal(result.rows.find(r=>r.metric==="teacher_fte").value,2.5);
  assert.throws(()=>prepareStatistics(data.bytes,"0".repeat(64)),/SHA-256 mismatch/);
  const dry=await ingestStatistics({...data,directoryReleaseId:release});
  assert.equal(dry.status,"dry-run");
  assert.equal(dry.databaseCoverageVerified,false);
  await assert.rejects(ingestStatistics({...data,directoryReleaseId:"bad"}),/UUID required/);
  await assert.rejects(ingestStatistics({...data,directoryReleaseId:release,apply:true}),/MC_MIGRATE_DATABASE_URL/);
});
test("rejects duplicate IDs, invalid values and inconsistent reporting year",()=>{
  for(const change of [
    s=>s.records.push(s.records[0]),
    s=>s.records[0].schoolCount.value=0.5,
    s=>s.records[0].metrics.enrollment.value=10,
    s=>s.records[0].metrics.teacher_fte.value=-1,
    s=>s.records[0].ncesLeaId="123",
    s=>s.reportingYear="2023-2024",
    s=>delete s.records[0].metrics.staff_fte,
    s=>s.inputSha256.schools="invalid"
  ]){
    const s=fixture(); change(s); const d=input(s);
    assert.throws(()=>prepareStatistics(d.bytes,d.expectedSha256),/Invalid/);
  }
});
