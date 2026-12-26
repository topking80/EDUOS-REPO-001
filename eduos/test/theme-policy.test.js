import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  BUILT_IN_THEME_IDS,
  normalizeThemePolicy,
  resolveThemeSelection,
  themeSelectionError,
  validateThemePolicyInput,
  themeSelectionDatabaseError
} from "../src/theme-policy.js";

test("theme catalogue is the server-owned built-in allowlist", () => {
  assert.deepEqual(BUILT_IN_THEME_IDS, ["gold", "classic", "midnight", "slate"]);
});

test("district policy input rejects malformed, duplicate, unknown and inconsistent policies", () => {
  for (const body of [null, [], {}, { allowed: [] }, { allowed: ["gold", "gold"] }, { allowed: ["bad"] },
    { allowed: ["gold"], forced: "bad" }, { allowed: ["gold"], forced: "classic" }, { allowed: ["gold"], extra: true }])
    assert.equal(validateThemePolicyInput(body), "invalid_theme_policy", JSON.stringify(body));
  assert.equal(validateThemePolicyInput({ allowed: ["gold", "classic"], forced: "classic" }), null);
  assert.deepEqual(themeSelectionDatabaseError({ code: "23514", message: "theme_forced" }), { error: "theme_forced", status: 403 });
  assert.deepEqual(themeSelectionDatabaseError({ code: "23514", message: "theme_not_allowed" }), { error: "theme_not_allowed", status: 422 });
  assert.equal(themeSelectionDatabaseError({ code: "23514", message: "other" }), null);
});

test("new users default to Gold when district policy permits it", () => {
  assert.equal(resolveThemeSelection(undefined, null), "gold");
  assert.equal(resolveThemeSelection("unknown", null), "gold");
});

test("district allowlists constrain effective saved preferences", () => {
  const policy = { theme_allowed_ids: ["classic", "slate"], theme_forced_id: null };
  assert.equal(resolveThemeSelection("midnight", policy), "classic");
  assert.equal(resolveThemeSelection("slate", policy), "slate");
  assert.equal(themeSelectionError("midnight", policy), "theme_not_allowed");
  assert.equal(themeSelectionError("classic", policy), null);
});

test("a forced district theme overrides preferences and rejects API attempts to bypass it", () => {
  const policy = { theme_allowed_ids: ["gold", "midnight"], theme_forced_id: "midnight" };
  assert.equal(resolveThemeSelection("gold", policy), "midnight");
  assert.equal(themeSelectionError("gold", policy), "theme_forced");
  assert.equal(themeSelectionError("midnight", policy), null);
});

test("invalid or empty policy data fails safely to Gold", () => {
  assert.deepEqual(normalizeThemePolicy({ theme_allowed_ids: ["bad"], theme_forced_id: "bad" }), {
    allowed: ["gold"], forced: null
  });
  assert.equal(resolveThemeSelection("slate", { theme_allowed_ids: [], theme_forced_id: null }), "gold");
  assert.equal(themeSelectionError("not-a-theme", null), "invalid_theme");
  assert.equal(themeSelectionError(undefined, null), null);
});

test("preference API reads district policy inside the tenant transaction and persists only the user's selection", () => {
  const routePath = fileURLToPath(new URL("../src/branding-routes.js", import.meta.url));
  const routes = readFileSync(routePath, "utf8");
  assert.match(routes, /SELECT theme_allowed_ids,theme_forced_id FROM districts WHERE id=\$1/);
  assert.match(routes, /themeSelectionError\(selectedTheme, policy\)/);
  assert.match(routes, /selected_theme=coalesce\(\$4,user_preferences\.selected_theme\)/);
  assert.match(routes, /const mapped = themeSelectionDatabaseError\(e\);[\s\S]*if \(mapped\) return res\.status\(mapped\.status\)/);
  assert.match(routes, /selectedTheme: resolveThemeSelection/);
  assert.doesNotMatch(routes, /req\.body\.themeAllowedIds|req\.body\.forcedTheme/);
});

test("database migration separates palette selection from the legacy accessibility theme", () => {
  const migrationPath = fileURLToPath(new URL("../db/281_governed_theme_preferences.sql", import.meta.url));
  const migration = readFileSync(migrationPath, "utf8");
  assert.match(migration, /ADD COLUMN selected_theme text NOT NULL DEFAULT 'gold'/);
  assert.match(migration, /theme_allowed_ids text\[\] NOT NULL/);
  assert.match(migration, /theme_forced_id text/);
  assert.match(migration, /ALTER TABLE districts/);
  assert.match(migration, /ALTER TABLE user_preferences/);
  assert.doesNotMatch(migration, /CREATE TABLE/);
});

test("database trigger enforces the district theme policy on direct writes", () => {
  const migrationPath = fileURLToPath(new URL("../db/283_theme_preference_policy_guard.sql", import.meta.url));
  const migration = readFileSync(migrationPath, "utf8");
  assert.match(migration, /SET search_path = pg_catalog, public/);
  assert.match(migration, /REVOKE ALL ON FUNCTION eduos_guard_selected_theme\(\) FROM PUBLIC/);
  assert.match(migration, /BEFORE INSERT OR UPDATE OF selected_theme ON user_preferences/);
  assert.doesNotMatch(migration, /eduos_app/);
  assert.doesNotMatch(migration, /SECURITY DEFINER/);
});

test("district theme editor migration locks functions and grants only the setter", () => {
  const migration = readFileSync(fileURLToPath(new URL("../db/284_district_theme_policy_editor.sql", import.meta.url)), "utf8");
  assert.match(migration, /CREATE FUNCTION eduos_text_array_is_distinct[\s\S]*IMMUTABLE SET search_path = pg_catalog/);
  assert.match(migration, /CREATE FUNCTION eduos_set_district_theme_policy[\s\S]*SECURITY DEFINER SET search_path = pg_catalog, public/);
  assert.match(migration, /REVOKE ALL ON FUNCTION eduos_text_array_is_distinct\(text\[\]\) FROM PUBLIC/);
  assert.match(migration, /REVOKE ALL ON FUNCTION eduos_set_district_theme_policy\(text\[\], text\) FROM PUBLIC/);
  assert.match(migration, /CHECK \(eduos_text_array_is_distinct\(theme_allowed_ids\)\)/);
  assert.doesNotMatch(migration, /eduos_app|\bGRANT\b/);
  assert.equal((migration.match(/SECURITY DEFINER/g) || []).length, 1);
  const grants = readFileSync(fileURLToPath(new URL("../db/runtime_grants.template.sql", import.meta.url)), "utf8");
  assert.match(grants, /GRANT EXECUTE ON FUNCTION eduos_set_district_theme_policy\(text\[\], text\) TO eduos_app/);
  assert.doesNotMatch(grants, /GRANT UPDATE[^;]*\bdistricts\b/);
});
