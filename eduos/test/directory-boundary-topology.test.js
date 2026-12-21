import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {validateBoundaryTopology} from "../scripts/directory-boundary-topology.js";
import {stageBoundaries,boundarySource} from "../scripts/stage-directory-boundaries.js";
const ring=(x,y,w)=>[[x,y],[x+w,y],[x+w,y+w],[x,y+w],[x,y]];
const outer=ring(0,0,10);
test("accepts disconnected components and islands inside holes",()=>{
 assert.equal(validateBoundaryTopology([[outer,ring(2,2,5)],[ring(3,3,1)],[ring(20,20,1)]]).policy,"conservative-planar-v1");
});
test("rejects self intersections, repeated vertices and backtracking",()=>{
 for(const r of [
  [[0,0],[4,4],[0,4],[3,0],[0,0]],
  [[0,0],[4,0],[4,0],[4,4],[0,4],[0,0]],
  [[0,0],[4,0],[2,0],[4,4],[0,4],[0,0]]
 ])assert.throws(()=>validateBoundaryTopology([[r]]),/topology/i);
});
test("rejects outside, touching, intersecting and nested holes",()=>{
 for(const holes of [[ring(11,11,1)],[ring(0,2,1)],[ring(2,2,4),ring(4,4,4)],[ring(2,2,5),ring(3,3,1)]])
  assert.throws(()=>validateBoundaryTopology([[outer,...holes]]),/hole/i);
});
test("rejects overlapping or touching parts and bounds computation",()=>{
 for(const part of [ring(5,5,2),ring(9,9,3),ring(10,10,2)])
  assert.throws(()=>validateBoundaryTopology([[outer],[part]]),/topology/i);
 assert.throws(()=>validateBoundaryTopology([[outer]],{maxChecks:1}),/budget/);
});
test("staging enforces checks while leaving authoritative verification false",()=>{
 const federalBytes=Buffer.from("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n0100001,Fixture,AL,001,2024-2025");
 const hash=b=>createHash("sha256").update(b).digest("hex");
 const run=coordinates=>{
  const boundaryBytes=Buffer.from(JSON.stringify({type:"FeatureCollection",reportingYear:"2024-2025",features:[{type:"Feature",properties:{ncesLeaId:"0100001",jurisdiction:"AL",boundaryKind:"unified"},geometry:{type:"Polygon",coordinates}}]}));
  return stageBoundaries({federalBytes,boundaryBytes,sourceUrl:boundarySource,expectedFederalSha256:hash(federalBytes),expectedBoundarySha256:hash(boundaryBytes)});
 };
 const r=run([outer,ring(2,2,2)]);
 assert.equal(r.topologyChecksPassed,true);
 assert.equal(r.topologyVerified,false);
 assert.equal(r.productionAuthorized,false);
 assert.throws(()=>run([outer,ring(11,11,1)]),/hole/i);
});
