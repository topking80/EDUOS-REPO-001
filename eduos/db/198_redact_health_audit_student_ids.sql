-- SEC-06 (2026-11-29 audit follow-up, approved by the district owner): remove
-- student IDs from audit events written before SEC-05 (#303). Two kinds named
-- a learner next to health information, readable by anyone who can read the
-- audit log (superintendents, IT admins, school leaders):
--   record / physical_clearance   detail 'student=<id>;expires=<date>'
--   break_glass / ho_access_grant detail 'student=<id>'
-- Each event still names its record (the clearance, the emergency grant), which
-- only clearance or Health Office readers can tie to a learner.
--
-- audit_events is append-only (audit_no_update, db/001). This is the one
-- owner-run exception: the trigger, and forced row-level security (so the
-- owner sees every district's rows), are switched off only inside this
-- migration's transaction, for these rows, and back on before it commits; if
-- anything fails, nothing changes. Each edited row keeps its id, time, actor and
-- action, and its detail ends 'redacted=student_id' so the edit is visible.
-- Copies already exported (POST /api/audit/export) are not reachable here.
-- Safe to run again: rows already redacted don't match.

ALTER TABLE audit_events DISABLE TRIGGER audit_no_update;
ALTER TABLE audit_events NO FORCE ROW LEVEL SECURITY;

UPDATE audit_events
   SET detail = concat_ws(';', nullif(ltrim(regexp_replace(detail, '(^|;)student=[^;]*', '', 'g'), ';'), ''), 'redacted=student_id')
 WHERE ((action = 'record' AND resource_type = 'physical_clearance') OR (action = 'break_glass' AND resource_type = 'ho_access_grant'))
   AND detail ~ '(^|;)student=';

ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE TRIGGER audit_no_update;
