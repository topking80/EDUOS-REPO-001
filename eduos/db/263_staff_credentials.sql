-- OPS-04 (backlog 2.2): staff credentials and certification expiry. A record
-- says a staff member holds a credential of a fixed kind until a date; it keeps
-- no licence numbers or documents. The people who review that account (db/241,
-- db/262: the district, or a school's principal for that school's staff; never
-- for oneself) record, renew and end them; each staff member reads their own.
-- A credential is renewed by ending it and recording a new one, so the history
-- stays and only one is live per person and kind. Nothing is deleted.
-- Reminders to the staff member and their principal are a later slice.

CREATE TABLE staff_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid, -- the staff member's school; null for district staff
  user_id uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('teaching_license', 'background_check', 'first_aid_cpr', 'commercial_driver_license', 'nursing_license',
                                     'food_handler', 'mandated_reporter_training', 'safety_training')),
  expires_on date NOT NULL,
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ended_by uuid REFERENCES users(id),
  ended_at timestamptz,
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK ((ended_by IS NULL) = (ended_at IS NULL))
);
CREATE UNIQUE INDEX staff_credentials_live ON staff_credentials(user_id, kind) WHERE ended_at IS NULL;
CREATE INDEX staff_credentials_expiry ON staff_credentials(district_id, expires_on) WHERE ended_at IS NULL;

-- Recording needs a staff account the caller reviews and an expiry within ten
-- years (past dates are allowed: it is then shown as expired); a credential is
-- only ever ended, once.
CREATE FUNCTION eduos_staff_credential_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m memberships;
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO m FROM memberships x WHERE x.user_id = NEW.user_id AND x.district_id = NEW.district_id AND eduos_access_reviewer(x)
      ORDER BY (x.status = 'active') DESC, x.school_id NULLS LAST LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'not a staff account you manage' USING ERRCODE = '23514'; END IF;
    IF NEW.expires_on > coalesce(eduos_school_today(m.school_id), current_date) + 3660 THEN
      RAISE EXCEPTION 'the expiry is more than ten years away' USING ERRCODE = '23514';
    END IF;
    NEW.school_id = m.school_id;
    NEW.recorded_by = eduos_ctx_user(); NEW.recorded_at = clock_timestamp();
    NEW.ended_by = NULL; NEW.ended_at = NULL;
    RETURN NEW;
  END IF;
  IF OLD.ended_at IS NOT NULL THEN RAISE EXCEPTION 'the credential has ended' USING ERRCODE = '23514'; END IF;
  NEW.ended_by = eduos_ctx_user();
  NEW.ended_at = clock_timestamp();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_staff_credential_guard() FROM PUBLIC;
CREATE TRIGGER staff_credentials_guard BEFORE INSERT OR UPDATE ON staff_credentials
  FOR EACH ROW EXECUTE FUNCTION eduos_staff_credential_guard();

ALTER TABLE staff_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_credentials FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON staff_credentials
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read: the people who manage the school's staff, and each person their own.
CREATE POLICY credential_read ON staff_credentials AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_checklist_lead(school_id) OR user_id = eduos_ctx_user());
-- (The guard already limits who can record; the policy repeats it as a second guard.)
CREATE POLICY credential_insert ON staff_credentials AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (recorded_by = eduos_ctx_user() AND eduos_checklist_lead(school_id)));
CREATE POLICY credential_end ON staff_credentials AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_checklist_lead(school_id))
  WITH CHECK (eduos_is_table_owner() OR eduos_checklist_lead(school_id));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('staff_credentials');
  END IF;
END $$;
