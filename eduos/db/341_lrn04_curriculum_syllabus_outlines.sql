-- LRN-04: teachers can submit a syllabus or unit outlines instead of full curriculum units,
-- unless the district asks for full units (a district setting, off by default).
ALTER TABLE district_settings ADD COLUMN curriculum_full_units_required boolean NOT NULL DEFAULT false;

ALTER TABLE curriculum_units
  ADD COLUMN kind text NOT NULL DEFAULT 'unit' CHECK (kind IN ('syllabus','outline','unit'));

-- Teachers can't read district_settings, so the guard asks through this definer. It reads only the
-- caller's own district and trusts no owner helper.
CREATE FUNCTION eduos_curriculum_full_units_required() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce((SELECT curriculum_full_units_required FROM district_settings
    WHERE district_id = eduos_ctx_district()), false)
$$;
REVOKE ALL ON FUNCTION eduos_curriculum_full_units_required() FROM PUBLIC;

CREATE OR REPLACE FUNCTION eduos_curriculum_unit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE prior curriculum_units%ROWTYPE;
DECLARE fixed text[] := ARRAY['id','district_id','course_id','lineage_id','version','supersedes_id','authored_by','created_at','kind'];
DECLARE content text[] := ARRAY['title','summary','body','updated_at'];
DECLARE review text[] := ARRAY['status','submitted_at','returned_by','return_reason','school_reviewed_by','school_reviewed_at',
  'published_by','published_at','retired_by','retired_at','retire_reason'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'curriculum units are retained' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.submitted_at IS NOT NULL OR NEW.returned_by IS NOT NULL
      OR NEW.school_reviewed_by IS NOT NULL THEN
      RAISE EXCEPTION 'curriculum units start as drafts' USING ERRCODE = '23514';
    END IF;
    IF NEW.kind <> 'unit' AND eduos_curriculum_full_units_required() THEN
      RAISE EXCEPTION 'this district asks for full curriculum units' USING ERRCODE = '23514';
    END IF;
    IF NEW.supersedes_id IS NOT NULL THEN
      -- shortcut: no row lock, since FOR SHARE would apply the update policy and hide the published row
      -- from authors; the open-version index still stops duplicates. Lock if retire races matter.
      SELECT * INTO prior FROM curriculum_units
        WHERE district_id = NEW.district_id AND id = NEW.supersedes_id;
      IF prior.status IS DISTINCT FROM 'published' OR prior.course_id <> NEW.course_id
        OR prior.lineage_id <> NEW.lineage_id OR NEW.version <> prior.version + 1 OR prior.kind <> NEW.kind THEN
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
    NEW.school_reviewed_by := NULL;
  ELSIF OLD.status = 'submitted' AND NEW.status = 'submitted' THEN
    -- The school's review: one principal approval, nothing else changes.
    IF OLD.school_reviewed_by IS NOT NULL OR NEW.school_reviewed_by IS DISTINCT FROM eduos_ctx_user()
      OR (to_jsonb(NEW) - fixed - content - 'school_reviewed_by' - 'school_reviewed_at')
        IS DISTINCT FROM (to_jsonb(OLD) - fixed - content - 'school_reviewed_by' - 'school_reviewed_at') THEN
      RAISE EXCEPTION 'invalid school review' USING ERRCODE = '23514';
    END IF;
  -- Reviewers record themselves: an author can't name someone else as the one who sent it back.
  ELSIF OLD.status = 'submitted' AND NEW.status = 'draft' AND NEW.returned_by = eduos_ctx_user() THEN
    NEW.submitted_at := NULL;
    NEW.school_reviewed_by := NULL;
  ELSIF OLD.status = 'submitted' AND NEW.status = 'published' THEN
    NEW.published_at := now();
    NEW.returned_by := OLD.returned_by;
    NEW.return_reason := OLD.return_reason;
    NEW.school_reviewed_by := OLD.school_reviewed_by;
    NEW.school_reviewed_at := OLD.school_reviewed_at;
  ELSIF OLD.status IN ('draft','submitted','published') AND NEW.status = 'retired'
    AND (NEW.published_by, NEW.published_at, NEW.submitted_at, NEW.school_reviewed_by, NEW.school_reviewed_at)
      IS NOT DISTINCT FROM (OLD.published_by, OLD.published_at, OLD.submitted_at, OLD.school_reviewed_by, OLD.school_reviewed_at) THEN
    NEW.retired_at := now();
  ELSE
    RAISE EXCEPTION 'invalid curriculum unit transition' USING ERRCODE = '23514';
  END IF;
  NEW.school_reviewed_at := CASE WHEN NEW.school_reviewed_by IS NULL THEN NULL
    WHEN OLD.school_reviewed_by IS NULL THEN now() ELSE OLD.school_reviewed_at END;
  RETURN NEW;
END $$;
