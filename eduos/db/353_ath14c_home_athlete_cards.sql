-- ATH-14 part C follow-up: an athletic trainer reads the HO-02 action cards of
-- its own school's athletes (docs/ATH-14-ATHLETIC-DIRECTOR-DASHBOARD-REQUIREMENTS.md,
-- section 7d build note 1; owner, Mathew, 20 December 2026: "Fix their cards
-- to see their home school also").
--
--   * Only the four plain card fields (the condition's name, what to do, where
--     the medicine is, who to call), never the clinical text, as for the
--     traveling cards (db/349).
--   * Only active cards shared with staff under HO-02 (eduos_ho_card_shareable),
--     only for learners of the trainer's school on an active roster of a
--     published sport there, and only while the trainer holds an active
--     athletic_trainer membership at that school. The role in the request
--     context is not enough: a session that outlives its membership reads nothing.
--   * Definer-only, like the Health Office; every read goes in ho_read_log.
--   * No table: eduos_ho_cards stays closed to the role (db/347).

ALTER TABLE ho_read_log DROP CONSTRAINT IF EXISTS ho_read_log_record_type_check;
ALTER TABLE ho_read_log ADD CONSTRAINT ho_read_log_record_type_check
  CHECK (record_type IN ('visit','visit_list','family_visits','care_plans','family_care_plans','card','card_list','emergency','emergency_contacts','access_grants',
    'travel_card_list','travel_card_send','travel_cards','travel_card_follow_ups','home_athlete_cards'));

CREATE FUNCTION eduos_athletic_home_cards() RETURNS TABLE(id uuid, student_id uuid, athlete_name text, teams text[], condition_name text, what_to_do text,
    medicine_location text, who_to_call text, updated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF coalesce(eduos_ctx_role(), '') <> 'athletic_trainer' OR eduos_ctx_school() IS NULL
     OR NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = eduos_ctx_user() AND m.district_id = eduos_ctx_district()
                     AND m.school_id = eduos_ctx_school() AND m.role = 'athletic_trainer' AND m.status = 'active') THEN
    RETURN;
  END IF;
  RETURN QUERY SELECT p.id, s.id, s.display_name, r.teams, p.condition_name, p.what_to_do, p.medicine_location, p.who_to_call, p.updated_at
    FROM (SELECT e.student_id AS sid, array_agg(DISTINCT a.title ORDER BY a.title) AS teams
            FROM activity_roster_entries e
            JOIN school_activities a ON a.id = e.activity_id AND a.district_id = e.district_id AND a.school_id = e.school_id
           WHERE e.district_id = eduos_ctx_district() AND e.school_id = eduos_ctx_school() AND e.status = 'active'
             AND a.kind = 'sport' AND a.status = 'published'
           GROUP BY e.student_id) r
    JOIN students s ON s.id = r.sid AND s.district_id = eduos_ctx_district() AND s.school_id = eduos_ctx_school()
    JOIN ho_care_plans p ON p.district_id = s.district_id AND p.student_id = s.id
   WHERE eduos_ho_card_shareable(p)
   ORDER BY s.display_name, s.id, p.created_at;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM eduos_athletic_card_log(eduos_ctx_school(), NULL, 'home_athlete_cards', NULL, n);
END $$;
REVOKE ALL ON FUNCTION eduos_athletic_home_cards() FROM PUBLIC;
