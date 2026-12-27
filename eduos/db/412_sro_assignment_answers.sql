-- SAFE-01b: an assigned school officer sees the assignment and answers it (owner decision, 27 December 2026).
-- db/343 let an officer read and add only live status entries, so an assignment never
-- reached the officer and every answer was refused. This adds the officer's own
-- assignment entries: read the assignment, add an answer. Free text and other
-- officers' assignments stay closed.
CREATE FUNCTION eduos_sro_own_assignment(p_school uuid, p_incident uuid, p_event text, p_detail text, p_adding boolean)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  payload json;
BEGIN
  IF (eduos_ctx_role() = 'sro' AND p_school = eduos_ctx_school() AND p_event = 'responders') IS NOT TRUE THEN
    RETURN false;
  END IF;
  payload := p_detail::json;
  RETURN coalesce(payload->>'sroUserId' = eduos_ctx_user()::text
    AND (payload->>'type' = 'sro_assignment_response' OR (NOT p_adding AND payload->>'type' = 'sro_assignment')), false)
    AND EXISTS (SELECT 1 FROM safety_incidents WHERE id = p_incident AND school_id = p_school
      AND district_id = eduos_ctx_district() AND status IN ('active','reunification'));
EXCEPTION WHEN invalid_text_representation THEN
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION eduos_sro_own_assignment(uuid,uuid,text,text,boolean) FROM PUBLIC;

ALTER POLICY scope_read ON safety_events USING (eduos_safety_incident_staff(school_id)
  OR eduos_sro_status_event(school_id, incident_id, event, detail)
  OR eduos_sro_own_assignment(school_id, incident_id, event, detail, false));
ALTER POLICY scope_insert ON safety_events WITH CHECK (eduos_is_table_owner() OR
  (actor_user_id = eduos_ctx_user() AND (eduos_safety_incident_staff(school_id)
    OR (actor_role = 'sro' AND (eduos_sro_status_event(school_id, incident_id, event, detail)
      OR eduos_sro_own_assignment(school_id, incident_id, event, detail, true))))));
