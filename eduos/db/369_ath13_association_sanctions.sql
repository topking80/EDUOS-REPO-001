-- ATH-13 sanctions and appeals, slice 1: the member list and sanctions
-- (docs/ATH-13-SANCTIONS-APPEALS-REQUIREMENTS.md; the owner chose every
-- suggested default on 22 December 2026).
--
--   * Member list: a linked district's superintendent names the ATH-03
--     association_ref the association uses and sends a signed
--     association_members message: each member school (its id and name), the
--     sports in its active membership and its approved ATH-09 teams (sport,
--     level, season dates). Names only: no coach and no student. The
--     association keeps the latest list; unlinking deletes it at once.
--   * Sanctions: the association's athletics or admin group issues, amends,
--     rescinds and closes a sanction against a school, team or coach on the
--     member list of a district that links to it, and marks a fine paid or
--     waived. A fine is a record only: no money moves. Reason is a fixed code
--     and a summary; no field anywhere names a student. Every version and
--     every change is kept, append-only.
--   * Each change reaches the target's district as one signed
--     association_sanction message in the same transaction, kept in the
--     district's own tables (forced RLS, tenant_isolation, definer-only,
--     chief-of-staff closure). The copies never cascade from the association's
--     rows. After the district unlinks, changes stop reaching it.
--   * The district reads: the superintendent every sanction; the sanctioned
--     school's principal and athletic director that school's; a coach only a
--     suspension that names them on a team they coach.
--   * A forfeit changes a game result only through ATH-10: the school files a
--     correction carrying the sanction's reference
--     (athletic_contest_results.sanction_ref), checked below; the
--     superintendent verifies it as before.
--   * Record only: nothing here changes eligibility, rosters, entries or a
--     coach's access. Association tables are owner-only and definer-only like
--     db/355; no association function reads a district table except to write
--     its own delivered copy.
--   * No automatic deletion yet (owner's answer 6): neither the association's
--     record nor the districts' copies are purged in slice 1. Appeals are slice 2.

ALTER TABLE district_association_links
  ADD COLUMN members_ref text CHECK (members_ref ~ '^[a-z0-9][a-z0-9-]{1,79}$'),
  ADD COLUMN members_sent_at timestamptz;

-- The latest member list each linked district sent.
CREATE TABLE state_association_members (
  association_id uuid NOT NULL REFERENCES state_associations(id),
  district_id uuid NOT NULL REFERENCES districts(id),
  association_ref text NOT NULL CHECK (association_ref ~ '^[a-z0-9][a-z0-9-]{1,79}$'),
  schools jsonb NOT NULL,
  envelope jsonb NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$' AND sha256 = envelope->'signature'->>'sha256'),
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (association_id, district_id),
  -- Schools {schoolRef, name, sports, teams}; teams {teamRef, sport, level, from, to}: nothing else can be stored.
  CONSTRAINT association_members_names_only CHECK (jsonb_typeof(schools) = 'array' AND jsonb_array_length(schools) <= 500
    AND NOT jsonb_path_exists(schools, 'lax $[*].keyvalue() ? (@.key != "schoolRef" && @.key != "name" && @.key != "sports" && @.key != "teams")')
    AND NOT jsonb_path_exists(schools, 'lax $[*].teams[*].keyvalue() ? (@.key != "teamRef" && @.key != "sport" && @.key != "level" && @.key != "from" && @.key != "to")')
    AND schools = envelope->'schools')
);

CREATE TABLE state_association_sanctions (
  id uuid PRIMARY KEY,
  association_id uuid NOT NULL REFERENCES state_associations(id),
  district_id uuid NOT NULL REFERENCES districts(id),
  target_kind text NOT NULL CHECK (target_kind IN ('school','team','coach')),
  school_ref uuid NOT NULL,
  school_name text NOT NULL CHECK (length(school_name) BETWEEN 1 AND 200),
  team_ref uuid,
  team_sport text CHECK (length(team_sport) BETWEEN 1 AND 160),
  team_level text CHECK (team_level IN ('varsity','junior_varsity','freshman','middle_school')),
  team_from date,
  team_to date,
  -- An adult coach, as the association names them. Never a student.
  coach_name text CHECK (length(coach_name) BETWEEN 1 AND 160 AND coach_name = btrim(coach_name)),
  kind text NOT NULL CHECK (kind IN ('warning','fine','probation','forfeit','postseason_ban','coach_suspension')),
  status text NOT NULL DEFAULT 'in_force' CHECK (status IN ('in_force','rescinded','closed')),
  version integer NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 1000),
  fine_status text CHECK (fine_status IN ('unpaid','paid','waived')),
  issued_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (association_id, id),
  CHECK ((target_kind = 'school') = (team_ref IS NULL)),
  CHECK (num_nonnulls(team_ref, team_sport, team_level, team_from, team_to) IN (0, 5)),
  CHECK ((target_kind = 'coach') = (coach_name IS NOT NULL)),
  CHECK ((target_kind = 'coach') = (kind = 'coach_suspension')),
  CHECK (kind NOT IN ('forfeit','postseason_ban') OR target_kind = 'team'),
  CHECK ((kind = 'fine') = (fine_status IS NOT NULL))
);
CREATE INDEX state_association_sanctions_association ON state_association_sanctions (association_id, issued_at);

-- Each version's terms. A new version only by amendment; none is changed.
CREATE TABLE state_association_sanction_versions (
  association_id uuid NOT NULL,
  sanction_id uuid NOT NULL,
  version integer NOT NULL,
  reason_code text NOT NULL CHECK (reason_code IN ('ineligible_participant','conduct','rule_violation','administrative','other')),
  summary text NOT NULL CHECK (length(summary) BETWEEN 3 AND 500 AND summary = btrim(summary)),
  starts_on date CHECK (isfinite(starts_on)),
  ends_on date CHECK (isfinite(ends_on)),
  games smallint CHECK (games BETWEEN 1 AND 100),
  fine_amount_cents integer CHECK (fine_amount_cents BETWEEN 1 AND 100000000),
  fine_due_on date CHECK (isfinite(fine_due_on)),
  game_on date CHECK (isfinite(game_on)),
  game_opponent text CHECK (length(game_opponent) BETWEEN 1 AND 200 AND game_opponent = btrim(game_opponent)),
  game_ref uuid,
  appeal_by date NOT NULL CHECK (isfinite(appeal_by)),
  issued_by uuid NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sanction_id, version),
  FOREIGN KEY (association_id, sanction_id) REFERENCES state_association_sanctions(association_id, id),
  FOREIGN KEY (association_id, issued_by) REFERENCES state_association_staff(association_id, id),
  CHECK (starts_on IS NULL OR ends_on IS NULL OR ends_on >= starts_on)
);

CREATE TABLE state_association_sanction_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  association_id uuid NOT NULL,
  sanction_id uuid NOT NULL,
  version integer NOT NULL,
  change text NOT NULL CHECK (change IN ('issued','amended','rescinded','closed','fine_paid','fine_waived')),
  note text CHECK (length(note) BETWEEN 3 AND 500),
  by_staff uuid NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  delivered boolean NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (association_id, sanction_id) REFERENCES state_association_sanctions(association_id, id),
  FOREIGN KEY (sanction_id, version) REFERENCES state_association_sanction_versions(sanction_id, version),
  FOREIGN KEY (association_id, by_staff) REFERENCES state_association_staff(association_id, id),
  CHECK ((change = 'issued') = (note IS NULL))
);
CREATE INDEX state_association_sanction_events_sanction ON state_association_sanction_events (sanction_id, id);

-- The district's copy: the current state (the latest signed message) and every message received.
CREATE TABLE athletic_sanctions_received (
  district_id uuid NOT NULL REFERENCES districts(id),
  sanction_ref uuid NOT NULL,
  association_id uuid NOT NULL REFERENCES state_associations(id),
  school_id uuid NOT NULL,
  team_registration_id uuid REFERENCES athletic_team_registrations(id),
  coach_name text CHECK (length(coach_name) BETWEEN 1 AND 160),
  kind text NOT NULL CHECK (kind IN ('warning','fine','probation','forfeit','postseason_ban','coach_suspension')),
  status text NOT NULL CHECK (status IN ('in_force','rescinded','closed')),
  version integer NOT NULL CHECK (version BETWEEN 1 AND 1000),
  latest jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (district_id, sanction_ref),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK (latest->>'sanctionRef' = sanction_ref::text AND latest->>'toDistrictId' = district_id::text)
);
CREATE INDEX athletic_sanctions_received_school ON athletic_sanctions_received (district_id, school_id);

CREATE TABLE athletic_sanction_messages_received (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  district_id uuid NOT NULL,
  sanction_ref uuid NOT NULL,
  version integer NOT NULL,
  change text NOT NULL CHECK (change IN ('issued','amended','rescinded','closed','fine_paid','fine_waived')),
  envelope jsonb NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$' AND sha256 = envelope->'signature'->>'sha256'),
  received_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (district_id, sanction_ref) REFERENCES athletic_sanctions_received(district_id, sanction_ref),
  -- The signed association_sanction message carries only these keys: none holds a student.
  CONSTRAINT sanction_message_known_keys CHECK (envelope - ARRAY['format','kind','sanctionRef','associationId','associationName','toDistrictId',
    'version','change','note','sentAt','targetKind','schoolRef','schoolName','teamRef','teamSport','teamLevel','teamFrom','teamTo','coachName',
    'sanctionKind','reasonCode','summary','startsOn','endsOn','games','fineAmountCents','fineDueOn','fineStatus','gameOn','gameOpponent','gameRef',
    'appealBy','signature'] = '{}'::jsonb)
);
CREATE INDEX athletic_sanction_messages_received_sanction ON athletic_sanction_messages_received (district_id, sanction_ref, id);

-- A forfeit changes a result only through an ATH-10 correction that names the sanction.
ALTER TABLE athletic_contest_results ADD COLUMN sanction_ref uuid,
  ADD CONSTRAINT contest_result_sanction_correction CHECK (sanction_ref IS NULL OR supersedes_id IS NOT NULL);

-- Owner-only, like db/355.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['state_association_members','state_association_sanctions','state_association_sanction_versions','state_association_sanction_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner())', t);
    PERFORM eduos_close_to_chief_of_staff(t::regclass);
  END LOOP;
  -- District copies: the signed-in district's own rows, reached only through the definers.
  FOREACH t IN ARRAY ARRAY['athletic_sanctions_received','athletic_sanction_messages_received'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
      WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district())', t);
    EXECUTE format('CREATE POLICY definers_only ON %I AS RESTRICTIVE FOR ALL USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner())', t);
    PERFORM eduos_close_to_chief_of_staff(t::regclass);
  END LOOP;
END $$;

-- Versions, events and received messages are history: nobody rewrites them.
CREATE FUNCTION eduos_athletic_sanction_history_fixed() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN RAISE EXCEPTION 'sanction history is append-only' USING ERRCODE = '42501'; END $$;
CREATE TRIGGER state_association_sanction_versions_fixed BEFORE UPDATE OR DELETE ON state_association_sanction_versions
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_sanction_history_fixed();
CREATE TRIGGER state_association_sanction_events_fixed BEFORE UPDATE OR DELETE ON state_association_sanction_events
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_sanction_history_fixed();
CREATE TRIGGER athletic_sanction_messages_received_fixed BEFORE UPDATE OR DELETE ON athletic_sanction_messages_received
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_sanction_history_fixed();

-- ---------------------------------------------------------------- district: the superintendent's member list
-- The district's member schools for an association_ref: active memberships, their sports, and approved teams.
CREATE FUNCTION eduos_district_association_member_schools(p_district uuid, p_ref text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(x.school ORDER BY x.name, x.id), '[]'::jsonb) FROM (
    SELECT s.id, s.name, jsonb_build_object('schoolRef', s.id, 'name', s.name,
      'sports', (SELECT coalesce(jsonb_agg(q.title ORDER BY q.title), '[]'::jsonb) FROM (SELECT DISTINCT a.title FROM school_association_memberships m
          JOIN school_activities a ON a.district_id = m.district_id AND a.school_id = m.school_id AND a.id::text = ANY(m.activity_scope)
         WHERE m.district_id = p_district AND m.school_id = s.id AND m.association_ref = p_ref AND m.status = 'active' AND m.effective_to >= current_date) q),
      'teams', (SELECT coalesce(jsonb_agg(jsonb_build_object('teamRef', r.id, 'sport', a.title, 'level', r.level, 'from', r.effective_from, 'to', r.effective_to)
          ORDER BY a.title, r.level, r.effective_from, r.id), '[]'::jsonb)
        FROM athletic_team_registrations r JOIN school_activities a ON a.id = r.activity_id AND a.district_id = r.district_id
        JOIN school_association_memberships m ON m.id = r.membership_id AND m.district_id = r.district_id AND m.status = 'active'
       WHERE r.district_id = p_district AND r.school_id = s.id AND r.association_ref = p_ref AND r.status = 'approved' AND r.effective_to >= current_date)) AS school
    FROM schools s
   WHERE s.district_id = p_district AND EXISTS (SELECT 1 FROM school_association_memberships m WHERE m.district_id = p_district AND m.school_id = s.id
       AND m.association_ref = p_ref AND m.status = 'active' AND m.effective_to >= current_date)) x
$$;

-- What the superintendent's member list would say, for the server to sign.
CREATE FUNCTION eduos_district_association_members_preview(p_association uuid, p_ref text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT eduos_district_association_superintendent() THEN RAISE EXCEPTION 'district_superintendent_only' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM district_association_links l JOIN state_associations a ON a.id = l.association_id AND a.status = 'active'
      WHERE l.district_id = eduos_ctx_district() AND l.association_id = p_association) THEN
    RAISE EXCEPTION 'link_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('schools', eduos_district_association_member_schools(eduos_ctx_district(), p_ref));
END $$;

-- Deliver the signed member list, replacing the last one. The schools must be
-- exactly what this district would send now.
CREATE FUNCTION eduos_district_association_members_send(p_association uuid, p_ref text, p_envelope jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE me uuid := eduos_ctx_district(); v_schools jsonb; n_teams integer;
BEGIN
  IF NOT eduos_district_association_superintendent() THEN RAISE EXCEPTION 'district_superintendent_only' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM district_association_links l JOIN state_associations a ON a.id = l.association_id AND a.status = 'active'
    WHERE l.district_id = me AND l.association_id = p_association FOR UPDATE OF l;
  IF NOT FOUND THEN RAISE EXCEPTION 'link_not_found' USING ERRCODE = 'P0002'; END IF;
  v_schools := eduos_district_association_member_schools(me, p_ref);
  IF NOT coalesce(p_envelope - ARRAY['format','kind','associationId','fromDistrictId','sentAt','associationRef','schools','signature'] = '{}'::jsonb
      AND p_envelope->>'format' = 'eduos-athletic-challenge-1' AND p_envelope->>'kind' = 'association_members'
      AND p_envelope->>'associationId' = p_association::text AND p_envelope->>'fromDistrictId' = me::text
      AND p_envelope->>'associationRef' = p_ref AND p_envelope->'schools' = v_schools
      AND p_envelope->'signature'->>'sha256' ~ '^[0-9a-f]{64}$', false) THEN
    RAISE EXCEPTION 'message_mismatch' USING ERRCODE = 'P0001';
  END IF;
  UPDATE state_association_members SET association_ref = p_ref, schools = v_schools, envelope = p_envelope, sha256 = p_envelope->'signature'->>'sha256', sent_at = now()
   WHERE association_id = p_association AND district_id = me;
  IF NOT FOUND THEN
    INSERT INTO state_association_members(association_id, district_id, association_ref, schools, envelope, sha256)
      VALUES (p_association, me, p_ref, v_schools, p_envelope, p_envelope->'signature'->>'sha256');
  END IF;
  UPDATE district_association_links SET members_ref = p_ref, members_sent_at = now() WHERE district_id = me AND association_id = p_association;
  SELECT coalesce(sum(jsonb_array_length(x->'teams')), 0)::integer INTO n_teams FROM jsonb_array_elements(v_schools) x;
  PERFORM eduos_state_association_log(p_association, 'district_user', NULL, 'members_received',
    format('schools=%s;teams=%s;sha256=%s', jsonb_array_length(v_schools), n_teams, p_envelope->'signature'->>'sha256'));
  RETURN jsonb_build_object('schools', jsonb_array_length(v_schools), 'teams', n_teams);
END $$;

-- db/357's links, now with the member list's association_ref and when it was last sent.
DROP FUNCTION eduos_district_association_links();
CREATE FUNCTION eduos_district_association_links()
RETURNS TABLE(association_id uuid, name text, short_name text, state text, linked_at timestamptz, members_ref text, members_sent_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT eduos_district_association_superintendent() THEN RAISE EXCEPTION 'district_superintendent_only' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT a.id, a.name, a.short_name, a.state, l.linked_at, l.members_ref, l.members_sent_at
    FROM district_association_links l JOIN state_associations a ON a.id = l.association_id
   WHERE l.district_id = eduos_ctx_district() ORDER BY a.state, a.name, a.id;
END $$;

-- db/357's unlink, now also deleting the association's copy of this district's
-- member list (so no new sanction or change reaches the district).
CREATE OR REPLACE FUNCTION eduos_district_association_unlink(p_association uuid) RETURNS integer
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
  DELETE FROM state_association_members WHERE association_id = p_association AND district_id = me;
  PERFORM eduos_state_association_log(p_association, 'district_user', NULL, 'district_unlinked', 'rosters_removed=' || n);
  RETURN n;
END $$;

-- ---------------------------------------------------------------- the one coach a suspension names
-- The team's active coach whose name matches the suspension, only when exactly
-- one does. Two coaches with the same name on the team match neither, so
-- neither reads the other's suspension; the superintendent still reads it.
-- shortcut: matched by name on the team's active coaching staff; upgrade to a
-- district-confirmed user when slice 2 lets the district act on a notice.
CREATE FUNCTION eduos_athletic_sanction_coach(p_district uuid, p_team uuid, p_name text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN count(DISTINCT st.user_id) = 1 THEN min(st.user_id::text)::uuid END
    FROM athletic_team_registrations t JOIN activity_staff st ON st.district_id = t.district_id AND st.activity_id = t.activity_id
    JOIN users u ON u.id = st.user_id
   WHERE t.id = p_team AND t.district_id = p_district AND st.staff_role = 'coach' AND st.ended_at IS NULL
     AND lower(btrim(u.display_name)) = lower(btrim(p_name))
$$;

-- ---------------------------------------------------------------- district: reading the notices
-- The superintendent reads every sanction in the district; the sanctioned
-- school's principal and athletic director that school's; a coach only a
-- suspension naming them on a team they coach at this school, when exactly one
-- coach on that team has the name (eduos_athletic_sanction_coach).
CREATE FUNCTION eduos_athletic_association_notices() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); r text := coalesce(eduos_ctx_role(), ''); sch uuid := eduos_ctx_school(); supt boolean; lead boolean;
BEGIN
  supt := eduos_district_association_superintendent();
  lead := sch IS NOT NULL AND (r = 'principal' OR eduos_is_athletic_director(sch));
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('sanctionRef', x.sanction_ref, 'associationId', x.association_id,
      'associationName', x.latest->>'associationName', 'status', x.status, 'version', x.version, 'kind', x.kind,
      'targetKind', x.latest->>'targetKind', 'schoolName', x.latest->>'schoolName', 'teamSport', x.latest->'teamSport', 'teamLevel', x.latest->'teamLevel',
      'coachName', x.latest->'coachName', 'reasonCode', x.latest->>'reasonCode', 'summary', x.latest->>'summary',
      'startsOn', x.latest->'startsOn', 'endsOn', x.latest->'endsOn', 'games', x.latest->'games',
      'fineAmountCents', x.latest->'fineAmountCents', 'fineDueOn', x.latest->'fineDueOn', 'fineStatus', x.latest->'fineStatus',
      'gameOn', x.latest->'gameOn', 'gameOpponent', x.latest->'gameOpponent', 'appealBy', x.latest->>'appealBy',
      'receivedAt', x.received_at, 'updatedAt', x.updated_at,
      'history', (SELECT jsonb_agg(jsonb_build_object('version', h.version, 'change', h.change, 'note', h.envelope->'note', 'receivedAt', h.received_at) ORDER BY h.id)
        FROM athletic_sanction_messages_received h WHERE h.district_id = x.district_id AND h.sanction_ref = x.sanction_ref),
      'resultCorrection', (SELECT jsonb_build_object('status', c.status, 'outcome', c.outcome, 'reportedAt', c.reported_at)
        FROM athletic_contest_results c WHERE c.district_id = x.district_id AND c.sanction_ref = x.sanction_ref AND c.status <> 'superseded'
        ORDER BY c.reported_at DESC LIMIT 1))
      ORDER BY x.received_at DESC, x.sanction_ref)
    FROM athletic_sanctions_received x
   WHERE x.district_id = d AND (supt OR (lead AND x.school_id = sch)
      OR (x.kind = 'coach_suspension' AND r IN ('teacher','coach') AND x.school_id = sch
        AND eduos_athletic_sanction_coach(d, x.team_registration_id, x.coach_name) = eduos_ctx_user()))), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------- ATH-10: a forfeit correction names its sanction
-- The sanction must be an in-force forfeit this district received; the
-- contest must be the sanctioned team's game on that day (the overseen game
-- when the sanction names one); the outcome must be that team's forfeit.
CREATE FUNCTION eduos_athletic_contest_result_sanction_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s athletic_sanctions_received; c athletic_contests; v_day date; v_game uuid;
BEGIN
  -- Unauthorized writes are left to the row policies.
  IF (NEW.district_id = eduos_ctx_district() AND NEW.reported_by = eduos_ctx_user() AND eduos_contest_host_writer(NEW.school_id)) IS NOT TRUE THEN
    RETURN NEW;
  END IF;
  SELECT * INTO s FROM athletic_sanctions_received WHERE district_id = NEW.district_id AND sanction_ref = NEW.sanction_ref;
  IF s.sanction_ref IS NULL OR s.kind <> 'forfeit' OR s.status <> 'in_force' THEN
    RAISE EXCEPTION 'sanction not found' USING ERRCODE = '23514', CONSTRAINT = 'contest_sanction_not_found';
  END IF;
  SELECT * INTO c FROM athletic_contests WHERE id = NEW.contest_id AND district_id = NEW.district_id AND school_id = NEW.school_id;
  SELECT (e.starts_at AT TIME ZONE coalesce(z.name, 'UTC'))::date INTO v_day
    FROM school_events e JOIN schools sc ON sc.id = e.school_id LEFT JOIN pg_timezone_names z ON z.name = sc.timezone
   WHERE e.id = c.event_id AND e.district_id = c.district_id;
  v_game := nullif(s.latest->>'gameRef', '')::uuid;
  IF c.id IS NULL OR (s.team_registration_id IS DISTINCT FROM c.host_registration_id AND s.team_registration_id IS DISTINCT FROM c.opponent_registration_id)
      OR v_day IS DISTINCT FROM (s.latest->>'gameOn')::date
      OR (v_game IS NOT NULL AND NOT EXISTS (SELECT 1 FROM athletic_cross_district_games g
            WHERE g.district_id = NEW.district_id AND g.game_ref = v_game AND g.contest_id = c.id)) THEN
    RAISE EXCEPTION 'sanction names another game' USING ERRCODE = '23514', CONSTRAINT = 'contest_sanction_mismatch';
  END IF;
  IF NEW.outcome IS DISTINCT FROM (CASE WHEN s.team_registration_id = c.host_registration_id THEN 'forfeit_by_host' ELSE 'forfeit_by_opponent' END) THEN
    RAISE EXCEPTION 'outcome is not the sanctioned forfeit' USING ERRCODE = '23514', CONSTRAINT = 'contest_sanction_outcome';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER athletic_contest_result_sanction_guard BEFORE INSERT ON athletic_contest_results
  FOR EACH ROW WHEN (NEW.sanction_ref IS NOT NULL) EXECUTE FUNCTION eduos_athletic_contest_result_sanction_guard();

-- ---------------------------------------------------------------- notices in the app (in-app only)
DO $$
DECLARE def text; kinds text[];
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
   WHERE conrelid = 'notification_outbox'::regclass AND conname = 'notification_outbox_kind_check';
  kinds := ARRAY(SELECT DISTINCT (regexp_matches(def, '[''{,]([a-z0-9_]+)(?=[''},])', 'g'))[1]);
  IF NOT 'athletics' = ANY(kinds) THEN
    kinds := kinds || 'athletics'::text;
    ALTER TABLE notification_outbox DROP CONSTRAINT notification_outbox_kind_check;
    EXECUTE format('ALTER TABLE notification_outbox ADD CONSTRAINT notification_outbox_kind_check CHECK (kind = ANY(%L::text[]))', kinds);
  END IF;
END $$;

-- Each received message tells the readers in the app, with no reason, summary or name but the school's.
-- shortcut: in-app rows only (email, SMS and push need the server's adapters); upgrade when the route enqueues them.
CREATE FUNCTION eduos_athletic_sanction_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s athletic_sanctions_received; v_school text;
  was_district text := coalesce(current_setting('app.district_id', true), ''); was_school text := coalesce(current_setting('app.school_id', true), '');
BEGIN
  SELECT * INTO s FROM athletic_sanctions_received WHERE district_id = NEW.district_id AND sanction_ref = NEW.sanction_ref;
  -- The district's schools, memberships, coaching staff and outbox are read and written in the school's
  -- own context (their policies have no owner exception); the caller's context comes back after.
  PERFORM set_config('app.district_id', s.district_id::text, true), set_config('app.school_id', s.school_id::text, true);
  SELECT name INTO v_school FROM schools WHERE id = s.school_id AND district_id = s.district_id;
  INSERT INTO notification_outbox(district_id, school_id, recipient_user_id, channel, kind, title, body, ref_type, ref_id, status, delivered_at)
  SELECT DISTINCT s.district_id, s.school_id, u, 'in_app', 'athletics', 'State association notice',
      left(format('Your state association sent a notice for %s. Open EduOS to read it.', v_school), 500), 'association_sanction', s.sanction_ref, 'delivered', now()
    FROM (SELECT m.user_id AS u FROM memberships m WHERE m.district_id = s.district_id AND m.status = 'active'
            AND ((m.school_id IS NULL AND m.role = 'superintendent') OR (m.school_id = s.school_id AND m.role = 'principal'))
          UNION SELECT a.user_id FROM school_athletic_directors a WHERE a.district_id = s.district_id AND a.school_id = s.school_id AND a.revoked_at IS NULL) r;
  IF s.kind = 'coach_suspension' THEN
    INSERT INTO notification_outbox(district_id, school_id, recipient_user_id, channel, kind, title, body, ref_type, ref_id, status, delivered_at)
    SELECT s.district_id, s.school_id, c, 'in_app', 'athletics', 'State association notice',
        'Your state association sent a notice for you. Open EduOS to read it.', 'association_sanction', s.sanction_ref, 'delivered', now()
      FROM (SELECT eduos_athletic_sanction_coach(s.district_id, s.team_registration_id, s.coach_name) AS c) one WHERE c IS NOT NULL;
  END IF;
  PERFORM set_config('app.district_id', was_district, true), set_config('app.school_id', was_school, true);
  RETURN NULL;
END $$;
CREATE TRIGGER athletic_sanction_messages_received_notify AFTER INSERT ON athletic_sanction_messages_received
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_sanction_notify();

-- ---------------------------------------------------------------- association staff: the athletics and admin groups
-- 404 for a viewer who isn't on the association (or it isn't active), 403 for other groups. Returns the staff id.
CREATE FUNCTION eduos_state_association_require_athletics(p_viewer uuid, p_association uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE m record;
BEGIN
  SELECT * INTO m FROM eduos_state_association_member(p_viewer, p_association);
  IF m.staff_id IS NULL THEN RAISE EXCEPTION 'association_not_found' USING ERRCODE = 'P0002'; END IF;
  IF m.role_group NOT IN ('athletics','admin') THEN RAISE EXCEPTION 'athletics_group_required' USING ERRCODE = '42501'; END IF;
  RETURN m.staff_id;
END $$;

-- The message for a sanction's current state and one change, without sentAt and signature.
CREATE FUNCTION eduos_state_association_sanction_message(p_sanction uuid, p_change text, p_note text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('format', 'eduos-athletic-challenge-1', 'kind', 'association_sanction', 'sanctionRef', s.id,
      'associationId', s.association_id, 'associationName', a.name, 'toDistrictId', s.district_id, 'version', s.version, 'change', p_change, 'note', p_note,
      'targetKind', s.target_kind, 'schoolRef', s.school_ref, 'schoolName', s.school_name, 'teamRef', s.team_ref, 'teamSport', s.team_sport,
      'teamLevel', s.team_level, 'teamFrom', s.team_from, 'teamTo', s.team_to, 'coachName', s.coach_name, 'sanctionKind', s.kind,
      'reasonCode', v.reason_code, 'summary', v.summary, 'startsOn', v.starts_on, 'endsOn', v.ends_on, 'games', v.games,
      'fineAmountCents', v.fine_amount_cents, 'fineDueOn', v.fine_due_on, 'fineStatus', s.fine_status,
      'gameOn', v.game_on, 'gameOpponent', v.game_opponent, 'gameRef', v.game_ref, 'appealBy', v.appeal_by))
    FROM state_association_sanctions s JOIN state_associations a ON a.id = s.association_id
    JOIN state_association_sanction_versions v ON v.sanction_id = s.id AND v.version = s.version
   WHERE s.id = p_sanction
$$;

-- A new version's terms, checked for its kind.
CREATE FUNCTION eduos_state_association_sanction_version_add(p_association uuid, p_sanction uuid, p_version integer, p_kind text, p_terms jsonb, p_staff uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SET search_path = public, pg_temp AS $$
DECLARE st date; en date; g smallint; amt integer; due date; gon date; opp text; gref uuid; appeal date;
BEGIN
  IF jsonb_typeof(p_terms) IS DISTINCT FROM 'object' OR p_terms - ARRAY['reasonCode','summary','startsOn','endsOn','games','fineAmountCents','fineDueOn',
      'gameOn','gameOpponent','gameRef','appealBy'] <> '{}'::jsonb THEN
    RAISE EXCEPTION 'invalid_terms' USING ERRCODE = 'P0001';
  END IF;
  st := (p_terms->>'startsOn')::date; en := (p_terms->>'endsOn')::date; g := (p_terms->>'games')::smallint;
  amt := (p_terms->>'fineAmountCents')::integer; due := (p_terms->>'fineDueOn')::date; gon := (p_terms->>'gameOn')::date;
  opp := p_terms->>'gameOpponent'; gref := (p_terms->>'gameRef')::uuid; appeal := (p_terms->>'appealBy')::date;
  IF appeal IS NULL OR appeal < current_date OR NOT (CASE p_kind
      WHEN 'warning' THEN num_nonnulls(st, en, g, amt, due, gon, opp, gref) = 0
      WHEN 'fine' THEN amt IS NOT NULL AND due IS NOT NULL AND num_nonnulls(st, en, g, gon, opp, gref) = 0
      WHEN 'probation' THEN st IS NOT NULL AND en IS NOT NULL AND num_nonnulls(g, amt, due, gon, opp, gref) = 0
      WHEN 'forfeit' THEN gon IS NOT NULL AND opp IS NOT NULL AND num_nonnulls(st, en, g, amt, due) = 0
      WHEN 'postseason_ban' THEN num_nonnulls(st, en, g, amt, due, gon, opp, gref) = 0
      WHEN 'coach_suspension' THEN st IS NOT NULL AND num_nonnulls(en, g) = 1 AND num_nonnulls(amt, due, gon, opp, gref) = 0
      ELSE false END) THEN
    RAISE EXCEPTION 'invalid_terms' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO state_association_sanction_versions(association_id, sanction_id, version, reason_code, summary, starts_on, ends_on, games,
      fine_amount_cents, fine_due_on, game_on, game_opponent, game_ref, appeal_by, issued_by)
    VALUES (p_association, p_sanction, p_version, p_terms->>'reasonCode', p_terms->>'summary', st, en, g, amt, due, gon, opp, gref, appeal, p_staff);
END $$;

-- After a change: check the signed message is exactly this state and change, keep the event,
-- and deliver to the district while it still has a member list here (unlinking deletes it).
CREATE FUNCTION eduos_state_association_sanction_deliver(p_viewer uuid, p_sanction uuid, p_change text, p_note text, p_envelope jsonb, p_staff uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path = public, pg_temp AS $$
DECLARE s state_association_sanctions; sha text := p_envelope->'signature'->>'sha256'; sent boolean;
BEGIN
  SELECT * INTO s FROM state_association_sanctions WHERE id = p_sanction;
  IF NOT coalesce((p_envelope - 'signature' - 'sentAt') = eduos_state_association_sanction_message(p_sanction, p_change, p_note)
      AND jsonb_typeof(p_envelope->'sentAt') = 'string' AND sha ~ '^[0-9a-f]{64}$', false) THEN
    RAISE EXCEPTION 'message_mismatch' USING ERRCODE = 'P0001';
  END IF;
  sent := EXISTS (SELECT 1 FROM state_association_members WHERE association_id = s.association_id AND district_id = s.district_id);
  IF sent THEN
    UPDATE athletic_sanctions_received SET kind = s.kind, status = s.status, version = s.version, latest = p_envelope, updated_at = now()
     WHERE district_id = s.district_id AND sanction_ref = s.id;
    IF NOT FOUND THEN
      INSERT INTO athletic_sanctions_received(district_id, sanction_ref, association_id, school_id, team_registration_id, coach_name, kind, status, version, latest)
        VALUES (s.district_id, s.id, s.association_id, s.school_ref, s.team_ref, s.coach_name, s.kind, s.status, s.version, p_envelope);
    END IF;
    INSERT INTO athletic_sanction_messages_received(district_id, sanction_ref, version, change, envelope, sha256)
      VALUES (s.district_id, s.id, s.version, p_change, p_envelope, sha);
  END IF;
  INSERT INTO state_association_sanction_events(association_id, sanction_id, version, change, note, by_staff, sha256, delivered)
    VALUES (s.association_id, s.id, s.version, p_change, p_note, p_staff, sha, sent);
  PERFORM eduos_state_association_log(s.association_id, 'viewer', p_viewer, 'sanction_' || p_change,
    format('sanction=%s;district=%s;kind=%s;version=%s;delivered=%s;sha256=%s', s.id, s.district_id, s.kind, s.version, sent, sha));
  RETURN sent;
END $$;

-- The linked districts' member lists and every sanction the association recorded, with each version's terms and its history.
CREATE FUNCTION eduos_state_association_sanctions(p_viewer uuid, p_association uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM eduos_state_association_require_athletics(p_viewer, p_association);
  RETURN jsonb_build_object('associationName', (SELECT a.name FROM state_associations a WHERE a.id = p_association),
    'members', coalesce((SELECT jsonb_agg(jsonb_build_object('districtId', m.district_id, 'associationRef', m.association_ref, 'sentAt', m.sent_at,
        'schools', m.schools) ORDER BY m.sent_at, m.district_id)
      FROM state_association_members m WHERE m.association_id = p_association), '[]'::jsonb),
    'sanctions', coalesce((SELECT jsonb_agg(eduos_state_association_sanction_message(s.id, NULL, NULL) - ARRAY['format','kind']
        || jsonb_build_object('id', s.id, 'status', s.status, 'issuedAt', s.issued_at, 'updatedAt', s.updated_at,
          'delivering', EXISTS (SELECT 1 FROM state_association_members m WHERE m.association_id = s.association_id AND m.district_id = s.district_id),
          'history', (SELECT jsonb_agg(jsonb_build_object('version', e.version, 'change', e.change, 'note', e.note, 'at', e.occurred_at, 'delivered', e.delivered)
              ORDER BY e.id) FROM state_association_sanction_events e WHERE e.sanction_id = s.id))
        ORDER BY s.issued_at DESC, s.id)
      FROM state_association_sanctions s WHERE s.association_id = p_association), '[]'::jsonb));
END $$;

-- Issue a sanction against a school, team or coach on a linked district's member list.
CREATE FUNCTION eduos_state_association_sanction_issue(p_viewer uuid, p_association uuid, p_sanction uuid, p_district uuid, p_target_kind text,
  p_school uuid, p_team uuid, p_coach text, p_kind text, p_terms jsonb, p_envelope jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE staff uuid; sch jsonb; team jsonb; sent boolean;
BEGIN
  staff := eduos_state_association_require_athletics(p_viewer, p_association);
  SELECT jsonb_path_query_first(m.schools, '$[*] ? (@.schoolRef == $s)', jsonb_build_object('s', p_school::text)) INTO sch
    FROM state_association_members m WHERE m.association_id = p_association AND m.district_id = p_district;
  IF p_team IS NOT NULL THEN team := jsonb_path_query_first(sch, '$.teams[*] ? (@.teamRef == $t)', jsonb_build_object('t', p_team::text)); END IF;
  IF sch IS NULL OR (p_team IS NOT NULL AND team IS NULL) THEN RAISE EXCEPTION 'target_not_member' USING ERRCODE = 'P0002'; END IF;
  BEGIN
    INSERT INTO state_association_sanctions(id, association_id, district_id, target_kind, school_ref, school_name, team_ref, team_sport, team_level,
        team_from, team_to, coach_name, kind, fine_status)
      VALUES (p_sanction, p_association, p_district, p_target_kind, p_school, sch->>'name', p_team, team->>'sport', team->>'level',
        (team->>'from')::date, (team->>'to')::date, p_coach, p_kind, CASE WHEN p_kind = 'fine' THEN 'unpaid' END);
  EXCEPTION
    WHEN unique_violation THEN RAISE EXCEPTION 'already_issued' USING ERRCODE = 'P0001';
    WHEN check_violation THEN RAISE EXCEPTION 'invalid_target' USING ERRCODE = 'P0001';
  END;
  PERFORM eduos_state_association_sanction_version_add(p_association, p_sanction, 1, p_kind, p_terms, staff);
  sent := eduos_state_association_sanction_deliver(p_viewer, p_sanction, 'issued', NULL, p_envelope, staff);
  RETURN jsonb_build_object('id', p_sanction, 'version', 1, 'delivered', sent);
END $$;

-- Amend: a new version with new terms (same target and kind), with a reason.
CREATE FUNCTION eduos_state_association_sanction_amend(p_viewer uuid, p_association uuid, p_sanction uuid, p_terms jsonb, p_note text, p_envelope jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE staff uuid; s state_association_sanctions; sent boolean;
BEGIN
  staff := eduos_state_association_require_athletics(p_viewer, p_association);
  SELECT * INTO s FROM state_association_sanctions WHERE id = p_sanction AND association_id = p_association FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'sanction_not_found' USING ERRCODE = 'P0002'; END IF;
  IF s.status <> 'in_force' THEN RAISE EXCEPTION 'not_in_force' USING ERRCODE = 'P0001'; END IF;
  PERFORM eduos_state_association_sanction_version_add(p_association, s.id, s.version + 1, s.kind, p_terms, staff);
  UPDATE state_association_sanctions SET version = s.version + 1, updated_at = now() WHERE id = s.id;
  sent := eduos_state_association_sanction_deliver(p_viewer, s.id, 'amended', p_note, p_envelope, staff);
  RETURN jsonb_build_object('id', s.id, 'version', s.version + 1, 'delivered', sent);
END $$;

-- Rescind, close, or mark a fine paid or waived, with a reason.
CREATE FUNCTION eduos_state_association_sanction_change(p_viewer uuid, p_association uuid, p_sanction uuid, p_change text, p_note text, p_envelope jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE staff uuid; s state_association_sanctions; sent boolean;
BEGIN
  staff := eduos_state_association_require_athletics(p_viewer, p_association);
  SELECT * INTO s FROM state_association_sanctions WHERE id = p_sanction AND association_id = p_association FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'sanction_not_found' USING ERRCODE = 'P0002'; END IF;
  IF p_change = 'rescinded' AND s.status = 'rescinded' THEN RAISE EXCEPTION 'already_rescinded' USING ERRCODE = 'P0001'; END IF;
  IF p_change = 'closed' AND s.status = 'closed' THEN RAISE EXCEPTION 'already_closed' USING ERRCODE = 'P0001'; END IF;
  IF s.status <> 'in_force' THEN RAISE EXCEPTION 'not_in_force' USING ERRCODE = 'P0001'; END IF;
  IF p_change IN ('fine_paid','fine_waived') THEN
    IF s.kind <> 'fine' THEN RAISE EXCEPTION 'not_a_fine' USING ERRCODE = 'P0001'; END IF;
    IF s.fine_status <> 'unpaid' THEN RAISE EXCEPTION 'already_marked' USING ERRCODE = 'P0001'; END IF;
    UPDATE state_association_sanctions SET fine_status = CASE p_change WHEN 'fine_paid' THEN 'paid' ELSE 'waived' END, updated_at = now() WHERE id = s.id;
  ELSIF p_change IN ('rescinded','closed') THEN
    UPDATE state_association_sanctions SET status = p_change, updated_at = now() WHERE id = s.id;
  ELSE
    RAISE EXCEPTION 'invalid_change' USING ERRCODE = 'P0001';
  END IF;
  sent := eduos_state_association_sanction_deliver(p_viewer, s.id, p_change, p_note, p_envelope, staff);
  RETURN jsonb_build_object('id', s.id, 'version', s.version, 'delivered', sent);
END $$;

REVOKE ALL ON FUNCTION eduos_athletic_sanction_history_fixed(), eduos_athletic_sanction_coach(uuid,uuid,text),
  eduos_district_association_member_schools(uuid,text), eduos_district_association_members_preview(uuid,text),
  eduos_district_association_members_send(uuid,text,jsonb), eduos_district_association_links(), eduos_athletic_association_notices(),
  eduos_athletic_contest_result_sanction_guard(), eduos_athletic_sanction_notify(), eduos_state_association_require_athletics(uuid,uuid),
  eduos_state_association_sanction_message(uuid,text,text), eduos_state_association_sanction_version_add(uuid,uuid,integer,text,jsonb,uuid),
  eduos_state_association_sanction_deliver(uuid,uuid,text,text,jsonb,uuid), eduos_state_association_sanctions(uuid,uuid),
  eduos_state_association_sanction_issue(uuid,uuid,uuid,uuid,text,uuid,uuid,text,text,jsonb,jsonb),
  eduos_state_association_sanction_amend(uuid,uuid,uuid,jsonb,text,jsonb),
  eduos_state_association_sanction_change(uuid,uuid,uuid,text,text,jsonb) FROM PUBLIC;
