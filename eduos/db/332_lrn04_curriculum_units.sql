-- LRN-04: course curriculum units with authoring, independent publishing and versions.
CREATE TABLE curriculum_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  course_id uuid NOT NULL,
  lineage_id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  supersedes_id uuid,
  title text NOT NULL CHECK (title ~ '[^[:space:]]' AND length(title) <= 200),
  summary text CHECK (length(summary) <= 2000),
  body text NOT NULL CHECK (length(body) <= 50000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','published','retired')),
  authored_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  returned_by uuid REFERENCES users(id),
  return_reason text CHECK (return_reason ~ '[^[:space:]]' AND length(return_reason) <= 500),
  published_by uuid REFERENCES users(id),
  published_at timestamptz,
  retired_by uuid REFERENCES users(id),
  retired_at timestamptz,
  retire_reason text,
  UNIQUE (district_id, id),
  UNIQUE (district_id, lineage_id, version),
  FOREIGN KEY (district_id, course_id) REFERENCES courses(district_id, id),
  FOREIGN KEY (district_id, supersedes_id) REFERENCES curriculum_units(district_id, id),
  CHECK ((supersedes_id IS NULL) = (version = 1)),
  CHECK (version > 1 OR lineage_id = id),
  CHECK ((returned_by IS NULL) = (return_reason IS NULL)),
  CHECK (returned_by IS NULL OR returned_by <> authored_by),
  CHECK ((published_by IS NULL) = (published_at IS NULL)),
  CHECK (published_by IS NULL OR published_by <> authored_by),
  CHECK (status NOT IN ('draft','submitted') OR published_by IS NULL),
  CHECK (status <> 'published' OR published_by IS NOT NULL),
  CHECK (status <> 'submitted' OR submitted_at IS NOT NULL),
  CHECK ((status = 'retired' AND retired_by IS NOT NULL AND retired_at IS NOT NULL
      AND retire_reason IS NOT NULL AND retire_reason ~ '[^[:space:]]' AND length(retire_reason) <= 500)
    OR (status <> 'retired' AND retired_by IS NULL AND retired_at IS NULL AND retire_reason IS NULL))
);

-- One unpublished version and one published version per unit at a time.
CREATE UNIQUE INDEX curriculum_units_open_version ON curriculum_units (district_id, lineage_id)
  WHERE status IN ('draft','submitted');
CREATE UNIQUE INDEX curriculum_units_published_version ON curriculum_units (district_id, lineage_id)
  WHERE status = 'published';
CREATE INDEX curriculum_units_course ON curriculum_units (district_id, course_id);

ALTER TABLE curriculum_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE curriculum_units FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('curriculum_units');

CREATE POLICY tenant_isolation ON curriculum_units
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());

-- Course managers and district curriculum leads read; everyone else sees nothing.
CREATE POLICY scope_read ON curriculum_units AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR ((SELECT eduos_state_standards_access(false))
    AND ((SELECT eduos_state_standards_access(true)) OR eduos_can_manage_course(course_id))));

CREATE POLICY scope_insert ON curriculum_units AS RESTRICTIVE FOR INSERT
  WITH CHECK ((SELECT eduos_state_standards_access(false))
    AND ((SELECT eduos_state_standards_access(true)) OR eduos_can_manage_course(course_id))
    AND status = 'draft' AND authored_by = eduos_ctx_user());

-- Authors change their own unpublished versions; curriculum leads return, publish and retire.
CREATE POLICY scope_update ON curriculum_units AS RESTRICTIVE FOR UPDATE
  USING ((SELECT eduos_state_standards_access(true))
    OR (authored_by = eduos_ctx_user() AND status IN ('draft','submitted') AND eduos_can_manage_course(course_id)))
  WITH CHECK ((status IN ('draft','submitted') AND (authored_by = eduos_ctx_user() OR returned_by = eduos_ctx_user()))
    OR (status = 'published' AND published_by = eduos_ctx_user() AND (SELECT eduos_state_standards_access(true)))
    OR (status = 'retired' AND retired_by = eduos_ctx_user() AND (SELECT eduos_state_standards_access(true))));

CREATE FUNCTION eduos_curriculum_unit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE prior curriculum_units%ROWTYPE;
DECLARE fixed text[] := ARRAY['id','district_id','course_id','lineage_id','version','supersedes_id','authored_by','created_at'];
DECLARE content text[] := ARRAY['title','summary','body','updated_at'];
DECLARE review text[] := ARRAY['status','submitted_at','returned_by','return_reason','published_by','published_at',
  'retired_by','retired_at','retire_reason'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'curriculum units are retained' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.submitted_at IS NOT NULL OR NEW.returned_by IS NOT NULL THEN
      RAISE EXCEPTION 'curriculum units start as drafts' USING ERRCODE = '23514';
    END IF;
    IF NEW.supersedes_id IS NOT NULL THEN
      -- shortcut: no row lock, since FOR SHARE would apply the update policy and hide the published row
      -- from authors; the open-version index still stops duplicates. Lock if retire races matter.
      SELECT * INTO prior FROM curriculum_units
        WHERE district_id = NEW.district_id AND id = NEW.supersedes_id;
      IF prior.status IS DISTINCT FROM 'published' OR prior.course_id <> NEW.course_id
        OR prior.lineage_id <> NEW.lineage_id OR NEW.version <> prior.version + 1 THEN
        RAISE EXCEPTION 'a new version must follow the published version' USING ERRCODE = '23514';
      END IF;
    END IF;
    IF NEW.version = 1 THEN
      NEW.lineage_id := NEW.id;
    END IF;
    NEW.created_at := now();
    NEW.updated_at := NEW.created_at;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - content - review) IS DISTINCT FROM (to_jsonb(OLD) - content - review) THEN
    RAISE EXCEPTION 'curriculum unit identity is immutable' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - fixed - review) IS DISTINCT FROM (to_jsonb(OLD) - fixed - review)
    AND NOT (OLD.status = 'draft' AND NEW.status = 'draft' AND OLD.authored_by = eduos_ctx_user()) THEN
    RAISE EXCEPTION 'only the author can edit a draft' USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'draft' AND NEW.status = 'draft' THEN
    IF (to_jsonb(NEW) - fixed - content) IS DISTINCT FROM (to_jsonb(OLD) - fixed - content) THEN
      RAISE EXCEPTION 'invalid curriculum unit change' USING ERRCODE = '23514';
    END IF;
    NEW.updated_at := now();
  ELSIF OLD.status = 'draft' AND NEW.status = 'submitted' THEN
    NEW.submitted_at := now();
    NEW.returned_by := NULL;
    NEW.return_reason := NULL;
  ELSIF OLD.status = 'submitted' AND NEW.status = 'draft' AND NEW.returned_by IS NOT NULL THEN
    NEW.submitted_at := NULL;
  ELSIF OLD.status = 'submitted' AND NEW.status = 'published' THEN
    NEW.published_at := now();
    NEW.returned_by := OLD.returned_by;
    NEW.return_reason := OLD.return_reason;
  ELSIF OLD.status IN ('draft','submitted','published') AND NEW.status = 'retired'
    AND (NEW.published_by, NEW.published_at, NEW.submitted_at)
      IS NOT DISTINCT FROM (OLD.published_by, OLD.published_at, OLD.submitted_at) THEN
    NEW.retired_at := now();
  ELSE
    RAISE EXCEPTION 'invalid curriculum unit transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER curriculum_unit_guard BEFORE INSERT OR UPDATE OR DELETE ON curriculum_units
  FOR EACH ROW EXECUTE FUNCTION eduos_curriculum_unit_guard();

REVOKE ALL ON FUNCTION eduos_curriculum_unit_guard() FROM PUBLIC;
