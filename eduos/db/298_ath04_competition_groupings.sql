CREATE TABLE athletic_competition_groupings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  association_ref text NOT NULL CHECK (association_ref ~ '^[a-z0-9][a-z0-9-]{1,79}$'),
  grouping_type text NOT NULL CHECK (grouping_type IN ('conference','league','region','district','section','division','subdivision')),
  name text NOT NULL CHECK (length(regexp_replace(name, '^[[:space:]]+|[[:space:]]+$', '', 'g')) BETWEEN 1 AND 200),
  parent_grouping_id uuid REFERENCES athletic_competition_groupings(id),
  activity_scope text[] NOT NULL CHECK (array_ndims(activity_scope) = 1 AND cardinality(activity_scope) BETWEEN 1 AND 100),
  exclusive boolean NOT NULL,
  effective_from date NOT NULL,
  effective_to date NOT NULL,
  recognition_evidence text NOT NULL CHECK (length(regexp_replace(recognition_evidence, '^[[:space:]]+|[[:space:]]+$', '', 'g')) BETWEEN 3 AND 500),
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'active',
  retired_by uuid REFERENCES users(id),
  retired_at timestamptz,
  retire_reason text CHECK (length(regexp_replace(retire_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g')) BETWEEN 3 AND 500),
  CHECK (isfinite(effective_from) AND isfinite(effective_to) AND effective_to >= effective_from),
  CHECK ((status = 'active' AND retired_by IS NULL AND retired_at IS NULL AND retire_reason IS NULL)
      OR (status = 'retired' AND retired_by IS NOT NULL AND retired_at IS NOT NULL AND retire_reason IS NOT NULL))
);

CREATE TABLE school_competition_placements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  grouping_id uuid NOT NULL REFERENCES athletic_competition_groupings(id),
  activity_id uuid NOT NULL,
  effective_from date NOT NULL,
  effective_to date NOT NULL,
  basis text NOT NULL CHECK (basis IN ('alignment','classification','conference_vote','appeal')),
  basis_evidence text NOT NULL CHECK (length(regexp_replace(basis_evidence, '^[[:space:]]+|[[:space:]]+$', '', 'g')) BETWEEN 3 AND 500),
  status text NOT NULL DEFAULT 'requested',
  requested_by uuid NOT NULL REFERENCES users(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  withdrawn_by uuid REFERENCES users(id),
  withdrawn_at timestamptz,
  withdraw_reason text CHECK (length(regexp_replace(withdraw_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g')) BETWEEN 3 AND 500),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK (isfinite(effective_from) AND isfinite(effective_to) AND effective_to >= effective_from),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  CHECK ((status = 'requested' AND approved_by IS NULL) OR (status = 'active' AND approved_by IS NOT NULL) OR status = 'withdrawn'),
  CHECK (approved_by IS DISTINCT FROM requested_by),
  CHECK ((status = 'withdrawn') = (withdrawn_by IS NOT NULL)
     AND (status = 'withdrawn') = (withdrawn_at IS NOT NULL)
     AND (status = 'withdrawn') = (withdraw_reason IS NOT NULL))
);

CREATE INDEX athletic_competition_groupings_association ON athletic_competition_groupings(district_id, association_ref);
CREATE INDEX school_competition_placements_school ON school_competition_placements(district_id, school_id, activity_id);

ALTER TABLE athletic_competition_groupings ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_competition_groupings FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_competition_groupings');

CREATE POLICY tenant_isolation ON athletic_competition_groupings
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Groupings have district scope, so use ATH-03's reader roles and director assignment at the session school.
CREATE POLICY competition_grouping_read ON athletic_competition_groupings AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent'
    OR eduos_ctx_role() = 'principal' OR eduos_is_athletic_director(eduos_ctx_school()));
CREATE POLICY competition_grouping_insert ON athletic_competition_groupings AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL
    AND status = 'active' AND recorded_by = eduos_ctx_user());
CREATE POLICY competition_grouping_retire ON athletic_competition_groupings AS RESTRICTIVE FOR UPDATE
  USING (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL)
  WITH CHECK (retired_by = eduos_ctx_user());

ALTER TABLE school_competition_placements ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_competition_placements FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('school_competition_placements');

CREATE POLICY tenant_isolation ON school_competition_placements
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY competition_placement_read ON school_competition_placements AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent'
    OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school())
    OR eduos_is_athletic_director(school_id));
CREATE POLICY competition_placement_request ON school_competition_placements AS RESTRICTIVE FOR INSERT
  WITH CHECK (status = 'requested' AND requested_by = eduos_ctx_user() AND eduos_is_athletic_director(school_id));
CREATE POLICY competition_placement_update ON school_competition_placements AS RESTRICTIVE FOR UPDATE
  USING ((eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL) OR eduos_is_athletic_director(school_id))
  WITH CHECK ((status = 'active' AND eduos_ctx_role() = 'superintendent' AND approved_by = eduos_ctx_user())
    OR (status = 'withdrawn' AND withdrawn_by = eduos_ctx_user()));

CREATE FUNCTION eduos_competition_grouping_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (SELECT count(DISTINCT activity) FROM unnest(NEW.activity_scope) AS scope(activity)
        WHERE activity ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
       <> cardinality(NEW.activity_scope) THEN
      RAISE EXCEPTION 'activity scope must contain distinct school activity IDs'
        USING ERRCODE = '23514', CONSTRAINT = 'competition_grouping_scope';
    END IF;
    -- Requiring an existing parent before insertion and forbidding reparenting makes cycles impossible.
    IF NEW.parent_grouping_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM athletic_competition_groupings p WHERE p.id = NEW.parent_grouping_id
        AND p.district_id = NEW.district_id AND p.association_ref = NEW.association_ref
        AND NEW.activity_scope <@ p.activity_scope
    ) THEN
      RAISE EXCEPTION 'invalid competition grouping parent'
        USING ERRCODE = '23514', CONSTRAINT = 'competition_grouping_parent';
    END IF;
    RETURN NEW;
  END IF;

  IF ROW(NEW.id, NEW.district_id, NEW.association_ref, NEW.grouping_type, NEW.name, NEW.parent_grouping_id,
         NEW.activity_scope, NEW.exclusive, NEW.effective_from, NEW.effective_to, NEW.recognition_evidence,
         NEW.recorded_by, NEW.recorded_at)
     IS DISTINCT FROM
     ROW(OLD.id, OLD.district_id, OLD.association_ref, OLD.grouping_type, OLD.name, OLD.parent_grouping_id,
         OLD.activity_scope, OLD.exclusive, OLD.effective_from, OLD.effective_to, OLD.recognition_evidence,
         OLD.recorded_by, OLD.recorded_at) THEN
    RAISE EXCEPTION 'competition grouping is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status <> 'active' THEN
    RAISE EXCEPTION 'invalid competition grouping transition' USING ERRCODE = '23514';
  END IF;
  NEW.retired_at := now();
  RETURN NEW;
END $$;

CREATE FUNCTION eduos_competition_placement_error(
  p_district uuid, p_school uuid, p_grouping uuid, p_activity uuid, p_from date, p_to date, p_approval uuid
) RETURNS text LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  g athletic_competition_groupings%ROWTYPE;
BEGIN
  SELECT * INTO g FROM athletic_competition_groupings WHERE id = p_grouping AND district_id = p_district;
  IF NOT FOUND THEN RETURN 'competition_grouping_not_found'; END IF;
  IF g.status <> 'active' THEN RETURN 'competition_grouping_retired'; END IF;
  IF p_from < g.effective_from OR p_to > g.effective_to THEN RETURN 'placement_outside_grouping_period'; END IF;
  IF NOT (p_activity::text = ANY(g.activity_scope)) OR NOT EXISTS (
    SELECT 1 FROM school_activities a
    WHERE a.id = p_activity AND a.district_id = p_district AND a.school_id = p_school AND a.kind = 'sport'
  ) THEN RETURN 'invalid_placement_activity'; END IF;
  IF p_approval IS NOT NULL THEN
    IF p_to < current_date THEN RETURN 'placement_expired'; END IF;
    IF NOT EXISTS (SELECT 1 FROM school_association_memberships m
      WHERE m.school_id = p_school AND m.association_ref = g.association_ref
        AND m.status = 'active' AND p_activity::text = ANY(m.activity_scope)
        AND m.effective_from <= p_from AND m.effective_to >= p_to
    ) THEN RETURN 'placement_membership_required'; END IF;
    IF g.exclusive AND EXISTS (
      SELECT 1 FROM school_competition_placements p JOIN athletic_competition_groupings other ON other.id = p.grouping_id
        WHERE p.id <> p_approval AND p.school_id = p_school AND p.activity_id = p_activity AND p.status = 'active'
          AND other.exclusive AND other.association_ref = g.association_ref AND other.grouping_type = g.grouping_type
          AND p.effective_from <= p_to AND p.effective_to >= p_from
    ) THEN RETURN 'competition_placement_overlap'; END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION eduos_competition_placement_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  issue text;
  g athletic_competition_groupings%ROWTYPE;
BEGIN
  IF TG_WHEN = 'BEFORE' THEN
    IF ROW(NEW.id, NEW.district_id, NEW.school_id, NEW.grouping_id, NEW.activity_id, NEW.effective_from,
           NEW.effective_to, NEW.basis, NEW.basis_evidence, NEW.requested_by, NEW.requested_at)
       IS DISTINCT FROM
       ROW(OLD.id, OLD.district_id, OLD.school_id, OLD.grouping_id, OLD.activity_id, OLD.effective_from,
           OLD.effective_to, OLD.basis, OLD.basis_evidence, OLD.requested_by, OLD.requested_at) THEN
      RAISE EXCEPTION 'competition placement request is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'requested' AND NEW.status = 'active' THEN
      NEW.approved_at := now();
    ELSIF OLD.status IN ('requested','active') AND NEW.status = 'withdrawn' THEN
      IF ROW(NEW.approved_by, NEW.approved_at) IS DISTINCT FROM ROW(OLD.approved_by, OLD.approved_at) THEN
        RAISE EXCEPTION 'competition placement approval is immutable' USING ERRCODE = '23514';
      END IF;
      NEW.withdrawn_at := now();
    ELSE
      RAISE EXCEPTION 'invalid competition placement transition' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status = 'active' THEN
    IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
      RAISE EXCEPTION 'placement approval requires read committed isolation' USING ERRCODE = '25000';
    END IF;
    -- Hold the grouping and any qualifying membership through approval so a concurrent withdrawal or retirement cannot slip in.
    SELECT * INTO g FROM athletic_competition_groupings WHERE id = NEW.grouping_id FOR SHARE;
    PERFORM 1 FROM school_association_memberships m
      WHERE m.school_id = NEW.school_id AND m.association_ref = g.association_ref
        AND m.status = 'active' AND NEW.activity_id::text = ANY(m.activity_scope)
        AND m.effective_from <= NEW.effective_from AND m.effective_to >= NEW.effective_to FOR SHARE;
    IF g.exclusive THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('competition-placement:' || NEW.school_id || ':' ||
        NEW.activity_id || ':' || g.association_ref || ':' || g.grouping_type, 0));
    END IF;
  END IF;

  issue := eduos_competition_placement_error(NEW.district_id, NEW.school_id, NEW.grouping_id, NEW.activity_id,
    NEW.effective_from, NEW.effective_to, CASE WHEN NEW.status = 'active' THEN NEW.id END);
  IF issue = 'competition_placement_overlap' THEN
    RAISE EXCEPTION 'exclusive competition placement overlaps' USING ERRCODE = '23P01';
  ELSIF issue IS NOT NULL THEN
    RAISE EXCEPTION 'invalid competition placement' USING ERRCODE = '23514', CONSTRAINT = issue;
  END IF;

  RETURN NEW;
END $$;

CREATE TRIGGER competition_grouping_guard BEFORE INSERT OR UPDATE ON athletic_competition_groupings
  FOR EACH ROW EXECUTE FUNCTION eduos_competition_grouping_guard();
CREATE TRIGGER competition_placement_update_guard BEFORE UPDATE ON school_competition_placements
  FOR EACH ROW EXECUTE FUNCTION eduos_competition_placement_guard();
CREATE TRIGGER competition_placement_request_guard AFTER INSERT ON school_competition_placements
  FOR EACH ROW EXECUTE FUNCTION eduos_competition_placement_guard();
CREATE TRIGGER competition_placement_approval_guard AFTER UPDATE ON school_competition_placements
  FOR EACH ROW WHEN (NEW.status = 'active') EXECUTE FUNCTION eduos_competition_placement_guard();

REVOKE ALL ON FUNCTION eduos_competition_grouping_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_competition_placement_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_competition_placement_error(uuid,uuid,uuid,uuid,date,date,uuid) FROM PUBLIC;
