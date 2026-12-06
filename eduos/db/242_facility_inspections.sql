-- APP-13 (1.3a): facilities inspections. Maintenance staff or the school's
-- principal (or vice principal) record that they checked an area of their
-- school: pass, or needs work. Needs work always opens a facilities work order
-- (school_service_work), linked here. Preventive-maintenance schedules already
-- exist (db/029). An inspection is a record: it is never changed or deleted.
-- The database holds the school's own date and the server clock.

CREATE TABLE facility_inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  area text NOT NULL CHECK (length(area) BETWEEN 1 AND 120),
  result text NOT NULL CHECK (result IN ('pass', 'needs_work')),
  note text CHECK (note IS NULL OR length(note) BETWEEN 1 AND 500),
  inspected_on date NOT NULL,
  inspected_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  work_id uuid REFERENCES school_service_work(id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK ((result = 'needs_work') = (work_id IS NOT NULL))
);
CREATE INDEX facility_inspections_school ON facility_inspections(school_id, inspected_on DESC);

-- The school's today, the server clock, and a work order that is this school's
-- facilities item. Owner and superuser maintenance is not checked, as in db/232.
CREATE FUNCTION eduos_facility_inspection_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF NEW.work_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM school_service_work w WHERE w.id = NEW.work_id
       AND w.district_id = NEW.district_id AND w.school_id = NEW.school_id AND w.domain = 'facilities') THEN
    RAISE EXCEPTION 'the work order must be this school''s facilities item' USING ERRCODE = '23514';
  END IF;
  NEW.inspected_on = eduos_school_today(NEW.school_id);
  NEW.created_at = clock_timestamp();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_facility_inspection_guard() FROM PUBLIC;
CREATE TRIGGER facility_inspections_guard BEFORE INSERT ON facility_inspections
  FOR EACH ROW EXECUTE FUNCTION eduos_facility_inspection_guard();

ALTER TABLE facility_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE facility_inspections FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON facility_inspections
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read: the district, and the school's maintenance staff and principals.
CREATE POLICY facility_inspection_read ON facility_inspections AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'it_admin')
         OR (eduos_ctx_role() IN ('principal', 'maintenance') AND school_id = eduos_ctx_school()));
-- Record: the school's maintenance staff and principals, as themselves.
CREATE POLICY facility_inspection_insert ON facility_inspections AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() IN ('principal', 'maintenance')
              AND school_id = eduos_ctx_school() AND inspected_by = eduos_ctx_user()));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('facility_inspections');
  END IF;
END $$;
