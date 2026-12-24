// HSP-10 slice 1 (db/329, docs/HSP-10-PRIVATE-SCHOOL-EMPLOYEES-REQUIREMENTS.md): private-school employee records.
//
//   GET  /api/private-school/employees                      administrator or HR representative: the school's staff
//   GET  /api/private-school/employees/me                   your own record
//   GET  /api/private-school/employees/expiring?days=60     credentials that expire soon or have expired
//   GET  /api/private-school/employees/:membershipId        one record (a manager, or the person themself); another person's is audited
//   POST /api/private-school/employees/:membershipId/credentials {kind, issuer?, reference?, issuedOn?, expiresOn?}
//        a manager records an approved credential; a person submits their own for approval
//   POST /api/private-school/employees/credentials/:id/decision {decision: approve|reject}   a manager other than the submitter
//   POST /api/private-school/employees/:membershipId/contracts {kind, startsOn, endsOn?, signedOn?}   a manager
//   POST /api/private-school/employees/:membershipId/steps {phase, step}                            a manager
//   PUT  /api/private-school/employees/:membershipId/hr {on}                                        the school administrator
//   GET  /api/private-school/notices                        your own in-app notices (db/397), newest first, at most 100
//   POST /api/private-school/notices/:id/read               mark one of your own read
//
// Nothing is deleted. No pay, tax or immigration data, no document, no background-check result (only that one is on file).
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { rows, one, validId, cleanText, keysOnly, HttpError, sendError } from "./role-app-util.js";
import { school, psAudit } from "./private-school-routes.js";
import { isCalendarDate } from "./csv.js";

export const CREDENTIAL_KINDS = ["teaching_license", "first_aid", "cpr", "background_check_on_file", "child_safety_training"];
export const CONTRACT_KINDS = ["employment", "fixed_term", "contractor", "volunteer"];
export const STEPS = { onboarding: ["contract_signed", "credentials_on_file", "background_check_on_file", "handbook_acknowledged", "equipment_issued"],
  offboarding: ["access_removed", "equipment_returned", "exit_conversation_held"] };
const date = v => typeof v === "string" && isCalendarDate(v);
const optDate = v => v === undefined || v === null || date(v);

const isManager = async c => (await one(c, "SELECT eduos_ps_employee_manager() AS m")).m;
// Database refusals become plain answers; a repeated record is a 409, not a second row.
const guard = async fn => {
  try { return await fn(); } catch (e) {
    if (e.code === "23505") throw new HttpError(409, "already_recorded");
    if (e.code === "23514") throw new HttpError(400, "invalid_employee_record");
    if (e.code === "23503") throw new HttpError(404, "not_found");
    throw e;
  }
};

async function recordOf(c, membershipId) {
  const [credentials, contracts, steps] = await Promise.all([
    rows(c, `SELECT id, kind, issuer, reference, issued_on, expires_on, status, decided_at FROM ps_employee_credentials WHERE membership_id=$1 ORDER BY kind, expires_on NULLS LAST, id`, [membershipId]),
    rows(c, `SELECT id, kind, starts_on, ends_on, signed_on FROM ps_employee_contracts WHERE membership_id=$1 ORDER BY starts_on DESC, id`, [membershipId]),
    rows(c, `SELECT phase, step, done_at FROM ps_employee_steps WHERE membership_id=$1 ORDER BY phase, done_at, step`, [membershipId])]);
  return {
    credentials: credentials.map(r => ({ id: r.id, kind: r.kind, issuer: r.issuer, reference: r.reference, issuedOn: r.issued_on, expiresOn: r.expires_on, status: r.status, decidedAt: r.decided_at })),
    contracts: contracts.map(r => ({ id: r.id, kind: r.kind, startsOn: r.starts_on, endsOn: r.ends_on, signedOn: r.signed_on })),
    steps: steps.map(r => ({ phase: r.phase, step: r.step, doneAt: r.done_at }))
  };
}

export function registerPrivateSchoolEmployeeRoutes(app) {
  // Runs after requireSession so each person has their own bucket.
  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `pse:${req.actor?.userId}` });
  const E = "/api/private-school/employees";
  const manager = async c => { if (!(await isManager(c))) throw new HttpError(403, "not_allowed"); };
  const staffMember = async (c, id) => {
    const m = await one(c, "SELECT membership_id FROM eduos_ps_employees() WHERE membership_id=$1", [id]);
    if (!m) throw new HttpError(404, "not_found");
  };

  app.get(E, requireSession, limiter, school(async c => {
    await manager(c);
    return (await rows(c, "SELECT * FROM eduos_ps_employees()")).map(r => ({ membershipId: r.membership_id, name: r.name, role: r.role, hrRepresentative: r.hr_representative, status: r.status, campusId: r.campus_id }));
  }));

  app.get(`${E}/me`, requireSession, limiter, school(async (c, req) => recordOf(c, req.actor.privateSchoolMembershipId)));

  app.get(`${E}/expiring`, requireSession, limiter, school(async (c, req) => {
    await manager(c);
    const days = req.query.days === undefined ? 60 : Number(req.query.days);
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new HttpError(400, "invalid_days");
    const list = await rows(c, `SELECT x.id, x.membership_id, x.kind, x.expires_on, (x.expires_on < $2::date) AS expired
        FROM ps_employee_credentials x WHERE x.status = 'approved' AND x.expires_on IS NOT NULL AND x.expires_on <= $2::date + $1::int
        ORDER BY x.expires_on, x.id LIMIT 500`, [days, req.today]);
    return list.map(r => ({ id: r.id, membershipId: r.membership_id, kind: r.kind, expiresOn: r.expires_on, expired: r.expired }));
  }));

  app.get(`${E}/:membershipId`, requireSession, limiter, school(async (c, req) => {
    const id = req.params.membershipId;
    if (!validId(id)) throw new HttpError(400, "invalid_id");
    if (id !== req.actor.privateSchoolMembershipId) {
      await manager(c); await staffMember(c, id);
      await psAudit(c, req, "read", "employee_record", id, null);
    }
    return recordOf(c, id);
  }));

  app.post(`${E}/:membershipId/credentials`, requireSession, limiter, requireCsrf, school(async (c, req) => {
    const id = req.params.membershipId, b = req.body || {};
    if (!validId(id) || !keysOnly(b, ["kind", "issuer", "reference", "issuedOn", "expiresOn"]) || !CREDENTIAL_KINDS.includes(b.kind)
      || (b.issuer != null && !cleanText(b.issuer, 120, 2)) || (b.reference != null && !cleanText(b.reference, 40)) || !optDate(b.issuedOn) || !optDate(b.expiresOn))
      throw new HttpError(400, "invalid_credential", { kinds: CREDENTIAL_KINDS });
    const mgr = await isManager(c), own = id === req.actor.privateSchoolMembershipId;
    if (!mgr && !own) throw new HttpError(403, "not_allowed");
    if (mgr) await staffMember(c, id);
    // assumed: a manager's record is approved at once, even for themself; an employee's own is submitted for a manager to decide.
    const status = mgr ? "approved" : "submitted";
    const r = await guard(() => one(c, `INSERT INTO ps_employee_credentials(school_id, membership_id, kind, issuer, reference, issued_on, expires_on, status, submitted_by, decided_by, decided_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id, status`,
      [req.actor.privateSchoolId, id, b.kind, b.issuer?.trim() ?? null, b.reference?.trim() ?? null, b.issuedOn ?? null, b.expiresOn ?? null, status, req.actor.userId, mgr ? req.actor.userId : null, mgr ? new Date() : null]));
    await psAudit(c, req, mgr ? "record" : "submit", "employee_credential", r.id, b.kind);
    return { id: r.id, status: r.status };
  }, 201));

  app.post(`${E}/credentials/:id/decision`, requireSession, limiter, requireCsrf, school(async (c, req) => {
    const decision = req.body?.decision;
    if (!validId(req.params.id) || !keysOnly(req.body, ["decision"]) || !["approve", "reject"].includes(decision)) throw new HttpError(400, "invalid_decision");
    await manager(c);
    const status = decision === "approve" ? "approved" : "rejected";
    const r = await one(c, "UPDATE ps_employee_credentials SET status=$2, decided_by=$3, decided_at=now() WHERE id=$1 AND status='submitted' RETURNING id", [req.params.id, status, req.actor.userId]);
    if (!r) throw new HttpError(404, "no_submitted_credential");
    await psAudit(c, req, decision, "employee_credential", r.id, null);
    return { id: r.id, status };
  }));

  app.post(`${E}/:membershipId/contracts`, requireSession, limiter, requireCsrf, school(async (c, req) => {
    const id = req.params.membershipId, b = req.body || {};
    if (!validId(id) || !keysOnly(b, ["kind", "startsOn", "endsOn", "signedOn"]) || !CONTRACT_KINDS.includes(b.kind) || !date(b.startsOn) || !optDate(b.endsOn) || !optDate(b.signedOn))
      throw new HttpError(400, "invalid_contract", { kinds: CONTRACT_KINDS });
    await manager(c); await staffMember(c, id);
    const r = await guard(() => one(c, `INSERT INTO ps_employee_contracts(school_id, membership_id, kind, starts_on, ends_on, signed_on, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [req.actor.privateSchoolId, id, b.kind, b.startsOn, b.endsOn ?? null, b.signedOn ?? null, req.actor.userId]));
    await psAudit(c, req, "record", "employee_contract", r.id, b.kind);
    return { id: r.id };
  }, 201));

  app.post(`${E}/:membershipId/steps`, requireSession, limiter, requireCsrf, school(async (c, req) => {
    const id = req.params.membershipId, b = req.body || {};
    if (!validId(id) || !keysOnly(b, ["phase", "step"]) || !STEPS[b.phase]?.includes(b.step)) throw new HttpError(400, "invalid_step", { steps: STEPS });
    await manager(c); await staffMember(c, id);
    const r = await guard(() => one(c, `INSERT INTO ps_employee_steps(school_id, membership_id, phase, step, done_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [req.actor.privateSchoolId, id, b.phase, b.step, req.actor.userId]));
    await psAudit(c, req, "complete", "employee_step", r.id, `${b.phase}:${b.step}`);
    return { id: r.id };
  }, 201));

  app.put(`${E}/:membershipId/hr`, requireSession, limiter, requireCsrf, school(async (c, req) => {
    const id = req.params.membershipId;
    if (!validId(id) || !keysOnly(req.body, ["on"]) || typeof req.body.on !== "boolean") throw new HttpError(400, "invalid_hr");
    if (req.actor.privateSchoolRole !== "school_admin") throw new HttpError(403, "not_allowed");
    const r = await guard(() => one(c, "UPDATE private_school_memberships SET hr_representative=$2 WHERE id=$1 AND school_id=$3 AND status='active' RETURNING id", [id, req.body.on, req.actor.privateSchoolId]));
    if (!r) throw new HttpError(404, "not_found");
    await psAudit(c, req, req.body.on ? "name" : "remove", "hr_representative", id, null);
    return { membershipId: id, hrRepresentative: req.body.on };
  }));

  // HSP-10 reminders (db/397): row security returns only the notices addressed to this session's membership.
  const N = "/api/private-school/notices";
  const noticeOut = r => ({ id: r.id, title: r.title, body: r.body, refType: r.ref_type, refId: r.ref_id, createdAt: r.created_at, readAt: r.read_at });
  app.get(N, requireSession, limiter, school(async c =>
    (await rows(c, "SELECT id, title, body, ref_type, ref_id, created_at, read_at FROM ps_notices ORDER BY created_at DESC, id LIMIT 100")).map(noticeOut)));

  const checkNotice = (req, res, next) => validId(req.params.id) && (req.body === undefined || keysOnly(req.body, [])) ? next() : sendError(res, next, new HttpError(400, "invalid_id"));
  app.post(`${N}/:id/read`, requireSession, limiter, requireCsrf, checkNotice, school(async (c, req) => {
    const r = await one(c, "UPDATE ps_notices SET read_at = coalesce(read_at, now()) WHERE id=$1 RETURNING id, title, body, ref_type, ref_id, created_at, read_at", [req.params.id]);
    if (!r) throw new HttpError(404, "not_found");
    await psAudit(c, req, "read", "ps_notice", r.id, null);
    return noticeOut(r);
  }));
}
