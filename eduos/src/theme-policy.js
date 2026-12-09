export const BUILT_IN_THEME_IDS = Object.freeze(["gold", "classic", "midnight", "slate"]);

export function validateThemePolicyInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(k => !["allowed", "forced"].includes(k))) return "invalid_theme_policy";
  const { allowed, forced = null } = body;
  if (!Array.isArray(allowed) || allowed.length < 1 || allowed.length > 4 || allowed.some(id => !BUILT_IN_THEME_IDS.includes(id)) || new Set(allowed).size !== allowed.length) return "invalid_theme_policy";
  if (forced !== null && (!BUILT_IN_THEME_IDS.includes(forced) || !allowed.includes(forced))) return "invalid_theme_policy";
  return null;
}

export function themeSelectionDatabaseError(error) {
  if (error?.code !== "23514" || !["theme_forced", "theme_not_allowed"].includes(error.message)) return null;
  return { error: error.message, status: error.message === "theme_forced" ? 403 : 422 };
}

export function normalizeThemePolicy(policy) {
  const configured = Array.isArray(policy?.theme_allowed_ids)
    ? policy.theme_allowed_ids.filter(id => BUILT_IN_THEME_IDS.includes(id))
    : [...BUILT_IN_THEME_IDS];
  const allowed = configured.length ? [...new Set(configured)] : ["gold"];
  const forced = BUILT_IN_THEME_IDS.includes(policy?.theme_forced_id) && allowed.includes(policy.theme_forced_id)
    ? policy.theme_forced_id
    : null;
  return { allowed, forced };
}

export function resolveThemeSelection(savedTheme, policy) {
  const normalized = normalizeThemePolicy(policy);
  if (normalized.forced) return normalized.forced;
  if (normalized.allowed.includes(savedTheme)) return savedTheme;
  return normalized.allowed.includes("gold") ? "gold" : normalized.allowed[0];
}

export function themeSelectionError(requestedTheme, policy) {
  if (requestedTheme === undefined || requestedTheme === null) return null;
  if (!BUILT_IN_THEME_IDS.includes(requestedTheme)) return "invalid_theme";
  const normalized = normalizeThemePolicy(policy);
  if (normalized.forced && requestedTheme !== normalized.forced) return "theme_forced";
  if (!normalized.allowed.includes(requestedTheme)) return "theme_not_allowed";
  return null;
}
