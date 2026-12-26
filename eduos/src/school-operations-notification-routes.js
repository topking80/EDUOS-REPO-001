// 36.7.0: in-app reminders for assigned school operations work. The API sends them on its own every
// SCHOOL_OPS_REMINDER_INTERVAL_SECONDS (default 3600; 0 = off, and then no schedule opens work by itself either); a
// leader can also send them now (dispatch-due).
import crypto from "node:crypto";
import { requireSession, requireCsrf } from "./auth.js";
import { config } from "./config.js";
import { pool, withTenantTransaction } from "./db.js";
import { runDueSchedules } from "./school-operations-automation-routes.js";
const LEADS=["principal","vice_principal","superintendent","it_admin"];
const send=(res,next,e)=>{if(e.status)return res.status(e.status).json({error:e.code||"request_failed"});next(e)};
// What this person chose. The row is readable only by its owner (db/030), so read it as them, then restore the caller:
// read as anyone else it looks missing, and a reminder they turned off was sent.
async function reminderChoices(c,districtId,userId){
 const caller=(await c.query("SELECT coalesce(current_setting('app.user_id',true),'') AS id")).rows[0].id;
 await c.query("SELECT set_config('app.user_id',$1,true)",[userId]);
 const p=(await c.query(`SELECT in_app_enabled,due_soon_enabled,overdue_enabled,escalation_enabled FROM school_ops_notification_preferences WHERE district_id=$1 AND user_id=$2`,[districtId,userId])).rows[0];
 await c.query("SELECT set_config('app.user_id',$1,true)",[caller]);
 return p;
}

// Each notice goes to a person once per task and type (the ledger). recentDays leaves out work that has been due longer.
// shortcut: a few queries per task and person, move to one statement if a district has thousands due at once.
async function sendDueReminders(c,{districtId,schoolId=null,limit=null,recentDays=null}){
 const work=await c.query(`SELECT w.id,w.school_id,w.assigned_to,w.priority,w.due_at,w.escalation_level FROM school_service_work w WHERE w.district_id=$1 AND w.status IN ('open','in_progress') AND w.due_at IS NOT NULL AND ($2::uuid IS NULL OR w.school_id=$2) AND w.due_at<=now()+interval '24 hours' AND ($4::int IS NULL OR greatest(w.due_at,w.escalated_at)>now()-make_interval(days=>$4)) ORDER BY w.due_at,w.id LIMIT $3`,[districtId,schoolId,limit,recentDays]);
 const choices=new Map();let created=0,skipped=0;
 for(const w of work.rows){
  const type=w.escalation_level>0?"escalation":(new Date(w.due_at)<new Date()?"overdue":"due_soon");
  let recipients=[];
  if(w.assigned_to)recipients=[w.assigned_to];
  else {const q=await c.query(`SELECT user_id FROM memberships WHERE district_id=$1 AND school_id=$2 AND role IN ('principal','vice_principal') AND status='active'`,[districtId,w.school_id]);recipients=q.rows.map(x=>x.user_id);}
  for(const uid of recipients){
   if(!choices.has(uid))choices.set(uid,await reminderChoices(c,districtId,uid));
   const p=choices.get(uid);
   if(p&&(!p.in_app_enabled||(type==="overdue"&&!p.overdue_enabled)||(type==="due_soon"&&!p.due_soon_enabled)||(type==="escalation"&&!p.escalation_enabled))){skipped++;continue;}
   const claim=await c.query(`INSERT INTO school_ops_notification_ledger(district_id,school_id,work_id,recipient_user_id,notice_type) VALUES($1,$2,$3,$4,$5) ON CONFLICT(work_id,recipient_user_id,notice_type) DO NOTHING RETURNING id`,[districtId,w.school_id,w.id,uid,type]);
   if(!claim.rowCount){skipped++;continue;}
   const noticeId=crypto.randomUUID();await c.query(`INSERT INTO notification_outbox(id,district_id,school_id,recipient_user_id,channel,kind,title,body,ref_type,ref_id,status,delivered_at) VALUES($7,$1,$2,$3,'in_app','school_operations',$4,$5,'school_service_work',$6,'delivered',now())`,[districtId,w.school_id,uid,type==="escalation"?"School operations escalation":type==="overdue"?"School task overdue":"School task due soon",`An assigned school operations task requires attention. Priority: ${w.priority}.`,w.id,noticeId]);
   await c.query(`UPDATE school_ops_notification_ledger SET notification_id=$2 WHERE id=$1`,[claim.rows[0].id,noticeId]);created++;
  }
 }
 return {created,skipped,checked:work.rows.length};
}

// Every active district, each in its own transaction. Only work due or escalated in the last week, so the first run
// after an upgrade doesn't send a school its whole backlog.
export async function runSchoolOperationsReminders({db=pool}={}){
 let created=0;
 for(const {id} of (await db.query("SELECT id FROM districts WHERE status='active' ORDER BY id")).rows){
  const c=await db.connect();
  try{
   await c.query("BEGIN");
   // Row-level security shows due work only to a leader's role or the person it is assigned to. No person is named.
   await c.query("SELECT set_config('app.district_id',$1,true),set_config('app.role','superintendent',true),set_config('app.user_id','',true)",[id]);
   created+=(await sendDueReminders(c,{districtId:id,recentDays:7})).created;
   await c.query("COMMIT");
  }catch(e){await c.query("ROLLBACK").catch(()=>{});console.error("school operations reminders failed",{district:id,code:e.code});}
  finally{c.release();}
 }
 return {created};
}

let running=false;
export function startSchoolOperationsReminders(){
 if(!config.schoolOpsReminderIntervalSeconds)return null;
 const timer=setInterval(()=>{
  if(running)return;
  running=true;
  // Due schedules first, so the reminders in the same run can name the new work.
  runDueSchedules().then(()=>runSchoolOperationsReminders()).catch(e=>console.error("school operations reminders failed",{code:e.code})).finally(()=>{running=false;});
 },config.schoolOpsReminderIntervalSeconds*1000);
 timer.unref?.();
 return timer;
}

export function registerSchoolOperationsNotificationRoutes(app){
 app.get("/api/school-operations/notification-preferences",requireSession,async(req,res,next)=>{
  try{const data=await withTenantTransaction(req.actor,async c=>{
   const q=await c.query(`SELECT in_app_enabled,due_soon_enabled,overdue_enabled,escalation_enabled FROM school_ops_notification_preferences WHERE district_id=$1 AND user_id=$2`,[req.actor.districtId,req.actor.userId]);
   return q.rows[0]||{in_app_enabled:true,due_soon_enabled:true,overdue_enabled:true,escalation_enabled:true};
  });res.setHeader("Cache-Control","no-store");res.json({data});}catch(e){send(res,next,e)}
 });
 app.put("/api/school-operations/notification-preferences",requireSession,requireCsrf,async(req,res,next)=>{
  const b=req.body||{};for(const k of ["in_app_enabled","due_soon_enabled","overdue_enabled","escalation_enabled"])if(typeof b[k]!=="boolean")return res.status(400).json({error:"invalid_preferences"});
  try{const data=await withTenantTransaction(req.actor,async c=>{
   const q=await c.query(`INSERT INTO school_ops_notification_preferences(district_id,user_id,in_app_enabled,due_soon_enabled,overdue_enabled,escalation_enabled) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(district_id,user_id) DO UPDATE SET in_app_enabled=EXCLUDED.in_app_enabled,due_soon_enabled=EXCLUDED.due_soon_enabled,overdue_enabled=EXCLUDED.overdue_enabled,escalation_enabled=EXCLUDED.escalation_enabled,updated_at=now() RETURNING in_app_enabled,due_soon_enabled,overdue_enabled,escalation_enabled`,[req.actor.districtId,req.actor.userId,b.in_app_enabled,b.due_soon_enabled,b.overdue_enabled,b.escalation_enabled]);return q.rows[0];
  });res.json({data});}catch(e){send(res,next,e)}
 });
 app.post("/api/school-operations/notifications/dispatch-due",requireSession,requireCsrf,async(req,res,next)=>{
  const a=req.actor;if(!LEADS.includes(a.role))return res.status(403).json({error:"notification_dispatch_denied"});
  try{const data=await withTenantTransaction(a,async c=>{
   const district=["superintendent","it_admin"].includes(a.role);
   const {created,skipped,checked}=await sendDueReminders(c,{districtId:a.districtId,schoolId:district?null:a.schoolId,limit:300});
   await c.query(`INSERT INTO audit_events(district_id,actor_user_id,actor_role,action,resource_type,outcome,detail,request_id) VALUES($1,$2,$3,'dispatch','school_operations_notifications','success',$4,$5)`,[a.districtId,a.userId,a.role,`created=${created}; skipped=${skipped}`,req.requestId]);
   return {created,skipped,checked,delivery:"in_app_only"};
  });res.json({data});}catch(e){send(res,next,e)}
 });
}
