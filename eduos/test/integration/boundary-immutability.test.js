import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import pg from "pg";
import {PG_URL,createDatabase} from "./harness.js";

test("DIR-06F5E seals boundary history permanently",{skip:!PG_URL},async()=>{
 const db=await createDatabase();
 const owner=new pg.Client(db.ownerUrl);
 try{
  await owner.connect();
  await owner.query("CREATE SCHEMA master_control");
  for(const file of ["009_national_district_directory.sql","013_directory_boundaries.sql","014_boundary_publication.sql","015_boundary_immutability.sql"])
   await owner.query(await readFile(new URL("../../db/master-control/"+file,import.meta.url),"utf8"));
  const q=(sql,args)=>owner.query(sql,args);
  const {rows:[d]}=await q("INSERT INTO master_control.district_directory_releases(reporting_year,source_url,source_sha256) VALUES ('2024-2025','https://nces.ed.gov/fixture.zip',$1) RETURNING id",["a".repeat(64)]);
  await q("INSERT INTO master_control.district_directory_agencies(release_id,nces_lea_id,jurisdiction,name) VALUES ($1,'0100001','AL','Fixture')",[d.id]);
  const {rows:[r]}=await q("INSERT INTO master_control.district_boundary_releases(directory_release_id,source_url,archive_sha256,crosswalk_sha256,normalized_sha256) VALUES ($1,'https://www2.census.gov/fixture.zip',$2,$3,$4) RETURNING id",[d.id,"b".repeat(64),"c".repeat(64),"d".repeat(64)]);
  const geometry=JSON.stringify({type:"Polygon",coordinates:[[[0,0],[2,0],[2,2],[0,2],[0,0]]]});
  const insert=kind=>q("INSERT INTO master_control.district_boundary_features(boundary_release_id,directory_release_id,nces_lea_id,jurisdiction,boundary_kind,geometry,west,east,south,north) VALUES ($1,$2,'0100001','AL',$3,$4,0,2,0,2)",[r.id,d.id,kind,geometry]);
  await insert("unified");
  const reject=sql=>assert.rejects(q(sql),{code:"23514"});
  await reject("UPDATE master_control.district_boundary_features SET east=3");
  await reject("UPDATE master_control.district_boundary_releases SET source_url='https://example.org/changed'");
  await q("INSERT INTO master_control.district_boundary_publications(boundary_release_id,validation_sha256,approval_sha256,change_reference) VALUES ($1,$2,$3,'fixture')",[r.id,"e".repeat(64),"f".repeat(64)]);
  assert.equal((await q("SELECT sealed FROM master_control.district_boundary_releases")).rows[0].sealed,true);
  await assert.rejects(insert("secondary"),{code:"23514"});
  await reject("DELETE FROM master_control.district_boundary_features");
  await reject("DELETE FROM master_control.district_boundary_publications");
  await reject("UPDATE master_control.district_boundary_publications SET change_reference='changed'");
  await q("UPDATE master_control.district_boundary_publications SET withdrawn_at=clock_timestamp(),withdrawal_reason='fixture withdrawal'");
  await reject("UPDATE master_control.district_boundary_publications SET withdrawn_at=NULL,withdrawal_reason=NULL");
  await reject("UPDATE master_control.district_boundary_releases SET sealed=false");
  await assert.rejects(insert("secondary"),{code:"23514"});
  await reject("TRUNCATE master_control.district_boundary_features");
 }finally{
  await owner.end();
  await db.drop();
 }
});
