// TEACH-03: merging two people's edits to a co-written draft. PURE: no I/O.
import { isDeepStrictEqual } from "node:util";
import { cleanPlanBody, missingForPlan } from "./coaching-plan.js";
//
// A save carries the version the editor started from (base). If someone else
// saved in the meantime (theirs), the editor's change (mine) is merged field by
// field: a field only one of them changed takes that change; a field both
// changed to the same value is fine; a field both changed differently is a
// conflict, and nothing is saved. In a unit, lessons merge one by one when
// neither side added, removed or detectably moved lessons; otherwise only
// one side may have touched the lesson list.

const LESSON_FIELDS = ["title", "objective", "content", "standards", "sources"];
const same = (a, b) => isDeepStrictEqual(a ?? null, b ?? null);

function mergeFields(fields, base, mine, theirs, path, conflicts) {
  const out = {};
  for (const f of fields) {
    const b = base?.[f], m = mine?.[f], t = theirs?.[f];
    if (same(m, t)) out[f] = m;
    else if (same(m, b)) out[f] = t;
    else if (same(t, b)) out[f] = m;
    else { conflicts.push(`${path}${f}`); out[f] = t; }
  }
  return out;
}

const ITEM_FIELDS = ["kind", "title", "minutes", "description", "equipment"];

// Rows have no permanent IDs. An unchanged row at a different position is
// evidence of a move, even when another row was added or replaced.
const hasMovedRow = (base, list) => list.some((item, i) =>
  !same(base[i], item) && base.some((other, j) => j !== i && same(other, item)));

/** Merge nonstructural edits item by item; conflicting structural changes need review. */
function mergeList(key, fields, base, mine, theirs, body, conflicts) {
  const [b, m, t] = [base?.[key] || [], mine?.[key] || [], theirs?.[key] || []];
  if (same(m, b)) body[key] = t;
  else if (same(t, b)) body[key] = m;
  else if (b.length === m.length && b.length === t.length &&
      (same(m, t) || (!hasMovedRow(b, m) && !hasMovedRow(b, t)))) {
    body[key] = m.map((x, i) => mergeFields(fields, b[i], x, t[i], `${key}[${i}].`, conflicts));
  } else { conflicts.push(key); body[key] = t; }
}

/** Merge a lesson, unit, practice plan or playbook body. Returns { body, conflicts: ["lessons[1].content", ...] }. */
export function mergeDraft(kind, base, mine, theirs) {
  const conflicts = [];
  if (kind === "lesson") return { body: mergeFields(LESSON_FIELDS, base, mine, theirs, "", conflicts), conflicts };
  if (kind === "practice" || kind === "playbook") {
    const body = mergeFields(["title", "sport", "summary"], base, mine, theirs, "", conflicts);
    mergeList("items", ITEM_FIELDS, base, mine, theirs, body, conflicts);
    return { body, conflicts };
  }
  const body = mergeFields(["title", "summary"], base, mine, theirs, "", conflicts);
  mergeList("lessons", LESSON_FIELDS, base, mine, theirs, body, conflicts);
  return { body, conflicts };
}

const str = (v, max) => typeof v === "string" && v.length <= max ? v : null;

/** A lesson as a draft holds it: text may be empty while it's being written. */
function cleanLesson(l) {
  if (!l || typeof l !== "object") return null;
  const title = str(l.title ?? "", 120), objective = str(l.objective ?? "", 300), content = str(l.content ?? "", 8000);
  if (title === null || objective === null || content === null) return null;
  const standards = Array.isArray(l.standards) ? l.standards : [];
  const sources = Array.isArray(l.sources) ? l.sources : [];
  if (standards.length > 10 || sources.length > 6) return null;
  const uuid = v => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
  if (!standards.every(s => uuid(s?.id) && str(s.code ?? "", 40) !== null && str(s.description ?? "", 1000) !== null)) return null;
  if (!sources.every(s => uuid(s?.sourceId) && str(s.title ?? "", 200) !== null && Array.isArray(s.prompts) && s.prompts.length >= 1 && s.prompts.length <= 6 && s.prompts.every(p => str(p, 300)))) return null;
  return { title, objective, content,
    standards: standards.map(s => ({ id: s.id, code: s.code || "", description: s.description || "" })),
    sources: sources.map(s => ({ sourceId: s.sourceId, title: s.title || "", prompts: s.prompts })) };
}

/** Validate and normalise a draft body; null when it isn't a valid lesson or unit. */
export function cleanDraftBody(kind, body) {
  if (!body || typeof body !== "object") return null;
  if (kind === "lesson") return cleanLesson(body);
  if (kind === "practice" || kind === "playbook") {
    const plan = cleanPlanBody(body), title = str(body.title ?? "", 120), sport = str(body.sport ?? "", 40);
    return plan && title !== null && sport !== null ? { title, sport, ...plan } : null;
  }
  const title = str(body.title ?? "", 120), summary = body.summary == null ? null : str(body.summary, 1000);
  if (title === null || (body.summary != null && summary === null) || !Array.isArray(body.lessons) || body.lessons.length < 1 || body.lessons.length > 30) return null;
  const lessons = body.lessons.map(cleanLesson);
  return lessons.every(Boolean) ? { title, summary, lessons } : null;
}

/** What's still missing before the draft can become course lessons. */
export function missingForCourse(kind, body) {
  if (kind === "practice" || kind === "playbook") return [...missingForPlan(body.title, body), ...(String(body.sport || "").trim() ? [] : ["sport"])];
  const gaps = [];
  const check = (l, at) => { for (const f of ["title", "objective", "content"]) if (!String(l[f] || "").trim()) gaps.push(`${at}${f}`); };
  if (kind === "lesson") check(body, "");
  else { if (!String(body.title || "").trim()) gaps.push("title"); body.lessons.forEach((l, i) => check(l, `lessons[${i}].`)); }
  return gaps;
}
