// Offline administrative metadata only; never grants access or provisions tenants.
import {createHash} from "node:crypto";
import {parseCsv,stageDirectory} from "./stage-nces-directory.js";
const policy={
 HI:{model:"statewide_system",kinds:["complex_area","complex"],source:"https://hawaiipublicschools.org/contact/complex-area-directory/"},
 DC:{model:"multiple_leas",kinds:["service_area"],source:"https://sled.osse.dc.gov/vPage/LEA-Search/280/91188"},
 PR:{model:"central_department",kinds:["regional_office","municipality"],source:"https://de.pr.gov/directorio/"},
 VI:{model:"territorial_department",kinds:["administrative_district","island"],source:"https://www.vide.vi/schools-9"},
 GU:{model:"unified_system",kinds:["service_area","municipality"],source:"https://www.gdoe.net/"},
 AS:{model:"central_department",kinds:["service_area","island"],source:"https://www.amsamoadoe.com/"},
 MP:{model:"unified_system",kinds:["island"],source:"https://cnmipss.org/k-12-schools/all-schools"}
};
export const hierarchyPolicies=Object.freeze(Object.fromEntries(Object.entries(policy).map(([k,v])=>[k,Object.freeze({...v,kinds:Object.freeze(v.kinds)})])));
const sha=b=>createHash("sha256").update(b).digest("hex");
const decode=b=>new TextDecoder("utf-8",{fatal:true}).decode(b);
const header=["unit_id","name","kind","parent_unit_id","parent_nces_lea_id"];
export function stageHierarchy({federalBytes,administrativeBytes,jurisdiction,sourceUrl,asOf,expectedFederalSha256,expectedAdministrativeSha256}){
 const p=Object.hasOwn(hierarchyPolicies,jurisdiction)?hierarchyPolicies[jurisdiction]:null;
 if(!p||sourceUrl!==p.source)throw Error("Reviewed hierarchy source required");
 if(typeof asOf!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(asOf)||!Number.isFinite(Date.parse(asOf))||new Date(asOf).toISOString().slice(0,10)!==asOf)throw Error("Invalid source date");
 if(sha(federalBytes)!==expectedFederalSha256||sha(administrativeBytes)!==expectedAdministrativeSha256)throw Error("Input SHA-256 mismatch");
 const federal=stageDirectory(decode(federalBytes),expectedFederalSha256);
 const scoped=new Map(federal.records.filter(r=>r.jurisdiction===jurisdiction).map(r=>[r.ncesLeaId,r]));
 if(!scoped.size)throw Error("No federal records for jurisdiction");
 const [columns,...rows]=parseCsv(decode(administrativeBytes));
 if(JSON.stringify(columns)!==JSON.stringify(header))throw Error("Unexpected hierarchy columns");
 const units=new Map();
 for(const row of rows){
  if(row.length===1&&row[0]==="")continue;
  if(row.length!==header.length)throw Error("Invalid hierarchy row width");
  const [id,name,kind,parentUnitId,parentNcesLeaId]=row.map(v=>v.trim());
  if(!/^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(id)||!name||!p.kinds.includes(kind)||units.has(id))throw Error("Invalid or duplicate administrative unit");
  if(parentUnitId&&parentNcesLeaId)throw Error("Multiple parent identities");
  if(parentNcesLeaId&&!scoped.has(parentNcesLeaId))throw Error("Unknown or cross-jurisdiction LEA parent");
  units.set(id,{unitId:id,name,kind,parentUnitId:parentUnitId||null,parentNcesLeaId:parentNcesLeaId||null});
 }
 if(!units.size)throw Error("Empty hierarchy");
 // Resolve ancestry without inferring an LEA from names, counts or geography.
 const resolved=new Map();
 for(const id of units.keys()){
  const visited=new Set(),chain=[];let current=id,lea=null;
  while(current){
   if(resolved.has(current)){lea=resolved.get(current);break;}
   if(visited.has(current))throw Error("Hierarchy cycle");
   const unit=units.get(current);
   if(!unit)throw Error("Unknown administrative parent");
   visited.add(current);chain.push(current);
   if(unit.parentNcesLeaId){lea=unit.parentNcesLeaId;break;}
   current=unit.parentUnitId;
  }
  for(const key of chain)resolved.set(key,lea);
 }
 return {jurisdiction,governanceModel:p.model,sourceUrl,asOf,federalReportingYear:federal.reportingYear,inputSha256:{federal:expectedFederalSha256,administrative:expectedAdministrativeSha256},units:[...units.values()].sort((a,b)=>a.unitId.localeCompare(b.unitId)).map(u=>({...u,reference:"admin:"+jurisdiction+":"+u.unitId,resolvedParentNcesLeaId:resolved.get(u.unitId),classification:"administrative_only",reviewRequired:true,districtProvisioningAllowed:false})),sourceCompletenessVerified:false,productionAuthorized:false};
}
