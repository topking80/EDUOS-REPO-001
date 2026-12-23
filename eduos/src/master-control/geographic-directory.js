import rateLimit from "express-rate-limit";
import {loadModel} from "./model.js";
import {geographicCandidates} from "../federation/directory-geography.js";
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
// Only matched boundaries are returned; omit preview if the complete set exceeds budget.
export function candidatePreview(snapshot,query){
 const result=candidateResponse(snapshot,query);
 const key=p=>JSON.stringify([p.ncesLeaId,p.jurisdiction,p.boundaryKind]);
 const keys=new Set(result.candidates.map(key));
 let vertices=0;
 const features=[];
 for(const f of snapshot.features){
  if(!keys.has(key(f.properties)))continue;
  const g=f.geometry;
  const parts=g.type==="Polygon"?[g.coordinates]:g.coordinates;
  for(const polygon of parts)for(const ring of polygon)vertices+=ring.length;
  if(vertices>200000||features.length>=100)return {...result,preview:null};
  const {ncesLeaId,jurisdiction,boundaryKind}=f.properties;
  features.push({properties:{ncesLeaId,jurisdiction,boundaryKind},geometry:{type:g.type,coordinates:g.coordinates}});
 }
 return {...result,preview:features};
}
// Undefined means no data is available. Null means only the requested release is unavailable.
export async function authorizedBoundaryProvider(c,releaseId,query){
 const active=`SELECT 1 FROM district_boundary_releases r
  JOIN district_boundary_publications p ON p.boundary_release_id=r.id
  WHERE r.sealed AND p.withdrawn_at IS NULL`;
 if(!(await c.query(active+" AND r.id=$1",[releaseId])).rowCount){
  return (await c.query(active+" LIMIT 1")).rowCount ? null : undefined;
 }
 const {rows:features}=await c.query(`SELECT geometry,
  jsonb_build_object('ncesLeaId',nces_lea_id,'jurisdiction',jurisdiction,'boundaryKind',boundary_kind) AS properties
  FROM district_boundary_features WHERE boundary_release_id=$1 AND bounds @> point($2, $3)
  ORDER BY nces_lea_id COLLATE "C", boundary_kind`,[releaseId,query.longitude,query.latitude]);
 return {releaseId,features};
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
    let q;try{if(Object.keys(req.query).length)throw Error("invalid_query");q=geographicQuery(req.body);}catch{return {status:400,body:{error:"invalid_query"}};}
    const snapshot=await provider?.(c,q.releaseId,q);
    if(snapshot===undefined)return {status:503,body:{error:"boundary_data_unavailable",manualSelectionRequired:true}};
    if(!snapshot)return {status:404,body:{error:"boundary_release_not_found",manualSelectionRequired:true}};
    return {status:200,body:{data:candidatePreview(snapshot,q)}};
   });
   res.status(out.status).json(out.body);
  }catch(e){next(e);}
 });
}
