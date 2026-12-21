// Offline adapter for reviewed WGS84 exports of 2025 TIGER/Line school district layers.
import {createHash} from "node:crypto";
import {parseCsv,stageDirectory} from "./stage-nces-directory.js";
import {stageBoundaries,boundarySource} from "./stage-directory-boundaries.js";
const fips=Object.freeze(Object.fromEntries("AL:01 AK:02 AZ:04 AR:05 CA:06 CO:08 CT:09 DE:10 DC:11 FL:12 GA:13 HI:15 ID:16 IL:17 IN:18 IA:19 KS:20 KY:21 LA:22 ME:23 MD:24 MA:25 MI:26 MN:27 MS:28 MO:29 MT:30 NE:31 NV:32 NH:33 NJ:34 NM:35 NY:36 NC:37 ND:38 OH:39 OK:40 OR:41 PA:42 RI:44 SC:45 SD:46 TN:47 TX:48 UT:49 VT:50 VA:51 WA:53 WV:54 WI:55 WY:56 AS:60 GU:66 MP:69 PR:72 VI:78".split(" ").map(x=>x.split(":"))));
const layers=Object.freeze({elementary:["ELSD","elsd","ELSDLEA"],secondary:["SCSD","scsd","SCSDLEA"],unified:["UNSD","unsd","UNSDLEA"]});
const sha=b=>createHash("sha256").update(b).digest("hex");
const decode=b=>new TextDecoder("utf-8",{fatal:true}).decode(b);
export function tigerArchiveUrl(jurisdiction,kind){
 if(!Object.hasOwn(fips,jurisdiction)||!Object.hasOwn(layers,kind))throw Error("Unsupported jurisdiction or geographic layer");
 const [folder,suffix]=layers[kind];
 return "https://www2.census.gov/geo/tiger/TIGER2025/"+folder+"/tl_2025_"+fips[jurisdiction]+"_"+suffix+".zip";
}
// Caller supplies the original archive, its reviewed WGS84 export and explicit crosswalk.
// Hashes establish byte identity, not proof of conversion or source completeness.
export function adaptTiger({federalBytes,archiveBytes,exportBytes,crosswalkBytes,manifest}){
 const {jurisdiction,kind,sourceUrl,reportingYear,reviewReference,hashes}=manifest;
 if(reportingYear!=="2024-2025"||sourceUrl!==tigerArchiveUrl(jurisdiction,kind)||typeof reviewReference!=="string"||!reviewReference.trim())throw Error("Reviewed source manifest required");
 for(const [key,bytes] of Object.entries({federal:federalBytes,archive:archiveBytes,export:exportBytes,crosswalk:crosswalkBytes})){
  if(!bytes?.length||sha(bytes)!==hashes?.[key])throw Error("Input SHA-256 mismatch: "+key);
 }
 if(archiveBytes[0]!==80||archiveBytes[1]!==75||archiveBytes[2]!==3||archiveBytes[3]!==4)throw Error("Expected original ZIP archive");
 const federal=stageDirectory(decode(federalBytes),hashes.federal);
 const scoped=new Set(federal.records.filter(r=>r.jurisdiction===jurisdiction).map(r=>r.ncesLeaId));
 const [header,...rows]=parseCsv(decode(crosswalkBytes));
 if(JSON.stringify(header)!==JSON.stringify(["geoid","nces_lea_id"]))throw Error("Unexpected crosswalk columns");
 const mappings=new Map(),targets=new Set();
 const validGeoid=id=>typeof id==="string"&&/^\d{7}$/.test(id)&&id.startsWith(fips[jurisdiction]);
 for(const row of rows){
  if(row.length===1&&row[0]==="")continue;
  const [geoid,id]=row;
  if(row.length!==2||!validGeoid(geoid)||!scoped.has(id)||mappings.has(geoid)||targets.has(id))throw Error("Invalid, duplicate or cross-jurisdiction mapping");
  mappings.set(geoid,id);targets.add(id);
 }
 const input=JSON.parse(decode(exportBytes));
 if(input.type!=="FeatureCollection"||input.crs!==undefined||!Array.isArray(input.features)||!input.features.length)throw Error("Expected reviewed WGS84 export");
 const seen=new Set(),features=[],unmatchedGeoids=[];
 const codeField=layers[kind][2];
 for(const f of input.features){
  const p=f.properties;
  if(f.type!=="Feature"||!p||!validGeoid(p.GEOID)||p.STATEFP!==fips[jurisdiction]||p[codeField]!==p.GEOID.slice(2)||seen.has(p.GEOID))throw Error("Invalid or duplicate TIGER geographic identity");
  seen.add(p.GEOID);
  if(!mappings.has(p.GEOID)){unmatchedGeoids.push(p.GEOID);continue;}
  features.push({type:"Feature",properties:{ncesLeaId:mappings.get(p.GEOID),jurisdiction,boundaryKind:kind},geometry:f.geometry});
 }
 for(const geoid of mappings.keys())if(!seen.has(geoid))throw Error("Crosswalk references absent geography");
 const normalizedBytes=Buffer.from(JSON.stringify({type:"FeatureCollection",reportingYear,features}));
 const staged=features.length?stageBoundaries({federalBytes,boundaryBytes:normalizedBytes,sourceUrl:boundarySource,expectedFederalSha256:hashes.federal,expectedBoundarySha256:sha(normalizedBytes)}):null;
 return {sourceUrl,reportingYear,jurisdiction,kind,reviewReference,inputSha256:{...hashes},normalizedSha256:sha(normalizedBytes),staged,unmatchedGeoids:unmatchedGeoids.sort(),mappedCount:features.length,conversionVerified:false,sourceCompletenessVerified:false,productionAuthorized:false};
}
