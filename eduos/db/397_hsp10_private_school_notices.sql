-- HSP-10 reminders (docs/HSP-10-PRIVATE-SCHOOL-EMPLOYEES-REQUIREMENTS.md, owner decision 6 of 8 December; in the app only, 24 December).
-- A job (src/ps-credential-reminders.js) tells the person an approved private-school credential (db/329) belongs to, and the
-- school's administrators and HR representatives, when it is 60 days or less from expiring and again when it has expired.
-- Each stage is sent once per credential, in the same statement that stamps it. A private school has no district, so the
-- district outbox (notification_outbox) can't carry these: they go to ps_notices, an in-app list per membership.
-- The notice is neutral, as OPS-04's (db/264): no credential kind, number, issuer or person's name; the details stay in the
-- employee record screens. Notices are deleted 90 days after they're created, by the same job.
-- Only the definers below write either table; the runtime role reads and marks read its own notices, and has no access to the stamps.

CREATE TABLE ps_credential_reminders (
  credential_id uuid NOT NULL REFERENCES ps_employee_credentials(id),
  school_id uuid NOT NULL REFERENCES private_schools(id),
  stage text NOT NULL CHECK (stage IN ('expiring', 'expired')),
  sent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (credential_id, stage)
);

CREATE TABLE ps_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES private_schools(id),
  membership_id uuid NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 300),
  ref_type text NOT NULL CHECK (ref_type IN ('employee_credential')),
  ref_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  FOREIGN KEY (school_id, membership_id) REFERENCES private_school_memberships(school_id, id)
);
CREATE INDEX ps_notices_recipient ON ps_notices(membership_id, created_at DESC);
CREATE INDEX ps_notices_created ON ps_notices(created_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ps_credential_reminders', 'ps_notices'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY school_isolation ON %I
      USING (eduos_is_table_owner() OR school_id = eduos_ctx_private_school())
      WITH CHECK (eduos_is_table_owner() OR school_id = eduos_ctx_private_school())$p$, t);
    EXECUTE format($p$CREATE POLICY members_only ON %I AS RESTRICTIVE
      USING (CASE WHEN eduos_is_table_owner() THEN true ELSE cardinality(eduos_ps_roles()) > 0 END)$p$, t);
  END LOOP;
END $$;
-- (The runtime role has no privilege on the stamps; the policy is a second guard.)
CREATE POLICY reminders_owner_only ON ps_credential_reminders AS RESTRICTIVE
  USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
-- A person reads, and marks read, only the notices addressed to the membership their session is for.
CREATE POLICY recipient_only ON ps_notices AS RESTRICTIVE
  USING (CASE WHEN eduos_is_table_owner() THEN true ELSE membership_id = eduos_ctx_ps_membership() END)
  WITH CHECK (CASE WHEN eduos_is_table_owner() THEN true ELSE membership_id = eduos_ctx_ps_membership() END);
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('ps_credential_reminders');
    PERFORM eduos_close_to_chief_of_staff('ps_notices');
  END IF;
END $$;

-- The job's due list, across private schools: approved credentials whose current stage (on the school's date at p_now) has not
-- been sent, for a person whose membership is still active, in a school that is open.
CREATE FUNCTION eduos_ps_credential_reminders_due(p_now timestamptz, p_limit integer DEFAULT 200)
RETURNS TABLE(school_id uuid, credential_id uuid, stage text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.school_id, c.id, s.stage
    FROM public.ps_employee_credentials c
    JOIN public.private_schools p ON p.id = c.school_id AND p.status IN ('pending_verification', 'active', 'closing')
    JOIN public.private_school_memberships m ON m.id = c.membership_id AND m.school_id = c.school_id AND m.status = 'active'
    CROSS JOIN LATERAL (SELECT (p_now AT TIME ZONE coalesce((SELECT z.name FROM pg_timezone_names z WHERE z.name = p.time_zone), 'UTC'))::date AS today) t
    CROSS JOIN LATERAL (SELECT CASE WHEN c.expires_on < t.today THEN 'expired' ELSE 'expiring' END AS stage) s
   WHERE c.status = 'approved' AND c.expires_on IS NOT NULL AND c.expires_on <= t.today + 60
     AND NOT EXISTS (SELECT 1 FROM public.ps_credential_reminders r WHERE r.credential_id = c.id AND r.stage = s.stage)
   ORDER BY c.expires_on, c.id
   LIMIT greatest(1, least(p_limit, 1000))
$$;

-- Stamp one reminder (once) and write its notices: to the person's own membership, and to every active school administrator
-- and HR representative of the same school. Returns how many notices were written: 0 a second time, or for a credential that
-- isn't approved, has no expiry date, or whose person or school is no longer active.
CREATE FUNCTION eduos_ps_credential_reminder_stage(p_credential uuid, p_stage text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c public.ps_employee_credentials; got uuid; n integer := 0;
BEGIN
  IF p_stage IS NULL OR p_stage NOT IN ('expiring', 'expired') THEN RAISE EXCEPTION 'invalid_stage' USING ERRCODE = '22023'; END IF;
  SELECT x.* INTO c FROM public.ps_employee_credentials x
    JOIN public.private_schools p ON p.id = x.school_id AND p.status IN ('pending_verification', 'active', 'closing')
    JOIN public.private_school_memberships m ON m.id = x.membership_id AND m.school_id = x.school_id AND m.status = 'active'
   WHERE x.id = p_credential AND x.status = 'approved' AND x.expires_on IS NOT NULL;
  IF NOT FOUND THEN RETURN 0; END IF;
  INSERT INTO public.ps_credential_reminders(credential_id, school_id, stage) VALUES (c.id, c.school_id, p_stage)
    ON CONFLICT DO NOTHING RETURNING credential_id INTO got;
  IF got IS NULL THEN RETURN 0; END IF;
  INSERT INTO public.ps_notices(school_id, membership_id, title, body, ref_type, ref_id)
  SELECT c.school_id, m.id, 'Please check EduOS', 'Open EduOS to see an item that needs attention.', 'employee_credential', c.id
    FROM public.private_school_memberships m
   WHERE m.school_id = c.school_id AND m.status = 'active' AND (m.id = c.membership_id OR m.role = 'school_admin' OR m.hr_representative);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Retention: delete notices 90 days after they were created (by the clock, not a caller's date). Returns how many went.
CREATE FUNCTION eduos_ps_notices_expire() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  DELETE FROM public.ps_notices WHERE created_at < now() - interval '90 days';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION eduos_ps_credential_reminders_due(timestamptz, integer), eduos_ps_credential_reminder_stage(uuid, text), eduos_ps_notices_expire() FROM PUBLIC;

-- Owner, 24 December 2026: remind only for credentials that expire from now on. A credential that had already expired when
-- this migration ran is stamped for both stages here, so the first run after deploy sends nothing about it. One expiring
-- within 60 days still gets its "expiring" and later its "expired" notice.
INSERT INTO ps_credential_reminders(credential_id, school_id, stage)
SELECT c.id, c.school_id, s.stage
  FROM ps_employee_credentials c CROSS JOIN (VALUES ('expiring'), ('expired')) s(stage)
 WHERE c.expires_on IS NOT NULL AND c.expires_on < current_date
ON CONFLICT DO NOTHING;
