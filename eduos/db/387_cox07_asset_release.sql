-- Independent publication review authorizes release. Keep historical decisions intact.
ALTER TABLE classroom_exchange_events ADD COLUMN refusal_reason text;

CREATE OR REPLACE FUNCTION eduos_cox_command(p_action text, p_target uuid, p_command uuid, p_lot jsonb DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d uuid := eduos_ctx_district(); s uuid := eduos_ctx_school(); u uuid := eduos_ctx_user();
  r text := eduos_cox_actor();
  l classroom_exchange_lots%ROWTYPE; c classroom_exchange_claims%ROWTYPE; prior classroom_exchange_events%ROWTYPE;
  reason text;
  result uuid; v_lot_id uuid := p_target; t timestamptz; send_side boolean; receive_side boolean;
BEGIN
  IF r IS NULL OR r NOT IN ('teacher','principal') OR NOT eduos_cox_enabled(d,s) THEN
    RAISE EXCEPTION 'exchange_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('create','edit','submit','approve','reject','withdraw','request','reserve','cancel','acknowledge')
    OR p_command IS NULL OR (p_target IS NULL) <> (p_action='create') THEN
    RAISE EXCEPTION 'invalid_exchange_input' USING ERRCODE = '23514';
  END IF;
  IF p_action='reject' AND p_lot IS NOT NULL THEN
    IF jsonb_typeof(p_lot) IS DISTINCT FROM 'object' OR jsonb_typeof(p_lot->'reason') IS DISTINCT FROM 'string' OR p_lot - 'reason' <> '{}'::jsonb THEN
      RAISE EXCEPTION 'invalid_exchange_input' USING ERRCODE='23514';
    END IF;
    reason := regexp_replace(p_lot->>'reason', '^[[:space:]]+|[[:space:]]+$', '', 'g');
    IF length(reason) NOT BETWEEN 3 AND 500 THEN
      RAISE EXCEPTION 'invalid_exchange_input' USING ERRCODE='23514';
    END IF;
  ELSIF p_action NOT IN ('create','edit') AND p_lot IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_exchange_input' USING ERRCODE='23514';
  END IF;
  -- One successful mutation per actor/key, even if two requests arrive together.
  PERFORM pg_advisory_xact_lock(hashtextextended(d::text || u::text || p_command::text, 0));
  SELECT * INTO prior FROM classroom_exchange_events e WHERE e.district_id=d AND e.actor_id=u AND e.command_id=p_command;
  IF FOUND THEN
    IF prior.actor_school_id IS DISTINCT FROM s OR prior.action<>p_action OR prior.refusal_reason IS DISTINCT FROM reason OR prior.target_id IS DISTINCT FROM p_target THEN
      RAISE EXCEPTION 'exchange_command_reused' USING ERRCODE = '55000';
    END IF;
    RETURN prior.result_id;
  END IF;

  IF p_action IN ('create','edit') AND (
    jsonb_typeof(p_lot) IS DISTINCT FROM 'object' OR NOT p_lot ?& ARRAY['title','category','condition','ownership','quantity','authorized']
    OR p_lot - ARRAY['title','category','condition','ownership','quantity','authorized','networkKind'] <> '{}'::jsonb
    OR p_lot ? 'networkKind' AND jsonb_typeof(p_lot->'networkKind') NOT IN ('null','string')
    OR p_lot->'authorized' IS DISTINCT FROM 'true'::jsonb
    OR jsonb_typeof(p_lot->'title') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_lot->'category') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_lot->'condition') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_lot->'ownership') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_lot->'quantity') IS DISTINCT FROM 'number'
    OR coalesce(p_lot->>'quantity','') !~ '^[0-9]{1,3}$'
  ) THEN RAISE EXCEPTION 'invalid_exchange_input' USING ERRCODE = '23514'; END IF;

  IF p_action='create' THEN
    INSERT INTO classroom_exchange_lots(district_id,school_id,created_by,title,category,condition,ownership,quantity,network_kind)
      VALUES(d,s,u,trim(p_lot->>'title'),p_lot->>'category',p_lot->>'condition',p_lot->>'ownership',(p_lot->>'quantity')::int,p_lot->>'networkKind')
      RETURNING id INTO result;
  ELSE
    IF p_action IN ('reserve','cancel','acknowledge') THEN
      SELECT * INTO c FROM classroom_exchange_claims WHERE id=p_target AND (district_id=d OR receiving_district_id=d);
      IF NOT FOUND THEN RAISE EXCEPTION 'exchange_not_found' USING ERRCODE='P0002'; END IF;
      v_lot_id := c.lot_id;
    END IF;
    SELECT * INTO l FROM classroom_exchange_lots WHERE id=v_lot_id;
    IF NOT FOUND OR
      (CASE WHEN p_action='request' THEN NOT eduos_cox_pair(l.district_id,l.school_id,d,s,l.network_kind)
        WHEN p_action IN ('reserve','cancel','acknowledge') THEN NOT (
          (l.district_id=d AND l.school_id=s AND r='principal' OR c.receiving_district_id=d AND c.school_id=s AND c.requested_by=u)
          AND eduos_cox_pair(l.district_id,l.school_id,c.receiving_district_id,c.school_id,l.network_kind))
        ELSE l.district_id<>d OR l.school_id<>s END)
    THEN RAISE EXCEPTION 'exchange_not_found' USING ERRCODE='P0002'; END IF;
    SELECT * INTO l FROM classroom_exchange_lots WHERE id=v_lot_id FOR UPDATE;
    IF p_action='request' THEN
      -- Pin both settings until the transaction finishes, including simultaneous opt-out.
      PERFORM 1 FROM classroom_exchange_schools x
        WHERE (x.district_id,x.school_id) IN ((l.district_id,l.school_id),(d,s))
        ORDER BY x.district_id,x.school_id FOR SHARE;
    ELSIF p_action IN ('reserve','cancel','acknowledge') THEN
      PERFORM 1 FROM classroom_exchange_schools x
        WHERE (x.district_id,x.school_id) IN ((l.district_id,l.school_id),(c.receiving_district_id,c.school_id))
        ORDER BY x.district_id,x.school_id FOR SHARE;
    END IF;
    t := clock_timestamp();

    IF p_action IN ('edit','submit','approve','reject','withdraw') THEN
      IF l.school_id<>s OR (l.created_by<>u AND (r<>'principal' OR l.status='draft')) THEN
        RAISE EXCEPTION 'exchange_not_found' USING ERRCODE='P0002';
      END IF;
      IF p_action='edit' AND l.created_by=u AND l.status IN ('draft','rejected') THEN
        UPDATE classroom_exchange_lots SET title=trim(p_lot->>'title'),category=p_lot->>'category',condition=p_lot->>'condition',
          ownership=p_lot->>'ownership',quantity=(p_lot->>'quantity')::int,network_kind=p_lot->>'networkKind',status='draft',reviewed_by=NULL,updated_at=t WHERE id=l.id;
      ELSIF p_action='submit' AND l.created_by=u AND l.status='draft' THEN
        UPDATE classroom_exchange_lots SET status='review',updated_at=t WHERE id=l.id;
      ELSIF p_action IN ('approve','reject') AND r='principal' AND l.created_by<>u AND l.status='review' THEN
        IF p_action='reject' AND (l.ownership='school') <> (reason IS NOT NULL) THEN
          RAISE EXCEPTION 'invalid_exchange_input' USING ERRCODE='23514';
        END IF;
        UPDATE classroom_exchange_lots SET status=CASE WHEN p_action='approve' THEN 'available' ELSE 'rejected' END,
          reviewed_by=u,updated_at=t WHERE id=l.id;
      ELSIF p_action='withdraw' AND l.status NOT IN ('withdrawn','transferred')
        AND (l.status IN ('draft','review','rejected') OR r='principal')
        AND NOT EXISTS (SELECT 1 FROM classroom_exchange_claims x WHERE x.lot_id=l.id AND x.status='reserved' AND x.expires_at>t)
      THEN
        UPDATE classroom_exchange_lots SET status='withdrawn',updated_at=t WHERE id=l.id;
      ELSE RAISE EXCEPTION 'exchange_action_unavailable' USING ERRCODE='55000'; END IF;
      result := l.id;

    ELSIF p_action='request' THEN
      IF NOT eduos_cox_pair(l.district_id,l.school_id,d,s,l.network_kind) OR l.created_by=u OR l.status<>'available' THEN RAISE EXCEPTION 'exchange_not_found' USING ERRCODE='P0002'; END IF;
      IF EXISTS (SELECT 1 FROM classroom_exchange_claims x WHERE x.lot_id=l.id AND x.status='reserved' AND x.expires_at>t) THEN
        RAISE EXCEPTION 'exchange_action_unavailable' USING ERRCODE='55000';
      END IF;
      WITH expired AS (
        UPDATE classroom_exchange_claims SET status='expired'
          WHERE lot_id=l.id AND status='reserved' AND expires_at<=t RETURNING id
      )
      INSERT INTO classroom_exchange_events(district_id,actor_id,actor_school_id,action,target_id,result_id)
        SELECT d,u,s,'expire',id,id FROM expired;
      INSERT INTO classroom_exchange_claims(district_id,lot_id,receiving_district_id,school_id,requested_by) VALUES(l.district_id,l.id,d,s,u) RETURNING id INTO result;

    ELSE
      -- Always reread claim state after acquiring the lot lock.
      SELECT * INTO c FROM classroom_exchange_claims WHERE district_id=l.district_id AND id=p_target AND lot_id=l.id;
      send_side := l.district_id=d AND l.school_id=s AND r='principal';
      receive_side := c.receiving_district_id=d AND c.school_id=s AND c.requested_by=u;
      IF NOT FOUND OR NOT eduos_cox_pair(l.district_id,l.school_id,c.receiving_district_id,c.school_id,l.network_kind)
        OR NOT (send_side OR receive_side) THEN
        RAISE EXCEPTION 'exchange_not_found' USING ERRCODE='P0002';
      END IF;
      IF l.status<>'available' THEN RAISE EXCEPTION 'exchange_action_unavailable' USING ERRCODE='55000'; END IF;
      IF p_action='reserve' AND send_side AND c.requested_by<>u AND c.status='requested' THEN
        IF NOT EXISTS (SELECT 1 FROM memberships m JOIN users x ON x.id=m.user_id AND x.status='active'
          WHERE m.district_id=c.receiving_district_id AND m.school_id=c.school_id AND m.user_id=c.requested_by
            AND m.role IN ('teacher','principal') AND m.status='active') THEN
          RAISE EXCEPTION 'exchange_action_unavailable' USING ERRCODE='55000';
        END IF;
        IF EXISTS (SELECT 1 FROM classroom_exchange_claims x WHERE x.lot_id=l.id AND x.status='reserved' AND x.expires_at>t) THEN
          RAISE EXCEPTION 'exchange_action_unavailable' USING ERRCODE='55000';
        END IF;
        WITH expired AS (
          UPDATE classroom_exchange_claims SET status='expired'
            WHERE lot_id=l.id AND status='reserved' AND expires_at<=t RETURNING id
        )
        INSERT INTO classroom_exchange_events(district_id,actor_id,actor_school_id,action,target_id,result_id)
          SELECT d,u,s,'expire',id,id FROM expired;
        UPDATE classroom_exchange_claims SET status='reserved',expires_at=t+interval '48 hours' WHERE id=c.id;
      ELSIF p_action='cancel' AND (c.status='requested' OR c.status='reserved' AND c.expires_at>t)
        AND c.sender_ack IS NULL AND c.receiver_ack IS NULL THEN
        UPDATE classroom_exchange_claims SET status='cancelled' WHERE id=c.id;
      ELSIF p_action='acknowledge' AND c.status='reserved' AND c.expires_at>t AND
        (send_side AND c.sender_ack IS NULL AND c.receiver_ack IS DISTINCT FROM u
         OR receive_side AND c.receiver_ack IS NULL AND c.sender_ack IS DISTINCT FROM u) THEN
        UPDATE classroom_exchange_claims SET sender_ack=CASE WHEN send_side THEN u ELSE c.sender_ack END,
          receiver_ack=CASE WHEN receive_side THEN u ELSE c.receiver_ack END,
          -- Once pickup has been acknowledged, never offer the same lot again due to timeout.
          expires_at='infinity'::timestamptz,
          status=CASE WHEN c.sender_ack IS NOT NULL OR c.receiver_ack IS NOT NULL THEN 'transferred' ELSE 'reserved' END
          WHERE id=c.id RETURNING * INTO c;
        IF c.status='transferred' THEN
          UPDATE classroom_exchange_lots SET status='transferred',updated_at=t WHERE id=l.id;
          UPDATE classroom_exchange_claims SET status='cancelled' WHERE lot_id=l.id AND status='requested';
        END IF;
      ELSE RAISE EXCEPTION 'exchange_action_unavailable' USING ERRCODE='55000'; END IF;
      result := c.id;
    END IF;
  END IF;
  INSERT INTO classroom_exchange_events(district_id, actor_id, actor_school_id, command_id, action, target_id, result_id, refusal_reason)
    VALUES(d,u,s,p_command,p_action,p_target,result,reason);
  RETURN result;
EXCEPTION
  WHEN check_violation OR not_null_violation OR invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'invalid_exchange_input' USING ERRCODE='23514';
  WHEN unique_violation THEN
    RAISE EXCEPTION 'exchange_action_unavailable' USING ERRCODE='55000';
END $$;

REVOKE ALL ON FUNCTION eduos_cox_command(text,uuid,uuid,jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION eduos_cox_dashboard() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d uuid := eduos_ctx_district(); s uuid := eduos_ctx_school(); u uuid := eduos_ctx_user();
  r text := eduos_cox_actor();
  enabled boolean := eduos_cox_enabled(d,s);
  catalog jsonb; own jsonb; requests jsonb;
BEGIN
  IF r IS NULL THEN RAISE EXCEPTION 'exchange_forbidden' USING ERRCODE = '42501'; END IF;
  IF r = 'superintendent' THEN
    -- Review queue includes both sides in their own district, even after participation pauses.
    -- A single confirmation is evidence of a pending pickup, not proof of a dispute.
    RETURN jsonb_build_object('manage', true, 'pickupReview', (
      SELECT coalesce(jsonb_agg(q ORDER BY q."claimId"), '[]'::jsonb) FROM (
        SELECT c.id AS "claimId",
          CASE WHEN l.district_id=d THEN l.school_id END AS "offeringSchoolId",
          CASE WHEN c.receiving_district_id=d THEN c.school_id END AS "receivingSchoolId",
          CASE WHEN c.sender_ack IS NOT NULL THEN 'offering' ELSE 'receiving' END AS "confirmedSide",
          l.district_id<>c.receiving_district_id AS "crossDistrict",
          review.decision AS "latestDecision", resolution.choice AS "ownResolution",
          l.district_id<>c.receiving_district_id AND resolution.choice IS NOT NULL AS "awaitingOtherDistrict",
          NOT eduos_cox_pair(l.district_id,l.school_id,c.receiving_district_id,c.school_id,l.network_kind) AS "participationPaused"
        FROM classroom_exchange_claims c
        JOIN classroom_exchange_lots l ON l.district_id=c.district_id AND l.id=c.lot_id
        LEFT JOIN LATERAL (
          SELECT substr(action,length('pickup_review_')+1) AS decision FROM classroom_exchange_events
          WHERE district_id=d AND target_id=c.id AND starts_with(action,'pickup_review_')
          ORDER BY id DESC LIMIT 1
        ) review ON true
        LEFT JOIN LATERAL (
          SELECT substr(action,length('pickup_resolve_')+1) AS choice FROM classroom_exchange_events
          WHERE district_id=d AND target_id=c.id AND starts_with(action,'pickup_resolve_')
          ORDER BY id DESC LIMIT 1
        ) resolution ON true
        WHERE (l.district_id=d OR c.receiving_district_id=d)
          AND c.status='reserved' AND l.status='available'
          AND ((c.sender_ack IS NULL) <> (c.receiver_ack IS NULL))
        ORDER BY c.id LIMIT 100
      ) q
    ), 'schools', (SELECT coalesce(jsonb_agg(q), '[]'::jsonb) FROM (
      SELECT sc.id, sc.name, coalesce(x.enabled,false) AS enabled, coalesce(x.network_enabled,false) AS "networkEnabled",
        (SELECT count(*) FROM classroom_exchange_lots l WHERE l.district_id=d AND l.school_id=sc.id AND l.status='review') AS "pendingReviews",
        (SELECT count(*) FROM classroom_exchange_lots l WHERE l.district_id=d AND l.school_id=sc.id AND l.status='draft') AS "draftLots",
        (SELECT count(*) FROM classroom_exchange_lots l WHERE l.district_id=d AND l.school_id=sc.id AND l.status='available' AND NOT EXISTS (SELECT 1 FROM classroom_exchange_claims c WHERE c.lot_id=l.id AND c.status='reserved' AND c.expires_at>now())) AS "unreservedLots",
        (SELECT count(*) FROM classroom_exchange_claims c JOIN classroom_exchange_lots l ON l.id=c.lot_id AND l.district_id=c.district_id WHERE l.district_id=d AND l.school_id=sc.id AND c.status='reserved' AND c.expires_at>now() AND c.sender_ack IS NULL AND c.receiver_ack IS NULL) AS "activeReservations",
        (SELECT count(*) FROM classroom_exchange_claims c JOIN classroom_exchange_lots l ON l.id=c.lot_id AND l.district_id=c.district_id WHERE l.district_id=d AND l.school_id=sc.id AND c.status='reserved' AND (c.sender_ack IS NOT NULL OR c.receiver_ack IS NOT NULL)) AS "awaitingConfirmation",
        (SELECT count(*) FROM classroom_exchange_lots l WHERE l.district_id=d AND l.school_id=sc.id AND l.status='transferred') AS "completedTransfers",
        (SELECT count(*) FROM classroom_exchange_claims c JOIN classroom_exchange_lots l ON l.id=c.lot_id AND l.district_id=c.district_id WHERE l.district_id=d AND l.school_id=sc.id AND (c.status='expired' OR c.status='reserved' AND c.expires_at<=now() AND c.sender_ack IS NULL AND c.receiver_ack IS NULL)) AS "expiredReservations"
      FROM schools sc LEFT JOIN classroom_exchange_schools x ON x.district_id=sc.district_id AND x.school_id=sc.id
      WHERE sc.district_id=d AND sc.status='active' ORDER BY sc.name, sc.id) q));
  END IF;
  IF NOT enabled THEN RETURN jsonb_build_object('enabled',false); END IF;

  SELECT coalesce(jsonb_agg(q), '[]'::jsonb) INTO catalog FROM (
    SELECT l.id, CASE WHEN l.district_id=d THEN l.title ELSE eduos_cox_network_label(l.network_kind) END AS title,
      l.category, l.condition, l.ownership, l.quantity, sc.school_name AS school,
      CASE WHEN l.district_id<>d THEN sd.name END AS district,
      l.created_by<>u AND NOT EXISTS (SELECT 1 FROM classroom_exchange_claims c WHERE c.lot_id=l.id AND c.school_id=s
          AND (c.status='requested' OR c.status='reserved' AND c.expires_at>now())) AS "canRequest"
    FROM classroom_exchange_lots l JOIN classroom_exchange_schools sc ON sc.district_id=l.district_id AND sc.school_id=l.school_id
    JOIN districts sd ON sd.id=l.district_id
    WHERE l.status='available' AND eduos_cox_pair(l.district_id,l.school_id,d,s,l.network_kind)
      AND NOT EXISTS (SELECT 1 FROM classroom_exchange_claims c WHERE c.lot_id=l.id
          AND c.status='reserved' AND c.expires_at>now())
    ORDER BY l.updated_at DESC,l.id LIMIT 100
  ) q;
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(to_jsonb(q))),'[]'::jsonb) INTO own FROM (
    SELECT l.id, l.title, l.category, l.condition, l.ownership, l.quantity, l.network_kind AS "networkKind",
      CASE WHEN l.status='available' AND EXISTS (SELECT 1 FROM classroom_exchange_claims c
          WHERE c.lot_id=l.id AND c.status='reserved' AND c.expires_at>now())
        THEN 'reserved' ELSE l.status END AS status,
      l.created_by=u AS "mine",
      CASE WHEN l.created_by=u AND l.status='rejected' AND l.ownership='school' THEN
        (SELECT e.refusal_reason FROM classroom_exchange_events e
          WHERE e.district_id=d AND e.target_id=l.id AND e.action='reject' ORDER BY e.id DESC LIMIT 1)
      END AS "refusalReason",
      r='principal' AND l.created_by<>u AND l.status='review' AS "canReview",
      l.status IN ('draft','review','rejected') OR r='principal' AND l.status='available'
        AND NOT EXISTS (SELECT 1 FROM classroom_exchange_claims c WHERE c.lot_id=l.id AND c.status='reserved' AND c.expires_at>now()) AS "canWithdraw"
    FROM classroom_exchange_lots l WHERE l.district_id=d AND l.school_id=s
      AND (l.created_by=u OR (r='principal' AND l.status<>'draft'))
    ORDER BY l.updated_at DESC,l.id LIMIT 100
  ) q;

  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(to_jsonb(q))),'[]'::jsonb) INTO requests FROM (
    SELECT c.id, CASE WHEN c.receiving_district_id=l.district_id THEN l.title ELSE eduos_cox_network_label(l.network_kind) END AS title,
      l.ownership, l.quantity, CASE WHEN isfinite(c.expires_at) THEN c.expires_at END AS "expiresAt", sc.school_name AS "pickupSchool",
      sd.name AS "pickupDistrict", buyer.school_name AS "receivingSchool", bd.name AS "receivingDistrict", (c.school_id=s) AS outgoing,
      CASE WHEN c.status='reserved' AND c.expires_at<=now() THEN 'expired'
           WHEN c.status='requested' AND l.status IN ('transferred','withdrawn') THEN 'closed'
           ELSE c.status END AS status,
      l.school_id=s AND r='principal' AND c.requested_by<>u AND l.status='available' AND c.status='requested'
        AND NOT EXISTS (SELECT 1 FROM classroom_exchange_claims held WHERE held.lot_id=l.id
          AND held.status='reserved' AND held.expires_at>now()) AS "canReserve",
      (c.requested_by=u AND c.school_id=s OR r='principal' AND l.school_id=s)
        AND c.sender_ack IS NULL AND c.receiver_ack IS NULL
        AND (c.status='requested' AND l.status='available' OR c.status='reserved' AND c.expires_at>now()) AS "canCancel",
      (c.status='reserved' AND c.expires_at>now() AND
       (l.school_id=s AND r='principal' AND c.sender_ack IS NULL AND c.receiver_ack IS DISTINCT FROM u
        OR c.school_id=s AND c.requested_by=u AND c.receiver_ack IS NULL AND c.sender_ack IS DISTINCT FROM u)) AS "canAcknowledge"
    FROM classroom_exchange_claims c
    JOIN classroom_exchange_lots l ON l.district_id=c.district_id AND l.id=c.lot_id
    JOIN classroom_exchange_schools sc ON sc.district_id=l.district_id AND sc.school_id=l.school_id
    JOIN classroom_exchange_schools buyer ON buyer.district_id=c.receiving_district_id AND buyer.school_id=c.school_id
    JOIN districts sd ON sd.id=l.district_id JOIN districts bd ON bd.id=c.receiving_district_id
    WHERE l.status IN ('available','transferred','withdrawn') AND l.reviewed_by IS NOT NULL
      AND eduos_cox_pair(l.district_id,l.school_id,c.receiving_district_id,c.school_id,l.network_kind)
      AND (c.receiving_district_id=d AND c.school_id=s AND c.requested_by=u OR r='principal' AND l.district_id=d AND l.school_id=s)
    ORDER BY c.created_at DESC,c.id LIMIT 100
  ) q;
  RETURN jsonb_build_object('enabled', true, 'catalog', catalog, 'listings', own, 'requests', requests);
END $$;
REVOKE ALL ON FUNCTION eduos_cox_dashboard() FROM PUBLIC;
