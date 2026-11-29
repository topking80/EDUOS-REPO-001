-- SEC-03 (2026-11-29 audit, High): stream seasons and event streams get
-- database-level write rules. Until now only the API checked who may create
-- or change them; the tenant policy let any role at the school (or any
-- district admin) write. A missed check, a new route or an injection could
-- have let a teacher, parent or learner put a stream behind a paywall,
-- switch it live or attach it to another season.
--
-- The rules match the API (LEAD in event-streaming-routes.js and
-- clubs-sports-routes.js): only a superintendent or principal writes, the
-- creator is the caller, and nobody deletes (no DELETE grant). The existing
-- tenant policies still keep a principal to their own school. No grants here.

DROP POLICY IF EXISTS school_stream_seasons_lead_insert ON school_stream_seasons;
CREATE POLICY school_stream_seasons_lead_insert ON school_stream_seasons AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() IN ('superintendent', 'principal') AND created_by = eduos_ctx_user()));
DROP POLICY IF EXISTS school_stream_seasons_lead_update ON school_stream_seasons;
CREATE POLICY school_stream_seasons_lead_update ON school_stream_seasons AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'principal'))
  WITH CHECK (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'principal'));

DROP POLICY IF EXISTS event_streams_lead_insert ON event_streams;
CREATE POLICY event_streams_lead_insert ON event_streams AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() IN ('superintendent', 'principal') AND created_by = eduos_ctx_user()));
DROP POLICY IF EXISTS event_streams_lead_update ON event_streams;
CREATE POLICY event_streams_lead_update ON event_streams AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'principal'))
  WITH CHECK (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'principal'));
