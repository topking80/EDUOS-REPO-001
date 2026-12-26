// DIR-06F5G2: signed approval binds to the persisted release and its validation evidence.
import test from "node:test";
import assert from "node:assert/strict";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
import {readFile} from "node:fs/promises";
import pg from "pg";
import {PG_URL,createDatabase} from "./harness.js";
import {ingestBoundaries} from "../../scripts/ingest-directory-boundaries.js";
import {adaptTiger,tigerArchiveUrl} from "../../scripts/adapt-tiger-boundaries.js";
import {targetFingerprint} from "../../scripts/nces-import-authorization.js";
import {bindBoundaryPublication} from "../../scripts/boundary-publication-authorization.js";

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

test("DIR-06F5G2 approval binds the exact persisted release and validation evidence",{skip:!PG_URL},async()=>{
 const db=await createDatabase();
 const owner=new pg.Client(db.ownerUrl),app=new pg.Client(db.appUrl);
 try{
  await owner.connect();
  await owner.query("CREATE SCHEMA master_control");
  for(const file of ["009_national_district_directory.sql","013_directory_boundaries.sql","014_boundary_publication.sql","015_boundary_immutability.sql"])
   await owner.query(await readFile(new URL("../../db/master-control/"+file,import.meta.url),"utf8"));
  const {rows:[d]}=await owner.query("INSERT INTO master_control.district_directory_releases(reporting_year,source_url,source_sha256) VALUES ('2024-2025','https://nces.ed.gov/fixture.zip',$1) RETURNING id",[hashes.federal]);
  await owner.query("INSERT INTO master_control.district_directory_agencies(release_id,nces_lea_id,jurisdiction,name) VALUES ($1,'0100001','AL','Fixture district')",[d.id]);
  const {boundaryReleaseId}=await ingestBoundaries(owner,{directoryReleaseId:d.id,inputs,apply:true});
  const {rows:[r]}=await owner.query("SELECT * FROM master_control.district_boundary_releases WHERE id=$1",[boundaryReleaseId]);
  const stageBytes=stage();

  // The approver signs the digest the preflight shows them; derive it the same way.
  const {preflightBoundaryRelease}=await import("../../scripts/boundary-release-preflight.js");
  const evidence=await preflightBoundaryRelease(owner,boundaryReleaseId);
  const scope={boundaryReleaseId,directoryReleaseId:d.id,sourceUrl:r.source_url,archiveSha256:r.archive_sha256,crosswalkSha256:r.crosswalk_sha256,
   normalizedSha256:r.normalized_sha256,validationSha256:sha(stageBytes),preflightSha256:evidence.preflightSha256};
  const bind=(extra={})=>bindBoundaryPublication(owner,{boundaryReleaseId,stageBytes,approvalBytes:approve(db.ownerUrl,scope),publicKey:pem,databaseUrl:db.ownerUrl,now,...extra});

  const bound=await bind();
  assert.equal(bound.boundaryReleaseId,boundaryReleaseId);
  assert.equal(bound.validationSha256,sha(stageBytes));
  assert.equal(bound.changeReference,"fixture-change");
  assert.equal(bound.published,false);
  assert.equal(bound.productionAuthorized,false);

  // Evidence for other inputs, edited evidence, missing verifier results and a bound count mismatch are refused.
  await assert.rejects(bind({stageBytes:stage({normalizedSha256:"0".repeat(64)})}),/does not match the persisted release/);
  await assert.rejects(bind({stageBytes:stage({mappedCount:2})}),/does not match the persisted release/);
  await assert.rejects(bind({stageBytes:stage({conversionVerified:false})}),/incomplete/);
  await assert.rejects(bind({stageBytes:stage({productionAuthorized:true})}),/incomplete/);
  await assert.rejects(bind({stageBytes:Buffer.from(JSON.stringify(JSON.parse(stageBytes),null,1))}),/Evidence scope mismatch/);
  // An approval for another release, another database or a stale preflight digest is refused.
  await assert.rejects(bind({approvalBytes:approve(db.ownerUrl,{...scope,boundaryReleaseId:"00000000-0000-4000-8000-000000000009"})}),/Release scope mismatch/);
  await assert.rejects(bind({approvalBytes:approve("postgres://owner@localhost/other",scope)}),/Approval scope mismatch/);
  await assert.rejects(bind({approvalBytes:approve(db.ownerUrl,{...scope,preflightSha256:"0".repeat(64)})}),/Evidence scope mismatch/);
  await assert.rejects(bind({boundaryReleaseId:"not-a-uuid"}),/Explicit boundary release required/);

  // Binding writes nothing, and a sealed (published) release can no longer be bound.
  assert.equal((await owner.query("SELECT count(*)::int AS n FROM master_control.district_boundary_publications")).rows[0].n,0);
  await owner.query("INSERT INTO master_control.district_boundary_publications(boundary_release_id,validation_sha256,approval_sha256,change_reference) VALUES ($1,$2,$3,'fixture')",[boundaryReleaseId,bound.validationSha256,bound.approvalSha256]);
  await assert.rejects(bind(),/unpublished draft/);

  // The runtime role has no access to the evidence it would need.
  await app.connect();
  await assert.rejects(bindBoundaryPublication(app,{boundaryReleaseId,stageBytes,approvalBytes:approve(db.appUrl,scope),publicKey:pem,databaseUrl:db.appUrl,now}),{code:/^42/});
 }finally{
  await app.end();
  await owner.end();
  await db.drop();
 }
});
