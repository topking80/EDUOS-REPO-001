-- APP-13 (1.4): maintenance parts inventory. Each school keeps its own list of
-- parts with a reorder level. Stock moves only through an append-only ledger:
-- received (adds), used on one of the school's facilities work orders
-- (removes), or a count correction. Stock on hand is the sum of the ledger
-- and never goes below zero. The school's maintenance staff and principals
-- keep it; the district reads every school. Work-order assignment already
-- exists (POST /api/school-operations/:domain/:id/assign).

CREATE TABLE facility_parts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  unit text NOT NULL DEFAULT 'each' CHECK (length(unit) BETWEEN 1 AND 30),
  reorder_at integer NOT NULL DEFAULT 0 CHECK (reorder_at BETWEEN 0 AND 100000),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  UNIQUE (district_id, id)
);
CREATE UNIQUE INDEX facility_parts_name ON facility_parts(school_id, lower(name));

CREATE TABLE facility_part_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL, -- copied from the part
  part_id uuid NOT NULL,
  change integer NOT NULL CHECK (change <> 0 AND change BETWEEN -100000 AND 100000),
  reason text NOT NULL CHECK (reason IN ('received', 'used', 'correction')),
  work_id uuid REFERENCES school_service_work(id),
  note text CHECK (note IS NULL OR length(note) BETWEEN 1 AND 200),
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, part_id) REFERENCES facility_parts(district_id, id),
  CHECK (reason <> 'received' OR change > 0),
  CHECK (reason <> 'used' OR change < 0),
  CHECK ((reason = 'used') = (work_id IS NOT NULL))
);
CREATE INDEX facility_part_movements_part ON facility_part_movements(part_id, recorded_at DESC);

-- One movement at a time per part, so two "used" rows can't both pass the
-- stock check. The school comes from the part; a work order must be the
-- school's facilities item; the server clock is the time.
CREATE FUNCTION eduos_facility_part_movement_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p_school uuid;
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('eduos_facility_part:' || NEW.part_id::text, 0));
  SELECT school_id INTO p_school FROM facility_parts WHERE id = NEW.part_id AND district_id = NEW.district_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'part not found' USING ERRCODE = '23514'; END IF;
  NEW.school_id = p_school;
  IF NEW.work_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM school_service_work w WHERE w.id = NEW.work_id
       AND w.district_id = NEW.district_id AND w.school_id = p_school AND w.domain = 'facilities') THEN
    RAISE EXCEPTION 'the work order must be this school''s facilities item' USING ERRCODE = '23514';
  END IF;
  IF (SELECT coalesce(sum(change), 0) FROM facility_part_movements WHERE part_id = NEW.part_id) + NEW.change < 0 THEN
    RAISE EXCEPTION 'stock on hand can''t go below zero' USING ERRCODE = '23514';
  END IF;
  NEW.recorded_at = clock_timestamp();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_facility_part_movement_guard() FROM PUBLIC;
CREATE TRIGGER facility_part_movements_guard BEFORE INSERT ON facility_part_movements
  FOR EACH ROW EXECUTE FUNCTION eduos_facility_part_movement_guard();

-- The server clock for a new part.
CREATE FUNCTION eduos_facility_part_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  NEW.created_at = clock_timestamp();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_facility_part_guard() FROM PUBLIC;
CREATE TRIGGER facility_parts_guard BEFORE INSERT ON facility_parts
  FOR EACH ROW EXECUTE FUNCTION eduos_facility_part_guard();

ALTER TABLE facility_parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE facility_parts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON facility_parts
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read: the district, and the school's maintenance staff and principals.
CREATE POLICY facility_part_read ON facility_parts AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'it_admin')
         OR (eduos_ctx_role() IN ('principal', 'maintenance') AND school_id = eduos_ctx_school()));
-- Add: the school's maintenance staff and principals, as themselves.
CREATE POLICY facility_part_insert ON facility_parts AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() IN ('principal', 'maintenance')
              AND school_id = eduos_ctx_school() AND created_by = eduos_ctx_user()));
-- Change the reorder level: the same people.
CREATE POLICY facility_part_update ON facility_parts AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR (eduos_ctx_role() IN ('principal', 'maintenance') AND school_id = eduos_ctx_school()))
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() IN ('principal', 'maintenance') AND school_id = eduos_ctx_school()));

ALTER TABLE facility_part_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE facility_part_movements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON facility_part_movements
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY facility_part_movement_read ON facility_part_movements AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'it_admin')
         OR (eduos_ctx_role() IN ('principal', 'maintenance') AND school_id = eduos_ctx_school()));
CREATE POLICY facility_part_movement_insert ON facility_part_movements AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() IN ('principal', 'maintenance')
              AND school_id = eduos_ctx_school() AND recorded_by = eduos_ctx_user()));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('facility_parts');
    PERFORM eduos_close_to_chief_of_staff('facility_part_movements');
  END IF;
END $$;
