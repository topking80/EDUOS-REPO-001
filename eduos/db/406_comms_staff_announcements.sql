-- Principal announcements reach every staff role at the school (owner decision, 26 December 2026).
-- An audience could name only the principal, teacher, parent, pupil and driver, so nurses, counselors,
-- librarians, the school office, facilities and meal staff, coaches and school officers could not be sent one.
-- One new audience value, 'staff', stands for all of them. Volunteers are not staff. The athletic trainer
-- stays closed to this table (db/347) and gets the in-app notice only. Existing rows keep their audience.
ALTER TABLE comms_announcements DROP CONSTRAINT comms_announcements_audience_check;
ALTER TABLE comms_announcements ADD CONSTRAINT comms_announcements_audience_check
  CHECK (cardinality(audience) BETWEEN 1 AND 5
    AND audience <@ ARRAY['principal','teacher','parent','pupil','driver','staff']::text[]
    AND (scope = 'school' OR NOT 'staff' = ANY(audience)));

-- As db/012, plus the last line: a published school post to staff, read by a staff role at that school.
ALTER POLICY scope_read ON comms_announcements
  USING (eduos_is_table_owner() OR eduos_ctx_role()='superintendent'
    OR (school_id=eduos_ctx_school() AND (
          author_user_id=eduos_ctx_user() OR eduos_ctx_role()='principal'
          OR (status='published' AND eduos_ctx_role()=ANY(audience) AND (scope='school' OR eduos_in_class(class_teacher_id)))
          OR (status='published' AND 'staff'=ANY(audience) AND eduos_ctx_role() IN
              ('teacher','driver','sro','librarian','counselor','nurse','maintenance','lunch_staff','coach','school_secretary')))));
