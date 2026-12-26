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
