-- Date checks use the school's or district's own day (owner decision, 26 December 2026).
-- These compared with the UTC day: in the eastern United States a deadline
-- ended at 7 or 8 PM on its last day, and west of UTC tomorrow's date was accepted as today.
-- Only the day changes. Each function keeps its owner, grants and settings.
DO $$
DECLARE f record; def text; utc_day text := '\mcurrent_date\M|\(clock_timestamp\(\) AT TIME ZONE ''UTC''\)::date';
BEGIN
  FOR f IN SELECT * FROM (VALUES
    ('eduos_association_membership_guard()', 'eduos_school_today(NEW.school_id)'),
    ('eduos_athletic_team_registration_guard()', 'eduos_school_today(NEW.school_id)'),
    ('eduos_athletic_rule_modification_parent_guard()', 'eduos_district_today(NEW.district_id)'),
    ('eduos_competition_placement_error(uuid,uuid,uuid,uuid,date,date,uuid)', 'eduos_school_today(p_school)'),
    ('eduos_athletic_challenge_board()', 'eduos_district_today(eduos_ctx_district())'),
    ('eduos_district_association_member_schools(uuid,text)', 'eduos_district_today(p_district)'),
    ('eduos_intervention_progress_insert()', 'eduos_school_today(plan.school_id)'),
    ('eduos_sports_eligibility_inputs(uuid)', 'eduos_district_today(d)'),
    ('eduos_sports_slip_family()', 'eduos_district_today(eduos_ctx_district())'),
    ('eduos_sports_slip_sign(uuid,uuid,text,text,text,uuid)', 'eduos_district_today(eduos_ctx_district())'),
    ('eduos_sports_slip_signing_sha256(uuid,uuid)', 'eduos_district_today(eduos_ctx_district())'),
    ('eduos_field_trip_guard()', 'eduos_school_today(NEW.school_id)'),
    ('eduos_trip_permission_guard()', 'eduos_school_today(t.school_id)'),
    ('eduos_student_holds_rights(uuid)', 'eduos_school_today((SELECT s.school_id FROM students s WHERE s.id = p_student))'),
    -- Association staff act outside any district, so "today or later" is today in the last US time zone.
    ('eduos_state_association_sanction_version_add(uuid,uuid,integer,text,jsonb,uuid)', '(now() AT TIME ZONE ''Pacific/Pago_Pago'')::date'),
    ('eduos_state_association_appeal_hearing(uuid,uuid,uuid,date,jsonb)', '(now() AT TIME ZONE ''Pacific/Pago_Pago'')::date')
  ) AS x(sig, today) LOOP
    def := pg_get_functiondef(f.sig::regprocedure);
    IF def !~ utc_day THEN RAISE EXCEPTION '% no longer uses the UTC day', f.sig; END IF;
    EXECUTE regexp_replace(def, utc_day, f.today, 'g');
  END LOOP;
END $$;

-- A CHECK can't look up a school, so it allows for a day that starts before UTC's (Guam).
-- The routes compare with the school's or district's own day.
ALTER TABLE state_standard_sets DROP CONSTRAINT state_standard_sets_adopted_on_check;
ALTER TABLE state_standard_sets ADD CONSTRAINT state_standard_sets_adopted_on_check
  CHECK (isfinite(adopted_on) AND adopted_on <= current_date + 1);
ALTER TABLE cte_program_participants DROP CONSTRAINT cte_program_participants_started_on_check;
ALTER TABLE cte_program_participants ADD CONSTRAINT cte_program_participants_started_on_check
  CHECK (started_on BETWEEN DATE '0001-01-01' AND current_date + 1);
ALTER TABLE reading_screening_results DROP CONSTRAINT reading_screening_results_administered_on_check;
ALTER TABLE reading_screening_results ADD CONSTRAINT reading_screening_results_administered_on_check
  CHECK (administered_on BETWEEN DATE '0001-01-01' AND current_date + 1);
ALTER TABLE student_readiness_records DROP CONSTRAINT student_readiness_records_completed_on_check;
ALTER TABLE student_readiness_records ADD CONSTRAINT student_readiness_records_completed_on_check
  CHECK (completed_on BETWEEN DATE '0001-01-01' AND current_date + 1);

-- As db/310, with the school's day.
ALTER POLICY progress_points_insert ON support_plan_progress_points
  WITH CHECK (eduos_is_table_owner() OR (
    recorded_by = eduos_ctx_user()
    AND EXISTS (
      SELECT 1 FROM support_plan_measures m JOIN student_support_plans p ON p.id = m.plan_id
      WHERE m.id = measure_id AND m.plan_id = support_plan_progress_points.plan_id
        AND m.status = 'active' AND p.status = 'active'
        AND observed_on BETWEEN p.start_date AND eduos_school_today(p.school_id)
    )
  ));
