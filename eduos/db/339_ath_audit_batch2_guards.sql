-- ATH-2/ATH-3/ATH-11 audit batch 2: tighten contest, team-registration, and championship eligibility guards.

-- Allow SECURITY DEFINER guards owned by the table owner (such as eduos_contest_schedule_error)
-- to verify cross-school opponent sports on school_activities without widening eduos_app RLS.
DROP POLICY IF EXISTS school_activities_owner_read ON school_activities;
CREATE POLICY school_activities_owner_read ON school_activities FOR SELECT
  USING (eduos_is_table_owner());

CREATE OR REPLACE FUNCTION eduos_team_registration_error(
  p_district uuid, p_school uuid, p_activity uuid, p_association text, p_membership uuid,
  p_placement uuid, p_coach uuid, p_from date, p_to date
) RETURNS text LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  membership school_association_memberships%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM school_activities a WHERE a.id = p_activity
      AND a.district_id = p_district AND a.school_id = p_school AND a.kind = 'sport') THEN
    RETURN 'team_registration_activity_not_found';
  END IF;

  SELECT * INTO membership FROM school_association_memberships m
    WHERE m.id = p_membership AND m.district_id = p_district AND m.school_id = p_school;
  IF NOT FOUND THEN RETURN 'team_registration_membership_not_found'; END IF;
  IF membership.status <> 'active' OR membership.association_ref <> p_association
      OR (p_activity::text = ANY(membership.activity_scope)) IS NOT TRUE
      OR membership.effective_from > p_from OR membership.effective_to < p_to THEN
    RETURN 'team_registration_membership_required';
  END IF;

  IF p_placement IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM school_competition_placements p JOIN athletic_competition_groupings g ON g.id = p.grouping_id
      WHERE p.id = p_placement AND p.district_id = p_district AND p.school_id = p_school
        AND p.activity_id = p_activity AND g.district_id = p_district AND g.association_ref = p_association
        AND p.status = 'active' AND g.status = 'active'
        AND p.effective_from <= p_from AND p.effective_to >= p_to
  ) THEN RETURN 'team_registration_placement_not_found'; END IF;

  IF p_coach IS NOT NULL AND NOT EXISTS (SELECT 1 FROM activity_staff s
      WHERE s.district_id = p_district AND s.school_id = p_school AND s.activity_id = p_activity
        AND s.user_id = p_coach AND s.staff_role = 'coach' AND s.ended_at IS NULL) THEN
    RETURN 'team_registration_coach_not_found';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION eduos_team_registration_error(uuid,uuid,uuid,text,uuid,uuid,uuid,date,date) FROM PUBLIC;

CREATE OR REPLACE FUNCTION eduos_contest_schedule_error(
  p_district uuid, p_school uuid, p_event uuid, p_host uuid, p_opponent uuid
) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  e record;
  host athletic_team_registrations%ROWTYPE;
  opponent athletic_team_registrations%ROWTYPE;
  contest_date date;
BEGIN
  IF (p_district = eduos_ctx_district() AND eduos_contest_host_writer(p_school)) IS NOT TRUE THEN
    RETURN 'contest_not_found';
  END IF;
  SELECT * INTO e FROM eduos_official_contest(p_event);
  IF NOT FOUND THEN RETURN 'contest_event_not_found'; END IF;
  IF EXISTS (SELECT 1 FROM school_events WHERE id = p_event AND status = 'cancelled') THEN
    RETURN 'contest_event_cancelled';
  END IF;

  -- Match the ATH-08 host-local date and UTC fallback.
  SELECT (e.starts_at AT TIME ZONE coalesce(z.name, 'UTC'))::date INTO contest_date
    FROM schools s LEFT JOIN pg_timezone_names z ON z.name = s.timezone WHERE s.id = p_school;
  SELECT * INTO host FROM athletic_team_registrations
    WHERE id = p_host AND district_id = p_district AND school_id = p_school;
  IF NOT FOUND THEN RETURN 'contest_registration_not_found'; END IF;
  IF host.status <> 'approved' OR host.activity_id <> e.activity_id
      OR contest_date NOT BETWEEN host.effective_from AND host.effective_to
      OR NOT EXISTS (SELECT 1 FROM school_association_memberships m
        WHERE m.id = host.membership_id AND m.district_id = p_district AND m.school_id = p_school
          AND m.status = 'active' AND m.association_ref = host.association_ref
          AND (host.activity_id::text = ANY(m.activity_scope)) IS TRUE
          AND contest_date BETWEEN m.effective_from AND m.effective_to) THEN
    RETURN 'contest_host_ineligible';
  END IF;
  IF p_opponent IS NOT NULL THEN
    SELECT * INTO opponent FROM athletic_team_registrations
      WHERE id = p_opponent AND district_id = p_district;
    IF NOT FOUND THEN RETURN 'contest_registration_not_found'; END IF;
    IF opponent.status <> 'approved' OR opponent.school_id = p_school
        OR opponent.association_ref <> host.association_ref OR opponent.level <> host.level
        OR contest_date NOT BETWEEN opponent.effective_from AND opponent.effective_to
        OR NOT EXISTS (SELECT 1 FROM school_activities ha JOIN school_activities oa ON oa.id = opponent.activity_id
          WHERE ha.id = host.activity_id AND ha.district_id = p_district AND oa.district_id = p_district
            AND ha.kind = 'sport' AND oa.kind = 'sport' AND ha.title = oa.title)
        OR NOT EXISTS (SELECT 1 FROM school_association_memberships m
          WHERE m.id = opponent.membership_id AND m.district_id = p_district AND m.school_id = opponent.school_id
            AND m.status = 'active' AND m.association_ref = opponent.association_ref
            AND (opponent.activity_id::text = ANY(m.activity_scope)) IS TRUE
            AND contest_date BETWEEN m.effective_from AND m.effective_to) THEN
      RETURN 'contest_opponent_ineligible';
    END IF;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION eduos_contest_schedule_error(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION eduos_championship_entry_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  ch athletic_championships%ROWTYPE;
  registration athletic_team_registrations%ROWTYPE;
  today date;
  superintendent boolean := eduos_championship_superintendent();
BEGIN
  IF (NEW.district_id = eduos_ctx_district() AND (superintendent OR eduos_contest_host_writer(NEW.school_id))) IS NOT TRUE THEN
    RAISE EXCEPTION 'championship entry write is forbidden' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF (NEW.status = 'entered' AND NEW.entered_by = eduos_ctx_user()) IS NOT TRUE THEN
      RAISE EXCEPTION 'championship entry is forbidden' USING ERRCODE = '42501';
    END IF;
    NEW.entered_at := now();
  ELSE
    IF ROW(NEW.id,NEW.district_id,NEW.school_id,NEW.championship_id,NEW.registration_id,NEW.qualification_basis,
           NEW.placement_id,NEW.qualification_evidence,NEW.seed,NEW.entered_by,NEW.entered_at)
       IS DISTINCT FROM ROW(OLD.id,OLD.district_id,OLD.school_id,OLD.championship_id,OLD.registration_id,
           OLD.qualification_basis,OLD.placement_id,OLD.qualification_evidence,OLD.seed,OLD.entered_by,OLD.entered_at) THEN
      RAISE EXCEPTION 'championship entry is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'entered' AND NEW.status = 'confirmed' AND NEW.final_placement IS NULL THEN
      IF (superintendent AND NEW.confirmed_by = eduos_ctx_user()) IS NOT TRUE THEN
        RAISE EXCEPTION 'championship confirmation is forbidden' USING ERRCODE = '42501';
      END IF;
      IF NEW.confirmed_by = OLD.entered_by THEN
        RAISE EXCEPTION 'entrant cannot confirm entry' USING ERRCODE = '23514', CONSTRAINT = 'championship_self_confirmation';
      END IF;
      NEW.confirmed_at := now();
    ELSE
      IF ROW(NEW.confirmed_by,NEW.confirmed_at,NEW.confirmation_evidence)
         IS DISTINCT FROM ROW(OLD.confirmed_by,OLD.confirmed_at,OLD.confirmation_evidence) THEN
        RAISE EXCEPTION 'championship confirmation is immutable' USING ERRCODE = '23514';
      END IF;
      IF OLD.status IN ('entered','confirmed') AND NEW.status = 'withdrawn' AND OLD.final_placement IS NULL THEN
        IF NEW.withdrawn_by IS DISTINCT FROM eduos_ctx_user() THEN
          RAISE EXCEPTION 'championship withdrawal is forbidden' USING ERRCODE = '42501';
        END IF;
        NEW.withdrawn_at := now();
      ELSIF OLD.status = 'confirmed' AND NEW.status = 'confirmed'
          AND OLD.final_placement IS NULL AND NEW.final_placement IS NOT NULL THEN
        IF (superintendent AND NEW.placed_by = eduos_ctx_user()) IS NOT TRUE THEN
          RAISE EXCEPTION 'championship placement is forbidden' USING ERRCODE = '42501';
        END IF;
        NEW.placed_at := now();
      ELSE
        RAISE EXCEPTION 'invalid championship entry transition' USING ERRCODE = '23514', CONSTRAINT = 'championship_entry_transition';
      END IF;
    END IF;
  END IF;
  IF current_setting('transaction_isolation') NOT IN ('read committed','read uncommitted') THEN
    RAISE EXCEPTION 'championship writes require read committed isolation' USING ERRCODE = '25000';
  END IF;
  -- Serialize capacity and lifecycle checks with schedules and cancellation.
  SELECT * INTO ch FROM athletic_championships
    WHERE district_id = NEW.district_id AND id = NEW.championship_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'championship not found' USING ERRCODE = '23514', CONSTRAINT = 'championship_not_found';
  END IF;
  IF NEW.status = 'withdrawn' THEN
    IF EXISTS (SELECT 1 FROM athletic_contests c WHERE c.championship_id = ch.id AND c.status = 'scheduled'
      AND NEW.registration_id IN (c.host_registration_id, c.opponent_registration_id)) THEN
      RAISE EXCEPTION 'entry has scheduled contests' USING ERRCODE = '23514', CONSTRAINT = 'championship_entry_has_contests';
    END IF;
    RETURN NEW;
  END IF;
  IF ch.status <> 'published' THEN
    RAISE EXCEPTION 'championship is cancelled' USING ERRCODE = '23514', CONSTRAINT = 'championship_not_published';
  END IF;
  today := eduos_championship_local_date(NEW.school_id, now());
  IF NEW.final_placement IS NOT NULL THEN
    IF ch.ends_on >= today THEN
      RAISE EXCEPTION 'championship has not ended' USING ERRCODE = '23514', CONSTRAINT = 'championship_not_ended';
    END IF;
    IF NEW.final_placement > ch.entry_limit THEN
      RAISE EXCEPTION 'placement exceeds entry limit' USING ERRCODE = '23514', CONSTRAINT = 'championship_rank_out_of_range';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF ch.starts_on <= today THEN
      RAISE EXCEPTION 'championship entry is closed' USING ERRCODE = '23514', CONSTRAINT = 'championship_entry_closed';
    END IF;
    IF NEW.seed > ch.entry_limit THEN
      RAISE EXCEPTION 'seed exceeds entry limit' USING ERRCODE = '23514', CONSTRAINT = 'championship_rank_out_of_range';
    END IF;
    IF (SELECT count(*) FROM athletic_championship_entries e
      WHERE e.championship_id = ch.id AND e.status <> 'withdrawn') >= ch.entry_limit THEN
      RAISE EXCEPTION 'championship is full' USING ERRCODE = '23514', CONSTRAINT = 'championship_entry_limit';
    END IF;
  END IF;
  SELECT * INTO registration FROM athletic_team_registrations r
    WHERE r.id = NEW.registration_id AND r.district_id = NEW.district_id AND r.school_id = NEW.school_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'registration not found' USING ERRCODE = '23514', CONSTRAINT = 'championship_registration_not_found';
  END IF;
  IF registration.status <> 'approved' OR registration.association_ref <> ch.association_ref
      OR registration.level <> ch.level OR registration.effective_from > ch.starts_on OR registration.effective_to < ch.ends_on
      OR NOT EXISTS (SELECT 1 FROM school_activities a
        WHERE a.id = registration.activity_id AND a.kind = 'sport' AND a.title = ch.activity_title)
      OR NOT EXISTS (SELECT 1 FROM school_association_memberships m
        WHERE m.id = registration.membership_id AND m.district_id = NEW.district_id AND m.school_id = NEW.school_id
          AND m.status = 'active' AND m.association_ref = ch.association_ref
          AND m.effective_from <= ch.starts_on AND m.effective_to >= ch.ends_on) THEN
    RAISE EXCEPTION 'registration is ineligible' USING ERRCODE = '23514', CONSTRAINT = 'championship_registration_ineligible';
  END IF;
  IF NEW.qualification_basis = 'grouping_finish' AND NOT EXISTS (
    SELECT 1 FROM school_competition_placements p
    JOIN athletic_competition_groupings g ON g.id = p.grouping_id
    JOIN school_association_memberships m ON m.id = registration.membership_id
    WHERE p.id = NEW.placement_id AND p.district_id = NEW.district_id AND p.school_id = NEW.school_id
      AND p.activity_id = registration.activity_id AND p.status = 'active' AND g.status = 'active'
      AND g.association_ref = ch.association_ref AND g.district_id = NEW.district_id AND m.status = 'active'
      AND registration.effective_from <= p.effective_to AND p.effective_from <= ch.starts_on
  ) THEN
    RAISE EXCEPTION 'qualifying placement is ineligible' USING ERRCODE = '23514', CONSTRAINT = 'championship_grouping_placement';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_championship_entry_guard() FROM PUBLIC;
