import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {ingestBoundaries} from "../../scripts/ingest-directory-boundaries.js";
import {tigerArchiveUrl} from "../../scripts/adapt-tiger-boundaries.js";
const geometry={type:"Polygon",coordinates:[[[0,0],[2,0],[2,2],[0,2],[0,0]]]};
const federal=Buffer.from("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n0100001,Fixture,AL,001,2024-2025\n");
const archive=Buffer.from([80,75,3,4]);
const crosswalk=Buffer.from("geoid,nces_lea_id\n0100001,0100001\n");
const exp=Buffer.from(JSON.stringify({type:"FeatureCollection",features:[{type:"Feature",properties:{GEOID:"0100001",STATEFP:"01",UNSDLEA:"00001"},geometry}]}));
const hashes=Object.fromEntries(Object.entries({federal,archive,crosswalk,export:exp}).map(([k,b])=>[k,createHash("sha256").update(b).digest("hex")]));
const opts={directoryReleaseId:"00000000-0000-4000-8000-000000000001",inputs:{federalBytes:federal,archiveBytes:archive,crosswalkBytes:crosswalk,exportBytes:exp,manifest:{jurisdiction:"AL",kind:"unified",sourceUrl:tigerArchiveUrl("AL","unified"),reportingYear:"2024-2025",reviewReference:"fixture",hashes}}};
import {readFile} from "node:fs/promises";
import pg from "pg";
import {PG_URL,createDatabase} from "./harness.js";

test("DIR-06F5D importer commits unpublished features and rolls back failed imports",{skip:!PG_URL},async()=>{
 const db=await createDatabase();
 const owner=new pg.Client(db.ownerUrl),app=new pg.Client(db.appUrl);
 try{
  await owner.connect();
  await owner.query("CREATE SCHEMA master_control");
  for(const file of ["009_national_district_directory.sql","013_directory_boundaries.sql","014_boundary_publication.sql"])
   await owner.query(await readFile(new URL("../../db/master-control/"+file,import.meta.url),"utf8"));
  const directory=async (year,hash)=>(await owner.query("INSERT INTO master_control.district_directory_releases(reporting_year,source_url,source_sha256) VALUES ($1,'https://nces.ed.gov/fixture.zip',$2) RETURNING id",[year,hash])).rows[0].id;
  const d=await directory("2024-2025",hashes.federal);
  const wrong=await directory("2024-2025","a".repeat(64));
  const count=async table=>(await owner.query("SELECT count(*)::int AS n FROM master_control."+table)).rows[0].n;
  const counts=async()=>Promise.all(["district_boundary_releases","district_boundary_features","district_boundary_publications"].map(count));
  const apply=id=>ingestBoundaries(owner,{...opts,directoryReleaseId:id,apply:true});
  assert.equal((await ingestBoundaries(owner,{...opts,directoryReleaseId:d})).dryRun,true);
  await assert.rejects(apply(wrong),/Directory release mismatch/);
  await assert.rejects(apply(d),{code:"23503"});
  assert.deepEqual(await counts(),[0,0,0]);
  await owner.query("INSERT INTO master_control.district_directory_agencies(release_id,nces_lea_id,jurisdiction,name) VALUES ($1,'0100001','AL','Fixture district')",[d]);
  const result=await apply(d);
  assert.equal(result.published,false);
  assert.equal(result.dryRun,false);
  assert.deepEqual(await counts(),[1,1,0]);
  const {rows:[feature]}=await owner.query("SELECT geometry, nces_lea_id, bounds @> point(1,1) AS inside, bounds @> point(3,3) AS outside FROM master_control.district_boundary_features WHERE boundary_release_id=$1",[result.boundaryReleaseId]);
  assert.deepEqual(feature,{geometry,nces_lea_id:"0100001",inside:true,outside:false});
  await assert.rejects(apply(d),{code:"23505"});
  assert.deepEqual(await counts(),[1,1,0]);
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
