-- OPS-11 slice 5b: a volunteer's own list of the activities they are assigned
-- to, so their screen knows which to open. The volunteer stays closed to every
-- table (db/259); this definer returns only the id, the title, the kind and
-- whether it meets today, for a live assignment with a live, unexpired
-- certification. It reads the caller's role and user before anything else.
CREATE FUNCTION eduos_volunteer_activities()
RETURNS TABLE(activity_id uuid, title text, kind text, meets_today boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE me uuid := eduos_ctx_user();
BEGIN
  IF eduos_ctx_role() IS DISTINCT FROM 'volunteer' OR me IS NULL THEN
    RAISE EXCEPTION 'volunteers only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT a.id, a.title, a.kind,
           CASE a.kind
             WHEN 'program' THEN EXISTS (SELECT 1 FROM school_program_schedules p WHERE p.activity_id = a.id
                                   AND (p.days & (1 << (extract(isodow FROM eduos_school_today(v.school_id))::integer - 1))) <> 0)
             ELSE EXISTS (SELECT 1 FROM field_trips t WHERE t.activity_id = a.id AND t.status = 'approved' AND t.trip_date = eduos_school_today(v.school_id))
           END
      FROM activity_volunteers v JOIN school_activities a ON a.id = v.activity_id AND a.district_id = v.district_id
     WHERE v.user_id = me AND v.district_id = eduos_ctx_district() AND v.ended_at IS NULL
       AND EXISTS (SELECT 1 FROM volunteer_certifications c WHERE c.school_id = v.school_id AND c.user_id = me AND c.ended_at IS NULL
                     AND c.expires_on >= eduos_school_today(v.school_id))
     ORDER BY a.title LIMIT 200;
END $$;
REVOKE ALL ON FUNCTION eduos_volunteer_activities() FROM PUBLIC;
