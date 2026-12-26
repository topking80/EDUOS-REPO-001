-- WATCH-01 slice 7 part 2 (db/361): recorded shows (requirements sections 2, 3, 4.7 and answer 7).
-- After an event ends, its school's principal (or the superintendent) can offer the recording the
-- streaming service made of it: they paste the recording's playback ID, and may set a last day
-- ("as long as the school allows"). Publishing is refused until the school has handled media consent
-- the same way the live stream gate does (every participant consented, or the lead says those who
-- haven't are hidden in this recording). A recording is watched with the same passes as the live event, through the same gate,
-- and withdrawing it, or its last day passing, ends access. EduOS stores only the playback ID: the
-- video stays with the streaming service, and nothing here reads images. No downloads.
--
-- Definer-only table: the runtime role has no direct grant (runtime_grants.template.sql).

CREATE TABLE event_stream_recordings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id) ON DELETE CASCADE,
  school_id uuid NOT NULL,
  event_id uuid NOT NULL REFERENCES school_events(id) ON DELETE CASCADE,
  stream_id uuid NOT NULL REFERENCES event_streams(id) ON DELETE CASCADE,
  playback_id text NOT NULL CHECK (playback_id ~ '^[A-Za-z0-9]{1,128}$'),
  available_until timestamptz,
  -- The lead says the students without media consent are hidden in this recording (the live stream's own flag doesn't carry over).
  unconsented_minors_masked boolean NOT NULL DEFAULT false,
  published_by uuid NOT NULL REFERENCES users(id),
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  withdrawn_by uuid REFERENCES users(id),
  withdrawn_at timestamptz,
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK ((withdrawn_at IS NULL) = (withdrawn_by IS NULL)),
  CHECK (available_until IS NULL OR available_until > published_at)
);
CREATE UNIQUE INDEX event_stream_recordings_one_live ON event_stream_recordings(event_id) WHERE withdrawn_at IS NULL;
ALTER TABLE event_stream_recordings ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_stream_recordings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON event_stream_recordings
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY owner_only ON event_stream_recordings AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('event_stream_recordings');
  END IF;
END $$;

-- The event's recording that can be watched now, in the caller's district.
CREATE FUNCTION eduos_stream_recording_available(p_event uuid)
RETURNS TABLE(recording_id uuid, stream_id uuid, playback_id text, available_until timestamptz, published_at timestamptz,
              unconsented_minors_masked boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.id, r.stream_id, r.playback_id, r.available_until, r.published_at, r.unconsented_minors_masked FROM event_stream_recordings r
   WHERE r.event_id = p_event AND r.district_id = eduos_ctx_district() AND r.withdrawn_at IS NULL
     AND (r.available_until IS NULL OR r.available_until > now())
$$;

-- Publishes (or replaces) the event's recording. Answers ok, event_not_found, not_allowed, event_not_over,
-- stream_not_found or media_consent_masking_required.
CREATE FUNCTION eduos_stream_recording_publish(p_event uuid, p_playback text, p_until timestamptz, p_masked boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); e record; s record;
BEGIN
  IF d IS NULL OR eduos_ctx_user() IS NULL THEN RAISE EXCEPTION 'session context required' USING ERRCODE = '42501'; END IF;
  SELECT id, school_id, activity_id, ends_at INTO e FROM school_events WHERE id = p_event AND district_id = d AND status IN ('published', 'completed');
  IF NOT FOUND THEN RETURN 'event_not_found'; END IF;
  IF NOT eduos_stream_blur_lead(e.school_id) THEN RETURN 'not_allowed'; END IF;
  SELECT * INTO s FROM event_streams x WHERE x.event_id = e.id AND x.district_id = d ORDER BY x.created_at DESC, x.id DESC LIMIT 1;
  IF NOT FOUND THEN RETURN 'stream_not_found'; END IF;
  IF greatest(e.ends_at, s.ends_at) > now() THEN RETURN 'event_not_over'; END IF;
  -- The live gate's consent rule (src/event-streaming.js evaluateStreamAccess), for the recording's own masking.
  IF s.media_consent_required AND NOT coalesce(p_masked, false) AND eduos_media_unconsented_count(e.school_id, e.id, e.activity_id) > 0 THEN
    RETURN 'media_consent_masking_required';
  END IF;
  UPDATE event_stream_recordings SET withdrawn_at = clock_timestamp(), withdrawn_by = eduos_ctx_user()
   WHERE event_id = e.id AND district_id = d AND withdrawn_at IS NULL;
  INSERT INTO event_stream_recordings(district_id, school_id, event_id, stream_id, playback_id, available_until, unconsented_minors_masked, published_by)
    VALUES (d, e.school_id, e.id, s.id, p_playback, p_until, coalesce(p_masked, false), eduos_ctx_user());
  RETURN 'ok';
END; $$;

-- Withdraws the event's recording. Answers ok, event_not_found, not_allowed or recording_not_found.
CREATE FUNCTION eduos_stream_recording_withdraw(p_event uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); e record;
BEGIN
  IF d IS NULL OR eduos_ctx_user() IS NULL THEN RAISE EXCEPTION 'session context required' USING ERRCODE = '42501'; END IF;
  SELECT id, school_id INTO e FROM school_events WHERE id = p_event AND district_id = d;
  IF NOT FOUND THEN RETURN 'event_not_found'; END IF;
  IF NOT eduos_stream_blur_lead(e.school_id) THEN RETURN 'not_allowed'; END IF;
  UPDATE event_stream_recordings SET withdrawn_at = clock_timestamp(), withdrawn_by = eduos_ctx_user()
   WHERE event_id = e.id AND district_id = d AND withdrawn_at IS NULL;
  RETURN CASE WHEN FOUND THEN 'ok' ELSE 'recording_not_found' END;
END; $$;

-- The school lead's view of the event's recordings (current and withdrawn).
CREATE FUNCTION eduos_stream_recording_history(p_event uuid)
RETURNS TABLE(playback_id text, available_until timestamptz, unconsented_minors_masked boolean, published_at timestamptz, withdrawn_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); e record;
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'session context required' USING ERRCODE = '42501'; END IF;
  SELECT id, school_id INTO e FROM school_events WHERE id = p_event AND district_id = d;
  IF NOT FOUND THEN RAISE EXCEPTION 'event not found' USING ERRCODE = 'P0002'; END IF;
  IF NOT eduos_stream_blur_lead(e.school_id) THEN RAISE EXCEPTION 'not a school lead' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT r.playback_id, r.available_until, r.unconsented_minors_masked, r.published_at, r.withdrawn_at FROM event_stream_recordings r
    WHERE r.event_id = e.id AND r.district_id = d ORDER BY r.published_at DESC LIMIT 20;
END; $$;

-- The sealed livestream credentials (db/356) now also sign a published recording's address.
CREATE OR REPLACE FUNCTION eduos_stream_playback_secret(p_stream uuid, OUT provider text, OUT secrets_enc text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district();
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'session context required' USING ERRCODE = '42501'; END IF;
  SELECT s.provider, s.secrets_enc INTO provider, secrets_enc
    FROM district_stream_settings s
    JOIN event_streams e ON e.district_id = s.district_id
   WHERE s.district_id = d AND e.id = p_stream
     AND (e.live_enabled OR EXISTS (SELECT 1 FROM event_stream_recordings r WHERE r.stream_id = e.id AND r.district_id = d
            AND r.withdrawn_at IS NULL AND (r.available_until IS NULL OR r.available_until > now())));
END; $$;

-- Viewers: public recorded shows, one district at a time as the catalog does (db/340, db/350).
CREATE FUNCTION eduos_viewer_recording_catalog_rows()
RETURNS TABLE(event_id uuid, title text, event_kind text, school_name text, starts_at timestamptz, available_until timestamptz,
              access_mode text, passes jsonb)
LANGUAGE plpgsql VOLATILE SET search_path = public, pg_temp AS $$
DECLARE d uuid; prev_district text := current_setting('app.district_id', true); prev_role text := current_setting('app.role', true);
        prev_school text := current_setting('app.school_id', true);
BEGIN
  FOR d IN SELECT id FROM districts WHERE status = 'active' ORDER BY id LOOP
    PERFORM set_config('app.district_id', d::text, true), set_config('app.role', 'superintendent', true), set_config('app.school_id', '', true);
    CONTINUE WHEN NOT coalesce((SELECT public_streams_allowed FROM district_stream_settings WHERE district_id = d), false);
    RETURN QUERY
      SELECT e.id, e.title, e.event_kind, sc.name, s.starts_at, r.available_until, s.access_mode,
             coalesce((SELECT jsonb_agg(jsonb_build_object('ticketTypeId', tt.id, 'kind', tt.pass_kind, 'priceCents', tt.price_cents, 'currency', tt.currency) ORDER BY tt.pass_kind, tt.price_cents, tt.id)
                         FROM event_ticket_types tt
                        WHERE tt.district_id = d AND tt.sales_open AND tt.price_cents > 0
                          AND ((tt.event_id = e.id AND tt.pass_kind = 'stream_pass')
                            OR (s.stream_season_id IS NOT NULL AND tt.pass_kind = 'season_stream_pass' AND tt.stream_season_id = s.stream_season_id))), '[]'::jsonb)
        FROM event_stream_recordings r
        JOIN event_streams s ON s.id = r.stream_id AND s.district_id = d AND s.audience = 'public'
        JOIN school_events e ON e.id = r.event_id AND e.district_id = d AND e.status IN ('published', 'completed')
        JOIN schools sc ON sc.id = e.school_id AND sc.district_id = d AND sc.status = 'active'
       WHERE r.district_id = d AND r.withdrawn_at IS NULL AND (r.available_until IS NULL OR r.available_until > now())
       ORDER BY s.starts_at DESC LIMIT 200;
  END LOOP;
  PERFORM set_config('app.district_id', coalesce(prev_district, ''), true), set_config('app.role', coalesce(prev_role, ''), true),
          set_config('app.school_id', coalesce(prev_school, ''), true);
END $$;

CREATE FUNCTION eduos_viewer_recording_catalog(p_limit integer)
RETURNS TABLE(event_id uuid, title text, event_kind text, school_name text, starts_at timestamptz, available_until timestamptz,
              access_mode text, passes jsonb)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT * FROM eduos_viewer_recording_catalog_rows() c ORDER BY c.starts_at DESC, c.event_id LIMIT least(greatest(p_limit, 1), 200)
$$;

-- Where a viewer can watch a recording: the event's district and school, only while its public recording is available.
CREATE FUNCTION eduos_viewer_recording_place(p_viewer uuid, p_event uuid)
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
        FROM event_stream_recordings r
        JOIN event_streams s ON s.id = r.stream_id AND s.district_id = d AND s.audience = 'public'
        JOIN school_events e ON e.id = r.event_id AND e.district_id = d AND e.status IN ('published', 'completed')
        JOIN schools sc ON sc.id = e.school_id AND sc.district_id = d AND sc.status = 'active'
       WHERE r.event_id = p_event AND r.district_id = d AND r.withdrawn_at IS NULL AND (r.available_until IS NULL OR r.available_until > now());
    EXIT WHEN FOUND;
  END LOOP;
  PERFORM set_config('app.district_id', coalesce(prev_district, ''), true), set_config('app.role', coalesce(prev_role, ''), true),
          set_config('app.school_id', coalesce(prev_school, ''), true);
END $$;

-- Viewers can buy a pass for a public recorded show too, not only for a stream that is not over (db/350).
CREATE OR REPLACE FUNCTION eduos_viewer_pass_place(p_viewer uuid, p_type uuid)
RETURNS TABLE(district_id uuid, school_id uuid, event_id uuid, pass_kind text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid; prev_district text := current_setting('app.district_id', true); prev_role text := current_setting('app.role', true);
        prev_school text := current_setting('app.school_id', true);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM viewer_accounts WHERE id = p_viewer AND status = 'active') THEN RETURN; END IF;
  FOR d IN SELECT id FROM districts WHERE status = 'active' ORDER BY id LOOP
    PERFORM set_config('app.district_id', d::text, true), set_config('app.role', 'superintendent', true), set_config('app.school_id', '', true);
    CONTINUE WHEN NOT coalesce((SELECT public_streams_allowed FROM district_stream_settings WHERE district_stream_settings.district_id = d), false);
    RETURN QUERY
      WITH latest AS (
        SELECT DISTINCT ON (x.event_id) x.* FROM event_streams x WHERE x.district_id = d ORDER BY x.event_id, x.created_at DESC, x.id DESC
      ), open_public AS (
        SELECT l.* FROM latest l
          JOIN school_events e ON e.id = l.event_id AND e.district_id = d AND e.status = 'published'
          JOIN schools sc ON sc.id = e.school_id AND sc.district_id = d AND sc.status = 'active'
         WHERE l.audience = 'public' AND l.status NOT IN ('ended','cancelled') AND l.ends_at > now()
        UNION
        SELECT l.* FROM latest l
          JOIN event_stream_recordings r ON r.stream_id = l.id AND r.district_id = d AND r.withdrawn_at IS NULL
           AND (r.available_until IS NULL OR r.available_until > now())
          JOIN school_events e ON e.id = l.event_id AND e.district_id = d AND e.status IN ('published', 'completed')
          JOIN schools sc ON sc.id = e.school_id AND sc.district_id = d AND sc.status = 'active'
         WHERE l.audience = 'public'
      )
      SELECT t.district_id, t.school_id, t.event_id, t.pass_kind
        FROM event_ticket_types t
        JOIN school_events te ON te.id = t.event_id AND te.district_id = d AND te.status IN ('published', 'completed')
       WHERE t.id = p_type AND t.district_id = d AND t.sales_open AND t.price_cents > 0
         AND ((t.pass_kind = 'stream_pass' AND EXISTS (SELECT 1 FROM open_public s WHERE s.event_id = t.event_id))
           OR (t.pass_kind = 'season_stream_pass' AND EXISTS (SELECT 1 FROM open_public s WHERE s.stream_season_id = t.stream_season_id)));
    EXIT WHEN FOUND;
  END LOOP;
  PERFORM set_config('app.district_id', coalesce(prev_district, ''), true), set_config('app.role', coalesce(prev_role, ''), true),
          set_config('app.school_id', coalesce(prev_school, ''), true);
END $$;

REVOKE ALL ON FUNCTION eduos_stream_recording_available(uuid), eduos_stream_recording_publish(uuid, text, timestamptz, boolean),
  eduos_stream_recording_withdraw(uuid), eduos_stream_recording_history(uuid), eduos_viewer_recording_catalog_rows(),
  eduos_viewer_recording_catalog(integer), eduos_viewer_recording_place(uuid, uuid) FROM PUBLIC;
