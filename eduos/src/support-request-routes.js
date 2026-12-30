// HD-02 and HD-04 (docs/HELP-DESK-ROADMAP.md): a requester's own support
// requests, and the staff queue that answers them. db/375 and db/380 hold the
// same rules. The school's leads work its queue; the district sees its own
// staff's requests and those a school escalates. Notices carry no request text.
//
//   GET  /api/support/requests              own, in this school context, unresolved first, paged
//   POST /api/support/requests              {category, impact, subject, description}
//   GET  /api/support/requests/:id          with its replies
//   POST /api/support/requests/:id/replies  {body}
//   POST /api/support/requests/:id/close
//   POST /api/support/requests/:id/reopen   within 14 days of being resolved
//   GET  /api/support/queue[?status=]       (staff)
//   GET  /api/support/queue/summary         counts by status and category
//   GET  /api/support/queue/:id             with replies and who can be assigned
//   POST /api/support/queue/:id             {status?, priority?, assigneeUserId?, escalate?, reason?}
//   POST /api/support/queue/:id/replies     {body}
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { enqueueNotifications, registerNotificationKind } from "./notify.js";
import { audit, rows, one, validId, trimmedText, keysOnly, HttpError, sendError } from "./role-app-util.js";
import { pageOf, pageSql, paged } from "./paging.js";

const CATEGORIES = ["account", "accessibility", "teaching", "family", "school_operations", "finance", "technical", "other"];
const IMPACTS = ["blocked", "degraded", "question"];
const CLOSED_ROLES = ["pupil", "volunteer", "chief_of_staff", "athletic_trainer"];
const STATUSES = ["new", "triaged", "assigned", "waiting_on_requester", "in_progress", "resolved", "closed"];
const PRIORITIES = ["low", "normal", "high", "urgent"];
const REFUSALS = ["invalid_transition", "invalid_assignee", "priority_required"];
const text = (v, max) => { const t = trimmedText(v, max); return t?.includes("\0") ? null : t; };
const COLUMNS = `id, reference, category, impact, subject, status, created_at AS "createdAt", updated_at AS "updatedAt"`;
const QUEUE_COLUMNS = `r.id, r.reference, r.category, r.impact, r.subject, r.status, r.priority, r.school_id AS "schoolId",
  r.escalated_at AS "escalatedAt", r.created_at AS "createdAt", r.updated_at AS "updatedAt", r.assignee_user_id AS "assigneeUserId", r.requester_user_id AS "requesterUserId",
  (SELECT display_name FROM users WHERE id=r.requester_user_id) AS "requesterName",
  (SELECT display_name FROM users WHERE id=r.assignee_user_id) AS "assigneeName"`;

registerNotificationKind("support");
const ATTENTION = "EduOS Help: a support request needs your attention";
const UPDATE = "EduOS Help: your support request has an update";

export function registerSupportRequestRoutes(app) {
  // Per account, after requireSession (test/limiter-order.test.js).
  const limit = rateLimit({ windowMs: 60000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `support:${req.actor?.userId}` });
  const adult = (req, res, next) => CLOSED_ROLES.includes(req.actor.membershipRole || req.actor.role)
    ? res.status(403).json({ error: "support_forbidden" }) : next();

  // Runs fn in the caller's tenant transaction. A bad :id never reaches the database.
  const handle = (status, fn) => async (req, res, next) => {
    if (req.params.id !== undefined && !validId(req.params.id)) return res.status(400).json({ error: "invalid_request_id" });
    try {
      const data = await withTenantTransaction(req.actor, c => fn(c, req));
      res.status(status).json(data?.envelope || { data });
    }
    catch (e) {
      if (e?.code === "23514" && REFUSALS.includes(e.message)) return res.status(409).json({ error: e.message });
      sendError(res, next, e);
    }
  };
  // Row security also lets staff read, so the requester routes say "own" themselves.
  const OWN = "requester_user_id=$2 AND school_id IS NOT DISTINCT FROM $3";
  const own = (a, id) => [id, a.userId, a.schoolId || null];
  const find = async (c, a, id) => {
    const found = await one(c, `SELECT ${COLUMNS}, description FROM support_requests WHERE id=$1 AND ${OWN}`, own(a, id));
    if (!found) throw new HttpError(404, "request_not_found");
    return found;
  };
  // Moves updatedAt (and the status), locking the row against a close in flight.
  const touch = async (c, a, id, status = "status") => {
    const done = await one(c, `UPDATE support_requests SET status=${status}, updated_at=clock_timestamp()
      WHERE id=$1 AND ${OWN} AND status<>'closed' RETURNING ${COLUMNS}`, own(a, id));
    if (!done) { await find(c, a, id); throw new HttpError(409, "request_closed"); }
    return done;
  };
  // The caller has locked the request, so the count holds.
  const addReply = async (c, req, body) => {
    const n = await one(c, "SELECT count(*)::int AS n FROM support_request_replies WHERE request_id=$1", [req.params.id]);
    if (n.n >= 200) throw new HttpError(409, "too_many_replies");
    const made = await one(c, `INSERT INTO support_request_replies(district_id,request_id,author_user_id,body)
      VALUES($1,$2,$3,$4) RETURNING id, body, true AS mine, created_at AS "createdAt"`, [req.actor.districtId, req.params.id, req.actor.userId, body]);
    await audit(c, req, "reply", "support_request", req.params.id);
    return made;
  };
  const replies = (c, id, userId) => rows(c, `SELECT p.id, p.body, p.author_user_id=$2 AS mine, p.created_at AS "createdAt",
    (SELECT display_name FROM users WHERE id=p.author_user_id) AS "authorName" FROM support_request_replies p WHERE p.request_id=$1 ORDER BY p.created_at`, [id, userId]);
  // Each route is registered with its path spelled out, so test/flutter-api-links.test.js sees it.
  const reply = (lock, tell) => (req, res, next) => {
    const body = text(req.body?.body, 4000);
    if (!keysOnly(req.body, ["body"]) || !body) return res.status(400).json({ error: "invalid_reply" });
    return handle(201, async c => { const r = await lock(c, req); const made = await addReply(c, req, body); await tell(c, req, r); return made; })(req, res, next);
  };

  // Who can work a request: the school's leads, and the district for its own or an escalated one.
  const workers = (c, districtId, schoolId, escalated) => rows(c, `SELECT DISTINCT u.id AS "userId", u.display_name AS name
    FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.district_id=$1 AND m.status='active'
      AND ((m.school_id=$2 AND m.role IN ('principal','vice_principal')) OR (($2::uuid IS NULL OR $3) AND m.role IN ('superintendent','it_admin')))
    ORDER BY u.display_name`, [districtId, schoolId, escalated]);
  const notify = (c, a, schoolId, id, to, title) => enqueueNotifications(c, { districtId: a.districtId, schoolId,
    recipients: to.filter(u => u !== a.userId), kind: "support", title, refType: "support_request", refId: id });
  // The assignee if they can still work it, else everyone who can.
  const notifyStaff = async (c, a, id) => {
    const r = await one(c, "SELECT school_id, escalated_at, assignee_user_id FROM support_requests WHERE id=$1", [id]);
    const all = (await workers(c, a.districtId, r.school_id, Boolean(r.escalated_at))).map(w => w.userId);
    await notify(c, a, r.school_id, id, all.includes(r.assignee_user_id) ? [r.assignee_user_id] : all, ATTENTION);
  };

  const staff = (req, res, next) => ["superintendent", "it_admin"].includes(req.actor.role) || (req.actor.role === "principal" && req.actor.schoolId)
    ? next() : res.status(403).json({ error: "support_queue_forbidden" });
  // Row security limits this to the caller's queue; FOR UPDATE holds it for the change.
  const queued = async (c, id, lock = "") => {
    const found = await one(c, `SELECT ${QUEUE_COLUMNS}, r.description FROM support_requests r WHERE r.id=$1 ${lock}`, [id]);
    if (!found) throw new HttpError(404, "request_not_found");
    return found;
  };
  const open = async (c, id) => {
    const found = await queued(c, id, "FOR UPDATE");
    if (found.status === "closed") throw new HttpError(409, "request_closed");
    return found;
  };

  // Unresolved first, so an old open request is never behind newer finished ones.
  app.get("/api/support/requests", requireSession, limit, adult, handle(200, async (c, req) => {
    const page = pageOf(req, { defaultLimit: 100 });
    const found = await rows(c, `SELECT ${COLUMNS} FROM support_requests WHERE requester_user_id=$1 AND school_id IS NOT DISTINCT FROM $2
        ORDER BY status IN ('resolved','closed'), created_at DESC, id ${pageSql(page)}`, [req.actor.userId, req.actor.schoolId || null]);
    return { envelope: paged(found, page) };
  }));

  app.post("/api/support/requests", requireSession, limit, requireCsrf, adult, (req, res, next) => {
    const b = req.body, subject = text(b?.subject, 120), description = text(b?.description, 4000);
    if (!keysOnly(b, ["category", "impact", "subject", "description"]) || !CATEGORIES.includes(b.category) || !IMPACTS.includes(b.impact) || !subject || !description)
      return res.status(400).json({ error: "invalid_support_request" });
    return handle(201, async c => {
      const a = req.actor;
      const made = await one(c, `INSERT INTO support_requests(district_id,school_id,requester_user_id,category,impact,subject,description)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING ${COLUMNS}`, [a.districtId, a.schoolId || null, a.userId, b.category, b.impact, subject, description]);
      await audit(c, req, "create", "support_request", made.id);
      await notifyStaff(c, a, made.id);
      return made;
    })(req, res, next);
  });

  app.get("/api/support/requests/:id", requireSession, limit, adult, handle(200, async (c, req) => {
    const found = await find(c, req.actor, req.params.id);
    // A requester is told who replied only as "me" or "support".
    const list = await replies(c, found.id, req.actor.userId);
    return { ...found, replies: list.map(({ authorName, ...r }) => r) };
  }));

  // Answering a question puts the request back in progress.
  app.post("/api/support/requests/:id/replies", requireSession, limit, requireCsrf, adult, reply((c, req) =>
    touch(c, req.actor, req.params.id, "CASE WHEN status='waiting_on_requester' THEN 'in_progress' ELSE status END"),
    (c, req) => notifyStaff(c, req.actor, req.params.id)));

  app.post("/api/support/requests/:id/close", requireSession, limit, requireCsrf, adult, handle(200, async (c, req) => {
    const closed = await touch(c, req.actor, req.params.id, "'closed'");
    await audit(c, req, "close", "support_request", closed.id);
    return closed;
  }));

  app.post("/api/support/requests/:id/reopen", requireSession, limit, requireCsrf, adult, handle(200, async (c, req) => {
    if ((await find(c, req.actor, req.params.id)).status !== "resolved") throw new HttpError(409, "not_resolved");
    const reopened = await touch(c, req.actor, req.params.id, "'in_progress'");
    await audit(c, req, "reopen", "support_request", reopened.id);
    await notifyStaff(c, req.actor, reopened.id);
    return reopened;
  }));

  app.get("/api/support/queue", requireSession, limit, staff, (req, res, next) => {
    const status = req.query.status ?? null;
    if (status !== null && !STATUSES.includes(status)) return res.status(400).json({ error: "invalid_status" });
    return handle(200, async c => {
      // Oldest open first, 200 a page.
      const page = pageOf(req, { defaultLimit: 200 });
      const found = paged(await rows(c, `SELECT ${QUEUE_COLUMNS} FROM support_requests r WHERE $1::text IS NULL OR r.status=$1
        ORDER BY r.status IN ('resolved','closed'), r.created_at, r.id ${pageSql(page)}`, [status]), page);
      await audit(c, req, "read", "support_queue", null, `count=${found.data.length}`);
      return { envelope: found };
    })(req, res, next);
  });

  // Before /:id, which would otherwise take "summary" for an id.
  app.get("/api/support/queue/summary", requireSession, limit, staff, handle(200, async (c, req) => {
    const counts = await rows(c, "SELECT status, category, count(*)::int AS count FROM support_requests GROUP BY status, category ORDER BY status, category");
    await audit(c, req, "read", "support_queue", null, "summary");
    return counts;
  }));

  app.get("/api/support/queue/:id", requireSession, limit, staff, handle(200, async (c, req) => {
    const found = await queued(c, req.params.id);
    const assignees = await workers(c, req.actor.districtId, found.schoolId, Boolean(found.escalatedAt));
    await audit(c, req, "read", "support_queue", found.id);
    return { ...found, assignees, replies: await replies(c, found.id, req.actor.userId) };
  }));

  app.post("/api/support/queue/:id", requireSession, limit, requireCsrf, staff, (req, res, next) => {
    const b = req.body, reason = b?.reason === undefined ? null : text(b.reason, 4000);
    const valid = keysOnly(b, ["status", "priority", "assigneeUserId", "escalate", "reason"])
      && (b.status === undefined || (STATUSES.includes(b.status) && b.status !== "new"))
      && (b.priority === undefined || PRIORITIES.includes(b.priority))
      && (b.assigneeUserId === undefined || validId(b.assigneeUserId))
      && (b.escalate === undefined || b.escalate === true)
      && (b.reason === undefined || reason)
      && ["status", "priority", "assigneeUserId", "escalate"].some(k => b[k] !== undefined);
    if (!valid) return res.status(400).json({ error: "invalid_support_change" });
    if (b.escalate && req.actor.role !== "principal") return res.status(403).json({ error: "escalate_forbidden" });
    return handle(200, async c => {
      const before = await open(c, req.params.id);
      const reopening = before.status === "resolved" && b.status === "in_progress";
      if (reopening && !reason) throw new HttpError(400, "reason_required");
      await c.query(`UPDATE support_requests SET status=coalesce($2,status), priority=coalesce($3,priority), assignee_user_id=coalesce($4,assignee_user_id),
        escalated_at=CASE WHEN $5 THEN coalesce(escalated_at,clock_timestamp()) ELSE escalated_at END, updated_at=clock_timestamp() WHERE id=$1`,
        [before.id, b.status ?? null, b.priority ?? null, b.assigneeUserId ?? null, b.escalate === true]);
      if (reopening) await addReply(c, req, reason);
      await audit(c, req, "update", "support_request", before.id, ["status", "priority", "escalate"].filter(k => b[k] !== undefined).map(k => `${k}=${b[k]}`).join(" "));
      const after = await queued(c, before.id);
      const tell = (to, title) => notify(c, req.actor, after.schoolId, after.id, to, title);
      // Triage and hand-offs between staff don't concern the requester.
      if (before.status !== after.status && (reopening || ["waiting_on_requester", "resolved", "closed"].includes(after.status))) await tell([after.requesterUserId], UPDATE);
      if (after.assigneeUserId && after.assigneeUserId !== before.assigneeUserId) await tell([after.assigneeUserId], ATTENTION);
      if (after.escalatedAt && !before.escalatedAt) await tell((await workers(c, req.actor.districtId, null, false)).map(w => w.userId), ATTENTION);
      return after;
    })(req, res, next);
  });

  app.post("/api/support/queue/:id/replies", requireSession, limit, requireCsrf, staff, reply(async (c, req) => {
    const found = await open(c, req.params.id);
    await c.query("UPDATE support_requests SET updated_at=clock_timestamp() WHERE id=$1", [req.params.id]);
    return found;
  }, (c, req, r) => notify(c, req.actor, r.schoolId, r.id, [r.requesterUserId], UPDATE)));
}
