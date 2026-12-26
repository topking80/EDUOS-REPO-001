-- WATCH-01 slice 6 (db/356): the streaming service connection. The district's
-- livestream credentials (db/156, sealed; db/195 made them write-only) are
-- now read to sign a playback address for someone the stream gate has just
-- let in. This one definer is the only reader: it returns the district's
-- provider and sealed credentials for one stream of the caller's own
-- district, and only while that stream's kill switch is on. The API opens
-- the seal only to sign the address; nothing leaves EduOS but the
-- provider's playback ID and an expiry. No table, no backfill.
-- No grants here: runtime_grants.template.sql is the one place they live.

CREATE FUNCTION eduos_stream_playback_secret(p_stream uuid, OUT provider text, OUT secrets_enc text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district();
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'session context required' USING ERRCODE = '42501'; END IF;
  SELECT s.provider, s.secrets_enc INTO provider, secrets_enc
    FROM district_stream_settings s
    JOIN event_streams e ON e.district_id = s.district_id
   WHERE s.district_id = d AND e.id = p_stream AND e.live_enabled;
END; $$;

REVOKE ALL ON FUNCTION eduos_stream_playback_secret(uuid) FROM PUBLIC;
