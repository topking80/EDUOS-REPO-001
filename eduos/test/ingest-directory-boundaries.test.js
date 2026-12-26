import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {ingestBoundaries,geometryBounds} from "../scripts/ingest-directory-boundaries.js";
import {tigerArchiveUrl} from "../scripts/adapt-tiger-boundaries.js";
const geometry={type:"Polygon",coordinates:[[[0,0],[2,0],[2,2],[0,2],[0,0]]]};
const federal=Buffer.from("LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n0100001,Fixture,AL,001,2024-2025\n");
const archive=Buffer.from([80,75,3,4]);
const crosswalk=Buffer.from("geoid,nces_lea_id\n0100001,0100001\n");
const exp=Buffer.from(JSON.stringify({type:"FeatureCollection",features:[{type:"Feature",properties:{GEOID:"0100001",STATEFP:"01",UNSDLEA:"00001"},geometry}]}));
const hashes=Object.fromEntries(Object.entries({federal,archive,crosswalk,export:exp}).map(([k,b])=>[k,createHash("sha256").update(b).digest("hex")]));
const opts={directoryReleaseId:"00000000-0000-4000-8000-000000000001",inputs:{federalBytes:federal,archiveBytes:archive,crosswalkBytes:crosswalk,exportBytes:exp,manifest:{jurisdiction:"AL",kind:"unified",sourceUrl:tigerArchiveUrl("AL","unified"),reportingYear:"2024-2025",reviewReference:"fixture",hashes}}};
test("dry run never accesses database and derives bounds",async()=>{
 assert.deepEqual(geometryBounds(geometry),[0,2,0,2]);
 const r=await ingestBoundaries(null,opts);assert.equal(r.dryRun,true);assert.equal(r.published,false);assert.equal(r.featureCount,1);
});
test("transaction rolls back on release mismatch",async()=>{
 const calls=[];const client={query:async sql=>{calls.push(sql);return {rows:[]};}};
 await assert.rejects(ingestBoundaries(client,{...opts,apply:true}),/Directory release mismatch/);
 assert.equal(calls[0],"BEGIN");assert.equal(calls.at(-1),"ROLLBACK");
});
test("writes only unpublished release and features",async()=>{
 const calls=[];const client={query:async(sql,args)=>{calls.push({sql,args});return {rows:[{id:"fixture",reporting_year:"2024-2025",source_sha256:hashes.federal}]};}};
 const r=await ingestBoundaries(client,{...opts,apply:true});
 assert.equal(r.published,false);assert.equal(calls.at(-1).sql,"COMMIT");
 assert.deepEqual(calls.find(c=>c.sql.includes("INSERT INTO master_control.district_boundary_features")).args.slice(-4),[0,2,0,2]);
 assert.ok(calls.every(c=>!c.sql.includes("publications")));
});
