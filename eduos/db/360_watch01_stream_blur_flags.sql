-- WATCH-01 slice 7 part 1 (db/360): the crew's blur flag (requirements section 11).
-- Blurring one named student by software would need face recognition, which
-- EduOS never does. Instead a principal (or the superintendent) flags the
-- students on a streamed event who must be blurred or kept off camera, and
-- the event's crew sees that list before and during the event and does it by
-- hand in their streaming software. The crew is the event's own staff: the
-- school's principals, the superintendent, whoever created the event, and the
-- coaches and advisors of its activity. The list also names the event's
-- students whose media consent isn't approved (activity_media_participants),
-- since those are the ones the "unconsented minors masked" setting promises
-- to hide. No reason is stored with a flag, and nothing here reads images.
--
-- Definer-only table: the runtime role has no direct grant (runtime_grants.template.sql).

CREATE TABLE event_stream_blur_flags (
  district_id uuid NOT NULL REFERENCES districts(id) ON DELETE CASCADE,
  school_id uuid NOT NULL,
  event_id uuid NOT NULL REFERENCES school_events(id) ON DELETE CASCADE,
  student_id uuid NOT NULL,
  flagged_by uuid NOT NULL REFERENCES users(id),
  flagged_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (event_id, student_id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id) ON DELETE CASCADE
);
ALTER TABLE event_stream_blur_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_stream_blur_flags FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON event_stream_blur_flags
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY owner_only ON event_stream_blur_flags AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('event_stream_blur_flags');
  END IF;
END $$;

-- Roles come from the session context, never from the table owner (AGENTS.md: definers run as the owner).
CREATE FUNCTION eduos_stream_blur_lead(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_ctx_role() = 'superintendent' OR (eduos_ctx_role() = 'principal' AND eduos_ctx_school() = p_school)
$$;

CREATE FUNCTION eduos_stream_blur_crew(p_event uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM school_events e
     WHERE e.id = p_event AND e.district_id = eduos_ctx_district()
       AND (eduos_stream_blur_lead(e.school_id)
         OR (eduos_ctx_school() = e.school_id AND eduos_ctx_role() IN ('teacher', 'vice_principal', 'principal')
             AND (e.created_by = eduos_ctx_user()
               OR EXISTS (SELECT 1 FROM activity_staff s WHERE s.district_id = e.district_id AND s.activity_id = e.activity_id
                            AND s.user_id = eduos_ctx_user())))))
$$;

-- Sets or clears one student's flag. Answers ok, event_not_found, not_allowed or student_not_at_school.
CREATE FUNCTION eduos_stream_blur_set(p_event uuid, p_student uuid, p_on boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); e record;
BEGIN
  IF d IS NULL OR eduos_ctx_user() IS NULL THEN RAISE EXCEPTION 'session context required' USING ERRCODE = '42501'; END IF;
  SELECT id, school_id INTO e FROM school_events WHERE id = p_event AND district_id = d;
  IF NOT FOUND THEN RETURN 'event_not_found'; END IF;
  IF NOT eduos_stream_blur_lead(e.school_id) THEN RETURN 'not_allowed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM students s WHERE s.id = p_student AND s.district_id = d AND s.school_id = e.school_id) THEN
    RETURN 'student_not_at_school';
  END IF;
  IF p_on THEN
    INSERT INTO event_stream_blur_flags(district_id, school_id, event_id, student_id, flagged_by)
      VALUES (d, e.school_id, e.id, p_student, eduos_ctx_user()) ON CONFLICT (event_id, student_id) DO NOTHING;
  ELSE
    DELETE FROM event_stream_blur_flags WHERE event_id = e.id AND student_id = p_student AND district_id = d;
  END IF;
  RETURN 'ok';
END; $$;

-- The crew's list: each student to blur or keep off camera, and why (the school's flag, or media consent not approved).
CREATE FUNCTION eduos_stream_blur_list(p_event uuid)
RETURNS TABLE(student_id uuid, display_name text, grade_level text, school_flag boolean, consent_missing boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); e record;
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'session context required' USING ERRCODE = '42501'; END IF;
  SELECT id, school_id, activity_id INTO e FROM school_events WHERE id = p_event AND district_id = d;
  IF NOT FOUND THEN RAISE EXCEPTION 'event not found' USING ERRCODE = 'P0002'; END IF;
  IF NOT eduos_stream_blur_crew(p_event) THEN RAISE EXCEPTION 'not the event crew' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
    WITH flagged AS (SELECT f.student_id FROM event_stream_blur_flags f WHERE f.event_id = e.id AND f.district_id = d),
         unconsented AS (
           SELECT DISTINCT p.student_id FROM activity_media_participants p
             JOIN activity_media_assets m ON m.id = p.media_asset_id AND m.district_id = p.district_id
            WHERE p.district_id = d AND p.school_id = e.school_id AND p.consent_status <> 'approved'
              AND (m.event_id = e.id OR (e.activity_id IS NOT NULL AND m.activity_id = e.activity_id)))
    SELECT s.id, s.display_name, s.grade_level,
           s.id IN (SELECT f.student_id FROM flagged f), s.id IN (SELECT u.student_id FROM unconsented u)
      FROM students s
     WHERE s.district_id = d AND (s.id IN (SELECT f.student_id FROM flagged f) OR s.id IN (SELECT u.student_id FROM unconsented u))
     ORDER BY s.display_name, s.id;
END; $$;

REVOKE ALL ON FUNCTION eduos_stream_blur_lead(uuid), eduos_stream_blur_crew(uuid), eduos_stream_blur_set(uuid, uuid, boolean),
  eduos_stream_blur_list(uuid) FROM PUBLIC;
