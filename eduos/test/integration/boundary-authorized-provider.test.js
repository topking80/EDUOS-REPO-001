import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {randomUUID} from "node:crypto";
import pg from "pg";
import {PG_URL,createDatabase} from "./harness.js";
import {migrate} from "../../src/master-control/migrate.js";
import {bootstrap} from "../../src/master-control/bootstrap.js";
import {createApp} from "../../src/master-control/app.js";
import {createDb} from "../../src/master-control/db.js";
import {sha256} from "../../src/master-control/oidc.js";

test("DIR-06F6 operators can only read active published boundaries",{skip:!PG_URL},async()=>{
 const db=await createDatabase();
 const cfg={databaseUrl:db.appUrl,schema:"master_control",rateLimitPerMinute:100,
  oidcIssuer:"https://fixture.test",oidcClientId:"fixture",oidcScopes:["openid"]};
 const runtime=createDb(cfg);
 const owner=new pg.Client(db.ownerUrl),reader=new pg.Client(db.appUrl);
 let server;
 try{
  await migrate({url:db.ownerUrl,appRole:db.names.app});
  const {principal}=await bootstrap({cfg,subject:"op",name:"Operator",approval:"fixture"});
  await owner.connect();
  await reader.connect();
  for(const c of [owner,reader])await c.query("SET search_path = master_control, pg_temp");
  await owner.query(`INSERT INTO operators(principal_id,oidc_issuer,oidc_subject,display_name,created_by,idp_id)
   VALUES ('op-otheruser',$1,'op-otheruser','Other','bootstrap','primary')`,[cfg.oidcIssuer]);
  for(const id of [principal,"op-otheruser"])await owner.query(`INSERT INTO sessions(token_hash,principal_id,expires_at)
   VALUES ($1,$2,now()+interval '1 hour')`,[sha256(id),id]);
  const {rows:[directory]}=await owner.query(`INSERT INTO district_directory_releases(reporting_year,source_url,source_sha256)
   VALUES ('2024-2025','https://fixture.test/directory',repeat('a',64)) RETURNING id`);
  await owner.query(`INSERT INTO district_directory_agencies(release_id,nces_lea_id,jurisdiction,name)
   VALUES ($1,'0100001','AL','Fixture')`,[directory.id]);
  const geometry={type:"Polygon",coordinates:[[[0,0],[4,0],[4,1],[1,1],[1,4],[0,4],[0,0]]]};
  const releaseId=randomUUID(),draft=randomUUID(),unpublished=randomUUID();
  for(const id of [releaseId,draft,unpublished]){
   await owner.query(`INSERT INTO district_boundary_releases(id,directory_release_id,source_url,archive_sha256,crosswalk_sha256,normalized_sha256)
    VALUES ($1,$2,'https://fixture.test/boundaries',repeat('a',64),repeat('b',64),$3)`,[id,directory.id,sha256(id)]);
   await owner.query(`INSERT INTO district_boundary_features(boundary_release_id,directory_release_id,nces_lea_id,jurisdiction,boundary_kind,geometry,west,east,south,north)
    VALUES ($1,$2,'0100001','AL','unified',$3,0,4,0,4)`,[id,directory.id,geometry]);
  }
  await owner.query("UPDATE district_boundary_releases SET sealed=true WHERE id=$1",[unpublished]);
  const tables={district_boundary_releases:"id",district_boundary_features:"boundary_release_id",district_boundary_publications:"boundary_release_id"};
  async function visible(actor,ids){
   if(actor)await reader.query("SELECT set_config('mc.principal_id',$1,false)",[actor]);
   for(const [table,key] of Object.entries(tables)){
    const {rows}=await reader.query(`SELECT ${key} AS id FROM ${table}`);
    assert.deepEqual(rows,ids.map(id=>({id})),table);
   }
  }
  server=createApp({cfg,db:runtime}).listen(0,"127.0.0.1");
  await once(server,"listening");
  async function post(status,{id=releaseId,longitude=3,latitude=0.5,actor=principal}={}){
   const headers={"content-type":"application/json"};
   if(actor)Object.assign(headers,{cookie:"eduos_mc="+actor,"x-csrf-token":sha256("mc-csrf:"+actor)});
   const res=await fetch(`http://127.0.0.1:${server.address().port}/mc/api/directory/geographic-candidates`,
    {method:"POST",headers,body:JSON.stringify({releaseId:id,longitude,latitude})});
   const body=await res.json();
   assert.equal(res.status,status,JSON.stringify(body));
   return body;
  }
  const unavailable={error:"boundary_data_unavailable",manualSelectionRequired:true};
  const missing={error:"boundary_release_not_found",manualSelectionRequired:true};
  assert.deepEqual(await post(503),unavailable);
  const publish=id=>owner.query(`INSERT INTO district_boundary_publications(boundary_release_id,validation_sha256,approval_sha256,change_reference)
   VALUES ($1,repeat('c',64),$2,'fixture')`,[id,sha256(id)]);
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
 }finally{
  server?.close();
  await reader.end();
  await owner.end();
  await runtime.end();
  await db.drop();
 }
});
