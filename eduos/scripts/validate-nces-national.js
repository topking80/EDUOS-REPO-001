import {readFileSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {parseArgs} from "node:util";
import {pathToFileURL} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {stageDirectory} from "./stage-nces-directory.js";
import {adaptStatistics} from "./adapt-nces-statistics.js";
const hash=b=>createHash("sha256").update(b).digest("hex");
const year="2024-2025";
const files={districts:"ccd_lea_029_2425_w_1a_073025.zip",schools:"ccd_sch_029_2425_w_1a_073025.zip",membership:"ccd_lea_052_2425_l_1a_073025.zip",staff:"ccd_lea_059_2425_l_1a_073025.zip"};
const hex=/^[a-f0-9]{64}$/;
function requireValid(ok,message){if(!ok)throw new Error(message);}
export function validateNational({directoryBytes,schoolBytes,membershipBytes,staffBytes,layoutBytes,inspectionBytes,statsBytes,manifestBytes}){
  const inspection=JSON.parse(inspectionBytes.toString("utf8"));
  requireValid(inspection.reporting_year===year&&inspection.release==="1a","Inspection release mismatch");
  for(const [key,filename] of Object.entries(files)){
    const d=inspection.datasets?.[key];
    requireValid(d?.status==="inspected"&&d.url==="https://nces.ed.gov/ccd/Data/zip/"+filename&&hex.test(d.sha256??""),"Missing or invalid inspected archive: "+key);
  }
  const directory=stageDirectory(new TextDecoder("utf-8",{fatal:true}).decode(directoryBytes),hash(directoryBytes));
  const regenerated=adaptStatistics({directoryBytes,schoolBytes,membershipBytes,staffBytes,layoutBytes});
  requireValid(isDeepStrictEqual(JSON.parse(statsBytes.toString("utf8")),regenerated.staged),"Staged statistics differ from regenerated inputs");
  requireValid(isDeepStrictEqual(JSON.parse(manifestBytes.toString("utf8")),regenerated.manifest),"Adapter manifest differs from regenerated inputs");
  const ids=new Map(directory.records.map(r=>[r.ncesLeaId,r.jurisdiction]));
  requireValid(ids.size===regenerated.staged.records.length&&regenerated.staged.records.every(r=>ids.has(r.ncesLeaId)),"District identity mismatch");
  const availability=Object.fromEntries(Object.keys(directory.counts).map(code=>[code,{}]));
  for(const record of regenerated.staged.records){
    const group=availability[ids.get(record.ncesLeaId)];
    for(const [metric,m] of Object.entries({school_count:record.schoolCount,...record.metrics})){
      group[metric]??={reported:0,missing:0,suppressed:0,not_applicable:0};
      group[metric][m.status]++;
    }
  }
  const blockers=["Archive digests are reported, not independently verified against the supplied extracted CSV bytes","Companion layout and aggregate selectors require independent review","Source completeness and federal reporting exceptions require review","Database integration and explicit production authorization required"];
  if(directory.missingJurisdictions.length)blockers.unshift("Missing directory jurisdictions: "+directory.missingJurisdictions.join(", "));
  return {reportingYear:year,release:"1a",structuralValidationPassed:true,nationalDirectoryCoveragePassed:directory.missingJurisdictions.length===0,productionReady:false,agencyCount:ids.size,counts:directory.counts,excluded:directory.excluded,missingJurisdictions:directory.missingJurisdictions,availability,rawSha256:regenerated.manifest.rawSha256,stagedSha256:hash(statsBytes),inspectionSha256:hash(inspectionBytes),blockers};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const names=["directory","school","membership","staff","layout","inspection","stats","manifest"];
    const {values}=parseArgs({options:Object.fromEntries([...names,"output"].map(k=>[k,{type:"string"}]))});
    if([...names,"output"].some(k=>!values[k]))throw Error("Required: --directory --school --membership --staff --layout --inspection --stats --manifest --output");
    const report=validateNational(Object.fromEntries(names.map(k=>[k+"Bytes",readFileSync(values[k])])));
    writeFileSync(values.output,JSON.stringify(report,null,2)+"\n",{flag:"wx"});
    console.log(JSON.stringify({agencyCount:report.agencyCount,nationalDirectoryCoveragePassed:report.nationalDirectoryCoveragePassed,productionReady:false,blockers:report.blockers}));
    if(!report.nationalDirectoryCoveragePassed)process.exitCode=1;
  }catch(e){console.error(e.message);process.exitCode=1;}
}
