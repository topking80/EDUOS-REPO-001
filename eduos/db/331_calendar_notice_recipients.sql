-- SAFE-06 slice 4 (docs/SAFE-06-DISTRICT-COMMUNICATION-REQUIREMENTS.md): tell people about a snow-day or in-service notice.
-- Returns who to notify for one live district calendar notice, by school, for the audience groups the superintendent set
-- for that kind: staff (active staff), families (linked guardians whose custody is not blocked) and students (pupils).
-- Only the district's senders may ask. The caller sends a generic notice; nobody sees the recipient list.
CREATE FUNCTION eduos_district_calendar_notice_recipients(p_notice uuid) RETURNS TABLE(school_id uuid, user_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_kind text; v_groups text[];
BEGIN
  IF NOT eduos_safe06_district_sender() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT n.kind INTO v_kind FROM district_calendar_notices n WHERE n.id = p_notice AND n.district_id = eduos_ctx_district() AND n.cancelled_at IS NULL;
  IF NOT FOUND THEN RETURN; END IF;
  -- Same defaults as eduos_district_notice_settings_get: in-service is staff only, snow day reaches everyone.
  SELECT coalesce((SELECT s.groups FROM district_notice_settings s WHERE s.district_id = eduos_ctx_district() AND s.kind = v_kind),
    CASE WHEN v_kind = 'in_service' THEN ARRAY['staff']::text[] ELSE ARRAY['families', 'students', 'staff']::text[] END) INTO v_groups;
  RETURN QUERY
    SELECT x.school_id, m.user_id FROM district_calendar_notice_schools x
      JOIN memberships m ON m.school_id = x.school_id AND m.district_id = x.district_id AND m.status = 'active'
     WHERE x.notice_id = p_notice AND x.district_id = eduos_ctx_district()
       AND ((m.role NOT IN ('parent', 'pupil') AND 'staff' = ANY (v_groups)) OR (m.role = 'pupil' AND 'students' = ANY (v_groups)))
    UNION
    SELECT x.school_id, l.user_id FROM district_calendar_notice_schools x
      JOIN students s ON s.school_id = x.school_id AND s.district_id = x.district_id
      JOIN student_user_links l ON l.student_id = s.id AND l.district_id = s.district_id AND l.status = 'active' AND l.relationship IN ('parent', 'guardian')
     WHERE x.notice_id = p_notice AND x.district_id = eduos_ctx_district() AND 'families' = ANY (v_groups) AND NOT eduos_custody_blocked(s.id, l.user_id);
END $$;
REVOKE ALL ON FUNCTION eduos_district_calendar_notice_recipients(uuid) FROM PUBLIC;
