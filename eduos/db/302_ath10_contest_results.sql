CREATE TABLE athletic_contests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  event_id uuid NOT NULL,
  host_registration_id uuid NOT NULL REFERENCES athletic_team_registrations(id),
  opponent_registration_id uuid REFERENCES athletic_team_registrations(id),
  opponent_name text CHECK (length(opponent_name) <= 120 AND opponent_name ~ '[^[:space:]]'),
  contest_kind text NOT NULL CHECK (contest_kind IN ('conference','non_conference','tournament','scrimmage')),
  status text NOT NULL DEFAULT 'scheduled',
  scheduled_by uuid NOT NULL REFERENCES users(id),
  scheduled_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by uuid REFERENCES users(id),
  cancelled_at timestamptz,
  cancel_reason text CHECK (length(cancel_reason) <= 500
    AND length(regexp_replace(cancel_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g')) >= 3),
  FOREIGN KEY (district_id, school_id, event_id) REFERENCES school_events(district_id, school_id, id),
  UNIQUE (district_id, school_id, id),
  CHECK (num_nonnulls(opponent_registration_id, opponent_name) = 1),
  CHECK ((status = 'scheduled' AND num_nonnulls(cancelled_by, cancelled_at, cancel_reason) = 0)
      OR (status = 'cancelled' AND num_nonnulls(cancelled_by, cancelled_at, cancel_reason) = 3))
);

CREATE UNIQUE INDEX athletic_contest_event_current ON athletic_contests (district_id, event_id)
  WHERE status = 'scheduled';
CREATE INDEX athletic_contest_host ON athletic_contests (district_id, host_registration_id);
CREATE INDEX athletic_contest_opponent ON athletic_contests (district_id, opponent_registration_id)
  WHERE opponent_registration_id IS NOT NULL;

CREATE TABLE athletic_contest_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  contest_id uuid NOT NULL,
  home_score smallint NOT NULL CHECK (home_score BETWEEN 0 AND 999),
  away_score smallint NOT NULL CHECK (away_score BETWEEN 0 AND 999),
  outcome text NOT NULL CHECK (outcome IN ('final','forfeit_by_host','forfeit_by_opponent','no_contest')),
  reported_by uuid NOT NULL REFERENCES users(id),
  reported_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'reported',
  verified_by uuid REFERENCES users(id),
  verified_at timestamptz,
  verification_evidence text CHECK (length(verification_evidence) <= 500
    AND length(regexp_replace(verification_evidence, '^[[:space:]]+|[[:space:]]+$', '', 'g')) >= 3),
  supersedes_id uuid,
  correction_reason text CHECK (length(correction_reason) <= 500
    AND length(regexp_replace(correction_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g')) >= 3),
  FOREIGN KEY (district_id, school_id, contest_id) REFERENCES athletic_contests(district_id, school_id, id),
  UNIQUE (contest_id, id),
  FOREIGN KEY (contest_id, supersedes_id) REFERENCES athletic_contest_results(contest_id, id),
  CHECK ((supersedes_id IS NULL) = (correction_reason IS NULL)),
  CHECK (verified_by IS DISTINCT FROM reported_by),
  CHECK ((status IN ('reported','superseded') AND num_nonnulls(verified_by, verified_at, verification_evidence) = 0)
      OR (status IN ('verified','superseded') AND num_nonnulls(verified_by, verified_at, verification_evidence) = 3))
);

CREATE UNIQUE INDEX athletic_contest_result_current ON athletic_contest_results (contest_id)
  WHERE status <> 'superseded';

CREATE FUNCTION eduos_contest_host_writer(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school())
    OR eduos_is_athletic_director(p_school)
$$;

ALTER TABLE athletic_contests ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_contests FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_contests');
CREATE POLICY tenant_isolation ON athletic_contests
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY athletic_contest_read ON athletic_contests AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent' OR eduos_contest_host_writer(school_id)
    OR EXISTS (SELECT 1 FROM athletic_team_registrations r
      WHERE r.id = opponent_registration_id AND r.district_id = athletic_contests.district_id));
CREATE POLICY athletic_contest_schedule ON athletic_contests AS RESTRICTIVE FOR INSERT
  WITH CHECK (status = 'scheduled' AND scheduled_by = eduos_ctx_user() AND eduos_contest_host_writer(school_id));
CREATE POLICY athletic_contest_cancel ON athletic_contests AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL)
    OR eduos_contest_host_writer(school_id))
  WITH CHECK (status = 'cancelled' AND cancelled_by = eduos_ctx_user()
    AND ((eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL) OR eduos_contest_host_writer(school_id)));

ALTER TABLE athletic_contest_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_contest_results FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_contest_results');
CREATE POLICY tenant_isolation ON athletic_contest_results
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY athletic_contest_result_read ON athletic_contest_results AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR EXISTS (SELECT 1 FROM athletic_contests c WHERE c.id = contest_id));
CREATE POLICY athletic_contest_result_report ON athletic_contest_results AS RESTRICTIVE FOR INSERT
  WITH CHECK (status = 'reported' AND reported_by = eduos_ctx_user() AND eduos_contest_host_writer(school_id));
CREATE POLICY athletic_contest_result_verify ON athletic_contest_results AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL))
  WITH CHECK (CASE WHEN eduos_is_table_owner() THEN status = 'superseded'
    ELSE status = 'verified' AND eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL
      AND verified_by = eduos_ctx_user() AND verified_by <> reported_by
    END);

CREATE FUNCTION eduos_contest_schedule_error(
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
      OR contest_date NOT BETWEEN host.effective_from AND host.effective_to THEN
    RETURN 'contest_host_ineligible';
  END IF;
  IF p_opponent IS NOT NULL THEN
    SELECT * INTO opponent FROM athletic_team_registrations
      WHERE id = p_opponent AND district_id = p_district;
    IF NOT FOUND THEN RETURN 'contest_registration_not_found'; END IF;
    IF opponent.status <> 'approved' OR opponent.school_id = p_school
        OR opponent.association_ref <> host.association_ref OR opponent.level <> host.level
        OR contest_date NOT BETWEEN opponent.effective_from AND opponent.effective_to THEN
      RETURN 'contest_opponent_ineligible';
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION eduos_athletic_contest_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  issue text;
BEGIN
  -- The cancellation check must see results committed while waiting for the row.
  IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
    RAISE EXCEPTION 'contest writes require read committed isolation' USING ERRCODE = '25000';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF (NEW.district_id = eduos_ctx_district() AND NEW.scheduled_by = eduos_ctx_user()
      AND NEW.status = 'scheduled' AND eduos_contest_host_writer(NEW.school_id)) IS NOT TRUE THEN
      RETURN NEW;
    END IF;
    -- Give concurrent repeatable-read event edits a new row version to contend with.
    UPDATE school_events SET starts_at = starts_at
      WHERE id = NEW.event_id AND district_id = NEW.district_id AND school_id = NEW.school_id;
    issue := eduos_contest_schedule_error(NEW.district_id, NEW.school_id, NEW.event_id,
      NEW.host_registration_id, NEW.opponent_registration_id);
    IF issue IS NOT NULL THEN
      RAISE EXCEPTION 'contest cannot be scheduled' USING ERRCODE = '23514', CONSTRAINT = issue;
    END IF;
    NEW.scheduled_at := now();
  ELSE
    IF ROW(NEW.id, NEW.district_id, NEW.school_id, NEW.event_id, NEW.host_registration_id,
           NEW.opponent_registration_id, NEW.opponent_name, NEW.contest_kind, NEW.scheduled_by, NEW.scheduled_at)
       IS DISTINCT FROM
       ROW(OLD.id, OLD.district_id, OLD.school_id, OLD.event_id, OLD.host_registration_id,
           OLD.opponent_registration_id, OLD.opponent_name, OLD.contest_kind, OLD.scheduled_by, OLD.scheduled_at) THEN
      RAISE EXCEPTION 'contest schedule is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status <> 'scheduled' OR NEW.status <> 'cancelled' THEN
      RAISE EXCEPTION 'invalid contest transition' USING ERRCODE = '23514', CONSTRAINT = 'contest_not_scheduled';
    END IF;
    IF EXISTS (SELECT 1 FROM athletic_contest_results r WHERE r.contest_id = OLD.id AND r.verified_by IS NOT NULL) THEN
      RAISE EXCEPTION 'verified contest cannot be cancelled' USING ERRCODE = '23514', CONSTRAINT = 'contest_verified';
    END IF;
    NEW.cancelled_at := now();
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION eduos_athletic_contest_result_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  contest athletic_contests%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF ROW(NEW.id, NEW.district_id, NEW.school_id, NEW.contest_id, NEW.home_score, NEW.away_score, NEW.outcome,
           NEW.reported_by, NEW.reported_at, NEW.supersedes_id, NEW.correction_reason) IS DISTINCT FROM
       ROW(OLD.id, OLD.district_id, OLD.school_id, OLD.contest_id, OLD.home_score, OLD.away_score, OLD.outcome,
           OLD.reported_by, OLD.reported_at, OLD.supersedes_id, OLD.correction_reason) THEN
      RAISE EXCEPTION 'contest report is immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'superseded' AND pg_trigger_depth() > 1 AND OLD.status IN ('reported','verified')
      AND ROW(NEW.verified_by, NEW.verified_at, NEW.verification_evidence)
        IS NOT DISTINCT FROM ROW(OLD.verified_by, OLD.verified_at, OLD.verification_evidence) THEN
      RETURN NEW;
    END IF;
    IF OLD.status <> 'reported' OR NEW.status <> 'verified' THEN
      RAISE EXCEPTION 'invalid result transition' USING ERRCODE = '23514', CONSTRAINT = 'contest_result_not_reported';
    END IF;
    IF NEW.verified_by IS NOT DISTINCT FROM NEW.reported_by THEN
      RAISE EXCEPTION 'reporter cannot verify result' USING ERRCODE = '23514', CONSTRAINT = 'contest_self_verification';
    END IF;
    IF (NEW.district_id = eduos_ctx_district() AND NEW.verified_by = eduos_ctx_user()
      AND eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL) IS NOT TRUE THEN
      RAISE EXCEPTION 'verification is forbidden' USING ERRCODE = '42501';
    END IF;
  ELSIF (NEW.district_id = eduos_ctx_district() AND NEW.reported_by = eduos_ctx_user()
    AND NEW.status = 'reported' AND eduos_contest_host_writer(NEW.school_id)) IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
    RAISE EXCEPTION 'contest result writes require read committed isolation' USING ERRCODE = '25000';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.supersedes_id IS NOT NULL THEN
    -- Verification and correction both lock the result before locking the contest.
    PERFORM 1 FROM athletic_contest_results
      WHERE id = NEW.supersedes_id AND contest_id = NEW.contest_id AND district_id = NEW.district_id
        AND school_id = NEW.school_id AND status <> 'superseded' FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'result is no longer current' USING ERRCODE = '23514', CONSTRAINT = 'contest_result_not_current';
    END IF;
  END IF;
  SELECT * INTO contest FROM athletic_contests c
    WHERE c.id = NEW.contest_id AND c.district_id = NEW.district_id AND c.school_id = NEW.school_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'contest not found' USING ERRCODE = '23514', CONSTRAINT = 'contest_not_found';
  END IF;
  IF contest.status <> 'scheduled' THEN
    RAISE EXCEPTION 'contest is cancelled' USING ERRCODE = '23514', CONSTRAINT = 'contest_not_scheduled';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.verified_at := now();
  ELSE
    IF NOT EXISTS (SELECT 1 FROM school_events e WHERE e.id = contest.event_id AND e.ends_at <= now()) THEN
      RAISE EXCEPTION 'contest has not ended' USING ERRCODE = '23514', CONSTRAINT = 'contest_event_not_ended';
    END IF;
    IF NEW.supersedes_id IS NOT NULL THEN
      UPDATE athletic_contest_results SET status = 'superseded'
        WHERE id = NEW.supersedes_id AND contest_id = NEW.contest_id;
    END IF;
    NEW.reported_at := now();
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION eduos_athletic_contest_event_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM athletic_contests c
      WHERE c.district_id = OLD.district_id AND c.event_id = OLD.id AND c.status = 'scheduled') THEN
    RAISE EXCEPTION 'cancel the sanctioned contest before changing its schedule'
      USING ERRCODE = '23514', CONSTRAINT = 'athletic_contest_schedule_locked';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER athletic_contest_guard BEFORE INSERT OR UPDATE ON athletic_contests
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_contest_guard();
CREATE TRIGGER athletic_contest_result_guard BEFORE INSERT OR UPDATE ON athletic_contest_results
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_contest_result_guard();
CREATE TRIGGER athletic_contest_event_guard BEFORE UPDATE ON school_events FOR EACH ROW
  WHEN (ROW(NEW.starts_at, NEW.ends_at, NEW.activity_id, NEW.event_kind, NEW.status = 'cancelled')
    IS DISTINCT FROM ROW(OLD.starts_at, OLD.ends_at, OLD.activity_id, OLD.event_kind, OLD.status = 'cancelled'))
  EXECUTE FUNCTION eduos_athletic_contest_event_guard();

REVOKE ALL ON FUNCTION eduos_contest_host_writer(uuid), eduos_contest_schedule_error(uuid,uuid,uuid,uuid,uuid),
  eduos_athletic_contest_guard(), eduos_athletic_contest_result_guard(), eduos_athletic_contest_event_guard() FROM PUBLIC;
