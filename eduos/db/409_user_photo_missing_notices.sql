-- PHOTO-01 slice 7c (docs/PHOTO-01-PROFILE-PHOTOS-REQUIREMENTS.md, section 10; owner answer 5 of 26 December 2026): a photo
-- is required for an adult, so an adult with neither an approved nor a pending photo gets one neutral in-app notice a week,
-- once their district has turned photos on. The notice names no one and says nothing about photos. A ledger row per person
-- and week keeps it to one. Owner job, same shape as the students' notice (db/326). Nothing blocks sign-in.
CREATE TABLE user_photo_missing_notices (
  district_id uuid NOT NULL REFERENCES districts(id),
  user_id uuid NOT NULL REFERENCES users(id),
  week_start date NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, week_start)
);
ALTER TABLE user_photo_missing_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_photo_missing_notices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON user_photo_missing_notices
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY user_photo_missing_notices_owner_only ON user_photo_missing_notices AS RESTRICTIVE
  USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('user_photo_missing_notices');
  END IF;
END $$;

-- Adults due a notice this week: photos on for the district, an active non-student membership, no approved or pending photo,
-- and no notice yet this week. One district at a time under that district's context, as db/326 does.
CREATE FUNCTION eduos_user_photo_missing_due(p_limit integer DEFAULT 200)
RETURNS TABLE(district_id uuid, school_id uuid, user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid; prior text := current_setting('app.district_id', true); prior_role text := current_setting('app.role', true);
  n integer := 0; lim integer := greatest(1, least(p_limit, 1000)); r record;
BEGIN
  PERFORM set_config('app.role', 'superintendent', true);
  FOR d IN SELECT x.id FROM public.districts x JOIN public.district_student_photo_settings st ON st.district_id = x.id AND st.enabled ORDER BY x.id LOOP
    PERFORM set_config('app.district_id', d::text, true);
    FOR r IN
      SELECT DISTINCT ON (m.user_id) m.user_id AS uid, m.school_id AS sid FROM public.memberships m
       WHERE m.district_id = d AND m.status = 'active' AND m.role <> 'pupil'
         AND NOT EXISTS (SELECT 1 FROM public.user_profile_photos p WHERE p.user_id = m.user_id AND p.status IN ('approved', 'pending'))
         AND NOT EXISTS (SELECT 1 FROM public.user_photo_missing_notices n WHERE n.user_id = m.user_id AND n.week_start = date_trunc('week', now())::date)
       ORDER BY m.user_id, m.is_default DESC
    LOOP
      EXIT WHEN n >= lim;
      n := n + 1; district_id := d; school_id := r.sid; user_id := r.uid; RETURN NEXT;
    END LOOP;
    EXIT WHEN n >= lim;
  END LOOP;
  PERFORM set_config('app.district_id', coalesce(prior, ''), true);
  PERFORM set_config('app.role', coalesce(prior_role, ''), true);
END $$;

-- Stamp the week for one adult; true when this call stamped it (so the caller sends), false when they are no longer due.
CREATE FUNCTION eduos_user_photo_missing_stage(p_district uuid, p_user uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE got date; prior text := current_setting('app.district_id', true); prior_role text := current_setting('app.role', true);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.eduos_user_photo_missing_due(1000) d WHERE d.district_id = p_district AND d.user_id = p_user) THEN RETURN false; END IF;
  PERFORM set_config('app.role', 'superintendent', true);
  PERFORM set_config('app.district_id', p_district::text, true);
  INSERT INTO public.user_photo_missing_notices(district_id, user_id, week_start)
    VALUES (p_district, p_user, date_trunc('week', now())::date) ON CONFLICT DO NOTHING RETURNING week_start INTO got;
  PERFORM set_config('app.district_id', coalesce(prior, ''), true);
  PERFORM set_config('app.role', coalesce(prior_role, ''), true);
  RETURN got IS NOT NULL;
END $$;
REVOKE ALL ON FUNCTION eduos_user_photo_missing_due(integer), eduos_user_photo_missing_stage(uuid, uuid) FROM PUBLIC;
