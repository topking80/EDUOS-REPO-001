import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import pg from "pg";
import {PG_URL,createDatabase} from "./harness.js";

test("DIR-06D stores versioned boundaries with scoped identities and owner-only access",{skip:!PG_URL},async()=>{
 const db=await createDatabase();
 const owner=new pg.Client(db.ownerUrl),app=new pg.Client(db.appUrl);
 try{
  await owner.connect();
  await owner.query("CREATE SCHEMA master_control");
  for(const file of ["009_national_district_directory.sql","013_directory_boundaries.sql","014_boundary_publication.sql"])
   await owner.query(await readFile(new URL("../../db/master-control/"+file,import.meta.url),"utf8"));
  const directory=async digest=>(await owner.query("INSERT INTO master_control.district_directory_releases(reporting_year,source_url,source_sha256) VALUES ('2024-2025','https://nces.ed.gov/fixture.zip',$1) RETURNING id",[digest.repeat(64)])).rows[0].id;
  const d1=await directory("a"),d2=await directory("b");
  for(const d of [d1,d2])await owner.query("INSERT INTO master_control.district_directory_agencies(release_id,nces_lea_id,jurisdiction,name) VALUES ($1,'0100001','AL','Fixture district')",[d]);
  const release=async (d,hash)=>(await owner.query("INSERT INTO master_control.district_boundary_releases(directory_release_id,source_url,archive_sha256,crosswalk_sha256,normalized_sha256) VALUES ($1,'https://www2.census.gov/fixture.zip',$2,$3,$4) RETURNING id",[d,"c".repeat(64),"d".repeat(64),hash.repeat(64)])).rows[0].id;
  const r1=await release(d1,"e"),r2=await release(d1,"f");
  const geometry={type:"Polygon",coordinates:[[[0,0],[2,0],[2,2],[0,2],[0,0]]]};
  const insert=(r,d,code="AL",kind="unified",g=geometry,west=0,east=2,south=0,north=2,id="0100001")=>owner.query("INSERT INTO master_control.district_boundary_features(boundary_release_id,directory_release_id,nces_lea_id,jurisdiction,boundary_kind,geometry,west,east,south,north) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",[r,d,id,code,kind,JSON.stringify(g),west,east,south,north]);
  await insert(r1,d1);
  await insert(r2,d1);
  await assert.rejects(insert(r1,d1),{code:"23505"});
  await assert.rejects(release(d1,"e"),{code:"23505"});
  // Use a free primary key so the release foreign key, not the duplicate
  // boundary constraint, is the reason PostgreSQL rejects this row.
  await assert.rejects(insert(r1,d2,"AL","secondary"),{code:"23503"});
  await assert.rejects(insert(r1,d1,"AK","elementary"),{code:"23503"});
  await assert.rejects(insert(r1,d1,"AL","elementary",geometry,0,2,0,2,"0100002"),{code:"23503"});
  await assert.rejects(insert(r1,d1,"AL","administrative"),{code:"23514"});
  await assert.rejects(insert(r1,d1,"AL","elementary",{type:"Polygon"}),{code:"23514"});
  await assert.rejects(insert(r1,d1,"AL","elementary",geometry,2,0),{code:"23514"});
  await assert.rejects(insert(r1,d1,"AL","elementary",geometry,-181,2),{code:"23514"});
  const {rows}=await owner.query("SELECT nces_lea_id FROM master_control.district_boundary_features WHERE boundary_release_id=$1 AND bounds @> point(1,1)",[r1]);
  assert.deepEqual(rows,[{nces_lea_id:"0100001"}]);
  assert.equal((await owner.query("SELECT nces_lea_id FROM master_control.district_boundary_features WHERE boundary_release_id=$1 AND bounds @> point(3,3)",[r1])).rowCount,0);
  const {rows:[idx]}=await owner.query("SELECT indexdef FROM pg_indexes WHERE schemaname='master_control' AND indexname='district_boundary_features_bounds'");
  assert.match(idx.indexdef,/USING gist/);
  const {rows:rls}=await owner.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid IN ('master_control.district_boundary_features'::regclass,'master_control.district_boundary_releases'::regclass)");
  assert.equal(rls.length,2);
  assert.ok(rls.every(x=>x.relrowsecurity&&x.relforcerowsecurity));
  const publish=(id,hash="a",validation="b".repeat(64))=>owner.query("INSERT INTO master_control.district_boundary_publications(boundary_release_id,validation_sha256,approval_sha256,change_reference) VALUES ($1,$2,$3,'fixture review')",[id,validation,hash.repeat(64)]);
  await publish(r1);
  await assert.rejects(publish(r2,"a"),{code:"23505"});
  await assert.rejects(publish(r2,"c","invalid"),{code:"23514"});
  await assert.rejects(publish("00000000-0000-4000-8000-000000000001","c"),{code:"23503"});
  await assert.rejects(owner.query("UPDATE master_control.district_boundary_publications SET withdrawn_at=clock_timestamp() WHERE boundary_release_id=$1",[r1]),{code:"23514"});
  await owner.query("UPDATE master_control.district_boundary_publications SET withdrawn_at=clock_timestamp(),withdrawal_reason='fixture withdrawal' WHERE boundary_release_id=$1",[r1]);
  await app.connect();
  await owner.query("GRANT USAGE ON SCHEMA master_control TO "+db.names.app);
  for(const table of ["district_boundary_releases","district_boundary_features","district_boundary_publications"]){
   await assert.rejects(app.query("SELECT * FROM master_control."+table),{code:"42501"});
   await owner.query("GRANT SELECT ON master_control."+table+" TO "+db.names.app);
   assert.equal((await app.query("SELECT * FROM master_control."+table)).rowCount,0);
  }
 }finally{
  await app.end();
  await owner.end();
  await db.drop();
 }
});
