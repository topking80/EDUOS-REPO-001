-- ATH-14 state association accounts, slice 3: the association's officials for
-- playoff games (docs/ATH-14-STATE-ASSOCIATION-ACCOUNTS-REQUIREMENTS.md, section 7b;
-- owner's answer 6: "the host school handles the officials unless it is a
-- playoff match then the state association handles it").
--
--   * The host athletic director's oversight mark says whether the game is a
--     playoff game (default false, so slice 2 callers keep working).
--   * The association keeps its own officials list (adults: name, registration
--     number, sports, certified dates; no contact details) and assigns its
--     active officials, certified on the game day, to a playoff game it
--     oversees, each with a role; it removes one with a reason. Owner-only and
--     definer-only like db/355; its Officials and admin groups act.
--   * Each change reaches both districts as one signed exchange message (kind
--     association_official: game, official's name, role, assigned or removed;
--     nothing else), stored in each district's own tenant table and read by
--     either side's athletic director, principal or superintendent.
--   * On such a game the district's own ATH-08 assignment for its contest is
--     refused (playoff_officials_by_association). Every other game: unchanged.
--   * The association's assignments go with its game (unlink, or the purge the
--     day after the game), and the districts' copies go with them.

ALTER TABLE athletic_cross_district_games ADD COLUMN playoff boolean NOT NULL DEFAULT false;
ALTER TABLE state_association_games ADD COLUMN playoff boolean NOT NULL DEFAULT false;
-- The game day in the host school's time, for the officials' certified dates.
ALTER TABLE state_association_games ADD COLUMN game_day date;
UPDATE state_association_games x SET game_day = eduos_athletic_game_day(g)
  FROM athletic_cross_district_games g WHERE g.district_id = x.host_district_id AND g.game_ref = x.game_ref;
UPDATE state_association_games SET game_day = (starts_at AT TIME ZONE 'UTC')::date WHERE game_day IS NULL;
ALTER TABLE state_association_games ALTER COLUMN game_day SET NOT NULL;

CREATE TABLE state_association_officials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  association_id uuid NOT NULL REFERENCES state_associations(id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200 AND name = btrim(name)),
  registration_ref text NOT NULL CHECK (length(registration_ref) BETWEEN 1 AND 100 AND registration_ref = btrim(registration_ref)),
  sports text[] NOT NULL CHECK (cardinality(sports) BETWEEN 1 AND 30 AND array_position(sports, NULL) IS NULL),
  certified_from date NOT NULL,
  certified_to date NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
  added_at timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz,
  retire_reason text CHECK (length(retire_reason) BETWEEN 3 AND 500),
  UNIQUE (association_id, id),
  CHECK (isfinite(certified_from) AND isfinite(certified_to) AND certified_to >= certified_from),
  CHECK ((status = 'retired') = (retired_at IS NOT NULL) AND (retired_at IS NULL) = (retire_reason IS NULL))
);

CREATE TABLE state_association_official_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  association_id uuid NOT NULL,
  game_ref uuid NOT NULL,
  official_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('referee','umpire','judge','line','other')),
  status text NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned','removed')),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  removed_reason text CHECK (length(removed_reason) BETWEEN 3 AND 500),
  FOREIGN KEY (association_id, game_ref) REFERENCES state_association_games(association_id, game_ref) ON DELETE CASCADE,
  FOREIGN KEY (association_id, official_id) REFERENCES state_association_officials(association_id, id),
  CHECK ((status = 'removed') = (removed_at IS NOT NULL) AND (removed_at IS NULL) = (removed_reason IS NULL))
);
CREATE UNIQUE INDEX state_association_official_assignments_once ON state_association_official_assignments (game_ref, official_id) WHERE status = 'assigned';

-- Each district's copy of the signed changes for its own game row.
CREATE TABLE athletic_association_officials_received (
  district_id uuid NOT NULL REFERENCES districts(id),
  assignment_ref uuid NOT NULL REFERENCES state_association_official_assignments(id) ON DELETE CASCADE,
  game_ref uuid NOT NULL,
  official_name text NOT NULL CHECK (length(official_name) BETWEEN 1 AND 200),
  role text NOT NULL CHECK (role IN ('referee','umpire','judge','line','other')),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  assigned_envelope jsonb NOT NULL,
  assigned_sha256 text NOT NULL CHECK (assigned_sha256 ~ '^[0-9a-f]{64}$' AND assigned_sha256 = assigned_envelope->'signature'->>'sha256'),
  removed_at timestamptz,
  removed_envelope jsonb,
  removed_sha256 text CHECK (removed_sha256 ~ '^[0-9a-f]{64}$' AND removed_sha256 = removed_envelope->'signature'->>'sha256'),
  PRIMARY KEY (district_id, assignment_ref),
  FOREIGN KEY (district_id, game_ref) REFERENCES athletic_cross_district_games(district_id, game_ref),
  CHECK ((removed_at IS NULL) = (removed_envelope IS NULL) AND (removed_at IS NULL) = (removed_sha256 IS NULL))
);

ALTER TABLE athletic_association_officials_received ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_association_officials_received FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON athletic_association_officials_received
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY definers_only ON athletic_association_officials_received AS RESTRICTIVE FOR ALL
  USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
SELECT eduos_close_to_chief_of_staff('athletic_association_officials_received');

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['state_association_officials','state_association_official_assignments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner())', t);
    PERFORM eduos_close_to_chief_of_staff(t::regclass);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- ATH-08: the host's own assignment
-- The calendar game (ATH-08's contest id is the school event) is the ATH-10
-- contest of a cross-district game in the caller's own district that an
-- association oversees as a playoff game. A definer, so the answer never
-- depends on what the caller's row policies show.
CREATE FUNCTION eduos_official_contest_playoff(p_event uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM athletic_cross_district_games g JOIN athletic_contests k ON k.id = g.contest_id AND k.district_id = g.district_id
    WHERE g.district_id = eduos_ctx_district() AND k.event_id = p_event AND g.overseen_by IS NOT NULL AND g.playoff)
$$;

-- db/299's guard, unchanged but for the playoff check after the BEFORE branch
-- (an assignment's request and its approval; a withdrawal still goes through).
CREATE OR REPLACE FUNCTION eduos_athletic_official_assignment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  issue text;
BEGIN
  IF TG_WHEN = 'BEFORE' THEN
    IF ROW(NEW.id, NEW.district_id, NEW.school_id, NEW.contest_id, NEW.official_id, NEW.role, NEW.requested_by, NEW.requested_at)
       IS DISTINCT FROM
       ROW(OLD.id, OLD.district_id, OLD.school_id, OLD.contest_id, OLD.official_id, OLD.role, OLD.requested_by, OLD.requested_at) THEN
      RAISE EXCEPTION 'assignment request is immutable' USING ERRCODE = '23514', CONSTRAINT = 'official_assignment_immutable';
    END IF;
    IF OLD.status = 'requested' AND NEW.status = 'approved' THEN
      NEW.approved_at := now();
    ELSIF OLD.status IN ('requested','approved') AND NEW.status = 'withdrawn' THEN
      IF ROW(NEW.approved_by, NEW.approved_at) IS DISTINCT FROM ROW(OLD.approved_by, OLD.approved_at) THEN
        RAISE EXCEPTION 'assignment approval is immutable' USING ERRCODE = '23514', CONSTRAINT = 'official_approval_immutable';
      END IF;
      NEW.withdrawn_at := now();
    ELSE
      RAISE EXCEPTION 'invalid assignment transition' USING ERRCODE = '23514', CONSTRAINT = 'invalid_official_assignment_transition';
    END IF;
    RETURN NEW;
  END IF;

  -- ATH-14 slice 3: on a playoff game a state association oversees, the association assigns the officials.
  IF eduos_official_contest_playoff(NEW.contest_id) THEN
    RAISE EXCEPTION 'playoff officials are assigned by the state association' USING ERRCODE = '23514', CONSTRAINT = 'playoff_officials_by_association';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM eduos_official_contest(NEW.contest_id)) THEN
      RAISE EXCEPTION 'contest not found' USING ERRCODE = '23514', CONSTRAINT = 'official_contest_not_found';
    END IF;
    RETURN NEW;
  END IF;

  IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
    RAISE EXCEPTION 'official approval requires read committed isolation' USING ERRCODE = '25000';
  END IF;
  -- A registration or staff link can span multiple credential rows.
  PERFORM pg_advisory_xact_lock(hashtextextended('official-approval:' || NEW.district_id, 0));
  PERFORM 1 FROM athletic_officials WHERE id = NEW.official_id FOR SHARE;
  -- The new row version makes concurrent repeatable-read schedule edits retry.
  UPDATE school_events SET starts_at = starts_at WHERE id = NEW.contest_id AND district_id = NEW.district_id;
  issue := eduos_official_approval_error(NEW.id);
  IF issue = 'official_assignment_overlap' THEN
    RAISE EXCEPTION 'official assignment overlaps' USING ERRCODE = '23P01', CONSTRAINT = issue;
  ELSIF issue IS NOT NULL THEN
    RAISE EXCEPTION 'invalid official approval' USING ERRCODE = '23514', CONSTRAINT = issue;
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------- athletics: the playoff mark
CREATE OR REPLACE FUNCTION eduos_athletic_association_oversight(p_game uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g athletic_cross_district_games;
BEGIN
  SELECT * INTO g FROM athletic_cross_district_games WHERE id = p_game AND district_id = eduos_ctx_district();
  IF g.id IS NULL OR NOT eduos_is_athletic_director(g.school_id) THEN RETURN jsonb_build_object('error', 'game_not_found'); END IF;
  RETURN jsonb_build_object(
    'overseenBy', (SELECT jsonb_build_object('associationId', a.id, 'name', a.name, 'shortName', a.short_name) FROM state_associations a WHERE a.id = g.overseen_by),
    'playoff', g.overseen_by IS NOT NULL AND g.playoff,
    'choices', coalesce((SELECT jsonb_agg(jsonb_build_object('associationId', a.id, 'name', a.name, 'shortName', a.short_name) ORDER BY a.state, a.name, a.id)
      FROM state_associations a WHERE eduos_athletic_association_shared(a.id, g.district_id, g.other_district_id)), '[]'::jsonb));
END $$;

-- db/357's mark, now with the playoff flag. Marking again with the same
-- association and flag changes nothing; another flag is already_overseen.
DROP FUNCTION eduos_athletic_association_oversee(uuid, uuid);
CREATE FUNCTION eduos_athletic_association_oversee(p_game uuid, p_association uuid, p_playoff boolean) RETURNS jsonb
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
  IF g.overseen_by IS NOT NULL AND (g.overseen_by <> p_association OR g.playoff <> p_playoff) THEN RETURN jsonb_build_object('error', 'already_overseen'); END IF;
  IF g.overseen_by IS NULL THEN
    SELECT a.title, r.level INTO v_sport, v_level FROM athletic_team_registrations r JOIN school_activities a ON a.id = r.activity_id AND a.district_id = r.district_id
     WHERE r.id = g.registration_id AND r.district_id = g.district_id;
    SELECT s.name INTO v_host FROM schools s WHERE s.id = g.school_id AND s.district_id = g.district_id;
    UPDATE athletic_cross_district_games SET overseen_by = p_association, playoff = p_playoff WHERE id IN (g.id, t.id);
    INSERT INTO state_association_games(game_ref, association_id, host_district_id, other_district_id, sport, level, starts_at, host_school, other_school,
        purge_after, playoff, game_day)
      VALUES (g.game_ref, p_association, g.district_id, g.other_district_id, v_sport, v_level, g.proposed_starts_at, left(v_host, 200), g.other_school_name,
        until, p_playoff, eduos_athletic_game_day(g));
    PERFORM eduos_state_association_log(p_association, 'district_user', NULL, 'game_overseen', format('game=%s;playoff=%s', g.game_ref, p_playoff));
  END IF;
  RETURN jsonb_build_object('overseenBy', (SELECT jsonb_build_object('associationId', a.id, 'name', a.name, 'shortName', a.short_name)
    FROM state_associations a WHERE a.id = p_association), 'playoff', p_playoff);
END $$;

-- Either side's athletic director, its school's principal or the district's
-- superintendent reads the officials the association assigned to the game.
CREATE FUNCTION eduos_athletic_association_officials(p_game uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g athletic_cross_district_games;
BEGIN
  SELECT * INTO g FROM athletic_cross_district_games WHERE id = p_game AND district_id = eduos_ctx_district();
  IF g.id IS NULL OR NOT ((coalesce(eduos_ctx_role(), '') = 'superintendent' AND eduos_ctx_school() IS NULL)
      OR (coalesce(eduos_ctx_role(), '') = 'principal' AND g.school_id = eduos_ctx_school()) OR eduos_is_athletic_director(g.school_id)) THEN
    RETURN jsonb_build_object('error', 'game_not_found');
  END IF;
  RETURN jsonb_build_object('officials', coalesce((SELECT jsonb_agg(jsonb_build_object('name', r.official_name, 'role', r.role, 'assignedAt', r.assigned_at)
      ORDER BY r.assigned_at, r.assignment_ref)
    FROM athletic_association_officials_received r
   WHERE r.district_id = g.district_id AND r.game_ref = g.game_ref AND r.removed_at IS NULL AND g.overseen_by IS NOT NULL), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------- association staff: Officials and admin groups
-- 404 for a viewer who isn't on the association (or it isn't active), 403 for other groups.
CREATE FUNCTION eduos_state_association_require_officials(p_viewer uuid, p_association uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE m record;
BEGIN
  SELECT * INTO m FROM eduos_state_association_member(p_viewer, p_association);
  IF m.staff_id IS NULL THEN RAISE EXCEPTION 'association_not_found' USING ERRCODE = 'P0002'; END IF;
  IF m.role_group NOT IN ('officials','admin') THEN RAISE EXCEPTION 'officials_group_required' USING ERRCODE = '42501'; END IF;
END $$;

-- The signed association_official message carries exactly the change and nothing else.
CREATE FUNCTION eduos_state_association_official_message_ok(p_envelope jsonb, p_association uuid, p_game uuid, p_name text, p_role text, p_change text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT p_envelope - ARRAY['format','kind','gameRef','associationId','sentAt','officialName','role','change','signature'] = '{}'::jsonb
     AND p_envelope->>'format' IS NOT DISTINCT FROM 'eduos-athletic-challenge-1' AND p_envelope->>'kind' IS NOT DISTINCT FROM 'association_official'
     AND p_envelope->>'gameRef' IS NOT DISTINCT FROM p_game::text AND p_envelope->>'associationId' IS NOT DISTINCT FROM p_association::text
     AND p_envelope->>'officialName' IS NOT DISTINCT FROM p_name AND p_envelope->>'role' IS NOT DISTINCT FROM p_role
     AND p_envelope->>'change' IS NOT DISTINCT FROM p_change AND coalesce(p_envelope->'signature'->>'sha256', '') ~ '^[0-9a-f]{64}$'
$$;

CREATE FUNCTION eduos_state_association_officials(p_viewer uuid, p_association uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM eduos_state_association_require_officials(p_viewer, p_association);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'registrationRef', o.registration_ref, 'sports', to_jsonb(o.sports),
      'certifiedFrom', o.certified_from, 'certifiedTo', o.certified_to, 'status', o.status) ORDER BY o.status, o.name, o.id)
    FROM state_association_officials o WHERE o.association_id = p_association), '[]'::jsonb);
END $$;

CREATE FUNCTION eduos_state_association_official_add(p_viewer uuid, p_association uuid, p_name text, p_ref text, p_sports text[], p_from date, p_to date) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE oid uuid;
BEGIN
  PERFORM eduos_state_association_require_officials(p_viewer, p_association);
  INSERT INTO state_association_officials(association_id, name, registration_ref, sports, certified_from, certified_to)
    VALUES (p_association, p_name, p_ref, p_sports, p_from, p_to) RETURNING id INTO oid;
  PERFORM eduos_state_association_log(p_association, 'viewer', p_viewer, 'official_added', 'official=' || oid);
  RETURN oid;
END $$;

-- Retiring keeps the official's past and current assignments.
CREATE FUNCTION eduos_state_association_official_retire(p_viewer uuid, p_association uuid, p_official uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE st text;
BEGIN
  PERFORM eduos_state_association_require_officials(p_viewer, p_association);
  SELECT status INTO st FROM state_association_officials WHERE id = p_official AND association_id = p_association FOR UPDATE;
  IF st IS NULL THEN RAISE EXCEPTION 'official_not_found' USING ERRCODE = 'P0002'; END IF;
  IF st <> 'active' THEN RAISE EXCEPTION 'already_retired' USING ERRCODE = 'P0001'; END IF;
  UPDATE state_association_officials SET status = 'retired', retired_at = now(), retire_reason = p_reason WHERE id = p_official;
  PERFORM eduos_state_association_log(p_association, 'viewer', p_viewer, 'official_retired', 'official=' || p_official);
END $$;

-- The playoff games the association oversees whose day isn't over, with their current assignments.
CREATE FUNCTION eduos_state_association_playoff_games(p_viewer uuid, p_association uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM eduos_state_association_require_officials(p_viewer, p_association);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('gameRef', g.game_ref, 'sport', g.sport, 'level', g.level, 'startsAt', g.starts_at,
      'hostSchool', g.host_school, 'otherSchool', g.other_school,
      'assignments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'officialId', o.id, 'name', o.name, 'role', x.role) ORDER BY x.assigned_at, x.id)
        FROM state_association_official_assignments x JOIN state_association_officials o ON o.id = x.official_id
       WHERE x.association_id = g.association_id AND x.game_ref = g.game_ref AND x.status = 'assigned'), '[]'::jsonb))
      ORDER BY g.starts_at, g.game_ref)
    FROM state_association_games g WHERE g.association_id = p_association AND g.playoff AND g.purge_after > now()), '[]'::jsonb);
END $$;

-- Assign an active official certified on the game day, and deliver the signed
-- change to both districts' own tables. Never reads a district table.
CREATE FUNCTION eduos_state_association_official_assign(p_viewer uuid, p_association uuid, p_game uuid, p_official uuid, p_role text, p_envelope jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g state_association_games; o state_association_officials; aid uuid;
BEGIN
  PERFORM eduos_state_association_require_officials(p_viewer, p_association);
  SELECT * INTO g FROM state_association_games WHERE game_ref = p_game AND association_id = p_association AND purge_after > now() FOR UPDATE;
  IF g.game_ref IS NULL THEN RAISE EXCEPTION 'game_not_found' USING ERRCODE = 'P0002'; END IF;
  IF NOT g.playoff THEN RAISE EXCEPTION 'not_playoff' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO o FROM state_association_officials WHERE id = p_official AND association_id = p_association;
  IF o.id IS NULL THEN RAISE EXCEPTION 'official_not_found' USING ERRCODE = 'P0002'; END IF;
  IF o.status <> 'active' OR g.game_day NOT BETWEEN o.certified_from AND o.certified_to THEN
    RAISE EXCEPTION 'official_not_certified' USING ERRCODE = 'P0001';
  END IF;
  IF NOT eduos_state_association_official_message_ok(p_envelope, p_association, p_game, o.name, p_role, 'assigned') THEN
    RAISE EXCEPTION 'message_mismatch' USING ERRCODE = 'P0001';
  END IF;
  BEGIN
    INSERT INTO state_association_official_assignments(association_id, game_ref, official_id, role) VALUES (p_association, p_game, p_official, p_role) RETURNING id INTO aid;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'already_assigned' USING ERRCODE = 'P0001';
  END;
  INSERT INTO athletic_association_officials_received(district_id, assignment_ref, game_ref, official_name, role, assigned_envelope, assigned_sha256)
    SELECT d, aid, p_game, o.name, p_role, p_envelope, p_envelope->'signature'->>'sha256' FROM unnest(ARRAY[g.host_district_id, g.other_district_id]) d;
  PERFORM eduos_state_association_log(p_association, 'viewer', p_viewer, 'official_assigned',
    format('game=%s;official=%s;role=%s;sha256=%s', p_game, p_official, p_role, p_envelope->'signature'->>'sha256'));
  RETURN aid;
END $$;

-- Remove an assignment with a reason; the signed change reaches both districts.
CREATE FUNCTION eduos_state_association_official_unassign(p_viewer uuid, p_association uuid, p_game uuid, p_assignment uuid, p_reason text, p_envelope jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE x state_association_official_assignments; v_name text;
BEGIN
  PERFORM eduos_state_association_require_officials(p_viewer, p_association);
  SELECT a.* INTO x FROM state_association_official_assignments a JOIN state_association_games g ON g.association_id = a.association_id AND g.game_ref = a.game_ref
   WHERE a.id = p_assignment AND a.association_id = p_association AND a.game_ref = p_game AND a.status = 'assigned' AND g.purge_after > now() FOR UPDATE OF a;
  IF x.id IS NULL THEN RAISE EXCEPTION 'assignment_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT name INTO v_name FROM state_association_officials WHERE id = x.official_id;
  IF NOT eduos_state_association_official_message_ok(p_envelope, p_association, p_game, v_name, x.role, 'removed') THEN
    RAISE EXCEPTION 'message_mismatch' USING ERRCODE = 'P0001';
  END IF;
  UPDATE state_association_official_assignments SET status = 'removed', removed_at = now(), removed_reason = p_reason WHERE id = x.id;
  UPDATE athletic_association_officials_received SET removed_at = now(), removed_envelope = p_envelope, removed_sha256 = p_envelope->'signature'->>'sha256'
   WHERE assignment_ref = x.id AND removed_at IS NULL;
  PERFORM eduos_state_association_log(p_association, 'viewer', p_viewer, 'official_removed',
    format('game=%s;assignment=%s;sha256=%s', p_game, x.id, p_envelope->'signature'->>'sha256'));
END $$;

REVOKE ALL ON FUNCTION eduos_official_contest_playoff(uuid), eduos_athletic_association_oversee(uuid,uuid,boolean), eduos_athletic_association_officials(uuid),
  eduos_state_association_require_officials(uuid,uuid), eduos_state_association_official_message_ok(jsonb,uuid,uuid,text,text,text),
  eduos_state_association_officials(uuid,uuid), eduos_state_association_official_add(uuid,uuid,text,text,text[],date,date),
  eduos_state_association_official_retire(uuid,uuid,uuid,text), eduos_state_association_playoff_games(uuid,uuid),
  eduos_state_association_official_assign(uuid,uuid,uuid,uuid,text,jsonb), eduos_state_association_official_unassign(uuid,uuid,uuid,uuid,text,jsonb) FROM PUBLIC;
