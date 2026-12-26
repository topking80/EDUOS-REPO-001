CREATE TABLE state_standard_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  state_code text NOT NULL CHECK (state_code ~ '^[A-Z]{2}$' AND state_code IN (
    'AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME',
    'MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI',
    'SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','AS','GU','MP','PR','VI','UM')),
  subject text NOT NULL CHECK (length(btrim(subject)) BETWEEN 1 AND 40),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  version text NOT NULL CHECK (length(btrim(version)) BETWEEN 1 AND 40),
  adopted_on date NOT NULL CHECK (isfinite(adopted_on) AND adopted_on <= CURRENT_DATE),
  source_url text CHECK (source_url ~ '^https://[^[:space:]]{1,255}$'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','retired')),
  retired_at timestamptz,
  retire_reason text,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (district_id, id),
  UNIQUE (district_id, state_code, subject, version),
  CHECK ((status = 'retired' AND retired_at IS NOT NULL AND retire_reason IS NOT NULL
      AND length(btrim(retire_reason)) BETWEEN 1 AND 500)
    OR (status <> 'retired' AND retired_at IS NULL AND retire_reason IS NULL))
);

CREATE TABLE state_standards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  set_id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9._-]{1,60}$'),
  grade_level text NOT NULL CHECK (length(btrim(grade_level)) BETWEEN 1 AND 4),
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 500),
  UNIQUE (district_id, id),
  UNIQUE (set_id, code),
  FOREIGN KEY (district_id, set_id) REFERENCES state_standard_sets(district_id, id)
);

CREATE TABLE standard_mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  learning_standard_id uuid NOT NULL,
  state_standard_id uuid NOT NULL,
  relation text NOT NULL CHECK (relation IN ('exact','partial','broader','narrower')),
  note text CHECK (length(note) <= 500),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','retired')),
  proposed_by uuid NOT NULL REFERENCES users(id),
  proposed_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  retired_at timestamptz,
  retire_reason text,
  FOREIGN KEY (district_id, learning_standard_id) REFERENCES learning_standards(district_id, id),
  FOREIGN KEY (district_id, state_standard_id) REFERENCES state_standards(district_id, id),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  CHECK (approved_by <> proposed_by AND approved_at >= proposed_at),
  CHECK (status <> 'approved' OR approved_by IS NOT NULL),
  CHECK (status <> 'proposed' OR approved_by IS NULL),
  CHECK ((status = 'retired' AND retired_at IS NOT NULL AND retire_reason IS NOT NULL
      AND length(btrim(retire_reason)) BETWEEN 1 AND 500
      AND retired_at >= coalesce(approved_at, proposed_at))
    OR (status <> 'retired' AND retired_at IS NULL AND retire_reason IS NULL))
);

CREATE UNIQUE INDEX standard_mappings_live_pair ON standard_mappings
  (district_id, state_standard_id, learning_standard_id) WHERE status IN ('proposed','approved');

CREATE FUNCTION eduos_state_standards_access(write_access boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id AND u.status = 'active'
    WHERE m.user_id = eduos_ctx_user() AND m.district_id = eduos_ctx_district()
      AND m.status = 'active' AND m.role NOT IN ('parent','pupil','chief_of_staff','volunteer')
      AND m.school_id IS NOT DISTINCT FROM eduos_ctx_school()
      AND (m.role = eduos_ctx_role() OR (m.role = 'vice_principal' AND eduos_ctx_role() = 'principal'))
      AND (NOT write_access OR (m.role = 'superintendent' AND m.school_id IS NULL))
  )
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['state_standard_sets','state_standards','standard_mappings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    PERFORM eduos_close_to_chief_of_staff(t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING
      (eduos_is_table_owner() OR district_id = eduos_ctx_district())', t);
    EXECUTE format('CREATE POLICY scope_read ON %I AS RESTRICTIVE FOR SELECT USING
      (eduos_is_table_owner() OR (SELECT eduos_state_standards_access(false)))', t);
  END LOOP;
END $$;

CREATE POLICY scope_insert ON state_standard_sets AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_state_standards_access(true) AND status = 'draft' AND created_by = eduos_ctx_user());
CREATE POLICY scope_update ON state_standard_sets AS RESTRICTIVE FOR UPDATE
  USING (eduos_state_standards_access(true)) WITH CHECK (eduos_state_standards_access(true));
CREATE POLICY scope_insert ON state_standards AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_state_standards_access(true));
CREATE POLICY scope_insert ON standard_mappings AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_state_standards_access(true) AND status = 'proposed' AND proposed_by = eduos_ctx_user());
CREATE POLICY scope_update ON standard_mappings AS RESTRICTIVE FOR UPDATE
  USING (eduos_state_standards_access(true))
  WITH CHECK (eduos_state_standards_access(true) AND
    (status = 'retired' OR (status = 'approved' AND approved_by = eduos_ctx_user())));

CREATE FUNCTION eduos_state_standard_set_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'state standard sets are retained' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'state standard sets start in draft' USING ERRCODE = '23514';
    END IF;
    NEW.created_at := clock_timestamp();
  ELSIF OLD.status = 'draft' AND NEW.status = 'published' THEN
    IF NOT EXISTS (SELECT 1 FROM state_standards WHERE district_id = OLD.district_id AND set_id = OLD.id) THEN
      RAISE EXCEPTION 'cannot publish an empty state standard set' USING ERRCODE = '23514';
    END IF;
  ELSIF OLD.status IN ('draft','published') AND NEW.status = 'retired' THEN
    NEW.retired_at := clock_timestamp();
  ELSIF OLD.status <> 'draft' OR NEW.status <> 'draft' THEN
    RAISE EXCEPTION 'invalid state standard set transition' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - ARRAY['status','retired_at','retire_reason'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','retired_at','retire_reason']) THEN
    RAISE EXCEPTION 'state standard set metadata is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION eduos_state_standard_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE set_status text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'state standards are append-only' USING ERRCODE = '23514';
  END IF;
  -- Serialize with publication and retirement of the parent set.
  SELECT status INTO set_status FROM state_standard_sets
    WHERE district_id = NEW.district_id AND id = NEW.set_id FOR SHARE;
  IF set_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'state standard set must be draft' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION eduos_standard_mapping_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE set_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'standard mappings are retained' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'proposed' THEN
      RAISE EXCEPTION 'standard mappings start as proposed' USING ERRCODE = '23514';
    END IF;
    NEW.proposed_at := clock_timestamp();
  ELSE
    IF (to_jsonb(NEW) - ARRAY['status','approved_by','approved_at','retired_at','retire_reason'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','approved_by','approved_at','retired_at','retire_reason']) THEN
      RAISE EXCEPTION 'standard mapping metadata is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'proposed' AND NEW.status = 'approved' THEN
      NEW.approved_at := clock_timestamp();
    ELSIF OLD.status IN ('proposed','approved') AND NEW.status = 'retired'
      AND NEW.approved_by IS NOT DISTINCT FROM OLD.approved_by
      AND NEW.approved_at IS NOT DISTINCT FROM OLD.approved_at THEN
      NEW.retired_at := clock_timestamp();
    ELSE
      RAISE EXCEPTION 'invalid standard mapping transition' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.status IN ('proposed','approved') THEN
    SELECT s.status INTO set_status FROM state_standard_sets s
      JOIN state_standards st ON (st.district_id, st.set_id) = (s.district_id, s.id)
      WHERE st.district_id = NEW.district_id AND st.id = NEW.state_standard_id FOR SHARE OF s;
    IF set_status IS DISTINCT FROM 'published' THEN
      RAISE EXCEPTION 'state standard set must be published' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER state_standard_set_guard BEFORE INSERT OR UPDATE OR DELETE ON state_standard_sets
  FOR EACH ROW EXECUTE FUNCTION eduos_state_standard_set_guard();
CREATE TRIGGER state_standard_guard BEFORE INSERT OR UPDATE OR DELETE ON state_standards
  FOR EACH ROW EXECUTE FUNCTION eduos_state_standard_guard();
CREATE TRIGGER standard_mapping_guard BEFORE INSERT OR UPDATE OR DELETE ON standard_mappings
  FOR EACH ROW EXECUTE FUNCTION eduos_standard_mapping_guard();

REVOKE ALL ON FUNCTION eduos_state_standards_access(boolean), eduos_state_standard_set_guard(),
  eduos_state_standard_guard(), eduos_standard_mapping_guard() FROM PUBLIC;
