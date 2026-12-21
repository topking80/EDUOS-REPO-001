-- ATH-14 state association accounts, slice 2: state-overseen games and the
-- association's roster (docs/ATH-14-STATE-ASSOCIATION-ACCOUNTS-REQUIREMENTS.md,
-- section 7a; owner's answer 3, 20 December 2026: "Name, school, grade, eligible").
--
--   * A district's superintendent links the district to an active association
--     (off by default; more than one allowed). Unlinking stops every send and
--     deletes the association's copies of that district's rosters at once.
--   * For a scheduled game between two districts, the host school's athletic
--     director marks it overseen by an association both districts link to. The
--     association gets the game's sport, level, start and the two school names.
--   * For an overseen game, each district's athletic director sends its own
--     team's roster as a signed exchange message (kind association_roster):
--     each athlete as exactly {name, school, grade, eligible}, only athletes
--     whose guardian granted the district sports slip (db/348) for the game's
--     season; pending athletes are left out by the server. Never a reason.
--   * The association's Eligibility and admin groups read it for that game
--     only. It is deleted the day after the game (the nightly retention run,
--     as db/349's cards) or when the district unlinks.
--   * The association side stays outside every district tenant, owner-only and
--     definer-only like db/355. No eduos_state_association* function reads a
--     district table; the district's own definers write what it sends.

CREATE TABLE district_association_links (
  district_id uuid NOT NULL REFERENCES districts(id),
  association_id uuid NOT NULL REFERENCES state_associations(id),
  linked_by uuid NOT NULL REFERENCES users(id),
  linked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (district_id, association_id)
);

-- The association overseeing the game, on both districts' game rows. Only the definers below set it.
ALTER TABLE athletic_cross_district_games ADD COLUMN overseen_by uuid REFERENCES state_associations(id);

-- What the association knows of an overseen game.
CREATE TABLE state_association_games (
  game_ref uuid PRIMARY KEY,
  association_id uuid NOT NULL REFERENCES state_associations(id),
  host_district_id uuid NOT NULL REFERENCES districts(id),
  other_district_id uuid NOT NULL REFERENCES districts(id),
  sport text NOT NULL CHECK (length(sport) BETWEEN 1 AND 160),
  level text NOT NULL CHECK (level IN ('varsity','junior_varsity','freshman','middle_school')),
  starts_at timestamptz NOT NULL CHECK (isfinite(starts_at)),
  host_school text NOT NULL CHECK (length(host_school) BETWEEN 1 AND 200),
  other_school text NOT NULL CHECK (length(other_school) BETWEEN 1 AND 200),
  marked_at timestamptz NOT NULL DEFAULT now(),
  -- Midnight after the game day, in the host school's time.
  purge_after timestamptz NOT NULL,
  UNIQUE (association_id, game_ref),
  CHECK (host_district_id <> other_district_id)
);

-- One district's latest roster for an overseen game.
CREATE TABLE state_association_rosters (
  association_id uuid NOT NULL,
  game_ref uuid NOT NULL,
  from_district_id uuid NOT NULL REFERENCES districts(id),
  school text NOT NULL CHECK (length(school) BETWEEN 1 AND 200),
  sent_at timestamptz NOT NULL DEFAULT now(),
  athletes jsonb NOT NULL,
  envelope jsonb NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$' AND sha256 = envelope->'signature'->>'sha256'),
  PRIMARY KEY (game_ref, from_district_id),
  FOREIGN KEY (association_id, game_ref) REFERENCES state_association_games(association_id, game_ref) ON DELETE CASCADE,
  -- Each athlete is exactly {name, school, grade, eligible}: nothing else can be stored.
  CONSTRAINT association_roster_four_fields CHECK (jsonb_typeof(athletes) = 'array' AND jsonb_array_length(athletes) <= 500
    AND NOT jsonb_path_exists(athletes, 'lax $[*] ? (@.type() != "object" || !exists(@.name) || @.name.type() != "string"
      || !exists(@.school) || @.school.type() != "string" || !exists(@.grade) || (@.grade.type() != "string" && @.grade.type() != "null")
      || !exists(@.eligible) || @.eligible.type() != "boolean")')
    AND NOT jsonb_path_exists(athletes, 'lax $[*].keyvalue() ? (@.key != "name" && @.key != "school" && @.key != "grade" && @.key != "eligible")')
    AND athletes = envelope->'athletes')
);

-- Links: the signed-in district's own rows, reached only through the definers.
ALTER TABLE district_association_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE district_association_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON district_association_links
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY definers_only ON district_association_links AS RESTRICTIVE FOR ALL
  USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
SELECT eduos_close_to_chief_of_staff('district_association_links');

-- The association side: owner-only, like db/355.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['state_association_games','state_association_rosters'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner())', t);
    PERFORM eduos_close_to_chief_of_staff(t::regclass);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- helpers (run only inside the definers)
-- The caller is the district office's superintendent with an active membership
-- in an active district. Read from the request's context, never from
-- eduos_is_table_owner() (true inside a definer).
CREATE FUNCTION eduos_district_association_superintendent() RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce(eduos_ctx_role(), '') = 'superintendent' AND eduos_ctx_school() IS NULL AND EXISTS (
    SELECT 1 FROM memberships m JOIN districts d ON d.id = m.district_id AND d.status = 'active'
     WHERE m.user_id = eduos_ctx_user() AND m.district_id = eduos_ctx_district() AND m.school_id IS NULL
       AND m.role = 'superintendent' AND m.status = 'active')
$$;

-- The association is active and both districts link to it.
CREATE FUNCTION eduos_athletic_association_shared(p_association uuid, p_one uuid, p_two uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM state_associations a WHERE a.id = p_association AND a.status = 'active')
     AND (SELECT count(*) FROM district_association_links l WHERE l.association_id = p_association AND l.district_id IN (p_one, p_two)) = 2
$$;

-- Why this district can't send its roster for the game now (null when it can).
CREATE FUNCTION eduos_athletic_association_send_refusal(g athletic_cross_district_games) RETURNS text
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN g.overseen_by IS NULL OR NOT eduos_athletic_game_agreed(g) OR NOT eduos_athletic_game_agreed(eduos_athletic_game_pair(g))
      OR NOT EXISTS (SELECT 1 FROM state_association_games x WHERE x.game_ref = g.game_ref AND x.association_id = g.overseen_by AND x.purge_after > now())
      THEN 'not_overseen'
    WHEN NOT eduos_athletic_association_shared(g.overseen_by, g.district_id, g.other_district_id) THEN 'not_linked'
  END
$$;

-- The team's athletes whose guardian granted the district sports slip for the
-- season of the game (in this school's time), with the three fields that travel.
CREATE FUNCTION eduos_athletic_association_granted(g athletic_cross_district_games)
RETURNS TABLE(student_id uuid, name text, school text, grade text)
LANGUAGE sql VOLATILE SET search_path = public, pg_temp AS $$
  SELECT s.id, s.display_name, sc.name, s.grade_level
    FROM activity_roster_entries e JOIN athletic_team_registrations t ON t.activity_id = e.activity_id AND t.district_id = e.district_id
    JOIN students s ON s.id = e.student_id AND s.district_id = e.district_id
    JOIN schools sc ON sc.id = s.school_id AND sc.district_id = s.district_id
   WHERE t.id = g.registration_id AND e.district_id = g.district_id AND e.school_id = g.school_id AND e.status = 'active'
     AND eduos_sports_slip_granted(g.district_id, s.id, eduos_athletic_game_day(g))
   ORDER BY s.display_name, s.id
$$;

-- ---------------------------------------------------------------- district: the superintendent's links
CREATE FUNCTION eduos_district_association_links() RETURNS TABLE(association_id uuid, name text, short_name text, state text, linked_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT eduos_district_association_superintendent() THEN RAISE EXCEPTION 'district_superintendent_only' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT a.id, a.name, a.short_name, a.state, l.linked_at
    FROM district_association_links l JOIN state_associations a ON a.id = l.association_id
   WHERE l.district_id = eduos_ctx_district() ORDER BY a.state, a.name, a.id;
END $$;

CREATE FUNCTION eduos_district_association_link(p_association uuid) RETURNS timestamptz
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE linked timestamptz;
BEGIN
  IF NOT eduos_district_association_superintendent() THEN RAISE EXCEPTION 'district_superintendent_only' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM state_associations WHERE id = p_association AND status = 'active') THEN
    RAISE EXCEPTION 'association_not_found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO district_association_links(district_id, association_id, linked_by) VALUES (eduos_ctx_district(), p_association, eduos_ctx_user())
    ON CONFLICT DO NOTHING RETURNING linked_at INTO linked;
  IF linked IS NULL THEN RAISE EXCEPTION 'already_linked' USING ERRCODE = 'P0001'; END IF;
  PERFORM eduos_state_association_log(p_association, 'district_user', NULL, 'district_linked', NULL);
  RETURN linked;
END $$;

-- Unlink: the association's copies of this district's rosters go at once, and
-- so does its oversight of every game with this district (and that game's
-- other roster, since both districts must link). Returns this district's rosters removed.
CREATE FUNCTION eduos_district_association_unlink(p_association uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE me uuid := eduos_ctx_district(); n integer;
BEGIN
  IF NOT eduos_district_association_superintendent() THEN RAISE EXCEPTION 'district_superintendent_only' USING ERRCODE = '42501'; END IF;
  DELETE FROM district_association_links WHERE district_id = me AND association_id = p_association;
  IF NOT FOUND THEN RAISE EXCEPTION 'link_not_found' USING ERRCODE = 'P0002'; END IF;
  DELETE FROM state_association_rosters WHERE association_id = p_association AND from_district_id = me;
  GET DIAGNOSTICS n = ROW_COUNT;
  WITH gone AS (DELETE FROM state_association_games WHERE association_id = p_association AND me IN (host_district_id, other_district_id) RETURNING game_ref)
  UPDATE athletic_cross_district_games SET overseen_by = NULL WHERE overseen_by = p_association AND game_ref IN (SELECT game_ref FROM gone);
  PERFORM eduos_state_association_log(p_association, 'district_user', NULL, 'district_unlinked', 'rosters_removed=' || n);
  RETURN n;
END $$;

-- ---------------------------------------------------------------- athletics: oversight and the roster
-- Either side's athletic director reads who oversees the game and which
-- associations both districts link to (no other district row).
CREATE FUNCTION eduos_athletic_association_oversight(p_game uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g athletic_cross_district_games;
BEGIN
  SELECT * INTO g FROM athletic_cross_district_games WHERE id = p_game AND district_id = eduos_ctx_district();
  IF g.id IS NULL OR NOT eduos_is_athletic_director(g.school_id) THEN RETURN jsonb_build_object('error', 'game_not_found'); END IF;
  RETURN jsonb_build_object(
    'overseenBy', (SELECT jsonb_build_object('associationId', a.id, 'name', a.name, 'shortName', a.short_name) FROM state_associations a WHERE a.id = g.overseen_by),
    'choices', coalesce((SELECT jsonb_agg(jsonb_build_object('associationId', a.id, 'name', a.name, 'shortName', a.short_name) ORDER BY a.state, a.name, a.id)
      FROM state_associations a WHERE eduos_athletic_association_shared(a.id, g.district_id, g.other_district_id)), '[]'::jsonb));
END $$;

-- The host school's athletic director marks a scheduled game overseen, on both
-- districts' rows, and gives the association the game's public fields.
CREATE FUNCTION eduos_athletic_association_oversee(p_game uuid, p_association uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g athletic_cross_district_games; t athletic_cross_district_games; until timestamptz; v_sport text; v_level text; v_host text;
BEGIN
  SELECT * INTO g FROM athletic_cross_district_games WHERE id = p_game AND district_id = eduos_ctx_district() FOR UPDATE;
  IF g.id IS NULL OR NOT eduos_is_athletic_director(g.school_id) THEN RETURN jsonb_build_object('error', 'game_not_found'); END IF;
  IF NOT g.is_host THEN RETURN jsonb_build_object('error', 'host_only'); END IF;
  t := eduos_athletic_game_pair(g);
  IF g.status <> 'scheduled' OR t.id IS NULL OR NOT eduos_athletic_game_agreed(t) THEN RETURN jsonb_build_object('error', 'not_scheduled'); END IF;
  until := eduos_athletic_card_expiry(g);
  IF until <= now() THEN RETURN jsonb_build_object('error', 'game_over'); END IF;
  IF NOT eduos_athletic_association_shared(p_association, g.district_id, g.other_district_id) THEN RETURN jsonb_build_object('error', 'not_linked'); END IF;
  IF g.overseen_by IS DISTINCT FROM p_association THEN
    IF g.overseen_by IS NOT NULL THEN RETURN jsonb_build_object('error', 'already_overseen'); END IF;
    SELECT a.title, r.level INTO v_sport, v_level FROM athletic_team_registrations r JOIN school_activities a ON a.id = r.activity_id AND a.district_id = r.district_id
     WHERE r.id = g.registration_id AND r.district_id = g.district_id;
    SELECT s.name INTO v_host FROM schools s WHERE s.id = g.school_id AND s.district_id = g.district_id;
    UPDATE athletic_cross_district_games SET overseen_by = p_association WHERE id IN (g.id, t.id);
    INSERT INTO state_association_games(game_ref, association_id, host_district_id, other_district_id, sport, level, starts_at, host_school, other_school, purge_after)
      VALUES (g.game_ref, p_association, g.district_id, g.other_district_id, v_sport, v_level, g.proposed_starts_at, left(v_host, 200), g.other_school_name, until);
    PERFORM eduos_state_association_log(p_association, 'district_user', NULL, 'game_overseen', 'game=' || g.game_ref);
  END IF;
  RETURN jsonb_build_object('overseenBy', (SELECT jsonb_build_object('associationId', a.id, 'name', a.name, 'shortName', a.short_name)
    FROM state_associations a WHERE a.id = p_association));
END $$;

-- The slip-granted athletes the server evaluates and signs; or why not.
CREATE FUNCTION eduos_athletic_association_roster_athletes(p_game uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g athletic_cross_district_games; why text;
BEGIN
  SELECT * INTO g FROM athletic_cross_district_games WHERE id = p_game AND district_id = eduos_ctx_district();
  IF g.id IS NULL OR NOT eduos_is_athletic_director(g.school_id) THEN RETURN jsonb_build_object('error', 'game_not_found'); END IF;
  why := eduos_athletic_association_send_refusal(g);
  IF why IS NOT NULL THEN RETURN jsonb_build_object('error', why); END IF;
  RETURN jsonb_build_object('associationId', g.overseen_by,
    'school', (SELECT s.name FROM schools s WHERE s.id = g.school_id AND s.district_id = g.district_id),
    'athletes', coalesce((SELECT jsonb_agg(jsonb_build_object('studentId', x.student_id, 'name', x.name, 'school', x.school, 'grade', x.grade))
      FROM eduos_athletic_association_granted(g) x), '[]'::jsonb));
END $$;

-- Deliver this district's signed roster to the overseeing association,
-- replacing the last one. Checks the caller, the game, both links, the
-- envelope's keys, and that every athlete is a slip-granted athlete on the team.
CREATE FUNCTION eduos_athletic_association_roster_deliver(p_game uuid, p_envelope jsonb, p_sha256 text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g athletic_cross_district_games; why text; own_school text; n integer;
BEGIN
  SELECT * INTO g FROM athletic_cross_district_games WHERE id = p_game AND district_id = eduos_ctx_district();
  IF g.id IS NULL OR NOT eduos_is_athletic_director(g.school_id) THEN RETURN jsonb_build_object('error', 'game_not_found'); END IF;
  why := eduos_athletic_association_send_refusal(g);
  IF why IS NOT NULL THEN RETURN jsonb_build_object('error', why); END IF;
  SELECT s.name INTO own_school FROM schools s WHERE s.id = g.school_id AND s.district_id = g.district_id;
  IF p_envelope - ARRAY['format','kind','gameRef','fromDistrictId','associationId','sentAt','school','athletes','signature'] <> '{}'::jsonb
      OR p_envelope->>'kind' IS DISTINCT FROM 'association_roster' OR p_envelope->>'gameRef' IS DISTINCT FROM g.game_ref::text
      OR p_envelope->>'fromDistrictId' IS DISTINCT FROM g.district_id::text OR p_envelope->>'associationId' IS DISTINCT FROM g.overseen_by::text
      OR p_envelope->>'school' IS DISTINCT FROM own_school OR p_envelope->'signature'->>'sha256' IS DISTINCT FROM p_sha256
      OR jsonb_typeof(p_envelope->'athletes') IS DISTINCT FROM 'array'
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_envelope->'athletes') a WHERE NOT EXISTS (SELECT 1 FROM eduos_athletic_association_granted(g) x
           WHERE x.name = a->>'name' AND x.school = a->>'school' AND x.grade IS NOT DISTINCT FROM a->>'grade')) THEN
    RETURN jsonb_build_object('error', 'message_mismatch');
  END IF;
  n := jsonb_array_length(p_envelope->'athletes');
  -- Only the latest roster is kept (UPDATE, then INSERT).
  UPDATE state_association_rosters SET school = left(own_school, 200), sent_at = now(), athletes = p_envelope->'athletes', envelope = p_envelope, sha256 = p_sha256
   WHERE game_ref = g.game_ref AND from_district_id = g.district_id;
  IF NOT FOUND THEN
    INSERT INTO state_association_rosters(association_id, game_ref, from_district_id, school, athletes, envelope, sha256)
      VALUES (g.overseen_by, g.game_ref, g.district_id, left(own_school, 200), p_envelope->'athletes', p_envelope, p_sha256);
  END IF;
  PERFORM eduos_state_association_log(g.overseen_by, 'district_user', NULL, 'roster_received', format('game=%s;athletes=%s;sha256=%s', g.game_ref, n, p_sha256));
  RETURN jsonb_build_object('sent', n);
END $$;

-- ---------------------------------------------------------------- association staff: Eligibility and admin groups
-- The association's overseen games whose day isn't over, each with the rosters
-- the districts sent. 404 for a viewer not on the association, 403 for other groups.
CREATE FUNCTION eduos_state_association_overseen_games(p_viewer uuid, p_association uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE m record; out jsonb;
BEGIN
  SELECT * INTO m FROM eduos_state_association_member(p_viewer, p_association);
  IF m.staff_id IS NULL THEN RAISE EXCEPTION 'association_not_found' USING ERRCODE = 'P0002'; END IF;
  IF m.role_group NOT IN ('eligibility','admin') THEN RAISE EXCEPTION 'eligibility_group_required' USING ERRCODE = '42501'; END IF;
  out := coalesce((SELECT jsonb_agg(jsonb_build_object('gameRef', g.game_ref, 'sport', g.sport, 'level', g.level, 'startsAt', g.starts_at,
      'hostSchool', g.host_school, 'otherSchool', g.other_school,
      'rosters', coalesce((SELECT jsonb_agg(jsonb_build_object('school', r.school, 'sentAt', r.sent_at, 'athletes', r.athletes) ORDER BY r.school, r.from_district_id)
        FROM state_association_rosters r WHERE r.association_id = g.association_id AND r.game_ref = g.game_ref), '[]'::jsonb))
      ORDER BY g.starts_at, g.game_ref)
    FROM state_association_games g WHERE g.association_id = p_association AND g.purge_after > now()), '[]'::jsonb);
  PERFORM eduos_state_association_log(p_association, 'viewer', p_viewer, 'rosters_read', 'games=' || jsonb_array_length(out));
  RETURN out;
END $$;

-- ---------------------------------------------------------------- retention (src/retention.js feature loop; a legal hold stops it)
-- Each district's rosters go once the game day is over; a game goes when no roster is left.
CREATE FUNCTION eduos_retention_feature_association_rosters(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := nullif(current_setting('app.district_id', true), '')::uuid; a int; b int;
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'app.district_id is required'; END IF;
  DELETE FROM state_association_rosters r USING state_association_games g
   WHERE r.association_id = g.association_id AND r.game_ref = g.game_ref AND r.from_district_id = d AND g.purge_after <= now();
  GET DIAGNOSTICS a = ROW_COUNT;
  DELETE FROM state_association_games g WHERE d IN (g.host_district_id, g.other_district_id) AND g.purge_after <= now()
     AND NOT EXISTS (SELECT 1 FROM state_association_rosters r WHERE r.association_id = g.association_id AND r.game_ref = g.game_ref);
  GET DIAGNOSTICS b = ROW_COUNT;
  RETURN jsonb_build_object('state_association_rosters', a, 'state_association_games', b);
END $$;

REVOKE ALL ON FUNCTION eduos_district_association_superintendent(), eduos_athletic_association_shared(uuid,uuid,uuid),
  eduos_athletic_association_send_refusal(athletic_cross_district_games), eduos_athletic_association_granted(athletic_cross_district_games),
  eduos_district_association_links(), eduos_district_association_link(uuid), eduos_district_association_unlink(uuid),
  eduos_athletic_association_oversight(uuid), eduos_athletic_association_oversee(uuid,uuid), eduos_athletic_association_roster_athletes(uuid),
  eduos_athletic_association_roster_deliver(uuid,jsonb,text), eduos_state_association_overseen_games(uuid,uuid),
  eduos_retention_feature_association_rosters(jsonb) FROM PUBLIC;
