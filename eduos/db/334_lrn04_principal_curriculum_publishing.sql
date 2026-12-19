-- LRN-04: a principal reviews curriculum units for courses at their own school and can send them
-- back or approve them for the district. The district curriculum lead keeps the final say:
-- only they publish or retire. Nobody reviews or publishes their own unit.
ALTER TABLE curriculum_units
  ADD COLUMN school_reviewed_by uuid REFERENCES users(id),
  ADD COLUMN school_reviewed_at timestamptz,
  ADD CHECK ((school_reviewed_by IS NULL) = (school_reviewed_at IS NULL)),
  ADD CHECK (school_reviewed_by IS NULL OR school_reviewed_by <> authored_by),
  ADD CHECK (status <> 'draft' OR school_reviewed_by IS NULL);

CREATE FUNCTION eduos_curriculum_school_reviewer(p_course uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  -- Definer runs as the table owner, so check the live membership, never eduos_is_table_owner().
  SELECT eduos_ctx_role() = 'principal' AND EXISTS (
    SELECT 1 FROM courses c
    JOIN memberships m ON m.user_id = eduos_ctx_user() AND m.district_id = c.district_id
      AND m.school_id = c.school_id AND m.role = 'principal' AND m.status = 'active'
    JOIN users u ON u.id = m.user_id AND u.status = 'active'
    WHERE c.id = p_course AND c.district_id = eduos_ctx_district() AND c.school_id = eduos_ctx_school())
$$;
REVOKE ALL ON FUNCTION eduos_curriculum_school_reviewer(uuid) FROM PUBLIC;

DROP POLICY scope_update ON curriculum_units;
CREATE POLICY scope_update ON curriculum_units AS RESTRICTIVE FOR UPDATE
  USING ((SELECT eduos_state_standards_access(true)) OR eduos_curriculum_school_reviewer(course_id)
    OR (authored_by = eduos_ctx_user() AND status IN ('draft','submitted') AND eduos_can_manage_course(course_id)))
  WITH CHECK ((status = 'draft' AND (authored_by = eduos_ctx_user() OR returned_by = eduos_ctx_user()))
    OR (status = 'submitted' AND (authored_by = eduos_ctx_user()
      OR (school_reviewed_by = eduos_ctx_user() AND eduos_curriculum_school_reviewer(course_id))))
    OR (status = 'published' AND published_by = eduos_ctx_user() AND (SELECT eduos_state_standards_access(true)))
    OR (status = 'retired' AND retired_by = eduos_ctx_user() AND (SELECT eduos_state_standards_access(true))));

CREATE OR REPLACE FUNCTION eduos_curriculum_unit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE prior curriculum_units%ROWTYPE;
DECLARE fixed text[] := ARRAY['id','district_id','course_id','lineage_id','version','supersedes_id','authored_by','created_at'];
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
