import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {format} from "node:util";
import pg from "pg";
import {PG_URL} from "./harness.js";
import {withBoundaryProvider} from "./boundary-provider-fixture.js";
import {sha256} from "../../src/master-control/oidc.js";
import {adaptTiger,tigerArchiveUrl} from "../../scripts/adapt-tiger-boundaries.js";
import {ingestBoundaries} from "../../scripts/ingest-directory-boundaries.js";
import {preflightBoundaryRelease} from "../../scripts/boundary-release-preflight.js";
import {publicationExpectation,publishBoundaryRelease} from "../../scripts/boundary-publication-authorization.js";
import {targetFingerprint} from "../../scripts/nces-import-authorization.js";

const federalBytes=Buffer.from("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n0100001,West,AL,001,2024-2025\n0100002,East,AL,002,2024-2025\n");
const crosswalkBytes=Buffer.from("geoid,nces_lea_id\n0100101,0100001\n0100102,0100002\n");
const west=[[[0,0],[4,0],[4,4],[0,4],[0,0]],[[1,1],[1,2],[2,2],[2,1],[1,1]]];
const east=[[[3,1],[6,1],[6,4],[3,4],[3,1]]];

function layer(kind,code,areas){
 const features=areas.map((coordinates,i)=>{
  const GEOID=["0100101","0100102"][i];
  return {type:"Feature",properties:{GEOID,STATEFP:"01",[code]:GEOID.slice(2)},geometry:{type:"Polygon",coordinates}};
 });
 const exportBytes=Buffer.from(JSON.stringify({type:"FeatureCollection",features}));
 const archiveBytes=Buffer.from([80,75,3,4]);
 const hashes={federal:sha256(federalBytes),archive:sha256(archiveBytes),crosswalk:sha256(crosswalkBytes),export:sha256(exportBytes)};
 return {federalBytes,crosswalkBytes,archiveBytes,exportBytes,manifest:{jurisdiction:"AL",kind,hashes,
  sourceUrl:tigerArchiveUrl("AL",kind),reportingYear:"2024-2025",reviewReference:"fixture"}};
}

async function publish(owner,boundaryReleaseId,inputs){
 const target=new URL(PG_URL);
 target.pathname="/"+owner.database;
 target.username=owner.user;
 target.password="";
 const databaseUrl=target.href;
 const {archive,export:exportHash}=inputs.manifest.hashes;
 // Synthetic verifier evidence, as in the signed publication fixture.
 const verified={archiveIntegrityVerified:true,conversionVerified:true,sourceInventoryMatchVerified:true};
 const stageBytes=Buffer.from(JSON.stringify({...adaptTiger(inputs),...verified,
  inventoryEvidence:{...verified,archiveSha256:archive,exportSha256:exportHash},
  sourceCompletenessVerified:false,sourceAuthenticityVerified:false,productionAuthorized:false}));
 const scope=publicationExpectation(await preflightBoundaryRelease(owner,boundaryReleaseId),stageBytes);
 const {privateKey,publicKey}=generateKeyPairSync("ml-dsa-65");
 const now=Date.now();
 const payload=Buffer.from(JSON.stringify({version:1,purpose:"eduos-boundary-publication",targetSha256:targetFingerprint(databaseUrl),
  changeId:"fixture-change",issuedAt:now-1000,expiresAt:now+3600000,...scope}));
 const approvalBytes=Buffer.from(JSON.stringify({payload:payload.toString("base64"),signature:sign(null,payload,privateKey).toString("base64")}));
 await publishBoundaryRelease(owner,{boundaryReleaseId,databaseUrl,stageBytes,approvalBytes,publicKey:publicKey.export({type:"spki",format:"pem"})});
}

test("DIR-06F8 signed imports drive private, manual district discovery across active releases",{skip:!PG_URL},t=>
 withBoundaryProvider(async({owner,base,principal})=>{
 const {rows:[directory]}=await owner.query(`INSERT INTO district_directory_releases(reporting_year,source_url,source_sha256)
  VALUES ('2024-2025','https://fixture.test/discovery',$1) RETURNING id`,[sha256(federalBytes)]);
 await owner.query(`INSERT INTO district_directory_agencies(release_id,nces_lea_id,jurisdiction,name)
  VALUES ($1,'0100001','AL','West'),($1,'0100002','AL','East')`,[directory.id]);

 const point={latitude:0.3141592,longitude:3.2718281};
 const coordinates=/0\.3141592|3\.2718281/;
 const logs=[];
 for(const method of ["log","info","warn","error"])t.mock.method(console,method,(...args)=>logs.push(format(...args)));
 async function request(method,path,body,status,actor=principal,csrf=true){
  const headers={"content-type":"application/json"};
  if(actor)headers.cookie="eduos_mc="+actor;
  if(csrf)headers["x-csrf-token"]=sha256("mc-csrf:"+actor);
  const res=await fetch(base+path,{method,headers,body:JSON.stringify(body)});
  const result=await res.json();
  assert.equal(res.status,status,JSON.stringify(result));
  return result;
 }
 const path="/geographic-candidates";
 const post=(body,status)=>request("POST",path,body,status);
 const reason="Discovery fixture";
 const select=(releaseId,expectedVersion,status=200)=>request("PUT","/boundary-release/active",{releaseId,expectedVersion,reason},status);
 async function importLayer(inputs){
  const {boundaryReleaseId:id}=await ingestBoundaries(owner,{directoryReleaseId:directory.id,inputs,apply:true});
  const state=async()=>(await owner.query(`SELECT sealed,p.boundary_release_id IS NOT NULL AS published
   FROM district_boundary_releases r LEFT JOIN district_boundary_publications p ON p.boundary_release_id=r.id WHERE r.id=$1`,[id])).rows[0];
  assert.deepEqual(await state(),{sealed:false,published:false});
  return {id,async publish(){
   await publish(owner,id,inputs);
   assert.deepEqual(await state(),{sealed:true,published:true});
  }};
 }
 const first=await importLayer(layer("unified","UNSDLEA",[west,east]));
 await select(first.id,0,404);
 await post({...point,releaseId:first.id},503);
 await first.publish();
 await select(first.id,0);

 await request("POST",path,point,401,null);
 await request("POST",path,point,403,"op-otheruser");
 await request("POST",path,point,403,principal,false);
 for(const body of [{},{latitude:1},{longitude:1},{...point,latitude:"1"},{...point,longitude:"3"},
  {...point,latitude:-91},{...point,longitude:181},{...point,releaseId:null},{...point,address:"extra"}])
  assert.deepEqual(await post(body,400),{error:"invalid_query"});
 assert.deepEqual(await request("POST",path+"?extra=1",point,400),{error:"invalid_query"});

 const candidate=(ncesLeaId,onBoundary=false,boundaryKind="unified")=>({ncesLeaId,jurisdiction:"AL",boundaryKind,onBoundary});
 async function lookup(releaseId,body,candidates){
  const result=await post(body,200);
  assert.doesNotMatch(JSON.stringify(result),coordinates);
  assert.doesNotMatch(JSON.stringify(result),/latitude|longitude/i);
  const {preview,...data}=result.data;
  assert.deepEqual(data,{releaseId,candidates,manualSelectionRequired:true,eligibilityVerified:false,productionAuthorized:false});
  return data.candidates;
 }
 const assignments=async()=>(await owner.query("SELECT * FROM role_assignments ORDER BY id")).rows;
 const before=await assignments();
 const [match]=await lookup(first.id,point,[candidate("0100001")]);
 const {data}=await request("GET","/districts?q="+match.ncesLeaId+"&limit=25",undefined,200);
 assert.deepEqual(data.records.map(d=>[d.nces_lea_id,d.name]),[["0100001","West"]]);
 assert.deepEqual(await assignments(),before);
 assert.equal((await owner.query("SELECT 1 FROM nodes WHERE kind='district'")).rowCount,0);
 await lookup(first.id,{longitude:0,latitude:2},[candidate("0100001",true)]);
 await lookup(first.id,{longitude:4,latitude:0},[candidate("0100001",true)]);
 await lookup(first.id,{longitude:3.5,latitude:2},[candidate("0100001"),candidate("0100002")]);
 await lookup(first.id,{longitude:1.5,latitude:1.5},[]);
 await lookup(first.id,{longitude:8,latitude:8},[]);

 const second=await importLayer(layer("elementary","ELSDLEA",[east,west]));
 await post({...point,releaseId:second.id},404);
 await second.publish();
 await select(second.id,1);
 await lookup(second.id,point,[candidate("0100002",false,"elementary")]);
 await select(first.id,2);
 await lookup(first.id,point,[match]);
 await owner.query("UPDATE district_boundary_publications SET withdrawn_at=clock_timestamp(),withdrawal_reason='fixture' WHERE boundary_release_id=$1",[first.id]);
 assert.deepEqual(await post(point,503),{error:"boundary_data_unavailable",manualSelectionRequired:true});
 assert.deepEqual((await post({...point,releaseId:second.id},200)).data.candidates,[candidate("0100002",false,"elementary")]);

 const {rows:history}=await owner.query("SELECT * FROM district_boundary_selections ORDER BY version");
 assert.equal(history.length,3);
 for(const [i,row] of history.entries()){
  assert.ok(row.selected_at instanceof Date);
  assert.deepEqual(row,{version:i+1,boundary_release_id:[first.id,second.id,first.id][i],
   selected_by:principal,selected_at:row.selected_at,reason});
 }
 assert.doesNotMatch(logs.join("\n"),coordinates);

 // Forced RLS can hide rows even from the migration owner.
 const url=new URL(PG_URL);
 url.pathname="/"+owner.database;
 const admin=new pg.Client(url.href);
 await admin.connect();
 try{
  const {rows:tables}=await admin.query("SELECT quote_ident(tablename) AS name FROM pg_tables WHERE schemaname='master_control'");
  for(const {name} of tables){
   const leaks=await admin.query(`SELECT 1 FROM master_control.${name} r WHERE to_jsonb(r)::text ~ $1 LIMIT 1`,[coordinates.source]);
   assert.equal(leaks.rowCount,0,name);
  }
 }finally{await admin.end();}
}));
