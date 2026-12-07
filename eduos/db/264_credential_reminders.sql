-- OPS-04 (backlog 2.2) reminders: a job tells a staff member and their school's
-- principal and vice principals when a live credential (db/263) is 60 days or
-- less from expiring, and again when it has expired. Each stage is sent once per
-- credential (renewing records a new credential, so it gets its own reminders).
-- The notice is neutral: no credential kind and no name; the details stay in
-- EduOS. District staff (no school) are told themselves only. The job is the
-- table owner; the runtime role has no access to the reminder rows.

CREATE TABLE staff_credential_reminders (
  credential_id uuid NOT NULL REFERENCES staff_credentials(id),
  district_id uuid NOT NULL REFERENCES districts(id),
  stage text NOT NULL CHECK (stage IN ('expiring', 'expired')),
  sent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (credential_id, stage)
);
ALTER TABLE staff_credential_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_credential_reminders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON staff_credential_reminders
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- (The runtime role has no privilege on the table; the policy is a second guard.)
CREATE POLICY reminders_owner_only ON staff_credential_reminders AS RESTRICTIVE
  USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('staff_credential_reminders');
  END IF;
END $$;

-- The job's due list, across districts: live credentials whose current stage
-- (on the school's date at p_now) has not been sent, for a person who still has
-- active access.
CREATE FUNCTION eduos_credential_reminders_due(p_now timestamptz, p_limit integer DEFAULT 200)
RETURNS TABLE(district_id uuid, credential_id uuid, stage text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid; s record; prior text := current_setting('app.district_id', true); prior_role text := current_setting('app.role', true); n integer := 0; lim integer := greatest(1, least(p_limit, 1000));
BEGIN
  PERFORM set_config('app.role', 'superintendent', true);
  FOR d IN SELECT id FROM public.districts ORDER BY id LOOP
    PERFORM set_config('app.district_id', d::text, true);
    FOR s IN
      SELECT c.id, CASE WHEN c.expires_on < t.today THEN 'expired' ELSE 'expiring' END AS stage
        FROM public.staff_credentials c
        LEFT JOIN public.schools sc ON sc.id = c.school_id
        CROSS JOIN LATERAL (SELECT (p_now AT TIME ZONE coalesce((SELECT z.name FROM pg_timezone_names z WHERE z.name = sc.timezone), 'UTC'))::date AS today) t
       WHERE c.district_id = d AND c.ended_at IS NULL AND c.expires_on <= t.today + 60
         AND EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id = c.user_id AND m.district_id = d AND m.status = 'active')
         AND NOT EXISTS (SELECT 1 FROM public.staff_credential_reminders r WHERE r.credential_id = c.id
                           AND r.stage = CASE WHEN c.expires_on < t.today THEN 'expired' ELSE 'expiring' END)
       ORDER BY c.expires_on, c.id LIMIT lim - n LOOP
      district_id := d; credential_id := s.id; stage := s.stage;
      n := n + 1;
      RETURN NEXT;
    END LOOP;
    EXIT WHEN n >= lim;
  END LOOP;
  PERFORM set_config('app.district_id', coalesce(prior, ''), true);
  PERFORM set_config('app.role', coalesce(prior_role, ''), true);
END $$;

-- Stamp one reminder (once) and return who to tell: the staff member, and for
-- school staff the school's principal and vice principals (district staff have
-- no school, so none match). Nobody is returned
-- a second time, or for a credential that has ended.
CREATE FUNCTION eduos_credential_reminder_stage(p_district uuid, p_credential uuid, p_stage text)
RETURNS TABLE(school_id uuid, user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE prior text := current_setting('app.district_id', true); prior_role text := current_setting('app.role', true); got uuid; c public.staff_credentials;
BEGIN
  IF p_stage NOT IN ('expiring', 'expired') THEN RAISE EXCEPTION 'invalid_stage' USING ERRCODE = '22023'; END IF;
  PERFORM set_config('app.district_id', p_district::text, true);
  PERFORM set_config('app.role', 'superintendent', true);
  SELECT * INTO c FROM public.staff_credentials x WHERE x.id = p_credential AND x.district_id = p_district AND x.ended_at IS NULL;
  IF FOUND THEN
    INSERT INTO public.staff_credential_reminders(credential_id, district_id, stage) VALUES (c.id, p_district, p_stage)
      ON CONFLICT DO NOTHING RETURNING credential_id INTO got;
    IF got IS NOT NULL THEN
      RETURN QUERY SELECT c.school_id, u.uid FROM (
        SELECT m.user_id AS uid FROM public.memberships m WHERE m.user_id = c.user_id AND m.district_id = p_district AND m.status = 'active'
        UNION SELECT m.user_id FROM public.memberships m
         WHERE m.district_id = p_district AND m.school_id = c.school_id AND m.role IN ('principal', 'vice_principal') AND m.status = 'active') u;
    END IF;
  END IF;
  PERFORM set_config('app.district_id', coalesce(prior, ''), true);
  PERFORM set_config('app.role', coalesce(prior_role, ''), true);
END $$;
REVOKE ALL ON FUNCTION eduos_credential_reminders_due(timestamptz, integer), eduos_credential_reminder_stage(uuid, uuid, text) FROM PUBLIC;
