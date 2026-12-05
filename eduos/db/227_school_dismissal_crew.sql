-- SAFE-07 / TRN-08: the school's dismissal and transport crew. A principal or
-- vice principal names individual staff (SRO, counselor, school secretary) who
-- run the car line, bus boarding and reunification at that school. Being on
-- the crew, not the role, is what opens those tools: a counselor or SRO who
-- isn't named no longer verifies or releases in reunification.
--
-- A crew member gets, at their own school only: a name / grade / student
-- number learner lookup (nothing else about the learner), the pick-up desk,
-- today's bus runs with boarding and returns, and reunification. Nobody is
-- deleted from the crew: removal keeps who, when and why.

-- A principal or vice principal acting at their own school.
CREATE FUNCTION eduos_crew_manager(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school() AND EXISTS (
    SELECT 1 FROM users u JOIN memberships m ON m.user_id = u.id
    WHERE u.id = eduos_ctx_user() AND u.status = 'active'
      AND m.district_id = eduos_ctx_district() AND m.school_id = p_school AND m.status = 'active'
      AND m.role IN ('principal', 'vice_principal') AND m.role = eduos_ctx_membership_role()
  )
$$;
REVOKE ALL ON FUNCTION eduos_crew_manager(uuid) FROM PUBLIC;

CREATE TABLE school_dismissal_crew (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  role text NOT NULL CHECK (role IN ('sro', 'counselor', 'school_secretary')),
  added_by uuid NOT NULL REFERENCES users(id),
  added_at timestamptz NOT NULL DEFAULT now(),
  removed_by uuid REFERENCES users(id),
  removed_at timestamptz,
  removal_reason text CHECK (removal_reason IS NULL OR length(btrim(removal_reason)) BETWEEN 1 AND 300),
  CHECK ((removed_at IS NULL) = (removed_by IS NULL) AND (removed_at IS NULL) = (removal_reason IS NULL)),
  CHECK (removed_at IS NULL OR removed_at >= added_at),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
-- One active place per person, role and school.
CREATE UNIQUE INDEX school_dismissal_crew_active ON school_dismissal_crew (district_id, school_id, user_id, role)
  WHERE removed_at IS NULL;

-- The signed-in SRO, counselor or secretary, active, at this school, and named
-- on its crew. Everything the crew can do goes through this check.
CREATE FUNCTION eduos_dismissal_crew(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_ctx_role() IN ('sro', 'counselor', 'school_secretary') AND p_school = eduos_ctx_school() AND EXISTS (
    SELECT 1 FROM users u
    JOIN memberships m ON m.user_id = u.id
    JOIN school_dismissal_crew c ON c.user_id = u.id AND c.district_id = m.district_id AND c.school_id = m.school_id
      AND c.role = m.role AND c.removed_at IS NULL
    WHERE u.id = eduos_ctx_user() AND u.status = 'active'
      AND m.district_id = eduos_ctx_district() AND m.school_id = p_school AND m.status = 'active'
      AND m.role = eduos_ctx_role() AND m.role = eduos_ctx_membership_role()
  )
$$;
REVOKE ALL ON FUNCTION eduos_dismissal_crew(uuid) FROM PUBLIC;

CREATE FUNCTION eduos_dismissal_crew_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.added_by IS DISTINCT FROM eduos_ctx_user() OR NEW.removed_at IS NOT NULL OR NEW.removed_by IS NOT NULL
      OR NEW.removal_reason IS NOT NULL THEN
      RAISE EXCEPTION 'invalid crew insert' USING ERRCODE = '23514';
    END IF;
    IF NOT eduos_crew_member_eligible(NEW.district_id, NEW.school_id, NEW.user_id, NEW.role) THEN
      RAISE EXCEPTION 'crew member not eligible' USING ERRCODE = '23514';
    END IF;
    NEW.added_at = now();
    RETURN NEW;
  END IF;
  IF ROW(NEW.district_id, NEW.school_id, NEW.user_id, NEW.role, NEW.added_by, NEW.added_at)
    IS DISTINCT FROM ROW(OLD.district_id, OLD.school_id, OLD.user_id, OLD.role, OLD.added_by, OLD.added_at) THEN
    RAISE EXCEPTION 'immutable crew fields' USING ERRCODE = '23514';
  END IF;
  IF OLD.removed_at IS NOT NULL OR NEW.removed_by IS DISTINCT FROM eduos_ctx_user() OR NEW.removal_reason IS NULL THEN
    RAISE EXCEPTION 'invalid crew removal' USING ERRCODE = '23514';
  END IF;
  NEW.removed_at = now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_dismissal_crew_guard() FROM PUBLIC;

-- The person named holds an active account and an active membership in that
-- role at that school (the manager can't see other users' memberships).
CREATE FUNCTION eduos_crew_member_eligible(p_district uuid, p_school uuid, p_user uuid, p_role text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_crew_manager(p_school) AND p_district = eduos_ctx_district() AND EXISTS (
    SELECT 1 FROM users u JOIN memberships m ON m.user_id = u.id
    WHERE u.id = p_user AND u.status = 'active' AND m.district_id = p_district AND m.school_id = p_school
      AND m.role = p_role AND m.status = 'active' AND p_role IN ('sro', 'counselor', 'school_secretary')
  )
$$;
REVOKE ALL ON FUNCTION eduos_crew_member_eligible(uuid, uuid, uuid, text) FROM PUBLIC;

CREATE TRIGGER school_dismissal_crew_guard BEFORE INSERT OR UPDATE ON school_dismissal_crew
  FOR EACH ROW EXECUTE FUNCTION eduos_dismissal_crew_guard();

ALTER TABLE school_dismissal_crew ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_dismissal_crew FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_dismissal_crew
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read: the school's principal or vice principal, the superintendent, and each person their own rows.
CREATE POLICY crew_read ON school_dismissal_crew AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_crew_manager(school_id) OR eduos_reunification_lead(school_id) OR user_id = eduos_ctx_user());
CREATE POLICY crew_insert ON school_dismissal_crew AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_crew_manager(school_id) AND added_by = eduos_ctx_user()));
CREATE POLICY crew_update ON school_dismissal_crew AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_crew_manager(school_id))
  WITH CHECK (eduos_is_table_owner() OR (eduos_crew_manager(school_id) AND removed_by = eduos_ctx_user()));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('school_dismissal_crew');
  END IF;
END $$;

-- Learner lookup for the crew: name, grade and student number at their own
-- school, nothing else. A query of at least two characters; 25 at most.
CREATE FUNCTION eduos_crew_learners(p_q text)
RETURNS TABLE(id uuid, display_name text, grade_level text, local_student_number text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.id, s.display_name, s.grade_level, s.local_student_number
    FROM students s
   WHERE eduos_dismissal_crew(eduos_ctx_school()) AND s.district_id = eduos_ctx_district() AND s.school_id = eduos_ctx_school()
     AND s.records_deleted_at IS NULL AND length(btrim(p_q)) >= 2
     AND (s.display_name ILIKE '%' || replace(replace(replace(btrim(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%'
          OR s.local_student_number = btrim(p_q))
   ORDER BY s.display_name, s.id LIMIT 25
$$;
REVOKE ALL ON FUNCTION eduos_crew_learners(text) FROM PUBLIC;

-- Reunification: teachers, nurses and leads as before; SROs, counselors and
-- secretaries only while named on the crew.
CREATE OR REPLACE FUNCTION eduos_reunification_staff(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_reunification_lead(p_school) OR eduos_dismissal_crew(p_school) OR EXISTS (
    SELECT 1 FROM users u JOIN memberships m ON m.user_id=u.id
    WHERE u.id=eduos_ctx_user() AND u.status='active'
      AND m.district_id=eduos_ctx_district() AND m.school_id=p_school AND m.status='active'
      AND m.role=eduos_ctx_membership_role() AND m.role=eduos_ctx_role()
      AND m.role IN ('teacher','nurse')
  )
$$;
REVOKE ALL ON FUNCTION eduos_reunification_staff(uuid) FROM PUBLIC;

-- Transport reads (routes, stops, runs): the crew joins principal, vice principal, teacher and driver.
CREATE OR REPLACE FUNCTION eduos_transport_staff(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_is_table_owner() OR eduos_ctx_role()='superintendent'
      OR (eduos_ctx_role() IN ('principal','vice_principal','teacher','driver') AND p_school=eduos_ctx_school())
      OR eduos_dismissal_crew(p_school)
$$;
REVOKE ALL ON FUNCTION eduos_transport_staff(uuid) FROM PUBLIC;

-- Pick-up desk: the crew reads and records the day's pick-up log, marks an
-- early dismissal released, and records a reunification release.
ALTER POLICY scope_read ON pickup_events
  USING (eduos_is_table_owner() OR eduos_safety_lead(school_id) OR (eduos_ctx_role()='teacher' AND school_id=eduos_ctx_school())
         OR eduos_pickup_family(student_id) OR eduos_dismissal_crew(school_id));
-- Crew may record verification/denial outcomes, but a release is written only
-- by the guarded database operation below (never by an arbitrary INSERT).
ALTER POLICY scope_insert ON pickup_events
  WITH CHECK (eduos_is_table_owner() OR (recorded_by=eduos_ctx_user()
    AND (eduos_safety_staff(school_id) OR (eduos_dismissal_crew(school_id) AND event <> 'released'))));
ALTER POLICY scope_read ON pickup_early_dismissals
  USING (eduos_is_table_owner() OR eduos_safety_lead(school_id) OR eduos_pickup_family(student_id)
         OR (eduos_ctx_role()='teacher' AND school_id=eduos_ctx_school()) OR eduos_dismissal_crew(school_id));
-- Crew cannot update this table directly. The guarded release operation owns
-- the approved -> released transition and deliberately preserves approval metadata.
ALTER POLICY scope_update ON pickup_early_dismissals
  USING (eduos_is_table_owner() OR eduos_safety_staff(school_id) OR eduos_pickup_family(student_id))
  WITH CHECK (eduos_is_table_owner() OR eduos_safety_staff(school_id) OR (eduos_pickup_family(student_id) AND status='cancelled'));
-- Crew release events are written only by eduos_pickup_record_release().
ALTER POLICY scope_insert ON safety_events
  WITH CHECK (eduos_is_table_owner() OR (actor_user_id = eduos_ctx_user() AND eduos_safety_incident_staff(school_id)));

-- eduos_pickup_lookup: was 205_custody_school_local_end_date.sql; only the role gate changes.
CREATE OR REPLACE FUNCTION eduos_pickup_lookup(p_hash text)
RETURNS TABLE(tag_id uuid, tag_state text, adult_id uuid, adult_name text, relationship text, adult_kind text, adult_status text,
              student_id uuid, student_name text, grade_level text,
              do_not_release boolean, custody_order boolean, restriction_detail text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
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
     AND (eduos_ctx_role() IN ('principal','teacher') OR eduos_dismissal_crew(eduos_ctx_school()))
$$;
REVOKE ALL ON FUNCTION eduos_pickup_lookup(text) FROM PUBLIC;

-- eduos_pickup_today: was 013_safetyos_pickup.sql; only the role gate changes.
CREATE OR REPLACE FUNCTION eduos_pickup_today()
RETURNS TABLE(student_id uuid, display_name text, grade_level text, event text, at timestamptz, reason text, incident_id uuid,
              adult_name text, relationship text, by_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT e.student_id, s.display_name, s.grade_level, e.event, e.at, e.reason, e.incident_id,
         pa.full_name, pa.relationship, u.display_name
    FROM pickup_events e JOIN students s ON s.id=e.student_id LEFT JOIN pickup_adults pa ON pa.id=e.adult_id JOIN users u ON u.id=e.recorded_by
   WHERE e.district_id=eduos_ctx_district() AND e.school_id=eduos_ctx_school() AND (eduos_ctx_role() IN ('principal','teacher') OR eduos_dismissal_crew(eduos_ctx_school()))
     AND e.service_date=eduos_school_today(eduos_ctx_school())
   ORDER BY e.at, e.id LIMIT 5000
$$;
REVOKE ALL ON FUNCTION eduos_pickup_today() FROM PUBLIC;

-- eduos_pickup_early_today: was 013_safetyos_pickup.sql; only the role gate changes.
CREATE OR REPLACE FUNCTION eduos_pickup_early_today()
RETURNS TABLE(id uuid, student_id uuid, student_name text, adult_name text, dismissal_time text, status text, reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT e.id, e.student_id, s.display_name, pa.full_name, to_char(e.dismissal_time,'HH24:MI'), e.status, e.reason
    FROM pickup_early_dismissals e JOIN students s ON s.id=e.student_id JOIN pickup_adults pa ON pa.id=e.adult_id
   WHERE e.district_id=eduos_ctx_district() AND e.school_id=eduos_ctx_school() AND (eduos_ctx_role() IN ('principal','teacher') OR eduos_dismissal_crew(eduos_ctx_school()))
     AND e.dismissal_date=eduos_school_today(eduos_ctx_school()) AND e.status IN ('approved','released')
   ORDER BY e.dismissal_time
$$;
REVOKE ALL ON FUNCTION eduos_pickup_early_today() FROM PUBLIC;

-- eduos_pickup_guardians: was 200_pickup_family_guards.sql; only the role gate changes.
CREATE OR REPLACE FUNCTION eduos_pickup_guardians(p_student uuid) RETURNS TABLE(user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT l.user_id FROM student_user_links l JOIN students s ON s.id=l.student_id
   WHERE l.student_id=p_student AND l.district_id=eduos_ctx_district() AND s.school_id=eduos_ctx_school()
     AND l.status='active' AND l.relationship IN ('parent','guardian') AND (eduos_ctx_role() IN ('principal','teacher') OR eduos_dismissal_crew(eduos_ctx_school()))
     AND NOT eduos_custody_blocked(p_student, l.user_id)
$$;
REVOKE ALL ON FUNCTION eduos_pickup_guardians(uuid) FROM PUBLIC;

-- eduos_school_leads: was 120; a crew member's blocked pass must alert the leads too.
CREATE OR REPLACE FUNCTION eduos_school_leads() RETURNS TABLE(user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT m.user_id FROM memberships m WHERE m.district_id=eduos_ctx_district() AND m.school_id=eduos_ctx_school()
     AND m.role IN ('principal','vice_principal') AND m.status='active' AND (eduos_ctx_role() IN ('principal','vice_principal','teacher','parent') OR eduos_dismissal_crew(eduos_ctx_school()))
$$;
REVOKE ALL ON FUNCTION eduos_school_leads() FROM PUBLIC;

-- Defense in depth: even if a future policy is broadened, a crew member may
-- not rewrite early-dismissal approval identity or timestamps, nor perform
-- arbitrary transitions. The release function below performs the one allowed
-- approved -> released transition without touching decided_by/decided_at.
CREATE FUNCTION eduos_pickup_early_crew_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT eduos_is_table_owner() AND eduos_dismissal_crew(OLD.school_id) THEN
    IF OLD.status <> 'approved' OR NEW.status <> 'released'
      OR NEW.decided_by IS DISTINCT FROM OLD.decided_by
      OR NEW.decided_at IS DISTINCT FROM OLD.decided_at THEN
      RAISE EXCEPTION 'crew cannot alter early-dismissal approval metadata' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_pickup_early_crew_guard() FROM PUBLIC;
CREATE TRIGGER pickup_early_crew_guard BEFORE UPDATE ON pickup_early_dismissals
  FOR EACH ROW EXECUTE FUNCTION eduos_pickup_early_crew_guard();

-- Single guarded write path for crew releases. It repeats the security-critical
-- checks in PostgreSQL so a caller cannot manufacture append-only release
-- records with a direct INSERT. The API still performs the physical photo-ID
-- check before invoking this function; p_id_checked must be true as evidence
-- that that workflow step completed.
CREATE FUNCTION eduos_pickup_record_release(
  p_tag_id uuid, p_student_id uuid, p_id_checked boolean,
  p_custody_acknowledged boolean, p_incident_id uuid
) RETURNS TABLE(id uuid, at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_lookup record;
  v_incident record;
  v_early_id uuid;
  v_event_id uuid;
  v_at timestamptz;
BEGIN
  IF NOT (eduos_dismissal_crew(eduos_ctx_school()) OR eduos_safety_staff(eduos_ctx_school()))
    OR eduos_ctx_user() IS NULL OR eduos_ctx_school() IS NULL THEN
    RAISE EXCEPTION 'pickup release forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_id_checked IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'photo ID check required' USING ERRCODE = '23514';
  END IF;

  SELECT l.* INTO v_lookup
    FROM pickup_tags t
    CROSS JOIN LATERAL eduos_pickup_lookup(t.code_hash) l
   WHERE t.id = p_tag_id AND l.student_id = p_student_id
   LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'pickup pass is not eligible for release' USING ERRCODE = '23514';
  END IF;
  IF v_lookup.tag_state <> 'valid' OR v_lookup.adult_status <> 'approved' OR v_lookup.do_not_release THEN
    RAISE EXCEPTION 'pickup pass is not eligible for release' USING ERRCODE = '23514';
  END IF;
  IF v_lookup.custody_order AND p_custody_acknowledged IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'custody order acknowledgement required' USING ERRCODE = '23514';
  END IF;

  SELECT i.id, i.status INTO v_incident
    FROM safety_incidents i
   WHERE i.district_id = eduos_ctx_district() AND i.school_id = eduos_ctx_school()
     AND i.status IN ('active', 'reunification')
   LIMIT 1;
  IF FOUND THEN
    IF v_incident.status = 'active' THEN
      RAISE EXCEPTION 'release blocked by active safety incident' USING ERRCODE = '23514';
    END IF;
    IF p_incident_id IS DISTINCT FROM v_incident.id THEN
      RAISE EXCEPTION 'reunification incident mismatch' USING ERRCODE = '23514';
    END IF;
  ELSIF p_incident_id IS NOT NULL THEN
    RAISE EXCEPTION 'reunification incident is not live' USING ERRCODE = '23514';
  END IF;

  WITH target AS (
    SELECT e.id FROM pickup_early_dismissals e
     WHERE e.student_id = p_student_id AND e.adult_id = v_lookup.adult_id
       AND e.school_id = eduos_ctx_school()
       AND e.dismissal_date = eduos_school_today(eduos_ctx_school())
       AND e.status = 'approved'
     ORDER BY e.dismissal_time, e.id
     FOR UPDATE LIMIT 1
  )
  UPDATE pickup_early_dismissals e SET status = 'released'
    FROM target WHERE e.id = target.id
  RETURNING e.id INTO v_early_id;

  INSERT INTO pickup_events(
    district_id, school_id, student_id, adult_id, tag_id, event, id_checked,
    early_dismissal_id, incident_id, reason, recorded_by, service_date
  ) VALUES (
    eduos_ctx_district(), eduos_ctx_school(), p_student_id, v_lookup.adult_id, p_tag_id,
    'released', true, v_early_id, p_incident_id,
    CASE WHEN v_lookup.custody_order THEN 'custody order acknowledged' ELSE NULL END,
    eduos_ctx_user(), eduos_school_today(eduos_ctx_school())
  ) RETURNING pickup_events.id, pickup_events.at INTO v_event_id, v_at;

  IF p_incident_id IS NOT NULL THEN
    INSERT INTO safety_events(
      district_id, school_id, incident_id, event, actor_user_id, actor_role, detail
    ) VALUES (
      eduos_ctx_district(), eduos_ctx_school(), p_incident_id, 'released',
      eduos_ctx_user(), eduos_ctx_role(), '1 learner released to an approved adult'
    );
  END IF;

  RETURN QUERY SELECT v_event_id, v_at;
END $$;
REVOKE ALL ON FUNCTION eduos_pickup_record_release(uuid, uuid, boolean, boolean, uuid) FROM PUBLIC;
