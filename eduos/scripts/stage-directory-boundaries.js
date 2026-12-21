// Offline only. A boundary is a geographic hint, never an enrollment or access decision.
import {createHash} from "node:crypto";
import {stageDirectory} from "./stage-nces-directory.js";
import {validateBoundaryTopology} from "./directory-boundary-topology.js";
export const boundarySource="https://nces.ed.gov/programs/edge/Geographic/DistrictBoundaries";
const sha=b=>createHash("sha256").update(b).digest("hex");
const decode=b=>new TextDecoder("utf-8",{fatal:true}).decode(b);
const kinds=new Set(["elementary","secondary","unified"]);
const validPoint=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=180&&Math.abs(p[1])<=90;
function validateRing(ring){
 if(!Array.isArray(ring)||ring.length<4||!ring.every(validPoint)||ring[0][0]!==ring.at(-1)[0]||ring[0][1]!==ring.at(-1)[1])throw Error("Invalid linear ring");
 let area=0;
 for(let i=1;i<ring.length;i++){
  const [x,y]=ring[i-1], [u,v]=ring[i];
  if(Math.abs(x-u)>180)throw Error("Antimeridian geometry must be split before staging");
  area+=x*v-u*y;
 }
 if(!Number.isFinite(area)||area===0)throw Error("Degenerate linear ring");
}
function polygons(geometry){
 if(!geometry||!["Polygon","MultiPolygon"].includes(geometry.type))throw Error("Unsupported boundary geometry");
 const parts=geometry.type==="Polygon"?[geometry.coordinates]:geometry.coordinates;
 if(!Array.isArray(parts)||!parts.length)throw Error("Empty boundary geometry");
 for(const rings of parts){
  if(!Array.isArray(rings)||!rings.length)throw Error("Empty polygon");
  for(const ring of rings)validateRing(ring);
 }
 return parts;
}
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
// 0 outside, 1 inside, 2 on boundary. Preserve all overlapping candidates.
function ringLocation(ring,x,y){
 let inside=false;
 for(let i=1;i<ring.length;i++){
  const [a,b]=ring[i-1],[c,d]=ring[i];
  const cross=(x-a)*(d-b)-(y-b)*(c-a);
  if(cross===0&&x>=Math.min(a,c)&&x<=Math.max(a,c)&&y>=Math.min(b,d)&&y<=Math.max(b,d))return 2;
  if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)inside=!inside;
 }
 return inside?1:0;
}
function polygonLocation(rings,x,y){
 const outer=ringLocation(rings[0],x,y);
 if(!outer)return 0;
 if(outer===2)return 2;
 for(const hole of rings.slice(1)){
  const loc=ringLocation(hole,x,y);
  if(loc===2)return 2;
  if(loc===1)return 0;
 }
 return 1;
}
export function geographicCandidates(staged,{longitude,latitude}){
 if(!validPoint([longitude,latitude]))throw Error("Invalid WGS84 coordinates");
 const candidates=[];
 for(const f of staged.features){
  const locations=polygons(f.geometry).map(rings=>polygonLocation(rings,longitude,latitude));
  if(locations.some(Boolean))candidates.push({...f.properties,onBoundary:locations.includes(2)});
 }
 return {candidates,manualSelectionRequired:true,eligibilityVerified:false,productionAuthorized:false};
}
