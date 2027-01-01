-- FIN-13 (db/436): a second person on every ticket and marketplace refund
-- (docs/FIN-13-REFUND-SECOND-PERSON-REQUIREMENTS.md). Reuses db/368's "one asks,
-- another confirms" requests, now for any payment, and lets an office official
-- (a school secretary) be delegated as the second person. The refund itself is
-- still run by a principal or the superintendent: the one who confirms, or,
-- when a delegate confirms, the leader who asked. A trigger refuses any other
-- way of moving a payment from succeeded into a refund.
--
-- Definer-only tables: the runtime role has no direct grant (runtime_grants.template.sql).

CREATE TABLE refund_delegates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id) ON DELETE CASCADE,
  school_id uuid, -- NULL: district purchases
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  named_by uuid NOT NULL REFERENCES users(id),
  named_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  removed_by uuid REFERENCES users(id),
  removed_at timestamptz,
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK (user_id <> named_by),
  CHECK (expires_at > named_at),
  CHECK ((removed_at IS NULL) = (removed_by IS NULL))
);
CREATE UNIQUE INDEX refund_delegates_one_live ON refund_delegates(district_id, coalesce(school_id, district_id), user_id) WHERE removed_at IS NULL;
ALTER TABLE refund_delegates ENABLE ROW LEVEL SECURITY;
ALTER TABLE refund_delegates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON refund_delegates
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY owner_only ON refund_delegates AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('refund_delegates');
  END IF;
END $$;

-- Requests may now be withdrawn, may be for a district purchase (no school), and
-- record when their one refund attempt was used.
ALTER TABLE viewer_refund_requests ALTER COLUMN school_id DROP NOT NULL;
ALTER TABLE viewer_refund_requests ADD COLUMN spent_at timestamptz;
UPDATE viewer_refund_requests SET spent_at = decided_at WHERE status = 'approved';
DO $$ DECLARE c record; BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'viewer_refund_requests'::regclass AND contype = 'c' LOOP
    EXECUTE format('ALTER TABLE viewer_refund_requests DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE viewer_refund_requests
  ADD CONSTRAINT viewer_refund_requests_status_check CHECK (status IN ('pending', 'approved', 'declined', 'withdrawn')),
  ADD CONSTRAINT viewer_refund_requests_decided CHECK ((status IN ('approved', 'declined')) = (decided_by IS NOT NULL)),
  ADD CONSTRAINT viewer_refund_requests_decided_at CHECK ((status = 'pending') = (decided_at IS NULL)),
  ADD CONSTRAINT viewer_refund_requests_two_people CHECK (decided_by IS NULL OR decided_by <> requested_by),
  ADD CONSTRAINT viewer_refund_requests_spent CHECK (spent_at IS NULL OR status = 'approved');

-- Names (p_on) or removes a delegate. A principal names for their own school;
-- the superintendent names for any school, or (p_school NULL) for district
-- purchases. Answers ok, not_allowed, user_not_eligible, invalid_expiry or not_found.
CREATE FUNCTION eduos_refund_delegate_set(p_school uuid, p_user uuid, p_expires timestamptz, p_on boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); me uuid := eduos_ctx_user();
BEGIN
  IF d IS NULL OR me IS NULL THEN RAISE EXCEPTION 'session context required' USING ERRCODE = '42501'; END IF;
  IF NOT coalesce(eduos_ctx_role() = 'superintendent' OR (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school()), false)
     OR eduos_ctx_is_vice_principal() -- naming is assigning authority, which db/121 keeps from vice principals
     OR (p_school IS NOT NULL AND NOT EXISTS (SELECT 1 FROM schools WHERE id = p_school AND district_id = d)) THEN
    RETURN 'not_allowed';
  END IF;
  IF NOT coalesce(p_on, false) THEN
    UPDATE refund_delegates SET removed_at = clock_timestamp(), removed_by = me
     WHERE district_id = d AND school_id IS NOT DISTINCT FROM p_school AND user_id = p_user AND removed_at IS NULL;
    RETURN CASE WHEN FOUND THEN 'ok' ELSE 'not_found' END;
  END IF;
  IF p_user = me OR NOT EXISTS (
       SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id AND u.status = 'active'
        WHERE m.district_id = d AND m.user_id = p_user AND m.status = 'active' AND m.role = 'school_secretary'
          AND (p_school IS NULL OR m.school_id = p_school)) THEN
    RETURN 'user_not_eligible';
  END IF;
  IF p_expires IS NULL OR p_expires <= now() OR p_expires > now() + interval '90 days' THEN RETURN 'invalid_expiry'; END IF;
  -- Naming again renews: the old naming ends, a new one starts, so the history stays.
  UPDATE refund_delegates SET removed_at = clock_timestamp(), removed_by = me
   WHERE district_id = d AND school_id IS NOT DISTINCT FROM p_school AND user_id = p_user AND removed_at IS NULL;
  INSERT INTO refund_delegates(district_id, school_id, user_id, named_by, expires_at) VALUES (d, p_school, p_user, me, p_expires);
  RETURN 'ok';
END; $$;

CREATE FUNCTION eduos_refund_delegates(p_school uuid)
RETURNS TABLE(user_id uuid, display_name text, named_at timestamptz, expires_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district();
BEGIN
  IF d IS NULL OR NOT coalesce(eduos_ctx_role() = 'superintendent' OR (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school()), false) THEN
    RAISE EXCEPTION 'not a school lead' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT x.user_id, u.display_name, x.named_at, x.expires_at FROM refund_delegates x JOIN users u ON u.id = x.user_id
    WHERE x.district_id = d AND x.school_id IS NOT DISTINCT FROM p_school AND x.removed_at IS NULL AND x.expires_at > now() ORDER BY u.display_name;
END; $$;

-- The membership in which a person may run a refund for this school now
-- (p_school NULL: a district purchase), or NULL. A vice principal acts with the
-- principal's authority (db/121).
CREATE FUNCTION eduos_refund_leader(p_user uuid, p_school uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.role FROM memberships m JOIN users u ON u.id = m.user_id AND u.status = 'active'
   WHERE m.district_id = eduos_ctx_district() AND m.user_id = p_user AND m.status = 'active'
     AND (m.role = 'superintendent' OR (m.role IN ('principal', 'vice_principal') AND m.school_id = p_school))
   ORDER BY (m.role = 'superintendent') DESC LIMIT 1
$$;

-- Whether the caller may be the second person on a request: never its asker; a
-- leader of that school (or the superintendent); or a delegate, and only when a
-- leader asked, because that leader is then the one who runs the refund.
CREATE FUNCTION eduos_refund_may_confirm(p_school uuid, p_asker uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(p_asker <> eduos_ctx_user() AND (
       eduos_ctx_role() = 'superintendent'
    OR (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school())
    -- A school delegation counts only while they are signed in as that school's secretary:
    -- someone who moved to another school keeps no say over the old one.
    OR (eduos_ctx_role() = 'school_secretary' AND (p_school IS NULL OR p_school = eduos_ctx_school())
        AND eduos_refund_leader(p_asker, p_school) IS NOT NULL AND EXISTS (
          SELECT 1 FROM refund_delegates x
           WHERE x.district_id = eduos_ctx_district() AND x.user_id = eduos_ctx_user() AND x.school_id IS NOT DISTINCT FROM p_school
             AND x.removed_at IS NULL AND x.expires_at > now()))), false)
$$;

-- A principal or the superintendent asks for a refund. Answers ok, not_allowed,
-- not_purchaser, payment_not_refundable, ticket_already_used or already_requested.
-- A district purchase is asked for by the superintendent who made it: the policy on
-- marketplace_purchases lets nobody else record the refund.
CREATE FUNCTION eduos_refund_ask(p_payment uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); me uuid := eduos_ctx_user(); p record;
BEGIN
  IF d IS NULL OR me IS NULL THEN RAISE EXCEPTION 'session context required' USING ERRCODE = '42501'; END IF;
  SELECT x.id, x.status, x.school_id, x.purpose, x.ticket_order_id, x.marketplace_purchase_id INTO p FROM commerce_payments x
   WHERE x.id = p_payment AND x.district_id = d FOR UPDATE;
  IF NOT FOUND OR NOT coalesce(eduos_ctx_role() = 'superintendent'
       OR (eduos_ctx_role() = 'principal' AND p.purpose = 'event_tickets' AND p.school_id = eduos_ctx_school()), false) THEN
    RETURN 'not_allowed';
  END IF;
  IF p.purpose = 'marketplace_license'
     AND NOT EXISTS (SELECT 1 FROM marketplace_purchases m WHERE m.id = p.marketplace_purchase_id AND m.created_by = me) THEN
    RETURN 'not_purchaser';
  END IF;
  IF p.status <> 'succeeded' THEN RETURN 'payment_not_refundable'; END IF;
  IF p.purpose = 'event_tickets' AND EXISTS (SELECT 1 FROM event_tickets t WHERE t.order_id = p.ticket_order_id AND t.status = 'checked_in') THEN
    RETURN 'ticket_already_used';
  END IF;
  IF EXISTS (SELECT 1 FROM viewer_refund_requests r WHERE r.payment_id = p.id AND r.status = 'pending') THEN RETURN 'already_requested'; END IF;
  INSERT INTO viewer_refund_requests(district_id, school_id, payment_id, requested_by) VALUES (d, p.school_id, p.id, me);
  RETURN 'ok';
END; $$;

-- Waiting requests the caller may confirm, or asked for.
CREATE FUNCTION eduos_refund_requests_open()
RETURNS TABLE(request_id uuid, payment_id uuid, title text, payer_name text, amount_cents integer, currency text,
              requested_by_name text, requested_at timestamptz, can_confirm boolean, mine boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.id, p.id, coalesce(e.title, l.name, 'Purchase'), payer.display_name, p.amount_cents, p.currency::text,
         asker.display_name, r.requested_at, eduos_refund_may_confirm(r.school_id, r.requested_by), r.requested_by = eduos_ctx_user()
    FROM viewer_refund_requests r
    JOIN commerce_payments p ON p.id = r.payment_id AND p.district_id = r.district_id
    JOIN users payer ON payer.id = p.payer_user_id
    JOIN users asker ON asker.id = r.requested_by
    LEFT JOIN event_ticket_orders o ON o.id = p.ticket_order_id
    LEFT JOIN school_events e ON e.id = o.event_id
    LEFT JOIN marketplace_purchases m ON m.id = p.marketplace_purchase_id
    LEFT JOIN marketplace_listings l ON l.id = m.listing_id
   WHERE r.district_id = eduos_ctx_district() AND r.status = 'pending'
     AND (r.requested_by = eduos_ctx_user() OR eduos_refund_may_confirm(r.school_id, r.requested_by))
   ORDER BY r.requested_at LIMIT 200
$$;

-- Approve, decline or withdraw. On approval answers who runs the refund: the
-- caller when they lead and it is a ticket; the one who asked when the caller is
-- a delegate, or when it is a district purchase (theirs to record, see above).
-- P0002: no such waiting request. 42501: not allowed. 55000: the asker may no longer ask.
CREATE FUNCTION eduos_refund_decide(p_request uuid, p_decision text)
RETURNS TABLE(paid_id uuid, run_user uuid, run_role text, run_school uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); me uuid := eduos_ctx_user(); r record; asker_role text;
BEGIN
  IF d IS NULL OR me IS NULL THEN RAISE EXCEPTION 'session context required' USING ERRCODE = '42501'; END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approved', 'declined', 'withdrawn') THEN RAISE EXCEPTION 'unknown decision' USING ERRCODE = '22023'; END IF;
  SELECT * INTO r FROM viewer_refund_requests x WHERE x.id = p_request AND x.district_id = d AND x.status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no pending request' USING ERRCODE = 'P0002'; END IF;
  IF p_decision = 'withdrawn' THEN
    IF r.requested_by <> me THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501'; END IF;
    UPDATE viewer_refund_requests SET status = 'withdrawn', decided_at = clock_timestamp() WHERE id = r.id;
    RETURN QUERY SELECT r.payment_id, NULL::uuid, NULL::text, NULL::uuid;
    RETURN;
  END IF;
  IF NOT eduos_refund_may_confirm(r.school_id, r.requested_by) THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501'; END IF;
  asker_role := eduos_refund_leader(r.requested_by, r.school_id);
  IF p_decision = 'approved' AND asker_role IS NULL AND NOT EXISTS (
       -- A helper may ask only for a viewer sale.
       SELECT 1 FROM viewer_refund_delegates h JOIN memberships m ON m.user_id = h.user_id AND m.school_id = h.school_id
         JOIN commerce_payments p ON p.id = r.payment_id
         JOIN viewer_pass_orders v ON v.order_id = p.ticket_order_id AND v.district_id = p.district_id
          AND m.status = 'active' AND m.role IN ('vice_principal', 'teacher', 'school_secretary')
        WHERE h.district_id = d AND h.school_id = r.school_id AND h.user_id = r.requested_by AND h.removed_at IS NULL AND h.expires_at > now()) THEN
    RAISE EXCEPTION 'the person who asked may no longer ask' USING ERRCODE = '55000';
  END IF;
  UPDATE viewer_refund_requests SET status = p_decision, decided_by = me, decided_at = clock_timestamp() WHERE id = r.id;
  IF eduos_ctx_role() = 'school_secretary'
     OR EXISTS (SELECT 1 FROM commerce_payments p WHERE p.id = r.payment_id AND p.purpose = 'marketplace_license') THEN
    RETURN QUERY SELECT r.payment_id, r.requested_by, asker_role, CASE WHEN asker_role <> 'superintendent' THEN r.school_id END;
  ELSE
    RETURN QUERY SELECT r.payment_id, me, eduos_ctx_role(), eduos_ctx_school();
  END IF;
END; $$;

-- db/368's two functions follow the same rules: a lead's list leaves out their
-- own asks, and the old decision goes through the new one.
CREATE OR REPLACE FUNCTION eduos_viewer_refund_requests(p_school uuid)
RETURNS TABLE(request_id uuid, payment_id uuid, event_title text, payer_name text, amount_cents integer, currency text,
              requested_by_name text, requested_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district();
BEGIN
  IF d IS NULL OR NOT eduos_stream_blur_lead(p_school) THEN RAISE EXCEPTION 'not a school lead' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
    SELECT r.id, p.id, e.title, payer.display_name, p.amount_cents, p.currency::text, asker.display_name, r.requested_at
      FROM viewer_refund_requests r
      JOIN commerce_payments p ON p.id = r.payment_id AND p.district_id = d
      JOIN event_ticket_orders o ON o.id = p.ticket_order_id AND o.district_id = d
      JOIN school_events e ON e.id = o.event_id AND e.district_id = d
      JOIN users payer ON payer.id = p.payer_user_id
      JOIN users asker ON asker.id = r.requested_by
     WHERE r.district_id = d AND r.school_id = p_school AND r.status = 'pending' AND r.requested_by <> eduos_ctx_user()
     ORDER BY r.requested_at LIMIT 200;
END; $$;
CREATE OR REPLACE FUNCTION eduos_viewer_refund_decide(p_request uuid, p_approve boolean) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT paid_id FROM eduos_refund_decide(p_request, CASE WHEN coalesce(p_approve, false) THEN 'approved' ELSE 'declined' END)
$$;

-- The rule itself: a payment leaves 'succeeded' for a refund only on a confirmed,
-- unused request by two different people, by one of the two. One confirmation, one attempt.
CREATE FUNCTION eduos_refund_second_person() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status = 'succeeded' AND NEW.status IN ('refund_pending', 'refunded') THEN
    UPDATE viewer_refund_requests r SET spent_at = clock_timestamp()
     WHERE r.district_id = OLD.district_id AND r.payment_id = OLD.id AND r.status = 'approved' AND r.spent_at IS NULL
       AND r.decided_by <> r.requested_by AND eduos_ctx_user() IN (r.requested_by, r.decided_by);
    IF NOT FOUND THEN RAISE EXCEPTION 'a refund needs a second person' USING ERRCODE = '42501'; END IF;
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER commerce_payments_second_person BEFORE UPDATE OF status ON commerce_payments
  FOR EACH ROW EXECUTE FUNCTION eduos_refund_second_person();

REVOKE ALL ON FUNCTION eduos_refund_delegate_set(uuid, uuid, timestamptz, boolean), eduos_refund_delegates(uuid),
  eduos_refund_leader(uuid, uuid), eduos_refund_may_confirm(uuid, uuid), eduos_refund_ask(uuid), eduos_refund_requests_open(),
  eduos_refund_decide(uuid, text), eduos_refund_second_person() FROM PUBLIC;
