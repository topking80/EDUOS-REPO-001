// HSP-03b slice 1: private-school operator registry.
// Operator requests run in a user-only transaction: no district, family or
// school context is inherited. Every operation resolves operator membership
// in SQL; request-supplied operator IDs are selectors, never authority.
import crypto from "node:crypto";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withUserTransaction } from "./db.js";
import { sha256 } from "./oidc.js";
import { HttpError, sendError } from "./role-app-util.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const INVITE_ROLES = ["group_admin", "group_finance_viewer", "group_auditor"];
const validName = (v, max, min=2) => typeof v === "string" && v.trim().length >= min && v.trim().length <= max;

export function registerPrivateSchoolOperatorRoutes(app) {
  const limit = rateLimit({ windowMs: 60_000, limit: 40, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor?.userId ? `ps-operator:user:${req.actor.userId}` : `ps-operator:ip:${ipKeyGenerator(req.ip)}` });
  const run = fn => async (req,res,next) => {
    try {
      const data = await withUserTransaction(req.actor, fn);
      res.setHeader("Cache-Control","no-store");
      res.json({data});
    } catch (e) {
      if (e.code === "42501") return sendError(res,next,new HttpError(403,"operator_access_denied"));
      if (e.code === "P0002" || e.code === "02000") return sendError(res,next,new HttpError(404,"operator_not_found"));
      if (e.code === "23505") return sendError(res,next,new HttpError(409,"school_already_associated"));
      if (e.code === "23514") return sendError(res,next,new HttpError(400,"invalid_operator"));
      sendError(res,next,e);
    }
  };

  // A person may belong to several operators. This list is membership-derived.
  app.get("/api/private-school/operators",requireSession,limit,(req,res,next)=>run(async c => {
    const {rows}=await c.query("SELECT * FROM eduos_ps_operator_contexts($1)",[req.actor.userId]);
    return rows;
  })(req,res,next));

  app.post("/api/private-school/operators",requireSession,requireCsrf,limit,async(req,res,next)=>{
    try {
      if (!req.actor.verifiedEmail) throw new HttpError(403,"verified_email_required");
      const b=req.body||{};
      if (!validName(b.legalName,200) || !validName(b.displayName,120)) throw new HttpError(400,"invalid_operator");
      const data=await withUserTransaction(req.actor,async c=>(await c.query(
        "SELECT eduos_ps_operator_create($1,$2,$3) AS data",[req.actor.userId,b.legalName.trim(),b.displayName.trim()]
      )).rows[0].data);
      res.setHeader("Cache-Control","no-store"); res.status(201).json({data});
    } catch(e){sendError(res,next,e);}
  });

  app.get("/api/private-school/operators/:operatorId",requireSession,limit,(req,res,next)=>{
    if(!UUID.test(req.params.operatorId)) return sendError(res,next,new HttpError(400,"invalid_operator_id"));
    return run(async c=>(await c.query("SELECT eduos_ps_operator_overview($1,$2) AS data",[req.actor.userId,req.params.operatorId])).rows[0]?.data || null)(req,res,next);
  });

  app.get("/api/private-school/operators/:operatorId/schools",requireSession,limit,(req,res,next)=>{
    if(!UUID.test(req.params.operatorId)) return sendError(res,next,new HttpError(400,"invalid_operator_id"));
    return run(async c=>(await c.query("SELECT * FROM eduos_ps_operator_schools($1,$2)",[req.actor.userId,req.params.operatorId])).rows)(req,res,next);
  });

  app.post("/api/private-school/operators/:operatorId/schools",requireSession,requireCsrf,limit,async(req,res,next)=>{
    try {
      const {operatorId}=req.params, schoolId=req.body?.schoolId;
      if(!UUID.test(operatorId)||!UUID.test(schoolId||"")) throw new HttpError(400,"invalid_school_association");
      const data=await withUserTransaction(req.actor,async c=>(await c.query(
        "SELECT eduos_ps_operator_add_school($1,$2,$3) AS data",[req.actor.userId,operatorId,schoolId]
      )).rows[0].data);
      res.setHeader("Cache-Control","no-store"); res.status(201).json({data});
    } catch(e){
      if(e.code==="42501") return sendError(res,next,new HttpError(403,"school_admin_and_operator_admin_required"));
      if(e.code==="P0002") return sendError(res,next,new HttpError(404,"operator_not_found"));
      if(e.code==="23505") return sendError(res,next,new HttpError(409,"school_already_associated"));
      sendError(res,next,e);
    }
  });

  app.delete("/api/private-school/operators/:operatorId/schools/:schoolId",requireSession,requireCsrf,limit,async(req,res,next)=>{
    try {
      const {operatorId,schoolId}=req.params;
      if(!UUID.test(operatorId)||!UUID.test(schoolId)) throw new HttpError(400,"invalid_school_association");
      const ended=await withUserTransaction(req.actor,async c=>(await c.query(
        "SELECT eduos_ps_operator_end_school($1,$2,$3) AS ended",[req.actor.userId,operatorId,schoolId]
      )).rows[0].ended);
      if(!ended) throw new HttpError(404,"school_association_not_found");
      res.setHeader("Cache-Control","no-store"); res.json({data:{ended:true,schoolId}});
    } catch(e){
      if(e.code==="42501") return sendError(res,next,new HttpError(403,"operator_admin_required"));
      sendError(res,next,e);
    }
  });

  // ---------- the group's people (owner only; SQL decides) ----------
  const people = "/api/private-school/operators/:operatorId";
  const ids = (req, ...keys) => { if (keys.some(k => !UUID.test(req.params[k]))) throw new HttpError(400, "invalid_id"); };
  const asOwner = (status, fn) => async (req, res, next) => {
    try {
      const data = await withUserTransaction(req.actor, c => fn(c, req));
      res.setHeader("Cache-Control", "no-store"); res.status(status).json({ data });
    } catch (e) { sendError(res, next, e.code === "42501" ? new HttpError(403, "operator_owner_required") : e); }
  };
  const one = async (c, sql, params) => (await c.query(sql, params)).rows[0].out;

  app.get(`${people}/people`, requireSession, limit, asOwner(200, (c, req) => {
    ids(req, "operatorId");
    return one(c, "SELECT eduos_ps_operator_people($1) AS out", [req.params.operatorId]);
  }));

  app.post(`${people}/invitations`, requireSession, requireCsrf, limit, asOwner(201, async (c, req) => {
    ids(req, "operatorId");
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const role = req.body?.role;
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !INVITE_ROLES.includes(role)) throw new HttpError(400, "invalid_invitation");
    const token = crypto.randomBytes(32).toString("base64url");
    const i = await one(c, "SELECT eduos_ps_operator_invite($1,$2,$3,$4) AS out", [req.params.operatorId, email, role, sha256(token)]);
    return { ...i, token, link: `/app/#/private-school-group-invite/${token}`, note: "Shown once. They accept it signed in with that email." };
  }));

  app.post(`${people}/invitations/:invitationId/revoke`, requireSession, requireCsrf, limit, asOwner(200, async (c, req) => {
    ids(req, "operatorId", "invitationId");
    if (!await one(c, "SELECT eduos_ps_operator_revoke_invitation($1,$2) AS out", [req.params.operatorId, req.params.invitationId])) throw new HttpError(404, "invitation_not_found");
    return { revoked: true };
  }));

  app.delete(`${people}/people/:membershipId`, requireSession, requireCsrf, limit, asOwner(200, async (c, req) => {
    ids(req, "operatorId", "membershipId");
    if (!await one(c, "SELECT eduos_ps_operator_remove_person($1,$2) AS out", [req.params.operatorId, req.params.membershipId])) throw new HttpError(404, "person_not_found");
    return { removed: true };
  }));

  app.post("/api/private-school/operator-invitations/accept", requireSession, requireCsrf, limit, async (req, res, next) => {
    try {
      const token = req.body?.token;
      if (typeof token !== "string" || !/^[A-Za-z0-9_-]{30,100}$/.test(token)) throw new HttpError(400, "invalid_token");
      if (!req.actor.verifiedEmail) throw new HttpError(403, "verified_email_required");
      const r = await withUserTransaction(req.actor, c => one(c, "SELECT eduos_ps_operator_accept($1,$2,$3) AS out", [req.actor.userId, req.actor.verifiedEmail, sha256(token)]));
      if (!r.ok) throw new HttpError(r.error === "already_a_member" ? 409 : 400, r.error);
      res.setHeader("Cache-Control", "no-store"); res.json({ data: r });
    } catch (e) { sendError(res, next, e); }
  });
}
