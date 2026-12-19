// Offline adapter. No implicit mappings: operator must supply reviewed companion-file layout.
import {readFileSync,mkdirSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {parseArgs} from "node:util";
import {pathToFileURL} from "node:url";
import {join} from "node:path";
import {parseCsv,stageDirectory} from "./stage-nces-directory.js";
import {stageStatistics} from "./stage-nces-statistics.js";
const sha=b=>createHash("sha256").update(b).digest("hex");
const decode=b=>new TextDecoder("utf-8",{fatal:true}).decode(b);
const year="2024-2025";
const metricNames=["enrollment","teacher_fte","staff_fte"];
function field(x){if(typeof x!=="string"||!x.trim())throw Error("Explicit column mapping required");return x;}
function table(bytes,required){
  const [header,...rows]=parseCsv(decode(bytes));
  if(!header||new Set(header).size!==header.length||required.some(k=>!header.includes(field(k))))throw Error("Missing or duplicate raw CSV column");
  return rows.filter(r=>!(r.length===1&&r[0]==="")).map(r=>{
    if(r.length!==header.length)throw Error("Raw CSV row width mismatch");
    return Object.fromEntries(header.map((k,i)=>[k,r[i].trim()]));
  });
}
function csv(headers,rows){
  const quote=v=>'"'+String(v).replaceAll('"','""')+'"';
  return Buffer.from([headers.join(","),...rows.map(r=>r.map(quote).join(","))].join("\n")+"\n");
}
function filterEntries(filters){
  if(!filters||typeof filters!=="object"||Array.isArray(filters)||!Object.keys(filters).length||Object.values(filters).some(v=>typeof v!=="string"||!v))throw Error("Explicit aggregate selector required");
  return Object.entries(filters);
}
function checkYear(row,key){if(row[key]!==year)throw Error("Unexpected raw reporting year");}
export function adaptStatistics({directoryBytes,schoolBytes,membershipBytes,staffBytes,layoutBytes}){
  const layout=JSON.parse(decode(layoutBytes));
  if(layout.reportingYear!==year||!layout.companionReference||typeof layout.companionReference!=="string")throw Error("Reviewed layout reference and year required");
  const directory=stageDirectory(decode(directoryBytes),sha(directoryBytes));
  const ids=new Set(directory.records.map(r=>r.ncesLeaId));
  const s=layout.school;
  if(!s||!s.statusMap||typeof s.statusMap!=="object")throw Error("Explicit school status map required");
  const schoolRows=[];
  const schoolIds=new Set();
  for(const r of table(schoolBytes,[s.year,s.leaId,s.schoolId,s.status])){
    checkYear(r,s.year);
    if(!/^\d{7}$/.test(r[s.leaId])||!/^\d{12}$/.test(r[s.schoolId]))throw Error("Invalid raw school identity");
    if(!ids.has(r[s.leaId]))throw Error("School LEA not in directory; reconcile scope before adapting");
    if(schoolIds.has(r[s.schoolId]))throw Error("Duplicate raw school");
    schoolIds.add(r[s.schoolId]);
    const status=Object.hasOwn(s.statusMap,r[s.status])?s.statusMap[r[s.status]]:null;
    if(!["operational","nonoperational","unknown"].includes(status))throw Error("Unmapped school operational status");
    schoolRows.push([year,r[s.leaId],r[s.schoolId],status]);
  }
  const totals=[];
  for(const [kind,bytes,names] of [["membership",membershipBytes,["enrollment"]],["staff",staffBytes,["teacher_fte","staff_fte"]]]){
    const m=layout[kind];
    if(!m||!m.selectors||!m.unavailable)throw Error("Explicit metric mapping required");
    const selectors=names.map(name=>[name,filterEntries(m.selectors[name])]);
    const seen=new Set();
    for(const r of table(bytes,[m.year,m.leaId,m.value,...new Set(selectors.flatMap(([,pairs])=>pairs.map(([k])=>k)))])){
      checkYear(r,m.year);
      if(!/^\d{7}$/.test(r[m.leaId]))throw Error("Invalid raw metric LEA ID");
      const matches=selectors.filter(([,pairs])=>pairs.every(([k,v])=>r[k]===v));
      if(matches.length>1)throw Error("Overlapping aggregate selectors");
      if(!matches.length)continue;
      if(!ids.has(r[m.leaId]))throw Error("Metric LEA not in directory; reconcile scope before adapting");
      const metric=matches[0][0],key=r[m.leaId]+":"+metric;
      if(seen.has(key))throw Error("Duplicate aggregate total");
      seen.add(key);
      const raw=r[m.value];
      const status=Object.hasOwn(m.unavailable,raw)?m.unavailable[raw]:"reported";
      if(!["reported","missing","suppressed","not_applicable"].includes(status)||Object.hasOwn(m.unavailable,raw)&&status==="reported")throw Error("Invalid unavailable mapping");
      totals.push([year,r[m.leaId],metric,status==="reported"?raw:"",status]);
    }
    for(const name of names)if(!totals.some(r=>r[2]===name))throw Error("Aggregate selector matched no records: "+name);
  }
  const normalized={
    districtBytes:csv(["reporting_year","lea_id"],directory.records.map(r=>[year,r.ncesLeaId])),
    schoolBytes:csv(["reporting_year","lea_id","school_id","operational_status"],schoolRows),
    totalsBytes:csv(["reporting_year","lea_id","metric","value","status"],totals)
  };
  const staged=stageStatistics(normalized);
  return {normalized,staged,manifest:{reportingYear:year,companionReference:layout.companionReference,rawSha256:{directory:sha(directoryBytes),school:sha(schoolBytes),membership:sha(membershipBytes),staff:sha(staffBytes),layout:sha(layoutBytes)},normalizedSha256:staged.inputSha256,records:staged.records.length,coverageVerified:false}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const {values}=parseArgs({options:Object.fromEntries(["directory","school","membership","staff","layout","output"].map(k=>[k,{type:"string"}]))});
    if(["directory","school","membership","staff","layout","output"].some(k=>!values[k]))throw Error("Required: --directory --school --membership --staff --layout --output (new directory)");
    const result=adaptStatistics(Object.fromEntries(["directory","school","membership","staff","layout"].map(k=>[k+"Bytes",readFileSync(values[k])])));
    mkdirSync(values.output);
    for(const [name,bytes] of [["districts.csv",result.normalized.districtBytes],["schools.csv",result.normalized.schoolBytes],["totals.csv",result.normalized.totalsBytes],["stats.json",JSON.stringify(result.staged,null,2)+"\n"],["manifest.json",JSON.stringify(result.manifest,null,2)+"\n"]])writeFileSync(join(values.output,name),bytes,{flag:"wx"});
    console.log(JSON.stringify(result.manifest));
  }catch(e){console.error(e.message);process.exitCode=1;}
}
