-- I18N-01 slice 1 (docs/I18N-01-GUARDIAN-LANGUAGES-REQUIREMENTS.md): one language choice per person.
-- A person reads and changes only their own row. The tag is a BCP-47 language tag; the API accepts only
-- languages the catalogue offers, and a language that is unreviewed falls back to English at read time.
-- shortcut: no school or district default yet, and no staff screens; those come in later slices.

CREATE TABLE user_language_preferences (
  user_id uuid NOT NULL REFERENCES users(id),
  district_id uuid NOT NULL REFERENCES districts(id),
  language text NOT NULL CHECK (length(language) <= 35 AND language ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, district_id)
);
ALTER TABLE user_language_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_language_preferences FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON user_language_preferences
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY own_row ON user_language_preferences AS RESTRICTIVE
  USING (eduos_is_table_owner() OR user_id = eduos_ctx_user())
  WITH CHECK (eduos_is_table_owner() OR user_id = eduos_ctx_user());
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('user_language_preferences');
  END IF;
END $$;
