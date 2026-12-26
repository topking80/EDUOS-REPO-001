-- ATH-07 (docs/ATH-07-PHYSICAL-CLEARANCE-REQUIREMENTS.md, section 8): 30 days before a sports physical expires, the
-- learner's guardians and the school's nurse, and its athletic trainer for a current athlete, are told once.
-- src/physical-expiry-notices.js runs the job. Each physical is stamped here so its notice is never sent twice;
-- student_physical_clearances is append-only, so the stamp can't live there. The runtime role has no access to the stamps.
CREATE TABLE physical_expiry_notices (
  clearance_id uuid PRIMARY KEY REFERENCES student_physical_clearances(id) ON DELETE CASCADE,
  district_id uuid NOT NULL REFERENCES districts(id) ON DELETE CASCADE,
  sent_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE physical_expiry_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE physical_expiry_notices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON physical_expiry_notices
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY physical_expiry_notices_owner_only ON physical_expiry_notices AS RESTRICTIVE
  USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
SELECT eduos_close_to_chief_of_staff('physical_expiry_notices');

-- Stamps the physicals that are due and returns who to tell. Due: the learner's latest physical at their current school (the
-- one eduos_physical_status shows) expires within 30 days, on the school's calendar, and hasn't expired. The recipients can
-- all read that status already. A guardian under a custody restriction isn't told, and a trainer only about an athlete on a
-- published sports team. A physical with nobody to tell isn't stamped, so a nurse or guardian added later still hears.
-- Only the job may call it (no session): it reads every district, so it returns the first name and the date, nothing more.
CREATE FUNCTION eduos_physical_expiry_stage(p_now timestamptz, p_limit integer DEFAULT 200)
RETURNS TABLE(district_id uuid, school_id uuid, clearance_id uuid, first_name text, expires_on date, recipients uuid[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE d uuid; k integer; lim integer := greatest(1, least(p_limit, 1000));
BEGIN
  IF eduos_ctx_role() <> '' OR eduos_ctx_user() IS NOT NULL OR eduos_ctx_district() IS NOT NULL THEN
    RAISE insufficient_privilege;
  END IF;
  -- Forced RLS applies to the owner too, so read one district at a time under that district's context; the roster and
  -- team policies also need a role that may read them (as in db/264).
  PERFORM set_config('app.role', 'superintendent', true);
  FOR d IN SELECT x.id FROM districts x ORDER BY x.id LOOP
    EXIT WHEN lim <= 0;
    PERFORM set_config('app.district_id', d::text, true);
    RETURN QUERY
      WITH due AS (
        SELECT p.id, s.school_id, split_part(btrim(s.display_name), ' ', 1) AS first_name, p.expires_on, r.recipients
          FROM student_physical_clearances p
          JOIN students s ON s.id = p.student_id AND s.district_id = p.district_id AND s.school_id = p.school_id
          JOIN schools sc ON sc.id = s.school_id AND sc.district_id = s.district_id
          CROSS JOIN LATERAL (SELECT (p_now AT TIME ZONE eduos_zone_or_utc(sc.timezone))::date AS today) t
          CROSS JOIN LATERAL (SELECT array_agg(DISTINCT u.user_id) AS recipients FROM (
            SELECT l.user_id FROM student_user_links l
             WHERE l.district_id = d AND l.student_id = s.id AND l.status = 'active' AND l.relationship IN ('parent', 'guardian')
               AND NOT eduos_custody_blocked(s.id, l.user_id)
            UNION ALL
            SELECT m.user_id FROM memberships m
             WHERE m.district_id = d AND m.school_id = s.school_id AND m.status = 'active'
               AND (m.role = 'nurse' OR (m.role = 'athletic_trainer' AND EXISTS (
                 SELECT FROM activity_roster_entries e JOIN school_activities a
                     ON a.id = e.activity_id AND a.district_id = e.district_id AND a.school_id = e.school_id
                  WHERE e.district_id = d AND e.school_id = s.school_id AND e.student_id = s.id AND e.status = 'active'
                    AND a.kind = 'sport' AND a.status = 'published')))) u) r
         WHERE p.district_id = d AND p.expires_on BETWEEN t.today AND t.today + 30
           AND s.records_deleted_at IS NULL AND r.recipients IS NOT NULL
           AND NOT EXISTS (SELECT FROM student_physical_clearances newer
             WHERE newer.district_id = d AND newer.student_id = p.student_id AND newer.school_id = p.school_id
               AND (newer.recorded_at, newer.id) > (p.recorded_at, p.id))
           AND NOT EXISTS (SELECT FROM physical_expiry_notices n WHERE n.clearance_id = p.id)
         ORDER BY p.expires_on, p.id LIMIT lim
      ), stamped AS (
        INSERT INTO physical_expiry_notices(clearance_id, district_id) SELECT due.id, d FROM due
          ON CONFLICT DO NOTHING RETURNING clearance_id
      )
      SELECT d, due.school_id, due.id, due.first_name, due.expires_on, due.recipients
        FROM due JOIN stamped ON stamped.clearance_id = due.id;
    GET DIAGNOSTICS k = ROW_COUNT;
    lim := lim - k;
  END LOOP;
  PERFORM set_config('app.district_id', '', true);
  PERFORM set_config('app.role', '', true);
END $$;
REVOKE ALL ON FUNCTION eduos_physical_expiry_stage(timestamptz, integer) FROM PUBLIC;
