-- PHOTO-01 hardening, from an independent review of the photo code on main.
-- 1. An alert that has passed its expiry no longer lifts a family's withdrawal or a school's
--    restriction. A weather alert carries a required expiry (db/296) and the alert list already
--    honours it, but nothing marks the row cleared until the next alert starts, and
--    eduos_school_emergency_active looked at the status alone.
-- 2. Two guardians (or one double tap) withdrawing at the same moment no longer hit the primary
--    key on student_photo_withdrawals: the second one now updates the row.
-- 3. A photo's file record in private_media_objects (purpose 'profile' or 'adult_profile') can be
--    read or written only by the owner-run functions, as history photos already are (db/132).
--    The runtime role could otherwise set scan_status or storage_key on a photo directly.

CREATE OR REPLACE FUNCTION eduos_school_emergency_active(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM district_safety_alerts a JOIN district_safety_alert_schools x ON x.alert_id = a.id
    WHERE a.district_id = eduos_ctx_district() AND a.status = 'active' AND NOT a.is_drill AND x.school_id = p_school
      AND (a.expires_at IS NULL OR a.expires_at > clock_timestamp()))
$$;
REVOKE ALL ON FUNCTION eduos_school_emergency_active(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION eduos_student_photo_withdraw(p_student uuid, p_on boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_ctx_role() <> 'parent' OR NOT eduos_is_linked_student(p_student) OR eduos_custody_blocked(p_student, eduos_ctx_user()) THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM students WHERE id = p_student AND district_id = eduos_ctx_district()) THEN RETURN false; END IF;
  IF p_on THEN
    INSERT INTO student_photo_withdrawals(district_id, student_id, withdrawn_by) VALUES (eduos_ctx_district(), p_student, eduos_ctx_user())
      ON CONFLICT (student_id) DO UPDATE SET withdrawn_by = EXCLUDED.withdrawn_by, withdrawn_at = clock_timestamp();
  ELSE
    DELETE FROM student_photo_withdrawals WHERE student_id = p_student AND district_id = eduos_ctx_district();
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION eduos_student_photo_withdraw(uuid, boolean) FROM PUBLIC;

CREATE POLICY profile_rows_via_functions ON private_media_objects AS RESTRICTIVE
  USING (purpose NOT IN ('profile', 'adult_profile') OR eduos_is_table_owner())
  WITH CHECK (purpose NOT IN ('profile', 'adult_profile') OR eduos_is_table_owner());
