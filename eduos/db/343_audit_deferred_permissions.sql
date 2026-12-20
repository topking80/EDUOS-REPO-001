CREATE OR REPLACE FUNCTION eduos_athletic_contest_result_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  target_status text;
  contest athletic_contests%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF ROW(NEW.id, NEW.district_id, NEW.school_id, NEW.contest_id, NEW.home_score, NEW.away_score, NEW.outcome,
           NEW.reported_by, NEW.reported_at, NEW.supersedes_id, NEW.correction_reason) IS DISTINCT FROM
       ROW(OLD.id, OLD.district_id, OLD.school_id, OLD.contest_id, OLD.home_score, OLD.away_score, OLD.outcome,
           OLD.reported_by, OLD.reported_at, OLD.supersedes_id, OLD.correction_reason) THEN
      RAISE EXCEPTION 'contest report is immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'superseded' AND pg_trigger_depth() > 1 AND OLD.status = 'reported'
      AND ROW(NEW.verified_by, NEW.verified_at, NEW.verification_evidence)
        IS NOT DISTINCT FROM ROW(OLD.verified_by, OLD.verified_at, OLD.verification_evidence) THEN
      RETURN NEW;
    END IF;
    IF OLD.status <> 'reported' OR NEW.status <> 'verified' THEN
      RAISE EXCEPTION 'invalid result transition' USING ERRCODE = '23514', CONSTRAINT = 'contest_result_not_reported';
    END IF;
    IF NEW.verified_by IS NOT DISTINCT FROM NEW.reported_by THEN
      RAISE EXCEPTION 'reporter cannot verify result' USING ERRCODE = '23514', CONSTRAINT = 'contest_self_verification';
    END IF;
    IF (NEW.district_id = eduos_ctx_district() AND NEW.verified_by = eduos_ctx_user()
      AND eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL) IS NOT TRUE THEN
      RAISE EXCEPTION 'verification is forbidden' USING ERRCODE = '42501';
    END IF;
  ELSIF (NEW.district_id = eduos_ctx_district() AND NEW.reported_by = eduos_ctx_user()
    AND NEW.status = 'reported' AND eduos_contest_host_writer(NEW.school_id)) IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
    RAISE EXCEPTION 'contest result writes require read committed isolation' USING ERRCODE = '25000';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.supersedes_id IS NOT NULL THEN
    -- Verification and correction both lock the result before locking the contest.
    SELECT status INTO target_status FROM athletic_contest_results
      WHERE id = NEW.supersedes_id AND contest_id = NEW.contest_id AND district_id = NEW.district_id
        AND school_id = NEW.school_id FOR UPDATE;
    IF target_status = 'verified' THEN
      RAISE EXCEPTION 'verified result cannot be corrected' USING ERRCODE = '23514', CONSTRAINT = 'contest_result_not_reported';
    ELSIF target_status IS DISTINCT FROM 'reported' THEN
      RAISE EXCEPTION 'result is no longer current' USING ERRCODE = '23514', CONSTRAINT = 'contest_result_not_current';
    END IF;
  END IF;
  SELECT * INTO contest FROM athletic_contests c
    WHERE c.id = NEW.contest_id AND c.district_id = NEW.district_id AND c.school_id = NEW.school_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'contest not found' USING ERRCODE = '23514', CONSTRAINT = 'contest_not_found';
  END IF;
  IF contest.status <> 'scheduled' THEN
    RAISE EXCEPTION 'contest is cancelled' USING ERRCODE = '23514', CONSTRAINT = 'contest_not_scheduled';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.verified_at := now();
  ELSE
    IF NOT EXISTS (SELECT 1 FROM school_events e WHERE e.id = contest.event_id AND e.ends_at <= now()) THEN
      RAISE EXCEPTION 'contest has not ended' USING ERRCODE = '23514', CONSTRAINT = 'contest_event_not_ended';
    END IF;
    IF NEW.supersedes_id IS NOT NULL THEN
      UPDATE athletic_contest_results SET status = 'superseded'
        WHERE id = NEW.supersedes_id AND contest_id = NEW.contest_id;
    END IF;
    NEW.reported_at := now();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_athletic_contest_result_guard() FROM PUBLIC;

-- Keep district reads under operation_schedule_scope, including the tenant policy.
CREATE POLICY operation_schedule_insert ON school_operation_schedules AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school()));
CREATE POLICY operation_schedule_update ON school_operation_schedules AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school()));

-- A due run inserts work before advancing the schedule.
CREATE POLICY scheduled_work_insert ON school_service_work AS RESTRICTIVE FOR INSERT
  WITH CHECK (schedule_id IS NULL OR eduos_is_table_owner() OR
    (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school() AND EXISTS (
      SELECT 1 FROM school_operation_schedules s WHERE s.id = school_service_work.schedule_id
        AND s.school_id = school_service_work.school_id AND s.district_id = school_service_work.district_id)));

-- Both school leadership memberships use the principal session role.
CREATE OR REPLACE FUNCTION eduos_safe06_school_principal(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_safe06_school_notice_sender(p_school)
$$;
REVOKE ALL ON FUNCTION eduos_safe06_school_principal(uuid) FROM PUBLIC;

-- District notification recipients do not need local labels.
CREATE OR REPLACE FUNCTION eduos_school_message_catalog()
RETURNS TABLE(id uuid, code text, label text, school_id uuid, active boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.id, c.code, c.label, c.school_id, c.retired_at IS NULL
  FROM school_safety_messages c
  WHERE c.district_id = eduos_ctx_district() AND eduos_safe06_school_principal(c.school_id)
  ORDER BY c.code
$$;
REVOKE ALL ON FUNCTION eduos_school_message_catalog() FROM PUBLIC;

-- The responders log also holds free text and assignments. Officers get only live status entries.
CREATE FUNCTION eduos_sro_status_event(p_school uuid, p_incident uuid, p_event text, p_detail text)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  payload json;
BEGIN
  IF (eduos_ctx_role() = 'sro' AND p_school = eduos_ctx_school() AND p_event = 'responders') IS NOT TRUE THEN
    RETURN false;
  END IF;
  payload := p_detail::json;
  RETURN payload->>'type' = 'sro_status'
    AND payload->>'status' IN ('requested','notified','responding','on_scene','cleared','unavailable')
    AND EXISTS (SELECT 1 FROM safety_incidents WHERE id = p_incident AND school_id = p_school
      AND district_id = eduos_ctx_district() AND status IN ('active','reunification'));
EXCEPTION WHEN invalid_text_representation THEN
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION eduos_sro_status_event(uuid,uuid,text,text) FROM PUBLIC;

ALTER POLICY scope_read ON safety_events USING (eduos_safety_incident_staff(school_id)
  OR eduos_sro_status_event(school_id, incident_id, event, detail));
ALTER POLICY scope_insert ON safety_events WITH CHECK (eduos_is_table_owner() OR
  (actor_user_id = eduos_ctx_user() AND (eduos_safety_incident_staff(school_id)
    OR (actor_role = 'sro' AND eduos_sro_status_event(school_id, incident_id, event, detail)))));
