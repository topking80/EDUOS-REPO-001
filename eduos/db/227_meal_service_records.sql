-- OPS-09 slice 1: meal service at the line. Lunch staff record a served meal
-- (breakfast, lunch, snack or supper) for a learner at their own school, on
-- the school's own day; a learner has at most one reimbursable meal per
-- service per school day. A mistake is voided with a reason code, never
-- deleted or edited. Counts per service come from these rows.
--
-- Readers: lunch staff and the principal or vice principal at the school;
-- the superintendent and district IT across the district. Nobody else: not
-- teachers, families, learners or the chief of staff.
--
-- Not in this slice (OPS-09/OPS-10 later): prices, meal accounts and charges,
-- and free/reduced eligibility. Nothing here records or implies eligibility.

-- The signed-in lunch staff member at this school, with an active account and
-- an active lunch_staff membership there.
CREATE FUNCTION eduos_meal_staff(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_ctx_role() = 'lunch_staff' AND p_school = eduos_ctx_school() AND EXISTS (
    SELECT 1
    FROM users u
    JOIN memberships m ON m.user_id = u.id
    WHERE u.id = eduos_ctx_user()
      AND u.status = 'active'
      AND m.district_id = eduos_ctx_district()
      AND m.school_id = p_school
      AND m.status = 'active'
      AND m.role = 'lunch_staff'
      AND m.role = eduos_ctx_membership_role()
  )
$$;
REVOKE ALL ON FUNCTION eduos_meal_staff(uuid) FROM PUBLIC;

-- Who may read meal service at a school: its lunch staff, its principal or
-- vice principal, or a district superintendent or IT administrator.
CREATE FUNCTION eduos_meal_reader(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_meal_staff(p_school) OR EXISTS (
    SELECT 1
    FROM users u
    JOIN memberships m ON m.user_id = u.id
    WHERE u.id = eduos_ctx_user()
      AND u.status = 'active'
      AND m.district_id = eduos_ctx_district()
      AND m.status = 'active'
      AND m.role = eduos_ctx_membership_role()
      AND (
        (eduos_ctx_role() IN ('superintendent', 'it_admin') AND m.role = eduos_ctx_role() AND m.school_id IS NULL)
        OR (eduos_ctx_role() = 'principal' AND m.role IN ('principal', 'vice_principal')
          AND m.school_id = p_school AND p_school = eduos_ctx_school())
      )
  )
$$;
REVOKE ALL ON FUNCTION eduos_meal_reader(uuid) FROM PUBLIC;

CREATE TABLE meal_service_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  service_date date NOT NULL,
  meal_service text NOT NULL CHECK (meal_service IN ('breakfast', 'lunch', 'snack', 'supper')),
  status text NOT NULL DEFAULT 'served' CHECK (status IN ('served', 'voided')),
  served_by uuid NOT NULL REFERENCES users(id),
  served_at timestamptz NOT NULL DEFAULT now(),
  voided_by uuid REFERENCES users(id),
  voided_at timestamptz,
  void_reason text CHECK (void_reason IN ('duplicate', 'wrong_learner', 'not_taken', 'other')),
  CHECK ((status = 'served') = (voided_by IS NULL AND voided_at IS NULL AND void_reason IS NULL)),
  CHECK (voided_at IS NULL OR voided_at >= served_at),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, school_id, student_id) REFERENCES students(district_id, school_id, id) ON DELETE CASCADE
);
-- One reimbursable meal per learner per service per school day.
CREATE UNIQUE INDEX meal_service_one_served ON meal_service_records (district_id, student_id, service_date, meal_service)
  WHERE status = 'served';
CREATE INDEX meal_service_school_day ON meal_service_records (district_id, school_id, service_date, meal_service);

CREATE FUNCTION eduos_meal_service_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'served' OR NEW.voided_by IS NOT NULL OR NEW.voided_at IS NOT NULL OR NEW.void_reason IS NOT NULL
      OR NEW.served_by IS DISTINCT FROM eduos_ctx_user() THEN
      RAISE EXCEPTION 'invalid meal insert' USING ERRCODE = '23514';
    END IF;
    IF NEW.service_date IS DISTINCT FROM eduos_school_today(NEW.school_id) THEN
      RAISE EXCEPTION 'meal date must be the school day' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.district_id = NEW.district_id
                     AND s.school_id = NEW.school_id AND s.records_deleted_at IS NULL) THEN
      RAISE EXCEPTION 'learner not at this school' USING ERRCODE = '23514';
    END IF;
    NEW.served_at = now();
    RETURN NEW;
  END IF;
  IF ROW(NEW.district_id, NEW.school_id, NEW.student_id, NEW.service_date, NEW.meal_service, NEW.served_by, NEW.served_at)
    IS DISTINCT FROM ROW(OLD.district_id, OLD.school_id, OLD.student_id, OLD.service_date, OLD.meal_service, OLD.served_by, OLD.served_at) THEN
    RAISE EXCEPTION 'immutable meal fields' USING ERRCODE = '23514';
  END IF;
  IF OLD.status <> 'served' OR NEW.status <> 'voided' THEN
    RAISE EXCEPTION 'invalid meal transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.void_reason IS NULL OR NEW.voided_by IS DISTINCT FROM eduos_ctx_user() THEN
    RAISE EXCEPTION 'invalid meal void' USING ERRCODE = '23514';
  END IF;
  IF OLD.service_date IS DISTINCT FROM eduos_school_today(OLD.school_id) THEN
    RAISE EXCEPTION 'meal void only on the school day' USING ERRCODE = '23514';
  END IF;
  NEW.voided_at = now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_meal_service_guard() FROM PUBLIC;
CREATE TRIGGER meal_service_records_guard
  BEFORE INSERT OR UPDATE ON meal_service_records
  FOR EACH ROW EXECUTE FUNCTION eduos_meal_service_guard();

ALTER TABLE meal_service_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE meal_service_records FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON meal_service_records
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY meal_read ON meal_service_records AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_meal_reader(school_id));
CREATE POLICY meal_insert ON meal_service_records AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_meal_staff(school_id) AND served_by = eduos_ctx_user()));
CREATE POLICY meal_update ON meal_service_records AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_meal_staff(school_id))
  WITH CHECK (eduos_is_table_owner() OR (eduos_meal_staff(school_id) AND voided_by = eduos_ctx_user()));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('meal_service_records');
  END IF;
END $$;
