-- UI-EDOS-THEMES-01 slice 2: persist a built-in theme separately from the
-- legacy school/high-contrast display preference. District policy is read by
-- the API inside the tenant transaction; clients cannot supply policy values.
ALTER TABLE user_preferences
  ADD COLUMN selected_theme text NOT NULL DEFAULT 'gold'
  CHECK (selected_theme IN ('gold','classic','midnight','slate'));

ALTER TABLE districts
  ADD COLUMN theme_allowed_ids text[] NOT NULL
    DEFAULT ARRAY['gold','classic','midnight','slate']::text[],
  ADD COLUMN theme_forced_id text;

ALTER TABLE districts
  ADD CONSTRAINT districts_theme_allowed_ids_valid
    CHECK (
      cardinality(theme_allowed_ids) BETWEEN 1 AND 4
      AND theme_allowed_ids <@ ARRAY['gold','classic','midnight','slate']::text[]
      AND cardinality(theme_allowed_ids) = cardinality(ARRAY(SELECT DISTINCT unnest(theme_allowed_ids)))
    ),
  ADD CONSTRAINT districts_theme_forced_id_valid
    CHECK (
      theme_forced_id IS NULL
      OR (theme_forced_id = ANY(theme_allowed_ids)
          AND theme_forced_id IN ('gold','classic','midnight','slate'))
    );

COMMENT ON COLUMN user_preferences.selected_theme IS
  'User-selected built-in theme identifier; effective value is constrained by district theme policy.';
COMMENT ON COLUMN districts.theme_allowed_ids IS
  'Server-owned allowlist of built-in themes available to users in this district.';
COMMENT ON COLUMN districts.theme_forced_id IS
  'Optional server-enforced built-in theme; when set it overrides user preference.';
