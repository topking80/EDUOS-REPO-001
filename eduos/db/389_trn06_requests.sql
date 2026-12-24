-- TRN-06 slice 3: guardian requests and the one second look (docs/TRN-06-TRANSPORTATION-ELIGIBILITY-REQUIREMENTS.md,
-- section 12 item 3; the owner answered "Use all 12" on 23 December 2026, questions 6, 7, 10 and 12).
-- * A guardian asks for the bus per child and school year: the home address, the program if one applies and an
--   optional short note (Q6). The address goes through db/388's closed record (eduos_trn_addr_set), never a second
--   copy (Q12). The principal or vice principal, or the superintendent, may enter a family's paper request, marked
--   as entered by the school; a school secretary can't (Q10). A guardian under a custody restriction gets nothing.
-- * One open request per child per school year. A request is answered by the manager's decision through db/386's
--   path: its answer is the latest decision for the learner, school and year made at or after it. Nothing here
--   updates a row: requests, second looks and their answers are append-only.
-- * One second look per decision, asked by the guardian on a current "not eligible" decision with a note, and
--   decided by the superintendent (Q7). The answer is a new decision through db/386's path, linked to the second
--   look; it stands: no second look on it.
-- * Nothing here adds or removes a rider (Q4), and nothing takes or computes a location.
-- * Kept as the decision is: the school year plus RETENTION_TRANSPORT_DAYS, and deleted with the learner's records
--   (db/203's sweep covers student_id; a second look and its answer go with their decision).
CREATE TABLE transport_eligibility_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  FOREIGN KEY (district_id,school_id) REFERENCES schools(district_id,id),
  FOREIGN KEY (district_id,student_id) REFERENCES students(district_id,id),
  school_year text NOT NULL CHECK (school_year ~ '^[0-9]{4}-[0-9]{4}$' AND right(school_year,4)::int = left(school_year,4)::int + 1),
  program text CHECK (program ~ '^[^[:cntrl:]]{1,80}$'),
  -- Up to 500 characters; line breaks allowed, no other control characters (src/transport-eligibility.js holds the same rule).
  note text CHECK (length(note) BETWEEN 1 AND 500 AND note !~ '[\x01-\x09\x0b-\x1f\x7f-\x9f]' AND note = btrim(note)),
  entered_by_school boolean NOT NULL,
  requested_by uuid NOT NULL REFERENCES users(id),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX transport_eligibility_requests_learner
  ON transport_eligibility_requests(district_id,student_id,school_id,school_year,requested_at DESC);

CREATE TABLE transport_eligibility_second_looks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  FOREIGN KEY (district_id,school_id) REFERENCES schools(district_id,id),
  FOREIGN KEY (district_id,student_id) REFERENCES students(district_id,id),
  -- One second look per decision, whatever became of it.
  decision_id uuid NOT NULL UNIQUE REFERENCES transport_eligibility_decisions(id) ON DELETE CASCADE,
  note text NOT NULL CHECK (length(note) BETWEEN 1 AND 500 AND note !~ '[\x01-\x09\x0b-\x1f\x7f-\x9f]' AND note = btrim(note)),
  asked_by uuid NOT NULL REFERENCES users(id),
  asked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- The superintendent's answer: the decision it recorded. One per second look; it stands.
CREATE TABLE transport_eligibility_second_look_answers (
  second_look_id uuid PRIMARY KEY REFERENCES transport_eligibility_second_looks(id) ON DELETE CASCADE,
  district_id uuid NOT NULL REFERENCES districts(id),
  decision_id uuid NOT NULL UNIQUE REFERENCES transport_eligibility_decisions(id) ON DELETE CASCADE,
  answered_by uuid NOT NULL REFERENCES users(id),
  answered_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['transport_eligibility_requests','transport_eligibility_second_looks','transport_eligibility_second_look_answers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (eduos_is_table_owner() OR district_id=eduos_ctx_district())', t);
    EXECUTE format('CREATE POLICY definers_only ON %I AS RESTRICTIVE FOR ALL USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner())', t);
    PERFORM eduos_close_to_chief_of_staff(t::regclass);
    -- Append-only, as decisions are (db/386's guard); deleting is left to the records purge and retention.
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION eduos_trn_elig_guard()', t || '_guard', t);
  END LOOP;
END $$;

-- The latest decision for a learner, school and year made at or after a time: a request's answer.
CREATE FUNCTION eduos_trn_req_answer(p_district uuid, p_student uuid, p_school uuid, p_year text, p_since timestamptz)
RETURNS transport_eligibility_decisions LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT d.* FROM transport_eligibility_decisions d
  WHERE d.district_id = p_district AND d.student_id = p_student AND d.school_id = p_school AND d.school_year = p_year
    AND d.decided_at >= p_since
  ORDER BY d.decided_at DESC, d.id DESC LIMIT 1
$$;

-- Who gets a notice about a learner's request: linked parents and guardians with no custody restriction in force.
CREATE FUNCTION eduos_trn_req_guardians(p_student uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT l.user_id), '{}') FROM student_user_links l
  WHERE l.student_id = p_student AND l.district_id = eduos_ctx_district() AND l.status = 'active'
    AND l.relationship IN ('parent','guardian') AND NOT eduos_custody_blocked(p_student, l.user_id)
$$;

-- Staff to tell, never the caller: the school's principals and vice principals, or (no school) the superintendents.
CREATE FUNCTION eduos_trn_req_staff(p_school uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT m.user_id), '{}') FROM memberships m
  WHERE m.district_id = eduos_ctx_district() AND m.status = 'active' AND m.user_id IS DISTINCT FROM eduos_ctx_user()
    AND CASE WHEN p_school IS NULL THEN m.role = 'superintendent' ELSE m.school_id = p_school AND m.role IN ('principal','vice_principal') END
$$;

-- File a request: the guardian (linked, no custody restriction), or the school's principal or vice principal, or the
-- superintendent entering a paper request. The address is saved through db/388. No row when the caller may not ask
-- (the API answers 404); otherwise the request and the staff to tell.
CREATE FUNCTION eduos_trn_req_file(p_student uuid, p_year text, p_program text, p_note text,
  p_street text, p_unit text, p_city text, p_postal text)
RETURNS TABLE(id uuid, school_id uuid, replaced integer, notify uuid[]) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE school uuid := eduos_trn_addr_school(p_student); today date; req uuid; n integer;
BEGIN
  IF school IS NULL THEN RETURN; END IF;
  today := eduos_school_today(school);
  IF p_year IS NULL OR p_year NOT IN (eduos_school_year(today), eduos_school_year((today + interval '1 year')::date)) THEN
    RAISE EXCEPTION 'invalid_school_year' USING ERRCODE = '22023';
  END IF;
  IF p_program IS NOT NULL AND NOT EXISTS (SELECT 1 FROM transport_eligibility_rules r WHERE r.district_id = eduos_ctx_district() AND p_program = ANY(r.programs)) THEN
    RAISE EXCEPTION 'program_not_listed' USING ERRCODE = '22023';
  END IF;
  -- Two requests at once for one learner take turns, so the second sees the first.
  PERFORM pg_advisory_xact_lock(hashtextextended('trn-req:' || p_student::text, 0));
  IF EXISTS (SELECT 1 FROM transport_eligibility_requests r
      WHERE r.district_id = eduos_ctx_district() AND r.student_id = p_student AND r.school_id = school AND r.school_year = p_year
        AND (eduos_trn_req_answer(r.district_id, r.student_id, r.school_id, r.school_year, r.requested_at)).id IS NULL) THEN
    RAISE EXCEPTION 'request_open' USING ERRCODE = '22023';
  END IF;
  n := eduos_trn_addr_set(p_student, p_street, p_unit, p_city, p_postal);
  IF n IS NULL THEN RETURN; END IF;
  INSERT INTO transport_eligibility_requests(district_id,school_id,student_id,school_year,program,note,entered_by_school,requested_by)
    VALUES (eduos_ctx_district(),school,p_student,p_year,p_program,p_note,eduos_ctx_role() <> 'parent',eduos_ctx_user()) RETURNING transport_eligibility_requests.id INTO req;
  RETURN QUERY SELECT req, school, n, eduos_trn_req_staff(school);
END $$;

-- Whether the caller may see the learner's requests: the guardian (linked, no custody restriction) or a manager of
-- the learner's school, as for the address (db/388).
CREATE FUNCTION eduos_trn_req_can(p_student uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_trn_addr_school(p_student) IS NOT NULL
$$;

-- A learner's requests at their school, newest first, each with its answer, for the guardian and the school's managers.
-- The walking limit for the learner's grade lets the answer say its basis in plain words.
CREATE FUNCTION eduos_trn_req_list(p_student uuid)
RETURNS TABLE(id uuid, school_year text, program text, note text, entered_by_school boolean, requested_at timestamptz,
  decision_id uuid, outcome text, basis text, basis_name text, distance_miles numeric, decided_at timestamptz,
  limit_miles numeric, second_look_allowed boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.id, r.school_year, r.program, r.note, r.entered_by_school, r.requested_at,
    d.id, d.outcome, d.basis, d.basis_name, d.distance_miles, d.decided_at,
    (rules.distance_limits ->> s.grade_level)::numeric,
    coalesce(d.outcome = 'not_eligible' AND r.school_year IN (y.now, y.next)
      AND NOT EXISTS (SELECT 1 FROM transport_eligibility_second_looks x WHERE x.decision_id = d.id)
      AND NOT EXISTS (SELECT 1 FROM transport_eligibility_second_look_answers x WHERE x.decision_id = d.id), false)
  FROM (SELECT eduos_trn_addr_school(p_student) AS school_id) k
  JOIN students s ON s.id = p_student AND s.district_id = eduos_ctx_district()
  CROSS JOIN LATERAL (SELECT eduos_school_year(t) AS now, eduos_school_year((t + interval '1 year')::date) AS next
    FROM eduos_school_today(k.school_id) t) y
  JOIN transport_eligibility_requests r ON r.district_id = s.district_id AND r.student_id = s.id AND r.school_id = k.school_id
  LEFT JOIN transport_eligibility_rules rules ON rules.district_id = s.district_id
  LEFT JOIN LATERAL eduos_trn_req_answer(r.district_id, r.student_id, r.school_id, r.school_year, r.requested_at) d ON d.id IS NOT NULL
  WHERE k.school_id IS NOT NULL
  ORDER BY r.requested_at DESC, r.id DESC
  LIMIT 100
$$;

-- Waiting requests (no decision since): a principal's own school, or the superintendent's district or one school.
CREATE FUNCTION eduos_trn_req_open(p_school uuid)
RETURNS TABLE(id uuid, student_id uuid, display_name text, grade_level text, school_id uuid, school_year text, program text,
  note text, entered_by_school boolean, requested_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.id, s.id, s.display_name, s.grade_level, r.school_id, r.school_year, r.program, r.note, r.entered_by_school, r.requested_at
  FROM transport_eligibility_requests r
  JOIN students s ON s.id = r.student_id AND s.district_id = r.district_id AND s.school_id = r.school_id AND s.records_deleted_at IS NULL
  WHERE r.district_id = eduos_ctx_district() AND eduos_trn_elig_manager(r.school_id) AND (p_school IS NULL OR r.school_id = p_school)
    AND (eduos_trn_req_answer(r.district_id, r.student_id, r.school_id, r.school_year, r.requested_at)).id IS NULL
  ORDER BY r.requested_at, r.id
  LIMIT 500
$$;

-- After a manager's decision: the learner's first name and the guardians to tell, when a request for that school
-- year came before it. No row otherwise, or for a caller who doesn't manage the decision's school.
CREATE FUNCTION eduos_trn_req_notice(p_decision uuid) RETURNS TABLE(first_name text, school_id uuid, notify uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (regexp_split_to_array(btrim(s.display_name), '\s+'))[1], d.school_id, eduos_trn_req_guardians(d.student_id)
  FROM transport_eligibility_decisions d
  JOIN students s ON s.id = d.student_id AND s.district_id = d.district_id
  WHERE d.id = p_decision AND d.district_id = eduos_ctx_district() AND eduos_trn_elig_manager(d.school_id)
    AND EXISTS (SELECT 1 FROM transport_eligibility_requests r WHERE r.district_id = d.district_id AND r.student_id = d.student_id
      AND r.school_id = d.school_id AND r.school_year = d.school_year AND r.requested_at <= d.decided_at)
$$;

-- The guardian asks one second look at a current "not eligible" decision for their child, with a note. No row when
-- the caller isn't the child's guardian or the decision isn't theirs to see (the API answers 404).
CREATE FUNCTION eduos_trn_second_look_ask(p_student uuid, p_decision uuid, p_note text) RETURNS TABLE(id uuid, notify uuid[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE school uuid; d transport_eligibility_decisions; today date; look uuid;
BEGIN
  IF eduos_ctx_role() <> 'parent' THEN RETURN; END IF;
  school := eduos_trn_addr_school(p_student);
  SELECT * INTO d FROM transport_eligibility_decisions x
    WHERE x.id = p_decision AND x.district_id = eduos_ctx_district() AND x.student_id = p_student AND x.school_id = school;
  IF school IS NULL OR d.id IS NULL THEN RETURN; END IF;
  IF d.outcome <> 'not_eligible' THEN RAISE EXCEPTION 'not_eligible_only' USING ERRCODE = '22023'; END IF;
  IF (eduos_trn_req_answer(d.district_id, d.student_id, d.school_id, d.school_year, d.decided_at)).id IS DISTINCT FROM d.id THEN
    RAISE EXCEPTION 'decision_replaced' USING ERRCODE = '22023';
  END IF;
  -- The superintendent's answer stands.
  IF EXISTS (SELECT 1 FROM transport_eligibility_second_look_answers a WHERE a.decision_id = d.id) THEN
    RAISE EXCEPTION 'answer_stands' USING ERRCODE = '22023';
  END IF;
  today := eduos_school_today(school);
  IF d.school_year NOT IN (eduos_school_year(today), eduos_school_year((today + interval '1 year')::date)) THEN
    RAISE EXCEPTION 'invalid_school_year' USING ERRCODE = '22023';
  END IF;
  -- The UNIQUE decision_id refuses a second one (the API answers second_look_taken).
  INSERT INTO transport_eligibility_second_looks(district_id,school_id,student_id,decision_id,note,asked_by)
    VALUES (d.district_id,d.school_id,d.student_id,d.id,p_note,eduos_ctx_user()) RETURNING transport_eligibility_second_looks.id INTO look;
  RETURN QUERY SELECT look, eduos_trn_req_staff(NULL);
END $$;

-- A learner's second looks at their school, newest first, each with the superintendent's answer, for the guardian
-- and the school's managers.
CREATE FUNCTION eduos_trn_second_look_list(p_student uuid)
RETURNS TABLE(id uuid, decision_id uuid, school_year text, note text, asked_at timestamptz,
  answer_decision_id uuid, outcome text, basis text, basis_name text, distance_miles numeric, decided_at timestamptz, limit_miles numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT x.id, x.decision_id, od.school_year, x.note, x.asked_at,
    ad.id, ad.outcome, ad.basis, ad.basis_name, ad.distance_miles, ad.decided_at, (rules.distance_limits ->> s.grade_level)::numeric
  FROM (SELECT eduos_trn_addr_school(p_student) AS school_id) k
  JOIN students s ON s.id = p_student AND s.district_id = eduos_ctx_district()
  JOIN transport_eligibility_second_looks x ON x.district_id = s.district_id AND x.student_id = s.id AND x.school_id = k.school_id
  JOIN transport_eligibility_decisions od ON od.id = x.decision_id
  LEFT JOIN transport_eligibility_second_look_answers a ON a.second_look_id = x.id
  LEFT JOIN transport_eligibility_decisions ad ON ad.id = a.decision_id
  LEFT JOIN transport_eligibility_rules rules ON rules.district_id = s.district_id
  WHERE k.school_id IS NOT NULL
  ORDER BY x.asked_at DESC, x.id DESC
  LIMIT 100
$$;

-- The superintendent's waiting second looks in the district: the learner, the decision it asks about and the note.
CREATE FUNCTION eduos_trn_second_look_open()
RETURNS TABLE(id uuid, student_id uuid, display_name text, grade_level text, school_id uuid, school_name text,
  decision_id uuid, school_year text, distance_miles numeric, note text, asked_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT x.id, s.id, s.display_name, s.grade_level, x.school_id, sc.name, d.id, d.school_year, d.distance_miles, x.note, x.asked_at
  FROM transport_eligibility_second_looks x
  JOIN transport_eligibility_decisions d ON d.id = x.decision_id
  JOIN students s ON s.id = x.student_id AND s.district_id = x.district_id AND s.school_id = x.school_id AND s.records_deleted_at IS NULL
  JOIN schools sc ON sc.id = x.school_id
  WHERE x.district_id = eduos_ctx_district() AND eduos_ctx_role() = 'superintendent'
    AND NOT EXISTS (SELECT 1 FROM transport_eligibility_second_look_answers a WHERE a.second_look_id = x.id)
  ORDER BY x.asked_at, x.id
  LIMIT 500
$$;

-- The superintendent decides a second look: a new decision for the same school year through db/386's path, which
-- checks the basis against the district's rules. No row for anyone else or a second look not in their district.
CREATE FUNCTION eduos_trn_second_look_answer(p_look uuid, p_year text, p_outcome text, p_basis text, p_name text, p_miles numeric)
RETURNS TABLE(decision_id uuid, student_id uuid, school_id uuid, first_name text, notify uuid[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE x transport_eligibility_second_looks; d transport_eligibility_decisions; s students; answer uuid;
BEGIN
  IF eduos_ctx_role() <> 'superintendent' THEN RETURN; END IF;
  SELECT * INTO x FROM transport_eligibility_second_looks y WHERE y.id = p_look AND y.district_id = eduos_ctx_district() FOR UPDATE;
  SELECT * INTO s FROM students y WHERE y.id = x.student_id AND y.district_id = x.district_id AND y.school_id = x.school_id AND y.records_deleted_at IS NULL;
  IF x.id IS NULL OR s.id IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM transport_eligibility_second_look_answers a WHERE a.second_look_id = x.id) THEN
    RAISE EXCEPTION 'second_look_answered' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO d FROM transport_eligibility_decisions y WHERE y.id = x.decision_id;
  IF p_year IS DISTINCT FROM d.school_year THEN RAISE EXCEPTION 'invalid_school_year' USING ERRCODE = '22023'; END IF;
  answer := eduos_trn_elig_decide(s.id, p_year, p_outcome, p_basis, p_name, p_miles);
  IF answer IS NULL THEN RETURN; END IF;
  INSERT INTO transport_eligibility_second_look_answers(second_look_id,district_id,decision_id,answered_by)
    VALUES (x.id,x.district_id,answer,eduos_ctx_user());
  RETURN QUERY SELECT answer, s.id, s.school_id, (regexp_split_to_array(btrim(s.display_name), '\s+'))[1], eduos_trn_req_guardians(s.id);
END $$;

-- Requests are kept for the school year they cover (it ends 30 June) plus RETENTION_TRANSPORT_DAYS, as decisions are
-- (db/386); second looks and their answers go with their decision.
CREATE FUNCTION eduos_retention_feature_trn_requests(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); days int := greatest(1, coalesce(nullif(p->>'RETENTION_TRANSPORT_DAYS','')::int, 400)); n integer;
BEGIN
  IF eduos_ctx_role() <> '' OR d IS NULL THEN RAISE EXCEPTION 'retention_only' USING ERRCODE='42501'; END IF;
  -- Also protect direct calls during a hold, as in db/386.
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
  ) THEN RETURN jsonb_build_object('transport_eligibility_requests',0); END IF;
  DELETE FROM transport_eligibility_requests x
    WHERE x.district_id = d AND NOT eduos_history_on_hold(d, x.student_id)
      AND make_date(right(x.school_year,4)::int, 7, 1) + days < current_date;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('transport_eligibility_requests',n);
END $$;

REVOKE ALL ON FUNCTION eduos_trn_req_answer(uuid,uuid,uuid,text,timestamptz), eduos_trn_req_guardians(uuid), eduos_trn_req_staff(uuid),
  eduos_trn_req_file(uuid,text,text,text,text,text,text,text), eduos_trn_req_can(uuid), eduos_trn_req_list(uuid), eduos_trn_req_open(uuid), eduos_trn_req_notice(uuid),
  eduos_trn_second_look_ask(uuid,uuid,text), eduos_trn_second_look_list(uuid), eduos_trn_second_look_open(),
  eduos_trn_second_look_answer(uuid,text,text,text,text,numeric), eduos_retention_feature_trn_requests(jsonb) FROM PUBLIC;
