-- SAFE-06 slice 3 (docs/SAFE-06-DISTRICT-COMMUNICATION-REQUIREMENTS.md): tell people when a district alert starts.
-- Returns who to notify for one live district alert, by school: the active staff at an included school and, for a
-- live alert only (never a drill), the guardians linked to a child there whose custody is not blocked.
-- Only the district's alert senders may ask. The caller sends a generic notice; no list of recipients is shown to anyone.
--
-- assumed: a drill notifies staff only; a live alert notifies staff and linked guardians.
CREATE FUNCTION eduos_district_alert_recipients(p_alert uuid) RETURNS TABLE(school_id uuid, user_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_drill boolean;
BEGIN
  IF NOT eduos_district_alert_sender() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT a.is_drill INTO v_drill FROM district_safety_alerts a WHERE a.id = p_alert AND a.district_id = eduos_ctx_district() AND a.status = 'active';
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY
    SELECT x.school_id, m.user_id FROM district_safety_alert_schools x
      JOIN memberships m ON m.school_id = x.school_id AND m.district_id = x.district_id AND m.status = 'active' AND m.role NOT IN ('parent', 'pupil')
     WHERE x.alert_id = p_alert
    UNION
    SELECT x.school_id, l.user_id FROM district_safety_alert_schools x
      JOIN students s ON s.school_id = x.school_id AND s.district_id = x.district_id
      JOIN student_user_links l ON l.student_id = s.id AND l.district_id = s.district_id AND l.status = 'active' AND l.relationship IN ('parent', 'guardian')
     WHERE x.alert_id = p_alert AND NOT v_drill AND NOT eduos_custody_blocked(s.id, l.user_id);
END $$;
REVOKE ALL ON FUNCTION eduos_district_alert_recipients(uuid) FROM PUBLIC;
