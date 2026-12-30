import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {stageBoundaries,geographicCandidates,boundarySource} from "../scripts/stage-directory-boundaries.js";
const hash=b=>createHash("sha256").update(b).digest("hex");
const federalBytes=Buffer.from("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n0100001,Elementary,AL,001,2024-2025\n0100002,Secondary,AL,002,2024-2025\n0100003,Unmapped,AL,003,2024-2025\n0200001,Other,AK,001,2024-2025");
const ring=(x,y,w)=>[[x,y],[x+w,y],[x+w,y+w],[x,y+w],[x,y]];
const feature=(id,kind,geometry,jurisdiction="AL")=>({type:"Feature",properties:{ncesLeaId:id,boundaryKind:kind,jurisdiction},geometry});
const elementary=feature("0100001","elementary",{type:"Polygon",coordinates:[ring(0,0,10),ring(3,3,2)]});
const secondary=feature("0100002","secondary",{type:"MultiPolygon",coordinates:[[ring(0,0,10)],[ring(20,20,2)]]});
const run=(features,overrides={},inputOverrides={})=>{
 const boundaryBytes=Buffer.from(JSON.stringify({type:"FeatureCollection",reportingYear:"2024-2025",features,...inputOverrides}));
 return stageBoundaries({federalBytes,boundaryBytes,sourceUrl:boundarySource,expectedFederalSha256:hash(federalBytes),expectedBoundarySha256:hash(boundaryBytes),...overrides});
};
test("Preserves overlapping grade-level districts and manual fallback",()=>{
 const r=run([secondary,elementary]);
 const find=(longitude,latitude)=>geographicCandidates(r,{longitude,latitude});
 assert.deepEqual(find(1,1).candidates.map(c=>c.ncesLeaId),["0100001","0100002"]);
 assert.deepEqual(find(4,4).candidates.map(c=>c.ncesLeaId),["0100002"]);
 assert.deepEqual(find(21,21).candidates.map(c=>c.ncesLeaId),["0100002"]);
 assert.equal(find(3,4).candidates[0].onBoundary,true);
 assert.equal(find(0,1).candidates.every(c=>c.onBoundary),true);
 assert.deepEqual(find(40,40).candidates,[]);
 assert.equal(find(40,40).manualSelectionRequired,true);
 assert.equal(find(1,1).eligibilityVerified,false);
 assert.equal(find(1,1).productionAuthorized,false);
 assert.deepEqual(r.withoutBoundary.map(c=>c.ncesLeaId),["0100003","0200001"]);
 assert.equal(r.topologyVerified,false);
 assert.equal(r.sourceCompletenessVerified,false);
 assert.throws(()=>find(181,0),/Invalid WGS84/);
});
test("Rejects unreviewed source, wrong release, duplicate and invalid geographic identity",()=>{
 assert.throws(()=>run([elementary],{sourceUrl:"https://example.org"}),/Reviewed/);
 assert.throws(()=>run([elementary],{expectedBoundarySha256:"0".repeat(64)}),/SHA-256/);
 assert.throws(()=>run([elementary],{},{reportingYear:"2025-2026"}),/directory year/);
 assert.throws(()=>run([elementary],{},{crs:{}}),/WGS84/);
 assert.throws(()=>run([elementary,elementary]),/Duplicate/);
 assert.throws(()=>run([feature("0200001","unified",elementary.geometry)]),/cross-jurisdiction/);
 assert.throws(()=>run([feature("0100001","administrative",elementary.geometry)]),/identity/);
 assert.throws(()=>run([feature("9999999","unified",elementary.geometry)]),/Unknown/);
});
test("Rejects unsupported, open, degenerate and unsplit antimeridian geometries",()=>{
 for(const geometry of [
  {type:"Point",coordinates:[0,0]},
  {type:"Polygon",coordinates:[[[0,0],[1,0],[1,1],[0,1]]]},
  {type:"Polygon",coordinates:[[[0,0],[1,0],[2,0],[0,0]]]},
  {type:"Polygon",coordinates:[[[179,0],[-179,0],[-179,1],[179,1],[179,0]]]}
 ])assert.throws(()=>run([feature("0100001","elementary",geometry)]),/geometry|ring/);
});
test("Decimal shared edges retain both candidates without absorbing nearby points",()=>{
 for(const [offset,scale] of [[0,1],[60,1],[0,1e-6]]){
  const point=(x,y)=>[offset+x*scale,offset+y*scale];
  const a=point(.1,.1),b=point(.3,.5);
  for(const [start,end] of [[a,b],[b,a]]){
   const r=run([
    feature("0100001","elementary",{type:"Polygon",coordinates:[[start,end,point(0,.3),start]]}),
    feature("0100002","secondary",{type:"Polygon",coordinates:[[end,start,point(.4,.3),end]]})
   ]);
   const find=x=>geographicCandidates(r,{longitude:offset+x*scale,latitude:offset+.3*scale});
   const at=find(.2);
   assert.deepEqual(at.candidates.map(c=>[c.ncesLeaId,c.onBoundary]),[["0100001",true],["0100002",true]]);
   assert.equal(at.manualSelectionRequired,true);
   assert.equal(at.eligibilityVerified,false);
   assert.equal(at.productionAuthorized,false);
   for(const [delta,id] of [[-1e-10,"0100001"],[1e-10,"0100002"]]){
    assert.deepEqual(find(.2+delta).candidates.map(c=>[c.ncesLeaId,c.onBoundary]),[[id,false]]);
   }
  }
 }
});
test("Decimal hole edge is a boundary but the hole interior is excluded",()=>{
 const hole=[[.1,.1],[.3,.5],[.4,.3],[.1,.1]];
 const r=run([feature("0100001","elementary",{type:"Polygon",coordinates:[ring(0,0,1),hole]})]);
 const flags=longitude=>geographicCandidates(r,{longitude,latitude:.3}).candidates.map(c=>c.onBoundary);
 assert.deepEqual(flags(.2),[true]);
 assert.deepEqual(flags(.2-1e-10),[false]);
 assert.deepEqual(flags(.2+1e-10),[]);
});
