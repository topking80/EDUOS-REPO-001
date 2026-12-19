-- PHOTO-01 slice 5 (docs/PHOTO-01-PROFILE-PHOTOS-REQUIREMENTS.md): a missing-photo notice. Owner decision: a
-- profile with no photo creates a notification. Once a week, for each school in a district that has turned
-- photos on, the school's active principals and vice principals get one neutral in-app notice if any student
-- has neither an approved nor a pending photo. The notice names no student and says nothing about photos.
-- A ledger row per school and week keeps it to one. Owner job, same shape as SAFE-08's reminders (db/286).
CREATE TABLE student_photo_missing_notices (
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  week_start date NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (school_id, week_start),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
ALTER TABLE student_photo_missing_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_photo_missing_notices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON student_photo_missing_notices
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY photo_missing_notices_owner_only ON student_photo_missing_notices AS RESTRICTIVE
  USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('student_photo_missing_notices');
  END IF;
END $$;

-- Schools due a notice this week: photos on for the district, at least one student with no approved or
-- pending photo, an active leader to tell, and no notice yet this week.
CREATE FUNCTION eduos_photo_missing_due(p_limit integer DEFAULT 200)
RETURNS TABLE(district_id uuid, school_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT sc.district_id, sc.id
    FROM public.schools sc
    JOIN public.district_student_photo_settings st ON st.district_id = sc.district_id AND st.enabled
   WHERE EXISTS (SELECT 1 FROM public.students s WHERE s.school_id = sc.id AND s.district_id = sc.district_id
           AND NOT EXISTS (SELECT 1 FROM public.student_profile_photos p WHERE p.student_id = s.id AND p.status IN ('approved', 'pending')))
     AND EXISTS (SELECT 1 FROM public.memberships m WHERE m.district_id = sc.district_id AND m.school_id = sc.id
           AND m.role IN ('principal', 'vice_principal') AND m.status = 'active')
     AND NOT EXISTS (SELECT 1 FROM public.student_photo_missing_notices n WHERE n.school_id = sc.id AND n.week_start = date_trunc('week', now())::date)
   ORDER BY sc.district_id, sc.id
   LIMIT greatest(1, least(p_limit, 1000))
$$;

-- Stamp the week and return the leaders to tell; no rows if the school is no longer due (already stamped,
-- photos off, nobody missing a photo, or no active leader), so a repeat call sends nothing.
CREATE FUNCTION eduos_photo_missing_stage(p_district uuid, p_school uuid)
RETURNS TABLE(user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE got date;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.eduos_photo_missing_due(1000) d WHERE d.district_id = p_district AND d.school_id = p_school) THEN RETURN; END IF;
  INSERT INTO public.student_photo_missing_notices(district_id, school_id, week_start)
    VALUES (p_district, p_school, date_trunc('week', now())::date) ON CONFLICT DO NOTHING RETURNING week_start INTO got;
  IF got IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT m.user_id FROM public.memberships m WHERE m.district_id = p_district AND m.school_id = p_school
    AND m.role IN ('principal', 'vice_principal') AND m.status = 'active';
END $$;
REVOKE ALL ON FUNCTION eduos_photo_missing_due(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_photo_missing_stage(uuid, uuid) FROM PUBLIC;
