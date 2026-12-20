-- ATH-14 part B slice 1: open challenges and games between school districts on
-- the same EduOS deployment, as a signed exchange
-- (docs/ATH-14-ATHLETIC-DIRECTOR-DASHBOARD-REQUIREMENTS.md, section 7a).
--
--   * Nothing is on by default. The superintendent turns cross-district play on
--     in a setup step that records the state's model and the retention for
--     closed challenges; only the signed exchange can be turned on.
--   * Each district keeps its own rows. No table is shared: another district
--     reads only the public fields of open challenges, through
--     eduos_athletic_challenge_board(), and every change that reaches the other
--     district goes as a signed message through eduos_athletic_challenge_deliver().
--   * A challenge holds no student data: no names, rosters, eligibility or results.
--   * The athletic director posts, accepts, confirms and schedules; each
--     district's superintendent approves a game; each school schedules its own
--     ATH-10 contest only after both confirmations and both approvals.
--   * Kept for later slices: score messages and the retention purge, athletes,
--     other deployments, a shared table, state-association accounts.

CREATE TABLE athletic_exchange_settings (
  district_id uuid PRIMARY KEY REFERENCES districts(id),
  enabled boolean NOT NULL,
  state_model text NOT NULL CHECK (state_model IN ('signed_exchange','shared_table')),
  closed_retention_days integer NOT NULL CHECK (closed_retention_days BETWEEN 1 AND 36500),
  state_rule_reference text CHECK (length(state_rule_reference) <= 200 AND state_rule_reference ~ '[^[:space:]]'),
  changed_by uuid NOT NULL REFERENCES users(id),
  changed_at timestamptz NOT NULL DEFAULT now(),
  -- The shared table isn't built (it needs its own security review).
  CHECK (NOT enabled OR state_model = 'signed_exchange')
);

CREATE TABLE athletic_challenges (
  id uuid PRIMARY KEY,
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  registration_id uuid NOT NULL REFERENCES athletic_team_registrations(id),
  -- Public fields kept on the row, as signed: another district can't read this district's schools or teams.
  school_name text NOT NULL CHECK (length(school_name) BETWEEN 1 AND 200),
  sport text NOT NULL CHECK (length(sport) BETWEEN 1 AND 160),
  school_timezone text NOT NULL DEFAULT 'UTC',
  level text NOT NULL CHECK (level IN ('varsity','junior_varsity','freshman','middle_school')),
  association_ref text NOT NULL CHECK (association_ref ~ '^[a-z0-9][a-z0-9-]{1,79}$'),
  gender_division text NOT NULL CHECK (gender_division IN ('boys','girls','coed')),
  grouping_name text CHECK (length(grouping_name) <= 200),
  window_from date NOT NULL,
  window_to date NOT NULL,
  home_away text NOT NULL CHECK (home_away IN ('home','away','either')),
  note text CHECK (length(note) <= 500),
  contact jsonb NOT NULL CHECK (jsonb_typeof(contact) = 'object' AND contact - 'email' - 'phone' = '{}'::jsonb AND contact <> '{}'::jsonb),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','matched','withdrawn','expired','closed')),
  matched_game_ref uuid,
  reason_code text CHECK (reason_code IN ('schedule_filled','team_unavailable','posted_in_error','other')),
  posted_by uuid NOT NULL REFERENCES users(id),
  posted_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES users(id),
  closed_at timestamptz,
  envelope jsonb NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$' AND sha256 = envelope->'signature'->>'sha256'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, school_id, activity_id) REFERENCES school_activities(district_id, school_id, id),
  UNIQUE (district_id, id),
  CHECK (isfinite(window_from) AND isfinite(window_to) AND window_to >= window_from AND window_to - window_from <= 366),
  CHECK ((status = 'matched') = (matched_game_ref IS NOT NULL)),
  CHECK ((status = 'withdrawn') = (reason_code IS NOT NULL) AND (status = 'withdrawn') = (closed_by IS NOT NULL)
     AND (status = 'withdrawn') = (closed_at IS NOT NULL))
);
CREATE INDEX athletic_challenges_open ON athletic_challenges (district_id, window_to) WHERE status = 'open';

CREATE TABLE athletic_cross_district_games (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  -- The posting district's own challenge, on its side only.
  challenge_id uuid,
  -- The challenge's id in the posting district, on both sides.
  challenge_ref uuid NOT NULL,
  -- The same on both sides: pairs this row with the other district's row.
  game_ref uuid NOT NULL,
  other_district_id uuid NOT NULL REFERENCES districts(id),
  other_school_name text NOT NULL CHECK (length(other_school_name) BETWEEN 1 AND 120 AND other_school_name ~ '[^[:space:]]'),
  other_contact jsonb NOT NULL CHECK (jsonb_typeof(other_contact) = 'object' AND other_contact - 'email' - 'phone' = '{}'::jsonb),
  own_contact jsonb NOT NULL CHECK (jsonb_typeof(own_contact) = 'object' AND own_contact - 'email' - 'phone' = '{}'::jsonb),
  is_host boolean NOT NULL,
  proposed_starts_at timestamptz NOT NULL CHECK (isfinite(proposed_starts_at)),
  registration_id uuid NOT NULL REFERENCES athletic_team_registrations(id),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','declined','scheduled')),
  reason_code text CHECK (reason_code IN ('date_unavailable','schedule_filled','team_unavailable','not_approved','other')),
  own_confirmed_by uuid REFERENCES users(id),
  own_confirmed_at timestamptz,
  other_confirmed_at timestamptz,
  own_approved_by uuid REFERENCES users(id),
  own_approved_at timestamptz,
  other_approved_at timestamptz,
  closed_by uuid REFERENCES users(id),
  closed_at timestamptz,
  contest_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, challenge_id) REFERENCES athletic_challenges(district_id, id),
  FOREIGN KEY (district_id, school_id, contest_id) REFERENCES athletic_contests(district_id, school_id, id),
  UNIQUE (district_id, game_ref),
  CHECK (other_district_id <> district_id),
  CHECK ((own_confirmed_by IS NULL) = (own_confirmed_at IS NULL) AND (own_approved_by IS NULL) = (own_approved_at IS NULL)),
  CHECK ((status = 'declined') = (reason_code IS NOT NULL) AND (status = 'proposed') = (closed_at IS NULL)),
  CHECK ((status = 'scheduled') = (contest_id IS NOT NULL)),
  CHECK (status <> 'scheduled' OR num_nonnulls(own_confirmed_at, other_confirmed_at, own_approved_at, other_approved_at) = 4)
);

CREATE TABLE athletic_challenge_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  direction text NOT NULL CHECK (direction IN ('inbound','outbound')),
  kind text NOT NULL CHECK (kind IN ('challenge','acceptance','decision','district_approval')),
  other_district_id uuid NOT NULL REFERENCES districts(id),
  game_id uuid REFERENCES athletic_cross_district_games(id),
  envelope jsonb NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  sender_fingerprint text NOT NULL CHECK (sender_fingerprint ~ '^[0-9a-f]{32}$'),
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (district_id, sha256)
);

-- Row security. Every table: the signed-in district only, then by role.
ALTER TABLE athletic_exchange_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_exchange_settings FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_exchange_settings');
CREATE POLICY tenant_isolation ON athletic_exchange_settings
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY athletic_exchange_settings_read ON athletic_exchange_settings AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL)
    OR (eduos_ctx_role() = 'principal' AND eduos_ctx_school() IS NOT NULL) OR eduos_is_athletic_director(eduos_ctx_school()));
CREATE POLICY athletic_exchange_settings_insert ON athletic_exchange_settings AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL AND changed_by = eduos_ctx_user()));
CREATE POLICY athletic_exchange_settings_update ON athletic_exchange_settings AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL))
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL AND changed_by = eduos_ctx_user()));

ALTER TABLE athletic_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_challenges FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_challenges');
CREATE POLICY tenant_isolation ON athletic_challenges
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY athletic_challenge_read ON athletic_challenges AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL)
    OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school()) OR eduos_is_athletic_director(school_id));
CREATE POLICY athletic_challenge_post ON athletic_challenges AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (status = 'open' AND posted_by = eduos_ctx_user() AND eduos_is_athletic_director(school_id)
    AND EXISTS (SELECT 1 FROM athletic_exchange_settings s WHERE s.district_id = athletic_challenges.district_id AND s.enabled)));
CREATE POLICY athletic_challenge_withdraw ON athletic_challenges AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_is_athletic_director(school_id))
  WITH CHECK (eduos_is_table_owner() OR (status = 'withdrawn' AND closed_by = eduos_ctx_user() AND eduos_is_athletic_director(school_id)
    AND EXISTS (SELECT 1 FROM athletic_exchange_settings s WHERE s.district_id = athletic_challenges.district_id AND s.enabled)));

ALTER TABLE athletic_cross_district_games ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_cross_district_games FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_cross_district_games');
CREATE POLICY tenant_isolation ON athletic_cross_district_games
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY athletic_cross_district_game_read ON athletic_cross_district_games AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL)
    OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school()) OR eduos_is_athletic_director(school_id));
-- The accepting side writes its own row; the posting side's row comes in by delivery.
CREATE POLICY athletic_cross_district_game_accept ON athletic_cross_district_games AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (status = 'proposed' AND challenge_id IS NULL AND own_confirmed_by = eduos_ctx_user()
    AND eduos_is_athletic_director(school_id)
    AND EXISTS (SELECT 1 FROM athletic_exchange_settings s WHERE s.district_id = athletic_cross_district_games.district_id AND s.enabled)));
-- Who changes which field is checked by eduos_athletic_cross_district_game_guard().
CREATE POLICY athletic_cross_district_game_change ON athletic_cross_district_games AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL) OR eduos_is_athletic_director(school_id))
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL) OR eduos_is_athletic_director(school_id));

ALTER TABLE athletic_challenge_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_challenge_messages FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_challenge_messages');
CREATE POLICY tenant_isolation ON athletic_challenge_messages
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY athletic_challenge_message_read ON athletic_challenge_messages AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL)
    OR EXISTS (SELECT 1 FROM athletic_cross_district_games g WHERE g.id = game_id));

-- A challenge comes from one of the school's approved registrations and copies
-- its team, level, association and conference exactly; it can be withdrawn
-- only while it is open. Unauthorized writes are left to row security.
CREATE FUNCTION eduos_athletic_challenge_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  r athletic_team_registrations%ROWTYPE;
  grouping text;
  school text;
  today date;
BEGIN
  IF eduos_is_table_owner() THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF to_jsonb(NEW) - ARRAY['status','reason_code','closed_by','closed_at','updated_at']
       IS DISTINCT FROM to_jsonb(OLD) - ARRAY['status','reason_code','closed_by','closed_at','updated_at'] THEN
      RAISE EXCEPTION 'challenge is immutable' USING ERRCODE = '23514', CONSTRAINT = 'challenge_immutable';
    END IF;
    IF OLD.status <> 'open' OR NEW.status <> 'withdrawn' THEN
      RAISE EXCEPTION 'invalid challenge transition' USING ERRCODE = '23514', CONSTRAINT = 'challenge_not_open';
    END IF;
    NEW.closed_at := now(); NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.district_id = eduos_ctx_district() AND NEW.posted_by = eduos_ctx_user() AND eduos_is_athletic_director(NEW.school_id)) IS NOT TRUE THEN
    RETURN NEW;
  END IF;
  SELECT * INTO r FROM athletic_team_registrations WHERE id = NEW.registration_id AND district_id = NEW.district_id AND school_id = NEW.school_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'registration not found' USING ERRCODE = '23514', CONSTRAINT = 'challenge_registration_not_found'; END IF;
  SELECT g.name INTO grouping FROM school_competition_placements p JOIN athletic_competition_groupings g ON g.id = p.grouping_id
    WHERE p.id = r.placement_id AND p.district_id = r.district_id;
  SELECT coalesce(z.name, 'UTC'), (now() AT TIME ZONE coalesce(z.name, 'UTC'))::date, s.name INTO NEW.school_timezone, today, school
    FROM schools s LEFT JOIN pg_timezone_names z ON z.name = s.timezone WHERE s.id = NEW.school_id AND s.district_id = NEW.district_id;
  IF r.status <> 'approved' OR ROW(NEW.activity_id, NEW.level, NEW.association_ref) IS DISTINCT FROM ROW(r.activity_id, r.level, r.association_ref)
      OR NEW.grouping_name IS DISTINCT FROM grouping OR NEW.school_name IS DISTINCT FROM school
      OR NEW.sport IS DISTINCT FROM (SELECT a.title FROM school_activities a WHERE a.id = r.activity_id AND a.district_id = r.district_id) THEN
    RAISE EXCEPTION 'registration does not fit' USING ERRCODE = '23514', CONSTRAINT = 'challenge_registration_ineligible';
  END IF;
  IF NEW.window_from < today OR NEW.window_from < r.effective_from OR NEW.window_to > r.effective_to THEN
    RAISE EXCEPTION 'window outside the season' USING ERRCODE = '23514', CONSTRAINT = 'challenge_window_outside_season';
  END IF;
  NEW.posted_at := now(); NEW.updated_at := now();
  RETURN NEW;
END $$;

-- The accepting side's row is checked against its own registration; on every
-- change, the superintendent approves, and the athletic director confirms,
-- declines or schedules, each only once and only while the game is proposed.
CREATE FUNCTION eduos_athletic_cross_district_game_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  r athletic_team_registrations%ROWTYPE;
  supt boolean := eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL;
  director boolean := eduos_is_athletic_director(NEW.school_id);
  game_day date;
  allowed text[];
BEGIN
  IF eduos_is_table_owner() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF (NEW.district_id = eduos_ctx_district() AND NEW.own_confirmed_by = eduos_ctx_user() AND director) IS NOT TRUE THEN RETURN NEW; END IF;
    SELECT * INTO r FROM athletic_team_registrations WHERE id = NEW.registration_id AND district_id = NEW.district_id AND school_id = NEW.school_id;
    SELECT (NEW.proposed_starts_at AT TIME ZONE coalesce(z.name, 'UTC'))::date INTO game_day
      FROM schools s LEFT JOIN pg_timezone_names z ON z.name = s.timezone WHERE s.id = NEW.school_id;
    IF r.id IS NULL OR r.status <> 'approved' OR game_day NOT BETWEEN r.effective_from AND r.effective_to THEN
      RAISE EXCEPTION 'registration does not fit' USING ERRCODE = '23514', CONSTRAINT = 'game_registration_ineligible';
    END IF;
    IF NEW.proposed_starts_at <= now() THEN
      RAISE EXCEPTION 'game must be in the future' USING ERRCODE = '23514', CONSTRAINT = 'game_start_past';
    END IF;
    NEW.own_confirmed_at := now(); NEW.other_confirmed_at := NULL; NEW.own_approved_by := NULL; NEW.own_approved_at := NULL;
    NEW.other_approved_at := NULL; NEW.created_at := now(); NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF OLD.status <> 'proposed' THEN
    RAISE EXCEPTION 'game is closed' USING ERRCODE = '23514', CONSTRAINT = 'game_not_proposed';
  END IF;
  IF OLD.own_approved_by IS NULL AND NEW.own_approved_by IS NOT NULL THEN
    allowed := ARRAY['own_approved_by','own_approved_at','updated_at'];
    IF NOT supt OR NEW.own_approved_by <> eduos_ctx_user() OR NEW.status <> 'proposed' THEN
      RAISE EXCEPTION 'approval is forbidden' USING ERRCODE = '42501';
    END IF;
    NEW.own_approved_at := now();
  ELSIF OLD.own_confirmed_by IS NULL AND NEW.own_confirmed_by IS NOT NULL THEN
    allowed := ARRAY['own_confirmed_by','own_confirmed_at','updated_at'];
    IF NOT director OR NEW.own_confirmed_by <> eduos_ctx_user() OR NEW.status <> 'proposed' THEN
      RAISE EXCEPTION 'confirmation is forbidden' USING ERRCODE = '42501';
    END IF;
    NEW.own_confirmed_at := now();
  ELSIF NEW.status = 'declined' THEN
    allowed := ARRAY['status','reason_code','closed_by','closed_at','updated_at'];
    IF NOT director OR NEW.closed_by IS DISTINCT FROM eduos_ctx_user() THEN RAISE EXCEPTION 'decline is forbidden' USING ERRCODE = '42501'; END IF;
    NEW.closed_at := now();
  ELSIF NEW.status = 'scheduled' THEN
    allowed := ARRAY['status','contest_id','closed_by','closed_at','updated_at'];
    IF NOT director OR NEW.closed_by IS DISTINCT FROM eduos_ctx_user() THEN RAISE EXCEPTION 'scheduling is forbidden' USING ERRCODE = '42501'; END IF;
    IF num_nonnulls(OLD.own_confirmed_at, OLD.other_confirmed_at, OLD.own_approved_at, OLD.other_approved_at) <> 4 THEN
      RAISE EXCEPTION 'game is not agreed' USING ERRCODE = '23514', CONSTRAINT = 'game_not_agreed';
    END IF;
    -- The contest is this school's own, for this team, against the other school, on the agreed day.
    IF NOT EXISTS (SELECT 1 FROM athletic_contests c JOIN school_events e ON e.id = c.event_id
        JOIN schools s ON s.id = c.school_id LEFT JOIN pg_timezone_names z ON z.name = s.timezone
        WHERE c.id = NEW.contest_id AND c.district_id = NEW.district_id AND c.school_id = NEW.school_id AND c.status = 'scheduled'
          AND c.host_registration_id = NEW.registration_id AND c.opponent_name = NEW.other_school_name
          AND (e.starts_at AT TIME ZONE coalesce(z.name, 'UTC'))::date = (NEW.proposed_starts_at AT TIME ZONE coalesce(z.name, 'UTC'))::date) THEN
      RAISE EXCEPTION 'contest does not match the game' USING ERRCODE = '23514', CONSTRAINT = 'game_contest_mismatch';
    END IF;
    NEW.closed_at := now();
  ELSE
    RAISE EXCEPTION 'invalid game change' USING ERRCODE = '23514', CONSTRAINT = 'game_not_proposed';
  END IF;
  IF to_jsonb(NEW) - allowed IS DISTINCT FROM to_jsonb(OLD) - allowed THEN
    RAISE EXCEPTION 'game fields are immutable' USING ERRCODE = '23514', CONSTRAINT = 'game_immutable';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE TRIGGER athletic_challenge_guard BEFORE INSERT OR UPDATE ON athletic_challenges
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_challenge_guard();
CREATE TRIGGER athletic_cross_district_game_guard BEFORE INSERT OR UPDATE ON athletic_cross_district_games
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_cross_district_game_guard();

-- Is cross-district play on in this district (and is the district active)?
CREATE FUNCTION eduos_athletic_exchange_on(p_district uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM athletic_exchange_settings s JOIN districts d ON d.id = s.district_id AND d.status = 'active'
    WHERE s.district_id = p_district AND s.enabled AND s.state_model = 'signed_exchange')
$$;

-- The board: the public fields of open challenges in the other districts that
-- opted in, for an athletic director in a district that opted in. No student field.
CREATE FUNCTION eduos_athletic_challenge_board()
RETURNS TABLE (id uuid, district_id uuid, district_name text, school_name text, sport text, level text, association_ref text,
  gender_division text, grouping_name text, window_from date, window_to date, home_away text, note text, contact jsonb, posted_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.id, c.district_id, d.name, c.school_name, c.sport, c.level, c.association_ref, c.gender_division, c.grouping_name,
         c.window_from, c.window_to, c.home_away, c.note, c.contact, c.posted_at
    FROM athletic_challenges c JOIN districts d ON d.id = c.district_id
   WHERE c.status = 'open' AND c.window_to >= current_date AND c.district_id <> eduos_ctx_district()
     AND eduos_athletic_exchange_on(c.district_id) AND eduos_athletic_exchange_on(eduos_ctx_district())
     AND eduos_is_athletic_director(eduos_ctx_school())
   ORDER BY c.window_from, d.name, c.school_name, c.id
$$;

-- Audit an event in another district (audit_events is scoped by app.district_id).
CREATE FUNCTION eduos_athletic_challenge_audit(p_district uuid, p_action text, p_id text, p_detail text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE prev text := current_setting('app.district_id', true); r text := eduos_ctx_membership_role();
BEGIN
  PERFORM set_config('app.district_id', p_district::text, true);
  INSERT INTO audit_events(district_id, actor_user_id, actor_role, action, resource_type, resource_id, detail)
    VALUES (p_district, eduos_ctx_user(), 'other_district:' || r, p_action, 'athletic_cross_district_game', p_id, left(p_detail, 1000));
  PERFORM set_config('app.district_id', coalesce(prev, ''), true);
END $$;

-- Deliver one signed message about the caller's own game row to the other
-- district: acceptance (creates the posting side's row and matches the
-- challenge), decision (confirm or decline) or district_approval. The server
-- signs and checks the envelope; this checks that it describes the caller's
-- row, that the caller may send it, and that both districts are opted in now.
CREATE FUNCTION eduos_athletic_challenge_deliver(p_kind text, p_game uuid, p_envelope jsonb, p_sha256 text, p_fingerprint text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  g athletic_cross_district_games%ROWTYPE;
  t athletic_cross_district_games%ROWTYPE;
  c athletic_challenges%ROWTYPE;
  mine athletic_team_registrations%ROWTYPE;
  me uuid := eduos_ctx_district();
  supt boolean := eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL;
  game_day date;
  sender_school text;
  target uuid;
BEGIN
  SELECT * INTO g FROM athletic_cross_district_games WHERE id = p_game AND district_id = me FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'game_not_found'); END IF;
  IF (p_kind = 'district_approval' AND NOT supt) OR (p_kind <> 'district_approval' AND NOT eduos_is_athletic_director(g.school_id)) THEN
    RETURN jsonb_build_object('error', 'game_not_found');
  END IF;
  IF NOT eduos_athletic_exchange_on(me) OR NOT eduos_athletic_exchange_on(g.other_district_id) THEN
    RETURN jsonb_build_object('error', 'exchange_not_enabled');
  END IF;
  IF p_envelope->>'kind' IS DISTINCT FROM p_kind OR p_envelope->>'gameRef' IS DISTINCT FROM g.game_ref::text
      OR p_envelope->>'challengeRef' IS DISTINCT FROM g.challenge_ref::text OR p_envelope->>'fromDistrictId' IS DISTINCT FROM me::text
      OR p_envelope->>'toDistrictId' IS DISTINCT FROM g.other_district_id::text
      OR p_envelope->'signature'->>'sha256' IS DISTINCT FROM p_sha256 THEN
    RETURN jsonb_build_object('error', 'message_mismatch');
  END IF;

  IF p_kind = 'acceptance' THEN
    IF g.status <> 'proposed' OR g.challenge_id IS NOT NULL OR g.own_confirmed_at IS NULL
        OR p_envelope->>'startsAt' IS DISTINCT FROM to_char(g.proposed_starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
        OR (p_envelope->>'senderHosts')::boolean IS DISTINCT FROM g.is_host THEN
      RETURN jsonb_build_object('error', 'message_mismatch');
    END IF;
    IF EXISTS (SELECT 1 FROM athletic_cross_district_games x WHERE x.district_id = g.other_district_id AND x.game_ref = g.game_ref) THEN
      RETURN jsonb_build_object('error', 'already_delivered');
    END IF;
    SELECT * INTO c FROM athletic_challenges WHERE id = g.challenge_ref AND district_id = g.other_district_id FOR UPDATE;
    IF NOT FOUND OR c.status <> 'open' THEN RETURN jsonb_build_object('error', 'challenge_not_open'); END IF;
    game_day := (g.proposed_starts_at AT TIME ZONE c.school_timezone)::date;
    IF game_day NOT BETWEEN c.window_from AND c.window_to THEN RETURN jsonb_build_object('error', 'game_outside_window'); END IF;
    IF (c.home_away = 'home' AND g.is_host) OR (c.home_away = 'away' AND NOT g.is_host) THEN
      RETURN jsonb_build_object('error', 'game_host_mismatch');
    END IF;
    SELECT * INTO mine FROM athletic_team_registrations WHERE id = g.registration_id AND district_id = me AND school_id = g.school_id;
    IF NOT FOUND OR mine.status <> 'approved' OR mine.level <> c.level THEN RETURN jsonb_build_object('error', 'game_registration_ineligible'); END IF;
    SELECT name INTO sender_school FROM schools WHERE id = g.school_id AND district_id = me;
    INSERT INTO athletic_cross_district_games(district_id, school_id, challenge_id, challenge_ref, game_ref, other_district_id, other_school_name,
        other_contact, own_contact, is_host, proposed_starts_at, registration_id, other_confirmed_at)
      VALUES (c.district_id, c.school_id, c.id, c.id, g.game_ref, me, left(sender_school, 120), g.own_contact, c.contact, NOT g.is_host,
        g.proposed_starts_at, c.registration_id, now())
      RETURNING * INTO t;
    UPDATE athletic_challenges SET status = 'matched', matched_game_ref = g.game_ref, updated_at = now() WHERE id = c.id;
  ELSE
    SELECT * INTO t FROM athletic_cross_district_games
     WHERE district_id = g.other_district_id AND game_ref = g.game_ref AND other_district_id = me AND challenge_ref = g.challenge_ref FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('error', 'game_not_found'); END IF;
    IF t.status <> 'proposed' THEN RETURN jsonb_build_object('error', 'game_not_proposed'); END IF;
    IF p_kind = 'decision' AND p_envelope->>'decision' = 'confirm' THEN
      IF g.status <> 'proposed' OR g.own_confirmed_at IS NULL OR t.other_confirmed_at IS NOT NULL THEN RETURN jsonb_build_object('error', 'message_mismatch'); END IF;
      UPDATE athletic_cross_district_games SET other_confirmed_at = now(), updated_at = now() WHERE id = t.id;
    ELSIF p_kind = 'decision' AND p_envelope->>'decision' = 'decline' THEN
      IF g.status <> 'declined' OR p_envelope->>'reasonCode' IS DISTINCT FROM g.reason_code THEN RETURN jsonb_build_object('error', 'message_mismatch'); END IF;
      UPDATE athletic_cross_district_games SET status = 'declined', reason_code = g.reason_code, closed_at = now(), updated_at = now() WHERE id = t.id;
    ELSIF p_kind = 'district_approval' THEN
      IF g.status <> 'proposed' OR g.own_approved_by IS DISTINCT FROM eduos_ctx_user() OR t.other_approved_at IS NOT NULL THEN
        RETURN jsonb_build_object('error', 'message_mismatch');
      END IF;
      UPDATE athletic_cross_district_games SET other_approved_at = now(), updated_at = now() WHERE id = t.id;
    ELSE
      RETURN jsonb_build_object('error', 'message_mismatch');
    END IF;
    -- A declined game puts the challenge back on the board.
    IF p_kind = 'decision' AND p_envelope->>'decision' = 'decline' THEN
      UPDATE athletic_challenges SET status = 'open', matched_game_ref = NULL, updated_at = now()
       WHERE id = g.challenge_ref AND status = 'matched' AND matched_game_ref = g.game_ref AND district_id IN (me, g.other_district_id);
    END IF;
  END IF;

  INSERT INTO athletic_challenge_messages(district_id, direction, kind, other_district_id, game_id, envelope, sha256, sender_fingerprint)
    VALUES (me, 'outbound', p_kind, g.other_district_id, g.id, p_envelope, p_sha256, p_fingerprint),
           (g.other_district_id, 'inbound', p_kind, me, t.id, p_envelope, p_sha256, p_fingerprint);
  target := t.id;
  PERFORM eduos_athletic_challenge_audit(g.other_district_id, 'received_' || p_kind, target::text,
    'from=' || (SELECT name FROM districts WHERE id = me) || coalesce(';decision=' || (p_envelope->>'decision'), '') || ';sha256=' || p_sha256);
  RETURN jsonb_build_object('delivered', true, 'otherGameId', target);
END $$;

REVOKE ALL ON FUNCTION eduos_athletic_challenge_guard(), eduos_athletic_cross_district_game_guard(), eduos_athletic_exchange_on(uuid),
  eduos_athletic_challenge_board(), eduos_athletic_challenge_audit(uuid,text,text,text),
  eduos_athletic_challenge_deliver(text,uuid,jsonb,text,text) FROM PUBLIC;
