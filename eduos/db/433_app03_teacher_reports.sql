-- APP-03: a teacher reports a problem to a school team's queue (owner, 31 December 2026: teachers can report
-- all aspects) and follows their own reports. Narrow additions to db/244: a teacher adds an open, unassigned
-- report at their own school and reads only the reports they made this way. They read and change nothing else.
-- A report carries no details and no student name or health, IEP or discipline words.
ALTER TABLE school_service_work ADD COLUMN IF NOT EXISTS teacher_report boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS school_service_work_teacher_report_idx
  ON school_service_work(created_by, created_at DESC) WHERE teacher_report;

ALTER POLICY service_work_read ON school_service_work
  USING (eduos_is_table_owner() OR eduos_service_work_keeper(domain, school_id) OR assigned_to = eduos_ctx_user()
    OR (teacher_report AND eduos_ctx_role() = 'teacher' AND school_id = eduos_ctx_school() AND created_by = eduos_ctx_user()));
ALTER POLICY service_work_insert ON school_service_work
  WITH CHECK (eduos_is_table_owner() OR (created_by = eduos_ctx_user() AND (
    (eduos_service_work_keeper(domain, school_id) AND NOT teacher_report)
    OR (teacher_report AND eduos_ctx_role() = 'teacher' AND school_id = eduos_ctx_school()
      AND status = 'open' AND assigned_to IS NULL AND due_at IS NULL AND schedule_id IS NULL
      AND escalation_level = 0 AND escalated_at IS NULL AND details IS NULL
      AND eduos_coverage_note_issue(school_id, kind || ' ' || summary) IS NULL))));
