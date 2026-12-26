-- WATCH-01 slice 9 part 2 (db/368): refund helpers for viewer passes (answer 6: "They can be handled by the
-- school principal or delegate"). The owner chose, on 22 December 2026, "Helper asks, principal confirms".
-- A school's principal, or the superintendent, names staff at that school (a vice principal, teacher or school
-- secretary) as helpers for up to 90 days at a time, as access grants are (src/server.js). A helper sees the
-- school's viewer sales and asks for a refund; the principal or superintendent confirms or declines it, and the
-- refund then runs through the district's existing refund as them (src/commerce/service.js), so the payment
-- rules don't change and two people are on every refund. A helper reaches viewer sales at their own school
-- only: no family sales, no other school, no reports, and they can't name anyone. Nobody names themselves, and
-- nobody confirms their own request.
--
-- Definer-only tables: the runtime role has no direct grant (runtime_grants.template.sql).

CREATE TABLE viewer_refund_delegates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id) ON DELETE CASCADE,
  school_id uuid NOT NULL,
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
CREATE UNIQUE INDEX viewer_refund_delegates_one_live ON viewer_refund_delegates(school_id, user_id) WHERE removed_at IS NULL;
ALTER TABLE viewer_refund_delegates ENABLE ROW LEVEL SECURITY;
ALTER TABLE viewer_refund_delegates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON viewer_refund_delegates
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY owner_only ON viewer_refund_delegates AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('viewer_refund_delegates');
  END IF;
END $$;

-- Names (p_on) or removes a helper. Answers ok, not_allowed, user_not_eligible, invalid_expiry or not_found.
CREATE FUNCTION eduos_viewer_refund_delegate_set(p_school uuid, p_user uuid, p_expires timestamptz, p_on boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); me uuid := eduos_ctx_user();
BEGIN
  IF d IS NULL OR me IS NULL THEN RAISE EXCEPTION 'session context required' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM schools WHERE id = p_school AND district_id = d) OR NOT eduos_stream_blur_lead(p_school) THEN RETURN 'not_allowed'; END IF;
  IF NOT coalesce(p_on, false) THEN
    UPDATE viewer_refund_delegates SET removed_at = clock_timestamp(), removed_by = me
     WHERE district_id = d AND school_id = p_school AND user_id = p_user AND removed_at IS NULL;
    RETURN CASE WHEN FOUND THEN 'ok' ELSE 'not_found' END;
  END IF;
  IF p_user = me OR NOT EXISTS (
       SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id AND u.status = 'active'
        WHERE m.district_id = d AND m.school_id = p_school AND m.user_id = p_user AND m.status = 'active'
          AND m.role IN ('vice_principal', 'teacher', 'school_secretary')) THEN
    RETURN 'user_not_eligible';
  END IF;
  IF p_expires IS NULL OR p_expires <= now() OR p_expires > now() + interval '90 days' THEN RETURN 'invalid_expiry'; END IF;
  -- Naming again renews: the old naming ends, a new one starts, so the history stays.
  UPDATE viewer_refund_delegates SET removed_at = clock_timestamp(), removed_by = me
   WHERE district_id = d AND school_id = p_school AND user_id = p_user AND removed_at IS NULL;
  INSERT INTO viewer_refund_delegates(district_id, school_id, user_id, named_by, expires_at) VALUES (d, p_school, p_user, me, p_expires);
  RETURN 'ok';
END; $$;

-- The school's current helpers, for its principal or the superintendent.
CREATE FUNCTION eduos_viewer_refund_delegates(p_school uuid)
RETURNS TABLE(user_id uuid, display_name text, named_at timestamptz, expires_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district();
BEGIN
  IF d IS NULL OR NOT eduos_stream_blur_lead(p_school) THEN RAISE EXCEPTION 'not a school lead' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT x.user_id, u.display_name, x.named_at, x.expires_at FROM viewer_refund_delegates x JOIN users u ON u.id = x.user_id
    WHERE x.district_id = d AND x.school_id = p_school AND x.removed_at IS NULL AND x.expires_at > now() ORDER BY u.display_name;
END; $$;

-- Whether the caller is a helper now at their own school (the session's school).
CREATE FUNCTION eduos_viewer_refund_helper() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM viewer_refund_delegates x
    WHERE x.district_id = eduos_ctx_district() AND x.school_id = eduos_ctx_school() AND x.user_id = eduos_ctx_user()
      AND x.removed_at IS NULL AND x.expires_at > now()
      AND eduos_ctx_role() IN ('vice_principal', 'teacher', 'school_secretary'))
$$;

-- Viewer sales at a school (db/350's orders), for its lead or a current helper there. No family sale is listed.
CREATE FUNCTION eduos_viewer_sales(p_school uuid)
RETURNS TABLE(payment_id uuid, event_title text, payer_name text, amount_cents integer, currency text, status text,
              created_at timestamptz, checked_in boolean, refund_requested boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district();
BEGIN
  IF d IS NULL OR NOT (eduos_stream_blur_lead(p_school) OR (p_school = eduos_ctx_school() AND eduos_viewer_refund_helper())) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT p.id, e.title, u.display_name, p.amount_cents, p.currency::text, p.status, p.created_at,
           EXISTS (SELECT 1 FROM event_tickets t WHERE t.order_id = o.id AND t.status = 'checked_in'),
           EXISTS (SELECT 1 FROM viewer_refund_requests r WHERE r.payment_id = p.id AND r.status = 'pending')
      FROM viewer_pass_orders v
      JOIN event_ticket_orders o ON o.id = v.order_id AND o.district_id = d
      JOIN commerce_payments p ON p.ticket_order_id = o.id AND p.district_id = d
      JOIN school_events e ON e.id = o.event_id AND e.district_id = d
      JOIN users u ON u.id = p.payer_user_id
     WHERE v.district_id = d AND v.school_id = p_school AND p.school_id = p_school
       AND p.status IN ('succeeded', 'refund_pending', 'refunded')
     ORDER BY p.created_at DESC LIMIT 200;
END; $$;

CREATE TABLE viewer_refund_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id) ON DELETE CASCADE,
  school_id uuid NOT NULL,
  payment_id uuid NOT NULL REFERENCES commerce_payments(id),
  requested_by uuid NOT NULL REFERENCES users(id),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK ((status = 'pending') = (decided_by IS NULL)),
  CHECK ((decided_at IS NULL) = (decided_by IS NULL)),
  CHECK (decided_by IS NULL OR decided_by <> requested_by)
);
CREATE UNIQUE INDEX viewer_refund_requests_one_pending ON viewer_refund_requests(payment_id) WHERE status = 'pending';
ALTER TABLE viewer_refund_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE viewer_refund_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON viewer_refund_requests
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY owner_only ON viewer_refund_requests AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('viewer_refund_requests');
  END IF;
END $$;

-- A helper asks for a refund of a viewer sale at their school. Answers ok, not_allowed, payment_not_found,
-- payment_not_refundable or already_requested.
CREATE FUNCTION eduos_viewer_refund_request(p_payment uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); s uuid := eduos_ctx_school(); p record;
BEGIN
  IF d IS NULL OR eduos_ctx_user() IS NULL THEN RAISE EXCEPTION 'session context required' USING ERRCODE = '42501'; END IF;
  IF NOT eduos_viewer_refund_helper() THEN RETURN 'not_allowed'; END IF;
  SELECT x.id, x.status INTO p FROM commerce_payments x JOIN viewer_pass_orders v ON v.order_id = x.ticket_order_id AND v.district_id = x.district_id
   WHERE x.id = p_payment AND x.district_id = d AND x.school_id = s AND v.school_id = s AND x.purpose = 'event_tickets'
   FOR UPDATE OF x;
  IF NOT FOUND THEN RETURN 'payment_not_found'; END IF;
  IF p.status <> 'succeeded' THEN RETURN 'payment_not_refundable'; END IF;
  IF EXISTS (SELECT 1 FROM viewer_refund_requests r WHERE r.payment_id = p.id AND r.status = 'pending') THEN RETURN 'already_requested'; END IF;
  INSERT INTO viewer_refund_requests(district_id, school_id, payment_id, requested_by) VALUES (d, s, p.id, eduos_ctx_user());
  RETURN 'ok';
END; $$;

-- The school's refund requests waiting for its principal or the superintendent.
CREATE FUNCTION eduos_viewer_refund_requests(p_school uuid)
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
     WHERE r.district_id = d AND r.school_id = p_school AND r.status = 'pending'
     ORDER BY r.requested_at LIMIT 200;
END; $$;

-- The lead's decision. Answers the payment to refund (approved), or raises: P0002 when there's no such pending
-- request, 42501 when the caller isn't the school's lead or asked for it themselves.
CREATE FUNCTION eduos_viewer_refund_decide(p_request uuid, p_approve boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); me uuid := eduos_ctx_user(); r record;
BEGIN
  IF d IS NULL OR me IS NULL THEN RAISE EXCEPTION 'session context required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM viewer_refund_requests x WHERE x.id = p_request AND x.district_id = d AND x.status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no pending request' USING ERRCODE = 'P0002'; END IF;
  IF NOT eduos_stream_blur_lead(r.school_id) OR r.requested_by = me THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501'; END IF;
  UPDATE viewer_refund_requests SET status = CASE WHEN coalesce(p_approve, false) THEN 'approved' ELSE 'declined' END,
         decided_by = me, decided_at = clock_timestamp()
   WHERE id = r.id;
  RETURN r.payment_id;
END; $$;

REVOKE ALL ON FUNCTION eduos_viewer_refund_delegate_set(uuid, uuid, timestamptz, boolean), eduos_viewer_refund_delegates(uuid),
  eduos_viewer_refund_helper(), eduos_viewer_sales(uuid), eduos_viewer_refund_request(uuid), eduos_viewer_refund_requests(uuid),
  eduos_viewer_refund_decide(uuid, boolean) FROM PUBLIC;
