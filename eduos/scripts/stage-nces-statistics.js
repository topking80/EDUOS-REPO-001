// Input contract: independently normalized annual LEA totals and school records.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { parseCsv } from "./stage-nces-directory.js";

const YEAR = "2024-2025";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const id = value => /^\d{7}$/.test(value);
const statuses = new Set(["reported","missing","suppressed","not_applicable"]);
function table(bytes, columns) {
  const [header,...rows] = parseCsv(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  if (!header || header.length !== columns.length || columns.some((key,i)=>header[i]!==key)) throw new Error("Unexpected normalized CSV header");
  return rows.filter(row=>!(row.length===1 && row[0]==="")).map(row=>{
    if(row.length!==columns.length) throw new Error("Invalid row width");
    const record=Object.fromEntries(columns.map((key,i)=>[key,row[i]]));
    if(record.reporting_year!==YEAR || !id(record.lea_id)) throw new Error("Invalid year or LEA ID");
    return record;
  });
}
export function stageStatistics({districtBytes,schoolBytes,totalsBytes}) {
  const districts=table(districtBytes,["reporting_year","lea_id"]);
  if(!districts.length) throw new Error("Empty district universe");
  const map=new Map();
  for(const row of districts){
    if(map.has(row.lea_id)) throw new Error("Duplicate district");
    map.set(row.lea_id,{ncesLeaId:row.lea_id,schoolCount:{value:null,status:"missing"},metrics:{}});
  }
  const schools=table(schoolBytes,["reporting_year","lea_id","school_id","operational_status"]);
  const seen=new Set(), counts=new Map(), uncertain=new Set();
  for(const row of schools){
    if(!map.has(row.lea_id)) throw new Error("Unknown school LEA");
    if(!/^\d{12}$/.test(row.school_id)||!row.school_id.startsWith(row.lea_id)) throw new Error("Invalid school ID");
    if(seen.has(row.school_id)) throw new Error("Duplicate school");
    seen.add(row.school_id);
    if(!["operational","nonoperational","unknown"].includes(row.operational_status)) throw new Error("Invalid school status");
    if(!counts.has(row.lea_id)) counts.set(row.lea_id,0);
    if(row.operational_status==="operational") counts.set(row.lea_id,counts.get(row.lea_id)+1);
    if(row.operational_status==="unknown") uncertain.add(row.lea_id);
  }
  for(const [key,count] of counts) if(!uncertain.has(key)) map.get(key).schoolCount={value:count,status:"reported"};
  const totals=table(totalsBytes,["reporting_year","lea_id","metric","value","status"]);
  for(const row of totals){
    const district=map.get(row.lea_id);
    if(!district) throw new Error("Unknown totals LEA");
    if(!["enrollment","teacher_fte","staff_fte"].includes(row.metric)) throw new Error("Invalid metric");
    if(Object.hasOwn(district.metrics,row.metric)) throw new Error("Duplicate district metric");
    if(!statuses.has(row.status)) throw new Error("Invalid metric status");
    let value=null;
    if(row.status==="reported"){
      const pattern=row.metric==="enrollment"?/^\d+$/:/^\d+(\.\d+)?$/;
      if(!pattern.test(row.value)||!Number.isFinite(Number(row.value))||Number(row.value)>Number.MAX_SAFE_INTEGER) throw new Error("Invalid metric value");
      value=Number(row.value);
    } else if(row.value!=="") throw new Error("Unavailable value must be blank");
    district.metrics[row.metric]={value,status:row.status};
  }
  for(const district of map.values()) for(const metric of ["enrollment","teacher_fte","staff_fte"]) {
    district.metrics[metric]??={value:null,status:"missing"};
  }
  return {reportingYear:YEAR,sourceFormat:"normalized-input-v1",inputSha256:{districts:hash(districtBytes),schools:hash(schoolBytes),totals:hash(totalsBytes)},records:[...map.values()].sort((a,b)=>a.ncesLeaId.localeCompare(b.ncesLeaId))};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const {values}=parseArgs({options:{districts:{type:"string"},schools:{type:"string"},totals:{type:"string"},output:{type:"string"}}});
    if(!values.districts||!values.schools||!values.totals||!values.output) throw new Error("Use --districts normalized.csv --schools normalized.csv --totals normalized.csv --output stats.json");
    const staged=stageStatistics({districtBytes:readFileSync(values.districts),schoolBytes:readFileSync(values.schools),totalsBytes:readFileSync(values.totals)});
    writeFileSync(values.output,JSON.stringify(staged,null,2)+"\n",{flag:"wx"});
    console.log(JSON.stringify({reportingYear:staged.reportingYear,records:staged.records.length,inputSha256:staged.inputSha256}));
  }catch(error){console.error(error.message);process.exitCode=1;}
}
