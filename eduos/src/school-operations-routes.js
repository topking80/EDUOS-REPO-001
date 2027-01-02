import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { HttpError, sendError } from "./role-app-util.js";
import { pageOf, pageSql, paged } from "./paging.js";

// Keep each legacy page size as its ceiling. Reject malformed input rather than
// silently restarting at offset zero. Offsets cover unchanged data, not snapshots.
export function workPage(req, ceiling) {
  const { limit, offset } = req.query;
  const integer = v => typeof v === "string" && /^\d{1,9}$/.test(v);
  if ((limit !== undefined && (!integer(limit) || Number(limit) < 1 || Number(limit) > ceiling)) ||
      (offset !== undefined && !integer(offset))) throw new HttpError(400, "invalid_work_page");
  if (limit === undefined && offset === undefined) return { limit: ceiling, offset: 0 };
  const page = pageOf(req, { defaultLimit: ceiling });
  if (limit !== undefined && page.limit !== Number(limit)) throw new HttpError(400, "invalid_work_page");
  return page;
}

// Each queue's team, and principals and vice principals (their session role is principal) for every queue (db/244).
const DOMAIN_ROLES={facilities:["maintenance","principal"],health_office:["nurse","principal"],counseling:["counselor","principal"],meal_service:["lunch_staff","principal"]};
const ALL=["superintendent","it_admin","principal","vice_principal","counselor","nurse","maintenance","lunch_staff"];
// Said to a teacher whose report names a student or carries details that belong in Student support (db/248's screen).
// The screen matches words, so it says "may": "Hall light" can be a student's surname.
const REPORT_HINTS={student_name:"This may name a student. Reword it.",health:"This may include health details. Reword it.",iep:"This may include IEP or 504 details. Reword it.",discipline:"This may include discipline details. Reword it."};
const clean=(v,n)=>typeof v==="string"?v.trim().slice(0,n):"";
const wrap=fn=>async(req,res,next)=>{try{const data=await withTenantTransaction(req.actor,c=>fn(c,req));res.setHeader("Cache-Control","no-store");res.json(data);}catch(e){next(e)}};
export function registerSchoolOperationsRoutes(app){
 app.get("/api/school-operations/:domain",requireSession,wrap(async(c,req)=>{
  const a=req.actor,d=req.params.domain;if(!ALL.includes(a.role)||!["facilities","health_office","counseling","meal_service"].includes(d))throw new HttpError(403,"operations_access_denied");
  if(!["superintendent","it_admin"].includes(a.role)&&!DOMAIN_ROLES[d].includes(a.role))throw new HttpError(403,"operations_access_denied");
  const school=a.schoolId;
  if(!school&&!["superintendent","it_admin"].includes(a.role))throw new HttpError(403,"school_scope_required");
  const { status, domain } = req.query;
  if ((domain !== undefined && domain !== d) ||
      (status !== undefined && !["active","open","in_progress","completed","cancelled"].includes(status)))
    throw new HttpError(400,"invalid_work_filter");
  const page = workPage(req, 100);
  const q=await c.query(`SELECT id,domain,kind,status,priority,summary,created_at,updated_at FROM school_service_work WHERE district_id=$1 AND domain=$2 AND ($3::uuid IS NULL OR school_id=$3)
    AND ($4::text IS NULL OR status=$4 OR ($4='active' AND status IN ('open','in_progress')))
    ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,created_at DESC,id ${pageSql(page)}`,[a.districtId,d,school||null,status??null]);
  return paged(q.rows,page,{returned:Math.min(page.limit,q.rows.length)});
 }));
 // A teacher's own reports (db/433). The queue itself stays closed to them.
 app.get("/api/teacher/reports",requireSession,wrap(async(c,req)=>{
  const a=req.actor;if(a.role!=="teacher"||!a.schoolId)throw new HttpError(403,"operations_access_denied");
  const page=workPage(req,100);
  const q=await c.query(`SELECT id,domain,kind,status,priority,summary,created_at,updated_at FROM school_service_work
    WHERE district_id=$1 AND school_id=$2 AND created_by=$3 AND teacher_report ORDER BY created_at DESC,id ${pageSql(page)}`,[a.districtId,a.schoolId,a.userId]);
  return paged(q.rows,page);
 }));
 app.post("/api/school-operations/:domain",requireSession,requireCsrf,async(req,res,next)=>{
  const a=req.actor,d=req.params.domain,b=req.body||{},teacher=a.role==="teacher";
  if(!Object.hasOwn(DOMAIN_ROLES,d)||!(teacher||DOMAIN_ROLES[d].includes(a.role))||!a.schoolId)return res.status(403).json({error:"operations_access_denied"});
  const kind=clean(b.kind,60),summary=clean(b.summary,300),details=clean(b.details,500),priority=["low","normal","high","urgent"].includes(b.priority)?b.priority:"normal";
  if(!kind||!summary)return res.status(400).json({error:"kind_and_summary_required"});
  // Health and counseling queues are operational routing only; never accept student identifiers,
  // diagnoses, treatment notes, or confidential counseling narratives.
  if(["health_office","counseling"].includes(d)&&details)return res.status(400).json({error:"sensitive_notes_not_supported_use_approved_student_health_or_counseling_system"});
  // A teacher's report goes to another team, so it carries no free-text details.
  if(teacher&&details)return res.status(400).json({error:"report_details_not_supported"});
  try{const data=await withTenantTransaction(a,async c=>{
   if(teacher){
    const issue=(await c.query("SELECT eduos_coverage_note_issue($1,$2) AS issue",[a.schoolId,`${kind} ${summary}`])).rows[0].issue;
    if(issue)throw new HttpError(400,"report_text_not_allowed",{kind:issue,message:REPORT_HINTS[issue]});
   }
   const q=await c.query(`INSERT INTO school_service_work(district_id,school_id,domain,kind,priority,summary,details,created_by,teacher_report) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,domain,kind,status,priority,summary,created_at`,[a.districtId,a.schoolId,d,kind,priority,summary,details||null,a.userId,teacher]);
   await c.query(`INSERT INTO audit_events(district_id,actor_user_id,actor_role,action,resource_type,resource_id,outcome,detail,request_id) VALUES($1,$2,$3,'create','school_service_work',$4,'success',$5,$6)`,[a.districtId,a.userId,a.role,q.rows[0].id,`domain=${d}; kind=${kind}`,req.requestId]);
   return q.rows[0];
  });res.status(201).json({data});}catch(e){sendError(res,next,e)}
 });
 app.post("/api/school-operations/:domain/:id/status",requireSession,requireCsrf,async(req,res,next)=>{
  const a=req.actor,d=req.params.domain,id=req.params.id,status=req.body?.status;
  // Only that domain's own team, or school/district leads, may change an item:
  // a maintenance worker can't close a health-office or counseling item, and a
  // nurse can't close a facilities work order.
  const lead=["principal","vice_principal","superintendent","it_admin"].includes(a.role);
  if(!DOMAIN_ROLES[d]||!(lead||DOMAIN_ROLES[d].includes(a.role))||!["open","in_progress","completed","cancelled"].includes(status))return res.status(403).json({error:"operations_update_denied"});
  try{const data=await withTenantTransaction(a,async c=>{
   const q=await c.query(`UPDATE school_service_work SET status=$4,updated_at=CASE WHEN status=$4 THEN updated_at ELSE now() END WHERE id=$1 AND district_id=$2 AND domain=$3 AND ($5::uuid IS NULL OR school_id=$5) RETURNING id,domain,status,updated_at`,[id,a.districtId,d,status,a.schoolId||null]);
   if(!q.rowCount)throw new HttpError(404,"work_item_not_found");
   await c.query(`INSERT INTO audit_events(district_id,actor_user_id,actor_role,action,resource_type,resource_id,outcome,detail,request_id) VALUES($1,$2,$3,'update','school_service_work',$4,'success',$5,$6)`,[a.districtId,a.userId,a.role,id,`status=${status}`,req.requestId]);return q.rows[0];
  });res.json({data});}catch(e){next(e)}
 });
}
