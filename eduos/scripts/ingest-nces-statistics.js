// Operator-only import of the DIR-03B normalized staging contract.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { verifyImportApproval, registerImportApproval, consumeImportApproval } from "./nces-import-authorization.js";

const digest=/^[a-f0-9]{64}$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const statuses=new Set(["reported","missing","suppressed","not_applicable"]);
const metrics=["school_count","enrollment","teacher_fte","staff_fte"];
const plain=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
function exact(x,keys){
  return plain(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
}
export function prepareStatistics(bytes,expectedSha256){
  if(!digest.test(expectedSha256??"")||createHash("sha256").update(bytes).digest("hex")!==expectedSha256) throw new Error("Staging SHA-256 mismatch");
  const staged=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  if(!exact(staged,["reportingYear","sourceFormat","inputSha256","records"])||staged.sourceFormat!=="normalized-input-v1"||staged.reportingYear!=="2024-2025"||
    !exact(staged.inputSha256,["districts","schools","totals"])||!Object.values(staged.inputSha256).every(x=>typeof x==="string"&&digest.test(x))||
    !Array.isArray(staged.records)||!staged.records.length) throw new Error("Invalid statistics staging contract");
  const seen=new Set(),rows=[];
  for(const record of staged.records){
    if(!exact(record,["ncesLeaId","schoolCount","metrics"])||typeof record.ncesLeaId!=="string"||!/^\d{7}$/.test(record.ncesLeaId)||seen.has(record.ncesLeaId)||
      !exact(record.metrics,["enrollment","teacher_fte","staff_fte"])) throw new Error("Invalid or duplicate district record");
    seen.add(record.ncesLeaId);
    for(const metric of metrics){
      const m=metric==="school_count"?record.schoolCount:record.metrics[metric];
      if(!exact(m,["status","value"])||!statuses.has(m.status)||
        (m.status==="reported"?typeof m.value!=="number"||!Number.isFinite(m.value)||m.value<0||m.value>Number.MAX_SAFE_INTEGER||
          (["school_count","enrollment"].includes(metric)&&!Number.isSafeInteger(m.value)):m.value!==null)) throw new Error("Invalid metric value or status");
      rows.push({nces_lea_id:record.ncesLeaId,metric,status:m.status,value:m.value});
    }
  }
  return {reportingYear:staged.reportingYear,inputSha256:staged.inputSha256,ids:[...seen].sort(),rows};
}
export async function ingestStatistics({bytes,expectedSha256,directoryReleaseId,databaseUrl,apply=false, approvalBytes, approvalPublicKey}){
  if(typeof directoryReleaseId!=="string"||!uuid.test(directoryReleaseId)) throw new Error("Exact directory release UUID required");
  const staged=prepareStatistics(bytes,expectedSha256);
  const summary={directoryReleaseId,reportingYear:staged.reportingYear,inputSha256:staged.inputSha256,districts:staged.ids.length,metrics:staged.rows.length};
  if(!apply)return {...summary,status:"dry-run",databaseCoverageVerified:false};
  if(!databaseUrl)throw new Error("MC_MIGRATE_DATABASE_URL is required for apply");
  const c=new pg.Client({connectionString:databaseUrl,application_name:"eduos-nces-statistics-import"});
  await c.connect();
  try{
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    const {rows:[owner]}=await c.query(`SELECT count(*)::int AS owned FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='master_control' AND c.relname IN ('district_statistics_releases','district_statistics_metrics','district_directory_releases','district_directory_agencies')
      AND pg_get_userbyid(c.relowner)=current_user`);
    if(owner.owned!==4)throw new Error("Directory and statistics migration owner required");
    const proof=verifyImportApproval({approvalBytes,publicKey:approvalPublicKey,databaseUrl,operation:"statistics",inputSha256:expectedSha256,directoryReleaseId});
    const approvalId=await registerImportApproval(c,proof);
    const {rows:[release]}=await c.query("SELECT reporting_year FROM master_control.district_directory_releases WHERE id=$1",[directoryReleaseId]);
    if(!release||release.reporting_year!==staged.reportingYear)throw new Error("Directory release missing or reporting year mismatch");
    const {rows:agencies}=await c.query('SELECT nces_lea_id FROM master_control.district_directory_agencies WHERE release_id=$1 ORDER BY nces_lea_id COLLATE "C"',[directoryReleaseId]);
    if(agencies.length!==staged.ids.length||agencies.some((r,i)=>r.nces_lea_id!==staged.ids[i]))throw new Error("Statistics district coverage does not match directory release");
    const keys=[directoryReleaseId,staged.inputSha256.districts,staged.inputSha256.schools,staged.inputSha256.totals];
    const inserted=await c.query(`INSERT INTO master_control.district_statistics_releases(directory_release_id,district_input_sha256,school_input_sha256,totals_input_sha256)
      VALUES ($1,$2,$3,$4) ON CONFLICT (directory_release_id,district_input_sha256,school_input_sha256,totals_input_sha256) DO NOTHING RETURNING id`,keys);
    let statisticsReleaseId=inserted.rows[0]?.id;
    if(!statisticsReleaseId){
      const {rows:[existing]}=await c.query(`SELECT id FROM master_control.district_statistics_releases WHERE directory_release_id=$1 AND district_input_sha256=$2 AND school_input_sha256=$3 AND totals_input_sha256=$4`,keys);
      if(!existing)throw new Error("Concurrent import; retry transaction");
      statisticsReleaseId=existing.id;
      const {rows}=await c.query("SELECT nces_lea_id,metric,status,value FROM master_control.district_statistics_metrics WHERE statistics_release_id=$1",[statisticsReleaseId]);
      const expected=new Map(staged.rows.map(r=>[r.nces_lea_id+":"+r.metric,r]));
      if(rows.length!==expected.size||rows.some(r=>{
        const m=expected.get(r.nces_lea_id+":"+r.metric);
        return !m||m.status!==r.status||m.value!==(r.value===null?null:Number(r.value));
      }))throw new Error("Existing statistics differ from staged source");
      await consumeImportApproval(c,proof,approvalId,directoryReleaseId,statisticsReleaseId);
      await c.query("COMMIT");
      return {...summary,statisticsReleaseId,status:"already-imported",databaseCoverageVerified:true};
    }
    for(let i=0;i<staged.rows.length;i+=1000){
      await c.query(`INSERT INTO master_control.district_statistics_metrics(statistics_release_id,directory_release_id,nces_lea_id,metric,status,value)
        SELECT $1,$2,r.nces_lea_id,r.metric,r.status,r.value FROM jsonb_to_recordset($3::jsonb) AS r(nces_lea_id text,metric text,status text,value numeric)`,
        [statisticsReleaseId,directoryReleaseId,JSON.stringify(staged.rows.slice(i,i+1000))]);
    }
    await consumeImportApproval(c,proof,approvalId,directoryReleaseId,statisticsReleaseId);
      await c.query("COMMIT");
    return {...summary,statisticsReleaseId,status:"imported",databaseCoverageVerified:true};
  }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
  finally{await c.end();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const {values}=parseArgs({options:{input:{type:"string"},sha256:{type:"string"},release:{type:"string"},apply:{type:"boolean",default:false}, approval:{type:"string"}}});
    if(!values.input||!values.sha256||!values.release)throw new Error("Use --input stats.json --sha256 verified-digest --release directory-uuid [--apply --approval signed.json]");
    console.log(JSON.stringify(await ingestStatistics({bytes:readFileSync(values.input),expectedSha256:values.sha256,directoryReleaseId:values.release,databaseUrl:process.env.MC_MIGRATE_DATABASE_URL,apply:values.apply,approvalBytes:values.apply&&values.approval?readFileSync(values.approval):undefined,approvalPublicKey:process.env.MC_NCES_APPROVAL_PUBLIC_KEY}),null,2));
  }catch(e){console.error(e.message);process.exitCode=1;}
}
