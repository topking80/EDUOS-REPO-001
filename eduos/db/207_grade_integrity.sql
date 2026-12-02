-- Grade integrity (db/173): who may grade, and nothing is lost when a grade changes.
--
-- Before this:
--  * any teacher who taught a learner could write that learner's grade on any
--    assignment at the school, a colleague's included, and the audit record
--    held neither the old nor the new score;
--  * a learner's resubmission erased the teacher's score and feedback with no
--    copy kept (and left points and rubric scores behind, out of step);
--  * any staff role could add rows to teacher rosters directly.
--
-- Now:
--  * a grade (score, points, rubric, feedback, held or returned) is written
--    only by someone who manages the assignment: its teacher or the course
--    teacher, a school leader, the superintendent (eduos_can_manage_assignment),
--    or a definer running as the table owner, such as LTI score passback.
--    Other staff still read it.
--  * whenever a grade is replaced or cleared, the earlier graded version is
--    kept in assignment_submission_versions (append-only), with who changed
--    it and why ('regraded' or 'resubmitted').
--  * a learner's resubmission may clear the grade fields (never set them).
--  * roster rows are written only by school leaders, district IT and the SIS sync.

CREATE TABLE assignment_submission_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  submission_id uuid NOT NULL,
  assignment_id uuid NOT NULL,
  student_id uuid NOT NULL,
  version jsonb NOT NULL,
  reason text NOT NULL CHECK (reason IN ('regraded', 'resubmitted')),
  changed_by uuid REFERENCES users(id),
  changed_role text,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assignment_submission_versions_sub ON assignment_submission_versions(district_id, submission_id, changed_at DESC);
ALTER TABLE assignment_submission_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE assignment_submission_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assignment_submission_versions AS RESTRICTIVE FOR ALL
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY tenant_scope ON assignment_submission_versions
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read like the submission itself, but not by families or learners (earlier grades are staff records).
CREATE POLICY scope_read ON assignment_submission_versions AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR (coalesce(eduos_ctx_role(), '') NOT IN ('pupil', 'parent') AND eduos_can_see_submission(assignment_id, student_id)));
-- Written only by the trigger below (a definer).
CREATE POLICY definer_write ON assignment_submission_versions AS RESTRICTIVE FOR INSERT WITH CHECK (eduos_is_table_owner());
CREATE FUNCTION eduos_submission_versions_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('eduos.retention_purge', true) = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'assignment_submission_versions is append-only';
END $$;
CREATE TRIGGER assignment_submission_versions_append_only BEFORE UPDATE OR DELETE ON assignment_submission_versions
  FOR EACH ROW EXECUTE FUNCTION eduos_submission_versions_append_only();

-- Only the assignment's managers grade. This check runs as the caller (not a
-- definer), so a definer that writes grades on the system's behalf, such as
-- LTI score passback (db/099), runs as the table owner and passes.
CREATE FUNCTION eduos_submission_grade_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- The table owner (migrations, definers) and superusers (who bypass row security anyway) pass;
  -- learners and families are the learner guard's to refuse.
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
     OR coalesce(eduos_ctx_role(), '') IN ('pupil', 'parent') THEN RETURN NEW; END IF;
  IF (CASE WHEN TG_OP = 'INSERT' THEN
        NEW.graded_at IS NOT NULL OR NEW.score IS NOT NULL OR NEW.points_earned IS NOT NULL OR NEW.rubric_scores IS NOT NULL
        OR NEW.feedback IS NOT NULL OR NEW.held_at IS NOT NULL OR NEW.returned_at IS NOT NULL
      ELSE
        (NEW.score, NEW.points_earned, NEW.rubric_scores::text, NEW.feedback, NEW.graded_at, NEW.graded_by, NEW.held_at, NEW.returned_at)
          IS DISTINCT FROM (OLD.score, OLD.points_earned, OLD.rubric_scores::text, OLD.feedback, OLD.graded_at, OLD.graded_by, OLD.held_at, OLD.returned_at)
      END) AND NOT eduos_can_manage_assignment(NEW.assignment_id) THEN
    RAISE EXCEPTION 'only_the_assignment_teacher_grades' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER assignment_submissions_grade_guard BEFORE INSERT OR UPDATE ON assignment_submissions
  FOR EACH ROW EXECUTE FUNCTION eduos_submission_grade_guard();

-- Keep the earlier graded version whenever what it says changes or is cleared,
-- whoever changed it (a definer: only it writes the history).
CREATE FUNCTION eduos_submission_keep_version() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.graded_at IS NOT NULL
     AND (NEW.score, NEW.points_earned, NEW.rubric_scores::text, NEW.feedback, NEW.graded_at)
         IS DISTINCT FROM (OLD.score, OLD.points_earned, OLD.rubric_scores::text, OLD.feedback, OLD.graded_at) THEN
    INSERT INTO assignment_submission_versions(district_id, submission_id, assignment_id, student_id, version, reason, changed_by, changed_role)
      VALUES (OLD.district_id, OLD.id, OLD.assignment_id, OLD.student_id,
              jsonb_build_object('score', OLD.score, 'points_earned', OLD.points_earned, 'rubric_scores', OLD.rubric_scores, 'feedback', OLD.feedback,
                'graded_by', OLD.graded_by, 'graded_at', OLD.graded_at, 'grade_source', OLD.grade_source, 'returned_at', OLD.returned_at,
                'held_at', OLD.held_at, 'response_text', OLD.response_text, 'submitted_at', OLD.submitted_at),
              CASE WHEN NEW.graded_at IS NULL THEN 'resubmitted' ELSE 'regraded' END,
              nullif(current_setting('app.user_id', true), '')::uuid, nullif(coalesce(eduos_ctx_role(), ''), ''));
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_submission_keep_version() FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_submission_grade_guard() FROM PUBLIC;
CREATE TRIGGER assignment_submissions_keep_version BEFORE UPDATE ON assignment_submissions
  FOR EACH ROW EXECUTE FUNCTION eduos_submission_keep_version();

-- A learner (or family) never sets a grade; a resubmission may clear one (the
-- grade guard above keeps the earlier version).
CREATE OR REPLACE FUNCTION eduos_submission_learner_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_owner_session() OR coalesce(eduos_ctx_role(), '') NOT IN ('pupil', 'parent') THEN RETURN NEW; END IF;
  IF NEW.graded_at IS NOT NULL OR NEW.graded_by IS NOT NULL OR NEW.score IS NOT NULL OR NEW.feedback IS NOT NULL
     OR NEW.returned_at IS NOT NULL OR NEW.held_at IS NOT NULL
     OR (TG_OP = 'INSERT' AND (NEW.points_earned IS NOT NULL OR NEW.rubric_scores IS NOT NULL))
     OR (TG_OP = 'UPDATE' AND ((NEW.points_earned IS NOT NULL AND NEW.points_earned IS DISTINCT FROM OLD.points_earned)
                               OR (NEW.rubric_scores IS NOT NULL AND NEW.rubric_scores::text IS DISTINCT FROM OLD.rubric_scores::text)
                               OR NEW.grade_source IS DISTINCT FROM OLD.grade_source)) THEN
    RAISE EXCEPTION 'learners and families cannot grade work' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

-- Rosters: school leaders, district IT and the SIS sync (not teachers themselves).
-- An empty role is a background job with no session (the scheduled SIS sync), as in db/183.
ALTER POLICY roster_write ON teacher_student_rosters
  WITH CHECK ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') IN ('', 'principal', 'superintendent', 'it_admin', 'sis_scheduler'));
ALTER POLICY roster_update ON teacher_student_rosters
  USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') IN ('', 'principal', 'superintendent', 'it_admin', 'sis_scheduler'));
CREATE POLICY roster_delete ON teacher_student_rosters AS RESTRICTIVE FOR DELETE
  USING ((SELECT eduos_is_table_owner()) OR coalesce((SELECT eduos_ctx_role()), '') IN ('', 'principal', 'superintendent', 'it_admin', 'sis_scheduler'));

DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('assignment_submission_versions');
  END IF;
END $$;
