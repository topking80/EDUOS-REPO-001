-- Only the transaction that appended a command event can dispatch it.
ALTER TABLE classroom_exchange_events ADD COLUMN command_xid xid8;
ALTER TABLE classroom_exchange_events ALTER COLUMN command_xid SET DEFAULT pg_current_xact_id();
CREATE INDEX classroom_exchange_ack_time ON classroom_exchange_events(target_id,at)
  WHERE action='acknowledge';

CREATE TABLE classroom_exchange_reminders (
  district_id uuid NOT NULL REFERENCES districts(id),
  claim_id uuid NOT NULL REFERENCES classroom_exchange_claims(id),
  stage text NOT NULL CHECK (stage IN ('expiry','confirmation','review')),
  recipient_id uuid NOT NULL REFERENCES users(id),
  queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (district_id,claim_id,stage,recipient_id)
);
ALTER TABLE classroom_exchange_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE classroom_exchange_reminders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON classroom_exchange_reminders
  USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
SELECT eduos_close_to_chief_of_staff('classroom_exchange_reminders');

-- Private to the two dispatch functions. A null school denotes district leadership.
CREATE FUNCTION eduos_cox_staff(d uuid,s uuid,person uuid DEFAULT NULL)
RETURNS TABLE(user_id uuid) LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT DISTINCT m.user_id FROM memberships m
  JOIN users u ON u.id=m.user_id AND u.status='active'
  JOIN districts x ON x.id=m.district_id AND x.status='active'
  WHERE m.status='active' AND m.district_id=d AND m.school_id IS NOT DISTINCT FROM s
    AND (s IS NULL AND m.role='superintendent'
      OR s IS NOT NULL AND eduos_cox_enabled(d,s) AND
        (person IS NULL AND m.role='principal' OR m.user_id=person AND m.role IN ('teacher','principal')))
$$;
REVOKE ALL ON FUNCTION eduos_cox_staff(uuid,uuid,uuid) FROM PUBLIC;

CREATE FUNCTION eduos_cox_event_notices(p_district uuid,p_actor uuid,p_command uuid)
RETURNS TABLE(district_id uuid,school_id uuid,recipients uuid[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  e classroom_exchange_events%ROWTYPE;
  l classroom_exchange_lots%ROWTYPE;
  c classroom_exchange_claims%ROWTYPE;
BEGIN
  IF eduos_ctx_role()<>'' OR eduos_ctx_user() IS NOT NULL OR eduos_ctx_district() IS NOT NULL THEN
    RAISE insufficient_privilege;
  END IF;
  SELECT * INTO e FROM classroom_exchange_events a WHERE a.district_id=p_district
    AND a.actor_id=p_actor AND a.command_id=p_command AND a.command_xid=pg_current_xact_id();
  IF NOT FOUND OR e.action IN ('create','edit') THEN RETURN; END IF;
  IF e.action IN ('submit','approve','reject','withdraw') THEN
    SELECT * INTO STRICT l FROM classroom_exchange_lots WHERE id=e.result_id;
    RETURN QUERY
      SELECT l.district_id,l.school_id,array_agg(f.user_id)
      FROM eduos_cox_staff(l.district_id,l.school_id,
        CASE WHEN e.action<>'submit' THEN l.created_by END) f
      WHERE f.user_id<>p_actor HAVING count(*)>0;
    IF e.action='withdraw' THEN
      RETURN QUERY
        SELECT r.receiving_district_id,r.school_id,array_agg(DISTINCT f.user_id)
        FROM classroom_exchange_claims r
        CROSS JOIN LATERAL eduos_cox_staff(r.receiving_district_id,r.school_id,r.requested_by) f
        WHERE r.lot_id=l.id AND r.status='requested' AND f.user_id<>p_actor
          AND eduos_cox_pair(l.district_id,l.school_id,r.receiving_district_id,r.school_id,l.network_kind)
        GROUP BY r.receiving_district_id,r.school_id;
    END IF;
    RETURN;
  END IF;
  SELECT * INTO STRICT c FROM classroom_exchange_claims WHERE id=e.result_id;
  SELECT * INTO STRICT l FROM classroom_exchange_lots WHERE id=c.lot_id;
  IF NOT eduos_cox_pair(l.district_id,l.school_id,c.receiving_district_id,c.school_id,l.network_kind) THEN RETURN; END IF;
  RETURN QUERY
    WITH targets(d,s,person) AS (
      VALUES (l.district_id,l.school_id,NULL::uuid),(c.receiving_district_id,c.school_id,c.requested_by)
    ), audience AS (
      SELECT * FROM targets WHERE
        CASE WHEN starts_with(e.action,'pickup_') THEN d=p_district OR c.status='cancelled'
             WHEN e.action='request' THEN s=l.school_id
             WHEN e.action='reserve' THEN s=c.school_id
             ELSE true END
      UNION
      SELECT d,NULL,NULL FROM targets WHERE e.action='acknowledge' AND c.status='reserved'
    )
    SELECT a.d,a.s,array_agg(f.user_id) FROM audience a
    CROSS JOIN LATERAL eduos_cox_staff(a.d,a.s,a.person) f
    WHERE f.user_id<>p_actor GROUP BY a.d,a.s;
END $$;
REVOKE ALL ON FUNCTION eduos_cox_event_notices(uuid,uuid,uuid) FROM PUBLIC;

CREATE FUNCTION eduos_cox_stage_reminders(p_as_of timestamptz)
RETURNS TABLE(district_id uuid,school_id uuid,recipients uuid[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_ctx_role()<>'' OR eduos_ctx_user() IS NOT NULL OR eduos_ctx_district() IS NOT NULL THEN
    RAISE insufficient_privilege;
  END IF;
  RETURN QUERY
    WITH due AS (
      SELECT c.id,c.sender_ack,c.receiver_ack,l.district_id AS offering,l.school_id AS sender,
        c.receiving_district_id AS receiving,c.school_id AS receiver,c.requested_by
      FROM classroom_exchange_claims c JOIN classroom_exchange_lots l ON l.id=c.lot_id
      WHERE c.status='reserved' AND l.status='available'
        AND eduos_cox_pair(l.district_id,l.school_id,c.receiving_district_id,c.school_id,l.network_kind)
        AND (c.sender_ack IS NULL AND c.receiver_ack IS NULL
              AND c.expires_at>p_as_of AND c.expires_at<=p_as_of+interval '12 hours'
          OR (c.sender_ack IS NULL)<>(c.receiver_ack IS NULL) AND EXISTS (
            SELECT FROM classroom_exchange_events e WHERE e.target_id=c.id
              AND e.action='acknowledge' AND e.at<=p_as_of-interval '24 hours'))
      FOR UPDATE OF l,c SKIP LOCKED
    ), targets AS (
      SELECT q.id,t.d,t.s,t.person,
        CASE WHEN t.s IS NULL THEN 'review' WHEN q.sender_ack IS NULL AND q.receiver_ack IS NULL
          THEN 'expiry' ELSE 'confirmation' END AS stage
      FROM due q CROSS JOIN LATERAL (VALUES
        (q.offering,q.sender,NULL::uuid,q.sender_ack IS NULL),
        (q.receiving,q.receiver,q.requested_by,q.receiver_ack IS NULL),
        (q.offering,NULL,NULL,q.sender_ack IS NOT NULL OR q.receiver_ack IS NOT NULL),
        (q.receiving,NULL,NULL,q.sender_ack IS NOT NULL OR q.receiver_ack IS NOT NULL)
      ) t(d,s,person,needed)
      WHERE t.needed AND (t.s IS NOT NULL OR NOT EXISTS (
        SELECT FROM classroom_exchange_events e WHERE e.district_id=t.d AND e.target_id=q.id
          AND starts_with(e.action,'pickup_review_')))
    ), candidates AS (
      SELECT DISTINCT t.id,t.d,t.s,t.stage,f.user_id FROM targets t
      CROSS JOIN LATERAL eduos_cox_staff(t.d,t.s,t.person) f
      WHERE NOT EXISTS (SELECT FROM classroom_exchange_reminders r
        WHERE (r.district_id,r.claim_id,r.stage,r.recipient_id)=(t.d,t.id,t.stage,f.user_id))
      ORDER BY t.id,t.d,t.stage,f.user_id LIMIT 200
    ), stamped AS (
      INSERT INTO classroom_exchange_reminders(district_id,claim_id,stage,recipient_id)
      SELECT d,id,stage,user_id FROM candidates ON CONFLICT DO NOTHING RETURNING *
    )
    SELECT b.d,b.s,array_agg(DISTINCT b.user_id) FROM candidates b JOIN stamped r
      ON (r.district_id,r.claim_id,r.stage,r.recipient_id)=(b.d,b.id,b.stage,b.user_id)
    GROUP BY b.d,b.s;
END $$;
REVOKE ALL ON FUNCTION eduos_cox_stage_reminders(timestamptz) FROM PUBLIC;
