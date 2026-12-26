CREATE TABLE course_curriculum_alignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  course_id uuid NOT NULL,
  state_standard_set_id uuid NOT NULL,
  note text CHECK (length(note) <= 500),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','retired')),
  proposed_by uuid NOT NULL REFERENCES users(id),
  proposed_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  retired_by uuid REFERENCES users(id),
  retired_at timestamptz,
  retire_reason text,
  FOREIGN KEY (district_id, course_id) REFERENCES courses(district_id, id),
  FOREIGN KEY (district_id, state_standard_set_id) REFERENCES state_standard_sets(district_id, id),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  CHECK (approved_by <> proposed_by),
  CHECK (approved_at >= proposed_at),
  CHECK (status <> 'approved' OR approved_by IS NOT NULL),
  CHECK (status <> 'proposed' OR approved_by IS NULL),
  CHECK ((status = 'retired' AND retired_by IS NOT NULL AND retired_at IS NOT NULL
      AND retire_reason IS NOT NULL AND retire_reason ~ '[^[:space:]]' AND length(retire_reason) <= 500
      AND retired_at >= greatest(proposed_at, approved_at))
    OR (status <> 'retired' AND retired_by IS NULL AND retired_at IS NULL AND retire_reason IS NULL))
);

CREATE UNIQUE INDEX course_curriculum_alignments_live_pair ON course_curriculum_alignments
  (district_id, course_id, state_standard_set_id) WHERE status IN ('proposed','approved');
CREATE INDEX course_curriculum_alignments_course ON course_curriculum_alignments (district_id, course_id);

ALTER TABLE course_curriculum_alignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE course_curriculum_alignments FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('course_curriculum_alignments');

CREATE POLICY tenant_isolation ON course_curriculum_alignments
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());

CREATE POLICY scope_read ON course_curriculum_alignments AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR ((SELECT eduos_state_standards_access(false))
    AND ((SELECT eduos_state_standards_access(true)) OR eduos_can_manage_course(course_id))));

CREATE POLICY scope_insert ON course_curriculum_alignments AS RESTRICTIVE FOR INSERT
  WITH CHECK ((SELECT eduos_state_standards_access(true))
    AND status = 'proposed' AND proposed_by = eduos_ctx_user());

CREATE POLICY scope_update ON course_curriculum_alignments AS RESTRICTIVE FOR UPDATE
  USING ((SELECT eduos_state_standards_access(true)))
  WITH CHECK ((status = 'approved' AND approved_by = eduos_ctx_user())
    OR (status = 'retired' AND retired_by = eduos_ctx_user()));

CREATE FUNCTION eduos_course_curriculum_alignment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE set_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'curriculum alignments are retained' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'proposed' THEN
      RAISE EXCEPTION 'curriculum alignments start as proposed' USING ERRCODE = '23514';
    END IF;
    NEW.proposed_at := now();
  ELSE
    IF (to_jsonb(NEW) - ARRAY['status','approved_by','approved_at','retired_by','retired_at','retire_reason'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','approved_by','approved_at','retired_by','retired_at','retire_reason']) THEN
      RAISE EXCEPTION 'curriculum alignment metadata is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'proposed' AND NEW.status = 'approved' THEN
      NEW.approved_at := now();
    ELSIF OLD.status IN ('proposed','approved') AND NEW.status = 'retired'
      AND (NEW.approved_by, NEW.approved_at) IS NOT DISTINCT FROM (OLD.approved_by, OLD.approved_at) THEN
      NEW.retired_at := now();
    ELSE
      RAISE EXCEPTION 'invalid curriculum alignment transition' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.status IN ('proposed','approved') THEN
    -- Serialize with set retirement. Composite foreign keys check missing parents.
    SELECT status INTO set_status FROM state_standard_sets
      WHERE district_id = NEW.district_id AND id = NEW.state_standard_set_id FOR SHARE;
    IF set_status <> 'published' THEN
      RAISE EXCEPTION 'state standard set must be published' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER course_curriculum_alignment_guard BEFORE INSERT OR UPDATE OR DELETE ON course_curriculum_alignments
  FOR EACH ROW EXECUTE FUNCTION eduos_course_curriculum_alignment_guard();

REVOKE ALL ON FUNCTION eduos_course_curriculum_alignment_guard() FROM PUBLIC;
