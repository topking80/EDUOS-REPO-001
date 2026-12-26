// 36.6.0 recurring reminders and school operations automation. The API opens due work orders on its own, on the timer in
// school-operations-notification-routes.js; a leader can also open them now (run-due).
import { requireSession, requireCsrf } from "./auth.js";
import { pool, withTenantTransaction } from "./db.js";
import { HttpError } from "./role-app-util.js";
const SCHOOL_LEADS=["principal","vice_principal"];
const READ_LEADS=[...SCHOOL_LEADS,"superintendent","it_admin"];
const DOMAINS=["facilities","health_office","counseling","meal_service"];
const clean=(v,n)=>typeof v==="string"?v.trim().slice(0,n):"";
const advance=(date,cadence)=>{const d=new Date(date);if(cadence==="daily")d.setUTCDate(d.getUTCDate()+1);else if(cadence==="weekly")d.setUTCDate(d.getUTCDate()+7);else{const day=d.getUTCDate();d.setUTCMonth(d.getUTCMonth()+1);if(d.getUTCDate()!==day)d.setUTCDate(0);}return d;}; // 31 January goes to the end of February, not into March
const send=(res,next,e)=>{if(e instanceof HttpError)return res.status(e.status||400).json({error:e.code||"request_failed"});next(e)};
// Each due schedule at the school opens one work order, however many turns it missed, and moves to its next turn.
// The caller's transaction already acts as userId, a leader at this school (db/244, db/343).
async function createDueWork(c,{districtId,schoolId,userId,role,requestId=null,createdBy=null,note=""}){
 const q=await c.query(`SELECT * FROM school_operation_schedules WHERE district_id=$1 AND active=true AND next_run_at<=now() AND school_id=$2 AND ($3::uuid IS NULL OR created_by=$3) ORDER BY next_run_at FOR UPDATE SKIP LOCKED LIMIT 100`,[districtId,schoolId,createdBy]);
 const generated=[];
 for(const schedule of q.rows){
  const work=await c.query(`INSERT INTO school_service_work(district_id,school_id,domain,kind,status,priority,summary,created_by,schedule_id,due_at) VALUES($1,$2,$3,$4,'open',$5,$6,$7,$8,now()+interval '1 day') RETURNING id,domain,kind,status,priority,summary,due_at`,[schedule.district_id,schedule.school_id,schedule.domain,schedule.kind,schedule.priority,schedule.summary,userId,schedule.id]);
  let next=new Date(schedule.next_run_at);do{next=advance(next,schedule.cadence)}while(next<=new Date());
  await c.query("UPDATE school_operation_schedules SET next_run_at=$2,updated_at=now() WHERE id=$1",[schedule.id,next]);
  generated.push(work.rows[0]);
 }
 await c.query(`INSERT INTO audit_events(district_id,actor_user_id,actor_role,action,resource_type,outcome,detail,request_id) VALUES($1,$2,$3,'run','school_operation_schedules','success',$4,$5)`,[districtId,userId,role,`generated=${generated.length}${note}`,requestId]);
 return generated;
}

// The API's own run: every school's due schedules, each in the name of the leader who set it up. The audit row says it was
// automatic. Each leader's schedules get their own transaction, so one that fails holds up no other.
export async function runDueSchedules({db=pool}={}){
 let created=0;
 const as=async(districtId,{schoolId="",userId="",role},fn)=>{
  const c=await db.connect();
  try{
   await c.query("BEGIN");
   await c.query("SELECT set_config('app.district_id',$1,true),set_config('app.school_id',$2,true),set_config('app.user_id',$3,true),set_config('app.role',$4,true)",[districtId,schoolId,userId,role]);
   const out=await fn(c);await c.query("COMMIT");return out;
  }catch(e){await c.query("ROLLBACK").catch(()=>{});console.error("school operations schedules failed",{district:districtId,school:schoolId||undefined,code:e.code});return null;}
  finally{c.release();}
 };
 for(const {id} of (await db.query("SELECT id FROM districts WHERE status='active' ORDER BY id")).rows){
  const due=await as(id,{role:"superintendent"},async c=>(await c.query("SELECT DISTINCT school_id,created_by FROM school_operation_schedules WHERE district_id=$1 AND active=true AND next_run_at<=now()",[id])).rows);
  for(const {school_id:schoolId,created_by:userId} of due||[])
   created+=(await as(id,{schoolId,userId,role:"principal"},c=>createDueWork(c,{districtId:id,schoolId,userId,role:"principal",createdBy:userId,note:"; automatic"})))?.length||0;
 }
 return {created};
}

export function registerSchoolOperationsAutomationRoutes(app){
 app.get("/api/school-operations/schedules",requireSession,async(req,res,next)=>{
  const a=req.actor;if(!READ_LEADS.includes(a.role))return res.status(403).json({error:"schedule_access_denied"});
  try{const data=await withTenantTransaction(a,async c=>{
   const district=["superintendent","it_admin"].includes(a.role);
   const q=await c.query(`SELECT id,school_id,domain,kind,summary,priority,cadence,next_run_at,active,created_at FROM school_operation_schedules WHERE district_id=$1 AND ($2::uuid IS NULL OR school_id=$2) ORDER BY next_run_at`,[a.districtId,district?null:a.schoolId]);
   return q.rows;
  });res.setHeader("Cache-Control","no-store");res.json({data});}catch(e){send(res,next,e)}
 });
 app.post("/api/school-operations/schedules",requireSession,requireCsrf,async(req,res,next)=>{
  const a=req.actor,b=req.body||{};if(!SCHOOL_LEADS.includes(a.role)||!a.schoolId)return res.status(403).json({error:"schedule_manage_denied"});
  const schoolId=b.schoolId||a.schoolId,domain=b.domain,kind=clean(b.kind,60),summary=clean(b.summary,300),cadence=b.cadence,priority=["low","normal","high","urgent"].includes(b.priority)?b.priority:"normal",nextRun=new Date(b.nextRunAt);
  if(!DOMAINS.includes(domain)||!kind||!summary||!["daily","weekly","monthly"].includes(cadence)||!Number.isFinite(nextRun.getTime()))return res.status(400).json({error:"invalid_schedule"});
  if(schoolId!==a.schoolId)return res.status(403).json({error:"school_scope_denied"});
  try{const data=await withTenantTransaction(a,async c=>{
   const school=await c.query("SELECT id FROM schools WHERE id=$1 AND district_id=$2",[schoolId,a.districtId]);if(!school.rowCount)throw new HttpError(400,"school_outside_district");
   if(["health_office","counseling"].includes(domain)&&/(student|patient|diagnos|treatment|counsel)/i.test(summary))throw new HttpError(400,"sensitive_summary_not_supported");
   const q=await c.query(`INSERT INTO school_operation_schedules(district_id,school_id,domain,kind,summary,priority,cadence,next_run_at,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,school_id,domain,kind,summary,priority,cadence,next_run_at,active`,[a.districtId,schoolId,domain,kind,summary,priority,cadence,nextRun,a.userId]);
   await c.query(`INSERT INTO audit_events(district_id,actor_user_id,actor_role,action,resource_type,resource_id,outcome,detail,request_id) VALUES($1,$2,$3,'create','school_operation_schedule',$4,'success',$5,$6)`,[a.districtId,a.userId,a.role,q.rows[0].id,`domain=${domain}; cadence=${cadence}`,req.requestId]);return q.rows[0];
  });res.status(201).json({data});}catch(e){send(res,next,e)}
 });
 app.post("/api/school-operations/schedules/run-due",requireSession,requireCsrf,async(req,res,next)=>{
  const a=req.actor;if(!SCHOOL_LEADS.includes(a.role)||!a.schoolId)return res.status(403).json({error:"schedule_run_denied"});
  try{const data=await withTenantTransaction(a,async c=>{
   const generated=await createDueWork(c,{districtId:a.districtId,schoolId:a.schoolId,userId:a.userId,role:a.role,requestId:req.requestId});
   return {generatedCount:generated.length,work:generated};
  });res.json({data});}catch(e){send(res,next,e)}
 });
 app.post("/api/school-operations/schedules/:id/active",requireSession,requireCsrf,async(req,res,next)=>{
  const a=req.actor;if(!SCHOOL_LEADS.includes(a.role)||!a.schoolId)return res.status(403).json({error:"schedule_manage_denied"});
  const active=req.body?.active;if(typeof active!=="boolean")return res.status(400).json({error:"active_boolean_required"});
  try{const data=await withTenantTransaction(a,async c=>{
   const q=await c.query(`UPDATE school_operation_schedules SET active=$3,updated_at=now() WHERE id=$1 AND district_id=$2 AND school_id=$4 RETURNING id,active,next_run_at`,[req.params.id,a.districtId,active,a.schoolId]);
   if(!q.rowCount)throw new HttpError(404,"schedule_not_found");
   await c.query(`INSERT INTO audit_events(district_id,actor_user_id,actor_role,action,resource_type,resource_id,outcome,detail,request_id) VALUES($1,$2,$3,'update','school_operation_schedule',$4,'success',$5,$6)`,[a.districtId,a.userId,a.role,req.params.id,`active=${active}`,req.requestId]);return q.rows[0];
  });res.json({data});}catch(e){send(res,next,e)}
 });
}
