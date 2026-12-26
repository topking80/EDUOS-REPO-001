-- Existing approvals are preserved. New evidence must have finite timestamps.
ALTER TABLE ps_invoice_lines
  ADD COLUMN verified_by uuid REFERENCES users(id),
  ADD COLUMN verified_at timestamptz,
  ADD COLUMN verification_reference text,
  ADD CONSTRAINT ps_line_verification_fields CHECK (
    (verified_by IS NULL) = (verified_at IS NULL)
    AND (verified_by IS NULL) = (verification_reference IS NULL)),
  ADD CONSTRAINT ps_line_verification_approved CHECK (
    verified_by IS NULL OR (kind IN ('aid','discount') AND approved_by IS NOT NULL)),
  ADD CONSTRAINT ps_line_verification_independent CHECK (verified_by <> created_by AND verified_by <> approved_by),
  ADD CONSTRAINT ps_line_verification_time CHECK (
    (approved_at IS NULL OR isfinite(approved_at))
    AND (verified_at IS NULL OR (approved_at IS NOT NULL AND isfinite(verified_at)
      AND approved_at <= verified_at))) NOT VALID,
  ADD CONSTRAINT ps_line_verification_reference CHECK (
    verification_reference COLLATE "C" ~ '^(DOC|TKT)-[0-9]{3,12}$');

ALTER TABLE ps_payment_providers
  ADD COLUMN verified_by uuid REFERENCES users(id),
  ADD COLUMN verified_at timestamptz,
  ADD COLUMN verification_reference text,
  ADD CONSTRAINT ps_provider_verification_fields CHECK (
    (verified_by IS NULL) = (verified_at IS NULL)
    AND (verified_by IS NULL) = (verification_reference IS NULL)),
  ADD CONSTRAINT ps_provider_verification_approved CHECK (verified_by IS NULL OR approved_by IS NOT NULL),
  ADD CONSTRAINT ps_provider_verification_independent CHECK (verified_by <> proposed_by AND verified_by <> approved_by),
  ADD CONSTRAINT ps_provider_verification_time CHECK (
    verified_at IS NULL OR (approved_at IS NOT NULL AND isfinite(approved_at) AND isfinite(verified_at)
      AND approved_at <= verified_at)),
  ADD CONSTRAINT ps_provider_verification_reference CHECK (
    verification_reference COLLATE "C" ~ '^(DOC|TKT)-[0-9]{3,12}$');

CREATE FUNCTION eduos_ps_line_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE owner_write boolean := pg_has_role(session_user, current_user, 'USAGE');
BEGIN
  IF TG_OP = 'INSERT' AND NOT owner_write AND
      (NEW.created_by IS DISTINCT FROM eduos_ctx_user()
        OR NEW.school_id IS DISTINCT FROM eduos_ctx_private_school()
        OR eduos_ctx_role() = 'chief_of_staff' OR eduos_ps_lock_refund_membership() IS NULL) THEN
    RAISE EXCEPTION 'line outside finance scope' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.learner_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM private_school_learners WHERE school_id = NEW.school_id AND id = NEW.learner_id) THEN
    RAISE EXCEPTION 'learner is not in the invoice line school' USING ERRCODE = '23503',
      CONSTRAINT = 'ps_invoice_lines_school_id_learner_id_fkey';
  END IF;
  IF TG_OP = 'INSERT' AND NOT owner_write THEN
    PERFORM eduos_ps_begin_draft_edit(NEW.invoice_id);
  END IF;
  -- Advance the draft row version so issuance cannot use an older line snapshot.
  UPDATE ps_invoices SET total_cents = total_cents
    WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.invoice_id ELSE NEW.invoice_id END
      AND school_id = CASE WHEN TG_OP = 'DELETE' THEN OLD.school_id ELSE NEW.school_id END
      AND status = 'draft';
  IF TG_NAME = 'ps_line_purge_guard' THEN RETURN OLD; END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invoice is not draft' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.approved_by IS NOT NULL THEN
      RAISE EXCEPTION 'decided invoice lines are retained' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.approved_by IS NULL AND NEW.approved_at IS NULL AND NEW.verified_by IS NULL THEN RETURN NEW; END IF;
  ELSE
    IF (NEW.id, NEW.school_id, NEW.invoice_id, NEW.kind, NEW.description, NEW.learner_id, NEW.amount_cents, NEW.created_by)
        IS DISTINCT FROM (OLD.id, OLD.school_id, OLD.invoice_id, OLD.kind, OLD.description, OLD.learner_id, OLD.amount_cents, OLD.created_by) THEN
      RAISE EXCEPTION 'invoice line is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.kind IN ('aid','discount') THEN
      IF OLD.approved_by IS NULL AND NEW.approved_by IS NOT NULL AND NEW.verified_by IS NULL THEN
        NEW.approved_at := clock_timestamp();
        RETURN NEW;
      END IF;
      IF OLD.approved_by IS NOT NULL AND OLD.verified_by IS NULL AND NEW.verified_by IS NOT NULL
          AND (NEW.approved_by, NEW.approved_at) IS NOT DISTINCT FROM (OLD.approved_by, OLD.approved_at) THEN
        IF OLD.approved_at IS NULL OR NOT isfinite(OLD.approved_at) THEN
          RAISE EXCEPTION 'Void the draft invoice and create a new draft for approval and verification.' USING ERRCODE = '23514',
            CONSTRAINT = 'legacy_line_approval_missing_timestamp';
        END IF;
        NEW.verified_at := clock_timestamp();
        RETURN NEW;
      END IF;
    END IF;
  END IF;
  RAISE EXCEPTION 'invalid invoice line transition' USING ERRCODE = '23514';
END $$;
REVOKE ALL ON FUNCTION eduos_ps_line_guard() FROM PUBLIC;
CREATE TRIGGER ps_line_guard BEFORE INSERT OR UPDATE ON ps_invoice_lines
  FOR EACH ROW EXECUTE FUNCTION eduos_ps_line_guard();
-- Evaluate purge authority in the caller before entering the definer trigger.
CREATE TRIGGER ps_line_delete_guard BEFORE DELETE ON ps_invoice_lines
  FOR EACH ROW WHEN (NOT (eduos_is_table_owner()
    AND current_setting('eduos.retention_purge', true) IS NOT DISTINCT FROM 'on'))
  EXECUTE FUNCTION eduos_ps_line_guard();
CREATE TRIGGER ps_line_purge_guard BEFORE DELETE ON ps_invoice_lines
  FOR EACH ROW WHEN (eduos_is_table_owner()
    AND current_setting('eduos.retention_purge', true) IS NOT DISTINCT FROM 'on')
  EXECUTE FUNCTION eduos_ps_line_guard();

CREATE FUNCTION eduos_ps_provider_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payment providers are retained' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'proposed' AND NEW.approved_at IS NULL AND NEW.verified_by IS NULL THEN RETURN NEW; END IF;
  ELSE
    IF (NEW.id, NEW.school_id, NEW.provider, NEW.label, NEW.account_reference, NEW.proposed_by, NEW.proposed_at)
        IS DISTINCT FROM (OLD.id, OLD.school_id, OLD.provider, OLD.label, OLD.account_reference, OLD.proposed_by, OLD.proposed_at) THEN
      RAISE EXCEPTION 'provider proposal is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'proposed' AND NEW.status = 'approved' AND NEW.verified_by IS NULL THEN
      NEW.approved_at := clock_timestamp();
      RETURN NEW;
    END IF;
    IF (NEW.approved_by, NEW.approved_at) IS NOT DISTINCT FROM (OLD.approved_by, OLD.approved_at) THEN
      IF OLD.status = 'approved' AND NEW.status = 'approved' AND OLD.verified_by IS NULL AND NEW.verified_by IS NOT NULL THEN
        IF OLD.approved_at IS NULL OR NOT isfinite(OLD.approved_at) THEN
          RAISE EXCEPTION 'Create a replacement provider and have it approved and verified.' USING ERRCODE = '23514',
            CONSTRAINT = 'legacy_provider_approval_missing_timestamp';
        END IF;
        NEW.verified_at := clock_timestamp();
        RETURN NEW;
      END IF;
      IF OLD.status <> 'disabled' AND NEW.status = 'disabled'
          AND (NEW.verified_by, NEW.verified_at, NEW.verification_reference)
              IS NOT DISTINCT FROM (OLD.verified_by, OLD.verified_at, OLD.verification_reference) THEN
        RETURN NEW;
      END IF;
    END IF;
  END IF;
  RAISE EXCEPTION 'invalid provider transition' USING ERRCODE = '23514';
END $$;
REVOKE ALL ON FUNCTION eduos_ps_provider_guard() FROM PUBLIC;
CREATE TRIGGER ps_provider_guard BEFORE INSERT OR UPDATE OR DELETE ON ps_payment_providers
  FOR EACH ROW EXECUTE FUNCTION eduos_ps_provider_guard();

ALTER POLICY line_written ON ps_invoice_lines WITH CHECK (
  eduos_is_table_owner() OR (eduos_ps_finance() AND created_by = eduos_ctx_user()
    AND approved_by IS NULL AND approved_at IS NULL AND verified_by IS NULL
    AND EXISTS (SELECT 1 FROM ps_invoices i WHERE i.id = invoice_id AND i.status = 'draft')));

ALTER POLICY invoice_written ON ps_invoices WITH CHECK (
  eduos_is_table_owner() OR (eduos_ps_finance() AND eduos_ps_active()
    AND created_by = eduos_ctx_user()
    AND EXISTS (SELECT 1 FROM ps_billing_accounts a
      WHERE a.id = account_id AND a.school_id = ps_invoices.school_id AND a.status = 'active')));

-- Runtime invoice updates must go through a guarded write.
ALTER POLICY invoice_changed ON ps_invoices WITH CHECK (eduos_is_table_owner());

CREATE POLICY provider_proposed ON ps_payment_providers AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_ps_finance() AND proposed_by = eduos_ctx_user()
    AND status = 'proposed' AND approved_at IS NULL AND verified_by IS NULL));

-- The invoice row serializes issuance with line writes. Reading the lines
-- after taking that lock avoids locking child rows ahead of draft deletes.
CREATE FUNCTION eduos_ps_issue_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE line_total bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.issued_by IS NOT NULL OR NEW.voided_by IS NOT NULL OR NEW.void_reason IS NOT NULL THEN
      RAISE EXCEPTION 'new invoice must be a draft' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.school_id, NEW.account_id, NEW.created_by, NEW.created_at)
      IS DISTINCT FROM (OLD.id, OLD.school_id, OLD.account_id, OLD.created_by, OLD.created_at) OR
      (OLD.status <> 'draft' AND (
        (NEW.title, NEW.due_on, NEW.number, NEW.issued_by, NEW.issued_at, NEW.total_cents)
          IS DISTINCT FROM (OLD.title, OLD.due_on, OLD.number, OLD.issued_by, OLD.issued_at, OLD.total_cents)
        OR (NEW.status <> OLD.status AND (OLD.status <> 'issued' OR NEW.status <> 'void')))) THEN
    RAISE EXCEPTION 'invoice terms are immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'draft' AND NEW.status = 'issued' THEN
    IF NEW.issued_by IS NULL THEN
      RAISE EXCEPTION 'invoice issue requires an actor' USING ERRCODE = '23514';
    END IF;
    NEW.issued_at := clock_timestamp();
    IF EXISTS (
      SELECT 1 FROM ps_invoice_lines
        WHERE invoice_id = NEW.id AND kind IN ('aid','discount')
          AND (approved_by IS NULL OR verified_at IS NULL)
    ) THEN
      RAISE EXCEPTION 'invoice aid needs approval and verification' USING ERRCODE = '23514';
    END IF;
    SELECT sum(amount_cents) INTO line_total FROM ps_invoice_lines WHERE invoice_id = NEW.id;
    IF line_total IS NULL OR line_total < 0 THEN
      RAISE EXCEPTION 'invoice needs lines and a nonnegative total' USING ERRCODE = '23514';
    END IF;
    NEW.total_cents := line_total;
  ELSIF OLD.status = 'draft' AND (NEW.issued_at IS NOT NULL OR NEW.issued_by IS NOT NULL) THEN
    RAISE EXCEPTION 'draft invoice can only acquire issue terms through issuance' USING ERRCODE = '23514';
  END IF;
  IF OLD.status <> 'void' AND NEW.status = 'void' THEN
    IF NEW.voided_by IS NULL OR NEW.void_reason IS NULL OR length(btrim(NEW.void_reason)) NOT BETWEEN 3 AND 300 THEN
      RAISE EXCEPTION 'invoice void requires an actor and reason' USING ERRCODE = '23514';
    END IF;
    IF (SELECT coalesce(sum(amount_cents), 0) FROM ps_payments WHERE invoice_id = NEW.id) >
       (SELECT coalesce(sum(r.amount_cents), 0) FROM ps_refunds r JOIN ps_payments p ON p.id = r.payment_id
          WHERE p.invoice_id = NEW.id AND r.status = 'approved') THEN
      RAISE EXCEPTION 'refund payments before voiding' USING ERRCODE = '23514';
    END IF;
    NEW.voided_at := clock_timestamp();
  ELSIF (NEW.voided_by, NEW.voided_at, NEW.void_reason)
      IS DISTINCT FROM (OLD.voided_by, OLD.voided_at, OLD.void_reason) THEN
    RAISE EXCEPTION 'void evidence can only change through voiding' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_ps_issue_guard() FROM PUBLIC;
CREATE TRIGGER ps_issue_guard BEFORE INSERT OR UPDATE ON ps_invoices
  FOR EACH ROW EXECUTE FUNCTION eduos_ps_issue_guard();

-- Each backend marks its own transaction with a shared lock for draft edits or an exclusive lock for lifecycle writes.
CREATE FUNCTION eduos_ps_begin_lifecycle() RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_locks
      WHERE locktype = 'advisory' AND pid = pg_backend_pid()
        AND classid = 319 AND objid = pg_backend_pid()::oid AND objsubid = 2 AND granted) THEN
    RAISE EXCEPTION 'use one billing lifecycle operation per transaction' USING ERRCODE = '25000';
  END IF;
  PERFORM pg_advisory_xact_lock(319, pg_backend_pid());
END $$;
REVOKE ALL ON FUNCTION eduos_ps_begin_lifecycle() FROM PUBLIC;

CREATE FUNCTION eduos_ps_begin_draft_edit(p_invoice uuid) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  part integer;
  key integer;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_locks
      WHERE locktype = 'advisory' AND pid = pg_backend_pid()
        AND classid = 319 AND objid = pg_backend_pid()::oid AND objsubid = 2
        AND mode = 'ExclusiveLock' AND granted) THEN
    RAISE EXCEPTION 'separate draft edits from billing lifecycle operations' USING ERRCODE = '25000';
  END IF;
  PERFORM pg_advisory_xact_lock_shared(319, pg_backend_pid());
  -- Shared locks record the full invoice UUID without blocking other backends.
  FOR part IN 0..3 LOOP
    key := ('x' || substr(replace(p_invoice::text, '-', ''), 1 + 8 * part, 8))::bit(32)::integer;
    IF EXISTS (SELECT 1 FROM pg_locks
        WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND objsubid = 2
          AND classid = (320 + part)::oid AND objid <> key::oid AND granted) THEN
      RAISE EXCEPTION 'edit one draft invoice per transaction' USING ERRCODE = '25000';
    END IF;
    PERFORM pg_advisory_xact_lock_shared(320 + part, key);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION eduos_ps_begin_draft_edit(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION eduos_purge_ps_learner(p_learner uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  swept jsonb;
  invoices uuid[];
  line_count bigint;
BEGIN
  PERFORM 1 FROM private_school_memberships m
    WHERE m.id = eduos_ctx_ps_membership() AND m.school_id = eduos_ctx_private_school()
      AND m.user_id = eduos_ctx_user() AND m.status = 'active'
      AND m.role IN ('school_admin','registrar')
    FOR SHARE;
  IF NOT FOUND OR NOT (eduos_ps_roles() && ARRAY['school_admin', 'registrar']) THEN
    RAISE EXCEPTION 'school_admin_or_registrar_only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM private_school_learners WHERE id = p_learner AND school_id = eduos_ctx_private_school()) THEN RETURN NULL; END IF;
  PERFORM eduos_ps_begin_lifecycle();
  invoices := ARRAY(
    SELECT i.id FROM ps_invoices i
    WHERE i.school_id = eduos_ctx_private_school()
      AND EXISTS (SELECT 1 FROM ps_invoice_lines l
        WHERE l.school_id = i.school_id AND l.invoice_id = i.id AND l.learner_id = p_learner)
    ORDER BY i.id FOR NO KEY UPDATE);
  -- A concurrent insert on another invoice is caught by the learner's foreign key.
  PERFORM set_config('eduos.retention_purge', 'on', true);
  DELETE FROM ps_invoice_lines
    WHERE school_id = eduos_ctx_private_school() AND learner_id = p_learner AND invoice_id = ANY(invoices);
  GET DIAGNOSTICS line_count = ROW_COUNT;
  swept := eduos_purge_rows(p_learner, array_append(eduos_purge_kept_tables(false), 'ps_invoice_lines'));
  IF line_count > 0 THEN swept := swept || jsonb_build_object('ps_invoice_lines', line_count); END IF;
  DELETE FROM private_school_learners WHERE id = p_learner AND school_id = eduos_ctx_private_school();
  PERFORM set_config('eduos.retention_purge', 'off', true);
  RETURN swept;
END $$;
REVOKE ALL ON FUNCTION eduos_purge_ps_learner(uuid) FROM PUBLIC;

CREATE FUNCTION eduos_ps_remove_invoice_line(p_invoice uuid, p_line uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  school uuid := eduos_ctx_private_school();
BEGIN
  IF eduos_ps_lock_refund_membership() IS NULL OR eduos_ctx_role() = 'chief_of_staff' THEN
    RETURN 'not_allowed';
  END IF;
  PERFORM eduos_ps_begin_lifecycle();
  PERFORM 1 FROM ps_invoices
    WHERE id = p_invoice AND school_id = school AND status = 'draft'
      AND EXISTS (SELECT 1 FROM ps_invoice_lines
        WHERE id = p_line AND invoice_id = p_invoice AND school_id = school AND approved_by IS NULL)
    FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN 'line_not_found'; END IF;
  DELETE FROM ps_invoice_lines
    WHERE id = p_line AND invoice_id = p_invoice AND school_id = school AND approved_by IS NULL;
  IF NOT FOUND THEN RETURN 'line_not_found'; END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION eduos_ps_remove_invoice_line(uuid,uuid) FROM PUBLIC;

CREATE FUNCTION eduos_ps_line_transition(p_id uuid, p_action text, p_reference text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  member_role text;
  actor uuid := eduos_ctx_user();
  line ps_invoice_lines%ROWTYPE;
  invoice_status text;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('approve','verify') THEN RETURN 'not_allowed'; END IF;
  member_role := eduos_ps_lock_refund_membership();
  IF member_role IS NULL OR (p_action = 'approve' AND member_role <> 'school_admin')
      OR eduos_ctx_role() = 'chief_of_staff' THEN RETURN 'not_allowed'; END IF;
  PERFORM eduos_ps_begin_lifecycle();
  SELECT * INTO line FROM ps_invoice_lines WHERE id = p_id AND school_id = eduos_ctx_private_school();
  IF NOT FOUND THEN RETURN 'line_not_found'; END IF;
  IF line.kind NOT IN ('aid','discount') THEN RETURN 'only_aid_and_discounts_need_approval'; END IF;
  IF p_action = 'approve' AND line.created_by = actor THEN RETURN 'approve_someone_elses_line'; END IF;
  IF p_action = 'verify' AND actor IN (line.created_by, line.approved_by) THEN RETURN 'verify_your_own_approval'; END IF;

  SELECT status INTO invoice_status FROM ps_invoices WHERE id = line.invoice_id AND school_id = line.school_id FOR NO KEY UPDATE;
  IF invoice_status IS DISTINCT FROM 'draft' THEN RETURN 'invoice_not_draft'; END IF;
  SELECT * INTO line FROM ps_invoice_lines
    WHERE id = p_id AND school_id = line.school_id AND invoice_id = line.invoice_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'line_not_found'; END IF;
  IF line.kind NOT IN ('aid','discount') THEN RETURN 'only_aid_and_discounts_need_approval'; END IF;
  IF p_action = 'approve' THEN
    IF line.approved_by IS NOT NULL THEN RETURN 'already_approved'; END IF;
    IF line.created_by = actor THEN RETURN 'approve_someone_elses_line'; END IF;
    UPDATE ps_invoice_lines SET approved_by = actor WHERE id = line.id;
  ELSE
    IF line.approved_by IS NULL THEN RETURN 'not_approved'; END IF;
    IF line.approved_at IS NULL OR NOT isfinite(line.approved_at) THEN RETURN 'legacy_line_approval_missing_timestamp'; END IF;
    IF line.verified_at IS NOT NULL THEN RETURN 'already_verified'; END IF;
    IF actor IN (line.created_by, line.approved_by) THEN RETURN 'verify_your_own_approval'; END IF;
    UPDATE ps_invoice_lines SET verified_by = actor, verification_reference = p_reference WHERE id = line.id;
  END IF;
  IF NOT FOUND THEN RETURN 'not_allowed'; END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION eduos_ps_line_transition(uuid,text,text) FROM PUBLIC;

CREATE FUNCTION eduos_ps_provider_transition(p_id uuid, p_action text, p_reference text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  member_role text;
  actor uuid := eduos_ctx_user();
  provider ps_payment_providers%ROWTYPE;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('approve','verify','disable') THEN RETURN 'not_allowed'; END IF;
  member_role := eduos_ps_lock_refund_membership();
  IF member_role IS NULL OR (p_action <> 'verify' AND member_role <> 'school_admin')
      OR eduos_ctx_role() = 'chief_of_staff' THEN RETURN 'not_allowed'; END IF;
  PERFORM eduos_ps_begin_lifecycle();
  SELECT * INTO provider FROM ps_payment_providers WHERE id = p_id AND school_id = eduos_ctx_private_school();
  IF NOT FOUND THEN RETURN 'provider_not_found'; END IF;
  IF provider.status = 'disabled' THEN RETURN 'provider_disabled'; END IF;
  IF p_action = 'approve' AND provider.proposed_by = actor THEN RETURN 'approve_someone_elses_proposal'; END IF;
  IF p_action = 'verify' AND actor IN (provider.proposed_by, provider.approved_by) THEN RETURN 'verify_your_own_approval'; END IF;

  SELECT * INTO provider FROM ps_payment_providers WHERE id = p_id AND school_id = eduos_ctx_private_school() FOR UPDATE;
  IF NOT FOUND THEN RETURN 'provider_not_found'; END IF;
  IF provider.status = 'disabled' THEN RETURN 'provider_disabled'; END IF;
  IF p_action = 'approve' THEN
    IF provider.status <> 'proposed' THEN RETURN 'not_proposed'; END IF;
    IF provider.proposed_by = actor THEN RETURN 'approve_someone_elses_proposal'; END IF;
    UPDATE ps_payment_providers SET status = 'approved', approved_by = actor WHERE id = provider.id;
  ELSIF p_action = 'disable' THEN
    UPDATE ps_payment_providers SET status = 'disabled' WHERE id = provider.id;
  ELSE
    IF provider.approved_by IS NULL THEN RETURN 'not_approved'; END IF;
    IF provider.approved_at IS NULL OR NOT isfinite(provider.approved_at) THEN
      RETURN 'legacy_provider_approval_missing_timestamp';
    END IF;
    IF provider.verified_at IS NOT NULL THEN RETURN 'already_verified'; END IF;
    IF actor IN (provider.proposed_by, provider.approved_by) THEN RETURN 'verify_your_own_approval'; END IF;
    UPDATE ps_payment_providers SET verified_by = actor, verification_reference = p_reference WHERE id = provider.id;
  END IF;
  IF NOT FOUND THEN RETURN 'not_allowed'; END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION eduos_ps_provider_transition(uuid,text,text) FROM PUBLIC;

CREATE FUNCTION eduos_ps_invoice_transition(p_id uuid, p_action text, p_reason text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  invoice ps_invoices%ROWTYPE;
  actor uuid := eduos_ctx_user();
  line_total bigint;
  line_count bigint;
  needs_approval boolean;
  needs_verification boolean;
BEGIN
  IF eduos_ps_lock_refund_membership() IS NULL OR eduos_ctx_role() = 'chief_of_staff' THEN
    RETURN 'not_allowed';
  END IF;
  PERFORM eduos_ps_begin_lifecycle();
  SELECT * INTO invoice FROM ps_invoices
    WHERE id = p_id AND school_id = eduos_ctx_private_school() FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN 'invoice_not_found'; END IF;
  IF p_action = 'issue' THEN
    IF invoice.status <> 'draft' THEN RETURN 'invoice_not_draft'; END IF;
    SELECT count(*), sum(amount_cents),
      bool_or(kind IN ('aid','discount') AND approved_by IS NULL),
      bool_or(kind IN ('aid','discount') AND verified_at IS NULL)
      INTO line_count, line_total, needs_approval, needs_verification
      FROM ps_invoice_lines WHERE invoice_id = invoice.id;
    IF line_count = 0 THEN RETURN 'invoice_has_no_lines'; END IF;
    IF needs_approval THEN RETURN 'aid_needs_approval'; END IF;
    IF needs_verification THEN RETURN 'aid_needs_verification'; END IF;
    IF line_total < 0 THEN RETURN 'invoice_total_below_zero'; END IF;
    UPDATE ps_invoices SET status = 'issued', number = eduos_ps_next_number('invoice'),
      issued_by = actor WHERE id = invoice.id;
  ELSIF p_action = 'void' THEN
    IF p_reason IS NULL OR length(btrim(p_reason)) < 3 OR length(p_reason) > 300 THEN
      RETURN 'reason_required';
    END IF;
    IF invoice.status = 'void' THEN RETURN 'already_void'; END IF;
    IF (SELECT coalesce(sum(amount_cents), 0) FROM ps_payments WHERE invoice_id = invoice.id) >
       (SELECT coalesce(sum(r.amount_cents), 0) FROM ps_refunds r JOIN ps_payments p ON p.id = r.payment_id
          WHERE p.invoice_id = invoice.id AND r.status = 'approved') THEN
      RETURN 'refund_payments_first';
    END IF;
    UPDATE ps_invoices SET status = 'void', voided_by = actor,
      void_reason = btrim(p_reason) WHERE id = invoice.id;
  ELSE
    RETURN 'not_allowed';
  END IF;
  IF NOT FOUND THEN RETURN 'not_allowed'; END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION eduos_ps_invoice_transition(uuid,text,text) FROM PUBLIC;

CREATE FUNCTION eduos_ps_provider_payment_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  invoice_total bigint;
  owner_write boolean := pg_has_role(session_user, current_user, 'USAGE');
  provider_status text;
  provider_verified timestamptz;
BEGIN
  -- Check runtime scope before taking locks through the definer.
  IF NOT owner_write AND
      (eduos_ps_lock_refund_membership() IS NULL OR eduos_ctx_role() = 'chief_of_staff'
        OR NEW.school_id IS DISTINCT FROM eduos_ctx_private_school()
        OR NEW.recorded_by IS DISTINCT FROM eduos_ctx_user()) THEN
    RAISE EXCEPTION 'payment outside finance scope' USING ERRCODE = '42501';
  END IF;
  IF NEW.received_on IS NULL OR NOT isfinite(NEW.received_on) OR NEW.received_on >
      (SELECT (statement_timestamp() AT TIME ZONE time_zone)::date FROM private_schools WHERE id = NEW.school_id) THEN
    RAISE EXCEPTION 'payment date must be finite and no later than today' USING ERRCODE = '23514',
      CONSTRAINT = 'ps_payment_received_on';
  END IF;
  IF NOT owner_write THEN
    PERFORM eduos_ps_begin_lifecycle();
  END IF;
  SELECT total_cents INTO invoice_total FROM ps_invoices
    WHERE school_id = NEW.school_id AND id = NEW.invoice_id AND status = 'issued'
    FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'payment needs an issued invoice' USING ERRCODE = '23514', CONSTRAINT = 'ps_payment_invoice_issued';
  END IF;
  IF NEW.amount_cents > invoice_total
      - (SELECT coalesce(sum(amount_cents), 0) FROM ps_payments WHERE invoice_id = NEW.invoice_id)
      + (SELECT coalesce(sum(r.amount_cents), 0) FROM ps_refunds r JOIN ps_payments p ON p.id = r.payment_id
          WHERE p.invoice_id = NEW.invoice_id AND r.status = 'approved') THEN
    RAISE EXCEPTION 'payment exceeds invoice balance' USING ERRCODE = '23514', CONSTRAINT = 'ps_payment_balance';
  END IF;
  IF NEW.provider_id IS NOT NULL THEN
    SELECT status, verified_at INTO provider_status, provider_verified FROM ps_payment_providers
      WHERE school_id = NEW.school_id AND id = NEW.provider_id FOR SHARE;
    IF provider_status IS DISTINCT FROM 'approved' THEN
      RAISE EXCEPTION 'payment provider needs approval' USING ERRCODE = '23514', CONSTRAINT = 'ps_payment_provider_approved';
    END IF;
    IF provider_verified IS NULL THEN
      RAISE EXCEPTION 'payment provider needs verification' USING ERRCODE = '23514', CONSTRAINT = 'ps_payment_provider_verified';
    END IF;
  END IF;
  -- Change the locked row so repeatable-read writers with a stale balance must retry.
  UPDATE ps_invoices SET total_cents = invoice_total WHERE id = NEW.invoice_id;
  IF NOT owner_write THEN
    NEW.receipt_number := eduos_ps_next_number('receipt');
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_ps_provider_payment_guard() FROM PUBLIC;
CREATE TRIGGER ps_provider_payment_guard BEFORE INSERT ON ps_payments
  FOR EACH ROW EXECUTE FUNCTION eduos_ps_provider_payment_guard();
