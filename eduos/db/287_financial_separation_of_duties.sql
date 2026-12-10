-- FIN-13b: shared district financial-control lifecycle.
-- Actor identity is derived from the authenticated transaction context. Runtime
-- callers receive EXECUTE on transition functions, never direct write grants.

CREATE TABLE financial_control_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid,
  action_type text NOT NULL CHECK (action_type IN ('purchasing','payment','refund','budget_transfer','vendor_payment','other')),
  resource_type text NOT NULL CHECK (resource_type ~ '^[a-z][a-z0-9_]{1,63}$'),
  resource_id uuid NOT NULL,
  amount_cents bigint CHECK (amount_cents IS NULL OR amount_cents BETWEEN 0 AND 1000000000000),
  currency char(3) NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  terms jsonb NOT NULL CHECK (jsonb_typeof(terms) = 'object'),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 128),
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','approved','rejected','executed','reconciled','cancelled')),
  initiated_by uuid NOT NULL REFERENCES users(id),
  initiated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  approved_by uuid REFERENCES users(id),
  decided_at timestamptz,
  decision_reason text CHECK (decision_reason IS NULL OR length(decision_reason) <= 500),
  executed_by uuid REFERENCES users(id),
  executed_at timestamptz,
  external_reference text CHECK (external_reference IS NULL OR length(external_reference) BETWEEN 1 AND 160),
  execution_evidence jsonb CHECK (execution_evidence IS NULL OR jsonb_typeof(execution_evidence) = 'object'),
  reconciled_by uuid REFERENCES users(id),
  reconciled_at timestamptz,
  reconciliation_evidence jsonb CHECK (reconciliation_evidence IS NULL OR jsonb_typeof(reconciliation_evidence) = 'object'),
  reconciliation_note text CHECK (reconciliation_note IS NULL OR length(reconciliation_note) <= 500),
  cancelled_by uuid REFERENCES users(id),
  cancelled_at timestamptz,
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  UNIQUE (district_id, id),
  UNIQUE (district_id, idempotency_key),
  CHECK (approved_by IS NULL OR approved_by <> initiated_by),
  CHECK (reconciled_by IS NULL OR (reconciled_by <> initiated_by AND reconciled_by <> approved_by)),
  CHECK ((status IN ('approved','rejected','executed','reconciled')) = (approved_by IS NOT NULL)),
  CHECK ((approved_by IS NULL) = (decided_at IS NULL)),
  CHECK ((status IN ('executed','reconciled')) = (executed_at IS NOT NULL)),
  CHECK ((executed_at IS NULL) = (executed_by IS NULL)),
  CHECK ((status = 'reconciled') = (reconciled_at IS NOT NULL)),
  CHECK ((reconciled_at IS NULL) = (reconciled_by IS NULL)),
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL)),
  CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL))
);

CREATE INDEX financial_control_actions_scope_recent
  ON financial_control_actions(district_id, school_id, initiated_at DESC);
CREATE UNIQUE INDEX financial_control_actions_external_reference
  ON financial_control_actions(district_id, external_reference) WHERE external_reference IS NOT NULL;

CREATE TABLE financial_control_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  district_id uuid NOT NULL REFERENCES districts(id),
  action_id uuid NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES users(id),
  event_type text NOT NULL CHECK (event_type IN ('submitted','approved','rejected','executed','reconciled','cancelled')),
  event_data jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(event_data) = 'object'),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, action_id) REFERENCES financial_control_actions(district_id, id)
);
CREATE INDEX financial_control_events_action ON financial_control_events(district_id, action_id, occurred_at, id);

ALTER TABLE financial_control_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE financial_control_actions FORCE ROW LEVEL SECURITY;
-- Scope and eligible financial-control roles are checked against a live membership.
-- District-wide roles can act on a school action; school roles stay in their school.
CREATE FUNCTION eduos_financial_control_actor_scope(p_district uuid, p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $
  SELECT EXISTS (
    SELECT 1 FROM memberships m
     WHERE m.user_id = eduos_ctx_user() AND m.district_id = p_district AND m.status = 'active'
       AND m.role IN ('superintendent','principal','vice_principal','finance','business_manager')
       AND ((p_school IS NULL AND m.school_id IS NULL)
         OR (p_school IS NOT NULL AND (m.school_id IS NULL OR m.school_id = p_school)))
  )
$;

CREATE POLICY tenant_isolation ON financial_control_actions
  USING (eduos_is_table_owner() OR (district_id = eduos_ctx_district()
    AND eduos_financial_control_actor_scope(district_id, school_id)))
  WITH CHECK (eduos_is_table_owner() OR (district_id = eduos_ctx_district()
    AND eduos_financial_control_actor_scope(district_id, school_id)));
CREATE POLICY financial_control_actions_owner_only ON financial_control_actions AS RESTRICTIVE
  USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());

ALTER TABLE financial_control_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE financial_control_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON financial_control_events
  USING (eduos_is_table_owner() OR (district_id = eduos_ctx_district()
    AND EXISTS (SELECT 1 FROM financial_control_actions a WHERE a.id=action_id AND a.district_id=district_id
      AND eduos_financial_control_actor_scope(a.district_id,a.school_id))))
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY financial_control_events_owner_only ON financial_control_events AS RESTRICTIVE
  USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());

DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('financial_control_actions');
    PERFORM eduos_close_to_chief_of_staff('financial_control_events');
  END IF;
END $$;

-- This predicate deliberately checks a live membership on every transition.
-- District-wide membership can act on a school action; school membership can
-- act only on its own school. District-wide actions require district membership.
CREATE FUNCTION eduos_financial_control_actor_scope(p_district uuid, p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM memberships m
     WHERE m.user_id = eduos_ctx_user() AND m.district_id = p_district AND m.status = 'active'
       AND ((p_school IS NULL AND m.school_id IS NULL)
         OR (p_school IS NOT NULL AND (m.school_id IS NULL OR m.school_id = p_school)))
  )
$$;

CREATE FUNCTION eduos_financial_control_event(p_district uuid,p_action uuid,p_actor uuid,p_type text,p_data jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO financial_control_events(district_id,action_id,actor_user_id,event_type,event_data)
  VALUES(p_district,p_action,p_actor,p_type,coalesce(p_data,'{}'::jsonb))
$$;

CREATE FUNCTION eduos_financial_control_submit(
  p_school uuid,p_action_type text,p_resource_type text,p_resource_id uuid,
  p_amount_cents bigint,p_currency text,p_terms jsonb,p_idempotency_key text
) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); u uuid := eduos_ctx_user(); a financial_control_actions;
BEGIN
  IF d IS NULL OR u IS NULL OR NOT eduos_financial_control_actor_scope(d,p_school) THEN
    RAISE EXCEPTION 'financial action scope denied' USING ERRCODE='42501';
  END IF;
  IF p_action_type NOT IN ('purchasing','payment','refund','budget_transfer','vendor_payment','other')
     OR p_resource_type !~ '^[a-z][a-z0-9_]{1,63}$' OR p_resource_id IS NULL
     OR p_amount_cents < 0 OR p_amount_cents > 1000000000000
     OR p_currency !~ '^[A-Z]{3}$' OR jsonb_typeof(p_terms) IS DISTINCT FROM 'object'
     OR length(p_idempotency_key) NOT BETWEEN 16 AND 128 THEN
    RAISE EXCEPTION 'invalid financial action' USING ERRCODE='22023';
  END IF;
  INSERT INTO financial_control_actions(district_id,school_id,action_type,resource_type,resource_id,amount_cents,currency,terms,idempotency_key,initiated_by)
  VALUES(d,p_school,p_action_type,p_resource_type,p_resource_id,p_amount_cents,p_currency,p_terms,p_idempotency_key,u)
  ON CONFLICT (district_id,idempotency_key) DO NOTHING
  RETURNING * INTO a;
  IF a.id IS NULL THEN
    SELECT * INTO a FROM financial_control_actions WHERE district_id=d AND idempotency_key=p_idempotency_key;
    IF a.initiated_by IS DISTINCT FROM u OR a.school_id IS DISTINCT FROM p_school OR a.action_type IS DISTINCT FROM p_action_type
       OR a.resource_type IS DISTINCT FROM p_resource_type OR a.resource_id IS DISTINCT FROM p_resource_id
       OR a.amount_cents IS DISTINCT FROM p_amount_cents OR a.currency IS DISTINCT FROM p_currency OR a.terms IS DISTINCT FROM p_terms THEN
      RAISE EXCEPTION 'idempotency key already used for another action' USING ERRCODE='23505';
    END IF;
    RETURN a.id;
  END IF;
  PERFORM eduos_financial_control_event(d,a.id,u,'submitted',jsonb_build_object('actionType',p_action_type,'resourceType',p_resource_type));
  RETURN a.id;
END $$;

CREATE FUNCTION eduos_financial_control_decide(p_action uuid,p_approve boolean,p_reason text DEFAULT NULL)
RETURNS financial_control_actions LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a financial_control_actions; d uuid := eduos_ctx_district(); u uuid := eduos_ctx_user(); next_state text;
BEGIN
  SELECT * INTO a FROM financial_control_actions WHERE id=p_action AND district_id=d FOR UPDATE;
  IF NOT FOUND OR NOT eduos_financial_control_actor_scope(a.district_id,a.school_id) THEN RAISE EXCEPTION 'financial action not found' USING ERRCODE='42501'; END IF;
  IF a.status <> 'submitted' THEN RAISE EXCEPTION 'financial action is not awaiting a decision' USING ERRCODE='23514'; END IF;
  IF u IS NULL OR u=a.initiated_by OR NOT eduos_financial_control_actor_scope(a.district_id,a.school_id) THEN
    RAISE EXCEPTION 'approver must be independent' USING ERRCODE='42501';
  END IF;
  IF p_reason IS NOT NULL AND length(p_reason)>500 THEN RAISE EXCEPTION 'invalid decision reason' USING ERRCODE='22023'; END IF;
  next_state := CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END;
  UPDATE financial_control_actions SET status=next_state,approved_by=u,decided_at=clock_timestamp(),decision_reason=nullif(btrim(p_reason),'')
   WHERE id=a.id RETURNING * INTO a;
  PERFORM eduos_financial_control_event(d,a.id,u,next_state,jsonb_build_object('reason',nullif(btrim(p_reason),'')));
  RETURN a;
END $$;

CREATE FUNCTION eduos_financial_control_execute(p_action uuid,p_external_reference text,p_evidence jsonb DEFAULT '{}'::jsonb)
RETURNS financial_control_actions LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a financial_control_actions; d uuid := eduos_ctx_district(); u uuid := eduos_ctx_user();
BEGIN
  SELECT * INTO a FROM financial_control_actions WHERE id=p_action AND district_id=d FOR UPDATE;
  IF NOT FOUND OR NOT eduos_financial_control_actor_scope(a.district_id,a.school_id) THEN RAISE EXCEPTION 'financial action not found' USING ERRCODE='42501'; END IF;
  IF a.status='executed' AND a.external_reference IS NOT DISTINCT FROM p_external_reference THEN RETURN a; END IF;
  IF a.status <> 'approved' THEN RAISE EXCEPTION 'financial action is not approved' USING ERRCODE='23514'; END IF;
  IF u IS NULL OR NOT eduos_financial_control_actor_scope(a.district_id,a.school_id)
     OR p_external_reference IS NULL OR length(p_external_reference) NOT BETWEEN 1 AND 160
     OR jsonb_typeof(p_evidence) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid execution evidence or actor' USING ERRCODE='22023';
  END IF;
  UPDATE financial_control_actions SET status='executed',executed_by=u,executed_at=clock_timestamp(),
    external_reference=p_external_reference,execution_evidence=p_evidence WHERE id=a.id RETURNING * INTO a;
  PERFORM eduos_financial_control_event(d,a.id,u,'executed',jsonb_build_object('externalReference',p_external_reference));
  RETURN a;
END $$;

CREATE FUNCTION eduos_financial_control_reconcile(p_action uuid,p_evidence jsonb,p_note text DEFAULT NULL)
RETURNS financial_control_actions LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a financial_control_actions; d uuid := eduos_ctx_district(); u uuid := eduos_ctx_user();
BEGIN
  SELECT * INTO a FROM financial_control_actions WHERE id=p_action AND district_id=d FOR UPDATE;
  IF NOT FOUND OR NOT eduos_financial_control_actor_scope(a.district_id,a.school_id) THEN RAISE EXCEPTION 'financial action not found' USING ERRCODE='42501'; END IF;
  IF a.status <> 'executed' THEN RAISE EXCEPTION 'financial action is not executed' USING ERRCODE='23514'; END IF;
  IF u IS NULL OR u=a.initiated_by OR u=a.approved_by OR jsonb_typeof(p_evidence) IS DISTINCT FROM 'object'
     OR (p_note IS NOT NULL AND length(p_note)>500) THEN
    RAISE EXCEPTION 'reconciler must be independent and provide evidence' USING ERRCODE='42501';
  END IF;
  UPDATE financial_control_actions SET status='reconciled',reconciled_by=u,reconciled_at=clock_timestamp(),
    reconciliation_evidence=p_evidence,reconciliation_note=nullif(btrim(p_note),'') WHERE id=a.id RETURNING * INTO a;
  PERFORM eduos_financial_control_event(d,a.id,u,'reconciled',jsonb_build_object('note',nullif(btrim(p_note),'')));
  RETURN a;
END $$;

CREATE FUNCTION eduos_financial_control_cancel(p_action uuid,p_reason text)
RETURNS financial_control_actions LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a financial_control_actions; d uuid := eduos_ctx_district(); u uuid := eduos_ctx_user();
BEGIN
  SELECT * INTO a FROM financial_control_actions WHERE id=p_action AND district_id=d FOR UPDATE;
  IF NOT FOUND OR NOT eduos_financial_control_actor_scope(a.district_id,a.school_id) THEN RAISE EXCEPTION 'financial action not found' USING ERRCODE='42501'; END IF;
  IF a.status <> 'submitted' OR u IS DISTINCT FROM a.initiated_by OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'only the initiator may cancel a submitted action with a reason' USING ERRCODE='42501';
  END IF;
  UPDATE financial_control_actions SET status='cancelled',cancelled_by=u,cancelled_at=clock_timestamp(),decision_reason=btrim(p_reason)
   WHERE id=a.id RETURNING * INTO a;
  PERFORM eduos_financial_control_event(d,a.id,u,'cancelled',jsonb_build_object('reason',btrim(p_reason)));
  RETURN a;
END $$;

CREATE FUNCTION eduos_financial_control_action_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'financial actions are retained' USING ERRCODE='23514'; END IF;
  IF NEW.district_id IS DISTINCT FROM OLD.district_id OR NEW.school_id IS DISTINCT FROM OLD.school_id
    OR NEW.action_type IS DISTINCT FROM OLD.action_type OR NEW.resource_type IS DISTINCT FROM OLD.resource_type
    OR NEW.resource_id IS DISTINCT FROM OLD.resource_id OR NEW.amount_cents IS DISTINCT FROM OLD.amount_cents
    OR NEW.currency IS DISTINCT FROM OLD.currency OR NEW.terms IS DISTINCT FROM OLD.terms
    OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.initiated_by IS DISTINCT FROM OLD.initiated_by
    OR NEW.initiated_at IS DISTINCT FROM OLD.initiated_at THEN
    RAISE EXCEPTION 'financial action terms are immutable' USING ERRCODE='23514';
  END IF;
  IF NOT ((OLD.status='submitted' AND NEW.status IN ('approved','rejected','cancelled'))
       OR (OLD.status='approved' AND NEW.status='executed')
       OR (OLD.status='executed' AND NEW.status='reconciled')) THEN
    RAISE EXCEPTION 'invalid financial action transition' USING ERRCODE='23514';
  END IF;
  IF NEW.approved_by IS NOT NULL AND NEW.approved_by=NEW.initiated_by THEN RAISE EXCEPTION 'self approval is prohibited' USING ERRCODE='23514'; END IF;
  IF NEW.reconciled_by IS NOT NULL AND (NEW.reconciled_by=NEW.initiated_by OR NEW.reconciled_by=NEW.approved_by) THEN
    RAISE EXCEPTION 'reconciler must be independent' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER financial_control_actions_guard BEFORE UPDATE OR DELETE ON financial_control_actions
  FOR EACH ROW EXECUTE FUNCTION eduos_financial_control_action_guard();

CREATE FUNCTION eduos_financial_control_events_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'financial control history is append-only' USING ERRCODE='23514'; END $$;
CREATE TRIGGER financial_control_events_guard BEFORE UPDATE OR DELETE ON financial_control_events
  FOR EACH ROW EXECUTE FUNCTION eduos_financial_control_events_guard();

REVOKE ALL ON FUNCTION eduos_financial_control_actor_scope(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_financial_control_event(uuid,uuid,uuid,text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_financial_control_submit(uuid,text,text,uuid,bigint,text,jsonb,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_financial_control_decide(uuid,boolean,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_financial_control_execute(uuid,text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_financial_control_reconcile(uuid,jsonb,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_financial_control_cancel(uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_financial_control_action_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_financial_control_events_guard() FROM PUBLIC;
