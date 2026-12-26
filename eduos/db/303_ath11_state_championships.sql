CREATE FUNCTION eduos_championship_evidence(text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path = public, pg_temp AS $$
  SELECT length($1) <= 500 AND length(regexp_replace($1, '^[[:space:]]+|[[:space:]]+$', '', 'g')) >= 3
$$;

CREATE FUNCTION eduos_championship_superintendent() RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL
$$;

CREATE FUNCTION eduos_championship_local_date(p_school uuid, p_at timestamptz) RETURNS date
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT (p_at AT TIME ZONE coalesce(z.name, 'UTC'))::date
    FROM schools s LEFT JOIN pg_timezone_names z ON z.name = s.timezone WHERE s.id = p_school AND s.district_id = eduos_ctx_district()
$$;

CREATE TABLE athletic_championships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  association_ref text NOT NULL CHECK (association_ref ~ '^[a-z0-9][a-z0-9-]{1,79}$'),
  activity_title text NOT NULL CHECK (length(activity_title) BETWEEN 2 AND 160 AND activity_title ~ '[^[:space:]]'),
  level text NOT NULL CHECK (level IN ('varsity','junior_varsity','freshman','middle_school')),
  classification text CHECK (length(classification) <= 100 AND classification ~ '[^[:space:]]'),
  name text NOT NULL CHECK (length(name) <= 200 AND name ~ '[^[:space:]]'),
  format text NOT NULL CHECK (format IN ('single_elimination','double_elimination','round_robin','meet')),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  entry_limit smallint NOT NULL CHECK (entry_limit BETWEEN 1 AND 512),
  source_evidence text NOT NULL CHECK (eduos_championship_evidence(source_evidence)),
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'published',
  cancelled_by uuid REFERENCES users(id),
  cancelled_at timestamptz,
  cancel_reason text CHECK (eduos_championship_evidence(cancel_reason)),
  UNIQUE (district_id, id),
  CHECK (isfinite(starts_on) AND isfinite(ends_on) AND starts_on <= ends_on),
  CHECK ((status = 'published' AND num_nonnulls(cancelled_by, cancelled_at, cancel_reason) = 0)
      OR (status = 'cancelled' AND num_nonnulls(cancelled_by, cancelled_at, cancel_reason) = 3))
);

CREATE TABLE athletic_championship_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  championship_id uuid NOT NULL,
  registration_id uuid NOT NULL REFERENCES athletic_team_registrations(id),
  qualification_basis text NOT NULL CHECK (qualification_basis IN ('grouping_finish','automatic_bid','at_large','appeal_decision')),
  placement_id uuid REFERENCES school_competition_placements(id),
  qualification_evidence text CHECK (eduos_championship_evidence(qualification_evidence)),
  seed smallint CHECK (seed BETWEEN 1 AND 512),
  entered_by uuid NOT NULL REFERENCES users(id),
  entered_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'entered',
  confirmed_by uuid REFERENCES users(id),
  confirmed_at timestamptz,
  confirmation_evidence text CHECK (eduos_championship_evidence(confirmation_evidence)),
  withdrawn_by uuid REFERENCES users(id),
  withdrawn_at timestamptz,
  withdraw_reason text CHECK (eduos_championship_evidence(withdraw_reason)),
  final_placement smallint CHECK (final_placement BETWEEN 1 AND 512),
  placed_by uuid REFERENCES users(id),
  placed_at timestamptz,
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, championship_id) REFERENCES athletic_championships(district_id, id),
  CHECK ((qualification_basis = 'grouping_finish') = (placement_id IS NOT NULL)),
  CHECK (qualification_basis NOT IN ('at_large','appeal_decision') OR qualification_evidence IS NOT NULL),
  CHECK (num_nonnulls(confirmed_by, confirmed_at, confirmation_evidence) IN (0,3)),
  CHECK ((status = 'entered' AND confirmed_by IS NULL) OR (status = 'confirmed' AND confirmed_by IS NOT NULL)
    OR status = 'withdrawn'),
  CHECK (num_nonnulls(withdrawn_by, withdrawn_at, withdraw_reason) = CASE WHEN status = 'withdrawn' THEN 3 ELSE 0 END),
  CHECK (num_nonnulls(final_placement, placed_by, placed_at) = CASE WHEN final_placement IS NULL THEN 0 ELSE 3 END),
  CHECK (final_placement IS NULL OR status = 'confirmed')
);

CREATE INDEX championship_entries_scope ON athletic_championship_entries (district_id, championship_id, school_id);
CREATE UNIQUE INDEX championship_entry_school ON athletic_championship_entries (championship_id, school_id)
  WHERE status <> 'withdrawn';
CREATE UNIQUE INDEX championship_entry_seed ON athletic_championship_entries (championship_id, seed)
  WHERE status <> 'withdrawn' AND seed IS NOT NULL;
CREATE UNIQUE INDEX championship_entry_final_placement ON athletic_championship_entries (championship_id, final_placement)
  WHERE final_placement IS NOT NULL;

ALTER TABLE athletic_contests
  ADD COLUMN championship_id uuid,
  DROP CONSTRAINT athletic_contests_contest_kind_check,
  ADD CHECK (contest_kind IN ('conference','non_conference','tournament','scrimmage','championship')),
  ADD CONSTRAINT championship_contest_link CHECK ((contest_kind = 'championship') = (championship_id IS NOT NULL)
    AND (championship_id IS NULL OR opponent_registration_id IS NOT NULL)),
  ADD FOREIGN KEY (district_id, championship_id) REFERENCES athletic_championships(district_id, id);
CREATE INDEX championship_scheduled_contests ON athletic_contests (championship_id)
  WHERE championship_id IS NOT NULL AND status = 'scheduled';

ALTER TABLE athletic_championships ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_championships FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_championships');
CREATE POLICY tenant_isolation ON athletic_championships
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY championship_read ON athletic_championships AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent' OR eduos_contest_host_writer(eduos_ctx_school()));
CREATE POLICY championship_record ON athletic_championships AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_championship_superintendent() AND recorded_by = eduos_ctx_user() AND status = 'published');
CREATE POLICY championship_cancel ON athletic_championships AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_championship_superintendent())
  WITH CHECK (eduos_championship_superintendent() AND status = 'cancelled' AND cancelled_by = eduos_ctx_user());

ALTER TABLE athletic_championship_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_championship_entries FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_championship_entries');
CREATE POLICY tenant_isolation ON athletic_championship_entries
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY championship_entry_read ON athletic_championship_entries AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent' OR eduos_contest_host_writer(school_id));
CREATE POLICY championship_entry_insert ON athletic_championship_entries AS RESTRICTIVE FOR INSERT
  WITH CHECK (status = 'entered' AND entered_by = eduos_ctx_user()
    AND (eduos_championship_superintendent() OR eduos_contest_host_writer(school_id)));
CREATE POLICY championship_entry_update ON athletic_championship_entries AS RESTRICTIVE FOR UPDATE
  USING (eduos_championship_superintendent() OR eduos_contest_host_writer(school_id))
  WITH CHECK ((status = 'withdrawn' AND withdrawn_by = eduos_ctx_user()
      AND (eduos_championship_superintendent() OR eduos_contest_host_writer(school_id)))
    OR (status = 'confirmed' AND eduos_championship_superintendent()
      AND CASE WHEN final_placement IS NULL THEN confirmed_by = eduos_ctx_user() ELSE placed_by = eduos_ctx_user() END));

CREATE FUNCTION eduos_championship_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF (NEW.district_id = eduos_ctx_district() AND eduos_championship_superintendent()
      AND NEW.cancelled_by = eduos_ctx_user()) IS NOT TRUE THEN
    RAISE EXCEPTION 'championship cancellation is forbidden' USING ERRCODE = '42501';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','cancelled_by','cancelled_at','cancel_reason'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','cancelled_by','cancelled_at','cancel_reason']) THEN
    RAISE EXCEPTION 'championship record is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status <> 'published' OR NEW.status <> 'cancelled' THEN
    RAISE EXCEPTION 'invalid championship transition' USING ERRCODE = '23514', CONSTRAINT = 'championship_not_published';
  END IF;
  IF current_setting('transaction_isolation') NOT IN ('read committed','read uncommitted') THEN
    RAISE EXCEPTION 'championship writes require read committed isolation' USING ERRCODE = '25000';
  END IF;
  IF EXISTS (SELECT 1 FROM athletic_contests WHERE championship_id = OLD.id AND status = 'scheduled') THEN
    RAISE EXCEPTION 'championship has scheduled contests' USING ERRCODE = '23514', CONSTRAINT = 'championship_has_contests';
  END IF;
  NEW.cancelled_at := now();
  RETURN NEW;
END $$;

CREATE FUNCTION eduos_championship_entry_guard() RETURNS trigger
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
        WHERE a.id = registration.activity_id AND a.kind = 'sport' AND a.title = ch.activity_title) THEN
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

CREATE FUNCTION eduos_championship_contest_error(p_championship uuid, p_event uuid, p_host uuid, p_opponent uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  ch athletic_championships%ROWTYPE;
  e record;
BEGIN
  SELECT * INTO e FROM eduos_official_contest(p_event);
  IF NOT FOUND OR (e.district_id = eduos_ctx_district() AND eduos_contest_host_writer(e.school_id)) IS NOT TRUE THEN
    RETURN 'contest_event_not_found';
  END IF;
  SELECT * INTO ch FROM athletic_championships
    WHERE id = p_championship AND district_id = e.district_id;
  IF NOT FOUND THEN RETURN 'championship_not_found'; END IF;
  IF ch.status <> 'published' THEN RETURN 'championship_not_published'; END IF;
  IF eduos_championship_local_date(e.school_id, e.starts_at) NOT BETWEEN ch.starts_on AND ch.ends_on THEN
    RETURN 'championship_contest_date';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM athletic_championship_entries WHERE championship_id = ch.id
      AND registration_id = p_host AND school_id = e.school_id AND status = 'confirmed')
    OR NOT EXISTS (SELECT 1 FROM athletic_championship_entries WHERE championship_id = ch.id
      AND registration_id = p_opponent AND status = 'confirmed') THEN
    RETURN 'championship_contest_entries';
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION eduos_championship_contest_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  issue text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.championship_id IS DISTINCT FROM OLD.championship_id THEN
      RAISE EXCEPTION 'contest championship is immutable' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.championship_id IS NOT NULL AND NEW.opponent_registration_id IS NOT NULL AND
      (NEW.district_id = eduos_ctx_district() AND NEW.scheduled_by = eduos_ctx_user()
        AND eduos_contest_host_writer(NEW.school_id)) IS TRUE THEN
    PERFORM 1 FROM athletic_championships WHERE id = NEW.championship_id AND district_id = NEW.district_id FOR NO KEY UPDATE;
    issue := eduos_championship_contest_error(NEW.championship_id, NEW.event_id,
      NEW.host_registration_id, NEW.opponent_registration_id);
    IF issue IS NOT NULL THEN
      RAISE EXCEPTION 'invalid championship contest' USING ERRCODE = '23514', CONSTRAINT = issue;
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER championship_guard BEFORE UPDATE ON athletic_championships
  FOR EACH ROW EXECUTE FUNCTION eduos_championship_guard();
CREATE TRIGGER championship_entry_guard BEFORE INSERT OR UPDATE ON athletic_championship_entries
  FOR EACH ROW EXECUTE FUNCTION eduos_championship_entry_guard();
CREATE TRIGGER championship_contest_guard BEFORE INSERT OR UPDATE ON athletic_contests
  FOR EACH ROW EXECUTE FUNCTION eduos_championship_contest_guard();

REVOKE ALL ON FUNCTION eduos_championship_evidence(text), eduos_championship_superintendent(),
  eduos_championship_local_date(uuid,timestamptz), eduos_championship_guard(), eduos_championship_entry_guard(),
  eduos_championship_contest_error(uuid,uuid,uuid,uuid), eduos_championship_contest_guard() FROM PUBLIC;
