import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import pg from "pg";
import {PG_URL,createDatabase} from "./harness.js";
test("NCES ledger binds directory approval and consumes it only once",{skip:!PG_URL},async()=>{
  const db=await createDatabase();
  const owner=new pg.Client(db.ownerUrl),app=new pg.Client(db.appUrl);
  const h=c=>c.repeat(64);
  try{
    await owner.connect();
    await owner.query("CREATE SCHEMA master_control");
    for(const file of ["009_national_district_directory.sql","011_directory_statistics.sql","012_nces_import_approval_ledger.sql"]){
      await owner.query(await readFile(new URL("../../db/master-control/"+file,import.meta.url),"utf8"));
    }
    const {rows:[d]}=await owner.query("INSERT INTO master_control.district_directory_releases(reporting_year,source_url,source_sha256) VALUES ('2024-2025','https://nces.ed.gov/fixture.zip',$1) RETURNING id",[h("a")]);
    const register=async(hash,expired=false)=>(await owner.query(`INSERT INTO master_control.nces_import_approvals
      (approval_sha256,operation,reporting_year,source_release,input_sha256,target_sha256,validation_sha256,preflight_sha256,change_id,issued_at,expires_at)
      VALUES ($1,'directory','2024-2025','1a',$2,$3,$4,$5,'fixture',clock_timestamp()-interval '2 hours',clock_timestamp()+($6::int * interval '1 hour')) RETURNING id`,[h(hash),h("a"),h("b"),h("c"),h("d"),expired?-1:1])).rows[0].id;
    const id=await register("e"),expired=await register("f",true);
    const consume=(approval=id,target=h("b"),client=owner)=>client.query("SELECT master_control.consume_nces_import_approval($1,'directory',$2,$3,$4,NULL)",[approval,h("a"),target,d.id]);
    await assert.rejects(consume(id,h("0")),/scope mismatch/);
    await assert.rejects(consume(expired),/validity window/);
    await owner.query("BEGIN");
    await consume();
    await owner.query("ROLLBACK");
    assert.equal((await owner.query("SELECT count(*)::int AS n FROM master_control.nces_import_consumptions")).rows[0].n,0);
    await consume();
    await assert.rejects(consume(),{code:"23505"});
    await assert.rejects(register("e"),{code:"23505"});
    const {rows}=await owner.query("SELECT approval_id,operation,directory_release_id FROM master_control.nces_import_consumptions");
    assert.deepEqual(rows,[{approval_id:id,operation:"directory",directory_release_id:d.id}]);
    await app.connect();
    await assert.rejects(consume(id,h("b"),app),{code:"42501"});
    await assert.rejects(app.query("SELECT * FROM master_control.nces_import_approvals"),{code:"42501"});
  }finally{
    await app.end();await owner.end();await db.drop();
  }
});
