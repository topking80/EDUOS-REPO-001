-- ATH-14 part B slice 3: the other team's roster as name and eligible only, for
-- an agreed game between two districts, and only while the sending district's
-- superintendent shares eligibility ("District decides", 20 December 2026;
-- docs/ATH-14-ATHLETIC-DIRECTOR-DASHBOARD-REQUIREMENTS.md, section 7b).
--
--   * Off by default: share_eligibility on the district's exchange settings.
--   * The sending school's athletic director shares; the server computes each
--     athlete's status from the district's own rules and sends only name and
--     eligible (pending athletes are left out). The receiving school's athletic
--     director alone reads it: not its principal, superintendent or anyone else.
--   * The receiving side keeps only the latest roster per game. It isn't in the
--     message log, which the other district's leaders can read.
--   * Separate from SPORT-05 attestations to a state association.

ALTER TABLE athletic_exchange_settings ADD COLUMN share_eligibility boolean NOT NULL DEFAULT false;

CREATE TABLE athletic_cross_district_rosters (
  -- The receiving district, its school and its own game row.
  district_id uuid NOT NULL REFERENCES districts(id),
  game_id uuid NOT NULL REFERENCES athletic_cross_district_games(id),
  school_id uuid NOT NULL,
  other_district_id uuid NOT NULL REFERENCES districts(id),
  as_of timestamptz NOT NULL CHECK (isfinite(as_of)),
  athletes jsonb NOT NULL,
  envelope jsonb NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$' AND sha256 = envelope->'signature'->>'sha256'),
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (district_id, game_id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK (other_district_id <> district_id),
  -- Each athlete is exactly {name, eligible}: nothing else can be stored.
  CONSTRAINT roster_two_fields CHECK (jsonb_typeof(athletes) = 'array' AND jsonb_array_length(athletes) <= 500
    AND NOT jsonb_path_exists(athletes, 'lax $[*] ? (@.type() != "object" || !(exists(@.name ? (@.type() == "string")))
      || !(exists(@.eligible ? (@.type() == "boolean"))))')
    AND NOT jsonb_path_exists(athletes, 'lax $[*].keyvalue() ? (@.key != "name" && @.key != "eligible")')
    AND athletes = envelope->'athletes')
);

ALTER TABLE athletic_cross_district_rosters ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_cross_district_rosters FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_cross_district_rosters');
CREATE POLICY tenant_isolation ON athletic_cross_district_rosters
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY athletic_cross_district_roster_read ON athletic_cross_district_rosters AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_is_athletic_director(school_id));

-- Does this district share eligibility with other districts now? Answers an
-- athletic director only (the receiving side checks before showing a roster).
CREATE FUNCTION eduos_athletic_eligibility_shared(p_district uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_is_athletic_director(eduos_ctx_school()) AND eduos_athletic_exchange_on(p_district)
     AND EXISTS (SELECT 1 FROM athletic_exchange_settings s WHERE s.district_id = p_district AND s.share_eligibility)
$$;

-- Deliver the caller's team roster for an agreed game to the other district,
-- replacing the last one. The server builds and signs it; this checks that the
-- caller is the game's athletic director, that the game is agreed, that both
-- districts are opted in, that this district shares eligibility, and that the
-- envelope describes this game and carries only its allowed keys.
CREATE FUNCTION eduos_athletic_roster_deliver(p_game uuid, p_envelope jsonb, p_sha256 text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  g athletic_cross_district_games%ROWTYPE;
  t athletic_cross_district_games%ROWTYPE;
  me uuid := eduos_ctx_district();
BEGIN
  SELECT * INTO g FROM athletic_cross_district_games WHERE id = p_game AND district_id = me;
  IF NOT FOUND OR NOT eduos_is_athletic_director(g.school_id) THEN RETURN jsonb_build_object('error', 'game_not_found'); END IF;
  IF g.status = 'declined' OR num_nonnulls(g.own_confirmed_at, g.other_confirmed_at, g.own_approved_at, g.other_approved_at) <> 4 THEN
    RETURN jsonb_build_object('error', 'game_not_agreed');
  END IF;
  IF NOT eduos_athletic_exchange_on(me) OR NOT eduos_athletic_exchange_on(g.other_district_id) THEN
    RETURN jsonb_build_object('error', 'exchange_not_enabled');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM athletic_exchange_settings s WHERE s.district_id = me AND s.share_eligibility) THEN
    RETURN jsonb_build_object('error', 'eligibility_sharing_off');
  END IF;
  IF p_envelope - ARRAY['format','kind','gameRef','challengeRef','fromDistrictId','toDistrictId','sentAt','asOf','athletes','signature'] <> '{}'::jsonb
      OR p_envelope->>'kind' IS DISTINCT FROM 'eligibility_roster' OR p_envelope->>'gameRef' IS DISTINCT FROM g.game_ref::text
      OR p_envelope->>'challengeRef' IS DISTINCT FROM g.challenge_ref::text OR p_envelope->>'fromDistrictId' IS DISTINCT FROM me::text
      OR p_envelope->>'toDistrictId' IS DISTINCT FROM g.other_district_id::text
      OR p_envelope->'signature'->>'sha256' IS DISTINCT FROM p_sha256 THEN
    RETURN jsonb_build_object('error', 'message_mismatch');
  END IF;
  SELECT * INTO t FROM athletic_cross_district_games
   WHERE district_id = g.other_district_id AND game_ref = g.game_ref AND other_district_id = me AND challenge_ref = g.challenge_ref;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'game_not_found'); END IF;
  IF t.status = 'declined' THEN RETURN jsonb_build_object('error', 'game_not_agreed'); END IF;
  -- Only the latest roster is kept (UPDATE, then INSERT).
  UPDATE athletic_cross_district_rosters SET as_of = (p_envelope->>'asOf')::timestamptz, athletes = p_envelope->'athletes',
      envelope = p_envelope, sha256 = p_sha256, received_at = now()
   WHERE district_id = t.district_id AND game_id = t.id;
  IF NOT FOUND THEN
    INSERT INTO athletic_cross_district_rosters(district_id, game_id, school_id, other_district_id, as_of, athletes, envelope, sha256)
      VALUES (t.district_id, t.id, t.school_id, me, (p_envelope->>'asOf')::timestamptz, p_envelope->'athletes', p_envelope, p_sha256);
  END IF;
  PERFORM eduos_athletic_challenge_audit(t.district_id, 'received_eligibility_roster', t.id::text,
    'from=' || (SELECT name FROM districts WHERE id = me) || ';sha256=' || p_sha256);
  RETURN jsonb_build_object('delivered', true);
END $$;

-- The superintendent stopped sharing: remove this district's rosters from
-- every other district. Returns how many were removed.
CREATE FUNCTION eduos_athletic_roster_withdraw_all() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL) IS NOT TRUE THEN
    RAISE EXCEPTION 'district superintendent only' USING ERRCODE = '42501';
  END IF;
  DELETE FROM athletic_cross_district_rosters WHERE other_district_id = eduos_ctx_district();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION eduos_athletic_eligibility_shared(uuid), eduos_athletic_roster_deliver(uuid,jsonb,text),
  eduos_athletic_roster_withdraw_all() FROM PUBLIC;
