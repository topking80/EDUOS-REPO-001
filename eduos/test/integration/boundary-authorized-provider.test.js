import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {PG_URL} from "./harness.js";
import {withBoundaryProvider} from "./boundary-provider-fixture.js";
import {sha256} from "../../src/master-control/oidc.js";

test("DIR-06F6 operators can only read active published boundaries",{skip:!PG_URL},()=>withBoundaryProvider(async({reader,owner,principal,releaseId,draft,unpublished,geometry,publish,base})=>{
  const tables={district_boundary_releases:"id",district_boundary_features:"boundary_release_id",district_boundary_publications:"boundary_release_id"};
  async function visible(actor,ids){
   if(actor)await reader.query("SELECT set_config('mc.principal_id',$1,false)",[actor]);
   for(const [table,key] of Object.entries(tables)){
    const {rows}=await reader.query(`SELECT ${key} AS id FROM ${table}`);
    assert.deepEqual(rows,ids.map(id=>({id})),table);
   }
  }
  async function post(status,{id=releaseId,longitude=3,latitude=0.5,actor=principal}={}){
   const headers={"content-type":"application/json"};
   if(actor)Object.assign(headers,{cookie:"eduos_mc="+actor,"x-csrf-token":sha256("mc-csrf:"+actor)});
   const res=await fetch(`${base}/geographic-candidates`,
    {method:"POST",headers,body:JSON.stringify({releaseId:id,longitude,latitude})});
   const body=await res.json();
   assert.equal(res.status,status,JSON.stringify(body));
   return body;
  }
  const unavailable={error:"boundary_data_unavailable",manualSelectionRequired:true};
  const missing={error:"boundary_release_not_found",manualSelectionRequired:true};
  assert.deepEqual(await post(503),unavailable);
  await publish(releaseId);
  await visible(null,[]);
  await visible("op-otheruser",[]);
  await visible(principal,[releaseId]);
  for(const [table,key] of Object.entries(tables)){
   for(const sql of [`INSERT INTO ${table} DEFAULT VALUES`,`UPDATE ${table} SET ${key}=${key}`,`DELETE FROM ${table}`])
    await assert.rejects(reader.query(sql),{code:"42501"});
  }
  assert.deepEqual(await post(401,{actor:null}),{error:"sign_in_required"});
  assert.deepEqual(await post(403,{actor:"op-otheruser"}),{error:"not_authorized"});
  for(const id of [draft,unpublished,randomUUID()])assert.deepEqual(await post(404,{id}),missing);
  const properties={ncesLeaId:"0100001",jurisdiction:"AL",boundaryKind:"unified"};
  const data={releaseId,manualSelectionRequired:true,eligibilityVerified:false,productionAuthorized:false};
  assert.deepEqual(await post(200),{data:{...data,candidates:[{...properties,onBoundary:false}],preview:[{properties,geometry}]}});
  for(const longitude of [2,5])assert.deepEqual(await post(200,{longitude,latitude:2}),{data:{...data,candidates:[],preview:[]}});
  await owner.query("UPDATE district_boundary_publications SET withdrawn_at=clock_timestamp(),withdrawal_reason='fixture'");
  await visible(principal,[]);
  assert.deepEqual(await post(503),unavailable);
  await publish(draft);
  await visible(principal,[draft]);
  assert.deepEqual(await post(404),missing);
}));
