-- Preferences follow the account. The current school determines what is visible.
CREATE TABLE classroom_exchange_favorites (
  district_id uuid NOT NULL REFERENCES districts(id),
  user_id uuid NOT NULL REFERENCES users(id),
  lot_id uuid NOT NULL REFERENCES classroom_exchange_lots(id),
  PRIMARY KEY (district_id, user_id, lot_id)
);
CREATE TABLE classroom_exchange_saved_searches (
  district_id uuid NOT NULL REFERENCES districts(id),
  user_id uuid NOT NULL REFERENCES users(id),
  search text NOT NULL CHECK (length(search) <= 100 AND search = btrim(search)),
  category text NOT NULL CHECK (category IN ('', 'books', 'supplies', 'furniture')),
  condition text NOT NULL CHECK (condition IN ('', 'new', 'good', 'fair')),
  PRIMARY KEY (district_id, user_id)
);

CREATE FUNCTION eduos_cox_can_save() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(eduos_cox_actor() IN ('teacher', 'principal'), false)
    AND eduos_cox_enabled(eduos_ctx_district(), eduos_ctx_school())
$$;

-- Reuse the dashboard's exact projection, including its page limit.
CREATE FUNCTION eduos_cox_catalog_ids() RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN eduos_cox_can_save() THEN ARRAY(
    SELECT (lot->>'id')::uuid FROM jsonb_array_elements(eduos_cox_dashboard()->'catalog') lot
  ) END
$$;
REVOKE ALL ON FUNCTION eduos_cox_can_save(), eduos_cox_catalog_ids() FROM PUBLIC;

ALTER TABLE classroom_exchange_favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE classroom_exchange_favorites FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON classroom_exchange_favorites
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY read_favorites ON classroom_exchange_favorites AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR (user_id = eduos_ctx_user()
    AND lot_id = ANY ((SELECT eduos_cox_catalog_ids())::uuid[])));

CREATE POLICY add_favorites ON classroom_exchange_favorites AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (user_id = eduos_ctx_user()
    AND lot_id = ANY ((SELECT eduos_cox_catalog_ids())::uuid[])));
CREATE POLICY remove_favorites ON classroom_exchange_favorites AS RESTRICTIVE FOR DELETE
  USING (eduos_is_table_owner() OR (user_id = eduos_ctx_user()
    AND (SELECT eduos_cox_can_save())));

-- A filtered DELETE also applies SELECT policies, which hide unavailable lots.
CREATE FUNCTION eduos_cox_remove_favorite(p_lot uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM classroom_exchange_favorites
    WHERE district_id = eduos_ctx_district() AND user_id = eduos_ctx_user()
      AND lot_id = p_lot AND eduos_cox_can_save()
$$;
REVOKE ALL ON FUNCTION eduos_cox_remove_favorite(uuid) FROM PUBLIC;

ALTER TABLE classroom_exchange_saved_searches ENABLE ROW LEVEL SECURITY;
ALTER TABLE classroom_exchange_saved_searches FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON classroom_exchange_saved_searches
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY own_search ON classroom_exchange_saved_searches AS RESTRICTIVE
  USING (eduos_is_table_owner() OR (user_id = eduos_ctx_user()
    AND (SELECT eduos_cox_can_save())));

SELECT eduos_close_to_chief_of_staff('classroom_exchange_favorites');
SELECT eduos_close_to_chief_of_staff('classroom_exchange_saved_searches');

-- Count hidden rows too, after RLS and duplicate suppression. Serialize concurrent adds.
CREATE FUNCTION eduos_cox_favorite_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 0));
  IF (SELECT count(*) FROM classroom_exchange_favorites
      WHERE district_id = NEW.district_id AND user_id = NEW.user_id) > 100 THEN
    RAISE EXCEPTION 'exchange_favorite_limit' USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION eduos_cox_favorite_limit() FROM PUBLIC;
CREATE TRIGGER favorite_limit AFTER INSERT ON classroom_exchange_favorites
  FOR EACH ROW EXECUTE FUNCTION eduos_cox_favorite_limit();
