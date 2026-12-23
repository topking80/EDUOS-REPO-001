// HD-02 (docs/HELP-DESK-ROADMAP.md): a requester's own support requests. db/375
// holds the same rules. Support staff can't read them until the HD-04 queue.
//
//   GET  /api/support/requests              own, in this school context, newest first
//   POST /api/support/requests              {category, impact, subject, description}
//   GET  /api/support/requests/:id          with its replies
//   POST /api/support/requests/:id/replies  {body}
//   POST /api/support/requests/:id/close
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, trimmedText, keysOnly, HttpError, sendError } from "./role-app-util.js";

const CATEGORIES = ["account", "accessibility", "teaching", "family", "school_operations", "finance", "technical", "other"];
const IMPACTS = ["blocked", "degraded", "question"];
const CLOSED_ROLES = ["pupil", "volunteer", "chief_of_staff", "athletic_trainer"];
const text = (v, max) => { const t = trimmedText(v, max); return t?.includes("\0") ? null : t; };
const COLUMNS = `id, reference, category, impact, subject, status, created_at AS "createdAt", updated_at AS "updatedAt"`;

export function registerSupportRequestRoutes(app) {
  // Per account, after requireSession (test/limiter-order.test.js).
  const limit = rateLimit({ windowMs: 60000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `support:${req.actor?.userId}` });
  const adult = (req, res, next) => CLOSED_ROLES.includes(req.actor.membershipRole || req.actor.role)
    ? res.status(403).json({ error: "support_forbidden" }) : next();

  // Runs fn in the caller's tenant transaction. A bad :id never reaches the database.
  const handle = (status, fn) => async (req, res, next) => {
    if (req.params.id !== undefined && !validId(req.params.id)) return res.status(400).json({ error: "invalid_request_id" });
    try { res.status(status).json({ data: await withTenantTransaction(req.actor, c => fn(c, req)) }); }
    catch (e) { sendError(res, next, e); }
  };
  // RLS returns only the caller's own, so anyone else's is simply not found.
  const find = async (c, id) => {
    const found = await one(c, `SELECT ${COLUMNS}, description FROM support_requests WHERE id=$1`, [id]);
    if (!found) throw new HttpError(404, "request_not_found");
    return found;
  };
  // Moves updatedAt (and the status, when closing), locking the row against a close in flight.
  const touch = async (c, id, status = null) => {
    const done = await one(c, `UPDATE support_requests SET status=coalesce($2,status), updated_at=clock_timestamp()
      WHERE id=$1 AND status<>'closed' RETURNING ${COLUMNS}`, [id, status]);
    if (!done) { await find(c, id); throw new HttpError(409, "request_closed"); }
    return done;
  };

  app.get("/api/support/requests", requireSession, limit, adult, handle(200, c =>
    // shortcut: newest 100 only; add paging when someone has more.
    rows(c, `SELECT ${COLUMNS} FROM support_requests ORDER BY created_at DESC LIMIT 100`)));

  app.post("/api/support/requests", requireSession, limit, requireCsrf, adult, (req, res, next) => {
    const b = req.body, subject = text(b?.subject, 120), description = text(b?.description, 4000);
    if (!keysOnly(b, ["category", "impact", "subject", "description"]) || !CATEGORIES.includes(b.category) || !IMPACTS.includes(b.impact) || !subject || !description)
      return res.status(400).json({ error: "invalid_support_request" });
    return handle(201, async c => {
      const a = req.actor;
      const made = await one(c, `INSERT INTO support_requests(district_id,school_id,requester_user_id,category,impact,subject,description)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING ${COLUMNS}`, [a.districtId, a.schoolId || null, a.userId, b.category, b.impact, subject, description]);
      await audit(c, req, "create", "support_request", made.id);
      return made;
    })(req, res, next);
  });

  app.get("/api/support/requests/:id", requireSession, limit, adult, handle(200, async (c, req) => {
    const found = await find(c, req.params.id);
    const replies = await rows(c, `SELECT id, body, author_user_id=$2 AS mine, created_at AS "createdAt"
      FROM support_request_replies WHERE request_id=$1 ORDER BY created_at`, [found.id, req.actor.userId]);
    return { ...found, replies };
  }));

  app.post("/api/support/requests/:id/replies", requireSession, limit, requireCsrf, adult, (req, res, next) => {
    const body = text(req.body?.body, 4000);
    if (!keysOnly(req.body, ["body"]) || !body) return res.status(400).json({ error: "invalid_reply" });
    return handle(201, async c => {
      await touch(c, req.params.id);
      const n = await one(c, "SELECT count(*)::int AS n FROM support_request_replies WHERE request_id=$1", [req.params.id]);
      if (n.n >= 200) throw new HttpError(409, "too_many_replies");
      const made = await one(c, `INSERT INTO support_request_replies(district_id,request_id,author_user_id,body)
        VALUES($1,$2,$3,$4) RETURNING id, body, true AS mine, created_at AS "createdAt"`, [req.actor.districtId, req.params.id, req.actor.userId, body]);
      await audit(c, req, "reply", "support_request", req.params.id);
      return made;
    })(req, res, next);
  });

  app.post("/api/support/requests/:id/close", requireSession, limit, requireCsrf, adult, handle(200, async (c, req) => {
    const closed = await touch(c, req.params.id, "closed");
    await audit(c, req, "close", "support_request", closed.id);
    return closed;
  }));
}
