-- ATH-07B. A fixed annual cutoff may fall on the day of clearance.
ALTER TABLE sports_eligibility_policy
  ADD COLUMN physical_expiry_month smallint,
  ADD COLUMN physical_expiry_day smallint,
  ADD CHECK ((physical_expiry_month IS NULL AND physical_expiry_day IS NULL) OR
    (physical_expiry_month IS NOT NULL AND physical_expiry_day IS NOT NULL AND physical_expiry_month BETWEEN 1 AND 12
     AND physical_expiry_day BETWEEN 1 AND (ARRAY[31,29,31,30,31,30,31,31,30,31,30,31])[physical_expiry_month]));
ALTER TABLE student_physical_clearances DROP CONSTRAINT student_physical_clearances_check,
  ADD CHECK (expires_on BETWEEN cleared_on AND cleared_on + 800);

CREATE OR REPLACE FUNCTION eduos_can_record_physical(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT FROM memberships m WHERE m.district_id=eduos_ctx_district()
    AND m.school_id=p_school AND p_school=eduos_ctx_school() AND m.user_id=eduos_ctx_user()
    AND m.role=eduos_ctx_role() AND m.role IN ('nurse','athletic_trainer') AND m.status='active')
$$;

CREATE OR REPLACE FUNCTION eduos_can_read_physical(p_school uuid, p_student uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT FROM students s WHERE s.district_id=eduos_ctx_district() AND s.school_id=p_school AND s.id=p_student)
    AND (eduos_is_linked_student(p_student) OR (p_school=eduos_ctx_school() AND (
      eduos_ctx_role() IN ('principal','vice_principal') OR eduos_is_athletic_director(p_school)
      OR (eduos_ctx_role()='nurse' AND eduos_can_record_physical(p_school))
      OR EXISTS (SELECT FROM activity_roster_entries r JOIN school_activities a
        ON a.id=r.activity_id AND a.district_id=r.district_id AND a.school_id=r.school_id
        WHERE r.district_id=eduos_ctx_district() AND r.school_id=p_school AND r.student_id=p_student AND r.status='active'
          AND (eduos_is_activity_staff(a.id, ARRAY['coach']) OR
            (eduos_ctx_role()='athletic_trainer' AND eduos_can_record_physical(p_school) AND a.kind='sport' AND a.status='published'))))))
$$;

-- The student FK alone does not bind the learner to the supplied school.
ALTER POLICY physical_insert ON student_physical_clearances WITH CHECK (eduos_is_table_owner() OR
  (recorded_by=eduos_ctx_user() AND eduos_can_record_physical(school_id) AND eduos_can_read_physical(school_id,student_id)));

CREATE FUNCTION eduos_physical_teams() RETURNS TABLE(id uuid, title text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.id,a.title FROM school_activities a WHERE a.district_id=eduos_ctx_district()
    AND a.school_id=eduos_ctx_school() AND a.kind='sport' AND a.status='published'
    AND eduos_can_record_physical(a.school_id) ORDER BY a.title
$$;

CREATE FUNCTION eduos_physical_status(p_student uuid) RETURNS TABLE(cleared_on date, expires_on date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.cleared_on,p.expires_on FROM students s
    LEFT JOIN LATERAL (SELECT x.cleared_on,x.expires_on FROM student_physical_clearances x
      WHERE x.district_id=eduos_ctx_district() AND x.school_id=s.school_id AND x.student_id=p_student
      ORDER BY x.recorded_at DESC LIMIT 1) p ON true
    WHERE s.district_id=eduos_ctx_district() AND s.id=p_student AND eduos_can_read_physical(s.school_id,p_student)
$$;

CREATE FUNCTION eduos_team_physicals(p_team uuid)
RETURNS TABLE(student_id uuid, display_name text, grade_level text, jersey_number smallint, cleared_on date, expires_on date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id,s.display_name,s.grade_level,r.jersey_number,p.cleared_on,p.expires_on
    FROM eduos_physical_teams() a JOIN activity_roster_entries r ON r.activity_id=a.id
    JOIN students s ON s.id=r.student_id AND s.school_id=r.school_id AND s.district_id=r.district_id
    CROSS JOIN LATERAL eduos_physical_status(s.id) p
    WHERE a.id=p_team AND r.district_id=eduos_ctx_district() AND r.school_id=eduos_ctx_school() AND r.status='active'
    ORDER BY s.display_name LIMIT 500
$$;

CREATE FUNCTION eduos_physical_length() RETURNS TABLE(days integer, month integer, day integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT physical_days,physical_expiry_month,physical_expiry_day FROM sports_eligibility_policy
    WHERE district_id=eduos_ctx_district() AND eduos_can_record_physical(eduos_ctx_school())
$$;

CREATE FUNCTION eduos_record_physical(p_student uuid, p_cleared date, p_expires date)
RETURNS TABLE(id uuid, cleared_on date, expires_on date)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO student_physical_clearances AS x(district_id,school_id,student_id,cleared_on,expires_on,recorded_by)
    SELECT s.district_id,s.id,p_student,p_cleared,p_expires,eduos_ctx_user() FROM schools s
    WHERE s.district_id=eduos_ctx_district() AND s.id=eduos_ctx_school()
      AND eduos_can_record_physical(s.id) AND eduos_can_read_physical(s.id,p_student)
      AND p_cleared <= (now() AT TIME ZONE s.timezone)::date
    RETURNING x.id,x.cleared_on,x.expires_on
$$;
REVOKE ALL ON FUNCTION eduos_can_record_physical(uuid), eduos_can_read_physical(uuid,uuid),
  eduos_physical_teams(), eduos_physical_status(uuid), eduos_team_physicals(uuid),
  eduos_physical_length(), eduos_record_physical(uuid,date,date) FROM PUBLIC;

-- District leaders see counts only, never individual dates or names.
CREATE FUNCTION eduos_school_physical_counts(p_school uuid)
RETURNS TABLE(cleared int, expiring int, expired int, missing int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT count(*) FILTER (WHERE p.expires_on > r.today+30)::int,
         count(*) FILTER (WHERE p.expires_on BETWEEN r.today AND r.today+30)::int,
         count(*) FILTER (WHERE p.expires_on < r.today)::int,
         count(*) FILTER (WHERE p.expires_on IS NULL)::int
    FROM (SELECT DISTINCT s.id, (now() AT TIME ZONE sc.timezone)::date AS today
      FROM students s JOIN schools sc ON sc.id=s.school_id AND sc.district_id=s.district_id
      JOIN activity_roster_entries e ON e.student_id=s.id AND e.school_id=s.school_id AND e.district_id=s.district_id
      JOIN school_activities a ON a.id=e.activity_id AND a.school_id=e.school_id AND a.district_id=e.district_id
      WHERE eduos_ctx_role()='superintendent' AND s.district_id=eduos_ctx_district() AND s.school_id=p_school
        AND e.status='active' AND a.kind='sport' AND a.status='published') r
    LEFT JOIN LATERAL (SELECT x.expires_on FROM student_physical_clearances x
      WHERE x.district_id=eduos_ctx_district() AND x.school_id=p_school AND x.student_id=r.id
      ORDER BY x.recorded_at DESC LIMIT 1) p ON true
$$;
REVOKE ALL ON FUNCTION eduos_school_physical_counts(uuid) FROM PUBLIC;
