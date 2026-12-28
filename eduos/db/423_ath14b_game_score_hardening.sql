-- ATH-14 part B slice 2, hardening after review (db/421).
--
--   * A score that isn't a plain number (text, a huge value, a fraction) made the cast to int fail with a
--     raw database error instead of the usual message_mismatch. The numbers are now compared as text
--     against the verified result's own, so nothing is cast.
--   * The retention purge deleted scores by game id alone. Every score of a district's games is that
--     district's own, so this changes nothing today; it now also says so (district_id = d), and a score
--     that did not belong would stop the purge on the foreign key instead of being deleted silently.
-- Both functions are replaced with the same names and arguments, so the grants in
-- runtime_grants.template.sql stay as they are.
CREATE OR REPLACE FUNCTION eduos_athletic_score_deliver(p_game uuid, p_envelope jsonb, p_sha256 text) RETURNS jsonb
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
      OR jsonb_typeof(p_envelope->'homeScore') IS DISTINCT FROM 'number' OR jsonb_typeof(p_envelope->'awayScore') IS DISTINCT FROM 'number'
      OR p_envelope->>'homeScore' IS DISTINCT FROM r.home_score::text OR p_envelope->>'awayScore' IS DISTINCT FROM r.away_score::text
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
CREATE OR REPLACE FUNCTION eduos_retention_feature_athletic_exchange(p jsonb) RETURNS jsonb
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
  DELETE FROM athletic_cross_district_scores WHERE district_id = d AND game_id = ANY (gone);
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
