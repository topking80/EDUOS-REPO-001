-- APP-09 (1.2c): a school reading log (owner decision, 6 December): which
-- books a learner has read and each book's grade level, so teachers and the
-- family can see the reading. It records what was read; it computes no score,
-- level or prediction about the learner (blocked capability: no profiling of
-- minors). The learner purge (db/203) sweeps it by student_id.

-- A book's reading grade level: 0 is kindergarten, 1-12 the grades.
ALTER TABLE library_items ADD COLUMN reading_grade smallint CHECK (reading_grade BETWEEN 0 AND 12);

CREATE TABLE library_reading_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  student_id uuid NOT NULL REFERENCES students(id),
  item_id uuid REFERENCES library_items(id),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300),
  reading_grade smallint CHECK (reading_grade BETWEEN 0 AND 12),
  finished_on date NOT NULL,
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  voided_by uuid REFERENCES users(id),
  voided_at timestamptz,
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK ((voided_by IS NULL) = (voided_at IS NULL))
);
CREATE INDEX library_reading_records_student ON library_reading_records(district_id, student_id, finished_on DESC) WHERE voided_at IS NULL;

-- A record is for a current learner of the school, finished within the last
-- year and not after the school's today (the policy holds the signature). A library item
-- must be the school's, and its title and grade level are copied from it. The
-- only change afterwards is voiding a mistake, once.
CREATE FUNCTION eduos_library_reading_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE i library_items;
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.voided_by IS NOT NULL OR NEW.voided_at IS NOT NULL
       OR NEW.finished_on > eduos_school_today(NEW.school_id) OR NEW.finished_on < eduos_school_today(NEW.school_id) - 366
       OR NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.district_id = NEW.district_id
                        AND s.school_id = NEW.school_id AND s.records_deleted_at IS NULL) THEN
      RAISE EXCEPTION 'invalid reading record' USING ERRCODE = '23514';
    END IF;
    IF NEW.item_id IS NOT NULL THEN
      SELECT * INTO i FROM library_items x WHERE x.id = NEW.item_id AND x.district_id = NEW.district_id AND x.school_id = NEW.school_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'not this school''s book' USING ERRCODE = '23514'; END IF;
      NEW.title = i.title; NEW.reading_grade = i.reading_grade;
    END IF;
    NEW.recorded_at = now();
    RETURN NEW;
  END IF;
  IF OLD.voided_at IS NOT NULL OR NEW.voided_by IS DISTINCT FROM eduos_ctx_user() THEN
    RAISE EXCEPTION 'a reading record is only voided, once' USING ERRCODE = '23514';
  END IF;
  NEW.voided_at = now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_library_reading_guard() FROM PUBLIC;
CREATE TRIGGER library_reading_records_guard BEFORE INSERT OR UPDATE ON library_reading_records
  FOR EACH ROW EXECUTE FUNCTION eduos_library_reading_guard();

ALTER TABLE library_reading_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE library_reading_records FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON library_reading_records
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read: the school's library staff and teachers, the district, the learner and
-- their family (custody restrictions apply through eduos_is_linked_student).
CREATE POLICY reading_read ON library_reading_records AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_library_staff(school_id, false) OR eduos_is_linked_student(student_id));
-- Record: the school's staff, or the learner for themselves.
CREATE POLICY reading_insert ON library_reading_records AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (recorded_by = eduos_ctx_user() AND (eduos_library_staff(school_id, false)
              OR (eduos_ctx_role() = 'pupil' AND eduos_is_linked_student(student_id)))));
-- Void: the school's staff, or whoever recorded it.
CREATE POLICY reading_void ON library_reading_records AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_library_staff(school_id, false) OR recorded_by = eduos_ctx_user())
  WITH CHECK (eduos_is_table_owner() OR ((eduos_library_staff(school_id, false) OR recorded_by = eduos_ctx_user())
              AND voided_by = eduos_ctx_user()));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('library_reading_records');
  END IF;
END $$;
