import test from "node:test";
import assert from "node:assert/strict";
import { directoryQuery } from "../src/master-control/directory.js";
const keys=["releaseId","jurisdiction","q","after","limit"];
test("directory search preserves IDs and bounds query parameters",()=>{
  assert.deepEqual(directoryQuery({jurisdiction:"GU",q:"  school  ",after:"0100001",limit:"100"},keys),
    {releaseId:null,jurisdiction:"GU",q:"school",after:"0100001",limit:100});
  assert.equal(directoryQuery({},keys).limit,25);
  for(const query of [{jurisdiction:"XX"},{limit:"101"},{limit:"0"},{limit:"1.5"},{q:["a","b"]},{q:"x".repeat(121)},{after:"1"},{releaseId:"bad"},{extra:"x"},{q:"a\0b"}]){
    assert.throws(()=>directoryQuery(query,keys),/invalid_query/);
  }
});
