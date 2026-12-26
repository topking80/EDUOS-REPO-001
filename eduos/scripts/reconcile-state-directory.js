// Read-only reconciliation of reviewed state extracts; never changes directory rows or tenants.
import {readFileSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {parseArgs} from "node:util";
import {pathToFileURL} from "node:url";
import {stageDirectory,parseCsv} from "./stage-nces-directory.js";
export const sources=Object.freeze({
 OK:"https://oklahoma.gov/education/resources/state-school-directory.html",
 OR:"https://www.ode.state.or.us/instid/",
 PA:"https://www.edna.pa.gov/Screens/wfHome.aspx",
 RI:"https://datacenter.ride.ri.gov/Directory",
 SC:"https://www.ed.sc.gov/districts-schools/schools/school-directory/",
 MT:"https://opi.mt.gov/Data/Data-Operations/Montana-Schools-Directory",
 NE:"https://www.education.ne.gov/dataservices/education-directory/",
 NV:"https://doe.nv.gov/school-and-district-information",
 NH:"https://my.doe.nh.gov/iPlatform/Report/DataReportsSubCategory?reportSubCategoryId=8",
 NJ:"https://homeroom5.doe.nj.gov/directory/",
 // Hawaii complex areas are administrative subdivisions, not independent LEAs.
 HI:"https://hawaiipublicschools.org/enrolling-in-school/enrollment-faqs/",
 ID:"https://www.sde.idaho.gov/school-districts/",
 IL:"https://www.isbe.net/pages/data-analysis-directories.aspx",
 IN:"https://www.in.gov/doe/it/data-center-and-reports/",
 IA:"https://educate.iowa.gov/iowa-public-school-district-directories",
 AL:"https://eddir.alsde.edu/SiteInfo/",
 SD:"https://doe.sd.gov/ofm/edudir.aspx",
 TN:"https://tnschooldirectory.tnedu.gov/",
 TX:"https://tealprod.tea.state.tx.us/Tea.AskTed.Web/Forms/Home.aspx",
 UT:"https://schools.utah.gov/schooldistricts",
 VT:"https://schoolsnapshot.vermont.gov/Organization/Directory",
 AK:"https://www.cnsonline.alaska.gov/Alaskan_Schools",
 VA:"https://www.doe.virginia.gov/about-vdoe/virginia-school-directories",
 WA:"https://eds.ospi.k12.wa.us/DirectoryEDS.aspx",
 WV:"https://wvde.us/educational-resources-families",
 WI:"https://apps6.dpi.wi.gov/SchDirPublic/schools",
 WY:"https://portals.edu.wyoming.gov/wyedpro/Pages/OnlineDirectory/OnlineDirectoryDirectorySearch.aspx",
 AZ:"https://azreportcards.azed.gov/districts",
 DC:"https://sled.osse.dc.gov/vPage/LEA-Search/280/91188",
 PR:"https://de.pr.gov/directorio/",
 VI:"https://www.vide.vi/schools-9",
 GU:"https://www.gdoe.net/",
 AS:"https://www.amsamoadoe.com/",
 MP:"https://www.cnmipss.org/k-12-schools/all-schools",
 AR:"https://insight.ade.arkansas.gov/",
 CA:"https://www.cde.ca.gov/SchoolDirectory/",
 NM:"https://web.ped.nm.gov/new-mexico-public-schools-directory/",
 NY:"https://www.nysed.gov/nysed-accounts-help/state-education-data-reference-file-sedref",
 NC:"https://www.dpi.nc.gov/districts-schools/district-operations/financial-and-business-services/demographics-and-finances/eddie",
 ND:"https://insights.nd.gov/Education/MapSearch",
 OH:"https://oeds.education.ohio.gov/searchorg",
 CO:"https://ed.cde.state.co.us/district-and-boces-websites-and-maps",
 CT:"https://data.ct.gov/Education/Education-Directory/9k2y-kqxn",
 MA:"https://profiles-public.doe.mass.edu/",
 MI:"https://cepi.state.mi.us/EEM/Default.aspx",
 MN:"https://education.mn.gov/mde/about/SchOrg",
 MS:"https://www.mdek12.org/dd/",
 MO:"https://dese.mo.gov/data-system-management/directory",
 DE:"https://directory.doe.k12.de.us/",
 FL:"https://web03.fldoe.org/Schools/schoolmap_text.asp",
 KS:"https://www.ksde.gov/data-and-reporting/directories",
 KY:"https://openhouse.education.ky.gov/Home/Index",
 LA:"https://doe.louisiana.gov/data-and-reports/school-system-attributes",
 ME:"https://neo.maine.gov/DOE/neo/Supersearch/Supersearch/SAU",
 MD:"https://msde.maryland.gov/school-systems",
 GA:"https://app.doe.k12.ga.us/ows-bin/owa/main_pack_school_addr.entry_form"
});
const sha=b=>createHash("sha256").update(b).digest("hex");
const decode=b=>new TextDecoder("utf-8",{fatal:true}).decode(b);
const normalize=s=>s.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase();
const headers=["state_lea_id","nces_lea_id","name","status","website"];
export function reconcileState({federalBytes,stateBytes,jurisdiction,sourceUrl,stateAsOf,expectedFederalSha256,expectedStateSha256}){
 if(!Object.hasOwn(sources,jurisdiction)||sourceUrl!==sources[jurisdiction])throw Error("Reviewed state source required");
 if(typeof stateAsOf!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(stateAsOf)||!Number.isFinite(Date.parse(stateAsOf))||new Date(stateAsOf).toISOString().slice(0,10)!==stateAsOf)throw Error("State extract date required");
 if(sha(federalBytes)!==expectedFederalSha256||sha(stateBytes)!==expectedStateSha256)throw Error("Input SHA-256 mismatch");
 const federal=stageDirectory(decode(federalBytes),expectedFederalSha256);
 const scoped=federal.records.filter(r=>r.jurisdiction===jurisdiction);
 if(!scoped.length)throw Error("No federal records for jurisdiction");
 const byNces=new Map(federal.records.map(r=>[r.ncesLeaId,r]));
 const byState=new Map();
 for(const r of scoped)if(r.stateLeaId){const list=byState.get(r.stateLeaId)||[];list.push(r);byState.set(r.stateLeaId,list);}
 const [header,...rows]=parseCsv(decode(stateBytes));
 if(JSON.stringify(header)!==JSON.stringify(headers))throw Error("Unexpected normalized state columns");
 const seen=new Set(),claimed=new Set(),records=[];
 for(const row of rows){
   if(row.length===1&&row[0]==="")continue;
   if(row.length!==headers.length)throw Error("Invalid state row width");
   const [stateId,ncesId,name,status,website]=row.map(x=>x.trim());
   if(!stateId||!name||seen.has(stateId)||ncesId&&!/^\d{7}$/.test(ncesId)||!["active","closed","pending","unknown"].includes(status))throw Error("Invalid or duplicate state record");
   seen.add(stateId);
   const candidates=byState.get(stateId)||[];
   const explicit=ncesId?byNces.get(ncesId):null;
   let match=null,disposition="state_only";
   if(ncesId&&(!explicit||explicit.jurisdiction!==jurisdiction||explicit.stateLeaId&&explicit.stateLeaId!==stateId||candidates.some(r=>r.ncesLeaId!==ncesId)))disposition="identifier_conflict";
   else if(candidates.length>1)disposition="ambiguous_state_id";
   else if(explicit||candidates.length===1){match=explicit||candidates[0];disposition="matched";}
   if(match&&claimed.has(match.ncesLeaId)){disposition="duplicate_federal_match";match=null;}
   const flags=[];
   if(match){
     claimed.add(match.ncesLeaId);
     if(normalize(name)!==normalize(match.name))flags.push("name_difference");
     if(status!=="active")flags.push("state_status_review");
     if(website&&website!==match.website)flags.push("website_difference");
   }
   records.push({stateLeaId:stateId,ncesLeaId:ncesId||null,name,status,website:website||null,matchedNcesLeaId:match?.ncesLeaId??null,disposition,flags});
 }
 if(!records.length)throw Error("Empty state extract");
 const federalOnly=scoped.filter(r=>!claimed.has(r.ncesLeaId)).map(r=>({ncesLeaId:r.ncesLeaId,stateLeaId:r.stateLeaId,name:r.name}));
 return {jurisdiction,sourceUrl,stateAsOf,federalReportingYear:federal.reportingYear,inputSha256:{federal:expectedFederalSha256,state:expectedStateSha256},records,federalOnly,summary:{stateRecords:records.length,federalRecords:scoped.length,matched:records.filter(r=>r.disposition==="matched").length,review:records.filter(r=>r.disposition!=="matched"||r.flags.length).length,federalOnly:federalOnly.length},sourceCompletenessVerified:false,productionAuthorized:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
 const names=["federal","state","jurisdiction","source","as-of","federal-sha256","state-sha256","output"];
 const {values}=parseArgs({options:Object.fromEntries(names.map(k=>[k,{type:"string"}]))});
 if(names.some(k=>!values[k]))throw Error("All input paths, source, date, jurisdiction, digests and output required");
 const report=reconcileState({federalBytes:readFileSync(values.federal),stateBytes:readFileSync(values.state),jurisdiction:values.jurisdiction,sourceUrl:values.source,stateAsOf:values["as-of"],expectedFederalSha256:values["federal-sha256"],expectedStateSha256:values["state-sha256"]});
 writeFileSync(values.output,JSON.stringify(report,null,2)+"\n",{flag:"wx"});
 console.log(JSON.stringify(report.summary));
 }catch(e){console.error(e.message);process.exitCode=1;}
}
