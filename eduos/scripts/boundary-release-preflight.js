// DIR-06F5G1: deterministic database snapshot for independent review.
// Read-only; never authorizes or performs publication.
import {createHash} from "node:crypto";
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const sha=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
function canonical(value){
 if(Array.isArray(value))return value.map(canonical);
 if(value!==null&&typeof value==="object")return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
 return value;
}
export function releaseEvidence(release,features){
 if(!release||release.sealed!==false||release.published!==false||!features.length)throw Error("Expected nonempty unpublished draft");
 const seen=new Set();
 for(const f of features){
  if(f.directory_release_id!==release.directory_release_id||f.boundary_release_id!==release.id)throw Error("Feature release mismatch");
  const key=f.nces_lea_id+":"+f.boundary_kind;
  if(seen.has(key))throw Error("Duplicate feature");
  seen.add(key);
 }
 const ordered=[...features].sort((a,b)=>{
  const x=a.nces_lea_id+":"+a.boundary_kind,y=b.nces_lea_id+":"+b.boundary_kind;
  return x<y?-1:x>y?1:0;
 });
 return {boundaryReleaseId:release.id,directoryReleaseId:release.directory_release_id,
  sourceUrl:release.source_url,archiveSha256:release.archive_sha256,crosswalkSha256:release.crosswalk_sha256,
  normalizedSha256:release.normalized_sha256,reportingYear:release.reporting_year,federalSha256:release.federal_sha256,featureCount:ordered.length,
  preflightSha256:sha(canonical({version:1,release,features:ordered})),productionAuthorized:false};
}
// Reads inside the caller's transaction; the caller picks the snapshot or lock.
export async function readReleaseEvidence(client,id){
 if(typeof id!=="string"||!uuid.test(id))throw Error("Explicit boundary release required");
 const {rows:[release]}=await client.query("SELECT r.id,r.directory_release_id,r.source_url,r.archive_sha256,r.crosswalk_sha256,r.normalized_sha256,r.sealed,d.reporting_year,d.source_sha256 AS federal_sha256,EXISTS(SELECT 1 FROM master_control.district_boundary_publications p WHERE p.boundary_release_id=r.id) AS published FROM master_control.district_boundary_releases r JOIN master_control.district_directory_releases d ON d.id=r.directory_release_id WHERE r.id=$1",[id]);
 const {rows:features}=await client.query("SELECT boundary_release_id,directory_release_id,nces_lea_id,jurisdiction,boundary_kind,geometry,west,east,south,north FROM master_control.district_boundary_features WHERE boundary_release_id=$1",[id]);
 return releaseEvidence(release,features);
}
// Dedicated connected owner client; caller must not have an active transaction.
export async function preflightBoundaryRelease(client,id){
 if(typeof id!=="string"||!uuid.test(id))throw Error("Explicit boundary release required");
 await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
 try{
  const evidence=await readReleaseEvidence(client,id);
  await client.query("COMMIT");
  return evidence;
 }catch(e){await client.query("ROLLBACK");throw e;}
}
