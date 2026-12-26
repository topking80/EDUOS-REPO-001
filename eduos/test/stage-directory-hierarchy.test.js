import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {stageHierarchy,hierarchyPolicies} from "../scripts/stage-directory-hierarchy.js";
const hash=b=>createHash("sha256").update(b).digest("hex");
const agencies=[["HI","1500001"],["DC","1100001"],["DC","1100002"],["PR","7200001"],["VI","7800001"],["GU","6600001"],["AS","6000001"],["MP","6900001"]];
const federalBytes=Buffer.from("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n"+agencies.map(([code,id])=>[id,"Synthetic "+id,code,id,"2024-2025"].join(",")).join("\n"));
function run(code,rows,overrides={}){
 const administrativeBytes=Buffer.from("unit_id,name,kind,parent_unit_id,parent_nces_lea_id\n"+rows);
 return stageHierarchy({federalBytes,administrativeBytes,jurisdiction:code,sourceUrl:hierarchyPolicies[code].source,asOf:"2026-12-20",expectedFederalSha256:hash(federalBytes),expectedAdministrativeSha256:hash(administrativeBytes),...overrides});
}
for(const [code,p] of Object.entries(hierarchyPolicies)){
 test("Administrative units are not district identities: "+code,()=>{
  const id=agencies.find(a=>a[0]===code)[1],kind=p.kinds[0];
  const r=run(code,"root,Office,"+kind+",,"+id+"\nchild,Subdivision,"+kind+",root,\nunlinked,Unresolved,"+kind+",,");
  assert.equal(r.units.find(u=>u.unitId==="child").resolvedParentNcesLeaId,id);
  assert.equal(r.units.find(u=>u.unitId==="unlinked").resolvedParentNcesLeaId,null);
  assert.equal(r.productionAuthorized,false);
  assert.equal(r.sourceCompletenessVerified,false);
  for(const u of r.units){
   assert.equal(u.classification,"administrative_only");
   assert.equal(u.districtProvisioningAllowed,false);
   assert.equal(u.reviewRequired,true);
   assert.equal(u.reference,"admin:"+code+":"+u.unitId);
  }
 });
}
test("DC retains distinct federal parents",()=>{
 const r=run("DC","a,Area A,service_area,,1100001\nb,Area B,service_area,,1100002");
 assert.deepEqual(r.units.map(u=>u.resolvedParentNcesLeaId),["1100001","1100002"]);
});
test("Reject invalid ancestry and provenance",()=>{
 for(const [rows,error] of [
  ["a,A,regional_office,b,\nb,B,regional_office,a,",/cycle/],
  ["a,A,regional_office,missing,",/Unknown administrative parent/],
  ["a,A,regional_office,,1100001",/cross-jurisdiction/],
  ["a,A,regional_office,,7200001\na,B,regional_office,,7200001",/duplicate/],
  ["a,A,regional_office,b,7200001",/Multiple parent/],
  ["7200001,A,regional_office,,",/Invalid/],
  ["a,A,lea,,7200001",/Invalid/]
 ])assert.throws(()=>run("PR",rows),error);
 assert.throws(()=>run("PR","a,A,regional_office,,7200001",{expectedAdministrativeSha256:"0".repeat(64)}),/SHA-256/);
 assert.throws(()=>run("PR","a,A,regional_office,,7200001",{sourceUrl:"https://example.org"}),/Reviewed/);
});
