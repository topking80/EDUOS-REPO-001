import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {setTimeout as delay} from "node:timers/promises";
import {PG_URL} from "./harness.js";
import {withBoundaryProvider} from "./boundary-provider-fixture.js";
import {sha256} from "../../src/master-control/oidc.js";
import {recordRestore} from "../../src/master-control/after-restore.js";

test("DIR-06F7 active choice, rollback, withdrawal and restore",{skip:!PG_URL},()=>withBoundaryProvider(async({
 owner,reader,runtime,principal,releaseId,second,draft,unpublished,publish,base
})=>{
 const path="/boundary-release/active";
 async function request(method,body,status,actor=principal,csrf=true){
  const headers={"content-type":"application/json"};
  if(actor)headers.cookie="eduos_mc="+actor;
  if(csrf)headers["x-csrf-token"]=sha256("mc-csrf:"+actor);
  const res=await fetch(base+(method==="POST"?"/geographic-candidates":path),{method,headers,body:JSON.stringify(body)});
  const result=await res.json();
  if(status)assert.equal(res.status,status,JSON.stringify(result));
  if(res.ok)assert.equal(res.headers.get("cache-control"),"no-store");
  return status?result:res.status;
 }
 const choice=(releaseId,expectedVersion)=>({releaseId,expectedVersion,reason:"Fixture change"});
 const put=(id,v,status)=>request("PUT",choice(id,v),status);
 const check=async(releaseId,version)=>assert.deepEqual(await request("GET",undefined,200),{data:{releaseId,version}});
 const point={latitude:0.5,longitude:3};
 const unavailable=async()=>assert.deepEqual(await request("POST",point,503),{error:"boundary_data_unavailable",manualSelectionRequired:true});
 await publish(releaseId);
 await publish(second);
 await check(null,0);
 await unavailable();
 const first=choice(releaseId,0);
 for(const method of ["GET","PUT"]){
  const body=method==="PUT"?first:undefined;
  await request(method,body,401,null);
  await request(method,body,403,"op-otheruser");
 }
 await request("PUT",first,403,principal,false);
 for(const patch of [{reason:" "},{reason:"x".repeat(201)},{expectedVersion:-1},{expectedVersion:"0"},{releaseId:"bad"},{extra:true}])
  await request("PUT",{...first,...patch},400);
 for(const id of [draft,unpublished,randomUUID()])await put(id,0,404);
 assert.deepEqual(await put(releaseId,0,200),{data:{releaseId,version:1}});
 await check(releaseId,1);
 const implicit=await request("POST",point,200);
 assert.deepEqual(implicit,await request("POST",{...point,releaseId},200));
 assert.equal(implicit.data.releaseId,releaseId);
 assert.equal((await request("POST",{...point,releaseId:second},200)).data.releaseId,second);
 await put(second,1,200);
 await check(second,2);
 await put(releaseId,2,200);
 await check(releaseId,3);
 await put(null,1,409);
 await put(null,3,200);
 await check(null,4);
 await unavailable();
 assert.deepEqual((await Promise.all([put(releaseId,4),put(second,4)])).sort(),[200,409]);
 const history=async()=> (await reader.query("SELECT * FROM district_boundary_selections ORDER BY version")).rows;
 await reader.query("SELECT set_config('mc.principal_id',$1,false)",[principal]);
 const events=await history();
 assert.equal(events.length,5);
 assert.deepEqual(events.slice(0,4).map(e=>e.boundary_release_id),[releaseId,second,releaseId,null]);
 for(const e of events){
  assert.equal(e.selected_by,principal);
  assert.ok(e.selected_at instanceof Date);
  assert.equal(e.reason,first.reason);
 }
 await recordRestore(runtime,{note:"Synthetic restore drill"});
 await check(null,6);
 await unavailable();
 assert.equal((await history())[5].selected_by,"system:restore");
 await put(releaseId,6,200);
 await owner.query("UPDATE district_boundary_publications SET withdrawn_at=clock_timestamp(),withdrawal_reason='fixture' WHERE boundary_release_id=$1",[releaseId]);
 await check(null,7);
 assert.equal((await history())[6].boundary_release_id,releaseId);
 await unavailable();
 await request("POST",{...point,releaseId},404);
 await put(releaseId,7,404);
 await put(null,7,200);
 await put(second,8,200);
 await check(second,9);
}));

test("DIR-06F7 direct SQL enforces operator scope and append-only history",{skip:!PG_URL},()=>withBoundaryProvider(async({
 owner,reader,principal,releaseId,publish
})=>{
 await publish(releaseId);
 await owner.query(`INSERT INTO nodes(id,kind,name,status,effective_from,approval_reference,created_by)
  VALUES ('district-test','district','District','active',current_date,'fixture','fixture');
  INSERT INTO operators(principal_id,oidc_issuer,oidc_subject,display_name,created_by,idp_id)
  SELECT 'op-districtuser',oidc_issuer,'district','District user','fixture',idp_id FROM operators WHERE principal_id='op-otheruser';
  INSERT INTO role_assignments(id,principal_id,role_id,node_id,status,effective_from,approval_reference,created_by)
  VALUES ('district-role','op-districtuser','district-superintendent','district-test','active',current_date,'fixture','fixture')`);
 const select="SELECT select_boundary_release($1,0,'Fixture')";
 const table="district_boundary_selections";
 const changes=[`UPDATE ${table} SET reason='changed'`,`DELETE FROM ${table}`,`TRUNCATE ${table}`];
 const insert=`INSERT INTO ${table}(version,selected_by,reason) VALUES (2,'system:restore','fake')`;
 await reader.query("SELECT set_config('mc.principal_id',$1,false)",[principal]);
 await reader.query(select,[releaseId]);
 await reader.query("RESET mc.principal_id");
 for(const actor of [null,"op-otheruser","op-districtuser",principal]){
  if(actor)await reader.query("SELECT set_config('mc.principal_id',$1,false)",[actor]);
  assert.equal((await reader.query(`SELECT * FROM ${table}`)).rowCount,actor===principal?1:0);
  if(actor!==principal)await assert.rejects(reader.query(select,[releaseId]),{code:"42501"});
  for(const sql of [insert,...changes])await assert.rejects(reader.query(sql),{code:"42501"});
 }
 for(const sql of changes)await assert.rejects(owner.query(sql),{code:"42501"});
 for(const privilege of ["SELECT","INSERT","UPDATE","DELETE","TRUNCATE"])
  assert.equal((await reader.query("SELECT has_table_privilege('public',$1,$2) AS allowed",[table,privilege])).rows[0].allowed,false);
 assert.equal((await reader.query("SELECT has_function_privilege('public','select_boundary_release(uuid,integer,text)','EXECUTE') AS allowed")).rows[0].allowed,false);
}));

test("DIR-06F7 withdrawal and selection serialize in both orders",{skip:!PG_URL},()=>withBoundaryProvider(async({
 owner,reader,principal,releaseId,second,publish
})=>{
 await reader.query("SELECT set_config('mc.principal_id',$1,false)",[principal]);
 for(const withdrawalFirst of [true,false]){
  const id=withdrawalFirst?releaseId:second;
  await publish(id);
  const withdraw=()=>owner.query("UPDATE district_boundary_publications SET withdrawn_at=clock_timestamp(),withdrawal_reason='fixture' WHERE boundary_release_id=$1",[id]);
  const select=()=>reader.query("SELECT select_boundary_release($1,0,'Fixture') AS version",[id]);
  const [holder,waiter]=withdrawalFirst?[owner,reader]:[reader,owner];
  await holder.query("BEGIN");
  const first=await (withdrawalFirst?withdraw():select());
  const pending=withdrawalFirst?select():withdraw();
  try{
   for(let i=0;;i++){
    if((await holder.query("SELECT pg_backend_pid()=ANY(pg_blocking_pids($1)) AS blocked",[waiter.processID])).rows[0].blocked)break;
    assert.ok(i<200,"expected a publication row lock");
    await delay(10);
   }
  }finally{await holder.query("COMMIT");}
  const last=await pending;
  assert.equal((withdrawalFirst?last:first).rows[0].version,withdrawalFirst?null:1);
  assert.equal((await reader.query("SELECT * FROM district_boundary_selections s JOIN district_boundary_releases r ON r.id=s.boundary_release_id")).rowCount,0);
 }
}));
