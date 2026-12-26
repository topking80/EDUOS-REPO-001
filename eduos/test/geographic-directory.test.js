import test from "node:test";
import assert from "node:assert/strict";
import {authorizedBoundaryProvider,geographicQuery,candidateResponse,candidatePreview} from "../src/master-control/geographic-directory.js";
const releaseId="00000000-0000-4000-8000-000000000001";
const q={releaseId,latitude:1,longitude:1};
test("requires exact numeric coordinates and validates an optional release",()=>{
 assert.deepEqual(geographicQuery(q),q);
 assert.deepEqual(geographicQuery({latitude:1,longitude:1}),{...q,releaseId:undefined});
 for(const body of [null,[],{}, {...q,latitude:"1"},{...q,longitude:181},{...q,latitude:NaN},{...q,releaseId:null},{...q,releaseId:"latest"},{...q,address:"extra"}])assert.throws(()=>geographicQuery(body),/invalid_query/);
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

test("preview includes only matching geometry and strips private properties",()=>{
 const feature=(id,x)=>({properties:{ncesLeaId:id,jurisdiction:"AL",boundaryKind:"unified",privateField:"secret"},geometry:{type:"Polygon",coordinates:[[[x,0],[x+2,0],[x+2,2],[x,2],[x,0]]]}});
 const a=feature("0100001",0),b=feature("0100002",10);
 const snapshot={releaseId,features:[a,b]};
 const r=candidatePreview(snapshot,q);
 assert.equal(r.preview.length,1);
 assert.deepEqual(r.preview[0].properties,{ncesLeaId:"0100001",jurisdiction:"AL",boundaryKind:"unified"});
 assert.deepEqual(r.preview[0].geometry,a.geometry);
 assert.deepEqual(candidatePreview(snapshot,{...q,latitude:3}).preview,[]);
 assert.equal(candidatePreview({releaseId,features:Array(101).fill(a)},q).preview,null);
});

test("provider distinguishes no active releases from a missing requested release",async()=>{
 for(const count of [0,1]){
  const c={query:async(sql,params)=>{
   assert.match(sql,/r\.sealed AND p\.withdrawn_at IS NULL/);
   if(params)assert.deepEqual(params,[releaseId]);
   return {rowCount:params?0:count};
  }};
  assert.equal(await authorizedBoundaryProvider(c,releaseId,q),count?null:undefined);
 }
});

test("provider filters bounds in longitude-latitude order and preserves empty snapshots",async()=>{
 const feature={properties:{ncesLeaId:"0100001",jurisdiction:"AL",boundaryKind:"unified"},
  geometry:{type:"Polygon",coordinates:[[[0,0],[3,0],[3,3],[0,3],[0,0]]]}};
 for(const features of [[feature],[]]){
  const c={query:async(sql,params)=>{
   if(params.length===1)return {rowCount:1};
   assert.deepEqual(params,[releaseId,2,1]);
   assert.match(sql,/boundary_release_id=\$1 AND bounds @> point\(\$2, \$3\)/);
   assert.match(sql,/ORDER BY nces_lea_id COLLATE "C", boundary_kind/);
   return {rows:features};
  }};
  assert.deepEqual(await authorizedBoundaryProvider(c,releaseId,{...q,longitude:2}),{releaseId,features});
 }
});
