-- UI-EDOS-THEMES-01 slice 4: district leads edit policy through one scoped function.
CREATE FUNCTION eduos_text_array_is_distinct(p_values text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(cardinality(p_values) = count(DISTINCT value), false)
  FROM unnest(p_values) AS values_list(value)
$$;
REVOKE ALL ON FUNCTION eduos_text_array_is_distinct(text[]) FROM PUBLIC;

ALTER TABLE districts
  ADD CONSTRAINT districts_theme_allowed_ids_distinct
  CHECK (eduos_text_array_is_distinct(theme_allowed_ids));

CREATE FUNCTION eduos_set_district_theme_policy(p_allowed text[], p_forced text)
RETURNS TABLE(theme_allowed_ids text[], theme_forced_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF eduos_ctx_role() NOT IN ('superintendent', 'it_admin') OR NOT EXISTS (
    SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.user_id = eduos_ctx_user() AND m.district_id = eduos_ctx_district()
      AND m.role = eduos_ctx_membership_role() AND m.role = eduos_ctx_role()
      AND m.status = 'active' AND u.status = 'active'
  ) THEN
    RAISE EXCEPTION 'district_administrator_required' USING ERRCODE = '42501';
  END IF;
  IF p_allowed IS NULL OR cardinality(p_allowed) NOT BETWEEN 1 AND 4 THEN
    RAISE EXCEPTION 'theme_allowed_ids_empty_or_invalid' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_allowed) AS values_list(value)
             WHERE value IS NULL OR value NOT IN ('gold','classic','midnight','slate')) THEN
    RAISE EXCEPTION 'theme_allowed_ids_unknown' USING ERRCODE = '23514';
  END IF;
  IF NOT eduos_text_array_is_distinct(p_allowed) THEN
    RAISE EXCEPTION 'theme_allowed_ids_duplicate' USING ERRCODE = '23514';
  END IF;
  IF p_forced IS NOT NULL AND p_forced NOT IN ('gold','classic','midnight','slate') THEN
    RAISE EXCEPTION 'theme_forced_id_unknown' USING ERRCODE = '23514';
  END IF;
  IF p_forced IS NOT NULL AND NOT (p_forced = ANY(p_allowed)) THEN
    RAISE EXCEPTION 'theme_forced_id_not_allowed' USING ERRCODE = '23514';
  END IF;
  RETURN QUERY UPDATE districts d SET theme_allowed_ids = p_allowed, theme_forced_id = p_forced
    WHERE d.id = eduos_ctx_district()
    RETURNING d.theme_allowed_ids, d.theme_forced_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'district_not_found' USING ERRCODE = '23514'; END IF;
END $$;
REVOKE ALL ON FUNCTION eduos_set_district_theme_policy(text[], text) FROM PUBLIC;
