import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { validDate, validText } from "./association-membership-routes.js";
import { audit, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

const books = "/api/athletics/rulebooks";
const modifications = "/api/athletics/rule-modifications";
const bookKeys = ["activityId", "associationRef", "seasonLabel", "effectiveFrom", "effectiveTo",
  "title", "editionLabel", "publisherUrl"];
// Rulebooks use ATH-08's district superintendent authority for district records.
const superintendent = actor => actor.role === "superintendent" && !actor.schoolId;

const publisherPattern = /^https:\/\/(?:[A-Za-z0-9.-]+|\[[A-Fa-f0-9:.]+\])(?::\d{1,5})?(?:[/?#][^\s\p{Cc}\\]*)?$/u;
const validPublisherUrl = url => validText(url, 2048) && publisherPattern.test(url) && URL.canParse(url);

export function parseRulebook(body) {
  if (!keysOnly(body, bookKeys) || !validId(body.activityId) || typeof body.associationRef !== "string"
      || !/^[a-z0-9][a-z0-9-]{1,79}$/.test(body.associationRef)
      || !validText(body.seasonLabel, 100) || !validText(body.title, 200) || !validText(body.editionLabel, 100)
      || !validDate(body.effectiveFrom) || !validDate(body.effectiveTo) || body.effectiveTo < body.effectiveFrom
      || (body.publisherUrl != null && !validPublisherUrl(body.publisherUrl))) {
    throw new HttpError(400, "invalid_rulebook");
  }
  const { publisherUrl, ...book } = body;
  return { ...book, activityId: book.activityId.toLowerCase(), seasonLabel: book.seasonLabel.trim(),
    title: book.title.trim(), editionLabel: book.editionLabel.trim(), ...(publisherUrl == null ? {} : { publisherUrl }) };
}

export function parseRuleModification(body) {
  if (!keysOnly(body, ["rulebookId", "sectionRef", "summary", "rationale"]) || !validId(body.rulebookId)
      || !validText(body.sectionRef, 100) || !validText(body.summary, 500) || !validText(body.rationale, 500)) {
    throw new HttpError(400, "invalid_rule_modification");
  }
  return { rulebookId: body.rulebookId.toLowerCase(), sectionRef: body.sectionRef.trim(),
    summary: body.summary.trim(), rationale: body.rationale.trim() };
}

const bookOut = b => ({
  id: b.id, activityId: b.activity_id, associationRef: b.association_ref, seasonLabel: b.season_label,
  effectiveFrom: b.effective_from, effectiveTo: b.effective_to, title: b.title, editionLabel: b.edition_label,
  recordedBy: b.recorded_by, recordedAt: b.recorded_at, status: b.status,
  ...(b.publisher_url === null ? {} : { publisherUrl: b.publisher_url }),
  ...(b.retired_by === null ? {} : { retiredBy: b.retired_by, retiredAt: b.retired_at, retireReason: b.retire_reason }),
});

const modificationOut = m => ({
  id: m.id, rulebookId: m.rulebook_id, sectionRef: m.section_ref, summary: m.summary, rationale: m.rationale,
  proposedBy: m.proposed_by, proposedAt: m.proposed_at, status: m.status,
  ...(m.approved_by === null ? {} : { approvedBy: m.approved_by, approvedAt: m.approved_at }),
  ...(m.withdrawn_by === null ? {} : { withdrawnBy: m.withdrawn_by, withdrawnAt: m.withdrawn_at,
    withdrawReason: m.withdraw_reason }),
});

const errorStatus = {
  rulebook_not_found: 404, rulebook_activity_not_found: 404, rule_modification_not_found: 404,
  rulebook_retired: 400, rulebook_expired: 400, rulebook_overlap: 409,
  invalid_rulebook_transition: 409, invalid_rule_modification_transition: 409,
};
const issue = code => new HttpError(errorStatus[code], code);

const run = (parse, handle, status = 200) => async (req, res, next) => {
  try {
    if (!req.actor.districtId) throw new HttpError(403, "district_membership_required");
    const input = parse(req);
    const data = await withTenantTransaction(req.actor, c => handle(c, req, input));
    res.setHeader("Cache-Control", "no-store");
    res.status(status).json({ data });
  } catch (e) {
    const code = e.constraint === "athletic_rule_modification_rulebook_fk" ? "rulebook_not_found" : e.constraint;
    sendError(res, next, Object.hasOwn(errorStatus, code) ? issue(code) : e);
  }
};

const filter = key => req => {
  if (Object.keys(req.query).some(name => name !== key) || !validId(req.query[key])) throw new HttpError(400, "invalid_rulebook_filter");
  return req.query[key];
};

const action = needsReason => req => {
  if (!validId(req.params.id) || !keysOnly(req.body, needsReason ? ["reason"] : [])
      || (needsReason && !validText(req.body.reason, 500, 3))) {
    throw new HttpError(400, "invalid_rulebook_action");
  }
  return req.body.reason?.trim();
};

const sessionDirector = async c => (await one(c, "SELECT eduos_is_athletic_director(eduos_ctx_school()) AS director")).director;

async function requireReader(c, actor) {
  if (!["principal", "superintendent"].includes(actor.role) && !await sessionDirector(c)) {
    throw new HttpError(403, "rulebook_read_forbidden");
  }
}

async function requireModificationWriter(c, actor, parent, notFound) {
  if (superintendent(actor) || parent.director) return;
  if (await sessionDirector(c)) throw issue(notFound);
  throw new HttpError(403, "rule_modification_action_forbidden");
}

async function findBook(c, id) {
  const b = await one(c, "SELECT status, eduos_rulebook_director(id) AS director FROM athletic_rulebooks WHERE id=$1", [id]);
  if (!b) throw issue("rulebook_not_found");
  return b;
}

async function changeModification(c, req, reason, approve) {
  const actor = req.actor;
  const m = await one(c, `SELECT m.*, b.status AS rulebook_status, b.effective_to < eduos_district_today(b.district_id) AS expired,
    eduos_rulebook_director(b.id) AS director FROM athletic_rule_modifications m
    JOIN athletic_rulebooks b ON b.id=m.rulebook_id AND b.district_id=m.district_id WHERE m.id=$1`, [req.params.id]);
  if (!m) throw issue("rule_modification_not_found");
  await requireModificationWriter(c, actor, m, "rule_modification_not_found");
  if (approve && (!superintendent(actor) || actor.userId === m.proposed_by)) {
    throw new HttpError(403, "rule_modification_action_forbidden");
  }
  if (approve ? m.status !== "proposed" : m.status === "withdrawn") {
    throw issue("invalid_rule_modification_transition");
  }
  if (approve) {
    if (m.rulebook_status !== "active") throw issue("rulebook_retired");
    if (m.expired) throw issue("rulebook_expired");
  }
  const updated = await one(c, approve
    ? `UPDATE athletic_rule_modifications SET status='approved', approved_by=$2
       WHERE id=$1 AND status=$3 RETURNING *`
    : `UPDATE athletic_rule_modifications SET status='withdrawn', withdrawn_by=$2, withdraw_reason=$4
       WHERE id=$1 AND status=$3 RETURNING *`,
  approve ? [m.id, actor.userId, m.status] : [m.id, actor.userId, m.status, reason]);
  if (!updated) throw issue("invalid_rule_modification_transition");
  await audit(c, req, approve ? "approve" : "withdraw", "athletic_rule_modification", updated.id);
  return modificationOut(updated);
}

export function registerAthleticRulebookRoutes(app) {
  const limiter = () => rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  const bookLimit = limiter();
  const modificationLimit = limiter();

  app.get(books, requireSession, bookLimit, run(filter("activityId"), async (c, req, activityId) => {
    await requireReader(c, req.actor);
    const history = await rows(c, "SELECT * FROM athletic_rulebooks WHERE activity_id=$1 ORDER BY effective_from DESC, id",
      [activityId]);
    if (!history.length && !(await one(c, "SELECT id FROM school_activities WHERE id=$1 AND kind='sport'", [activityId]))) {
      throw issue("rulebook_activity_not_found");
    }
    return history.map(bookOut);
  }));

  app.post(books, requireSession, bookLimit, requireCsrf, run(req => parseRulebook(req.body), async (c, req, b) => {
    const actor = req.actor;
    if (!superintendent(actor)) throw new HttpError(403, "district_superintendent_only");
    const book = await one(c, `INSERT INTO athletic_rulebooks
      (district_id, activity_id, association_ref, season_label, effective_from, effective_to, title, edition_label,
       publisher_url, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [actor.districtId, b.activityId, b.associationRef, b.seasonLabel, b.effectiveFrom, b.effectiveTo,
      b.title, b.editionLabel, b.publisherUrl ?? null, actor.userId]);
    await audit(c, req, "record", "athletic_rulebook", book.id);
    return bookOut(book);
  }, 201));

  app.post("/api/athletics/rulebooks/:id/retire", requireSession, bookLimit, requireCsrf, run(action(true), async (c, req, reason) => {
    const book = await findBook(c, req.params.id);
    if (!superintendent(req.actor)) throw new HttpError(403, "district_superintendent_only");
    if (book.status !== "active") throw issue("invalid_rulebook_transition");
    const retired = await one(c, `UPDATE athletic_rulebooks SET status='retired', retired_by=$2, retire_reason=$3
      WHERE id=$1 AND status='active' RETURNING *`, [req.params.id, req.actor.userId, reason]);
    if (!retired) throw issue("invalid_rulebook_transition");
    await audit(c, req, "retire", "athletic_rulebook", retired.id);
    return bookOut(retired);
  }));

  app.get(modifications, requireSession, modificationLimit, run(filter("rulebookId"), async (c, req, id) => {
    await requireReader(c, req.actor);
    await findBook(c, id);
    return (await rows(c, `SELECT * FROM athletic_rule_modifications WHERE rulebook_id=$1
      ORDER BY proposed_at DESC, id`, [id])).map(modificationOut);
  }));

  app.post(modifications, requireSession, modificationLimit, requireCsrf, run(req => parseRuleModification(req.body), async (c, req, m) => {
    const book = await findBook(c, m.rulebookId);
    await requireModificationWriter(c, req.actor, book, "rulebook_not_found");
    if (book.status !== "active") throw issue("rulebook_retired");
    const proposed = await one(c, `INSERT INTO athletic_rule_modifications
      (district_id, rulebook_id, section_ref, summary, rationale, proposed_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [req.actor.districtId, m.rulebookId, m.sectionRef, m.summary, m.rationale, req.actor.userId]);
    await audit(c, req, "propose", "athletic_rule_modification", proposed.id);
    return modificationOut(proposed);
  }, 201));

  app.post("/api/athletics/rule-modifications/:id/approve", requireSession, modificationLimit, requireCsrf,
    run(action(false), (c, req) => changeModification(c, req, null, true)));
  app.post("/api/athletics/rule-modifications/:id/withdraw", requireSession, modificationLimit, requireCsrf,
    run(action(true), (c, req, reason) => changeModification(c, req, reason, false)));
}
