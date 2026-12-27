-- ATH-14 part B slice 2: the verified score of a game between two districts, and the purge of closed
-- challenges (docs/ATH-14-ATHLETIC-DIRECTOR-DASHBOARD-REQUIREMENTS.md, section 7a rows 5 and 8).
--
--   * The host school reports the result and its district superintendent verifies it (ATH-10, db/302).
--     Only then can the host school's athletic director send it. The visiting district reads it; it
--     never reports or verifies the other district's game.
--   * A score is two team numbers and an outcome: no student, no roster, no reason.
--   * A verified result is final (ATH-10 refuses to correct one), so the score is sent once; sending
--     again repeats the same numbers. The visiting side keeps one score per game.
CREATE TABLE athletic_cross_district_scores (
  -- The receiving district, its school and its own game row.
  district_id uuid NOT NULL REFERENCES districts(id),
  game_id uuid NOT NULL REFERENCES athletic_cross_district_games(id),
  school_id uuid NOT NULL,
  other_district_id uuid NOT NULL REFERENCES districts(id),
  home_score smallint NOT NULL CHECK (home_score BETWEEN 0 AND 999),
  away_score smallint NOT NULL CHECK (away_score BETWEEN 0 AND 999),
  outcome text NOT NULL CHECK (outcome IN ('final','forfeit_by_host','forfeit_by_opponent','no_contest')),
  sent_at timestamptz NOT NULL CHECK (isfinite(sent_at)),
  envelope jsonb NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$' AND sha256 = envelope->'signature'->>'sha256'),
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (district_id, game_id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK (other_district_id <> district_id)
);

ALTER TABLE athletic_cross_district_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_cross_district_scores FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_cross_district_scores');
CREATE POLICY tenant_isolation ON athletic_cross_district_scores
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- The same readers as the game itself (db/345): its district's superintendent, the school's principal and its athletic director.
CREATE POLICY athletic_cross_district_score_read ON athletic_cross_district_scores AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL)
    OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school()) OR eduos_is_athletic_director(school_id));

-- Deliver the host's verified result for a scheduled game to the other district, replacing the last one.
-- The server builds and signs it; this checks that the caller is the host school's athletic director, that
-- the game is scheduled on both sides, that both districts are opted in, that the contest's current result is
-- verified and is the very one in the message, and that the envelope carries only its allowed keys.
CREATE FUNCTION eduos_athletic_score_deliver(p_game uuid, p_envelope jsonb, p_sha256 text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  g athletic_cross_district_games%ROWTYPE;
  t athletic_cross_district_games%ROWTYPE;
  r athletic_contest_results%ROWTYPE;
  me uuid := eduos_ctx_district();
BEGIN
  SELECT * INTO g FROM athletic_cross_district_games WHERE id = p_game AND district_id = me FOR UPDATE;
  IF NOT FOUND OR NOT eduos_is_athletic_director(g.school_id) THEN RETURN jsonb_build_object('error', 'game_not_found'); END IF;
  IF NOT g.is_host THEN RETURN jsonb_build_object('error', 'host_only'); END IF;
  IF g.status <> 'scheduled' OR g.contest_id IS NULL THEN RETURN jsonb_build_object('error', 'not_scheduled'); END IF;
  IF NOT eduos_athletic_exchange_on(me) OR NOT eduos_athletic_exchange_on(g.other_district_id) THEN
    RETURN jsonb_build_object('error', 'exchange_not_enabled');
  END IF;
  SELECT * INTO r FROM athletic_contest_results WHERE contest_id = g.contest_id AND district_id = me AND status <> 'superseded';
  IF NOT FOUND OR r.status <> 'verified' THEN RETURN jsonb_build_object('error', 'result_not_verified'); END IF;
  IF p_envelope->>'format' IS DISTINCT FROM 'eduos-athletic-challenge-1' OR jsonb_typeof(p_envelope->'signature') IS DISTINCT FROM 'object'
      OR (p_envelope->'signature') - ARRAY['alg','keyFingerprint','sha256','value','pq'] <> '{}'::jsonb
      OR p_envelope - ARRAY['format','kind','gameRef','challengeRef','fromDistrictId','toDistrictId','sentAt','homeScore','awayScore','outcome','signature'] <> '{}'::jsonb
      OR p_envelope->>'kind' IS DISTINCT FROM 'game_score' OR p_envelope->>'gameRef' IS DISTINCT FROM g.game_ref::text
      OR p_envelope->>'challengeRef' IS DISTINCT FROM g.challenge_ref::text OR p_envelope->>'fromDistrictId' IS DISTINCT FROM me::text
      OR p_envelope->>'toDistrictId' IS DISTINCT FROM g.other_district_id::text
      OR (p_envelope->>'homeScore')::int IS DISTINCT FROM r.home_score OR (p_envelope->>'awayScore')::int IS DISTINCT FROM r.away_score
      OR p_envelope->>'outcome' IS DISTINCT FROM r.outcome
      OR p_envelope->'signature'->>'sha256' IS DISTINCT FROM p_sha256 THEN
    RETURN jsonb_build_object('error', 'message_mismatch');
  END IF;
  SELECT * INTO t FROM athletic_cross_district_games
   WHERE district_id = g.other_district_id AND game_ref = g.game_ref AND other_district_id = me AND challenge_ref = g.challenge_ref;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'game_not_found'); END IF;
  IF t.status <> 'scheduled' THEN RETURN jsonb_build_object('error', 'not_scheduled'); END IF;
  -- Only the latest score is kept (UPDATE, then INSERT).
  UPDATE athletic_cross_district_scores SET home_score = r.home_score, away_score = r.away_score, outcome = r.outcome,
      sent_at = now(), envelope = p_envelope, sha256 = p_sha256, received_at = now()
   WHERE district_id = t.district_id AND game_id = t.id;
  IF NOT FOUND THEN
    INSERT INTO athletic_cross_district_scores(district_id, game_id, school_id, other_district_id, home_score, away_score, outcome, sent_at, envelope, sha256)
      VALUES (t.district_id, t.id, t.school_id, me, r.home_score, r.away_score, r.outcome, now(), p_envelope, p_sha256);
  END IF;
  PERFORM eduos_athletic_challenge_audit(t.district_id, 'received_game_score', t.id::text,
    'from=' || (SELECT name FROM districts WHERE id = me) || ';sha256=' || p_sha256);
  RETURN jsonb_build_object('delivered', true);
END $$;

-- Retention of closed exchange records (owner decision of 19 December 2026: the district's own
-- closed_retention_days). Run by the src/retention.js feature loop with app.district_id set, so a legal
-- hold stops it like every other purge. It removes:
--   * a challenge that was withdrawn or closed, or whose window passed unmatched, once that many days
--     have gone, unless a game still points at it;
--   * a declined game once that many days have gone since it was declined, with its messages, its roster
--     its score and any trainer assigned to it. A declined game that a medical card or association official
--     still points at stays.
-- A scheduled game, and its contest, are real fixtures and stay; their retention is not set here.
CREATE FUNCTION eduos_retention_feature_athletic_exchange(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := nullif(current_setting('app.district_id', true), '')::uuid; keep int; gone uuid[]; games int; chals int;
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'app.district_id is required'; END IF;
  SELECT closed_retention_days INTO keep FROM athletic_exchange_settings WHERE district_id = d;
  IF keep IS NULL THEN RETURN jsonb_build_object('athletic_games', 0, 'athletic_challenges', 0); END IF;
  SELECT coalesce(array_agg(x.id), '{}') INTO gone FROM athletic_cross_district_games x
   WHERE x.district_id = d AND x.status = 'declined' AND x.closed_at < now() - make_interval(days => keep)
     AND NOT EXISTS (SELECT 1 FROM athletic_sent_medical_cards y WHERE y.game_id = x.id)
     AND NOT EXISTS (SELECT 1 FROM athletic_received_medical_cards y WHERE y.game_id = x.id)
     AND NOT EXISTS (SELECT 1 FROM athletic_association_officials_received y WHERE (y.district_id, y.game_ref) = (x.district_id, x.game_ref));
  DELETE FROM athletic_challenge_messages WHERE game_id = ANY (gone);
  DELETE FROM athletic_cross_district_rosters WHERE game_id = ANY (gone);
  DELETE FROM athletic_cross_district_scores WHERE game_id = ANY (gone);
  DELETE FROM athletic_game_trainers WHERE game_id = ANY (gone);
  DELETE FROM athletic_cross_district_games WHERE id = ANY (gone);
  GET DIAGNOSTICS games = ROW_COUNT;
  DELETE FROM athletic_challenges c WHERE c.district_id = d
     AND ((c.status IN ('withdrawn','closed') AND coalesce(c.closed_at, c.updated_at) < now() - make_interval(days => keep))
       OR (c.status IN ('open','expired') AND c.window_to < (now() AT TIME ZONE c.school_timezone)::date - keep))
     AND NOT EXISTS (SELECT 1 FROM athletic_cross_district_games x WHERE x.district_id = c.district_id AND x.challenge_id = c.id);
  GET DIAGNOSTICS chals = ROW_COUNT;
  RETURN jsonb_build_object('athletic_games', games, 'athletic_challenges', chals);
END $$;

REVOKE ALL ON FUNCTION eduos_athletic_score_deliver(uuid,jsonb,text), eduos_retention_feature_athletic_exchange(jsonb) FROM PUBLIC;
