import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { PG_URL, createDatabase } from "./harness.js";

test("DIR-03B2 statistics are release-scoped and distinguish unavailable data", {skip:!PG_URL}, async()=>{
  const db=await createDatabase();
  const owner=new pg.Client(db.ownerUrl);
  const app=new pg.Client(db.appUrl);
  try{
    await owner.connect();
    await owner.query("CREATE SCHEMA master_control");
    for(const file of ["009_national_district_directory.sql","011_directory_statistics.sql"]){
      await owner.query(await readFile(new URL("../../db/master-control/"+file,import.meta.url),"utf8"));
    }
    const directory=async hash=>(await owner.query("INSERT INTO master_control.district_directory_releases(reporting_year,source_url,source_sha256) VALUES ('2024-2025','https://nces.ed.gov/fixture.zip',$1) RETURNING id",[hash.repeat(64)])).rows[0].id;
    const a=await directory("a"),b=await directory("b");
    await owner.query("INSERT INTO master_control.district_directory_agencies(release_id,nces_lea_id,jurisdiction,name) VALUES ($1,'0100001','AL','Fixture'),($2,'0100002','AL','Other')",[a,b]);
    const snapshot=async hash=>(await owner.query("INSERT INTO master_control.district_statistics_releases(directory_release_id,district_input_sha256,school_input_sha256,totals_input_sha256) VALUES ($1,$2,$3,$4) RETURNING id",[a,hash.repeat(64),"c".repeat(64),"d".repeat(64)])).rows[0].id;
    const s=await snapshot("e"),next=await snapshot("f");
    const metric=(sid,did,id,key,status,value)=>owner.query("INSERT INTO master_control.district_statistics_metrics(statistics_release_id,directory_release_id,nces_lea_id,metric,status,value) VALUES ($1,$2,$3,$4,$5,$6)",[sid,did,id,key,status,value]);
    await metric(s,a,"0100001","enrollment","reported",0);
    await metric(s,a,"0100001","teacher_fte","reported",2.5);
    await metric(s,a,"0100001","staff_fte","suppressed",null);
    await metric(next,a,"0100001","enrollment","missing",null);
    await assert.rejects(metric(s,a,"0100001","enrollment","reported",1),{code:"23505"});
    await assert.rejects(metric(s,a,"0100001","school_count","reported",1.5),{code:"23514"});
    await assert.rejects(metric(s,a,"0100001","school_count","missing",0),{code:"23514"});
    await assert.rejects(metric(s,a,"0100001","school_count","reported",null),{code:"23514"});
    await assert.rejects(metric(s,a,"0100001","school_count","reported",-1),{code:"23514"});
    await assert.rejects(metric(s,b,"0100002","school_count","reported",1),{code:"23503"});
    await assert.rejects(metric(s,a,"0100002","school_count","reported",1),{code:"23503"});
    await assert.rejects(snapshot("e"),{code:"23505"});
    const {rows}=await owner.query("SELECT status,value::text FROM master_control.district_statistics_metrics WHERE metric='enrollment' ORDER BY status");
    assert.deepEqual(rows,[{status:"missing",value:null},{status:"reported",value:"0"}]);
    await app.connect();
    await assert.rejects(app.query("SELECT * FROM master_control.district_statistics_metrics"),{code:"42501"});
  }finally{
    await app.end();
    await owner.end();
    await db.drop();
  }
});
