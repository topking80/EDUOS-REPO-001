// Offline preflight only. Never authorizes or executes production writes.
import {readFileSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {parseArgs} from "node:util";
import {pathToFileURL} from "node:url";
import {stageDirectory} from "./stage-nces-directory.js";
import {prepareStatistics} from "./ingest-nces-statistics.js";
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const hex=/^[a-f0-9]{64}$/;
const keys=["directory","statistics","validation"];
function demand(condition,message){if(!condition)throw new Error(message);}
export function planControlledImport({directoryBytes,statisticsBytes,validationBytes,expectedDigests}){
  const inputs={directory:directoryBytes,statistics:statisticsBytes,validation:validationBytes};
  for(const key of keys){
    demand(typeof expectedDigests?.[key]==="string"&&hex.test(expectedDigests[key]),"Independent expected SHA-256 required: "+key);
    demand(hash(inputs[key])===expectedDigests[key],"SHA-256 mismatch: "+key);
  }
  const directory=stageDirectory(new TextDecoder("utf-8",{fatal:true}).decode(directoryBytes),expectedDigests.directory);
  const statistics=prepareStatistics(statisticsBytes,expectedDigests.statistics);
  const report=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(validationBytes));
  demand(report.reportingYear===directory.reportingYear&&statistics.reportingYear===directory.reportingYear&&report.release==="1a","Release mismatch");
  demand(report.structuralValidationPassed===true&&report.nationalDirectoryCoveragePassed===true&&directory.missingJurisdictions.length===0,"National coverage or structural validation incomplete");
  demand(report.rawSha256?.directory===expectedDigests.directory&&report.stagedSha256===expectedDigests.statistics,"Validation report is not bound to input digests");
  demand(report.agencyCount===directory.records.length&&statistics.ids.length===directory.records.length&&statistics.ids.every((id,i)=>id===directory.records[i].ncesLeaId),"Directory and statistics identities do not match");
  demand(Object.keys(directory.counts).every(code=>report.counts?.[code]===directory.counts[code]),"Jurisdiction counts differ");
  return {reportingYear:directory.reportingYear,agencyCount:directory.records.length,metricCount:statistics.rows.length,inputSha256:{...expectedDigests},structuralPreflightPassed:true,productionAuthorized:false,actions:[
    "Independently verify source archive digests and extracted member hashes",
    "Review federal companion mappings and reporting exceptions",
    "Test ingestion and rollback against a disposable database",
    "Obtain explicit production change approval and verify target database",
    "Publish only after identity and statistics reconciliation"
  ]};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const {values}=parseArgs({options:Object.fromEntries(["directory","statistics","validation","directory-sha256","statistics-sha256","validation-sha256","output"].map(k=>[k,{type:"string"}]))});
    if(["directory","statistics","validation","directory-sha256","statistics-sha256","validation-sha256","output"].some(k=>!values[k]))throw new Error("All input paths, expected digests and output are required");
    const plan=planControlledImport({directoryBytes:readFileSync(values.directory),statisticsBytes:readFileSync(values.statistics),validationBytes:readFileSync(values.validation),expectedDigests:Object.fromEntries(keys.map(k=>[k,values[k+"-sha256"]]))});
    writeFileSync(values.output,JSON.stringify(plan,null,2)+"\n",{flag:"wx"});
    console.log(JSON.stringify(plan));
  }catch(e){console.error(e.message);process.exitCode=1;}
}
