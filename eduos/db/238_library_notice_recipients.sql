-- APP-09 (1.2b): overdue and due-soon library notices go to the learner and
-- their parents and guardians (owner decision, 6 December). The notice says
-- only that a library book is overdue or due soon; titles stay in EduOS.
--
-- eduos_library_notice_recipients(notice) returns who to tell for a notice
-- the caller's school queued today: the borrower, and the active parents and
-- guardians, not custody-blocked, of the learner whose active pupil account
-- is the borrower. Library managers can't read family links or custody
-- restrictions, so this is a definer; it checks the caller with
-- eduos_library_staff, which reads memberships and never trusts the owner.

CREATE FUNCTION eduos_library_notice_recipients(p_notice uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH n AS (
    SELECT ln.district_id, ln.borrower_user_id FROM library_notice_ledger ln
    WHERE ln.id = p_notice AND ln.district_id = eduos_ctx_district() AND ln.status = 'queued'
      AND ln.notice_date = current_date AND eduos_library_staff(ln.school_id, true)
  )
  SELECT n.borrower_user_id FROM n
  UNION
  SELECT l.user_id FROM n
  JOIN student_user_links pl ON pl.district_id = n.district_id AND pl.user_id = n.borrower_user_id
   AND pl.relationship = 'pupil' AND pl.status = 'active'
  JOIN student_user_links l ON l.district_id = n.district_id AND l.student_id = pl.student_id
   AND l.relationship IN ('parent', 'guardian') AND l.status = 'active'
  WHERE NOT eduos_custody_blocked(pl.student_id, l.user_id)
$$;
REVOKE ALL ON FUNCTION eduos_library_notice_recipients(uuid) FROM PUBLIC;

-- The notice's kind.
DO $$
DECLARE def text; kinds text[];
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def
  FROM pg_constraint
  WHERE conrelid = 'notification_outbox'::regclass
    AND conname = 'notification_outbox_kind_check';
  kinds := ARRAY(SELECT DISTINCT (regexp_matches(def, '[''{,]([a-z0-9_]+)(?=[''},])', 'g'))[1]);
  IF NOT 'library' = ANY(kinds) THEN
    kinds := kinds || 'library'::text;
    ALTER TABLE notification_outbox DROP CONSTRAINT notification_outbox_kind_check;
    EXECUTE format('ALTER TABLE notification_outbox ADD CONSTRAINT notification_outbox_kind_check CHECK (kind = ANY(%L::text[]))', kinds);
  END IF;
END
$$;
