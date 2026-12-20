-- ATH-14 part C, step A: the athletic trainer (or medical examiner) school
-- membership role (docs/ATH-14-ATHLETIC-DIRECTOR-DASHBOARD-REQUIREMENTS.md,
-- section 7d, answer 4). It belongs to one school and is closed by default,
-- like the volunteer (db/259): every table with row security is shut to the
-- role except its own account rows and its own notifications, so nothing
-- about a child, a family or a member of staff opens to a trainer unless a
-- later migration opens it on purpose (the medical action cards for
-- traveling teams). It is never a Health Office reader for anything else.

-- ---------------------------------------------------------------- the role
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = 'memberships'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%school_secretary%'
  LOOP EXECUTE format('ALTER TABLE memberships DROP CONSTRAINT %I', r.conname); END LOOP;
  ALTER TABLE memberships ADD CONSTRAINT memberships_role_340_check CHECK (role IN
   ('superintendent','it_admin','chief_of_staff','principal','vice_principal','teacher','parent','pupil','driver','sro','librarian','counselor','nurse','maintenance','lunch_staff','coach','school_secretary','volunteer','athletic_trainer'));
END $$;
ALTER TABLE memberships ADD CONSTRAINT memberships_athletic_trainer_has_school CHECK (role <> 'athletic_trainer' OR school_id IS NOT NULL);

-- ------------------------------------------------------ closed by default
CREATE FUNCTION eduos_close_to_athletic_trainer(p_table regclass) RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS no_athletic_trainer ON %s', p_table);
  EXECUTE format($p$CREATE POLICY no_athletic_trainer ON %s AS RESTRICTIVE FOR ALL
    USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'athletic_trainer')
    WITH CHECK ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'athletic_trainer')$p$, p_table);
END $$;
REVOKE ALL ON FUNCTION eduos_close_to_athletic_trainer(regclass) FROM PUBLIC;
-- Every later table already calls this (test/integration/rls-coverage.test.js),
-- so it now closes the table to the athletic trainer as well.
CREATE OR REPLACE FUNCTION eduos_close_to_chief_of_staff(p_table regclass) RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS no_chief_of_staff ON %s', p_table);
  EXECUTE format($p$CREATE POLICY no_chief_of_staff ON %s AS RESTRICTIVE FOR ALL
    USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'chief_of_staff')
    WITH CHECK ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'chief_of_staff')$p$, p_table);
  PERFORM eduos_close_to_volunteer(p_table);
  PERFORM eduos_close_to_athletic_trainer(p_table);
END $$;
-- Tables that call only eduos_close_to_volunteer (db/291) are covered here too.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT k.oid::regclass AS rel FROM pg_class k JOIN pg_namespace n ON n.oid = k.relnamespace AND n.nspname = 'public'
            WHERE k.relkind = 'r' AND k.relrowsecurity
              AND k.relname NOT IN ('districts','schools','branding_profiles','user_preferences','notification_outbox','users','memberships','district_users','audit_events')
  LOOP PERFORM eduos_close_to_athletic_trainer(t.rel); END LOOP;
END $$;

-- Accounts: a trainer reads and changes only their own rows, and writes (never reads) the audit log.
CREATE POLICY athletic_trainer_own_only ON users AS RESTRICTIVE FOR SELECT
  USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'athletic_trainer' OR id = (SELECT eduos_ctx_user()));
CREATE POLICY athletic_trainer_own_only ON memberships AS RESTRICTIVE FOR SELECT
  USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'athletic_trainer' OR user_id = (SELECT eduos_ctx_user()));
CREATE POLICY athletic_trainer_own_only ON district_users AS RESTRICTIVE FOR SELECT
  USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'athletic_trainer' OR user_id = (SELECT eduos_ctx_user()));
CREATE POLICY athletic_trainer_writes_only ON audit_events AS RESTRICTIVE FOR SELECT
  USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'athletic_trainer');
CREATE POLICY athletic_trainer_no_account_changes ON users AS RESTRICTIVE FOR UPDATE
  USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'athletic_trainer' OR id = (SELECT eduos_ctx_user()));
CREATE POLICY athletic_trainer_no_membership_changes ON memberships AS RESTRICTIVE FOR UPDATE
  USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'athletic_trainer');
