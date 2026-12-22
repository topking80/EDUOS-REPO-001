import rateLimit from "express-rate-limit";
import { requireCsrf, requireSession } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { one, validId, keysOnly, sendError, HttpError } from "./role-app-util.js";
import { notifyCoxCommand } from "./cox-reminders.js";

const BASE = "/api/classroom-exchange";
const FIELDS = ["title", "category", "condition", "ownership", "quantity", "authorized", "networkKind"];
const LOT_ACTIONS = new Set(["edit", "submit", "approve", "reject", "withdraw", "request"]);
const CLAIM_ACTIONS = new Set(["reserve", "cancel", "acknowledge"]);
const ROLES = new Set(["teacher", "principal", "superintendent"]);
const permitted = (req, res, next) => req.actor.tenantKind === "district" && ROLES.has(req.actor.membershipRole)
  ? next() : res.status(403).json({ error: "exchange_forbidden" });
const validLot = lot => keysOnly(lot, FIELDS) && typeof lot.title === "string"
  && lot.title.trim().length >= 3 && lot.title.trim().length <= 100
  && ["books", "supplies", "furniture"].includes(lot.category)
  && ["new", "good", "fair"].includes(lot.condition)
  && ["school", "teacher"].includes(lot.ownership)
  && (lot.networkKind == null || ["reading_books", "reference_books", "paper", "art_supplies", "math_manipulatives", "classroom_supplies", "desks", "chairs", "shelving"].includes(lot.networkKind))
  && Number.isInteger(lot.quantity) && lot.quantity >= 1 && lot.quantity <= 500 && lot.authorized === true;

export function registerClassroomExchangeRoutes(app) {
  const limit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => `classroom-exchange:${req.actor.userId}` });
  const run = (fn, status = 200) => async (req, res, next) => {
    try {
      const data = await withTenantTransaction(req.actor, c => fn(c, req));
      res.setHeader("Cache-Control", "no-store");
      res.status(status).json({ data });
    } catch (e) {
      const refusal = {
        "42501": [403, "exchange_forbidden"], P0002: [404, "exchange_not_found"],
        "23514": [400, "invalid_exchange_input"], "55000": [409, "exchange_action_unavailable"]
      }[e.code];
      if (refusal) return res.status(refusal[0]).json({ error: refusal[1] });
      sendError(res, next, e);
    }
  };

  app.get(BASE, requireSession, permitted, limit, run(async c => (await one(c, "SELECT eduos_cox_dashboard() AS data")).data));
  app.put(BASE + "/schools/:id", requireSession, permitted, limit, requireCsrf, run(async (c, req) => {
    if (req.actor.membershipRole !== "superintendent") {
      throw new HttpError(403, "exchange_forbidden");
    }
    if (!validId(req.params.id) || !keysOnly(req.body, ["enabled", "networkEnabled"]) || typeof req.body.enabled !== "boolean" ||
      (req.body.networkEnabled !== undefined && typeof req.body.networkEnabled !== "boolean") ||
      (req.body.networkEnabled === true && !req.body.enabled)) {
      throw new HttpError(400, "invalid_exchange_input");
    }
    const { id } = await one(c, "SELECT eduos_cox_set_school($1,$2,$3) AS id", [req.params.id, req.body.enabled, req.body.networkEnabled ?? false]);
    return { id };
  }));

  const command = (fixedAction, allowed) => async (req, res, next) => {
    const target = req.params.id ?? null, action = fixedAction ?? req.params.action;
    const { commandId, lot } = req.body ?? {};
    const detail = action === "create" || action === "edit";
    if ((allowed && !allowed.has(action)) || (target !== null && !validId(target)) || !validId(commandId) ||
      !keysOnly(req.body, detail ? ["commandId", "lot"] : ["commandId"]) ||
      (detail && !validLot(lot))) return res.status(400).json({ error: "invalid_exchange_input" });
    return run(async c => {
      const { id } = await one(c, "SELECT eduos_cox_command($1,$2,$3,$4) AS id", [action, target, commandId, detail ? JSON.stringify(lot) : null]);
      await notifyCoxCommand(c, req.actor, commandId);
      return { id };
    }, action === "create" || action === "request" ? 201 : 200)(req, res, next);
  };

  app.post(BASE + "/pickup-reviews/:id", requireSession, permitted, limit, requireCsrf, run(async (c, req) => {
    if (req.actor.membershipRole !== "superintendent") throw new HttpError(403, "exchange_forbidden");
    const { commandId, decision } = req.body ?? {};
    if (!validId(req.params.id) || !validId(commandId) || !keysOnly(req.body, ["commandId","decision"]) ||
      !["contact_schools","disputed","awaiting_evidence"].includes(decision)) {
      throw new HttpError(400, "invalid_exchange_input");
    }
    const { id } = await one(c, "SELECT eduos_cox_review_pickup($1,$2,$3) AS id", [req.params.id,commandId,decision]);
    await notifyCoxCommand(c, req.actor, commandId);
    return { id };
  }));

  app.post(BASE + "/pickup-reviews/:id/resolve", requireSession, permitted, limit, requireCsrf, run(async (c, req) => {
    if (req.actor.membershipRole !== "superintendent") throw new HttpError(403, "exchange_forbidden");
    const { commandId, resolution } = req.body ?? {};
    if (!validId(req.params.id) || !validId(commandId) || !keysOnly(req.body, ["commandId","resolution"]) ||
      !["release_lot", "withdraw_lot"].includes(resolution)) {
      throw new HttpError(400, "invalid_exchange_input");
    }
    const { id } = await one(c, "SELECT eduos_cox_resolve_pickup($1,$2,$3) AS id", [req.params.id,commandId,resolution]);
    await notifyCoxCommand(c, req.actor, commandId);
    return { id };
  }));

  app.post(BASE + "/lots", requireSession, permitted, limit, requireCsrf, command("create"));
  app.post(BASE + "/lots/:id/:action", requireSession, permitted, limit, requireCsrf, command(null, LOT_ACTIONS));
  app.post(BASE + "/claims/:id/:action", requireSession, permitted, limit, requireCsrf, command(null, CLAIM_ACTIONS));
}
