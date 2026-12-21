import test from "node:test";
import assert from "node:assert/strict";
import {geographicQuery,candidateResponse} from "../src/master-control/geographic-directory.js";
const releaseId="00000000-0000-4000-8000-000000000001";
const q={releaseId,latitude:1,longitude:1};
test("requires exact numeric coordinates and explicit release",()=>{
 assert.deepEqual(geographicQuery(q),q);
 for(const body of [null,[],{}, {...q,latitude:"1"},{...q,longitude:181},{...q,latitude:NaN},{...q,releaseId:"latest"},{...q,address:"extra"}])assert.throws(()=>geographicQuery(body),/invalid_query/);
});
test("returns overlapping candidates without coordinates or authority",()=>{
 const feature=(id,kind)=>({properties:{ncesLeaId:id,jurisdiction:"AL",boundaryKind:kind,privateField:"not returned"},geometry:{type:"Polygon",coordinates:[[[0,0],[2,0],[2,2],[0,2],[0,0]]]}});
 const snapshot={releaseId,features:[feature("0100001","elementary"),feature("0100002","secondary")]};
 const r=candidateResponse(snapshot,q);
 assert.equal(r.candidates.length,2);
 assert.deepEqual(r.candidates[0],{ncesLeaId:"0100001",jurisdiction:"AL",boundaryKind:"elementary",onBoundary:false});
 assert.equal(r.manualSelectionRequired,true);
 assert.equal(r.eligibilityVerified,false);
 assert.equal(r.productionAuthorized,false);
 assert.equal(Object.hasOwn(r,"latitude"),false);
 assert.equal(candidateResponse(snapshot,{...q,latitude:3}).candidates.length,0);
 assert.throws(()=>candidateResponse({...snapshot,releaseId:"other"},q),/mismatch/);
});
