-- SAFE-08 slice 3: one neutral reminder for each lapsed staff verification.
CREATE TABLE emergency_contact_check_reminders (
  check_id uuid PRIMARY KEY REFERENCES emergency_contact_checks(id) ON DELETE CASCADE,
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
ALTER TABLE emergency_contact_check_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE emergency_contact_check_reminders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON emergency_contact_check_reminders
  USING (eduos_is_table_owner() OR district_id=eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id=eduos_ctx_district());
CREATE POLICY contact_check_reminders_owner_only ON emergency_contact_check_reminders AS RESTRICTIVE
  USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('emergency_contact_check_reminders');
  END IF;
END $$;

CREATE FUNCTION eduos_contact_check_reminders_due(p_limit integer DEFAULT 200)
RETURNS TABLE(district_id uuid, check_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid; r record; prior text := current_setting('app.district_id', true); prior_role text := current_setting('app.role', true); n integer := 0; lim integer := greatest(1, least(p_limit, 1000));
BEGIN
  PERFORM set_config('app.role','superintendent',true);
  FOR d IN SELECT id FROM public.districts ORDER BY id LOOP
    PERFORM set_config('app.district_id',d::text,true);
    FOR r IN
      WITH latest AS (
        SELECT DISTINCT ON (student_id) c.* FROM public.emergency_contact_checks c
         WHERE c.district_id=d AND c.kind='staff_verified'
         ORDER BY c.student_id,c.checked_at DESC,c.id DESC
      )
      SELECT c.id, c.district_id
        FROM latest c JOIN public.students s ON s.id=c.student_id AND s.district_id=c.district_id
       WHERE c.checked_at < coalesce(public.eduos_emergency_contact_effective_change(c.student_id,c.district_id), '-infinity'::timestamptz)
         AND EXISTS (SELECT 1 FROM public.memberships lm WHERE lm.district_id=d AND lm.school_id=s.school_id
           AND lm.role IN ('principal','vice_principal') AND lm.status='active')
         AND NOT EXISTS (SELECT 1 FROM public.emergency_contact_check_reminders x WHERE x.check_id=c.id)
       ORDER BY c.student_id,c.checked_at DESC,c.id
       LIMIT lim-n
    LOOP
      district_id := d; check_id := r.id; n := n+1; RETURN NEXT;
    END LOOP;
    EXIT WHEN n>=lim;
  END LOOP;
  PERFORM set_config('app.district_id',coalesce(prior,''),true);
  PERFORM set_config('app.role',coalesce(prior_role,''),true);
END $$;

CREATE FUNCTION eduos_contact_check_reminder_stage(p_district uuid,p_check uuid)
RETURNS TABLE(school_id uuid,user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE prior text := current_setting('app.district_id',true); prior_role text := current_setting('app.role',true); c public.emergency_contact_checks; current_school uuid; got uuid;
BEGIN
  PERFORM set_config('app.district_id',p_district::text,true);
  PERFORM set_config('app.role','superintendent',true);
  SELECT x.* INTO c FROM public.emergency_contact_checks x
    JOIN public.students s ON s.id=x.student_id AND s.district_id=x.district_id
   WHERE x.id=p_check AND x.district_id=p_district AND x.kind='staff_verified'
     AND x.checked_at < coalesce(public.eduos_emergency_contact_effective_change(x.student_id,x.district_id),'-infinity'::timestamptz)
     AND NOT EXISTS (SELECT 1 FROM public.emergency_contact_checks newer WHERE newer.student_id=x.student_id
       AND newer.district_id=x.district_id AND newer.kind='staff_verified'
       AND (newer.checked_at,newer.id)>(x.checked_at,x.id))
     AND EXISTS (SELECT 1 FROM public.memberships m WHERE m.district_id=p_district AND m.school_id=s.school_id
       AND m.role IN ('principal','vice_principal') AND m.status='active');
  IF FOUND THEN
    SELECT s.school_id INTO current_school FROM public.students s WHERE s.id=c.student_id AND s.district_id=p_district;
    INSERT INTO public.emergency_contact_check_reminders(check_id,district_id,school_id)
      VALUES(c.id,p_district,current_school) ON CONFLICT DO NOTHING RETURNING check_id INTO got;
    IF got IS NOT NULL THEN
      RETURN QUERY SELECT current_school,m.user_id FROM public.memberships m
       WHERE m.district_id=p_district AND m.school_id=current_school
         AND m.role IN ('principal','vice_principal') AND m.status='active';
    END IF;
  END IF;
  PERFORM set_config('app.district_id',coalesce(prior,''),true);
  PERFORM set_config('app.role',coalesce(prior_role,''),true);
END $$;
REVOKE ALL ON FUNCTION eduos_contact_check_reminders_due(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_contact_check_reminder_stage(uuid,uuid) FROM PUBLIC;
