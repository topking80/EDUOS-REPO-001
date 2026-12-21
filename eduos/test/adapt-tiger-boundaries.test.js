import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {adaptTiger,tigerArchiveUrl} from "../scripts/adapt-tiger-boundaries.js";
const hash=b=>createHash("sha256").update(b).digest("hex");
const federalBytes=Buffer.from("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n0100001,First,AL,001,2024-2025\n0100002,Second,AL,002,2024-2025\n0200001,Other,AK,001,2024-2025");
// Synthetic ZIP signature only; adapter does not verify ZIP integrity or export conversion.
const archiveBytes=Buffer.from([80,75,3,4,0,0]);
const feature=id=>({type:"Feature",properties:{STATEFP:"01",GEOID:id,UNSDLEA:id.slice(2)},geometry:{type:"Polygon",coordinates:[[[0,0],[1,0],[1,1],[0,1],[0,0]]]}});
function run(rows,features=[feature("0100001"),feature("0100002")],overrides={}){
 const crosswalkBytes=Buffer.from("geoid,nces_lea_id\n"+rows);
 const exportBytes=Buffer.from(JSON.stringify({type:"FeatureCollection",features}));
 const hashes={federal:hash(federalBytes),archive:hash(archiveBytes),export:hash(exportBytes),crosswalk:hash(crosswalkBytes)};
 return adaptTiger({federalBytes,archiveBytes,exportBytes,crosswalkBytes,manifest:{jurisdiction:"AL",kind:"unified",sourceUrl:tigerArchiveUrl("AL","unified"),reportingYear:"2024-2025",reviewReference:"synthetic-fixture",hashes,...overrides}});
}
test("TIGER source URLs preserve geographic codes",()=>{
 assert.equal(tigerArchiveUrl("AL","unified"),"https://www2.census.gov/geo/tiger/TIGER2025/UNSD/tl_2025_01_unsd.zip");
 assert.equal(tigerArchiveUrl("AK","elementary"),"https://www2.census.gov/geo/tiger/TIGER2025/ELSD/tl_2025_02_elsd.zip");
 assert.throws(()=>tigerArchiveUrl("AL","administrative"),/Unsupported/);
});
test("Only explicit reviewed mapping is staged; unmatched GEOID remains visible",()=>{
 const r=run("0100001,0100002");
 assert.equal(r.staged.features[0].properties.ncesLeaId,"0100002");
 assert.deepEqual(r.unmatchedGeoids,["0100002"]);
 assert.equal(r.mappedCount,1);
 assert.equal(r.conversionVerified,false);
 assert.equal(r.sourceCompletenessVerified,false);
 assert.equal(r.productionAuthorized,false);
 assert.equal(run("").staged,null);
});
test("Rejects conflicting, absent and duplicate identities",()=>{
 assert.throws(()=>run("0100001,0200001"),/mapping/);
 assert.throws(()=>run("0200001,0100001"),/mapping/);
 assert.throws(()=>run("0100001,0100001\n0100002,0100001"),/mapping/);
 assert.throws(()=>run("0100003,0100001"),/absent/);
 assert.throws(()=>run("0100001,0100001",[feature("0100001"),feature("0100001")]),/duplicate/);
 assert.throws(()=>run("0100001,0100001",[{...feature("0100001"),properties:{STATEFP:"01",GEOID:"0100001",UNSDLEA:"99999"}}]),/identity/);
});
test("Rejects unreviewed source, changed hashes and release",()=>{
 assert.throws(()=>run("0100001,0100001",undefined,{sourceUrl:"https://example.org"}),/manifest/);
 assert.throws(()=>run("0100001,0100001",undefined,{reportingYear:"2025-2026"}),/manifest/);
 assert.throws(()=>run("0100001,0100001",undefined,{hashes:{}}),/SHA-256/);
 assert.throws(()=>run("0100001,0100001",undefined,{reviewReference:" "}),/manifest/);
});
