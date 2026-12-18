-- Retain existing refund decisions and record payout confirmation on the same row.
ALTER TABLE ps_refunds
  ADD COLUMN reconciled_by uuid REFERENCES users(id),
  ADD COLUMN reconciled_at timestamptz,
  ADD COLUMN payout_reference text,
  ADD CONSTRAINT ps_refund_payout_fields CHECK (
    (reconciled_by IS NULL) = (reconciled_at IS NULL)
    AND (reconciled_by IS NULL) = (payout_reference IS NULL)),
  ADD CONSTRAINT ps_refund_payout_approved CHECK (reconciled_by IS NULL OR status = 'approved'),
  ADD CONSTRAINT ps_refund_payout_independent CHECK (
    reconciled_by <> requested_by AND reconciled_by <> decided_by),
  ADD CONSTRAINT ps_refund_payout_reference CHECK (
    length(btrim(payout_reference)) >= 3 AND length(payout_reference) <= 120),
  ADD CONSTRAINT ps_refund_payout_time CHECK (reconciled_at IS NULL OR (
    decided_at IS NOT NULL AND isfinite(decided_at) AND isfinite(reconciled_at)
    AND reconciled_at >= decided_at));

CREATE FUNCTION eduos_ps_refund_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'refunds are retained' USING ERRCODE = '23514';
  END IF;
  IF (NEW.id, NEW.school_id, NEW.payment_id, NEW.amount_cents, NEW.reason, NEW.requested_by, NEW.requested_at)
      IS DISTINCT FROM (OLD.id, OLD.school_id, OLD.payment_id, OLD.amount_cents, OLD.reason, OLD.requested_by, OLD.requested_at) THEN
    RAISE EXCEPTION 'refund request is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'requested' AND NEW.status IN ('approved','rejected')
      AND isfinite(NEW.decided_at) AND NEW.decided_at >= OLD.requested_at
      AND NEW.reconciled_by IS NULL THEN
    IF NOT eduos_is_table_owner() AND NEW.decided_at IS DISTINCT FROM now() THEN
      RAISE EXCEPTION 'invalid refund decision time' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'approved' AND NEW.status = 'approved'
      AND OLD.reconciled_by IS NULL AND NEW.reconciled_by IS NOT NULL
      AND (NEW.decided_by, NEW.decided_at) IS NOT DISTINCT FROM (OLD.decided_by, OLD.decided_at) THEN
    IF NOT eduos_is_table_owner() AND NEW.reconciled_at IS DISTINCT FROM now() THEN
      RAISE EXCEPTION 'invalid refund payout time' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'invalid refund transition' USING ERRCODE = '23514';
END $$;
REVOKE ALL ON FUNCTION eduos_ps_refund_guard() FROM PUBLIC;

CREATE TRIGGER ps_refund_guard BEFORE UPDATE OR DELETE ON ps_refunds
  FOR EACH ROW EXECUTE FUNCTION eduos_ps_refund_guard();

ALTER POLICY refund_requested ON ps_refunds WITH CHECK (
  CASE WHEN eduos_is_table_owner() THEN true ELSE
    eduos_ps_finance() AND requested_by = eduos_ctx_user() AND status = 'requested' AND decided_at IS NULL
  END);

-- Both handlers must be able to lock and inspect a row even after a competing transition.
ALTER POLICY refund_decided ON ps_refunds
  USING (CASE WHEN eduos_is_table_owner() THEN true ELSE eduos_ps_finance() END)
  WITH CHECK (CASE
    WHEN eduos_is_table_owner() THEN true
    WHEN reconciled_by IS NULL THEN eduos_ps_has(ARRAY['school_admin']) AND decided_by = eduos_ctx_user()
    ELSE reconciled_by = eduos_ctx_user()
  END);

-- Finance members cannot lock membership rows through the admin-only UPDATE policy.
CREATE FUNCTION eduos_ps_lock_refund_membership() RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE locked_role text;
BEGIN
  PERFORM 1 FROM private_school_memberships m
    WHERE m.id = eduos_ctx_ps_membership() AND m.school_id = eduos_ctx_private_school()
      AND m.user_id = eduos_ctx_user() AND m.status = 'active'
      AND m.role IN ('finance','school_admin')
    FOR SHARE;
  IF FOUND THEN
    SELECT role INTO locked_role FROM unnest(eduos_ps_roles()) AS role;
  END IF;
  RETURN locked_role;
END $$;
REVOKE ALL ON FUNCTION eduos_ps_lock_refund_membership() FROM PUBLIC;

-- Apply the finance branch of refund visibility explicitly inside the definer.
CREATE FUNCTION eduos_ps_refund_payout(p_refund uuid)
RETURNS TABLE(reconciled_by uuid, payout_reference text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.reconciled_by, r.payout_reference FROM ps_refunds r
   WHERE r.id = p_refund AND r.school_id = eduos_ctx_private_school()
     AND eduos_ps_finance() AND eduos_ctx_role() <> 'chief_of_staff'
$$;
REVOKE ALL ON FUNCTION eduos_ps_refund_payout(uuid) FROM PUBLIC;
