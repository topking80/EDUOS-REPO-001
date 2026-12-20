// Operator-only offline import. No network, tenant provisioning or runtime grants.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import pg from "pg";
import { verifyImportApproval, registerImportApproval, consumeImportApproval } from "./nces-import-authorization.js";
import { stageDirectory } from "./stage-nces-directory.js";

export function prepareDirectory(bytes, expectedSha256) {
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (!/^[a-f0-9]{64}$/.test(expectedSha256 ?? "") || hash !== expectedSha256) {
    throw new Error("Source CSV SHA-256 mismatch; supply independently verified digest");
  }
  return stageDirectory(new TextDecoder("utf-8", { fatal: true }).decode(bytes), hash);
}

export async function ingestDirectory({ bytes, expectedSha256, databaseUrl, apply = false, approvalBytes, approvalPublicKey }) {
  const staged = prepareDirectory(bytes, expectedSha256);
  const summary = { source: staged.source, sourceSha256: staged.sourceSha256, reportingYear: staged.reportingYear,
    records: staged.records.length, counts: staged.counts, excluded: staged.excluded, missingJurisdictions: staged.missingJurisdictions };
  if (!apply) return { ...summary, status: "dry-run" };
  if (!databaseUrl) throw new Error("MC_MIGRATE_DATABASE_URL is required for apply");
  if (staged.missingJurisdictions.length) throw new Error("Incomplete jurisdiction coverage: " + staged.missingJurisdictions.join(", "));
  const client = new pg.Client({ connectionString: databaseUrl, application_name: "eduos-nces-directory-import" });
  await client.connect();
  try {
    await client.query("BEGIN");
    // Refuse runtime roles even if someone has accidentally granted them permissions.
    const ownership = await client.query(`SELECT count(*)::int AS owned FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='master_control' AND c.relname IN ('district_directory_releases','district_directory_agencies')
      AND pg_get_userbyid(c.relowner)=current_user`);
    if (ownership.rows[0].owned !== 2) throw new Error("Directory migration owner required");
    const proof=verifyImportApproval({approvalBytes,publicKey:approvalPublicKey,databaseUrl,operation:"directory",inputSha256:expectedSha256});
    const approvalId=await registerImportApproval(client,proof);
    const inserted = await client.query(`INSERT INTO master_control.district_directory_releases(reporting_year,source_url,source_sha256)
      VALUES ($1,$2,$3) ON CONFLICT (source_url,source_sha256) DO NOTHING RETURNING id`,
      [staged.reportingYear, staged.source, staged.sourceSha256]);
    if (!inserted.rowCount) {
      const existing = await client.query(`SELECT r.id,r.reporting_year,count(a.nces_lea_id)::int AS total
        FROM master_control.district_directory_releases r LEFT JOIN master_control.district_directory_agencies a ON a.release_id=r.id
        WHERE r.source_url=$1 AND r.source_sha256=$2 GROUP BY r.id`, [staged.source,staged.sourceSha256]);
      const release = existing.rows[0];
      if (!release || release.reporting_year !== staged.reportingYear || release.total !== staged.records.length) {
        throw new Error("Existing release does not match source summary");
      }
      // Compare actual fields, not only counts, before declaring idempotent success.
      const { rows } = await client.query(`SELECT nces_lea_id AS "ncesLeaId",state_lea_id AS "stateLeaId",name,jurisdiction,
        agency_type AS "agencyType",operational_status AS "operationalStatus",physical_address AS "physicalAddress",phone,website
        FROM master_control.district_directory_agencies WHERE release_id=$1 ORDER BY nces_lea_id COLLATE "C"`, [release.id]);
      for (let i=0;i<rows.length;i++) {
        const expected=staged.records[i], actual=rows[i];
        for (const key of ["ncesLeaId","stateLeaId","name","jurisdiction","agencyType","operationalStatus","phone","website"]) {
          if (actual[key] !== expected[key]) throw new Error("Existing release differs from source");
        }
        const address=expected.physicalAddress;
        if (Object.keys(actual.physicalAddress).length !== Object.keys(address).length ||
          Object.keys(address).some(k=>actual.physicalAddress[k]!==address[k])) throw new Error("Existing release differs from source");
      }
      await consumeImportApproval(client,proof,approvalId,release.id);
      await client.query("COMMIT");
      return { ...summary, releaseId: release.id, status: "already-imported" };
    }
    const releaseId = inserted.rows[0].id;
    for (let i=0;i<staged.records.length;i+=500) {
      const batch=staged.records.slice(i,i+500);
      await client.query(`INSERT INTO master_control.district_directory_agencies
        (release_id,nces_lea_id,state_lea_id,name,jurisdiction,agency_type,operational_status,physical_address,phone,website)
        SELECT $1,r."ncesLeaId",r."stateLeaId",r.name,r.jurisdiction,r."agencyType",r."operationalStatus",r."physicalAddress",r.phone,r.website
        FROM jsonb_to_recordset($2::jsonb) AS r("ncesLeaId" text,"stateLeaId" text,name text,jurisdiction text,"agencyType" text,
        "operationalStatus" text,"physicalAddress" jsonb,phone text,website text)`, [releaseId,JSON.stringify(batch)]);
    }
    await consumeImportApproval(client,proof,approvalId,releaseId);
      await client.query("COMMIT");
    return { ...summary, releaseId, status: "imported" };
  } catch (error) { await client.query("ROLLBACK").catch(()=>{}); throw error; }
  finally { await client.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: { input: { type:"string" }, sha256: { type:"string" }, apply: { type:"boolean", default:false }, approval:{type:"string"} } });
    if (!values.input || !values.sha256) throw new Error("Use --input extracted.csv --sha256 verified-digest [--apply --approval signed.json]");
    console.log(JSON.stringify(await ingestDirectory({ bytes:readFileSync(values.input),expectedSha256:values.sha256,
      databaseUrl:process.env.MC_MIGRATE_DATABASE_URL,apply:values.apply,approvalBytes:values.apply&&values.approval?readFileSync(values.approval):undefined,approvalPublicKey:process.env.MC_NCES_APPROVAL_PUBLIC_KEY}),null,2));
  } catch (error) { console.error(error.message); process.exitCode=1; }
}
