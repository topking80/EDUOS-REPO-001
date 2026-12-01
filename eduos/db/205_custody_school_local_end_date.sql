-- Ponytail audit #3: a custody restriction holds through its last day in the
-- school's time zone.
--
-- The checks compared ends_on with current_date, which is the database
-- session's date (UTC: the API sets no time zone). For a California school the
-- restriction stopped applying at 4 PM local time on its last day: the
-- restricted parent's pick-up pass verified, the custody-order warning went
-- away, and Health Office and transfer checks let them back in.
--
-- One helper now answers "is this restriction still in force?" against
-- eduos_school_today(school) (db/013), and the eight copies of the check
-- (db/118, 169, 192 x2, 193, 194, 200 x2) call it. Function bodies are
-- otherwise unchanged. Called only from the definers below: no grant.

CREATE FUNCTION eduos_custody_in_force(p_school uuid, p_ends_on date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT p_ends_on IS NULL OR p_ends_on >= eduos_school_today(p_school)
$$;
REVOKE ALL ON FUNCTION eduos_custody_in_force(uuid, date) FROM PUBLIC;

-- eduos_custody_blocked (db/118_history_privacy_controls)
CREATE OR REPLACE FUNCTION eduos_custody_blocked(p_student uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM student_custody_restrictions r WHERE r.student_id = p_student AND r.restricted_user_id = p_user
    AND r.lifted_at IS NULL AND eduos_custody_in_force(r.school_id, r.ends_on))
$$;

-- eduos_district_guardian (db/169_hsp06c_district_transfers)
CREATE OR REPLACE FUNCTION eduos_district_guardian(p_district uuid, p_student uuid, p_user uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE prev text := current_setting('app.district_id', true); ok boolean;
BEGIN
  IF p_district IS NULL OR p_student IS NULL OR p_user IS NULL THEN RETURN false; END IF;
  PERFORM set_config('app.district_id', p_district::text, true);
  SELECT EXISTS (SELECT 1 FROM student_user_links l JOIN memberships m ON m.district_id = l.district_id AND m.user_id = l.user_id AND m.status = 'active'
       WHERE l.district_id = p_district AND l.student_id = p_student AND l.user_id = p_user AND l.status = 'active' AND l.relationship IN ('parent','guardian'))
     AND NOT EXISTS (SELECT 1 FROM student_custody_restrictions r WHERE r.district_id = p_district AND r.student_id = p_student AND r.restricted_user_id = p_user AND r.lifted_at IS NULL
       AND eduos_custody_in_force(r.school_id, r.ends_on))
    INTO ok;
  PERFORM set_config('app.district_id', coalesce(prev, ''), true);
  RETURN ok;
END $$;

-- eduos_ho_guardian_of (db/192_health_office_visits)
CREATE OR REPLACE FUNCTION eduos_ho_guardian_of(p_student uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(eduos_ctx_role(), '') = 'parent' AND EXISTS (
    SELECT 1 FROM student_user_links l WHERE l.student_id = p_student AND l.district_id = eduos_ctx_district()
       AND l.user_id = eduos_ctx_user() AND l.status = 'active' AND l.relationship IN ('parent','guardian'))
  AND NOT EXISTS (
    SELECT 1 FROM student_custody_restrictions r WHERE r.student_id = p_student AND r.district_id = eduos_ctx_district()
       AND r.restricted_user_id = eduos_ctx_user() AND r.lifted_at IS NULL AND eduos_custody_in_force(r.school_id, r.ends_on))
$$;

-- eduos_ho_visit_targets (db/192_health_office_visits)
CREATE OR REPLACE FUNCTION eduos_ho_visit_targets(p_visit uuid)
RETURNS TABLE(student_name text, school_id uuid, outcome text, current_teachers uuid[], guardians uuid[], notify text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v ho_visits; tz text; local_now timestamp;
BEGIN
  SELECT * INTO v FROM ho_visits h WHERE h.id = p_visit AND h.district_id = eduos_ctx_district();
  IF v.id IS NULL OR NOT eduos_ho_nurse_of(v.student_id) THEN RETURN; END IF;
  SELECT coalesce(s.timezone, 'UTC') INTO tz FROM schools s WHERE s.id = v.school_id;
  local_now := now() AT TIME ZONE tz;
  RETURN QUERY SELECT
    (SELECT s.display_name FROM students s WHERE s.id = v.student_id), v.school_id, v.outcome,
    coalesce((SELECT array_agg(DISTINCT k.teacher_user_id) FROM course_enrollments e
        JOIN courses k ON k.id = e.course_id AND k.district_id = v.district_id
        JOIN course_meetings m ON m.course_id = k.id AND m.district_id = v.district_id AND m.ended_at IS NULL
        LEFT JOIN course_meeting_changes c ON c.course_id = k.id AND c.district_id = v.district_id AND c.day = local_now::date AND c.withdrawn_at IS NULL
       WHERE e.student_id = v.student_id AND e.status = 'active' AND k.teacher_user_id IS NOT NULL
         AND extract(isodow FROM local_now)::smallint = ANY(m.weekdays)
         AND local_now::date >= m.effective_from AND (m.effective_until IS NULL OR local_now::date <= m.effective_until)
         AND coalesce(c.kind, '') <> 'cancelled'
         AND local_now::time BETWEEN coalesce(CASE WHEN c.kind = 'retimed' THEN c.starts END, m.starts) AND coalesce(CASE WHEN c.kind = 'retimed' THEN c.ends END, m.ends)),
      '{}'::uuid[]),
    coalesce((SELECT array_agg(l.user_id) FROM student_user_links l
       WHERE l.student_id = v.student_id AND l.district_id = v.district_id AND l.status = 'active' AND l.relationship IN ('parent','guardian')
         AND NOT EXISTS (SELECT 1 FROM student_custody_restrictions r WHERE r.student_id = v.student_id AND r.district_id = v.district_id
                          AND r.restricted_user_id = l.user_id AND r.lifted_at IS NULL AND eduos_custody_in_force(r.school_id, r.ends_on))),
      '{}'::uuid[]),
    coalesce((SELECT st.notify_guardians FROM ho_settings st WHERE st.district_id = v.district_id), 'every_visit');
END $$;

-- eduos_ho_care_plan_status (db/193_health_office_care_plans)
CREATE OR REPLACE FUNCTION eduos_ho_care_plan_status(p_plan uuid, p_status text) RETURNS TABLE(student_name text, school_id uuid, guardians uuid[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE pl ho_care_plans;
BEGIN
  SELECT * INTO pl FROM ho_care_plans p WHERE p.id = p_plan AND p.district_id = eduos_ctx_district() FOR UPDATE;
  IF pl.id IS NULL OR NOT eduos_ho_nurse_of(pl.student_id) THEN RAISE EXCEPTION 'care_plan_not_found' USING ERRCODE = 'P0002'; END IF;
  IF NOT ((pl.status = 'draft' AND p_status = 'active') OR (pl.status IN ('draft','active') AND p_status = 'retired')) THEN
    RAISE EXCEPTION 'not_a_valid_change' USING ERRCODE = 'P0001'; END IF;
  UPDATE ho_care_plans p SET status = p_status, updated_by = eduos_ctx_user() WHERE p.id = p_plan;
  RETURN QUERY SELECT s.display_name, pl.school_id,
    CASE WHEN p_status = 'active' AND pl.guardian_approved_at IS NULL THEN
      coalesce((SELECT array_agg(l.user_id) FROM student_user_links l
         WHERE l.student_id = pl.student_id AND l.district_id = pl.district_id AND l.status = 'active' AND l.relationship IN ('parent','guardian')
           AND NOT EXISTS (SELECT 1 FROM student_custody_restrictions r WHERE r.student_id = pl.student_id AND r.district_id = pl.district_id
                            AND r.restricted_user_id = l.user_id AND r.lifted_at IS NULL AND eduos_custody_in_force(r.school_id, r.ends_on))), '{}'::uuid[])
    ELSE '{}'::uuid[] END
    FROM students s WHERE s.id = pl.student_id;
END $$;

-- eduos_ho_emergency_contacts (db/194_health_office_emergency_access)
CREATE OR REPLACE FUNCTION eduos_ho_emergency_contacts(p_student uuid) RETURNS TABLE(name text, relationship text, phone text, kind text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g ho_access_grants; n integer;
BEGIN
  g := eduos_ho_live_grant(p_student);
  IF g.id IS NULL THEN RAISE EXCEPTION 'no_emergency_access' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
    SELECT u.display_name, l.relationship, CASE WHEN up.phone_verified_at IS NOT NULL THEN up.phone_e164 END, 'guardian'::text
      FROM student_user_links l JOIN users u ON u.id = l.user_id LEFT JOIN user_preferences up ON up.user_id = l.user_id AND up.district_id = l.district_id
     WHERE l.student_id = p_student AND l.district_id = eduos_ctx_district() AND l.status = 'active' AND l.relationship IN ('parent','guardian')
       AND NOT EXISTS (SELECT 1 FROM student_custody_restrictions r WHERE r.student_id = p_student AND r.district_id = eduos_ctx_district()
                        AND r.restricted_user_id = l.user_id AND r.lifted_at IS NULL AND eduos_custody_in_force(r.school_id, r.ends_on))
    UNION ALL
    SELECT a.full_name, a.relationship, NULL::text, 'pickup'::text FROM pickup_adults a
     WHERE a.student_id = p_student AND a.district_id = eduos_ctx_district() AND a.status = 'approved' AND a.user_id IS NULL
    ORDER BY 4, 1;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO ho_read_log(district_id, school_id, user_id, role, student_id, record_type, record_id, rows_read, reason)
    VALUES (eduos_ctx_district(), g.school_id, eduos_ctx_user(), coalesce(eduos_ctx_role(), ''), p_student, 'emergency_contacts', g.id, n, left(g.reason, 200));
END $$;

-- eduos_pickup_lookup (db/200_pickup_family_guards)
CREATE OR REPLACE FUNCTION eduos_pickup_lookup(p_hash text)
RETURNS TABLE(tag_id uuid, tag_state text, adult_id uuid, adult_name text, relationship text, adult_kind text, adult_status text,
              student_id uuid, student_name text, grade_level text,
              do_not_release boolean, custody_order boolean, restriction_detail text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id,
         CASE WHEN t.revoked_at IS NOT NULL THEN 'revoked' WHEN t.expires_at <= now() THEN 'expired' ELSE 'valid' END,
         a.id, a.full_name, a.relationship, a.kind,
         -- A guardian row stands only while the guardian's link does.
         CASE WHEN a.kind = 'guardian' AND NOT EXISTS (SELECT 1 FROM student_user_links l
                WHERE l.student_id = a.student_id AND l.district_id = a.district_id AND l.user_id = a.user_id
                  AND l.status = 'active' AND l.relationship IN ('parent','guardian'))
              THEN 'link_ended' ELSE a.status END,
         s.id, s.display_name, s.grade_level,
         EXISTS(SELECT 1 FROM pickup_restrictions r WHERE r.student_id=a.student_id AND r.status='active' AND r.kind='do_not_release'
                  AND (r.adult_id=a.id OR lower(btrim(r.person_name))=lower(btrim(a.full_name))))
           OR (a.kind = 'guardian' AND a.user_id IS NOT NULL AND eduos_custody_blocked(a.student_id, a.user_id)),
         EXISTS(SELECT 1 FROM pickup_restrictions r WHERE r.student_id=a.student_id AND r.status='active' AND r.kind='custody_order')
           OR EXISTS(SELECT 1 FROM student_custody_restrictions c WHERE c.student_id=a.student_id AND c.district_id=a.district_id
                       AND c.lifted_at IS NULL AND eduos_custody_in_force(c.school_id, c.ends_on)),
         nullif(concat_ws(' | ',
           (SELECT string_agg(r.detail, ' | ' ORDER BY r.created_at) FROM pickup_restrictions r WHERE r.student_id=a.student_id AND r.status='active'
              AND (r.kind='custody_order' OR r.adult_id=a.id OR lower(btrim(r.person_name))=lower(btrim(a.full_name)))),
           CASE WHEN a.kind = 'guardian' AND a.user_id IS NOT NULL AND eduos_custody_blocked(a.student_id, a.user_id)
                  THEN 'A custody restriction on file names this guardian. See the office.'
                WHEN EXISTS(SELECT 1 FROM student_custody_restrictions c WHERE c.student_id=a.student_id AND c.district_id=a.district_id
                       AND c.lifted_at IS NULL AND eduos_custody_in_force(c.school_id, c.ends_on))
                  THEN 'A custody restriction is on file for this learner. See the office if unsure.' END), '')
    FROM pickup_tags t JOIN pickup_adults a ON a.id=t.adult_id JOIN students s ON s.id=a.student_id
   WHERE t.code_hash=p_hash AND t.district_id=eduos_ctx_district() AND t.school_id=eduos_ctx_school()
     AND eduos_ctx_role() IN ('principal','teacher')
$$;
