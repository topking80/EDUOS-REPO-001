-- TRN-06 slice 1: bus eligibility rules and decisions (docs/TRN-06-TRANSPORTATION-ELIGIBILITY-REQUIREMENTS.md,
-- section 12 item 1; the owner answered "Use all 12" on 23 December 2026).
-- * The superintendent sets the district's rules: a walking limit in miles per grade (a band is the grades
--   that share a limit), the hazard and program lists, courtesy riders on or off (off to start), and whether
--   putting a learner on a route warns or refuses without a current decision (Q5).
-- * No rules row means "warn", so districts already on EduOS start on warn; src/bootstrap-district.js
--   gives a new district a row that says "require".
-- * A transport manager (the principal or vice principal at the learner's school, the superintendent at any
--   school) records a decision per learner and school year. Decisions are append-only: a correction adds a
--   row and the latest for the learner, school and year is the answer. A decision lasts one school year (Q8).
-- * The distance is the walking distance the manager measured and typed (Q3). Nothing here takes a
--   location, and nothing reads stop coordinates or the bus position.
-- * A decision never assigns or revokes a rider (Q4). Only the db/231 guard reads it, to refuse a new rider
--   under "require".
-- * Decisions are kept for the school year plus RETENTION_TRANSPORT_DAYS and go with the learner's records
--   (db/203's sweep covers the student_id column).
CREATE FUNCTION eduos_trn_valid_limits(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_typeof(p) = 'object' AND NOT EXISTS (SELECT FROM jsonb_each(p) e
    WHERE e.key <> ALL (ARRAY['PK','K','1','2','3','4','5','6','7','8','9','10','11','12'])
      OR jsonb_typeof(e.value) <> 'number' OR e.value::text::numeric <= 0 OR e.value::text::numeric > 100
      OR e.value::text::numeric <> round(e.value::text::numeric, 2))
$$;

CREATE TABLE transport_eligibility_rules (
  district_id uuid PRIMARY KEY REFERENCES districts(id),
  distance_limits jsonb NOT NULL DEFAULT '{}' CHECK (eduos_trn_valid_limits(distance_limits)),
  hazards text[] NOT NULL DEFAULT '{}' CHECK (cardinality(hazards) <= 50 AND array_position(hazards, NULL) IS NULL
    AND (cardinality(hazards) = 0 OR array_to_string(hazards, E'\n') ~ '^[^[:cntrl:]]{1,80}(\n[^[:cntrl:]]{1,80})*$')),
  programs text[] NOT NULL DEFAULT '{}' CHECK (cardinality(programs) <= 50 AND array_position(programs, NULL) IS NULL
    AND (cardinality(programs) = 0 OR array_to_string(programs, E'\n') ~ '^[^[:cntrl:]]{1,80}(\n[^[:cntrl:]]{1,80})*$')),
  courtesy_allowed boolean NOT NULL DEFAULT false,
  rider_check text NOT NULL DEFAULT 'warn' CHECK (rider_check IN ('warn','require')),
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE transport_eligibility_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  FOREIGN KEY (district_id,school_id) REFERENCES schools(district_id,id),
  FOREIGN KEY (district_id,student_id) REFERENCES students(district_id,id),
  school_year text NOT NULL CHECK (school_year ~ '^[0-9]{4}-[0-9]{4}$' AND right(school_year,4)::int = left(school_year,4)::int + 1),
  outcome text NOT NULL CHECK (outcome IN ('eligible','not_eligible')),
  basis text CHECK (basis IN ('distance','hazard','program','courtesy')),
  basis_name text CHECK (basis_name ~ '^[^[:cntrl:]]{1,80}$'),
  distance_miles numeric(5,2) CHECK (distance_miles BETWEEN 0 AND 100),
  decided_by uuid NOT NULL REFERENCES users(id),
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((outcome = 'eligible') = (basis IS NOT NULL)),
  CHECK (CASE WHEN basis IN ('hazard','program') THEN basis_name IS NOT NULL ELSE basis_name IS NULL END),
  CHECK (basis IS DISTINCT FROM 'distance' OR distance_miles IS NOT NULL)
);
CREATE INDEX transport_eligibility_decisions_latest
  ON transport_eligibility_decisions(district_id,student_id,school_id,school_year,decided_at DESC,id DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['transport_eligibility_rules','transport_eligibility_decisions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (eduos_is_table_owner() OR district_id=eduos_ctx_district())', t);
    EXECUTE format('CREATE POLICY definers_only ON %I AS RESTRICTIVE FOR ALL USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner())', t);
    PERFORM eduos_close_to_chief_of_staff(t::regclass);
  END LOOP;
END $$;

-- Append-only: a decision is never changed. Deleting is left to the records purge and retention.
CREATE FUNCTION eduos_trn_elig_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'append_only' USING ERRCODE = '42501';
END $$;
CREATE TRIGGER transport_eligibility_decisions_guard BEFORE UPDATE ON transport_eligibility_decisions
  FOR EACH ROW EXECUTE FUNCTION eduos_trn_elig_guard();

-- The school's transport managers, tested by role (never eduos_transport_manager(), which trusts the owner).
-- A vice principal's session runs as principal (src/auth.js).
CREATE FUNCTION eduos_trn_elig_manager(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_school IS NOT NULL AND (eduos_ctx_role() = 'superintendent'
    OR (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school()))
$$;

-- The learner's school and its current school year, for a manager of that school; no row for anyone else.
CREATE FUNCTION eduos_trn_elig_learner(p_student uuid) RETURNS TABLE(school_id uuid, school_year text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.school_id, eduos_school_year(eduos_school_today(s.school_id)) FROM students s
  WHERE s.id = p_student AND s.district_id = eduos_ctx_district() AND s.records_deleted_at IS NULL
    AND eduos_trn_elig_manager(s.school_id)
$$;

-- The district's rules for the superintendent and principals (no learner data); the starting values without a row.
CREATE FUNCTION eduos_trn_elig_rules()
RETURNS TABLE(distance_limits jsonb, hazards text[], programs text[], courtesy_allowed boolean, rider_check text, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(r.distance_limits,'{}'), coalesce(r.hazards,'{}'), coalesce(r.programs,'{}'),
    coalesce(r.courtesy_allowed,false), coalesce(r.rider_check,'warn'), r.updated_at
  FROM (SELECT) one LEFT JOIN transport_eligibility_rules r ON r.district_id = eduos_ctx_district()
  WHERE eduos_ctx_role() IN ('superintendent','principal') AND eduos_ctx_district() IS NOT NULL
$$;

CREATE FUNCTION eduos_trn_elig_save_rules(p_limits jsonb, p_hazards text[], p_programs text[], p_courtesy boolean, p_check text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_ctx_role() <> 'superintendent' OR eduos_ctx_district() IS NULL THEN
    RAISE EXCEPTION 'superintendent_required' USING ERRCODE = '42501';
  END IF;
  -- UPDATE, then INSERT (no ON CONFLICT); two first saves at once leave one row and a unique violation.
  UPDATE transport_eligibility_rules SET distance_limits = p_limits, hazards = p_hazards, programs = p_programs,
      courtesy_allowed = p_courtesy, rider_check = p_check, updated_by = eduos_ctx_user(), updated_at = now()
    WHERE district_id = eduos_ctx_district();
  IF NOT FOUND THEN
    INSERT INTO transport_eligibility_rules(district_id,distance_limits,hazards,programs,courtesy_allowed,rider_check,updated_by)
      VALUES (eduos_ctx_district(),p_limits,p_hazards,p_programs,p_courtesy,p_check,eduos_ctx_user());
  END IF;
END $$;

-- Record a decision. NULL when the caller doesn't manage the learner's school (the API answers 404).
CREATE FUNCTION eduos_trn_elig_decide(p_student uuid, p_year text, p_outcome text, p_basis text, p_name text, p_miles numeric)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s students; r transport_eligibility_rules; today date; lim numeric; decision uuid;
BEGIN
  SELECT * INTO s FROM students x WHERE x.id = p_student AND x.district_id = eduos_ctx_district() AND x.records_deleted_at IS NULL;
  IF s.id IS NULL OR NOT eduos_trn_elig_manager(s.school_id) THEN RETURN NULL; END IF;
  today := eduos_school_today(s.school_id);
  -- This school year, or the next one (decided ahead over the summer).
  IF p_year IS NULL OR p_year NOT IN (eduos_school_year(today), eduos_school_year((today + interval '1 year')::date)) THEN
    RAISE EXCEPTION 'invalid_school_year' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM transport_eligibility_rules x WHERE x.district_id = s.district_id;
  IF p_basis IN ('hazard','program') AND NOT coalesce(p_name = ANY(CASE p_basis WHEN 'hazard' THEN r.hazards ELSE r.programs END), false) THEN
    RAISE EXCEPTION 'basis_not_listed' USING ERRCODE = '22023';
  END IF;
  IF p_basis = 'courtesy' AND NOT coalesce(r.courtesy_allowed, false) THEN
    RAISE EXCEPTION 'courtesy_not_allowed' USING ERRCODE = '22023';
  END IF;
  IF p_basis = 'distance' THEN
    lim := (r.distance_limits ->> s.grade_level)::numeric;
    IF lim IS NULL THEN RAISE EXCEPTION 'no_limit_for_grade' USING ERRCODE = '22023'; END IF;
    IF p_miles IS NULL OR p_miles <= lim THEN RAISE EXCEPTION 'distance_within_limit' USING ERRCODE = '22023'; END IF;
  END IF;
  INSERT INTO transport_eligibility_decisions(district_id,school_id,student_id,school_year,outcome,basis,basis_name,distance_miles,decided_by)
    VALUES (s.district_id,s.school_id,s.id,p_year,p_outcome,p_basis,p_name,p_miles,eduos_ctx_user()) RETURNING id INTO decision;
  RETURN decision;
END $$;

-- Every decision a manager may see for a learner of their school, newest first. Another school's are left out.
CREATE FUNCTION eduos_trn_elig_history(p_student uuid)
RETURNS TABLE(id uuid, school_id uuid, school_year text, outcome text, basis text, basis_name text, distance_miles numeric,
  decided_by text, decided_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT d.id, d.school_id, d.school_year, d.outcome, d.basis, d.basis_name, d.distance_miles, u.display_name, d.decided_at
  FROM eduos_trn_elig_learner(p_student) l
  JOIN transport_eligibility_decisions d ON d.district_id = eduos_ctx_district() AND d.student_id = p_student
  JOIN users u ON u.id = d.decided_by
  WHERE eduos_trn_elig_manager(d.school_id)
  ORDER BY d.decided_at DESC, d.id DESC
  LIMIT 200
$$;

-- Eligible now: the latest decision for this school's current school year says eligible.
CREATE FUNCTION eduos_trn_elig_current(p_student uuid, p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce((SELECT d.outcome = 'eligible' FROM transport_eligibility_decisions d
    WHERE d.district_id = eduos_ctx_district() AND d.student_id = p_student AND d.school_id = p_school
      AND d.school_year = eduos_school_year(eduos_school_today(p_school))
    ORDER BY d.decided_at DESC, d.id DESC LIMIT 1), false)
$$;

-- At rider assignment: 'ok', or the district's 'warn' or 'require'. NULL for anyone who doesn't manage the school.
CREATE FUNCTION eduos_trn_elig_rider_check(p_student uuid, p_school uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN NOT eduos_trn_elig_manager(p_school) THEN NULL
    WHEN eduos_trn_elig_current(p_student, p_school) THEN 'ok'
    ELSE coalesce((SELECT r.rider_check FROM transport_eligibility_rules r WHERE r.district_id = eduos_ctx_district()), 'warn') END
$$;

-- Riding without current eligibility: current riders at the school whose latest decision for this
-- school year is missing or "not eligible". Read only; a manager revokes by hand (Q4).
CREATE FUNCTION eduos_trn_elig_unmatched(p_school uuid)
RETURNS TABLE(student_id uuid, display_name text, grade_level text, route_id uuid, route_name text, school_year text, status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.display_name, s.grade_level, a.route_id, r.name, y.year,
    CASE WHEN d.outcome IS NULL THEN 'no_decision' ELSE 'not_eligible' END
  FROM (SELECT eduos_school_year(eduos_school_today(p_school)) AS year) y
  JOIN transport_rider_assignments a ON a.district_id = eduos_ctx_district() AND a.school_id = p_school AND a.revoked_at IS NULL
  JOIN transport_routes r ON r.id = a.route_id
  JOIN students s ON s.id = a.student_id AND s.district_id = a.district_id AND s.records_deleted_at IS NULL
  LEFT JOIN LATERAL (SELECT x.outcome FROM transport_eligibility_decisions x
    WHERE x.district_id = a.district_id AND x.student_id = a.student_id AND x.school_id = p_school AND x.school_year = y.year
    ORDER BY x.decided_at DESC, x.id DESC LIMIT 1) d ON true
  WHERE eduos_trn_elig_manager(p_school) AND d.outcome IS DISTINCT FROM 'eligible'
  ORDER BY s.display_name, s.id, r.name
$$;

-- The superintendent's counts per school.
CREATE FUNCTION eduos_trn_elig_unmatched_counts() RETURNS TABLE(school_id uuid, school_name text, riders integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT sc.id, sc.name, (SELECT count(*)::int FROM eduos_trn_elig_unmatched(sc.id))
  FROM schools sc WHERE sc.district_id = eduos_ctx_district() AND eduos_ctx_role() = 'superintendent'
  ORDER BY sc.name, sc.id
$$;

-- db/231's guard, unchanged but for one check: under "require", a learner without a current
-- eligible decision is not put on a route. Revoking is never refused for eligibility.
CREATE OR REPLACE FUNCTION eduos_transport_rider_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.created_by IS DISTINCT FROM eduos_ctx_user() OR NEW.revoked_at IS NOT NULL OR NEW.revoked_by IS NOT NULL THEN
      RAISE EXCEPTION 'invalid rider insert' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM transport_routes r WHERE r.id = NEW.route_id AND r.district_id = NEW.district_id
                     AND r.school_id = NEW.school_id AND r.status = 'active') THEN
      RAISE EXCEPTION 'route not active at this school' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM transport_stops st WHERE st.id = NEW.stop_id AND st.route_id = NEW.route_id AND st.district_id = NEW.district_id) THEN
      RAISE EXCEPTION 'stop not on route' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.district_id = NEW.district_id
                     AND s.school_id = NEW.school_id AND s.records_deleted_at IS NULL) THEN
      RAISE EXCEPTION 'learner not at this school' USING ERRCODE = '23514';
    END IF;
    IF eduos_trn_elig_rider_check(NEW.student_id, NEW.school_id) = 'require' THEN
      RAISE EXCEPTION 'eligibility_required' USING ERRCODE = '23514';
    END IF;
    NEW.created_at = now();
    RETURN NEW;
  END IF;
  IF ROW(NEW.district_id, NEW.school_id, NEW.route_id, NEW.stop_id, NEW.student_id, NEW.created_by, NEW.created_at)
    IS DISTINCT FROM ROW(OLD.district_id, OLD.school_id, OLD.route_id, OLD.stop_id, OLD.student_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'immutable rider fields' USING ERRCODE = '23514';
  END IF;
  IF OLD.revoked_at IS NOT NULL OR NEW.revoked_by IS DISTINCT FROM eduos_ctx_user() THEN
    RAISE EXCEPTION 'invalid rider revoke' USING ERRCODE = '23514';
  END IF;
  NEW.revoked_at = now();
  RETURN NEW;
END $$;

-- Decisions are kept for the school year they cover (it ends 30 June) plus RETENTION_TRANSPORT_DAYS.
CREATE FUNCTION eduos_retention_feature_trn_eligibility(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); days int := greatest(1, coalesce(nullif(p->>'RETENTION_TRANSPORT_DAYS','')::int, 400)); n integer;
BEGIN
  IF eduos_ctx_role() <> '' OR d IS NULL THEN RAISE EXCEPTION 'retention_only' USING ERRCODE='42501'; END IF;
  -- Also protect direct calls during a hold, as in db/316 and db/384.
  IF EXISTS (
    SELECT 1 FROM (
      SELECT DISTINCT ON (key_fingerprint) bundle
      FROM district_policy_bundles
      WHERE district_id = d
        AND bundle->>'effective_from' <= to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD')
      ORDER BY key_fingerprint, version DESC
    ) effective
    CROSS JOIN LATERAL jsonb_array_elements(effective.bundle->'policies') AS policy
    WHERE policy->>'id' = 'records.legal_hold' AND policy->'value' IS DISTINCT FROM 'false'::jsonb
  ) THEN RETURN jsonb_build_object('transport_eligibility_decisions',0); END IF;
  DELETE FROM transport_eligibility_decisions x
    WHERE x.district_id = d AND NOT eduos_history_on_hold(d, x.student_id)
      AND make_date(right(x.school_year,4)::int, 7, 1) + days < current_date;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('transport_eligibility_decisions',n);
END $$;

REVOKE ALL ON FUNCTION eduos_trn_valid_limits(jsonb), eduos_trn_elig_guard(), eduos_trn_elig_manager(uuid), eduos_trn_elig_learner(uuid),
  eduos_trn_elig_rules(), eduos_trn_elig_save_rules(jsonb,text[],text[],boolean,text),
  eduos_trn_elig_decide(uuid,text,text,text,text,numeric), eduos_trn_elig_history(uuid), eduos_trn_elig_current(uuid,uuid),
  eduos_trn_elig_rider_check(uuid,uuid), eduos_trn_elig_unmatched(uuid), eduos_trn_elig_unmatched_counts(),
  eduos_retention_feature_trn_eligibility(jsonb) FROM PUBLIC;
