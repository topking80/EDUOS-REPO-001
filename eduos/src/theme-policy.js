export const BUILT_IN_THEME_IDS = Object.freeze(["gold", "classic", "midnight", "slate"]);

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
