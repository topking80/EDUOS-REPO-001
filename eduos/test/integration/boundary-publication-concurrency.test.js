import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import pg from "pg";
import {PG_URL,createDatabase} from "./harness.js";


test("DIR-06F5F5 backfills existing seals and serializes publication against inserts",{skip:!PG_URL},async()=>{
 const db=await createDatabase();
 const a=new pg.Client(db.ownerUrl), b=new pg.Client(db.ownerUrl);
 const q=(sql,args)=>a.query(sql,args);
 try {
  await a.connect(); await b.connect();
  await q("CREATE SCHEMA master_control");
  for(const file of ["009_national_district_directory.sql","013_directory_boundaries.sql","014_boundary_publication.sql"])
   await q(await readFile(new URL("../../db/master-control/"+file,import.meta.url),"utf8"));
  const {rows:[d]}=await q("INSERT INTO master_control.district_directory_releases(reporting_year,source_url,source_sha256) VALUES ('2024-2025','https://nces.ed.gov/fixture.zip',$1) RETURNING id",["a".repeat(64)]);
  await q("INSERT INTO master_control.district_directory_agencies(release_id,nces_lea_id,jurisdiction,name) VALUES ($1,'0100001','AL','Fixture')",[d.id]);
  const release=async n=>(await q("INSERT INTO master_control.district_boundary_releases(directory_release_id,source_url,archive_sha256,crosswalk_sha256,normalized_sha256) VALUES ($1,'https://www2.census.gov/fixture.zip',$2,$3,$4) RETURNING id",[d.id,"b".repeat(64),"c".repeat(64),n.repeat(64)])).rows[0].id;
  const publish=(client,id,n)=>client.query("INSERT INTO master_control.district_boundary_publications(boundary_release_id,validation_sha256,approval_sha256,change_reference) VALUES ($1,$2,$3,'fixture')",[id,"e".repeat(64),n.repeat(64)]);
  const geometry=JSON.stringify({type:"Polygon",coordinates:[[[0,0],[2,0],[2,2],[0,2],[0,0]]]});
  const insert=(client,id,kind)=>client.query("INSERT INTO master_control.district_boundary_features(boundary_release_id,directory_release_id,nces_lea_id,jurisdiction,boundary_kind,geometry,west,east,south,north) VALUES ($1,$2,'0100001','AL',$3,$4,0,2,0,2)",[id,d.id,kind,geometry]);
  const old=await release("1"), withdrawn=await release("2"), pending=await release("3");
  await insert(a,old,"unified"); await insert(a,withdrawn,"unified"); await insert(a,pending,"unified");
  await publish(a,old,"4"); await publish(a,withdrawn,"5");
  await q("UPDATE master_control.district_boundary_publications SET withdrawn_at=clock_timestamp(),withdrawal_reason='fixture' WHERE boundary_release_id=$1",[withdrawn]);
  await q(await readFile(new URL("../../db/master-control/015_boundary_immutability.sql",import.meta.url),"utf8"));
  const seals=Object.fromEntries((await q("SELECT id,sealed FROM master_control.district_boundary_releases")).rows.map(r=>[r.id,r.sealed]));
  assert.deepEqual(seals,{[old]:true,[withdrawn]:true,[pending]:false});
  await assert.rejects(insert(a,old,"secondary"),{code:"23514"});
  await assert.rejects(insert(a,withdrawn,"secondary"),{code:"23514"});
  await b.query("SET statement_timeout='10s'");
  // Publication holds the release row lock. A concurrent insert cannot slip through.
  await q("BEGIN"); await publish(a,pending,"6");
  const blocked=insert(b,pending,"secondary").then(()=>null,e=>e.code);
  await q("COMMIT");
  assert.equal(await blocked,"23514");
  assert.equal((await q("SELECT count(*)::int AS n FROM master_control.district_boundary_features WHERE boundary_release_id=$1",[pending])).rows[0].n,1);
  // A rolled-back publication must not permanently seal a draft.
  const draft=await release("7");
  await q("BEGIN"); await publish(a,draft,"8"); await q("ROLLBACK");
  await insert(b,draft,"unified");
  assert.equal((await q("SELECT sealed FROM master_control.district_boundary_releases WHERE id=$1",[draft])).rows[0].sealed,false);
  // An insertion committed before publication remains part of the sealed release.
  await q("BEGIN"); await insert(a,draft,"secondary");
  const publication=publish(b,draft,"9").then(()=>null,e=>e.code);
  await q("COMMIT"); assert.equal(await publication,null);
  assert.equal((await q("SELECT count(*)::int AS n FROM master_control.district_boundary_features WHERE boundary_release_id=$1",[draft])).rows[0].n,2);
  await assert.rejects(insert(a,draft,"elementary"),{code:"23514"});
 } finally {
  await a.query("ROLLBACK").catch(()=>{});
  await b.query("ROLLBACK").catch(()=>{});
  await Promise.allSettled([a.end(),b.end()]);
  await db.drop();
 }
});
