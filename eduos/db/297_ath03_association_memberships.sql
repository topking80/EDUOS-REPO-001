CREATE TABLE school_association_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  association_ref text NOT NULL CHECK (association_ref ~ '^[a-z0-9][a-z0-9-]{1,79}$'),
  association_name text NOT NULL CHECK (length(btrim(association_name)) BETWEEN 2 AND 200),
  -- Use school activity IDs because EduOS athletics routes identify teams by school_activities.id.
  activity_scope text[] NOT NULL CHECK (array_ndims(activity_scope) = 1 AND cardinality(activity_scope) BETWEEN 1 AND 100),
  membership_class text CHECK (length(btrim(membership_class)) BETWEEN 1 AND 100),
  effective_from date NOT NULL,
  effective_to date NOT NULL,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'active', 'withdrawn')),
  requested_by uuid NOT NULL REFERENCES users(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  approval_evidence text CHECK (length(regexp_replace(approval_evidence, '^[[:space:]]+|[[:space:]]+$', '', 'g')) BETWEEN 3 AND 500),
  withdrawn_by uuid REFERENCES users(id),
  withdrawn_at timestamptz,
  withdraw_reason text CHECK (length(regexp_replace(withdraw_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g')) BETWEEN 3 AND 500),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK (isfinite(effective_from) AND isfinite(effective_to) AND effective_to >= effective_from),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL) AND (approved_by IS NULL) = (approval_evidence IS NULL)),
  CHECK (status <> 'requested' OR approved_by IS NULL),
  CHECK (status <> 'active' OR approved_by IS NOT NULL),
  CHECK (approved_by IS DISTINCT FROM requested_by),
  CHECK ((status = 'withdrawn') = (withdrawn_by IS NOT NULL)
     AND (status = 'withdrawn') = (withdrawn_at IS NOT NULL)
     AND (status = 'withdrawn') = (withdraw_reason IS NOT NULL))
);

CREATE INDEX school_association_memberships_school ON school_association_memberships(school_id, association_ref);
ALTER TABLE school_association_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_association_memberships FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('school_association_memberships');

CREATE POLICY tenant_isolation ON school_association_memberships
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY membership_read ON school_association_memberships AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent'
    OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school())
    OR eduos_is_athletic_director(school_id));
CREATE POLICY membership_request ON school_association_memberships AS RESTRICTIVE FOR INSERT
  WITH CHECK (status = 'requested' AND requested_by = eduos_ctx_user() AND eduos_is_athletic_director(school_id));
CREATE POLICY membership_update ON school_association_memberships AS RESTRICTIVE FOR UPDATE
  USING (eduos_ctx_role() = 'superintendent' OR eduos_is_athletic_director(school_id))
  WITH CHECK ((status = 'active' AND eduos_ctx_role() = 'superintendent' AND approved_by = eduos_ctx_user())
    OR (status = 'withdrawn' AND withdrawn_by = eduos_ctx_user()));

CREATE FUNCTION eduos_association_membership_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (SELECT count(*) FROM school_activities a
        WHERE a.district_id = NEW.district_id AND a.school_id = NEW.school_id
          AND a.kind = 'sport' AND a.id::text = ANY(NEW.activity_scope)) <> cardinality(NEW.activity_scope) THEN
      RAISE EXCEPTION 'activity scope must contain distinct sports at this school'
        USING ERRCODE = '23514', CONSTRAINT = 'membership_activity_scope';
    END IF;
    RETURN NEW;
  END IF;

  IF ROW(NEW.id, NEW.district_id, NEW.school_id, NEW.association_ref, NEW.association_name, NEW.activity_scope,
         NEW.membership_class, NEW.effective_from, NEW.effective_to, NEW.requested_by, NEW.requested_at)
     IS DISTINCT FROM
     ROW(OLD.id, OLD.district_id, OLD.school_id, OLD.association_ref, OLD.association_name, OLD.activity_scope,
         OLD.membership_class, OLD.effective_from, OLD.effective_to, OLD.requested_by, OLD.requested_at) THEN
    RAISE EXCEPTION 'membership request is immutable' USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'requested' AND NEW.status = 'active' THEN
    IF NEW.effective_to < current_date THEN
      RAISE EXCEPTION 'membership has expired' USING ERRCODE = '23514', CONSTRAINT = 'membership_expired';
    END IF;
    -- Serialize approvals for this school and association so the overlap query sees committed approvals.
    IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
      RAISE EXCEPTION 'membership approval requires read committed isolation' USING ERRCODE = '25000';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('association-membership:' || NEW.school_id || ':' || NEW.association_ref, 0));
    IF EXISTS (SELECT 1 FROM school_association_memberships m
      WHERE m.school_id = NEW.school_id AND m.association_ref = NEW.association_ref
        AND m.status = 'active' AND m.activity_scope && NEW.activity_scope
        AND m.effective_from <= NEW.effective_to AND m.effective_to >= NEW.effective_from) THEN
      RAISE EXCEPTION 'active membership overlaps' USING ERRCODE = '23P01';
    END IF;
    NEW.approved_at := now();
  ELSIF OLD.status IN ('requested', 'active') AND NEW.status = 'withdrawn' THEN
    IF ROW(NEW.approved_by, NEW.approved_at, NEW.approval_evidence)
       IS DISTINCT FROM ROW(OLD.approved_by, OLD.approved_at, OLD.approval_evidence) THEN
      RAISE EXCEPTION 'membership approval is immutable' USING ERRCODE = '23514';
    END IF;
    NEW.withdrawn_at := now();
  ELSE
    RAISE EXCEPTION 'invalid membership transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER association_membership_request_guard AFTER INSERT ON school_association_memberships
  FOR EACH ROW EXECUTE FUNCTION eduos_association_membership_guard();
CREATE TRIGGER association_membership_update_guard BEFORE UPDATE ON school_association_memberships
  FOR EACH ROW EXECUTE FUNCTION eduos_association_membership_guard();
REVOKE ALL ON FUNCTION eduos_association_membership_guard() FROM PUBLIC;
