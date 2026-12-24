import {createHash,createPublicKey,verify} from "node:crypto";
import {targetFingerprint} from "./nces-import-authorization.js";
import {preflightBoundaryRelease,readReleaseEvidence} from "./boundary-release-preflight.js";
const hex=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const sha=b=>createHash("sha256").update(b).digest("hex");
const decode=b=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b));
const hashes=["archiveSha256","crosswalkSha256","normalizedSha256","validationSha256","preflightSha256"];
export function verifyBoundaryPublication({approvalBytes,publicKey,databaseUrl,expected,now=Date.now()}){
 if(!approvalBytes||approvalBytes.length>16384||!publicKey||!expected||!Number.isSafeInteger(now))throw Error("Explicit approval and trusted scope required");
 const envelope=decode(approvalBytes);
 if(typeof envelope.payload!=="string"||typeof envelope.signature!=="string")throw Error("Invalid envelope");
 const payload=Buffer.from(envelope.payload,"base64"),signature=Buffer.from(envelope.signature,"base64");
 const key=createPublicKey(publicKey);
 if(key.asymmetricKeyType!=="ml-dsa-65"||signature.length!==3309||!verify(null,payload,key,signature))throw Error("Invalid signature");
 const p=decode(payload);
 if(p.version!==1||p.purpose!=="eduos-boundary-publication"||p.targetSha256!==targetFingerprint(databaseUrl))throw Error("Approval scope mismatch");
 for(const k of ["boundaryReleaseId","directoryReleaseId"]){
  if(typeof expected[k]!=="string"||!uuid.test(expected[k])||p[k]!==expected[k])throw Error("Release scope mismatch");
 }
 for(const k of hashes){
  if(typeof expected[k]!=="string"||!hex.test(expected[k])||p[k]!==expected[k])throw Error("Evidence scope mismatch");
 }
 if(typeof expected.sourceUrl!=="string"||!expected.sourceUrl.startsWith("https://")||expected.sourceUrl.length>2048||p.sourceUrl!==expected.sourceUrl)throw Error("Source scope mismatch");
 if(typeof p.changeId!=="string"||!p.changeId.trim()||p.changeId.length>200)throw Error("Invalid change reference");
 if(!Number.isSafeInteger(p.issuedAt)||!Number.isSafeInteger(p.expiresAt)||p.issuedAt>now||p.expiresAt<=now||p.expiresAt<=p.issuedAt||p.expiresAt-p.issuedAt>86400000)throw Error("Invalid validity window");
 return {scope:p,approvalSha256:sha(Buffer.concat([payload,signature]))};
}

// DIR-06F5G2: the verifier output from prepare-tiger-boundary-stage.js must
// describe the same inputs as the persisted release before its hash is trusted.
const MAX_STAGE=1024*1024*1024;
export function publicationExpectation(evidence,stageBytes){
 if(!stageBytes?.length||stageBytes.length>MAX_STAGE)throw Error("Validation evidence required");
 const v=decode(stageBytes),i=v?.inputSha256,proof=v?.inventoryEvidence;
 if(v?.archiveIntegrityVerified!==true||v.conversionVerified!==true||v.sourceInventoryMatchVerified!==true||
    v.sourceCompletenessVerified!==false||v.sourceAuthenticityVerified!==false||v.productionAuthorized!==false||
    proof?.archiveIntegrityVerified!==true||proof.conversionVerified!==true||proof.sourceInventoryMatchVerified!==true||
    proof.archiveSha256!==i?.archive||proof.exportSha256!==i?.export)
  throw Error("Validation evidence is incomplete");
 if(v.sourceUrl!==evidence.sourceUrl||v.reportingYear!==evidence.reportingYear||i.federal!==evidence.federalSha256||
    i.archive!==evidence.archiveSha256||i.crosswalk!==evidence.crosswalkSha256||v.normalizedSha256!==evidence.normalizedSha256||
    !Array.isArray(v.unmatchedGeoids)||v.unmatchedGeoids.length||v.mappedCount!==evidence.featureCount)
  throw Error("Validation evidence does not match the persisted release");
 return {boundaryReleaseId:evidence.boundaryReleaseId,directoryReleaseId:evidence.directoryReleaseId,sourceUrl:evidence.sourceUrl,
  archiveSha256:evidence.archiveSha256,crosswalkSha256:evidence.crosswalkSha256,normalizedSha256:evidence.normalizedSha256,
  validationSha256:sha(stageBytes),preflightSha256:evidence.preflightSha256};
}
// Derives every expected value from the database snapshot and evidence bytes,
// never from the caller. Checks only; DIR-06F5G3 rechecks under lock and publishes.
export async function bindBoundaryPublication(client,{boundaryReleaseId,stageBytes,approvalBytes,publicKey,databaseUrl,now=Date.now()}){
 const evidence=await preflightBoundaryRelease(client,boundaryReleaseId);
 const expected=publicationExpectation(evidence,stageBytes);
 const {scope,approvalSha256}=verifyBoundaryPublication({approvalBytes,publicKey,databaseUrl,expected,now});
 return {...expected,approvalSha256,changeReference:scope.changeId,expiresAt:scope.expiresAt,published:false,productionAuthorized:false};
}

// DIR-06F5G3: publish one release. The release row lock blocks feature inserts
// (their guard updates that row), so the evidence is rebuilt from what is locked
// and the approval must still match it. The publication row seals the release
// (db/master-control/015); its keys refuse a second publication or a reused approval.
export async function publishBoundaryRelease(client,{boundaryReleaseId,stageBytes,approvalBytes,publicKey,databaseUrl,now=Date.now()}){
 if(typeof boundaryReleaseId!=="string"||!uuid.test(boundaryReleaseId))throw Error("Explicit boundary release required");
 await client.query("BEGIN");
 try{
  const {rowCount}=await client.query("SELECT 1 FROM master_control.district_boundary_releases WHERE id=$1 FOR UPDATE",[boundaryReleaseId]);
  if(!rowCount)throw Error("Boundary release not found");
  const expected=publicationExpectation(await readReleaseEvidence(client,boundaryReleaseId),stageBytes);
  const {scope,approvalSha256}=verifyBoundaryPublication({approvalBytes,publicKey,databaseUrl,expected,now});
  const {rows:[row]}=await client.query("INSERT INTO master_control.district_boundary_publications(boundary_release_id,validation_sha256,approval_sha256,change_reference) VALUES ($1,$2,$3,$4) RETURNING published_at",
   [boundaryReleaseId,expected.validationSha256,approvalSha256,scope.changeId]);
  await client.query("COMMIT");
  return {...expected,approvalSha256,changeReference:scope.changeId,publishedAt:row.published_at,published:true,productionAuthorized:false};
 }catch(e){await client.query("ROLLBACK");throw e;}
}
