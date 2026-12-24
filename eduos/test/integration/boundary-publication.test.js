// DIR-06F5G3: publication rechecks the evidence under the release lock, then seals the release.
import test from "node:test";
import assert from "node:assert/strict";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
import {readFile} from "node:fs/promises";
import pg from "pg";
import {PG_URL,createDatabase} from "./harness.js";
import {ingestBoundaries} from "../../scripts/ingest-directory-boundaries.js";
import {adaptTiger,tigerArchiveUrl} from "../../scripts/adapt-tiger-boundaries.js";
import {targetFingerprint} from "../../scripts/nces-import-authorization.js";
import {publishBoundaryRelease} from "../../scripts/boundary-publication-authorization.js";
import {preflightBoundaryRelease} from "../../scripts/boundary-release-preflight.js";

const sha=b=>createHash("sha256").update(b).digest("hex");
const geometry={type:"Polygon",coordinates:[[[0,0],[2,0],[2,2],[0,2],[0,0]]]};
const federal=Buffer.from("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n0100001,Fixture,AL,001,2024-2025\n");
const archive=Buffer.from([80,75,3,4]);
const crosswalk=Buffer.from("geoid,nces_lea_id\n0100001,0100001\n");
const exp=Buffer.from(JSON.stringify({type:"FeatureCollection",features:[{type:"Feature",properties:{GEOID:"0100001",STATEFP:"01",UNSDLEA:"00001"},geometry}]}));
const hashes=Object.fromEntries(Object.entries({federal,archive,crosswalk,export:exp}).map(([k,b])=>[k,sha(b)]));
const inputs={federalBytes:federal,archiveBytes:archive,crosswalkBytes:crosswalk,exportBytes:exp,
 manifest:{jurisdiction:"AL",kind:"unified",sourceUrl:tigerArchiveUrl("AL","unified"),reportingYear:"2024-2025",reviewReference:"fixture",hashes}};
// Same shape prepare-tiger-boundary-stage.js prints after its verifier passes.
const stage=(change={})=>{
 const a=adaptTiger(inputs);
 const proof={archiveSha256:hashes.archive,exportSha256:hashes.export,archiveIntegrityVerified:true,conversionVerified:true,sourceInventoryMatchVerified:true};
 return Buffer.from(JSON.stringify({...a,inventoryEvidence:proof,archiveIntegrityVerified:true,conversionVerified:true,
  sourceInventoryMatchVerified:true,sourceCompletenessVerified:false,sourceAuthenticityVerified:false,productionAuthorized:false,...change}));
};
const {privateKey,publicKey}=generateKeyPairSync("ml-dsa-65");
const pem=publicKey.export({type:"spki",format:"pem"});
const now=Date.now();
const approve=(databaseUrl,scope)=>{
 const payload=Buffer.from(JSON.stringify({version:1,purpose:"eduos-boundary-publication",targetSha256:targetFingerprint(databaseUrl),
  changeId:"fixture-change",issuedAt:now-1000,expiresAt:now+3600000,...scope}));
 return Buffer.from(JSON.stringify({payload:payload.toString("base64"),signature:sign(null,payload,privateKey).toString("base64")}));
};

async function approvedDraft(owner,db){
 await owner.query("CREATE SCHEMA master_control");
 for(const file of ["009_national_district_directory.sql","013_directory_boundaries.sql","014_boundary_publication.sql","015_boundary_immutability.sql"])
  await owner.query(await readFile(new URL("../../db/master-control/"+file,import.meta.url),"utf8"));
 const {rows:[d]}=await owner.query("INSERT INTO master_control.district_directory_releases(reporting_year,source_url,source_sha256) VALUES ('2024-2025','https://nces.ed.gov/fixture.zip',$1) RETURNING id",[hashes.federal]);
 await owner.query("INSERT INTO master_control.district_directory_agencies(release_id,nces_lea_id,jurisdiction,name) VALUES ($1,'0100001','AL','Fixture district')",[d.id]);
 const {boundaryReleaseId}=await ingestBoundaries(owner,{directoryReleaseId:d.id,inputs,apply:true});
 const stageBytes=stage();
 const scopeFor=async id=>{
  const e=await preflightBoundaryRelease(owner,id);
  return {boundaryReleaseId:id,directoryReleaseId:d.id,sourceUrl:e.sourceUrl,archiveSha256:e.archiveSha256,crosswalkSha256:e.crosswalkSha256,
   normalizedSha256:e.normalizedSha256,validationSha256:sha(stageBytes),preflightSha256:e.preflightSha256};
 };
 const scope=await scopeFor(boundaryReleaseId);
 const approvalBytes=approve(db.ownerUrl,scope);
 const publish=(client,extra={})=>publishBoundaryRelease(client,{boundaryReleaseId,stageBytes,approvalBytes,publicKey:pem,databaseUrl:db.ownerUrl,now,...extra});
 return {boundaryReleaseId,d,stageBytes,scope,publish};
}

test("DIR-06F5G3 publishes once, under lock, only what the approval and evidence describe",{skip:!PG_URL},async()=>{
 const db=await createDatabase();
 const owner=new pg.Client(db.ownerUrl),other=new pg.Client(db.ownerUrl),app=new pg.Client(db.appUrl);
 try{
  await owner.connect();await other.connect();
  const {boundaryReleaseId,d,stageBytes,scope,publish}=await approvedDraft(owner,db);
  const rows=async()=>(await owner.query("SELECT boundary_release_id,validation_sha256,change_reference FROM master_control.district_boundary_publications")).rows;

  // A refusal inside the locked transaction leaves no publication and no seal.
  await assert.rejects(publish(owner,{stageBytes:stage({conversionVerified:false})}),/incomplete/);
  await assert.rejects(publish(owner,{approvalBytes:approve(db.ownerUrl,{...scope,preflightSha256:"0".repeat(64)})}),/Evidence scope mismatch/);
  await assert.rejects(publish(owner,{boundaryReleaseId:"00000000-0000-4000-8000-000000000009"}),/not found/);
  await assert.rejects(publish(owner,{boundaryReleaseId:"not-a-uuid"}),/Explicit boundary release required/);
  assert.deepEqual(await rows(),[]);
  assert.equal((await owner.query("SELECT sealed FROM master_control.district_boundary_releases WHERE id=$1",[boundaryReleaseId])).rows[0].sealed,false);

  // Two publishers race: the lock lets exactly one through; the other sees it published.
  const results=await Promise.allSettled([publish(owner),publish(other)]);
  assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
  assert.match(results.find(r=>r.status==="rejected").reason.message,/unpublished draft/);
  const done=results.find(r=>r.status==="fulfilled").value;
  assert.equal(done.published,true);
  assert.equal(done.productionAuthorized,false);
  assert.deepEqual(await rows(),[{boundary_release_id:boundaryReleaseId,validation_sha256:sha(stageBytes),change_reference:"fixture-change"}]);
  assert.equal((await owner.query("SELECT sealed FROM master_control.district_boundary_releases WHERE id=$1",[boundaryReleaseId])).rows[0].sealed,true);
  await assert.rejects(owner.query("INSERT INTO master_control.district_boundary_features(boundary_release_id,directory_release_id,nces_lea_id,jurisdiction,boundary_kind,geometry,west,east,south,north) VALUES ($1,$2,'0100001','AL','elementary',$3,0,2,0,2)",[boundaryReleaseId,d.id,JSON.stringify(geometry)]),/sealed/);

  // The same approval can't publish a second release, even one with identical evidence fields.
  const {rows:[second]}=await owner.query("INSERT INTO master_control.district_boundary_releases(directory_release_id,source_url,archive_sha256,crosswalk_sha256,normalized_sha256) VALUES ($1,$2,$3,$4,$5) RETURNING id",
   [d.id,scope.sourceUrl,"9".repeat(64),scope.crosswalkSha256,scope.normalizedSha256]);
  await owner.query("INSERT INTO master_control.district_boundary_features(boundary_release_id,directory_release_id,nces_lea_id,jurisdiction,boundary_kind,geometry,west,east,south,north) VALUES ($1,$2,'0100001','AL','unified',$3,0,2,0,2)",[second.id,d.id,JSON.stringify(geometry)]);
  await assert.rejects(publish(owner,{boundaryReleaseId:second.id}),/persisted release|scope mismatch/);
  assert.equal((await rows()).length,1);

  // The runtime role can't lock or publish.
  await app.connect();
  await assert.rejects(publishBoundaryRelease(app,{boundaryReleaseId,stageBytes,approvalBytes:approve(db.appUrl,scope),publicKey:pem,databaseUrl:db.appUrl,now}),{code:/^42/});
 }finally{
  await app.end();await other.end();await owner.end();
  await db.drop();
 }
});

test("DIR-06F5G4 refuses a draft extended after approval",{skip:!PG_URL},async()=>{
 const db=await createDatabase();
 const owner=new pg.Client(db.ownerUrl);
 try{
  await owner.connect();
  const {boundaryReleaseId,d,scope,publish}=await approvedDraft(owner,db);
  await assert.rejects(owner.query("UPDATE master_control.district_boundary_releases SET archive_sha256=repeat('0',64)"),{code:"23514"});
  await owner.query("INSERT INTO master_control.district_boundary_features(boundary_release_id,directory_release_id,nces_lea_id,jurisdiction,boundary_kind,geometry,west,east,south,north) VALUES ($1,$2,'0100001','AL','secondary',$3,0,2,0,2)",[boundaryReleaseId,d.id,JSON.stringify(geometry)]);
  await assert.rejects(publish(owner),/does not match the persisted release/);
  const draft=await preflightBoundaryRelease(owner,boundaryReleaseId);
  assert.equal(draft.featureCount,2);
  assert.notEqual(draft.preflightSha256,scope.preflightSha256);
 }finally{
  await owner.end();
  await db.drop();
 }
});

test("DIR-06F5G4 rolls back refused publication and prevents replay after withdrawal",{skip:!PG_URL},async()=>{
 const db=await createDatabase();
 const owner=new pg.Client(db.ownerUrl),app=new pg.Client(db.appUrl);
 try{
  await owner.connect();
  const {boundaryReleaseId,stageBytes,scope,publish}=await approvedDraft(owner,db);
  const refused=async(extra,error)=>{
   await assert.rejects(publish(owner,extra),error);
   assert.equal(owner.getTransactionStatus(),"I");
   assert.deepEqual((await owner.query("SELECT sealed,EXISTS(SELECT 1 FROM master_control.district_boundary_publications) AS published FROM master_control.district_boundary_releases")).rows,
    [{sealed:false,published:false}]);
  };
  // Unit tests cover changed payloads and other keys. G2 checks the target and stage bytes at binding.
  const envelope=JSON.parse(approve(db.ownerUrl,scope));
  const signature=Buffer.from(envelope.signature,"base64");
  signature[0]^=1;
  envelope.signature=signature.toString("base64");
  await refused({approvalBytes:Buffer.from(JSON.stringify(envelope))},/Invalid signature/);
  await refused({stageBytes:Buffer.from(JSON.stringify(JSON.parse(stageBytes),null,2))},/Evidence scope mismatch/);
  await refused({now:now-1001},/Invalid validity window/);
  await refused({now:now+3600000},/Invalid validity window/);
  await refused({approvalBytes:approve(db.ownerUrl,{...scope,issuedAt:now,expiresAt:now+86400001})},/Invalid validity window/);

  // Fail after the BEFORE trigger has sealed the draft and the row has been inserted.
  await owner.query(`CREATE FUNCTION master_control.fail_publication() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN
    IF EXISTS (SELECT 1 FROM master_control.district_boundary_releases WHERE id=NEW.boundary_release_id AND sealed)
     THEN RAISE EXCEPTION 'fixture failure after seal'; END IF;
    RETURN NEW;
   END $$;
   CREATE TRIGGER fail_publication AFTER INSERT ON master_control.district_boundary_publications
   FOR EACH ROW EXECUTE FUNCTION master_control.fail_publication()`);
  await refused({},/fixture failure after seal/);
  await owner.query("DROP TRIGGER fail_publication ON master_control.district_boundary_publications");
  await publish(owner);
  // G3 covers concurrent and cross-release replay. F5E covers DELETE, unsealing and undoing withdrawal.
  await assert.rejects(publish(owner),/unpublished draft/);
  await assert.rejects(owner.query("TRUNCATE master_control.district_boundary_publications"),{code:"23514"});
  await assert.rejects(owner.query("UPDATE master_control.district_boundary_releases SET normalized_sha256=repeat('0',64)"),{code:"23514"});
  await assert.rejects(owner.query("UPDATE master_control.district_boundary_publications SET withdrawn_at=clock_timestamp(),withdrawal_reason='fixture',approval_sha256=repeat('0',64)"),{code:"23514"});

  // directory-boundaries.test.js covers SELECT with and without a table grant.
  await app.connect();
  await owner.query("GRANT USAGE ON SCHEMA master_control TO "+db.names.app);
  await assert.rejects(app.query("INSERT INTO master_control.district_boundary_publications(boundary_release_id,validation_sha256,approval_sha256,change_reference) VALUES ($1,repeat('a',64),repeat('b',64),'fixture')",[boundaryReleaseId]),{code:"42501"});
  await assert.rejects(app.query("UPDATE master_control.district_boundary_publications SET withdrawn_at=clock_timestamp(),withdrawal_reason='fixture'"),{code:"42501"});
  await assert.rejects(app.query("DELETE FROM master_control.district_boundary_publications"),{code:"42501"});
  assert.equal((await owner.query("UPDATE master_control.district_boundary_publications SET withdrawn_at=clock_timestamp(),withdrawal_reason='fixture'")).rowCount,1);
  await assert.rejects(publish(owner),/unpublished draft/);
 }finally{
  await app.end();await owner.end();
  await db.drop();
 }
});
