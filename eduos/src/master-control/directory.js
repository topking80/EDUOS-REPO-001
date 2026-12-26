import { loadModel } from "./model.js";
import rateLimit from "express-rate-limit";
import { DIRECTORY_FORMAT, signDirectory } from "../federation/district-directory.js";

const jurisdictions="AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR VI GU AS MP".split(" ");
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const lea=/^\d{7}$/;
export function directoryQuery(query, allowed) {
  if(Object.keys(query).some(k=>!allowed.includes(k))) throw new Error("invalid_query");
  for(const [key,value] of Object.entries(query)){
    if(typeof value!=="string" || value.includes("\0")) throw new Error("invalid_query");
    if(key==="releaseId"&&!uuid.test(value)) throw new Error("invalid_query");
    if(key==="jurisdiction"&&!jurisdictions.includes(value)) throw new Error("invalid_query");
    if(key==="q"&&value.length>120) throw new Error("invalid_query");
    if(key==="after"&&!lea.test(value)) throw new Error("invalid_query");
    if(key==="limit"&&(!/^[1-9]\d{0,2}$/.test(value)||Number(value)>100)) throw new Error("invalid_query");
  }
  return {releaseId:query.releaseId??null,jurisdiction:query.jurisdiction??null,q:query.q?.trim()||null,after:query.after??null,limit:Number(query.limit??25)};
}
export function registerDirectory(app,{db,requireOperator,platformDecision,signingKeysFor=()=>null}){
  const limiter=rateLimit({windowMs:60_000,limit:60,keyGenerator:req=>req.principal,standardHeaders:true,legacyHeaders:false});
  const route=(path,keys,handler)=>app.get("/mc/api/directory/"+path,requireOperator,limiter,async(req,res,next)=>{
    try{
      const out=await db.tx(async c=>{
        if(!platformDecision(await loadModel(c),req.principal).allowed) return {status:403,body:{error:"not_authorized"}};
        await c.query("SELECT set_config('mc.principal_id',$1,true)",[req.principal]);
        // Check the same authority at the database policy boundary.
        const {rows:[auth]}=await c.query("SELECT service_platform_operator() AS allowed");
        if(!auth.allowed) return {status:403,body:{error:"not_authorized"}};
        let filters;
        try{filters=directoryQuery(req.query,keys);}catch{return {status:400,body:{error:"invalid_query"}};}
        return handler(c,filters,req);
      });
      res.setHeader("Cache-Control","no-store");
      res.status(out.status).json(out.body);
    }catch(e){next(e);}
  });
  const ok=data=>({status:200,body:{data}});
  const notFound=()=>({status:404,body:{error:"directory_record_not_found"}});
  const release=async(c,id)=>(await c.query(`SELECT id, reporting_year, source_url, source_sha256, imported_at
    FROM district_directory_releases WHERE ($1::uuid IS NULL OR id=$1)
    ORDER BY reporting_year DESC, imported_at DESC, id DESC LIMIT 1`,[id])).rows[0]??null;
  route("releases",["limit","after"].filter(k=>k!=="after"),async(c,f)=>ok((await c.query(
    "SELECT id,reporting_year,source_url,source_sha256,imported_at FROM district_directory_releases ORDER BY reporting_year DESC,imported_at DESC,id DESC LIMIT $1",[f.limit])).rows));
  route("jurisdictions",["releaseId"],async(c,f)=>{
    const selected=await release(c,f.releaseId);
    if(f.releaseId&&!selected)return notFound();
    const counts=selected?(await c.query("SELECT jurisdiction,count(*)::int AS count FROM district_directory_agencies WHERE release_id=$1 GROUP BY jurisdiction",[selected.id])).rows:[];
    const map=new Map(counts.map(r=>[r.jurisdiction,r.count]));
    return ok({release:selected,jurisdictions:jurisdictions.map(code=>({code,agencyCount:map.get(code)??null}))});
  });
  const cols="nces_lea_id,state_lea_id,jurisdiction,name,agency_type,operational_status,physical_address,phone,website";
  route("districts",["releaseId","jurisdiction","q","after","limit"],async(c,f)=>{
    const selected=await release(c,f.releaseId);
    if(f.releaseId&&!selected)return notFound();
    if(!selected)return ok({release:null,records:[],nextCursor:null});
    const {rows}=await c.query(`SELECT ${cols} FROM district_directory_agencies WHERE release_id=$1
      AND ($2::text IS NULL OR jurisdiction=$2)
      AND ($3::text IS NULL OR strpos(lower(name),lower($3))>0 OR nces_lea_id=$3 OR state_lea_id=$3)
      AND ($4::text IS NULL OR nces_lea_id COLLATE "C">$4)
      ORDER BY nces_lea_id COLLATE "C" LIMIT $5`,[selected.id,f.jurisdiction,f.q,f.after,f.limit+1]);
    const records=rows.slice(0,f.limit);
    return ok({release:selected,records,nextCursor:rows.length>f.limit?records.at(-1).nces_lea_id:null});
  });
  // DIST-LINKS 03: one release as the signed file each district's superintendent uploads
  // (src/federal-directory-routes.js). Signed with the policy-bundle key,
  // which goes through the key registry like every other signature: a revoked one is refused.
  route("releases/:releaseId/file",[],async(c,f,req)=>{
    if(!uuid.test(req.params.releaseId))return {status:400,body:{error:"invalid_query"}};
    const selected=await release(c,req.params.releaseId);
    if(!selected)return notFound();
    let keys; try{keys=await signingKeysFor(c);}catch(e){if(e.code&&e.code!=="policy_key_revoked")throw e; return {status:503,body:{error:e.code||"policy_signing_not_configured"}};}
    if(!keys)return {status:503,body:{error:"policy_signing_not_configured"}};
    const {rows}=await c.query(`SELECT nces_lea_id,jurisdiction,name,physical_address->>'city' AS city,website FROM district_directory_agencies
      WHERE release_id=$1 ORDER BY nces_lea_id COLLATE "C"`,[selected.id]);
    return {status:200,body:signDirectory({format:DIRECTORY_FORMAT,issued_at:new Date().toISOString(),
      release:{id:selected.id,reporting_year:selected.reporting_year,source_url:selected.source_url,source_sha256:selected.source_sha256},
      records:rows.map(r=>({nces_lea_id:r.nces_lea_id,jurisdiction:r.jurisdiction,name:r.name,city:r.city||null,website:r.website||null}))},keys)};
  });
  route("districts/:leaId",["releaseId"],async(c,f,req)=>{
    if(!lea.test(req.params.leaId))return {status:400,body:{error:"invalid_lea_id"}};
    const selected=await release(c,f.releaseId);
    if(!selected)return notFound();
    const {rows:[record]}=await c.query(`SELECT ${cols} FROM district_directory_agencies WHERE release_id=$1 AND nces_lea_id=$2`,[selected.id,req.params.leaId]);
    return record?ok({release:selected,record}):notFound();
  });
}
