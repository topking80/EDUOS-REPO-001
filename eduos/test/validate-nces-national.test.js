import test from "node:test";
import assert from "node:assert/strict";
import {adaptStatistics} from "../scripts/adapt-nces-statistics.js";
import {validateNational} from "../scripts/validate-nces-national.js";
const b=s=>Buffer.from(s),json=x=>b(JSON.stringify(x));
const codes="AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR VI GU AS MP".split(" ");
function fixture(full=true){
  const layout={reportingYear:"2024-2025",companionReference:"Synthetic fixture only",school:{year:"YR",leaId:"LEA",schoolId:"SCH",status:"STATUS",statusMap:{"1":"operational"}},membership:{year:"YR",leaId:"LEA",value:"VALUE",selectors:{enrollment:{CATEGORY:"TOTAL"}},unavailable:{"-1":"missing"}},staff:{year:"YR",leaId:"LEA",value:"VALUE",selectors:{teacher_fte:{CATEGORY:"TEACHERS"},staff_fte:{CATEGORY:"ALL"}},unavailable:{"-1":"missing"}}};
  const f={directoryBytes:b("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n"+(full?codes:codes.slice(0,1)).map((code,i)=>String(i+1).padStart(7,"0")+",Fixture "+code+","+code+",1,2024-2025").join("\n")),schoolBytes:b("YR,LEA,SCH,STATUS\n2024-2025,0000001,000000100001,1"),membershipBytes:b("YR,LEA,CATEGORY,VALUE\n2024-2025,0000001,TOTAL,0"),staffBytes:b("YR,LEA,CATEGORY,VALUE\n2024-2025,0000001,TEACHERS,2.5\n2024-2025,0000001,ALL,-1"),layoutBytes:json(layout)};
  const datasets=Object.fromEntries(Object.entries({districts:"lea_029_2425_w",schools:"sch_029_2425_w",membership:"lea_052_2425_l",staff:"lea_059_2425_l"}).map(([k,v])=>[k,{status:"inspected",url:"https://nces.ed.gov/ccd/Data/zip/ccd_"+v+"_1a_073025.zip",sha256:"a".repeat(64)}]));
  const r=adaptStatistics(f);
  return {...f,inspectionBytes:json({reporting_year:"2024-2025",release:"1a",datasets}),statsBytes:json(r.staged),manifestBytes:json(r.manifest)};
}
test("reports national coverage without authorizing production",()=>{
  const r=validateNational(fixture());
  assert.equal(r.agencyCount,56);
  assert.equal(r.nationalDirectoryCoveragePassed,true);
  assert.equal(r.productionReady,false);
  assert.equal(r.availability.AL.enrollment.reported,1);
  assert.equal(r.availability.AL.staff_fte.missing,1);
  assert.equal(r.availability.AK.school_count.missing,1);
  assert.equal(validateNational(fixture(false)).nationalDirectoryCoveragePassed,false);
});
test("rejects tampered staging, manifest and failed acquisition",()=>{
  const f=fixture();
  const stats=JSON.parse(f.statsBytes);
  stats.records[0].schoolCount.value=12;
  assert.throws(()=>validateNational({...f,statsBytes:json(stats)}),/statistics differ/);
  const manifest=JSON.parse(f.manifestBytes);manifest.coverageVerified=true;
  assert.throws(()=>validateNational({...f,manifestBytes:json(manifest)}),/manifest differs/);
  const report=JSON.parse(f.inspectionBytes);report.datasets.staff.status="failed";
  assert.throws(()=>validateNational({...f,inspectionBytes:json(report)}),/invalid inspected archive/);
});
