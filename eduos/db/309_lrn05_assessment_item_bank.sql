CREATE TABLE assessment_bank_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  subject text NOT NULL CHECK (length(btrim(subject)) BETWEEN 1 AND 40),
  grade_level text NOT NULL CHECK (length(btrim(grade_level)) BETWEEN 1 AND 4),
  kind text NOT NULL CHECK (kind IN ('mc','short','numeric')),
  prompt text NOT NULL CHECK (length(btrim(prompt)) BETWEEN 1 AND 1000),
  choices text[] CHECK (choices IS NULL OR cardinality(choices) BETWEEN 2 AND 6),
  points numeric(5,2) NOT NULL DEFAULT 1 CHECK (points > 0 AND points <= 100),
  answer_key jsonb NOT NULL CHECK (jsonb_typeof(answer_key) = 'object'),
  standard_id uuid,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','retired')),
  authored_by uuid NOT NULL REFERENCES users(id),
  authored_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  retired_by uuid REFERENCES users(id),
  retired_at timestamptz,
  retire_reason text,
  UNIQUE (district_id, id),
  FOREIGN KEY (district_id, standard_id) REFERENCES learning_standards(district_id, id),
  CHECK ((kind = 'mc') = (choices IS NOT NULL)),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  CHECK (approved_by <> authored_by),
  CHECK (approved_at >= authored_at),
  CHECK (status <> 'approved' OR approved_by IS NOT NULL),
  CHECK (status <> 'draft' OR approved_by IS NULL),
  CHECK ((status = 'retired' AND retired_by IS NOT NULL AND retired_at IS NOT NULL
      AND retire_reason IS NOT NULL AND retire_reason ~ '[^[:space:]]' AND length(retire_reason) <= 500
      AND retired_at >= greatest(authored_at, approved_at))
    OR (status <> 'retired' AND retired_by IS NULL AND retired_at IS NULL AND retire_reason IS NULL))
);

CREATE INDEX assessment_bank_items_browse ON assessment_bank_items (district_id, status, authored_at DESC, id);
CREATE INDEX assessment_bank_items_standard ON assessment_bank_items (district_id, standard_id) WHERE standard_id IS NOT NULL;

ALTER TABLE quiz_items ADD COLUMN bank_item_id uuid,
  ADD FOREIGN KEY (district_id, bank_item_id) REFERENCES assessment_bank_items(district_id, id);
CREATE INDEX quiz_items_bank_item ON quiz_items (district_id, bank_item_id) WHERE bank_item_id IS NOT NULL;

CREATE FUNCTION eduos_assessment_bank_access(authoring boolean) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT eduos_state_standards_access(true) OR (
    eduos_state_standards_access(false) AND CASE WHEN authoring
      THEN eduos_ctx_role() IN ('teacher','principal') AND eduos_ctx_school() IS NOT NULL
      ELSE eduos_is_network_educator()
    END)
$$;

ALTER TABLE assessment_bank_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE assessment_bank_items FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('assessment_bank_items');

CREATE POLICY tenant_isolation ON assessment_bank_items
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());

CREATE POLICY scope_read ON assessment_bank_items AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR (SELECT eduos_state_standards_access(true))
    OR ((SELECT eduos_assessment_bank_access(false))
      AND (status = 'approved' OR authored_by = eduos_ctx_user())));

CREATE POLICY scope_insert ON assessment_bank_items AS RESTRICTIVE FOR INSERT
  WITH CHECK ((SELECT eduos_assessment_bank_access(true)) AND status = 'draft' AND authored_by = eduos_ctx_user());

CREATE POLICY scope_update ON assessment_bank_items AS RESTRICTIVE FOR UPDATE
  USING ((SELECT eduos_state_standards_access(true)))
  WITH CHECK ((status = 'approved' AND approved_by = eduos_ctx_user())
    OR (status = 'retired' AND retired_by = eduos_ctx_user()));

CREATE FUNCTION eduos_assessment_bank_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assessment bank items are retained' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'assessment bank items start as drafts' USING ERRCODE = '23514';
    END IF;
    NEW.authored_at := now();
  ELSE
    IF (to_jsonb(NEW) - ARRAY['status','approved_by','approved_at','retired_by','retired_at','retire_reason'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','approved_by','approved_at','retired_by','retired_at','retire_reason']) THEN
      RAISE EXCEPTION 'assessment bank item content is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'draft' AND NEW.status = 'approved' THEN
      NEW.approved_at := now();
    ELSIF OLD.status IN ('draft','approved') AND NEW.status = 'retired'
      AND (NEW.approved_by, NEW.approved_at) IS NOT DISTINCT FROM (OLD.approved_by, OLD.approved_at) THEN
      NEW.retired_at := now();
    ELSE
      RAISE EXCEPTION 'invalid assessment bank item transition' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER assessment_bank_guard BEFORE INSERT OR UPDATE OR DELETE ON assessment_bank_items
  FOR EACH ROW EXECUTE FUNCTION eduos_assessment_bank_guard();

-- Assignment managers need the lock state even for attempts outside their current roster.
CREATE FUNCTION eduos_quiz_has_attempts(p_assignment uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_can_manage_assignment(p_assignment) AND EXISTS (
    SELECT 1 FROM quiz_attempts WHERE district_id = eduos_ctx_district() AND assignment_id = p_assignment)
$$;

REVOKE ALL ON FUNCTION eduos_assessment_bank_access(boolean), eduos_assessment_bank_guard(),
  eduos_quiz_has_attempts(uuid) FROM PUBLIC;
