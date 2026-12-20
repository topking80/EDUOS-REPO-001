-- ATH-14 part C, step C: medical action cards for traveling teams
-- (docs/ATH-14-ATHLETIC-DIRECTOR-DASHBOARD-REQUIREMENTS.md, section 7d; owner
-- decisions, Mathew, 20 December 2026).
--
--   * What travels: only the HO-02 action card (the condition's plain name,
--     what to do, where the medicine is, who to call) and the athlete's name.
--     Never the clinical text or anything else in the Health Office.
--   * When: for an agreed game between two districts (ath14b game rows: both
--     athletic directors confirmed, both superintendents approved), only for an
--     athlete on the team whose guardian signed the district sports slip for the
--     season of the game (db/345), and only while the card is active and shared
--     under HO-02. A host shows a card only while all of that still holds.
--   * Who sends: the traveling (non-hosting) school's nurse or athletic trainer.
--   * Who receives: the host school's athletic director and the athletic
--     trainer that director assigns to the game. Nobody else in the host
--     district: not its principal, superintendent, coaches or other trainers.
--   * How long: gone at midnight after the game day (host school's time) and
--     deleted by the nightly retention run. A card the host marks treated stays
--     until the home school's nurse marks the medical log updated; then both
--     sides' rows are deleted. The home nurses get an in-app notice that names
--     no condition and no health detail.
--   * Every read, at home and at the host, goes in ho_read_log.
--   * Districts in any state: nothing here compares states.
--   * Definer-only, like the Health Office. The athletic_trainer role (db/344)
--     opens only through these definers and only to these rows.

ALTER TABLE ho_read_log DROP CONSTRAINT IF EXISTS ho_read_log_record_type_check;
ALTER TABLE ho_read_log ADD CONSTRAINT ho_read_log_record_type_check
  CHECK (record_type IN ('visit','visit_list','family_visits','care_plans','family_care_plans','card','card_list','emergency','emergency_contacts','access_grants',
    'travel_card_list','travel_card_send','travel_cards','travel_card_follow_ups'));

-- The trainer the host school's athletic director assigns to one game (the host's own game row).
CREATE TABLE athletic_game_trainers (
  district_id uuid NOT NULL REFERENCES districts(id),
  game_id uuid NOT NULL REFERENCES athletic_cross_district_games(id),
  school_id uuid NOT NULL,
  trainer_user_id uuid NOT NULL REFERENCES users(id),
  assigned_by uuid NOT NULL REFERENCES users(id),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (district_id, game_id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);

-- At the traveling school: which card went to which game. No card text.
CREATE TABLE athletic_sent_medical_cards (
  id uuid PRIMARY KEY,                       -- the card's reference, the same at the host
  district_id uuid NOT NULL REFERENCES districts(id),
  game_id uuid NOT NULL REFERENCES athletic_cross_district_games(id),
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  care_plan_id uuid NOT NULL REFERENCES ho_care_plans(id),
  game_day date NOT NULL,                    -- in the traveling school's time, for the season's slip
  sent_by uuid NOT NULL REFERENCES users(id),
  sent_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  treated_at timestamptz,
  UNIQUE (district_id, game_id, care_plan_id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id)
);

-- At the host school: the card as received.
CREATE TABLE athletic_received_medical_cards (
  id uuid PRIMARY KEY,                       -- the card's reference
  district_id uuid NOT NULL REFERENCES districts(id),
  game_id uuid NOT NULL REFERENCES athletic_cross_district_games(id),
  school_id uuid NOT NULL,
  from_district_id uuid NOT NULL REFERENCES districts(id),
  athlete_name text NOT NULL CHECK (length(btrim(athlete_name)) BETWEEN 1 AND 200),
  condition_name text NOT NULL CHECK (length(btrim(condition_name)) BETWEEN 2 AND 80),
  what_to_do text NOT NULL CHECK (length(btrim(what_to_do)) BETWEEN 5 AND 1500),
  medicine_location text CHECK (medicine_location IS NULL OR length(medicine_location) <= 200),
  who_to_call text CHECK (who_to_call IS NULL OR length(who_to_call) <= 200),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  sender_fingerprint text NOT NULL CHECK (sender_fingerprint ~ '^[0-9a-f]{32}$'),
  received_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  treated_at timestamptz,
  treated_by uuid REFERENCES users(id),
  CHECK ((treated_at IS NULL) = (treated_by IS NULL)),
  CHECK (from_district_id <> district_id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
CREATE INDEX athletic_received_medical_cards_game ON athletic_received_medical_cards(district_id, game_id);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['athletic_game_trainers','athletic_sent_medical_cards','athletic_received_medical_cards'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
      WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district())$p$, t);
    EXECUTE format($p$CREATE POLICY definers_only ON %I AS RESTRICTIVE FOR ALL
      USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner())$p$, t);
    PERFORM eduos_close_to_chief_of_staff(t::regclass);
  END LOOP;
END $$;

-- ---------- helpers (called only by the definers below) ----------
-- Both athletic directors confirmed, both superintendents approved, not declined.
CREATE FUNCTION eduos_athletic_game_agreed(g athletic_cross_district_games) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT g.id IS NOT NULL AND g.status <> 'declined' AND num_nonnulls(g.own_confirmed_at, g.other_confirmed_at, g.own_approved_at, g.other_approved_at) = 4
$$;
-- The other district's row for the same game.
CREATE FUNCTION eduos_athletic_game_pair(g athletic_cross_district_games) RETURNS athletic_cross_district_games
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT t.* FROM athletic_cross_district_games t
   WHERE t.district_id = g.other_district_id AND t.game_ref = g.game_ref AND t.other_district_id = g.district_id AND t.challenge_ref = g.challenge_ref
$$;
-- A school's time zone, read in its own district's context (the schools
-- table's policy has no owner exception, and the host is another district).
CREATE FUNCTION eduos_athletic_school_tz(p_district uuid, p_school uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SET search_path = public, pg_temp AS $$
DECLARE prev text := current_setting('app.district_id', true); tz text;
BEGIN
  PERFORM set_config('app.district_id', p_district::text, true);
  SELECT z.name INTO tz FROM schools s JOIN pg_timezone_names z ON z.name = s.timezone WHERE s.id = p_school AND s.district_id = p_district;
  PERFORM set_config('app.district_id', coalesce(prev, ''), true);
  RETURN coalesce(tz, 'UTC');
END $$;
-- Midnight after the game day, in the host school's time.
CREATE FUNCTION eduos_athletic_card_expiry(h athletic_cross_district_games) RETURNS timestamptz
LANGUAGE sql VOLATILE SET search_path = public, pg_temp AS $$
  SELECT ((h.proposed_starts_at AT TIME ZONE x.tz)::date + 1)::timestamp AT TIME ZONE x.tz
    FROM (SELECT eduos_athletic_school_tz(h.district_id, h.school_id) AS tz) x
$$;
-- The game day in a school's own time.
CREATE FUNCTION eduos_athletic_game_day(g athletic_cross_district_games) RETURNS date
LANGUAGE sql VOLATILE SET search_path = public, pg_temp AS $$
  SELECT (g.proposed_starts_at AT TIME ZONE eduos_athletic_school_tz(g.district_id, g.school_id))::date
$$;
-- The caller may send cards for this game: the traveling school's nurse or athletic trainer.
CREATE FUNCTION eduos_athletic_card_sender(g athletic_cross_district_games) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT g.id IS NOT NULL AND g.district_id = eduos_ctx_district() AND NOT g.is_host AND g.school_id = eduos_ctx_school()
     AND coalesce(eduos_ctx_role(), '') IN ('nurse','athletic_trainer')
$$;
-- The caller may read the cards for this game: the host school's athletic director or the trainer assigned to it.
CREATE FUNCTION eduos_athletic_card_receiver(g athletic_cross_district_games) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT g.id IS NOT NULL AND g.district_id = eduos_ctx_district() AND g.is_host AND (eduos_is_athletic_director(g.school_id)
    OR (coalesce(eduos_ctx_role(), '') = 'athletic_trainer' AND g.school_id = eduos_ctx_school()
        AND EXISTS (SELECT 1 FROM athletic_game_trainers a WHERE a.district_id = g.district_id AND a.game_id = g.id AND a.trainer_user_id = eduos_ctx_user())))
$$;
-- Why this learner's cards can't go to this game now (null when they can).
CREATE FUNCTION eduos_athletic_card_send_refusal(g athletic_cross_district_games, p_student uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SET search_path = public, pg_temp AS $$
DECLARE h athletic_cross_district_games := eduos_athletic_game_pair(g);
BEGIN
  IF NOT eduos_athletic_card_sender(g) THEN RETURN 'game_not_found'; END IF;
  IF NOT eduos_athletic_game_agreed(g) OR NOT eduos_athletic_game_agreed(h) OR NOT h.is_host THEN RETURN 'game_not_agreed'; END IF;
  IF NOT eduos_athletic_exchange_on(g.district_id) OR NOT eduos_athletic_exchange_on(h.district_id) THEN RETURN 'exchange_not_enabled'; END IF;
  IF now() >= eduos_athletic_card_expiry(h) THEN RETURN 'game_over'; END IF;
  IF NOT EXISTS (SELECT 1 FROM students s WHERE s.id = p_student AND s.district_id = g.district_id AND s.school_id = g.school_id)
     OR NOT EXISTS (SELECT 1 FROM activity_roster_entries r JOIN athletic_team_registrations t ON t.activity_id = r.activity_id AND t.district_id = r.district_id
                     WHERE t.id = g.registration_id AND r.district_id = g.district_id AND r.school_id = g.school_id AND r.student_id = p_student AND r.status = 'active') THEN
    RETURN 'not_on_team';
  END IF;
  IF NOT eduos_sports_slip_granted(g.district_id, p_student, eduos_athletic_game_day(g)) THEN RETURN 'slip_not_signed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM ho_care_plans p WHERE p.district_id = g.district_id AND p.student_id = p_student AND eduos_ho_card_shareable(p)) THEN
    RETURN 'no_shared_card';
  END IF;
  RETURN NULL;
END $$;
-- A sent card may still show at the host: both games agreed, both districts
-- opted in, the plan still active and shared, the slip still signed.
CREATE FUNCTION eduos_athletic_card_still_valid(p_card uuid, p_from uuid) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM athletic_sent_medical_cards s
      JOIN athletic_cross_district_games g ON g.id = s.game_id AND g.district_id = s.district_id
      JOIN ho_care_plans p ON p.id = s.care_plan_id AND p.district_id = s.district_id AND p.student_id = s.student_id
     WHERE s.id = p_card AND s.district_id = p_from AND eduos_athletic_game_agreed(g) AND eduos_athletic_game_agreed(eduos_athletic_game_pair(g))
       AND eduos_athletic_exchange_on(g.district_id) AND eduos_athletic_exchange_on(g.other_district_id)
       AND eduos_ho_card_shareable(p) AND eduos_sports_slip_granted(s.district_id, s.student_id, s.game_day))
$$;
CREATE FUNCTION eduos_athletic_card_log(p_school uuid, p_student uuid, p_type text, p_record uuid, p_rows integer) RETURNS void
LANGUAGE sql SET search_path = public, pg_temp AS $$
  INSERT INTO ho_read_log(district_id, school_id, user_id, role, student_id, record_type, record_id, rows_read)
  VALUES (eduos_ctx_district(), p_school, eduos_ctx_user(), coalesce(eduos_ctx_role(), ''), p_student, p_type, p_record, p_rows)
$$;

-- ---------- the traveling school: nurse or athletic trainer ----------
-- The games the caller works on: to send cards for (the traveling school's
-- nurse or trainer), or to read them (the trainer assigned at the host).
CREATE FUNCTION eduos_athletic_medical_card_games() RETURNS TABLE(game_id uuid, side text, sport text, level text, other_school_name text,
    other_district_name text, starts_at timestamptz, expires_at timestamptz)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT g.id, CASE WHEN g.is_host THEN 'receive' ELSE 'send' END, a.title, r.level, g.other_school_name, d.name, g.proposed_starts_at,
         eduos_athletic_card_expiry(CASE WHEN g.is_host THEN g ELSE eduos_athletic_game_pair(g) END)
    FROM athletic_cross_district_games g
    JOIN athletic_team_registrations r ON r.id = g.registration_id JOIN school_activities a ON a.id = r.activity_id
    JOIN districts d ON d.id = g.other_district_id
   WHERE g.district_id = eduos_ctx_district() AND g.school_id = eduos_ctx_school()
     AND eduos_athletic_game_agreed(g) AND eduos_athletic_game_agreed(eduos_athletic_game_pair(g))
     AND ((eduos_athletic_card_sender(g) AND now() < eduos_athletic_card_expiry(eduos_athletic_game_pair(g)))
       OR (g.is_host AND coalesce(eduos_ctx_role(), '') = 'athletic_trainer' AND eduos_athletic_card_receiver(g)
           AND (now() < eduos_athletic_card_expiry(g) OR EXISTS (SELECT 1 FROM athletic_received_medical_cards c
                 WHERE c.district_id = g.district_id AND c.game_id = g.id AND c.treated_at IS NOT NULL))))
   ORDER BY g.proposed_starts_at, g.id
$$;
-- The team's athletes for a game: whether the slip is signed, how many shared
-- cards each has, and what was sent. Names and counts only; logged.
CREATE FUNCTION eduos_athletic_medical_card_athletes(p_game uuid) RETURNS TABLE(student_id uuid, name text, slip_signed boolean, cards integer,
    sent_at timestamptz, treated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g athletic_cross_district_games; n integer;
BEGIN
  SELECT * INTO g FROM athletic_cross_district_games WHERE id = p_game AND district_id = eduos_ctx_district();
  IF NOT eduos_athletic_card_sender(g) OR NOT eduos_athletic_game_agreed(g) OR NOT eduos_athletic_game_agreed(eduos_athletic_game_pair(g)) THEN
    RAISE EXCEPTION 'game_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN QUERY SELECT s.id, s.display_name, eduos_sports_slip_granted(g.district_id, s.id, eduos_athletic_game_day(g)),
      (SELECT count(*)::int FROM ho_care_plans p WHERE p.district_id = g.district_id AND p.student_id = s.id AND eduos_ho_card_shareable(p)),
      (SELECT max(x.sent_at) FROM athletic_sent_medical_cards x WHERE x.district_id = g.district_id AND x.game_id = g.id AND x.student_id = s.id),
      (SELECT max(x.treated_at) FROM athletic_sent_medical_cards x WHERE x.district_id = g.district_id AND x.game_id = g.id AND x.student_id = s.id)
    FROM activity_roster_entries e JOIN athletic_team_registrations t ON t.activity_id = e.activity_id AND t.district_id = e.district_id
    JOIN students s ON s.id = e.student_id AND s.district_id = e.district_id
   WHERE t.id = g.registration_id AND e.district_id = g.district_id AND e.school_id = g.school_id AND e.status = 'active' AND s.school_id = g.school_id
   ORDER BY s.display_name, s.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM eduos_athletic_card_log(g.school_id, NULL, 'travel_card_list', g.id, n);
END $$;
-- The learner's shared cards, ready for the server to sign; or why not.
-- The card text passes through the server to be signed; the read is logged.
CREATE FUNCTION eduos_athletic_medical_card_prepare(p_game uuid, p_student uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g athletic_cross_district_games; why text; out jsonb;
BEGIN
  SELECT * INTO g FROM athletic_cross_district_games WHERE id = p_game AND district_id = eduos_ctx_district();
  why := eduos_athletic_card_send_refusal(g, p_student);
  IF why IS NOT NULL THEN RETURN jsonb_build_object('error', why); END IF;
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('carePlanId', p.id, 'cardRef', coalesce(x.id, gen_random_uuid()), 'athleteName', s.display_name,
      'conditionName', p.condition_name, 'whatToDo', p.what_to_do, 'medicineLocation', p.medicine_location, 'whoToCall', p.who_to_call)) ORDER BY p.created_at), '[]'::jsonb)
    INTO out
    FROM ho_care_plans p JOIN students s ON s.id = p.student_id AND s.district_id = p.district_id
    LEFT JOIN athletic_sent_medical_cards x ON x.district_id = p.district_id AND x.game_id = g.id AND x.care_plan_id = p.id
   WHERE p.district_id = g.district_id AND p.student_id = p_student AND eduos_ho_card_shareable(p)
     -- A card the host marked treated stays as it was until the log is updated.
     AND (x.id IS NULL OR x.treated_at IS NULL);
  PERFORM eduos_athletic_card_log(g.school_id, p_student, 'travel_card_send', g.id, jsonb_array_length(out));
  RETURN jsonb_build_object('cards', out, 'gameRef', g.game_ref, 'challengeRef', g.challenge_ref, 'toDistrictId', g.other_district_id);
END $$;
-- Deliver one signed card to the host. Every rule is checked again here, and
-- the envelope must carry exactly the allowed keys and the plan's card as it
-- is now, so nothing else can travel.
CREATE FUNCTION eduos_athletic_medical_card_deliver(p_game uuid, p_student uuid, p_plan uuid, p_envelope jsonb, p_sha256 text, p_fingerprint text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g athletic_cross_district_games; h athletic_cross_district_games; p ho_care_plans; why text; ref uuid; prior uuid; expiry timestamptz;
BEGIN
  SELECT * INTO g FROM athletic_cross_district_games WHERE id = p_game AND district_id = eduos_ctx_district() FOR UPDATE;
  why := eduos_athletic_card_send_refusal(g, p_student);
  IF why IS NOT NULL THEN RETURN jsonb_build_object('error', why); END IF;
  h := eduos_athletic_game_pair(g);
  SELECT * INTO p FROM ho_care_plans WHERE id = p_plan AND district_id = g.district_id AND student_id = p_student;
  IF p.id IS NULL OR NOT eduos_ho_card_shareable(p) THEN RETURN jsonb_build_object('error', 'no_shared_card'); END IF;
  IF p_envelope - ARRAY['format','kind','gameRef','challengeRef','fromDistrictId','toDistrictId','sentAt','cardRef','athleteName','conditionName',
        'whatToDo','medicineLocation','whoToCall','signature'] <> '{}'::jsonb
      OR p_envelope->>'kind' IS DISTINCT FROM 'medical_card' OR p_envelope->>'gameRef' IS DISTINCT FROM g.game_ref::text
      OR p_envelope->>'challengeRef' IS DISTINCT FROM g.challenge_ref::text OR p_envelope->>'fromDistrictId' IS DISTINCT FROM g.district_id::text
      OR p_envelope->>'toDistrictId' IS DISTINCT FROM g.other_district_id::text OR p_envelope->'signature'->>'sha256' IS DISTINCT FROM p_sha256
      OR p_envelope->>'athleteName' IS DISTINCT FROM (SELECT display_name FROM students WHERE id = p_student AND district_id = g.district_id)
      OR p_envelope->>'conditionName' IS DISTINCT FROM p.condition_name OR p_envelope->>'whatToDo' IS DISTINCT FROM p.what_to_do
      OR p_envelope->>'medicineLocation' IS DISTINCT FROM p.medicine_location OR p_envelope->>'whoToCall' IS DISTINCT FROM p.who_to_call
      OR p_envelope->>'cardRef' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN jsonb_build_object('error', 'message_mismatch');
  END IF;
  ref := (p_envelope->>'cardRef')::uuid;
  SELECT id INTO prior FROM athletic_sent_medical_cards WHERE district_id = g.district_id AND game_id = g.id AND care_plan_id = p.id;
  IF ref IS DISTINCT FROM coalesce(prior, ref)
     OR (prior IS NULL AND (EXISTS (SELECT 1 FROM athletic_sent_medical_cards WHERE id = ref) OR EXISTS (SELECT 1 FROM athletic_received_medical_cards WHERE id = ref))) THEN
    RETURN jsonb_build_object('error', 'message_mismatch');
  END IF;
  IF EXISTS (SELECT 1 FROM athletic_received_medical_cards WHERE id = ref AND treated_at IS NOT NULL) THEN RETURN jsonb_build_object('error', 'card_treated'); END IF;
  expiry := eduos_athletic_card_expiry(h);
  -- UPDATE, then INSERT (never ON CONFLICT on rows a policy hides).
  UPDATE athletic_sent_medical_cards SET sent_by = eduos_ctx_user(), sent_at = now(), expires_at = expiry, game_day = eduos_athletic_game_day(g) WHERE id = ref;
  IF NOT FOUND THEN
    INSERT INTO athletic_sent_medical_cards(id, district_id, game_id, school_id, student_id, care_plan_id, game_day, sent_by, expires_at)
      VALUES (ref, g.district_id, g.id, g.school_id, p_student, p.id, eduos_athletic_game_day(g), eduos_ctx_user(), expiry);
  END IF;
  UPDATE athletic_received_medical_cards SET athlete_name = p_envelope->>'athleteName', condition_name = p.condition_name, what_to_do = p.what_to_do,
      medicine_location = p.medicine_location, who_to_call = p.who_to_call, sha256 = p_sha256, sender_fingerprint = p_fingerprint, received_at = now(), expires_at = expiry
   WHERE id = ref AND district_id = h.district_id;
  IF NOT FOUND THEN
    INSERT INTO athletic_received_medical_cards(id, district_id, game_id, school_id, from_district_id, athlete_name, condition_name, what_to_do,
        medicine_location, who_to_call, sha256, sender_fingerprint, expires_at)
      VALUES (ref, h.district_id, h.id, h.school_id, g.district_id, p_envelope->>'athleteName', p.condition_name, p.what_to_do,
        p.medicine_location, p.who_to_call, p_sha256, p_fingerprint, expiry);
  END IF;
  -- Audited in the host district without the athlete's name or anything on the card.
  PERFORM eduos_athletic_challenge_audit(h.district_id, 'received_medical_card', h.id::text,
    'from=' || (SELECT name FROM districts WHERE id = g.district_id) || ';card=' || ref || ';sha256=' || p_sha256);
  RETURN jsonb_build_object('delivered', true, 'cardRef', ref);
END $$;

-- ---------- the host school: athletic director or assigned trainer ----------
CREATE FUNCTION eduos_athletic_medical_cards(p_game uuid) RETURNS TABLE(id uuid, athlete_name text, condition_name text, what_to_do text,
    medicine_location text, who_to_call text, received_at timestamptz, expires_at timestamptz, treated_at timestamptz, treated_by text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g athletic_cross_district_games; n integer;
BEGIN
  SELECT * INTO g FROM athletic_cross_district_games x WHERE x.id = p_game AND x.district_id = eduos_ctx_district();
  IF NOT eduos_athletic_card_receiver(g) THEN RAISE EXCEPTION 'game_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN QUERY SELECT c.id, c.athlete_name, c.condition_name, c.what_to_do, c.medicine_location, c.who_to_call, c.received_at, c.expires_at, c.treated_at, u.display_name
    FROM athletic_received_medical_cards c LEFT JOIN users u ON u.id = c.treated_by
   WHERE c.district_id = g.district_id AND c.game_id = g.id
     AND (c.treated_at IS NOT NULL OR (c.expires_at > now() AND eduos_athletic_card_still_valid(c.id, c.from_district_id)))
   ORDER BY c.athlete_name, c.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM eduos_athletic_card_log(g.school_id, NULL, 'travel_cards', g.id, n);
END $$;
-- The host marks an athlete treated: the card stays until the home school's
-- nurse marks the medical log updated. The home nurses get an in-app notice
-- with the athlete's first name, the game and nothing about health.
CREATE FUNCTION eduos_athletic_medical_card_treated(p_card uuid) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c athletic_received_medical_cards; g athletic_cross_district_games; s athletic_sent_medical_cards; t_at timestamptz := now(); msg text; host_school text;
BEGIN
  SELECT * INTO c FROM athletic_received_medical_cards x WHERE x.id = p_card AND x.district_id = eduos_ctx_district() FOR UPDATE;
  SELECT * INTO g FROM athletic_cross_district_games x WHERE x.id = c.game_id AND x.district_id = c.district_id;
  IF c.id IS NULL OR NOT eduos_athletic_card_receiver(g) THEN RAISE EXCEPTION 'card_not_found' USING ERRCODE = 'P0002'; END IF;
  IF c.treated_at IS NOT NULL THEN RAISE EXCEPTION 'already_treated' USING ERRCODE = 'P0001'; END IF;
  IF c.expires_at <= now() OR NOT eduos_athletic_card_still_valid(c.id, c.from_district_id) THEN RAISE EXCEPTION 'card_not_found' USING ERRCODE = 'P0002'; END IF;
  UPDATE athletic_received_medical_cards x SET treated_at = t_at, treated_by = eduos_ctx_user() WHERE x.id = c.id;
  UPDATE athletic_sent_medical_cards x SET treated_at = t_at WHERE x.id = c.id AND x.district_id = c.from_district_id RETURNING * INTO s;
  -- The home district's learner, nurses and notification outbox are read and
  -- written in that district's context (their policies have no owner exception).
  SELECT name INTO host_school FROM schools WHERE id = g.school_id AND district_id = g.district_id;
  PERFORM set_config('app.district_id', s.district_id::text, true);
  msg := split_part(btrim((SELECT display_name FROM students WHERE id = s.student_id AND district_id = s.district_id)), ' ', 1)
    || ' needs a log update after the game at ' || host_school || ' on ' || to_char(s.game_day, 'Mon FMDD') || '. Open EduOS to see it.';
  INSERT INTO notification_outbox(district_id, school_id, recipient_user_id, channel, kind, title, body, ref_type, ref_id, status, delivered_at)
    SELECT DISTINCT s.district_id, s.school_id, m.user_id, 'in_app', 'health', 'Traveling team', left(msg, 500), 'athletic_medical_card', c.id, 'delivered', now()
      FROM memberships m WHERE m.district_id = s.district_id AND m.school_id = s.school_id AND m.role = 'nurse' AND m.status = 'active';
  PERFORM set_config('app.district_id', c.district_id::text, true);
  PERFORM eduos_athletic_challenge_audit(s.district_id, 'medical_card_follow_up', s.game_id::text,
    'from=' || (SELECT name FROM districts WHERE id = c.district_id) || ';card=' || c.id);
  RETURN t_at;
END $$;

-- ---------- the home school's nurse: follow-ups ----------
CREATE FUNCTION eduos_athletic_medical_card_follow_ups() RETURNS TABLE(id uuid, student_id uuid, athlete_name text, game_id uuid, other_school_name text,
    starts_at timestamptz, treated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF coalesce(eduos_ctx_role(), '') <> 'nurse' THEN RETURN; END IF;
  RETURN QUERY SELECT x.id, x.student_id, s.display_name, x.game_id, g.other_school_name, g.proposed_starts_at, x.treated_at
    FROM athletic_sent_medical_cards x JOIN students s ON s.id = x.student_id AND s.district_id = x.district_id
    JOIN athletic_cross_district_games g ON g.id = x.game_id AND g.district_id = x.district_id
   WHERE x.district_id = eduos_ctx_district() AND x.school_id = eduos_ctx_school() AND x.treated_at IS NOT NULL AND eduos_ho_nurse_of(x.student_id)
   ORDER BY x.treated_at, x.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM eduos_athletic_card_log(eduos_ctx_school(), NULL, 'travel_card_follow_ups', NULL, n);
END $$;
-- The home nurse updated the learner's log: both sides' rows are deleted.
CREATE FUNCTION eduos_athletic_medical_card_log_updated(p_card uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s athletic_sent_medical_cards;
BEGIN
  SELECT * INTO s FROM athletic_sent_medical_cards x WHERE x.id = p_card AND x.district_id = eduos_ctx_district() FOR UPDATE;
  IF s.id IS NULL OR coalesce(eduos_ctx_role(), '') <> 'nurse' OR s.school_id <> eduos_ctx_school() OR NOT eduos_ho_nurse_of(s.student_id) THEN
    RAISE EXCEPTION 'card_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF s.treated_at IS NULL THEN RAISE EXCEPTION 'not_treated' USING ERRCODE = 'P0001'; END IF;
  DELETE FROM athletic_received_medical_cards WHERE id = s.id;
  DELETE FROM athletic_sent_medical_cards WHERE id = s.id;
  RETURN s.student_id;
END $$;

-- ---------- the host athletic director: the game's trainer ----------
CREATE FUNCTION eduos_athletic_game_trainer(p_game uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g athletic_cross_district_games;
BEGIN
  SELECT * INTO g FROM athletic_cross_district_games WHERE id = p_game AND district_id = eduos_ctx_district();
  IF g.id IS NULL OR NOT g.is_host OR NOT eduos_is_athletic_director(g.school_id) OR NOT eduos_athletic_game_agreed(g) THEN
    RAISE EXCEPTION 'game_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'trainer', (SELECT jsonb_build_object('id', u.id, 'name', u.display_name) FROM athletic_game_trainers a JOIN users u ON u.id = a.trainer_user_id
                 WHERE a.district_id = g.district_id AND a.game_id = g.id),
    'candidates', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.display_name) ORDER BY u.display_name, u.id)
                  FROM users u WHERE u.id IN (SELECT m.user_id FROM memberships m WHERE m.district_id = g.district_id AND m.school_id = g.school_id
                                               AND m.role = 'athletic_trainer' AND m.status = 'active')), '[]'::jsonb));
END $$;
CREATE FUNCTION eduos_athletic_game_trainer_set(p_game uuid, p_trainer uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g athletic_cross_district_games;
BEGIN
  SELECT * INTO g FROM athletic_cross_district_games WHERE id = p_game AND district_id = eduos_ctx_district() FOR UPDATE;
  IF g.id IS NULL OR NOT g.is_host OR NOT eduos_is_athletic_director(g.school_id) OR NOT eduos_athletic_game_agreed(g) THEN
    RAISE EXCEPTION 'game_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF p_trainer IS NULL THEN
    DELETE FROM athletic_game_trainers WHERE district_id = g.district_id AND game_id = g.id;
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = p_trainer AND m.district_id = g.district_id AND m.school_id = g.school_id
                  AND m.role = 'athletic_trainer' AND m.status = 'active') THEN
    RAISE EXCEPTION 'not_a_trainer_at_this_school' USING ERRCODE = 'P0001';
  END IF;
  UPDATE athletic_game_trainers SET trainer_user_id = p_trainer, assigned_by = eduos_ctx_user(), assigned_at = now()
   WHERE district_id = g.district_id AND game_id = g.id;
  IF NOT FOUND THEN
    INSERT INTO athletic_game_trainers(district_id, game_id, school_id, trainer_user_id, assigned_by) VALUES (g.district_id, g.id, g.school_id, p_trainer, eduos_ctx_user());
  END IF;
END $$;

-- ---------- retention (src/retention.js feature loop; a legal hold stops it) ----------
-- Untreated cards go once the game day is over, at the host and at home.
CREATE FUNCTION eduos_retention_feature_medical_cards(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := nullif(current_setting('app.district_id', true), '')::uuid; a int; b int;
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'app.district_id is required'; END IF;
  DELETE FROM athletic_received_medical_cards WHERE district_id = d AND treated_at IS NULL AND expires_at <= now();
  GET DIAGNOSTICS a = ROW_COUNT;
  DELETE FROM athletic_sent_medical_cards WHERE district_id = d AND treated_at IS NULL AND expires_at <= now();
  GET DIAGNOSTICS b = ROW_COUNT;
  RETURN jsonb_build_object('athletic_received_medical_cards', a, 'athletic_sent_medical_cards', b);
END $$;

REVOKE ALL ON FUNCTION eduos_athletic_game_agreed(athletic_cross_district_games), eduos_athletic_game_pair(athletic_cross_district_games),
  eduos_athletic_school_tz(uuid, uuid), eduos_athletic_card_expiry(athletic_cross_district_games), eduos_athletic_game_day(athletic_cross_district_games),
  eduos_athletic_card_sender(athletic_cross_district_games), eduos_athletic_card_receiver(athletic_cross_district_games),
  eduos_athletic_card_send_refusal(athletic_cross_district_games, uuid), eduos_athletic_card_still_valid(uuid, uuid),
  eduos_athletic_card_log(uuid, uuid, text, uuid, integer), eduos_athletic_medical_card_games(), eduos_athletic_medical_card_athletes(uuid),
  eduos_athletic_medical_card_prepare(uuid, uuid), eduos_athletic_medical_card_deliver(uuid, uuid, uuid, jsonb, text, text),
  eduos_athletic_medical_cards(uuid), eduos_athletic_medical_card_treated(uuid), eduos_athletic_medical_card_follow_ups(),
  eduos_athletic_medical_card_log_updated(uuid), eduos_athletic_game_trainer(uuid), eduos_athletic_game_trainer_set(uuid, uuid),
  eduos_retention_feature_medical_cards(jsonb) FROM PUBLIC;
