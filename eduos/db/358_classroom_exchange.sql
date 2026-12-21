-- COX-01: no-charge resource lots; cross-district catalog uses fixed labels only.
CREATE TABLE classroom_exchange_schools (
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  school_name text NOT NULL,
  enabled boolean NOT NULL,
  network_enabled boolean NOT NULL DEFAULT false CHECK (NOT network_enabled OR enabled),
  changed_by uuid NOT NULL REFERENCES users(id),
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (district_id, school_id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);

CREATE TABLE classroom_exchange_lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 100 AND title = trim(title)
    AND title ~ '^[[:alnum:]][[:alnum:] ,()&''-]*$'
    AND title !~* '(^|[^[:alnum:]])(https?|www|passwords?|student records?|student names?|medications?|weapons?|guns?|ammo|chemicals?|recalled)([^[:alnum:]]|$)'
    AND title !~ '[0-9]{6}'),
  category text NOT NULL CHECK (category IN ('books', 'supplies', 'furniture')),
  network_kind text CHECK (network_kind IS NULL OR
    (category='books' AND network_kind IN ('reading_books','reference_books')) OR
    (category='supplies' AND network_kind IN ('paper','art_supplies','math_manipulatives','classroom_supplies')) OR
    (category='furniture' AND network_kind IN ('desks','chairs','shelving'))),
  condition text NOT NULL CHECK (condition IN ('new', 'good', 'fair')),
  ownership text NOT NULL CHECK (ownership IN ('school', 'teacher')),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'review', 'available', 'rejected', 'withdrawn', 'transferred')),
  reviewed_by uuid REFERENCES users(id) CHECK (reviewed_by IS NULL OR reviewed_by <> created_by),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (district_id, id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK (status NOT IN ('available','transferred','rejected') OR reviewed_by IS NOT NULL)
);
CREATE INDEX classroom_exchange_lots_catalog ON classroom_exchange_lots(district_id, status, updated_at DESC, id);
CREATE INDEX classroom_exchange_lots_school ON classroom_exchange_lots(district_id, school_id, updated_at DESC);

CREATE TABLE classroom_exchange_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  lot_id uuid NOT NULL,
  receiving_district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  requested_by uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','reserved','expired','cancelled','transferred')),
  expires_at timestamptz,
  sender_ack uuid REFERENCES users(id),
  receiver_ack uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, lot_id) REFERENCES classroom_exchange_lots(district_id, id),
  FOREIGN KEY (receiving_district_id, school_id) REFERENCES schools(district_id, id),
  CHECK (status NOT IN ('reserved','transferred','expired') OR expires_at IS NOT NULL),
  CHECK (sender_ack IS NULL OR receiver_ack IS NULL OR sender_ack <> receiver_ack),
  CHECK (status <> 'transferred' OR (sender_ack IS NOT NULL AND receiver_ack IS NOT NULL))
);
-- Expired reservations are released under the lot lock before a new reserve.
CREATE UNIQUE INDEX classroom_exchange_reservation ON classroom_exchange_claims(lot_id) WHERE status = 'reserved';
CREATE UNIQUE INDEX classroom_exchange_one_open_request ON classroom_exchange_claims(lot_id, school_id)
  WHERE status IN ('requested','reserved');
CREATE INDEX classroom_exchange_claims_school ON classroom_exchange_claims(receiving_district_id, school_id, requested_by, created_at DESC);
CREATE INDEX classroom_exchange_claims_lot ON classroom_exchange_claims(district_id, lot_id, created_at DESC);

CREATE TABLE classroom_exchange_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  district_id uuid NOT NULL REFERENCES districts(id),
  actor_id uuid NOT NULL REFERENCES users(id),
  actor_school_id uuid,
  command_id uuid,
  action text NOT NULL,
  target_id uuid,
  result_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (district_id, actor_id, command_id),
  FOREIGN KEY (district_id, actor_school_id) REFERENCES schools(district_id, id)
);

DO $$
DECLARE t regclass;
BEGIN
  FOREACH t IN ARRAY ARRAY['classroom_exchange_schools'::regclass, 'classroom_exchange_lots'::regclass,
    'classroom_exchange_claims'::regclass, 'classroom_exchange_events'::regclass] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %s USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner())', t);
    PERFORM eduos_close_to_chief_of_staff(t);
  END LOOP;
END $$;

-- Definer endpoints call these with the current transaction context, not a
-- client-provided actor. Recheck live memberships even on a cached session.
CREATE FUNCTION eduos_cox_actor() RETURNS text
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT m.role FROM memberships m
    JOIN users u ON u.id = m.user_id AND u.status = 'active'
    JOIN districts d ON d.id = m.district_id AND d.status = 'active'
   WHERE m.user_id = eduos_ctx_user() AND m.district_id = eduos_ctx_district()
     AND m.school_id IS NOT DISTINCT FROM eduos_ctx_school()
     AND m.role = eduos_ctx_role() AND m.role = eduos_ctx_membership_role()
     AND m.status = 'active'
     AND (m.role IN ('teacher','principal') AND m.school_id IS NOT NULL
       OR m.role = 'superintendent' AND m.school_id IS NULL)
$$;

CREATE FUNCTION eduos_cox_enabled(p_district uuid, p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM classroom_exchange_schools x
    WHERE x.district_id = p_district AND x.school_id = p_school AND x.enabled)
$$;

-- A network lot exposes only one of these server-owned labels, never the local title.
CREATE FUNCTION eduos_cox_network_label(p_kind text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE p_kind
    WHEN 'reading_books' THEN 'Reading books' WHEN 'reference_books' THEN 'Reference books'
    WHEN 'paper' THEN 'Paper' WHEN 'art_supplies' THEN 'Art supplies'
    WHEN 'math_manipulatives' THEN 'Math manipulatives' WHEN 'classroom_supplies' THEN 'Classroom supplies'
    WHEN 'desks' THEN 'Desks' WHEN 'chairs' THEN 'Chairs' WHEN 'shelving' THEN 'Shelving'
  END
$$;

CREATE FUNCTION eduos_cox_pair(p_from_d uuid, p_from_s uuid, p_to_d uuid, p_to_s uuid, p_kind text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT p_from_s <> p_to_s AND eduos_cox_enabled(p_from_d,p_from_s) AND eduos_cox_enabled(p_to_d,p_to_s)
    AND (p_from_d=p_to_d OR (eduos_cox_network_label(p_kind) IS NOT NULL AND
      (SELECT count(*) FROM classroom_exchange_schools x
       JOIN districts d ON d.id=x.district_id AND d.status='active'
       WHERE x.network_enabled AND ((x.district_id,x.school_id)=(p_from_d,p_from_s) OR
                                    (x.district_id,x.school_id)=(p_to_d,p_to_s))) = 2))
$$;

CREATE FUNCTION eduos_cox_dashboard() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d uuid := eduos_ctx_district(); s uuid := eduos_ctx_school(); u uuid := eduos_ctx_user();
  r text := eduos_cox_actor();
  enabled boolean := eduos_cox_enabled(d,s);
  catalog jsonb; own jsonb; requests jsonb;
BEGIN
  IF r IS NULL THEN RAISE EXCEPTION 'exchange_forbidden' USING ERRCODE = '42501'; END IF;
  IF r = 'superintendent' THEN
    RETURN jsonb_build_object('manage', true, 'schools', (SELECT coalesce(jsonb_agg(q), '[]'::jsonb) FROM (
      SELECT sc.id, sc.name, coalesce(x.enabled,false) AS enabled, coalesce(x.network_enabled,false) AS "networkEnabled"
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

CREATE FUNCTION eduos_cox_set_school(p_school uuid, p_enabled boolean, p_network boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); u uuid := eduos_ctx_user(); label text;
BEGIN
  IF eduos_cox_actor() IS DISTINCT FROM 'superintendent' THEN RAISE EXCEPTION 'exchange_forbidden' USING ERRCODE = '42501'; END IF;
  IF p_enabled IS NULL OR p_network IS NULL OR (p_network AND NOT p_enabled) THEN RAISE EXCEPTION 'invalid_exchange_input' USING ERRCODE = '23514'; END IF;
  -- Copy only the public school label from the superintendent's own school row.
  SELECT name INTO label FROM schools WHERE district_id=d AND id=p_school AND (NOT p_enabled OR status='active') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'exchange_not_found' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO classroom_exchange_schools(district_id,school_id,school_name,enabled,network_enabled,changed_by)
    VALUES(d,p_school,label,p_enabled,p_network,u)
    ON CONFLICT (district_id,school_id) DO UPDATE SET enabled=EXCLUDED.enabled,
      school_name=EXCLUDED.school_name, network_enabled=EXCLUDED.network_enabled, changed_by=EXCLUDED.changed_by, changed_at=clock_timestamp()
    WHERE classroom_exchange_schools.enabled IS DISTINCT FROM EXCLUDED.enabled
      OR classroom_exchange_schools.network_enabled IS DISTINCT FROM EXCLUDED.network_enabled;
  IF FOUND THEN
    INSERT INTO classroom_exchange_events(district_id,actor_id,action,target_id,result_id)
      VALUES(d,u,CASE WHEN p_network THEN 'enable_network' WHEN p_enabled THEN 'district_only' ELSE 'disable_school' END,p_school,p_school);
  END IF;
  RETURN p_school;
END $$;

-- Keep the exchange's opt-in projection current without widening schools RLS.
CREATE FUNCTION eduos_cox_sync_school() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE classroom_exchange_schools x SET school_name=NEW.name,
    enabled=x.enabled AND NEW.status='active',
    network_enabled=x.network_enabled AND NEW.status='active', changed_at=clock_timestamp()
  WHERE x.district_id=NEW.district_id AND x.school_id=NEW.id;
  RETURN NEW;
END $$;
CREATE TRIGGER classroom_exchange_sync_school AFTER UPDATE OF name,status ON schools
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name OR OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION eduos_cox_sync_school();

CREATE FUNCTION eduos_cox_command(p_action text, p_target uuid, p_command uuid, p_lot jsonb DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d uuid := eduos_ctx_district(); s uuid := eduos_ctx_school(); u uuid := eduos_ctx_user();
  r text := eduos_cox_actor();
  l classroom_exchange_lots%ROWTYPE; c classroom_exchange_claims%ROWTYPE; prior classroom_exchange_events%ROWTYPE;
  result uuid; v_lot_id uuid := p_target; t timestamptz; send_side boolean; receive_side boolean;
BEGIN
  IF r IS NULL OR r NOT IN ('teacher','principal') OR NOT eduos_cox_enabled(d,s) THEN
    RAISE EXCEPTION 'exchange_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('create','edit','submit','approve','reject','withdraw','request','reserve','cancel','acknowledge')
    OR p_command IS NULL OR (p_target IS NULL) <> (p_action='create') THEN
    RAISE EXCEPTION 'invalid_exchange_input' USING ERRCODE = '23514';
  END IF;
  -- One successful mutation per actor/key, even if two requests arrive together.
  PERFORM pg_advisory_xact_lock(hashtextextended(d::text || u::text || p_command::text, 0));
  SELECT * INTO prior FROM classroom_exchange_events e WHERE e.district_id=d AND e.actor_id=u AND e.command_id=p_command;
  IF FOUND THEN
    IF prior.actor_school_id IS DISTINCT FROM s OR prior.action<>p_action OR prior.target_id IS DISTINCT FROM p_target THEN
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
  INSERT INTO classroom_exchange_events(district_id, actor_id, actor_school_id, command_id, action, target_id, result_id)
    VALUES(d,u,s,p_command,p_action,p_target,result);
  RETURN result;
EXCEPTION
  WHEN check_violation OR not_null_violation OR invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'invalid_exchange_input' USING ERRCODE='23514';
  WHEN unique_violation THEN
    RAISE EXCEPTION 'exchange_action_unavailable' USING ERRCODE='55000';
END $$;

REVOKE ALL ON FUNCTION eduos_cox_actor(), eduos_cox_enabled(uuid,uuid), eduos_cox_dashboard(),
  eduos_cox_sync_school(), eduos_cox_network_label(text), eduos_cox_pair(uuid,uuid,uuid,uuid,text), eduos_cox_set_school(uuid,boolean,boolean), eduos_cox_command(text,uuid,uuid,jsonb) FROM PUBLIC;
