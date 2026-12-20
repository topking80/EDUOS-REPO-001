-- WATCH-01 slice 2 (db/340): a public audience for event streams and the viewer
-- catalog. The district decides whether its schools may stream to viewers
-- outside the district (off by default, owner answer 3); a principal or
-- superintendent then marks one event's stream public (db/196 already limits
-- stream writes to them). The catalog is a definer that returns only the
-- listing fields: event title, kind, school name, times, the stream's state
-- and access mode, and stream-pass prices. A title that names one of the
-- school's students can't go public.

ALTER TABLE event_streams DROP CONSTRAINT event_streams_audience_check;
ALTER TABLE event_streams ADD CONSTRAINT event_streams_audience_check CHECK (audience IN ('school','district','ticket_holders','public'));

ALTER TABLE district_stream_settings ADD COLUMN public_streams_allowed boolean NOT NULL DEFAULT false;

-- Is this district letting its schools stream to viewers? Read in the caller's district context (row security
-- shows a caller only their own district's settings), so another district's answer is always false.
CREATE FUNCTION eduos_public_streams_allowed(p_district uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce((SELECT public_streams_allowed FROM district_stream_settings WHERE district_id = p_district), false)
$$;

-- Marking a stream public needs the district's yes and a title that names no student of the school.
-- The name check runs as the caller (eduos_text_names_student, db/270), whose row security shows the school's students.
CREATE FUNCTION eduos_event_stream_public_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE t text;
BEGIN
  IF NEW.audience <> 'public' OR (TG_OP = 'UPDATE' AND OLD.audience = 'public') THEN RETURN NEW; END IF;
  IF NOT eduos_public_streams_allowed(NEW.district_id) THEN
    RAISE EXCEPTION 'the district has not turned on public streams' USING ERRCODE = 'check_violation', CONSTRAINT = 'public_streams_not_allowed';
  END IF;
  SELECT title INTO t FROM school_events WHERE id = NEW.event_id;
  IF eduos_text_names_student(NEW.school_id, t) THEN
    RAISE EXCEPTION 'the event title names a student' USING ERRCODE = 'check_violation', CONSTRAINT = 'public_stream_title_names_student';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER event_stream_public_guard BEFORE INSERT OR UPDATE OF audience ON event_streams
  FOR EACH ROW EXECUTE FUNCTION eduos_event_stream_public_guard();

-- A new title for an event whose stream is public gets the same name check.
CREATE FUNCTION eduos_school_event_public_title_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.title IS DISTINCT FROM OLD.title AND EXISTS (SELECT 1 FROM event_streams s WHERE s.event_id = NEW.id AND s.audience = 'public')
     AND eduos_text_names_student(NEW.school_id, NEW.title) THEN
    RAISE EXCEPTION 'the event title names a student' USING ERRCODE = 'check_violation', CONSTRAINT = 'public_stream_title_names_student';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER school_event_public_title_guard BEFORE UPDATE OF title ON school_events
  FOR EACH ROW EXECUTE FUNCTION eduos_school_event_public_title_guard();

-- The viewer catalog: published, upcoming or live events whose latest stream is public, in districts that allow it.
-- The stream tables' tenant policies (db/056) have no owner exception, so the owner reads them one district
-- at a time in that district's context (a district lead's scope), then puts the caller's context back.
CREATE FUNCTION eduos_viewer_event_catalog_rows()
RETURNS TABLE(event_id uuid, title text, event_kind text, school_name text, starts_at timestamptz, ends_at timestamptz,
              stream_status text, access_mode text, passes jsonb)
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
      )
      SELECT e.id, e.title, e.event_kind, sc.name, s.starts_at, s.ends_at, s.status, s.access_mode,
             coalesce((SELECT jsonb_agg(jsonb_build_object('kind', tt.pass_kind, 'priceCents', tt.price_cents, 'currency', tt.currency) ORDER BY tt.pass_kind, tt.price_cents)
                         FROM event_ticket_types tt
                        WHERE tt.district_id = d AND tt.sales_open
                          AND ((tt.event_id = e.id AND tt.pass_kind = 'stream_pass')
                            OR (s.stream_season_id IS NOT NULL AND tt.pass_kind = 'season_stream_pass' AND tt.stream_season_id = s.stream_season_id))), '[]'::jsonb)
        FROM latest s
        JOIN school_events e ON e.id = s.event_id AND e.district_id = d AND e.status = 'published'
        JOIN schools sc ON sc.id = e.school_id AND sc.district_id = d AND sc.status = 'active'
       WHERE s.audience = 'public' AND s.status NOT IN ('ended','cancelled') AND s.ends_at > now()
       ORDER BY s.starts_at LIMIT 200;
  END LOOP;
  PERFORM set_config('app.district_id', coalesce(prev_district, ''), true), set_config('app.role', coalesce(prev_role, ''), true),
          set_config('app.school_id', coalesce(prev_school, ''), true);
END $$;

CREATE FUNCTION eduos_viewer_event_catalog(p_limit integer)
RETURNS TABLE(event_id uuid, title text, event_kind text, school_name text, starts_at timestamptz, ends_at timestamptz,
              stream_status text, access_mode text, passes jsonb)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT * FROM eduos_viewer_event_catalog_rows() c ORDER BY c.starts_at, c.event_id LIMIT least(greatest(p_limit, 1), 200)
$$;

REVOKE ALL ON FUNCTION eduos_public_streams_allowed(uuid), eduos_event_stream_public_guard(), eduos_school_event_public_title_guard(),
  eduos_viewer_event_catalog_rows(), eduos_viewer_event_catalog(integer) FROM PUBLIC;
