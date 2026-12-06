-- OPS-10 slice 3b: a neutral family notice when a served meal takes a
-- learner's meal account below zero (owner decision, 6 December: serve, go
-- negative, tell the family without naming the learner, an amount or a
-- category; the details stay in EduOS).
--
-- eduos_meal_balance_notice(meal) returns who to tell for a meal the caller
-- just served: the learner's active parents and guardians, not custody-blocked,
-- and only when this meal's charge moved the balance from zero or above to
-- below zero. Lunch staff can't read family links, so this is a definer. It
-- tests the caller's role directly (no owner-trusting helper) and only answers
-- for a served meal the caller recorded today at their own school.

CREATE FUNCTION eduos_meal_balance_notice(p_meal uuid) RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m meal_service_records; charge integer; balance integer;
BEGIN
  SELECT * INTO m FROM meal_service_records r
   WHERE r.id = p_meal AND r.district_id = eduos_ctx_district() AND r.school_id = eduos_ctx_school()
     AND r.served_by = eduos_ctx_user() AND r.status = 'served' AND r.service_date = eduos_school_today(r.school_id)
     AND eduos_ctx_role() = 'lunch_staff';
  IF NOT FOUND THEN RETURN; END IF;
  SELECT e.amount_cents INTO charge FROM meal_account_entries e WHERE e.meal_record_id = m.id AND e.kind = 'charge';
  SELECT coalesce(sum(e.amount_cents), 0) INTO balance FROM meal_account_entries e
   WHERE e.district_id = m.district_id AND e.student_id = m.student_id;
  IF charge IS NULL OR balance >= 0 OR balance - charge < 0 THEN RETURN; END IF;
  RETURN QUERY SELECT DISTINCT l.user_id FROM student_user_links l
   WHERE l.district_id = m.district_id AND l.student_id = m.student_id AND l.status = 'active'
     AND l.relationship IN ('parent', 'guardian') AND NOT eduos_custody_blocked(m.student_id, l.user_id);
END
$$;
REVOKE ALL ON FUNCTION eduos_meal_balance_notice(uuid) FROM PUBLIC;

-- The notice's kind.
DO $$
DECLARE def text; kinds text[];
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def
  FROM pg_constraint
  WHERE conrelid = 'notification_outbox'::regclass
    AND conname = 'notification_outbox_kind_check';
  kinds := ARRAY(SELECT DISTINCT (regexp_matches(def, '[''{,]([a-z0-9_]+)(?=[''},])', 'g'))[1]);
  IF NOT 'meal_account' = ANY(kinds) THEN
    kinds := kinds || 'meal_account'::text;
    ALTER TABLE notification_outbox DROP CONSTRAINT notification_outbox_kind_check;
    EXECUTE format('ALTER TABLE notification_outbox ADD CONSTRAINT notification_outbox_kind_check CHECK (kind = ANY(%L::text[]))', kinds);
  END IF;
END
$$;
