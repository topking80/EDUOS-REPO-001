-- COX-03C1: record a district review decision without changing custody.
-- Existing lot lock serializes review with school acknowledgments.
CREATE FUNCTION eduos_cox_review_pickup(p_claim uuid,p_command uuid,p_decision text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  d uuid := eduos_ctx_district(); u uuid := eduos_ctx_user();
  c classroom_exchange_claims%ROWTYPE; l classroom_exchange_lots%ROWTYPE;
  prior classroom_exchange_events%ROWTYPE; action_code text;
BEGIN
  IF eduos_cox_actor() IS DISTINCT FROM 'superintendent' THEN
    RAISE EXCEPTION 'exchange_forbidden' USING ERRCODE='42501';
  END IF;
  IF p_claim IS NULL OR p_command IS NULL OR p_decision IS NULL OR
    p_decision NOT IN ('contact_schools','disputed','awaiting_evidence') THEN
    RAISE EXCEPTION 'invalid_exchange_input' USING ERRCODE='23514';
  END IF;
  action_code := 'pickup_review_' || p_decision;
  PERFORM pg_advisory_xact_lock(hashtextextended(d::text || u::text || p_command::text,0));
  SELECT * INTO prior FROM classroom_exchange_events e
    WHERE e.district_id=d AND e.actor_id=u AND e.command_id=p_command;
  IF FOUND THEN
    IF prior.actor_school_id IS NOT NULL OR prior.action<>action_code OR prior.target_id IS DISTINCT FROM p_claim THEN
      RAISE EXCEPTION 'exchange_command_reused' USING ERRCODE='55000';
    END IF;
    RETURN prior.result_id;
  END IF;
  SELECT * INTO c FROM classroom_exchange_claims
    WHERE id=p_claim AND (district_id=d OR receiving_district_id=d);
  IF NOT FOUND THEN RAISE EXCEPTION 'exchange_not_found' USING ERRCODE='P0002'; END IF;
  SELECT * INTO l FROM classroom_exchange_lots WHERE id=c.lot_id AND district_id=c.district_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'exchange_not_found' USING ERRCODE='P0002'; END IF;
  SELECT * INTO c FROM classroom_exchange_claims
    WHERE id=p_claim AND lot_id=l.id AND district_id=l.district_id
      AND (district_id=d OR receiving_district_id=d);
  IF NOT FOUND THEN RAISE EXCEPTION 'exchange_not_found' USING ERRCODE='P0002'; END IF;
  -- A paused participant still needs review; no transfer or opt-in change is made.
  IF c.status<>'reserved' OR l.status<>'available' OR
    NOT ((c.sender_ack IS NULL) <> (c.receiver_ack IS NULL)) THEN
    RAISE EXCEPTION 'exchange_action_unavailable' USING ERRCODE='55000';
  END IF;
  INSERT INTO classroom_exchange_events(district_id,actor_id,command_id,action,target_id,result_id)
    VALUES(d,u,p_command,action_code,p_claim,p_claim);
  RETURN p_claim;
END $$;
REVOKE ALL ON FUNCTION eduos_cox_review_pickup(uuid,uuid,text) FROM PUBLIC;
