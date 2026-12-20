CREATE OR REPLACE FUNCTION eduos_school_message_add(p_code text,p_label text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_id uuid;
BEGIN
 IF NOT eduos_safe06_school_principal(eduos_ctx_school()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_code IS NULL OR p_label IS NULL OR p_code IN('weather','intruder','utility_outage','secure_area') OR p_code !~ '^[a-z][a-z0-9_]{1,47}$' OR length(btrim(p_label)) NOT BETWEEN 2 AND 60 OR p_label ~* '\m(student|pupil|child|room|classroom|street|address)\M'
   -- shortcut: the existing name helper ignores tokens under three characters; upgrade if labels become audience-visible.
   OR eduos_text_names_student(eduos_ctx_school(),btrim(p_label)) THEN RAISE EXCEPTION 'invalid_message' USING ERRCODE='22023'; END IF;
 INSERT INTO school_safety_messages(district_id,school_id,code,label,created_by) VALUES(eduos_ctx_district(),eduos_ctx_school(),p_code,btrim(p_label),eduos_ctx_user()) RETURNING id INTO v_id;
 RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION eduos_school_message_add(text,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION eduos_school_notice_send(p_code text,p_schools uuid[]) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_id uuid; v_ids uuid[];
BEGIN
 IF NOT eduos_safe06_school_notice_sender(eduos_ctx_school()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_code NOT IN ('weather','intruder','utility_outage','secure_area') AND NOT EXISTS(SELECT 1 FROM school_safety_messages m WHERE m.district_id=eduos_ctx_district() AND m.school_id=eduos_ctx_school() AND m.code=p_code AND m.retired_at IS NULL) THEN RAISE EXCEPTION 'invalid_message' USING ERRCODE='22023'; END IF;
 SELECT array_agg(DISTINCT s.id) INTO v_ids FROM schools s WHERE s.district_id=eduos_ctx_district() AND s.id=ANY(p_schools) AND s.id<>eduos_ctx_school();
 IF coalesce(cardinality(p_schools),0)=0 OR coalesce(cardinality(v_ids),0)<> (SELECT count(DISTINCT x) FROM unnest(p_schools) x) THEN RAISE EXCEPTION 'invalid_schools' USING ERRCODE='22023'; END IF;
 INSERT INTO school_safety_notices(district_id,sender_school_id,code,created_by) VALUES(eduos_ctx_district(),eduos_ctx_school(),p_code,eduos_ctx_user()) RETURNING id INTO v_id;
 INSERT INTO school_safety_notice_schools(notice_id,district_id,school_id) SELECT v_id,eduos_ctx_district(),x FROM unnest(v_ids) x;
 RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION eduos_school_notice_send(text,uuid[]) FROM PUBLIC;

CREATE OR REPLACE FUNCTION eduos_official_contest(p_id uuid)
RETURNS TABLE (district_id uuid, school_id uuid, activity_id uuid, starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT e.district_id, e.school_id, e.activity_id, e.starts_at, e.ends_at
  FROM school_events e JOIN school_activities s ON s.id = e.activity_id
  WHERE e.id = p_id AND e.status <> 'cancelled' AND e.event_kind = 'sport' AND s.kind = 'sport'
    AND isfinite(e.starts_at) AND isfinite(e.ends_at)
$$;
REVOKE ALL ON FUNCTION eduos_official_contest(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION eduos_official_approval_error(p_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  a athletic_official_assignments%ROWTYPE;
  o athletic_officials%ROWTYPE;
  e record;
  contest_date date;
BEGIN
  SELECT * INTO a FROM athletic_official_assignments WHERE id = p_id;
  IF NOT FOUND THEN RETURN 'official_assignment_not_found'; END IF;
  SELECT * INTO e FROM eduos_official_contest(a.contest_id);
  IF NOT FOUND THEN RETURN 'official_contest_not_found'; END IF;
  SELECT * INTO o FROM athletic_officials WHERE id = a.official_id;
  IF o.status <> 'active' THEN RETURN 'official_retired'; END IF;
  IF NOT (e.activity_id::text = ANY(o.activity_scope)) THEN RETURN 'official_activity_uncertified'; END IF;
  SELECT (e.starts_at AT TIME ZONE coalesce(z.name, 'UTC'))::date INTO contest_date
    FROM schools s LEFT JOIN pg_timezone_names z ON z.name = s.timezone
    WHERE s.id = a.school_id;
  IF contest_date NOT BETWEEN o.certified_from AND o.certified_to THEN RETURN 'official_certification_outside_period'; END IF;
  IF contest_date < eduos_school_today(a.school_id) THEN RETURN 'official_contest_past'; END IF;
  -- School events identify the host only.
  IF eduos_official_staff_member(a.district_id, o.staff_user_id, a.school_id) THEN RETURN 'official_staff_conflict'; END IF;
  IF EXISTS (
    SELECT 1 FROM athletic_official_assignments b
    JOIN athletic_officials booked ON booked.id = b.official_id
    JOIN school_events scheduled ON scheduled.id = b.contest_id AND scheduled.status <> 'cancelled'
    WHERE b.district_id = a.district_id AND b.status = 'approved' AND b.id <> a.id
      AND ((booked.association_ref, booked.registration_ref) = (o.association_ref, o.registration_ref)
           OR booked.staff_user_id = o.staff_user_id)
      AND scheduled.starts_at < e.ends_at AND scheduled.ends_at > e.starts_at
  ) THEN RETURN 'official_assignment_overlap'; END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION eduos_official_approval_error(uuid) FROM PUBLIC;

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
  -- Scheduling distinguishes a cancelled contest from a missing one.
  SELECT ev.activity_id, ev.starts_at, ev.status INTO e
    FROM school_events ev JOIN school_activities s ON s.id = ev.activity_id
    WHERE ev.id = p_event AND ev.district_id = p_district AND ev.school_id = p_school
      AND ev.event_kind = 'sport' AND s.kind = 'sport' AND isfinite(ev.starts_at) AND isfinite(ev.ends_at);
  IF NOT FOUND THEN RETURN 'contest_event_not_found'; END IF;
  IF e.status = 'cancelled' THEN RETURN 'contest_event_cancelled'; END IF;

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

CREATE OR REPLACE FUNCTION eduos_athletic_team_registration_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  issue text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Leave unauthorized inserts to RLS before inspecting any referenced records.
    IF (NEW.status = 'requested' AND NEW.district_id = eduos_ctx_district() AND NEW.requested_by = eduos_ctx_user()
      AND ((eduos_ctx_role() = 'principal' AND NEW.school_id = eduos_ctx_school())
        OR eduos_is_athletic_director(NEW.school_id))) IS NOT TRUE THEN
      RETURN NEW;
    END IF;
    -- The overlap query must see requests committed while waiting for this key.
    IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
      RAISE EXCEPTION 'team registration requires read committed isolation' USING ERRCODE = '25000';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('athletic-team-registration:' || NEW.school_id || ':' ||
      NEW.activity_id || ':' || NEW.association_ref || ':' || NEW.level, 0));
  ELSE
    IF ROW(NEW.id, NEW.district_id, NEW.school_id, NEW.activity_id, NEW.association_ref, NEW.membership_id,
           NEW.placement_id, NEW.head_coach_id, NEW.level, NEW.effective_from, NEW.effective_to, NEW.requested_by, NEW.requested_at)
       IS DISTINCT FROM
       ROW(OLD.id, OLD.district_id, OLD.school_id, OLD.activity_id, OLD.association_ref, OLD.membership_id,
           OLD.placement_id, OLD.head_coach_id, OLD.level, OLD.effective_from, OLD.effective_to, OLD.requested_by, OLD.requested_at) THEN
      RAISE EXCEPTION 'team registration request is immutable' USING ERRCODE = '23514';
    END IF;

    IF OLD.status = 'requested' AND NEW.status = 'approved' THEN
      IF NEW.effective_to < current_date THEN
        RAISE EXCEPTION 'team registration has expired' USING ERRCODE = '23514', CONSTRAINT = 'team_registration_expired';
      END IF;
      -- Hold the membership through approval so concurrent withdrawal cannot slip in.
      PERFORM 1 FROM school_association_memberships m
        WHERE m.id = NEW.membership_id AND m.district_id = NEW.district_id AND m.school_id = NEW.school_id FOR SHARE;
      NEW.approved_at := now();
    ELSIF OLD.status IN ('requested','approved') AND NEW.status = 'withdrawn' THEN
      IF ROW(NEW.approved_by, NEW.approved_at, NEW.approval_evidence)
         IS DISTINCT FROM ROW(OLD.approved_by, OLD.approved_at, OLD.approval_evidence) THEN
        RAISE EXCEPTION 'team registration approval is immutable' USING ERRCODE = '23514';
      END IF;
      IF EXISTS (SELECT 1 FROM athletic_contests c
          WHERE c.district_id = NEW.district_id AND c.status = 'scheduled'
            AND NEW.id IN (c.host_registration_id, c.opponent_registration_id))
        OR EXISTS (SELECT 1 FROM athletic_championship_entries e
          WHERE e.district_id = NEW.district_id AND e.registration_id = NEW.id AND e.status IN ('entered','confirmed')) THEN
        RAISE EXCEPTION 'registration has active contests or entries'
          USING ERRCODE = '23514', CONSTRAINT = 'team_registration_has_active_usage';
      END IF;
      NEW.withdrawn_at := now();
      RETURN NEW;
    ELSE
      RAISE EXCEPTION 'invalid team registration transition' USING ERRCODE = '23514';
    END IF;
  END IF;

  issue := eduos_team_registration_error(NEW.district_id, NEW.school_id, NEW.activity_id, NEW.association_ref,
    NEW.membership_id, NEW.placement_id, NEW.head_coach_id, NEW.effective_from, NEW.effective_to);
  IF issue IS NOT NULL THEN
    RAISE EXCEPTION 'invalid team registration reference' USING ERRCODE = '23514', CONSTRAINT = issue;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT 1 FROM athletic_team_registrations r
        WHERE r.district_id = NEW.district_id AND r.school_id = NEW.school_id AND r.activity_id = NEW.activity_id
          AND r.association_ref = NEW.association_ref AND r.level = NEW.level AND r.status <> 'withdrawn'
          AND r.effective_from <= NEW.effective_to AND r.effective_to >= NEW.effective_from) THEN
      RAISE EXCEPTION 'team registration overlaps' USING ERRCODE = '23P01', CONSTRAINT = 'team_registration_overlap';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_athletic_team_registration_guard() FROM PUBLIC;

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
    IF EXISTS (SELECT 1 FROM athletic_national_championship_entries n
      WHERE n.district_id = NEW.district_id AND n.state_entry_id = NEW.id) THEN
      RAISE EXCEPTION 'entry has a national entry' USING ERRCODE = '23514', CONSTRAINT = 'championship_entry_has_national_entry';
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
