import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BUILT_IN_THEME_IDS,
  normalizeThemePolicy,
  resolveThemeSelection,
  themeSelectionError
} from "../src/theme-policy.js";

test("theme catalogue is the server-owned built-in allowlist", () => {
  assert.deepEqual(BUILT_IN_THEME_IDS, ["gold", "classic", "midnight", "slate"]);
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
