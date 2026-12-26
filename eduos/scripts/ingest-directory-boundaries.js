import {adaptTiger} from "./adapt-tiger-boundaries.js";
import {polygons} from "../src/federation/directory-geography.js";
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export function geometryBounds(geometry){
 let west=180,east=-180,south=90,north=-90;
 for(const polygon of polygons(geometry))for(const ring of polygon)for(const [x,y] of ring){
  west=Math.min(west,x);east=Math.max(east,x);south=Math.min(south,y);north=Math.max(north,y);
 }
 if(west>=east||south>=north)throw Error("Degenerate bounds");
 return [west,east,south,north];
}
// Requires a dedicated connected migration-owner client, not a pool or active transaction.
// Rebuild from original inputs; never trust a caller-supplied staged object.
export async function ingestBoundaries(client,{directoryReleaseId,inputs,apply=false}){
 if(typeof directoryReleaseId!=="string"||!uuid.test(directoryReleaseId)||typeof apply!=="boolean")throw Error("Explicit directory release and import mode required");
 const a=adaptTiger(inputs);
 if(!a.staged||a.unmatchedGeoids.length)throw Error("Unmapped or empty boundary layer");
 const features=a.staged.features.map(f=>({f,bounds:geometryBounds(f.geometry)}));
 const summary={directoryReleaseId,sourceUrl:a.sourceUrl,normalizedSha256:a.normalizedSha256,featureCount:features.length,published:false};
 if(!apply)return {...summary,dryRun:true};
 await client.query("BEGIN");
 try{
  const {rows:[d]}=await client.query("SELECT reporting_year,source_sha256 FROM master_control.district_directory_releases WHERE id=$1 FOR SHARE",[directoryReleaseId]);
  if(!d||d.reporting_year!==a.reportingYear||d.source_sha256!==a.inputSha256.federal)throw Error("Directory release mismatch");
  const {rows:[r]}=await client.query("INSERT INTO master_control.district_boundary_releases(directory_release_id,source_url,archive_sha256,crosswalk_sha256,normalized_sha256) VALUES ($1,$2,$3,$4,$5) RETURNING id",[directoryReleaseId,a.sourceUrl,a.inputSha256.archive,a.inputSha256.crosswalk,a.normalizedSha256]);
  for(const {f,bounds} of features){
   const p=f.properties;
   await client.query("INSERT INTO master_control.district_boundary_features(boundary_release_id,directory_release_id,nces_lea_id,jurisdiction,boundary_kind,geometry,west,east,south,north) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",[r.id,directoryReleaseId,p.ncesLeaId,p.jurisdiction,p.boundaryKind,JSON.stringify(f.geometry),...bounds]);
  }
  await client.query("COMMIT");
  return {...summary,boundaryReleaseId:r.id,dryRun:false};
 }catch(e){await client.query("ROLLBACK");throw e;}
}
