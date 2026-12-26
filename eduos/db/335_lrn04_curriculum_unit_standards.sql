-- LRN-04: tag curriculum units with state standards from the course's approved standards sets (LRN-03).
-- Tags change only while the unit is the author's draft; a published version keeps its tags.
CREATE TABLE curriculum_unit_standards (
  district_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  state_standard_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (district_id, unit_id, state_standard_id),
  FOREIGN KEY (district_id, unit_id) REFERENCES curriculum_units(district_id, id),
  FOREIGN KEY (district_id, state_standard_id) REFERENCES state_standards(district_id, id)
);
CREATE INDEX curriculum_unit_standards_standard ON curriculum_unit_standards (district_id, state_standard_id);

ALTER TABLE curriculum_unit_standards ENABLE ROW LEVEL SECURITY;
ALTER TABLE curriculum_unit_standards FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('curriculum_unit_standards');

CREATE POLICY tenant_isolation ON curriculum_unit_standards
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());

-- Visible exactly when the unit is: the subquery runs under curriculum_units' own policies.
CREATE POLICY scope_read ON curriculum_unit_standards AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR EXISTS (SELECT 1 FROM curriculum_units u
    WHERE u.district_id = curriculum_unit_standards.district_id AND u.id = curriculum_unit_standards.unit_id));

CREATE POLICY scope_insert ON curriculum_unit_standards AS RESTRICTIVE FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM curriculum_units u
    WHERE u.district_id = curriculum_unit_standards.district_id AND u.id = curriculum_unit_standards.unit_id
      AND u.status = 'draft' AND u.authored_by = eduos_ctx_user()));

CREATE POLICY scope_delete ON curriculum_unit_standards AS RESTRICTIVE FOR DELETE
  USING (EXISTS (SELECT 1 FROM curriculum_units u
    WHERE u.district_id = curriculum_unit_standards.district_id AND u.id = curriculum_unit_standards.unit_id
      AND u.status = 'draft' AND u.authored_by = eduos_ctx_user()));

CREATE FUNCTION eduos_curriculum_unit_standard_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE unit_status text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'curriculum unit tags are added or removed, never changed' USING ERRCODE = '23514';
  END IF;
  -- Serialize with submit: the tag list can't change once the unit leaves draft.
  SELECT status INTO unit_status FROM curriculum_units
    WHERE district_id = coalesce(NEW.district_id, OLD.district_id) AND id = coalesce(NEW.unit_id, OLD.unit_id) FOR UPDATE;
  IF unit_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'tags change only on a draft' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM curriculum_units u
    JOIN course_curriculum_alignments a ON (a.district_id, a.course_id) = (u.district_id, u.course_id) AND a.status = 'approved'
    JOIN state_standard_sets s ON (s.district_id, s.id) = (a.district_id, a.state_standard_set_id) AND s.status = 'published'
    JOIN state_standards st ON (st.district_id, st.set_id) = (s.district_id, s.id)
    WHERE u.district_id = NEW.district_id AND u.id = NEW.unit_id AND st.id = NEW.state_standard_id) THEN
    RAISE EXCEPTION 'the standard must come from a standards set approved for this course' USING ERRCODE = '23514';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END $$;

CREATE TRIGGER curriculum_unit_standard_guard BEFORE INSERT OR UPDATE OR DELETE ON curriculum_unit_standards
  FOR EACH ROW EXECUTE FUNCTION eduos_curriculum_unit_standard_guard();

REVOKE ALL ON FUNCTION eduos_curriculum_unit_standard_guard() FROM PUBLIC;
