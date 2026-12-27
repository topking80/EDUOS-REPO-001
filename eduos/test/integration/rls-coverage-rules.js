// SEC-02: how the row-security coverage test reads a policy expression.
export const KEYWORDS = new Set(["and", "or", "not", "is", "null", "true", "false", "any", "array", "text", "uuid", "case", "when", "then", "else", "end",
  "current_setting", "nullif", "coalesce", "app", "district_id", "school_id", "role",
  "eduos_ctx_district", "eduos_ctx_school", "eduos_ctx_role", "eduos_is_table_owner", "eduos_is_district_role", "eduos_owner_session"]);
const OWNER_ONLY = new Set(["or", "eduos_is_table_owner", "eduos_owner_session"]);
/** A permissive policy that only lets the table owner through grants the runtime role nothing. */
export function isOwnerOnly(expr) {
  const ids = String(expr ?? "").toLowerCase().match(/[a-z_][a-z0-9_]*/g) || [];
  return ids.length > 0 && ids.every(id => OWNER_ONLY.has(id));
}
// A column that ties a row to one person, or to the holder of a token.
const PERSON = /(^|_)(student|learner|user|guardian|author|recipient|token)(_|$)/;
/**
 * A policy expression is broad when, string literals aside, it names no person and calls no function beyond the
 * district, school, role and owner checks. Another column (status, archived_at) picks rows, not people, so it narrows nothing.
 * shortcut: naming a person's column counts however it is compared (student_id IS NOT NULL passes); move to a parsed
 * expression tree if a policy ever does that.
 */
export function isBroad(expr) {
  if (expr == null) return true; // no USING clause: every row
  const ids = [...String(expr).replace(/'(?:[^']|'')*'/g, " ").toLowerCase().matchAll(/([a-z_][a-z0-9_]*)(\s*\()?/g)];
  return ids.every(([, id, call]) => KEYWORDS.has(id) || (!call && !PERSON.test(id) && id !== "select"));
}


// B6: strip parentheses that wrap the whole expression, then split it at OR / AND outside parentheses.
function unwrap(e) {
  for (;;) {
    e = e.trim();
    if (!e.startsWith("(")) return e;
    let depth = 0, closesAt = -1;
    for (let i = 0; i < e.length && closesAt < 0; i++) {
      if (e[i] === "(") depth++;
      else if (e[i] === ")" && --depth === 0) closesAt = i;
    }
    if (closesAt !== e.length - 1) return e;
    e = e.slice(1, -1);
  }
}
function splitTop(e, op) {
  const parts = [];
  let depth = 0, from = 0;
  for (let i = 0; i < e.length; i++) {
    if (e[i] === "(") depth++;
    else if (e[i] === ")") depth--;
    else if (depth === 0 && e.startsWith(` ${op} `, i)) { parts.push(e.slice(from, i)); from = i + op.length + 2; }
  }
  return [...parts, e.slice(from)];
}
const DISTRICT_CHECK = /app\.district_id|eduos_ctx_district\(\)/i;
/**
 * A read policy is pinned to the caller's district when every OR branch is either the table
 * owner only, or ANDs in a district check (app.district_id or eduos_ctx_district()).
 * shortcut: an AND term counts if it names a district check at all (so district_id <> … would
 * pass); move to a parsed expression tree if a policy ever compares the district another way.
 */
export function isDistrictPinned(expr) {
  if (expr == null) return false; // no USING clause: every row
  const branches = splitTop(unwrap(String(expr)), "OR");
  if (branches.length > 1) return branches.every(b => isOwnerOnly(b) || isDistrictPinned(b));
  return splitTop(unwrap(branches[0]), "AND").some(t => DISTRICT_CHECK.test(t) && (splitTop(unwrap(t), "OR").length === 1 || isDistrictPinned(t)));
}
