-- OPS-11 slice 2b: fees and waivers for programs and field trips (owner
-- decision, 6 December: each district and school decides whether an activity
-- charges a fee and how fees are applied or waived). This slice records the
-- fee and the waivers; it does not collect money (that is a later slice).
--  * school_program_fees: one fee per activity (cents; 0 means no fee), set by
--    the school's principal or vice principal or the superintendent. Anyone at
--    the school can read it, as the activity itself.
--  * program_fee_waivers: a waiver for one child on one activity, up to the
--    fee, with a coded reason (no free text, so no child's circumstances are
--    written down). The leads and the child's own family read it; staff do not.
--    A waiver is ended, never deleted, and a child needs a request or a place
--    on the activity. What is owed is the fee less the live waiver.
CREATE TABLE school_program_fees (
  activity_id uuid PRIMARY KEY,
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  amount_cents integer NOT NULL CHECK (amount_cents BETWEEN 0 AND 500000),
  updated_by uuid NOT NULL REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id, activity_id) REFERENCES school_activities(district_id, school_id, id),
  UNIQUE (district_id, school_id, activity_id)
);

CREATE TABLE program_fee_waivers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  student_id uuid NOT NULL,
  waived_cents integer NOT NULL CHECK (waived_cents BETWEEN 1 AND 500000),
  reason text NOT NULL CHECK (reason IN ('financial_need', 'district_policy', 'other')),
  granted_by uuid NOT NULL REFERENCES users(id),
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ended_by uuid REFERENCES users(id),
  ended_at timestamptz,
  FOREIGN KEY (district_id, school_id, activity_id) REFERENCES school_program_fees(district_id, school_id, activity_id),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id),
  CHECK ((ended_by IS NULL) = (ended_at IS NULL))
);
CREATE UNIQUE INDEX program_fee_waivers_live ON program_fee_waivers(activity_id, student_id) WHERE ended_at IS NULL;
CREATE INDEX program_fee_waivers_student ON program_fee_waivers(district_id, student_id);

-- The activity must be a program or a field trip; the server clock and the caller are recorded.
CREATE FUNCTION eduos_program_fee_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (SELECT 1 FROM school_activities a WHERE a.id = NEW.activity_id
       AND a.district_id = NEW.district_id AND a.school_id = NEW.school_id AND a.kind IN ('program', 'field_trip')) THEN
    RAISE EXCEPTION 'the activity must be a program or a field trip' USING ERRCODE = '23514';
  END IF;
  NEW.updated_by = eduos_ctx_user();
  NEW.updated_at = clock_timestamp();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_program_fee_guard() FROM PUBLIC;
CREATE TRIGGER school_program_fees_guard BEFORE INSERT OR UPDATE ON school_program_fees
  FOR EACH ROW EXECUTE FUNCTION eduos_program_fee_guard();

-- A waiver is for a child with a request or a place, no more than the fee, and
-- it is only ever ended (once).
CREATE FUNCTION eduos_fee_waiver_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE fee integer;
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT amount_cents INTO fee FROM school_program_fees WHERE activity_id = NEW.activity_id;
    IF fee IS NULL OR NEW.waived_cents > fee THEN
      RAISE EXCEPTION 'a waiver cannot be more than the fee' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM program_enrollments e WHERE e.activity_id = NEW.activity_id AND e.student_id = NEW.student_id AND e.status IN ('requested', 'active'))
       AND NOT EXISTS (SELECT 1 FROM trip_permissions t WHERE t.activity_id = NEW.activity_id AND t.student_id = NEW.student_id AND t.status IN ('asked', 'granted')) THEN
      RAISE EXCEPTION 'the child has no request or place on this activity' USING ERRCODE = '23514';
    END IF;
    NEW.granted_by = eduos_ctx_user();
    NEW.granted_at = clock_timestamp();
    NEW.ended_by = NULL; NEW.ended_at = NULL;
  ELSE
    IF OLD.ended_at IS NOT NULL THEN RAISE EXCEPTION 'the waiver has ended' USING ERRCODE = '23514'; END IF;
    NEW.ended_by = eduos_ctx_user();
    NEW.ended_at = clock_timestamp();
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_fee_waiver_guard() FROM PUBLIC;
CREATE TRIGGER program_fee_waivers_guard BEFORE INSERT OR UPDATE ON program_fee_waivers
  FOR EACH ROW EXECUTE FUNCTION eduos_fee_waiver_guard();

ALTER TABLE school_program_fees ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_program_fees FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_program_fees
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY program_fee_read ON school_program_fees AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'it_admin') OR school_id = eduos_ctx_school());
CREATE POLICY program_fee_insert ON school_program_fees AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR eduos_program_lead(school_id));
CREATE POLICY program_fee_update ON school_program_fees AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_program_lead(school_id))
  WITH CHECK (eduos_is_table_owner() OR eduos_program_lead(school_id));

ALTER TABLE program_fee_waivers ENABLE ROW LEVEL SECURITY;
ALTER TABLE program_fee_waivers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON program_fee_waivers
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- The leads and the child's own family; the activity's staff do not see who is waived.
CREATE POLICY fee_waiver_read ON program_fee_waivers AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_program_lead(school_id) OR eduos_pickup_family(student_id));
CREATE POLICY fee_waiver_insert ON program_fee_waivers AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR eduos_program_lead(school_id));
CREATE POLICY fee_waiver_update ON program_fee_waivers AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_program_lead(school_id))
  WITH CHECK (eduos_is_table_owner() OR eduos_program_lead(school_id));

DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('school_program_fees');
    PERFORM eduos_close_to_chief_of_staff('program_fee_waivers');
  END IF;
END $$;
