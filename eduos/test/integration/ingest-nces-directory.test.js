import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import {testApproval} from "./nces-approval-fixture.js";
import { PG_URL, createDatabase } from "./harness.js";
import { ingestDirectory } from "../../scripts/ingest-nces-directory.js";

const jurisdictions = "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR VI GU AS MP".split(" ");
function fixture({ missing = false, invalid = false, suffix = "" } = {}) {
  const rows = jurisdictions.slice(0,missing ? -1 : undefined).map((s,i) => [
    String(i+1).padStart(7,"0"), invalid && i===55 ? "X".repeat(513) : "Fixture "+s+suffix, s, "0001", "2024-2025"
  ].join(","));
  const bytes = Buffer.from(["LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR", ...rows].join("\n"));
  return { bytes, expectedSha256:createHash("sha256").update(bytes).digest("hex") };
}

test("dry run is offline and verifies source bytes", async () => {
  const data=fixture();
  const result=await ingestDirectory(data);
  assert.equal(result.status,"dry-run");
  assert.equal(result.records,56);
  assert.deepEqual(result.missingJurisdictions,[]);
  await assert.rejects(ingestDirectory({...data,expectedSha256:"0".repeat(64)}),/SHA-256 mismatch/);
  await assert.rejects(ingestDirectory({...fixture({missing:true}),apply:true,databaseUrl:"unused"}),/Incomplete jurisdiction/);
});

test("owner-only ingestion is atomic, idempotent and preserves releases", {skip:!PG_URL}, async () => {
  const db=await createDatabase();
  const owner=new pg.Client(db.ownerUrl);
  try {
    await owner.connect();
    await owner.query("CREATE SCHEMA master_control");
    await owner.query(await readFile(new URL("../../db/master-control/009_national_district_directory.sql",import.meta.url),"utf8"));
    for(const file of ["011_directory_statistics.sql","012_nces_import_approval_ledger.sql"]) await owner.query(await readFile(new URL("../../db/master-control/"+file,import.meta.url),"utf8"));
    const apply=(data,url=db.ownerUrl)=>ingestDirectory({...data,databaseUrl:url,apply:true,...testApproval(url,"directory",data.expectedSha256)});
    await assert.rejects(apply(fixture(),db.appUrl),/migration owner required/);
    const first=await apply(fixture());
    assert.equal(first.status,"imported");
    const repeat=await apply(fixture());
    assert.equal(repeat.status,"already-imported");
    assert.equal(repeat.releaseId,first.releaseId);
    await assert.rejects(apply(fixture({invalid:true})),{code:"23514"});
    const count=async table=>(await owner.query("SELECT count(*)::int AS n FROM master_control."+table)).rows[0].n;
    assert.equal(await count("district_directory_releases"),1);
    assert.equal(await count("district_directory_agencies"),56);
    const next=await apply(fixture({suffix:" revised"}));
    assert.notEqual(next.releaseId,first.releaseId);
    assert.equal(await count("district_directory_releases"),2);
    assert.equal(await count("district_directory_agencies"),112);
    await owner.query("UPDATE master_control.district_directory_agencies SET name='Changed' WHERE release_id=$1 AND nces_lea_id='0000001'",[first.releaseId]);
    await assert.rejects(apply(fixture()),/differs from source/);
  } finally {
    await owner.end();
    await db.drop();
  }
});
