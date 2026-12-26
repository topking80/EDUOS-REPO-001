-- COX-02: aggregate offering-school activity; no new grants or foreign district details.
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
          NOT eduos_cox_pair(l.district_id,l.school_id,c.receiving_district_id,c.school_id,l.network_kind) AS "participationPaused"
        FROM classroom_exchange_claims c
        JOIN classroom_exchange_lots l ON l.district_id=c.district_id AND l.id=c.lot_id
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
  SELECT coalesce(jsonb_agg(q),'[]'::jsonb) INTO own FROM (
    SELECT l.id, l.title, l.category, l.condition, l.ownership, l.quantity, l.network_kind AS "networkKind",
      CASE WHEN l.status='available' AND EXISTS (SELECT 1 FROM classroom_exchange_claims c
          WHERE c.lot_id=l.id AND c.status='reserved' AND c.expires_at>now())
        THEN 'reserved' ELSE l.status END AS status,
      l.created_by=u AS "mine",
      r='principal' AND l.created_by<>u AND l.status='review' AS "canReview",
      l.status IN ('draft','review','rejected') OR r='principal' AND l.status='available'
        AND NOT EXISTS (SELECT 1 FROM classroom_exchange_claims c WHERE c.lot_id=l.id AND c.status='reserved' AND c.expires_at>now()) AS "canWithdraw"
    FROM classroom_exchange_lots l WHERE l.district_id=d AND l.school_id=s
      AND (l.created_by=u OR (r='principal' AND l.status<>'draft'))
    ORDER BY l.updated_at DESC,l.id LIMIT 100
  ) q;

  SELECT coalesce(jsonb_agg(q),'[]'::jsonb) INTO requests FROM (
    SELECT c.id, CASE WHEN c.receiving_district_id=l.district_id THEN l.title ELSE eduos_cox_network_label(l.network_kind) END AS title,
      l.quantity, CASE WHEN isfinite(c.expires_at) THEN c.expires_at END AS "expiresAt", sc.school_name AS "pickupSchool",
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
    WHERE eduos_cox_pair(l.district_id,l.school_id,c.receiving_district_id,c.school_id,l.network_kind)
      AND (c.receiving_district_id=d AND c.school_id=s AND c.requested_by=u OR r='principal' AND l.district_id=d AND l.school_id=s)
    ORDER BY c.created_at DESC,c.id LIMIT 100
  ) q;
  RETURN jsonb_build_object('enabled', true, 'catalog', catalog, 'listings', own, 'requests', requests);
END $$;

