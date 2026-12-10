// OPS-07b: district-scoped procurement vendors, separate from marketplace app providers.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, HttpError, sendError, keysOnly } from "./role-app-util.js";
const FINANCE_ROLES = new Set(["superintendent", "principal", "vice_principal"]);
const actorRole = req => req.actor?.membershipRole || req.actor?.role;
const clean = (v,n,optional=false) => { if(v==null&&optional)return null; if(typeof v!=="string")return null; const s=v.trim(); return s.length&&s.length<=n?s:null; };
const shape = r => ({id:r.id,name:r.name,website:r.website,contactName:r.contact_name,contactEmail:r.contact_email,phone:r.phone,notes:r.notes,status:r.status,createdBy:r.created_by,createdAt:r.created_at,updatedBy:r.updated_by,updatedAt:r.updated_at});
export function registerProcurementVendorRoutes(app) {
 const limiter=rateLimit({windowMs:60_000,limit:60,standardHeaders:true,legacyHeaders:false,keyGenerator:req=>`procurement-vendors:${req.actor?.userId}`});
 const base="/api/purchasing/vendors";
 const run=(fn,status=200)=>async(req,res,next)=>{try{if(!FINANCE_ROLES.has(actorRole(req)))throw new HttpError(403,"procurement_vendor_role_required");const data=await withTenantTransaction(req.actor,c=>fn(c,req));res.setHeader("Cache-Control","no-store");res.status(status).json({data});}catch(e){if(e instanceof HttpError)return res.status(e.status).json({error:e.code,...e.extra});if(e?.code==="42501")return res.status(403).json({error:"procurement_vendor_forbidden"});if(e?.code==="23505"||e?.code==="23514")return res.status(409).json({error:"procurement_vendor_conflict"});return sendError(res,next,e);}};
 app.get(base,requireSession,limiter,run(async c=>(await rows(c,"SELECT * FROM procurement_vendors ORDER BY lower(name),created_at DESC LIMIT 500")).map(shape)));
 app.get(`${base}/:id`,requireSession,limiter,run(async(c,req)=>{if(!validId(req.params.id))throw new HttpError(400,"invalid_vendor_id");const v=await one(c,"SELECT * FROM procurement_vendors WHERE id=$1",[req.params.id]);if(!v)throw new HttpError(404,"procurement_vendor_not_found");return shape(v);}));
 app.post(base,requireSession,limiter,requireCsrf,run(async(c,req)=>{
  const b=req.body||{};if(!keysOnly(b,["name","website","contactName","contactEmail","phone","notes"]))throw new HttpError(400,"invalid_procurement_vendor");
  const name=clean(b.name,160),website=clean(b.website,300,true),contactName=clean(b.contactName,120,true),contactEmail=clean(b.contactEmail,200,true),phone=clean(b.phone,40,true),notes=clean(b.notes,500,true);
  if(!name||(b.website!=null&&b.website!==""&&(!website||!/^https:\/\/[^\s]+$/.test(website)))||(b.contactName!=null&&b.contactName!==""&&!contactName)||(b.contactEmail!=null&&b.contactEmail!==""&&(!contactEmail||!/^[^@\s]+@[^@\s]+$/.test(contactEmail)))||(b.phone!=null&&b.phone!==""&&!phone)||(b.notes!=null&&b.notes!==""&&!notes))throw new HttpError(400,"invalid_procurement_vendor");
  const v=await one(c,`INSERT INTO procurement_vendors(district_id,name,website,contact_name,contact_email,phone,notes) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,[req.actor.districtId,name,website,contactName,contactEmail,phone,notes]);
  await audit(c,req,"create","procurement_vendor",v.id,name);return shape(v);
 },201));
 app.patch(`${base}/:id/status`,requireSession,limiter,requireCsrf,run(async(c,req)=>{
  if(!validId(req.params.id)||!keysOnly(req.body||{},["status"])||!["active","suspended"].includes(req.body?.status))throw new HttpError(400,"invalid_vendor_status");
  const v=await one(c,"UPDATE procurement_vendors SET status=$2 WHERE id=$1 RETURNING *",[req.params.id,req.body.status]);if(!v)throw new HttpError(404,"procurement_vendor_not_found");
  await audit(c,req,`status.${v.status}`,"procurement_vendor",v.id);return shape(v);
 }));
}
