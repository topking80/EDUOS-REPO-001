-- UI-EDOS-THEMES-01 slice 3: enforce the district theme policy on direct writes
-- to a saved theme, mirroring src/theme-policy.js themeSelectionError. Duplicate
-- allowlist entries are harmless: = ANY still works and the API dedupes.
CREATE FUNCTION eduos_guard_selected_theme() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE allowed text[]; forced text;
BEGIN
  -- Unchanged theme: let unrelated updates through (API coalesce upsert). Inserted 'gold': column default when no theme sent; reads resolve via resolveThemeSelection.
  IF TG_OP = 'UPDATE' AND NEW.selected_theme IS NOT DISTINCT FROM OLD.selected_theme THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' AND NEW.selected_theme = 'gold' THEN RETURN NEW; END IF;
  SELECT theme_allowed_ids, theme_forced_id INTO allowed, forced FROM districts WHERE id = NEW.district_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'theme_not_allowed' USING ERRCODE = 'check_violation'; END IF;
  IF forced IS NOT NULL AND NEW.selected_theme <> forced THEN RAISE EXCEPTION 'theme_forced' USING ERRCODE = 'check_violation'; END IF;
  IF NOT (NEW.selected_theme = ANY(allowed)) THEN RAISE EXCEPTION 'theme_not_allowed' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_guard_selected_theme() FROM PUBLIC;
CREATE TRIGGER user_preferences_selected_theme_policy
  BEFORE INSERT OR UPDATE OF selected_theme ON user_preferences
  FOR EACH ROW EXECUTE FUNCTION eduos_guard_selected_theme();
