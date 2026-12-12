CREATE TABLE athletic_team_registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  association_ref text NOT NULL CHECK (association_ref ~ '^[a-z0-9][a-z0-9-]{1,79}$'),
  membership_id uuid NOT NULL REFERENCES school_association_memberships(id),
  placement_id uuid REFERENCES school_competition_placements(id),
  head_coach_id uuid REFERENCES users(id),
  level text NOT NULL CHECK (level IN ('varsity','junior_varsity','freshman','middle_school')),
  effective_from date NOT NULL,
  effective_to date NOT NULL,
  status text NOT NULL DEFAULT 'requested',
  requested_by uuid NOT NULL REFERENCES users(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  approval_evidence text CHECK (length(approval_evidence) <= 500
    AND length(regexp_replace(approval_evidence, '^[[:space:]]+|[[:space:]]+$', '', 'g')) >= 3),
  withdrawn_by uuid REFERENCES users(id),
  withdrawn_at timestamptz,
  withdraw_reason text CHECK (length(withdraw_reason) <= 500
    AND length(regexp_replace(withdraw_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g')) >= 3),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, school_id, activity_id) REFERENCES school_activities(district_id, school_id, id),
  CHECK (isfinite(effective_from) AND isfinite(effective_to) AND effective_to >= effective_from),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL) AND (approved_by IS NULL) = (approval_evidence IS NULL)),
  CHECK ((status = 'requested' AND approved_by IS NULL)
      OR (status = 'approved' AND approved_by IS NOT NULL) OR status = 'withdrawn'),
  CHECK (approved_by IS DISTINCT FROM requested_by),
  CHECK ((status = 'withdrawn') = (withdrawn_by IS NOT NULL)
     AND (status = 'withdrawn') = (withdrawn_at IS NOT NULL)
     AND (status = 'withdrawn') = (withdraw_reason IS NOT NULL))
);

CREATE INDEX athletic_team_registrations_activity
  ON athletic_team_registrations(district_id, activity_id, school_id, association_ref, level);

ALTER TABLE athletic_team_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_team_registrations FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_team_registrations');

CREATE POLICY tenant_isolation ON athletic_team_registrations
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY athletic_team_registration_read ON athletic_team_registrations AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent'
    OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school())
    OR eduos_is_athletic_director(school_id));
CREATE POLICY athletic_team_registration_request ON athletic_team_registrations AS RESTRICTIVE FOR INSERT
  WITH CHECK (status = 'requested' AND requested_by = eduos_ctx_user()
    AND ((eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school()) OR eduos_is_athletic_director(school_id)));
CREATE POLICY athletic_team_registration_update ON athletic_team_registrations AS RESTRICTIVE FOR UPDATE
  USING ((eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL)
    OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school()) OR eduos_is_athletic_director(school_id))
  WITH CHECK ((status = 'approved' AND eduos_ctx_role() = 'superintendent'
      AND approved_by = eduos_ctx_user())
    OR (status = 'withdrawn' AND withdrawn_by = eduos_ctx_user()));

CREATE FUNCTION eduos_team_registration_error(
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
  ) THEN RETURN 'team_registration_placement_not_found'; END IF;

  IF p_coach IS NOT NULL AND NOT EXISTS (SELECT 1 FROM activity_staff s
      WHERE s.district_id = p_district AND s.school_id = p_school AND s.activity_id = p_activity
        AND s.user_id = p_coach AND s.staff_role = 'coach' AND s.ended_at IS NULL) THEN
    RETURN 'team_registration_coach_not_found';
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION eduos_athletic_team_registration_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  issue text;
  coach uuid;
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
    coach := NEW.head_coach_id;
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
      NEW.withdrawn_at := now();
      RETURN NEW;
    ELSE
      RAISE EXCEPTION 'invalid team registration transition' USING ERRCODE = '23514';
    END IF;
  END IF;

  issue := eduos_team_registration_error(NEW.district_id, NEW.school_id, NEW.activity_id, NEW.association_ref,
    NEW.membership_id, NEW.placement_id, coach, NEW.effective_from, NEW.effective_to);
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

CREATE TRIGGER athletic_team_registration_guard BEFORE INSERT OR UPDATE ON athletic_team_registrations
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_team_registration_guard();

REVOKE ALL ON FUNCTION eduos_team_registration_error(uuid,uuid,uuid,text,uuid,uuid,uuid,date,date),
  eduos_athletic_team_registration_guard() FROM PUBLIC;
