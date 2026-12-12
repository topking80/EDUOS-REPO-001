import { rateLimit } from "express-rate-limit";
import { validText } from "./association-membership-routes.js";
import { requireCsrf, requireSession } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { assignmentFor, insertQuizItem, lockQuizContent } from "./learning-routes.js";
import { studentWordsIn } from "./materials-routes.js";
import { requirePermission } from "./policy.js";
import { validKey } from "./quiz-scoring.js";
import { audit, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

const filters = ["subject", "grade_level", "standard_id"];
const statuses = ["draft", "approved", "retired"];
const keyFields = { mc: ["index"], short: ["accepted"], numeric: ["value", "tolerance"] };
const validFilters = body => (body.subject === undefined || validText(body.subject, 40))
  && (body.grade_level === undefined || validText(body.grade_level, 4))
  && (body.standard_id === undefined || validId(body.standard_id));

export function parseAssessmentBankInput(action, body = {}) {
  let valid;
  switch (action) {
    case "list":
      valid = keysOnly(body, [...filters, "status"]) && validFilters(body)
        && (body.status === undefined || statuses.includes(body.status));
      break;
    case "create": {
      valid = keysOnly(body, [...filters, "kind", "prompt", "choices", "points", "answer_key", "confirm_not_students"])
        && validFilters(body) && body.subject !== undefined && body.grade_level !== undefined
        && validText(body.prompt, 1000)
        && (body.confirm_not_students === undefined || typeof body.confirm_not_students === "boolean");
      if (!valid) break;
      const { kind, choices, points = 1, answer_key: key } = body;
      valid = typeof points === "number" && points >= 0.01 && points <= 100
        && ["mc", "short", "numeric"].includes(kind)
        && (kind === "mc" ? Array.isArray(choices) && choices.length >= 2 && choices.length <= 6
          && choices.every(choice => validText(choice, 200)) : choices === undefined)
        && keysOnly(key, keyFields[kind])
        && (kind !== "numeric" || typeof key.value === "number" || validText(key.value, 200))
        && validKey(kind, key, choices)
        && (kind !== "short" || key.accepted.every(answer => !answer.includes("\0") && answer.isWellFormed()));
      break;
    }
    case "retire":
      valid = keysOnly(body, ["retire_reason"]) && validText(body.retire_reason, 500);
      break;
    case "copy":
      valid = keysOnly(body, ["bank_item_id"]) && validId(body.bank_item_id);
      break;
    case "approve":
      valid = keysOnly(body, []);
      break;
  }
  if (!valid) throw new HttpError(400, "invalid_assessment_bank_input");
  return body;
}

const view = ({ points, ...item }) => ({
  ...Object.fromEntries(Object.entries(item).filter(([, value]) => value !== null)),
  points: Number(points)
});

export function registerAssessmentBankRoutes(app) {
  const readLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  const writeLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  const read = [requireSession, readLimiter];
  const write = [requireSession, requireCsrf, writeLimiter];

  const wrap = (action, handler, status = 200) => async (req, res, next) => {
    try {
      if (!req.actor.districtId) throw new HttpError(403, "forbidden");
      if (req.params.id !== undefined && !validId(req.params.id)) throw new HttpError(400, "invalid_id");
      const input = parseAssessmentBankInput(action, action === "list" ? { ...req.query } : req.body);
      const data = await withTenantTransaction(req.actor, async client => {
        const { allowed } = action === "approve" || action === "retire"
          ? await one(client, "SELECT eduos_state_standards_access(true) AS allowed")
          : await one(client, "SELECT eduos_assessment_bank_access($1) AS allowed", [action === "create"]);
        if (!allowed) throw new HttpError(403, "forbidden");
        const result = await handler(client, req, input);
        if (action === "list" || action === "copy") return result;
        await audit(client, req, action, "assessment_bank_item", result.id);
        return view(result);
      });
      return res.status(status).json({ data });
    } catch (error) {
      if (error.code === "23503") return res.status(404).json({ error: "assessment_bank_target_not_found" });
      if (error.code === "23514" || error.code === "23505") return res.status(409).json({ error: "assessment_bank_conflict" });
      return sendError(res, next, error);
    }
  };

  const path = "/api/assessment-bank/items";
  app.get(path, ...read, wrap("list", async (client, req, input) => {
    const items = await rows(client, `SELECT * FROM assessment_bank_items
      WHERE district_id = $1 AND status = $2 AND ($3::text IS NULL OR subject = $3)
        AND ($4::text IS NULL OR grade_level = $4) AND ($5::uuid IS NULL OR standard_id = $5)
      ORDER BY authored_at DESC, id LIMIT 100`,
    [req.actor.districtId, input.status ?? "approved", input.subject?.trim(), input.grade_level?.trim(), input.standard_id]);
    return items.map(view);
  }));

  app.post(path, ...write, wrap("create", async (client, req, input) => {
    const words = await studentWordsIn(client, req.actor.districtId, [input.prompt, ...(input.choices ?? [])].join("\n"));
    if (words.length && !input.confirm_not_students) throw new HttpError(409, "may_mention_students", { words });
    return one(client, `INSERT INTO assessment_bank_items
      (district_id, subject, grade_level, kind, prompt, choices, points, answer_key, standard_id, authored_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [req.actor.districtId, input.subject.trim(), input.grade_level.trim(), input.kind, input.prompt.trim(),
      input.choices, input.points ?? 1, JSON.stringify(input.answer_key), input.standard_id, req.actor.userId]);
  }, 201));

  const transition = action => wrap(action, async (client, req, input) => {
    const { id } = req.params;
    const item = await one(client, `SELECT status, authored_by, now() >= greatest(authored_at, approved_at) AS time_valid
      FROM assessment_bank_items WHERE id = $1 FOR UPDATE`, [id]);
    if (!item) throw new HttpError(404, "assessment_bank_item_not_found");
    if (action === "approve") {
      if (item.status !== "draft") throw new HttpError(409, "assessment_bank_item_not_draft");
      if (item.authored_by === req.actor.userId) throw new HttpError(403, "independent_approver_required");
    } else if (item.status === "retired") {
      throw new HttpError(409, "assessment_bank_item_already_retired");
    }
    if (!item.time_valid) throw new HttpError(409, "invalid_assessment_bank_time");
    return action === "approve"
      ? one(client, `UPDATE assessment_bank_items SET status = 'approved', approved_by = $2 WHERE id = $1 RETURNING *`,
        [id, req.actor.userId])
      : one(client, `UPDATE assessment_bank_items SET status = 'retired', retired_by = $2, retire_reason = $3
          WHERE id = $1 RETURNING *`, [id, req.actor.userId, input.retire_reason.trim()]);
  });

  app.post(`${path}/:id/approve`, ...write, transition("approve"));
  app.post(`${path}/:id/retire`, ...write, transition("retire"));

  app.post("/api/assignments/:id/quiz-items/from-bank", ...write, requirePermission("learning", "teach"),
    wrap("copy", async (client, req, input) => {
      const assignment = await assignmentFor(client, req.params.id);
      if (!assignment.can_manage) throw new HttpError(403, "not_your_assignment");
      if (assignment.kind !== "quiz") throw new HttpError(409, "assignment_not_quiz");
      await lockQuizContent(client, assignment.id, true);
      const { started } = await one(client, "SELECT eduos_quiz_has_attempts($1) AS started", [assignment.id]);
      if (started) throw new HttpError(409, "quiz_already_started");
      const item = await one(client, "SELECT * FROM assessment_bank_items WHERE id = $1 AND status = 'approved'", [input.bank_item_id]);
      if (!item) throw new HttpError(404, "assessment_bank_item_not_found");
      const { seq } = await one(client, "SELECT coalesce(max(seq), 0) + 1 AS seq FROM quiz_items WHERE assignment_id = $1", [assignment.id]);
      if (seq > 100) throw new HttpError(409, "quiz_full");
      const { districtId } = req.actor;
      const totals = await one(client, `UPDATE assignments SET points_possible = points_possible + $2
        WHERE id = $1 AND points_possible + $2 <= 1000 RETURNING points_possible`, [assignment.id, item.points]);
      if (!totals) throw new HttpError(409, "quiz_points_limit");
      if (item.standard_id) {
        await client.query(`INSERT INTO assignment_standards (assignment_id, standard_id, district_id)
          VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [assignment.id, item.standard_id, districtId]);
      }
      const { id } = await insertQuizItem(client, districtId, assignment.id, seq, {
        ...item, key: item.answer_key, standardId: item.standard_id
      }, item.id);
      await audit(client, req, "copy", "assessment_bank_item", item.id, id);
      return { id, assignment_id: assignment.id, bank_item_id: item.id, seq };
    }, 201));
}
