import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import pg from "pg";
import {testApproval} from "./nces-approval-fixture.js";
import {PG_URL,createDatabase} from "./harness.js";
import {ingestDirectory} from "../../scripts/ingest-nces-directory.js";
import {ingestStatistics} from "../../scripts/ingest-nces-statistics.js";
const jurisdictions="AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR VI GU AS MP".split(" ");
const ids=jurisdictions.flatMap((_,i)=>Array.from({length:5},(_,j)=>String(i*5+j+1).padStart(7,"0")));
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
function input(bytes){return {bytes,expectedSha256:digest(bytes)};}
const directory=input(Buffer.from("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n"+ids.map((id,i)=>[id,"Fixture "+id,jurisdictions[Math.floor(i/5)],id,"2024-2025"].join(",")).join("\n")));
function statistics({revision="a",enrollment=0,omit=false}={}){
  return input(Buffer.from(JSON.stringify({reportingYear:"2024-2025",sourceFormat:"normalized-input-v1",inputSha256:{districts:"b".repeat(64),schools:"c".repeat(64),totals:revision.repeat(64)},records:ids.slice(0,omit?-1:undefined).map(ncesLeaId=>({ncesLeaId,schoolCount:{status:"reported",value:1},metrics:{enrollment:{status:"reported",value:enrollment},teacher_fte:{status:"reported",value:2.5},staff_fte:{status:"suppressed",value:null}}}))})));
}
test("DIR-03B5F isolated directory and statistics rehearsal: coverage, replay, roles and rollback", {skip:!PG_URL},async()=>{
  const db=await createDatabase();
  const owner=new pg.Client(db.ownerUrl);
  try{
    await owner.connect();
    await owner.query("CREATE SCHEMA master_control");
    for(const file of ["009_national_district_directory.sql","011_directory_statistics.sql","012_nces_import_approval_ledger.sql"]){
      await owner.query(await readFile(new URL("../../db/master-control/"+file,import.meta.url),"utf8"));
    }
    const first=await ingestDirectory({...directory,databaseUrl:db.ownerUrl,apply:true,...testApproval(db.ownerUrl,"directory",directory.expectedSha256)});
    assert.equal(first.records,280);
    const apply=(data,url=db.ownerUrl,releaseId=first.releaseId)=>ingestStatistics({...data,directoryReleaseId:releaseId,databaseUrl:url,apply:true,...testApproval(url,"statistics",data.expectedSha256,releaseId)});
    const count=async table=>(await owner.query("SELECT count(*)::int AS n FROM master_control."+table)).rows[0].n;
    await assert.rejects(apply(statistics(),db.appUrl),/migration owner required/);
    await assert.rejects(apply(statistics({omit:true})),/coverage does not match/);
    await assert.rejects(apply(statistics(),db.ownerUrl,"00000000-0000-4000-8000-000000000001"),/release missing/);
    assert.equal(await count("district_statistics_releases"),0);
    const data=statistics();
    const signed=testApproval(db.ownerUrl,"statistics",data.expectedSha256,first.releaseId);
    const approved=()=>ingestStatistics({...data,...signed,directoryReleaseId:first.releaseId,databaseUrl:db.ownerUrl,apply:true});
    const a=await approved();
    await assert.rejects(approved(),{code:"23505"});
    assert.equal(a.status,"imported");
    assert.equal(a.databaseCoverageVerified,true);
    assert.equal(await count("district_statistics_metrics"),1120);
    const repeat=await apply(statistics());
    assert.equal(repeat.status,"already-imported");
    assert.equal(repeat.statisticsReleaseId,a.statisticsReleaseId);
    await assert.rejects(apply(statistics({enrollment:42})),/differ from staged source/);
    // Force a failure in the second batch, after the release and first 1000 metrics were inserted.
    await owner.query(`ALTER TABLE master_control.district_statistics_metrics ADD CONSTRAINT rehearsal_fail
      CHECK (NOT (nces_lea_id='0000280' AND metric='enrollment' AND value=42))`);
    await assert.rejects(apply(statistics({revision:"d",enrollment:42})),{code:"23514"});
    assert.equal(await count("district_statistics_releases"),1);
    assert.equal(await count("district_statistics_metrics"),1120);
    assert.equal(await count("nces_import_consumptions"),3);
    assert.equal(await count("nces_import_approvals"),3);
    await owner.query("ALTER TABLE master_control.district_statistics_metrics DROP CONSTRAINT rehearsal_fail");
    const b=await apply(statistics({revision:"d",enrollment:42}));
    assert.notEqual(a.statisticsReleaseId,b.statisticsReleaseId);
    assert.equal(await count("district_statistics_releases"),2);
    assert.equal(await count("district_statistics_metrics"),2240);
    const {rows}=await owner.query("SELECT status,value::text FROM master_control.district_statistics_metrics WHERE statistics_release_id=$1 AND nces_lea_id='0000001' AND metric='staff_fte'",[a.statisticsReleaseId]);
    assert.deepEqual(rows,[{status:"suppressed",value:null}]);
    const original=await owner.query("SELECT value::text FROM master_control.district_statistics_metrics WHERE statistics_release_id=$1 AND nces_lea_id='0000001' AND metric='enrollment'",[a.statisticsReleaseId]);
    assert.equal(original.rows[0].value,"0");
  }finally{
    await owner.end();
    await db.drop();
  }
});
