import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { PG_URL, createDatabase } from "./harness.js";

test("DIR-02 national directory stores snapshots without provisioning tenants", { skip: !PG_URL }, async () => {
  const db = await createDatabase();
  const owner = new pg.Client(db.ownerUrl);
  const app = new pg.Client(db.appUrl);
  try {
    await owner.connect();
    await owner.query("CREATE SCHEMA master_control");
    await owner.query(await readFile(new URL("../../db/master-control/009_national_district_directory.sql", import.meta.url), "utf8"));
    const { rows: [release] } = await owner.query("INSERT INTO master_control.district_directory_releases(reporting_year,source_url,source_sha256) VALUES ($1,$2,$3) RETURNING id", ["2024-2025","https://nces.ed.gov/example.zip","a".repeat(64)]);
    const insert = (id, jurisdiction) => owner.query("INSERT INTO master_control.district_directory_agencies(release_id,nces_lea_id,jurisdiction,name,state_lea_id) VALUES ($1,$2,$3,$4,$5)", [release.id,id,jurisdiction,"Fixture district","0001"]);
    await insert("0100001","AL");
    await insert("6600002","GU");
    await assert.rejects(insert("0100001","AL"), {code:"23505"});
    await assert.rejects(insert("0100002","XX"), {code:"23514"});
    await assert.rejects(insert("100002","AL"), {code:"23514"});
    const {rows} = await owner.query("SELECT nces_lea_id,state_lea_id FROM master_control.district_directory_agencies ORDER BY nces_lea_id");
    assert.deepEqual(rows,[{nces_lea_id:"0100001",state_lea_id:"0001"},{nces_lea_id:"6600002",state_lea_id:"0001"}]);
    await app.connect();
    await assert.rejects(app.query("SELECT * FROM master_control.district_directory_agencies"), {code:"42501"});
  } finally {
    await app.end();
    await owner.end();
    await db.drop();
  }
});
