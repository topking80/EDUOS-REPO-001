-- OPS-11 slice 5a: the volunteer (owner decisions, 6 December). A volunteer
-- helps with a club, team, program or field trip (a chaperone) and is closed
-- by default, like the chief of staff (db/186): every table with row security
-- is shut to the role except the few it needs, so nothing about a child, a
-- family or a member of staff opens to a volunteer unless a later migration
-- opens it on purpose (the limited view and the district's access log are
-- slice 5b). A volunteer belongs to one school. The school's principal or vice
-- principal certifies them with an expiry, then assigns them to activities;
-- they are kept apart from the activity's staff list so a volunteer never
-- receives what that list receives.

-- ---------------------------------------------------------------- the role
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = 'memberships'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%school_secretary%'
  LOOP EXECUTE format('ALTER TABLE memberships DROP CONSTRAINT %I', r.conname); END LOOP;
  ALTER TABLE memberships ADD CONSTRAINT memberships_role_259_check CHECK (role IN
   ('superintendent','it_admin','chief_of_staff','principal','vice_principal','teacher','parent','pupil','driver','sro','librarian','counselor','nurse','maintenance','lunch_staff','coach','school_secretary','volunteer'));
END $$;
ALTER TABLE memberships ADD CONSTRAINT memberships_volunteer_has_school CHECK (role <> 'volunteer' OR school_id IS NOT NULL);

-- ------------------------------------------------------ closed by default
CREATE FUNCTION eduos_close_to_volunteer(p_table regclass) RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS no_volunteer ON %s', p_table);
  EXECUTE format($p$CREATE POLICY no_volunteer ON %s AS RESTRICTIVE FOR ALL
    USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'volunteer')
    WITH CHECK ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'volunteer')$p$, p_table);
END $$;
REVOKE ALL ON FUNCTION eduos_close_to_volunteer(regclass) FROM PUBLIC;
-- Every later table already calls this (test/integration/rls-coverage.test.js),
-- so it now closes the table to the volunteer as well.
CREATE OR REPLACE FUNCTION eduos_close_to_chief_of_staff(p_table regclass) RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS no_chief_of_staff ON %s', p_table);
  EXECUTE format($p$CREATE POLICY no_chief_of_staff ON %s AS RESTRICTIVE FOR ALL
    USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'chief_of_staff')
    WITH CHECK ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'chief_of_staff')$p$, p_table);
  PERFORM eduos_close_to_volunteer(p_table);
END $$;
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT k.oid::regclass AS rel FROM pg_class k JOIN pg_namespace n ON n.oid = k.relnamespace AND n.nspname = 'public'
            WHERE k.relkind = 'r' AND k.relrowsecurity
              AND k.relname NOT IN ('districts','schools','branding_profiles','user_preferences','notification_outbox','users','memberships','district_users','audit_events')
  LOOP PERFORM eduos_close_to_volunteer(t.rel); END LOOP;
END $$;

-- Accounts: a volunteer reads and changes only their own rows, and writes (never reads) the audit log.
CREATE POLICY volunteer_own_only ON users AS RESTRICTIVE FOR SELECT
  USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'volunteer' OR id = (SELECT eduos_ctx_user()));
CREATE POLICY volunteer_own_only ON memberships AS RESTRICTIVE FOR SELECT
  USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'volunteer' OR user_id = (SELECT eduos_ctx_user()));
CREATE POLICY volunteer_own_only ON district_users AS RESTRICTIVE FOR SELECT
  USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'volunteer' OR user_id = (SELECT eduos_ctx_user()));
CREATE POLICY volunteer_writes_only ON audit_events AS RESTRICTIVE FOR SELECT
  USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'volunteer');
CREATE POLICY volunteer_no_account_changes ON users AS RESTRICTIVE FOR UPDATE
  USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'volunteer' OR id = (SELECT eduos_ctx_user()));
CREATE POLICY volunteer_no_membership_changes ON memberships AS RESTRICTIVE FOR UPDATE
  USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') <> 'volunteer');

-- ------------------------------------------------------- certifications
-- One live certification per volunteer and school, with an expiry judged on the
-- school's own date. Ended, never deleted; to renew, end it and certify again.
CREATE TABLE volunteer_certifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  expires_on date NOT NULL,
  certified_by uuid NOT NULL REFERENCES users(id),
  certified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ended_by uuid REFERENCES users(id),
  ended_at timestamptz,
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK ((ended_by IS NULL) = (ended_at IS NULL))
);
CREATE UNIQUE INDEX volunteer_certifications_live ON volunteer_certifications(school_id, user_id) WHERE ended_at IS NULL;
CREATE INDEX volunteer_certifications_user ON volunteer_certifications(district_id, user_id);

CREATE TABLE activity_volunteers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  assigned_by uuid NOT NULL REFERENCES users(id),
  assigned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ended_by uuid REFERENCES users(id),
  ended_at timestamptz,
  FOREIGN KEY (district_id, school_id, activity_id) REFERENCES school_activities(district_id, school_id, id),
  CHECK ((ended_by IS NULL) = (ended_at IS NULL))
);
CREATE UNIQUE INDEX activity_volunteers_live ON activity_volunteers(activity_id, user_id) WHERE ended_at IS NULL;
CREATE INDEX activity_volunteers_user ON activity_volunteers(district_id, user_id);

-- A certification is for an active volunteer at the school, expires in the
-- future (within three years) on the school's own date, and is only ever ended.
CREATE FUNCTION eduos_volunteer_certification_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE today date;
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    today := eduos_school_today(NEW.school_id);
    IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = NEW.user_id AND m.district_id = NEW.district_id
                     AND m.school_id = NEW.school_id AND m.role = 'volunteer' AND m.status = 'active') THEN
      RAISE EXCEPTION 'not an active volunteer at this school' USING ERRCODE = '23514';
    END IF;
    IF NEW.expires_on <= today OR NEW.expires_on > today + 1096 THEN
      RAISE EXCEPTION 'the expiry must be in the future, within three years' USING ERRCODE = '23514';
    END IF;
    NEW.certified_by = eduos_ctx_user();
    NEW.certified_at = clock_timestamp();
    NEW.ended_by = NULL; NEW.ended_at = NULL;
  ELSE
    IF OLD.ended_at IS NOT NULL THEN RAISE EXCEPTION 'the certification has ended' USING ERRCODE = '23514'; END IF;
    NEW.ended_by = eduos_ctx_user();
    NEW.ended_at = clock_timestamp();
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_volunteer_certification_guard() FROM PUBLIC;
CREATE TRIGGER volunteer_certifications_guard BEFORE INSERT OR UPDATE ON volunteer_certifications
  FOR EACH ROW EXECUTE FUNCTION eduos_volunteer_certification_guard();

-- An assignment needs a live, unexpired certification at the school.
CREATE FUNCTION eduos_activity_volunteer_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM volunteer_certifications c WHERE c.school_id = NEW.school_id AND c.user_id = NEW.user_id
                     AND c.ended_at IS NULL AND c.expires_on >= eduos_school_today(NEW.school_id)) THEN
      RAISE EXCEPTION 'the volunteer has no live certification' USING ERRCODE = '23514';
    END IF;
    NEW.assigned_by = eduos_ctx_user();
    NEW.assigned_at = clock_timestamp();
    NEW.ended_by = NULL; NEW.ended_at = NULL;
  ELSE
    IF OLD.ended_at IS NOT NULL THEN RAISE EXCEPTION 'the assignment has ended' USING ERRCODE = '23514'; END IF;
    NEW.ended_by = eduos_ctx_user();
    NEW.ended_at = clock_timestamp();
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_activity_volunteer_guard() FROM PUBLIC;
CREATE TRIGGER activity_volunteers_guard BEFORE INSERT OR UPDATE ON activity_volunteers
  FOR EACH ROW EXECUTE FUNCTION eduos_activity_volunteer_guard();

ALTER TABLE volunteer_certifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE volunteer_certifications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON volunteer_certifications
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- The school's leads, and the volunteer's own.
CREATE POLICY volunteer_cert_read ON volunteer_certifications AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_program_lead(school_id) OR user_id = eduos_ctx_user());
CREATE POLICY volunteer_cert_insert ON volunteer_certifications AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR eduos_program_lead(school_id));
CREATE POLICY volunteer_cert_update ON volunteer_certifications AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_program_lead(school_id))
  WITH CHECK (eduos_is_table_owner() OR eduos_program_lead(school_id));

ALTER TABLE activity_volunteers ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_volunteers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON activity_volunteers
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- The school's leads, the activity's staff, and the volunteer's own.
CREATE POLICY activity_volunteer_read ON activity_volunteers AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_program_lead(school_id) OR eduos_is_activity_staff(activity_id) OR user_id = eduos_ctx_user());
CREATE POLICY activity_volunteer_insert ON activity_volunteers AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR eduos_program_lead(school_id));
CREATE POLICY activity_volunteer_update ON activity_volunteers AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_program_lead(school_id))
  WITH CHECK (eduos_is_table_owner() OR eduos_program_lead(school_id));

-- Closed to the chief of staff as every table is; open to the volunteer for their own rows only.
DO $$ BEGIN
  PERFORM eduos_close_to_chief_of_staff('volunteer_certifications');
  PERFORM eduos_close_to_chief_of_staff('activity_volunteers');
END $$;
DROP POLICY no_volunteer ON volunteer_certifications;
DROP POLICY no_volunteer ON activity_volunteers;
