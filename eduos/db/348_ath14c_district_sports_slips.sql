-- ATH-14 part C, step B: the district sports slip (owner decision 2, Mathew,
-- 20 December 2026: "District sports slip";
-- docs/ATH-14-ATHLETIC-DIRECTOR-DASHBOARD-REQUIREMENTS.md, section 7d).
--
--   * The district office's superintendent writes one slip per season. It
--     carries the district's own sharing statement: what travels to another
--     district for a game away (the HO-02 action card only) and who sees it.
--     Its text is fixed once written; a new version for the season replaces it,
--     and guardians answer again.
--   * A parent or guardian (custody restrictions applied) signs it for their
--     own child, with their typed name. Each signature keeps the exact
--     statement, its version and its SHA-256, the signer and the time. The
--     latest answer for the child on the slip counts. Signatures are append-only.
--   * The same pattern as the activity permission slips (db/060), as its own
--     small tables: a district slip has no school, activity or due date.
--   * Definer-only, like the Health Office: the runtime role has no table access.

CREATE TABLE district_sports_slips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  version integer NOT NULL CHECK (version >= 1),
  season_name text NOT NULL CHECK (length(btrim(season_name)) BETWEEN 2 AND 80),
  season_starts_on date NOT NULL,
  season_ends_on date NOT NULL,
  statement text NOT NULL CHECK (length(btrim(statement)) BETWEEN 20 AND 4000),
  statement_sha256 text NOT NULL CHECK (statement_sha256 ~ '^[a-f0-9]{64}$'),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES users(id),
  closed_at timestamptz,
  UNIQUE (district_id, version),
  UNIQUE (district_id, id),
  CHECK (isfinite(season_starts_on) AND isfinite(season_ends_on) AND season_ends_on >= season_starts_on AND season_ends_on - season_starts_on <= 366),
  CHECK ((status = 'closed') = (closed_at IS NOT NULL) AND (closed_by IS NULL) = (closed_at IS NULL))
);

CREATE TABLE district_sports_slip_signatures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  slip_id uuid NOT NULL,
  student_id uuid NOT NULL,
  guardian_user_id uuid NOT NULL REFERENCES users(id),
  decision text NOT NULL CHECK (decision IN ('granted','declined')),
  signed_name text NOT NULL CHECK (length(btrim(signed_name)) BETWEEN 2 AND 120),
  -- What the guardian read, kept with the signature.
  statement text NOT NULL,
  statement_version integer NOT NULL,
  statement_sha256 text NOT NULL CHECK (statement_sha256 ~ '^[a-f0-9]{64}$'),
  signed_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (district_id, slip_id) REFERENCES district_sports_slips(district_id, id),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id)
);
CREATE INDEX district_sports_slip_signatures_latest ON district_sports_slip_signatures(district_id, slip_id, student_id, signed_at DESC);

-- The text is fixed once written; only closing changes a slip.
CREATE FUNCTION eduos_sports_slip_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'district sports slips are not deleted'; END IF;
  IF to_jsonb(NEW) - ARRAY['status','closed_by','closed_at'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['status','closed_by','closed_at']
     OR OLD.status <> 'open' THEN
    RAISE EXCEPTION 'a district sports slip''s text is fixed; write a new version' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER district_sports_slip_guard BEFORE UPDATE OR DELETE ON district_sports_slips FOR EACH ROW EXECUTE FUNCTION eduos_sports_slip_guard();
CREATE TRIGGER district_sports_slip_signatures_append_only BEFORE UPDATE OR DELETE ON district_sports_slip_signatures
  FOR EACH ROW EXECUTE FUNCTION eduos_ho_append_only();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['district_sports_slips','district_sports_slip_signatures'] LOOP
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

-- ---------- the superintendent ----------
CREATE FUNCTION eduos_sports_slip_write(p_season text, p_starts date, p_ends date, p_statement text) RETURNS district_sports_slips
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s district_sports_slips;
BEGIN
  IF (coalesce(eduos_ctx_role(), '') = 'superintendent' AND eduos_ctx_school() IS NULL) IS NOT TRUE THEN
    RAISE EXCEPTION 'district_superintendent_only' USING ERRCODE = '42501';
  END IF;
  -- One writer at a time per district, so versions don't collide.
  PERFORM pg_advisory_xact_lock(hashtextextended('district_sports_slips:' || eduos_ctx_district(), 0));
  INSERT INTO district_sports_slips(district_id, version, season_name, season_starts_on, season_ends_on, statement, statement_sha256, created_by)
    VALUES (eduos_ctx_district(),
      coalesce((SELECT max(version) FROM district_sports_slips WHERE district_id = eduos_ctx_district()), 0) + 1,
      btrim(p_season), p_starts, p_ends, btrim(p_statement), encode(sha256(convert_to(btrim(p_statement), 'UTF8')), 'hex'), eduos_ctx_user())
    RETURNING * INTO s;
  -- A new version for overlapping days replaces the earlier ones: guardians answer the new words.
  UPDATE district_sports_slips SET status = 'closed', closed_by = eduos_ctx_user(), closed_at = now()
   WHERE district_id = s.district_id AND id <> s.id AND status = 'open'
     AND season_starts_on <= s.season_ends_on AND season_ends_on >= s.season_starts_on;
  RETURN s;
END $$;
CREATE FUNCTION eduos_sports_slip_close(p_slip uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF (coalesce(eduos_ctx_role(), '') = 'superintendent' AND eduos_ctx_school() IS NULL) IS NOT TRUE THEN
    RAISE EXCEPTION 'district_superintendent_only' USING ERRCODE = '42501';
  END IF;
  UPDATE district_sports_slips SET status = 'closed', closed_by = eduos_ctx_user(), closed_at = now()
   WHERE id = p_slip AND district_id = eduos_ctx_district() AND status = 'open';
  RETURN FOUND;
END $$;
-- The district's slips with how many learners have each answer (no names).
CREATE FUNCTION eduos_sports_slips() RETURNS TABLE(id uuid, version integer, season_name text, season_starts_on date, season_ends_on date,
    statement text, statement_sha256 text, status text, created_at timestamptz, closed_at timestamptz, granted integer, declined integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.version, s.season_name, s.season_starts_on, s.season_ends_on, s.statement, s.statement_sha256, s.status, s.created_at, s.closed_at,
    (SELECT count(*) FILTER (WHERE l.decision = 'granted') FROM (SELECT DISTINCT ON (g.student_id) g.decision FROM district_sports_slip_signatures g
       WHERE g.district_id = s.district_id AND g.slip_id = s.id ORDER BY g.student_id, g.signed_at DESC, g.id DESC) l)::int,
    (SELECT count(*) FILTER (WHERE l.decision = 'declined') FROM (SELECT DISTINCT ON (g.student_id) g.decision FROM district_sports_slip_signatures g
       WHERE g.district_id = s.district_id AND g.slip_id = s.id ORDER BY g.student_id, g.signed_at DESC, g.id DESC) l)::int
    FROM district_sports_slips s
   WHERE s.district_id = eduos_ctx_district() AND coalesce(eduos_ctx_role(), '') = 'superintendent' AND eduos_ctx_school() IS NULL
   ORDER BY s.version DESC
$$;

-- ---------- families ----------
-- Each open slip whose season hasn't ended, for each of the caller's own
-- children, with the latest answer for that child.
CREATE FUNCTION eduos_sports_slip_family() RETURNS TABLE(slip_id uuid, version integer, season_name text, season_starts_on date, season_ends_on date,
    statement text, statement_sha256 text, student_id uuid, student_name text, decision text, signed_name text, signed_at timestamptz, signed_by_me boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.version, s.season_name, s.season_starts_on, s.season_ends_on, s.statement, s.statement_sha256, st.id, st.display_name,
         coalesce(g.decision, 'pending'), g.signed_name, g.signed_at, g.guardian_user_id = eduos_ctx_user()
    FROM district_sports_slips s
    JOIN students st ON st.district_id = s.district_id
    LEFT JOIN LATERAL (SELECT x.decision, x.signed_name, x.signed_at, x.guardian_user_id FROM district_sports_slip_signatures x
       WHERE x.district_id = s.district_id AND x.slip_id = s.id AND x.student_id = st.id ORDER BY x.signed_at DESC, x.id DESC LIMIT 1) g ON true
   WHERE s.district_id = eduos_ctx_district() AND s.status = 'open' AND s.season_ends_on >= current_date
     AND st.id IN (SELECT l.student_id FROM student_user_links l WHERE l.user_id = eduos_ctx_user() AND l.district_id = eduos_ctx_district()
                    AND l.status = 'active' AND l.relationship IN ('parent','guardian'))
     AND eduos_ho_guardian_of(st.id)
   ORDER BY s.season_starts_on, st.display_name, st.id
$$;
CREATE FUNCTION eduos_sports_slip_sign(p_slip uuid, p_student uuid, p_decision text, p_signed_name text, p_sha256 text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s district_sports_slips; new_id uuid;
BEGIN
  IF NOT eduos_ho_guardian_of(p_student) THEN RAISE EXCEPTION 'sports_slip_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO s FROM district_sports_slips WHERE id = p_slip AND district_id = eduos_ctx_district();
  IF s.id IS NULL THEN RAISE EXCEPTION 'sports_slip_not_found' USING ERRCODE = 'P0002'; END IF;
  IF s.status <> 'open' OR s.season_ends_on < current_date THEN RAISE EXCEPTION 'sports_slip_closed' USING ERRCODE = 'P0001'; END IF;
  IF p_sha256 IS DISTINCT FROM s.statement_sha256 THEN RAISE EXCEPTION 'sports_slip_text_changed' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO district_sports_slip_signatures(district_id, slip_id, student_id, guardian_user_id, decision, signed_name, statement, statement_version, statement_sha256)
    VALUES (s.district_id, s.id, p_student, eduos_ctx_user(), p_decision, btrim(p_signed_name), s.statement, s.version, s.statement_sha256)
    RETURNING id INTO new_id;
  RETURN new_id;
END $$;

-- ---------- for the medical action cards (definers only) ----------
-- Did a guardian sign this district's slip for this learner for the season
-- that covers this day, and is that still their latest answer?
CREATE FUNCTION eduos_sports_slip_granted(p_district uuid, p_student uuid, p_day date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce((SELECT (SELECT x.decision = 'granted' FROM district_sports_slip_signatures x
       WHERE x.district_id = s.district_id AND x.slip_id = s.id AND x.student_id = p_student ORDER BY x.signed_at DESC, x.id DESC LIMIT 1)
     FROM district_sports_slips s
    WHERE s.district_id = p_district AND s.status = 'open' AND p_day BETWEEN s.season_starts_on AND s.season_ends_on
    ORDER BY s.version DESC LIMIT 1), false)
$$;

REVOKE ALL ON FUNCTION eduos_sports_slip_guard(), eduos_sports_slip_write(text, date, date, text), eduos_sports_slip_close(uuid), eduos_sports_slips(),
  eduos_sports_slip_family(), eduos_sports_slip_sign(uuid, uuid, text, text, text), eduos_sports_slip_granted(uuid, uuid, date) FROM PUBLIC;
