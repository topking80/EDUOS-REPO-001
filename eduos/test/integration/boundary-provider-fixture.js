import {once} from "node:events";
import {randomUUID} from "node:crypto";
import pg from "pg";
import {createDatabase} from "./harness.js";
import {migrate} from "../../src/master-control/migrate.js";
import {bootstrap} from "../../src/master-control/bootstrap.js";
import {createApp} from "../../src/master-control/app.js";
import {createDb} from "../../src/master-control/db.js";
import {sha256} from "../../src/master-control/oidc.js";

export async function withBoundaryProvider(run){
 const db=await createDatabase();
 const cfg={databaseUrl:db.appUrl,schema:"master_control",rateLimitPerMinute:100,loginRateLimitPer15m:100,changeRateLimitPerMinute:100,trustedProxyIps:[],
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
  const releaseId=randomUUID(),second=randomUUID(),draft=randomUUID(),unpublished=randomUUID();
  for(const id of [releaseId,second,draft,unpublished]){
   await owner.query(`INSERT INTO district_boundary_releases(id,directory_release_id,source_url,archive_sha256,crosswalk_sha256,normalized_sha256)
    VALUES ($1,$2,'https://fixture.test/boundaries',repeat('a',64),repeat('b',64),$3)`,[id,directory.id,sha256(id)]);
   await owner.query(`INSERT INTO district_boundary_features(boundary_release_id,directory_release_id,nces_lea_id,jurisdiction,boundary_kind,geometry,west,east,south,north)
    VALUES ($1,$2,'0100001','AL','unified',$3,0,4,0,4)`,[id,directory.id,geometry]);
  }
  await owner.query("UPDATE district_boundary_releases SET sealed=true WHERE id=$1",[unpublished]);
  server=createApp({cfg,db:runtime}).listen(0,"127.0.0.1");
  await once(server,"listening");
  const publish=id=>owner.query(`INSERT INTO district_boundary_publications(boundary_release_id,validation_sha256,approval_sha256,change_reference)
   VALUES ($1,repeat('c',64),$2,'fixture')`,[id,sha256(id)]);
  await run({owner,reader,runtime,principal,releaseId,second,draft,unpublished,geometry,publish,
   base:`http://127.0.0.1:${server.address().port}/mc/api/directory`});
 }finally{
  server?.close();
  await reader.end();
  await owner.end();
  await runtime.end();
  await db.drop();
 }
}
