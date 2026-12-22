import test from "node:test";
import assert from "node:assert/strict";
import {releaseEvidence} from "../scripts/boundary-release-preflight.js";
const release={id:"r",directory_release_id:"d",sealed:false,published:false,source_url:"https://example.org",archive_sha256:"a",crosswalk_sha256:"b",normalized_sha256:"c"};
const feature={boundary_release_id:"r",directory_release_id:"d",nces_lea_id:"0100001",boundary_kind:"unified",geometry:{type:"Polygon",coordinates:[]},west:0,east:1,south:0,north:1};
test("preflight digest binds feature contents and is independent of row order",()=>{
 const second={...feature,nces_lea_id:"0100002"};
 const a=releaseEvidence(release,[feature,second]);
 assert.equal(a.preflightSha256,releaseEvidence(release,[second,feature]).preflightSha256);
 assert.notEqual(a.preflightSha256,releaseEvidence(release,[{...feature,east:2},second]).preflightSha256);
 assert.equal(a.productionAuthorized,false);
});
test("preflight refuses sealed, published, empty, duplicate or mismatched releases",()=>{
 for(const r of [{...release,sealed:true},{...release,published:true},null])assert.throws(()=>releaseEvidence(r,[feature]));
 for(const f of [[],[feature,feature],[{...feature,directory_release_id:"other"}]])assert.throws(()=>releaseEvidence(release,f));
});
