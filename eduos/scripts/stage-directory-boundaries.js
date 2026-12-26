// Offline only. A boundary is a geographic hint, never an enrollment or access decision.
import {createHash} from "node:crypto";
import {stageDirectory} from "./stage-nces-directory.js";
import {validateBoundaryTopology} from "./directory-boundary-topology.js";
export const boundarySource="https://nces.ed.gov/programs/edge/Geographic/DistrictBoundaries";
const sha=b=>createHash("sha256").update(b).digest("hex");
const decode=b=>new TextDecoder("utf-8",{fatal:true}).decode(b);
const kinds=new Set(["elementary","secondary","unified"]);
import {polygons} from "../src/federation/directory-geography.js";
export {geographicCandidates} from "../src/federation/directory-geography.js";
export function stageBoundaries({federalBytes,boundaryBytes,sourceUrl,expectedFederalSha256,expectedBoundarySha256}){
 if(sourceUrl!==boundarySource)throw Error("Reviewed boundary source required");
 if(sha(federalBytes)!==expectedFederalSha256||sha(boundaryBytes)!==expectedBoundarySha256)throw Error("Input SHA-256 mismatch");
 const federal=stageDirectory(decode(federalBytes),expectedFederalSha256);
 const directory=new Map(federal.records.map(r=>[r.ncesLeaId,r]));
 const input=JSON.parse(decode(boundaryBytes));
 if(input.type!=="FeatureCollection"||input.reportingYear!==federal.reportingYear||input.crs!==undefined||!Array.isArray(input.features)||!input.features.length)throw Error("Expected normalized WGS84 feature collection for directory year");
 const seen=new Set(),features=[];
 for(const feature of input.features){
  const p=feature.properties;
  if(feature.type!=="Feature"||!p||!kinds.has(p.boundaryKind)||typeof p.ncesLeaId!=="string"||!/^\d{7}$/.test(p.ncesLeaId)||typeof p.jurisdiction!=="string")throw Error("Invalid boundary identity");
  const record=directory.get(p.ncesLeaId);
  if(!record||record.jurisdiction!==p.jurisdiction)throw Error("Unknown or cross-jurisdiction boundary identity");
  const key=p.ncesLeaId+":"+p.boundaryKind;
  if(seen.has(key))throw Error("Duplicate district boundary; combine parts as MultiPolygon");
  seen.add(key);
  validateBoundaryTopology(polygons(feature.geometry));
  features.push({type:"Feature",properties:{ncesLeaId:p.ncesLeaId,jurisdiction:p.jurisdiction,boundaryKind:p.boundaryKind},geometry:{type:feature.geometry.type,coordinates:feature.geometry.coordinates}});
 }
 features.sort((a,b)=>(a.properties.ncesLeaId+":"+a.properties.boundaryKind).localeCompare(b.properties.ncesLeaId+":"+b.properties.boundaryKind));
 const mapped=new Set(features.map(f=>f.properties.ncesLeaId));
 return {type:"FeatureCollection",reportingYear:federal.reportingYear,sourceUrl,inputSha256:{federal:expectedFederalSha256,boundaries:expectedBoundarySha256},features,withoutBoundary:federal.records.filter(r=>!mapped.has(r.ncesLeaId)).map(r=>({ncesLeaId:r.ncesLeaId,jurisdiction:r.jurisdiction})),topologyChecksPassed:true,topologyPolicy:"conservative-planar-v1",topologyVerified:false,sourceCompletenessVerified:false,productionAuthorized:false};
}
