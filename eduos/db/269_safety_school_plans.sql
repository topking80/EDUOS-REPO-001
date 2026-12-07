-- SAFE-10 (backlog 4.11), slice 2: school-specific emergency response plans. A
-- school's leaders (the principal and vice principal; the superintendent for any
-- school of the district) publish a plan for one of the incident kinds (lockdown,
-- shelter, evacuate, hold). Each publication is a new version, appended and never
-- changed or deleted, so what a school's plan said on a given day can be shown.
-- The plan in force is the highest version. Leaders and the school's teachers read
-- the plans; families and pupils do not.
-- The database enforces the rules, so direct SQL as the runtime role can do no
-- more than the API:
--   * only a leader of the school publishes;
--   * the version, who and when are set by the database;
--   * a plan can't name a student of the school (it is procedure, not a record).
-- shortcut: the name check matches whole words of three letters or more, as db/248
-- does, so a student called "Fire" blocks the word; there is no approval step and no
-- screens, both later slices.

CREATE TABLE safety_school_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('lockdown', 'shelter', 'evacuate', 'hold')),
  version integer NOT NULL CHECK (version >= 1),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 8000),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  UNIQUE (district_id, school_id, kind, version)
);

CREATE FUNCTION eduos_safety_plan_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM students s, regexp_split_to_table(s.display_name, '\s+') AS t
              WHERE s.district_id = NEW.district_id AND s.school_id = NEW.school_id AND s.records_deleted_at IS NULL
                AND length(t) >= 3
                AND (NEW.title || ' ' || NEW.body) ~* ('\m' || regexp_replace(t, '([]$^*+?(){}|.\\[])', '\\\1', 'g') || '\M')) THEN
    RAISE EXCEPTION 'a plan can''t name a student' USING ERRCODE = '23514';
  END IF;
  SELECT coalesce(max(version), 0) + 1 INTO NEW.version FROM safety_school_plans
   WHERE district_id = NEW.district_id AND school_id = NEW.school_id AND kind = NEW.kind;
  NEW.created_by = eduos_ctx_user(); NEW.created_at = clock_timestamp();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_safety_plan_guard() FROM PUBLIC;
CREATE TRIGGER safety_school_plans_guard BEFORE INSERT ON safety_school_plans
  FOR EACH ROW EXECUTE FUNCTION eduos_safety_plan_guard();
CREATE TRIGGER safety_school_plans_append_only BEFORE UPDATE OR DELETE ON safety_school_plans
  FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();

ALTER TABLE safety_school_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE safety_school_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON safety_school_plans
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY plan_read ON safety_school_plans AS RESTRICTIVE FOR SELECT
  USING (eduos_safety_lead(school_id) OR (eduos_ctx_role() = 'teacher' AND school_id = eduos_ctx_school()));
CREATE POLICY plan_insert ON safety_school_plans AS RESTRICTIVE FOR INSERT WITH CHECK (eduos_safety_lead(school_id));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('safety_school_plans');
  END IF;
END $$;
