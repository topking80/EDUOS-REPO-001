import rateLimit from "express-rate-limit";
import {loadModel} from "./model.js";
import {geographicCandidates} from "../../scripts/stage-directory-boundaries.js";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function geographicQuery(body){
 if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).sort().join(",")!=="latitude,longitude,releaseId"||
 typeof body.releaseId!=="string"||!uuid.test(body.releaseId)||!Number.isFinite(body.latitude)||!Number.isFinite(body.longitude)||Math.abs(body.latitude)>90||Math.abs(body.longitude)>180)throw Error("invalid_query");
 return {releaseId:body.releaseId,latitude:body.latitude,longitude:body.longitude};
}
export function candidateResponse(snapshot,query){
 if(snapshot.releaseId!==query.releaseId)throw Error("Boundary release mismatch");
 const result=geographicCandidates(snapshot,query);
 return {releaseId:query.releaseId,candidates:result.candidates.map(({ncesLeaId,jurisdiction,boundaryKind,onBoundary})=>({ncesLeaId,jurisdiction,boundaryKind,onBoundary})),manualSelectionRequired:true,eligibilityVerified:false,productionAuthorized:false};
}
// No production provider is configured by default. Never read owner staging tables
// or collect coordinates in logs. Provider must supply a reviewed release snapshot.
export function registerGeographicDirectory(app,{db,requireOperator,platformDecision,provider=null}){
 const limiter=rateLimit({windowMs:60000,limit:30,keyGenerator:req=>req.principal,standardHeaders:true,legacyHeaders:false});
 app.post("/mc/api/directory/geographic-candidates",requireOperator,limiter,async(req,res,next)=>{
  res.setHeader("Cache-Control","no-store");
  try{
   const out=await db.tx(async c=>{
    if(!platformDecision(await loadModel(c),req.principal).allowed)return {status:403,body:{error:"not_authorized"}};
    await c.query("SELECT set_config('mc.principal_id',$1,true)",[req.principal]);
    const {rows:[auth]}=await c.query("SELECT service_platform_operator() AS allowed");
    if(!auth?.allowed)return {status:403,body:{error:"not_authorized"}};
    let q;try{q=geographicQuery(req.body);}catch{return {status:400,body:{error:"invalid_query"}};}
    if(!provider)return {status:503,body:{error:"boundary_data_unavailable",manualSelectionRequired:true}};
    const snapshot=await provider(c,q.releaseId);
    if(!snapshot)return {status:404,body:{error:"boundary_release_not_found",manualSelectionRequired:true}};
    return {status:200,body:{data:candidateResponse(snapshot,q)}};
   });
   res.status(out.status).json(out.body);
  }catch(e){next(e);}
 });
}
