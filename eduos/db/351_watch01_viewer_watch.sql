-- WATCH-01 slice 4 (db/351): where a viewer can watch. The access gate for a
-- viewer runs the district's own stream gate (kill switch, media consent,
-- pass) in the event's district and school as the viewer's buyer row
-- (db/350). This definer answers the one thing the viewer's session can't
-- read itself: the event's district and school, only while its latest
-- stream is public, not over, in a district that allows public streams.
-- Read one district at a time, as the catalog does (db/340).
CREATE FUNCTION eduos_viewer_event_place(p_viewer uuid, p_event uuid)
RETURNS TABLE(district_id uuid, school_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid; prev_district text := current_setting('app.district_id', true); prev_role text := current_setting('app.role', true);
        prev_school text := current_setting('app.school_id', true);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM viewer_accounts WHERE id = p_viewer AND status = 'active') THEN RETURN; END IF;
  FOR d IN SELECT id FROM districts WHERE status = 'active' ORDER BY id LOOP
    PERFORM set_config('app.district_id', d::text, true), set_config('app.role', 'superintendent', true), set_config('app.school_id', '', true);
    CONTINUE WHEN NOT coalesce((SELECT public_streams_allowed FROM district_stream_settings WHERE district_stream_settings.district_id = d), false);
    RETURN QUERY
      SELECT e.district_id, e.school_id
        FROM school_events e
        JOIN schools sc ON sc.id = e.school_id AND sc.district_id = d AND sc.status = 'active'
        JOIN LATERAL (SELECT x.* FROM event_streams x WHERE x.event_id = e.id AND x.district_id = d ORDER BY x.created_at DESC, x.id DESC LIMIT 1) s ON true
       WHERE e.id = p_event AND e.district_id = d AND e.status = 'published'
         AND s.audience = 'public' AND s.status NOT IN ('ended','cancelled') AND s.ends_at > now();
    EXIT WHEN FOUND;
  END LOOP;
  PERFORM set_config('app.district_id', coalesce(prev_district, ''), true), set_config('app.role', coalesce(prev_role, ''), true),
          set_config('app.school_id', coalesce(prev_school, ''), true);
END $$;
REVOKE ALL ON FUNCTION eduos_viewer_event_place(uuid, uuid) FROM PUBLIC;
