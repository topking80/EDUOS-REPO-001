import test from "node:test";
import assert from "node:assert/strict";
import { parseCsv, stageDirectory } from "../scripts/stage-nces-directory.js";

const header = "LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR,LZIP,LEA_TYPE,SY_STATUS";
const row = '0100001,"Example, District",AL,0001,2024-2025,01234,1,1';
const stage = (...rows) => stageDirectory([header,...rows].join("\r\n"), "fixture");

test("CSV supports BOM, quoted newlines, escaped quotes and trailing empty fields", () => {
  assert.deepEqual(parseCsv('\uFEFFa,b,c\r\n"x\ny","a""b",'), [["a","b","c"],["x\ny",'a"b',""]]);
  assert.throws(() => parseCsv('"unfinished'), /Unterminated/);
  assert.throws(() => parseCsv('"a"x'), /Unexpected/);
});

test("preserves external identifiers and reports missing jurisdictions", () => {
  const data = stage(row);
  assert.equal(data.records[0].ncesLeaId,"0100001");
  assert.equal(data.records[0].stateLeaId,"0001");
  assert.equal(data.records[0].physicalAddress.zip,"01234");
  assert.equal(data.records[0].name,"Example, District");
  assert.equal(data.counts.AL,1);
  assert.equal(Object.keys(data.counts).length,56);
  assert.equal(data.missingJurisdictions.length,55);
  assert.equal(data.sourceSha256,"fixture");
});

test("keeps territories and reports out-of-scope jurisdictions", () => {
  const data = stage(row,"6600002,Guam,GU,0002,2024-2025,,1,1","9900001,Other,BI,1,2024-2025,,1,1");
  assert.equal(data.counts.GU,1);
  assert.deepEqual(data.excluded,{BI:1});
  assert.equal(data.records.length,2);
});

test("rejects duplicate IDs, malformed input, wrong years and empty datasets", () => {
  assert.throws(() => stage(row,row),/Duplicate LEAID/);
  assert.throws(() => stage("bad,row"),/row width/);
  assert.throws(() => stage(row.replace("2024-2025","2025-2026")),/school year/);
  assert.throws(() => stage(),/No in-scope/);
  assert.throws(() => stageDirectory("LEAID,LEA_NAME\n0100001,Example","fixture"),/Missing required/);
});
