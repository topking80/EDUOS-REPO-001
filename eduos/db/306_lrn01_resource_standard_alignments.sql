CREATE TABLE learning_resource_alignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  resource_id uuid NOT NULL,
  learning_standard_id uuid NOT NULL,
  note text CHECK (length(note) <= 500),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','retired')),
  proposed_by uuid NOT NULL REFERENCES users(id),
  proposed_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  retired_by uuid REFERENCES users(id),
  retired_at timestamptz,
  retire_reason text,
  FOREIGN KEY (district_id, resource_id) REFERENCES learning_resources(district_id, id),
  FOREIGN KEY (district_id, learning_standard_id) REFERENCES learning_standards(district_id, id),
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

CREATE UNIQUE INDEX learning_resource_alignments_live_pair ON learning_resource_alignments
  (district_id, learning_standard_id, resource_id) WHERE status IN ('proposed','approved');
CREATE INDEX learning_resource_alignments_resource ON learning_resource_alignments (district_id, resource_id);

ALTER TABLE learning_resource_alignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE learning_resource_alignments FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('learning_resource_alignments');

CREATE POLICY tenant_isolation ON learning_resource_alignments
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());

CREATE POLICY scope_read ON learning_resource_alignments AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR ((SELECT eduos_state_standards_access(false))
    AND (eduos_lr_manager() OR (status = 'approved' AND eduos_lr_visible(resource_id)))));

CREATE POLICY scope_insert ON learning_resource_alignments AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_lr_manager() AND (SELECT eduos_state_standards_access(false))
    AND status = 'proposed' AND proposed_by = eduos_ctx_user());

CREATE POLICY scope_update ON learning_resource_alignments AS RESTRICTIVE FOR UPDATE
  USING (eduos_lr_manager() AND (SELECT eduos_state_standards_access(false)))
  WITH CHECK ((status = 'approved' AND approved_by = eduos_ctx_user())
    OR (status = 'retired' AND retired_by = eduos_ctx_user()));

CREATE FUNCTION eduos_resource_alignment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE resource_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'resource alignments are retained' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'proposed' THEN
      RAISE EXCEPTION 'resource alignments start as proposed' USING ERRCODE = '23514';
    END IF;
    NEW.proposed_at := now();
  ELSE
    IF (to_jsonb(NEW) - ARRAY['status','approved_by','approved_at','retired_by','retired_at','retire_reason'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','approved_by','approved_at','retired_by','retired_at','retire_reason']) THEN
      RAISE EXCEPTION 'resource alignment metadata is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'proposed' AND NEW.status = 'approved' THEN
      NEW.approved_at := now();
    ELSIF OLD.status IN ('proposed','approved') AND NEW.status = 'retired'
      AND (NEW.approved_by, NEW.approved_at) IS NOT DISTINCT FROM (OLD.approved_by, OLD.approved_at) THEN
      NEW.retired_at := now();
    ELSE
      RAISE EXCEPTION 'invalid resource alignment transition' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.status IN ('proposed','approved') THEN
    -- Serialize with resource retirement. Composite foreign keys check missing parents.
    SELECT status INTO resource_status FROM learning_resources
      WHERE district_id = NEW.district_id AND id = NEW.resource_id FOR SHARE;
    IF resource_status = 'retired' THEN
      RAISE EXCEPTION 'resource is retired' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER resource_alignment_guard BEFORE INSERT OR UPDATE OR DELETE ON learning_resource_alignments
  FOR EACH ROW EXECUTE FUNCTION eduos_resource_alignment_guard();

REVOKE ALL ON FUNCTION eduos_resource_alignment_guard() FROM PUBLIC;
