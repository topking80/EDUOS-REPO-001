-- WATCH-01 slice 8 (db/365): star ratings and the New and Popular lists (requirements section 8).
-- Whoever holds a pass for a show (a viewer, parent or pupil, section 3) gives it 1 to 5 stars, once,
-- and can change it. Only the number is kept: no written reviews, so nothing anyone writes about a
-- student can appear. Viewers see each public show's average and count; the Popular list orders shows
-- by passes sold in the last 30 days, counted per show and never shown as a number or per person.
--
-- Definer-only table: the runtime role has no direct grant (runtime_grants.template.sql).

CREATE TABLE event_show_ratings (
  district_id uuid NOT NULL REFERENCES districts(id) ON DELETE CASCADE,
  school_id uuid NOT NULL,
  event_id uuid NOT NULL REFERENCES school_events(id) ON DELETE CASCADE,
  rater_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stars smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
  rated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (event_id, rater_user_id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
ALTER TABLE event_show_ratings ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_show_ratings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON event_show_ratings
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY owner_only ON event_show_ratings AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('event_show_ratings');
  END IF;
END $$;

-- Whether the caller holds a stream pass for the event or its stream's season (as userHasStreamPass does in
-- src/event-streaming-routes.js for a paid stream): paid or free-of-charge, not refunded, its ticket still valid.
CREATE FUNCTION eduos_show_rating_pass(p_event uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM event_ticket_orders o
      JOIN event_tickets t ON t.order_id = o.id AND t.district_id = o.district_id
      JOIN event_ticket_types tt ON tt.id = o.ticket_type_id AND tt.district_id = o.district_id
     WHERE o.district_id = eduos_ctx_district() AND o.buyer_user_id = eduos_ctx_user()
       AND o.status IN ('complimentary', 'paid') AND o.refund_pending = false AND t.status IN ('issued', 'checked_in')
       AND ((o.event_id = p_event AND tt.pass_kind IN ('stream_pass', 'season_stream_pass'))
         OR (tt.pass_kind = 'season_stream_pass' AND tt.stream_season_id = (
               SELECT s.stream_season_id FROM event_streams s WHERE s.event_id = p_event AND s.district_id = eduos_ctx_district()
                ORDER BY s.created_at DESC, s.id DESC LIMIT 1))))
$$;

-- Sets the caller's stars for the event. Answers ok, event_not_found, not_allowed or stream_pass_required.
CREATE FUNCTION eduos_show_rate(p_event uuid, p_stars integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); u uuid := eduos_ctx_user(); e record;
BEGIN
  IF d IS NULL OR u IS NULL THEN RAISE EXCEPTION 'session context required' USING ERRCODE = '42501'; END IF;
  IF p_stars IS NULL OR p_stars NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'stars out of range' USING ERRCODE = '22023'; END IF;
  IF eduos_ctx_role() NOT IN ('viewer', 'parent', 'pupil') THEN RETURN 'not_allowed'; END IF;
  SELECT id, school_id INTO e FROM school_events WHERE id = p_event AND district_id = d AND status IN ('published', 'completed');
  IF NOT FOUND THEN RETURN 'event_not_found'; END IF;
  IF NOT eduos_show_rating_pass(e.id) THEN RETURN 'stream_pass_required'; END IF;
  -- The owner sees every row, so this upsert isn't caught by the SELECT policy (AGENTS.md).
  INSERT INTO event_show_ratings(district_id, school_id, event_id, rater_user_id, stars)
    VALUES (d, e.school_id, e.id, u, p_stars)
    ON CONFLICT (event_id, rater_user_id) DO UPDATE SET stars = EXCLUDED.stars, rated_at = clock_timestamp();
  RETURN 'ok';
END; $$;

-- The caller's own stars for the event, or none.
CREATE FUNCTION eduos_show_my_rating(p_event uuid) RETURNS smallint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT stars FROM event_show_ratings WHERE event_id = p_event AND district_id = eduos_ctx_district() AND rater_user_id = eduos_ctx_user()
$$;

-- Each public show's average, count and recent sales, one district at a time as the catalogs do (db/340, db/361).
-- A show is a public stream not over yet, or one with a published recording that can still be watched.
CREATE FUNCTION eduos_viewer_show_stats_rows()
RETURNS TABLE(event_id uuid, rating_avg numeric, rating_count integer, sold_recent integer, recording_published_at timestamptz)
LANGUAGE plpgsql VOLATILE SET search_path = public, pg_temp AS $$
DECLARE d uuid; prev_district text := current_setting('app.district_id', true); prev_role text := current_setting('app.role', true);
        prev_school text := current_setting('app.school_id', true);
BEGIN
  FOR d IN SELECT id FROM districts WHERE status = 'active' ORDER BY id LOOP
    PERFORM set_config('app.district_id', d::text, true), set_config('app.role', 'superintendent', true), set_config('app.school_id', '', true);
    CONTINUE WHEN NOT coalesce((SELECT public_streams_allowed FROM district_stream_settings WHERE district_id = d), false);
    RETURN QUERY
      WITH latest AS (
        SELECT DISTINCT ON (x.event_id) x.* FROM event_streams x WHERE x.district_id = d ORDER BY x.event_id, x.created_at DESC, x.id DESC
      ), shows AS (
        SELECT e.id, r.published_at FROM latest s
          JOIN school_events e ON e.id = s.event_id AND e.district_id = d AND e.status IN ('published', 'completed')
          JOIN schools sc ON sc.id = e.school_id AND sc.district_id = d AND sc.status = 'active'
          LEFT JOIN event_stream_recordings r ON r.stream_id = s.id AND r.district_id = d AND r.withdrawn_at IS NULL
           AND (r.available_until IS NULL OR r.available_until > now())
         WHERE s.audience = 'public'
           AND ((e.status = 'published' AND s.status NOT IN ('ended','cancelled') AND s.ends_at > now()) OR r.id IS NOT NULL)
      )
      SELECT sh.id,
             (SELECT round(avg(x.stars), 1) FROM event_show_ratings x WHERE x.event_id = sh.id AND x.district_id = d),
             (SELECT count(*)::int FROM event_show_ratings x WHERE x.event_id = sh.id AND x.district_id = d),
             (SELECT count(*)::int FROM event_ticket_orders o JOIN event_ticket_types tt ON tt.id = o.ticket_type_id AND tt.district_id = d
               WHERE o.district_id = d AND o.event_id = sh.id AND o.status = 'paid' AND o.created_at > now() - interval '30 days'
                 AND tt.pass_kind IN ('stream_pass', 'season_stream_pass')),
             sh.published_at
        FROM shows sh LIMIT 400;
  END LOOP;
  PERFORM set_config('app.district_id', coalesce(prev_district, ''), true), set_config('app.role', coalesce(prev_role, ''), true),
          set_config('app.school_id', coalesce(prev_school, ''), true);
END $$;

CREATE FUNCTION eduos_viewer_show_stats()
RETURNS TABLE(event_id uuid, rating_avg numeric, rating_count integer, sold_recent integer, recording_published_at timestamptz)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT * FROM eduos_viewer_show_stats_rows()
$$;

REVOKE ALL ON FUNCTION eduos_show_rating_pass(uuid), eduos_show_rate(uuid, integer), eduos_show_my_rating(uuid),
  eduos_viewer_show_stats_rows(), eduos_viewer_show_stats() FROM PUBLIC;
