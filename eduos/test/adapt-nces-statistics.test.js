import test from "node:test";
import assert from "node:assert/strict";
import {adaptStatistics} from "../scripts/adapt-nces-statistics.js";
const b=s=>Buffer.from(s);
const layout={reportingYear:"2024-2025",companionReference:"Synthetic fixture only",school:{year:"YR",leaId:"LEA",schoolId:"SCH",status:"STATUS",statusMap:{"1":"operational","2":"nonoperational"}},membership:{year:"YR",leaId:"LEA",value:"VALUE",selectors:{enrollment:{CATEGORY:"TOTAL"}},unavailable:{"-1":"missing","-2":"suppressed"}},staff:{year:"YR",leaId:"LEA",value:"VALUE",selectors:{teacher_fte:{CATEGORY:"TEACHERS"},staff_fte:{CATEGORY:"ALL"}},unavailable:{"-1":"missing"}}};
const fixture=()=>({directoryBytes:b("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n0100001,Fixture,AL,1,2024-2025"),schoolBytes:b("YR,LEA,SCH,STATUS\n2024-2025,0100001,010000100001,1\n2024-2025,0100001,010000100002,2"),membershipBytes:b("YR,LEA,CATEGORY,VALUE\n2024-2025,0100001,TOTAL,20\n2024-2025,0100001,GRADE1,10"),staffBytes:b("YR,LEA,CATEGORY,VALUE\n2024-2025,0100001,TEACHERS,2.5\n2024-2025,0100001,ALL,-1"),layoutBytes:b(JSON.stringify(layout))});
test("selects totals only and preserves missing data",()=>{
 const r=adaptStatistics(fixture()),d=r.staged.records[0];
 assert.equal(d.schoolCount.value,1);
 assert.equal(d.metrics.enrollment.value,20);
 assert.equal(d.metrics.teacher_fte.value,2.5);
 assert.deepEqual(d.metrics.staff_fte,{value:null,status:"missing"});
 assert.equal(r.manifest.coverageVerified,false);
 assert.match(r.manifest.rawSha256.layout,/^[a-f0-9]{64}$/);
});
test("rejects duplicate aggregates, unknown status and unmatched selectors",()=>{
 let f=fixture();f.membershipBytes=b(f.membershipBytes.toString()+"\n2024-2025,0100001,TOTAL,20");
 assert.throws(()=>adaptStatistics(f),/Duplicate aggregate/);
 f=fixture();f.schoolBytes=b(f.schoolBytes.toString().replace(/,2$/,",9"));
 assert.throws(()=>adaptStatistics(f),/Unmapped school/);
 f=fixture();f.membershipBytes=b(f.membershipBytes.toString().replace("TOTAL","OTHER"));
 assert.throws(()=>adaptStatistics(f),/matched no records/);
});
