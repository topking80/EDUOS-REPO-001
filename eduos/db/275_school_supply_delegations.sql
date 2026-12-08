-- OPS-08 slice 2: before db/275 a vice principal (context role 'principal', membership
-- role 'vice_principal') could decide supply requests. Now a vice principal decides only
-- while holding a live delegation from that school's principal, for that school only,
-- and while still an active vice-principal member there. The principal and the
-- superintendent always decide; a principal never needs a delegation. Revocation is a
-- timestamp set by the database, permanent, and never a delete. The superintendent does
-- not grant or revoke in this slice. There is no cost, purchasing, notification or
-- screen work here.

CREATE TABLE school_supply_delegations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  vice_principal_user_id uuid NOT NULL REFERENCES users(id),
  granted_by uuid NOT NULL REFERENCES users(id),
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  revoked_by uuid REFERENCES users(id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE UNIQUE INDEX school_supply_delegations_live ON school_supply_delegations(school_id, vice_principal_user_id) WHERE revoked_at IS NULL;
CREATE INDEX school_supply_delegations_school ON school_supply_delegations(district_id, school_id, granted_at DESC);

CREATE FUNCTION eduos_school_supply_delegation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF eduos_ctx_role() <> 'principal' OR eduos_ctx_is_vice_principal() THEN
      RAISE EXCEPTION 'only the principal may delegate' USING ERRCODE = '23514';
    END IF;
    NEW.district_id = eduos_ctx_district(); NEW.school_id = eduos_ctx_school();
    NEW.granted_by = eduos_ctx_user(); NEW.granted_at = clock_timestamp(); NEW.revoked_at = NULL; NEW.revoked_by = NULL;
    IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = NEW.vice_principal_user_id
      AND m.district_id = NEW.district_id AND m.school_id = NEW.school_id AND m.role = 'vice_principal' AND m.status = 'active') THEN
      RAISE EXCEPTION 'delegate must be an active vice principal at this school' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF eduos_ctx_role() <> 'principal' OR eduos_ctx_is_vice_principal() OR OLD.school_id <> eduos_ctx_school()
     OR OLD.district_id <> eduos_ctx_district() OR OLD.revoked_at IS NOT NULL
     OR NEW.id IS DISTINCT FROM OLD.id OR NEW.district_id IS DISTINCT FROM OLD.district_id
     OR NEW.school_id IS DISTINCT FROM OLD.school_id OR NEW.vice_principal_user_id IS DISTINCT FROM OLD.vice_principal_user_id
     OR NEW.granted_by IS DISTINCT FROM OLD.granted_by OR NEW.granted_at IS DISTINCT FROM OLD.granted_at
     OR NEW.revoked_at IS NULL THEN
    RAISE EXCEPTION 'only a live delegation may be revoked by its school principal' USING ERRCODE = '23514';
  END IF;
  NEW.revoked_at = clock_timestamp(); NEW.revoked_by = eduos_ctx_user();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_school_supply_delegation_guard() FROM PUBLIC;
CREATE TRIGGER school_supply_delegations_guard BEFORE INSERT OR UPDATE ON school_supply_delegations
  FOR EACH ROW EXECUTE FUNCTION eduos_school_supply_delegation_guard();

ALTER TABLE school_supply_delegations ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_supply_delegations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_supply_delegations
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY delegation_read ON school_supply_delegations AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR (eduos_ctx_role() = 'principal' AND NOT eduos_ctx_is_vice_principal() AND school_id = eduos_ctx_school())
    OR (eduos_ctx_is_vice_principal() AND vice_principal_user_id = eduos_ctx_user() AND revoked_at IS NULL AND school_id = eduos_ctx_school()));
CREATE POLICY delegation_insert ON school_supply_delegations AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() = 'principal' AND NOT eduos_ctx_is_vice_principal() AND school_id = eduos_ctx_school()));
CREATE POLICY delegation_update ON school_supply_delegations AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR (eduos_ctx_role() = 'principal' AND NOT eduos_ctx_is_vice_principal() AND school_id = eduos_ctx_school() AND revoked_at IS NULL))
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() = 'principal' AND NOT eduos_ctx_is_vice_principal() AND school_id = eduos_ctx_school()));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('school_supply_delegations');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION eduos_supply_approver(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent'
      OR (eduos_ctx_role() = 'principal' AND NOT eduos_ctx_is_vice_principal() AND p_school = eduos_ctx_school())
      OR (eduos_ctx_role() = 'principal' AND eduos_ctx_is_vice_principal() AND p_school = eduos_ctx_school()
          AND EXISTS (SELECT 1 FROM school_supply_delegations d JOIN memberships m
            ON m.user_id = d.vice_principal_user_id AND m.district_id = d.district_id AND m.school_id = d.school_id
               AND m.role = 'vice_principal' AND m.status = 'active'
            WHERE d.district_id = eduos_ctx_district() AND d.school_id = p_school
              AND d.vice_principal_user_id = eduos_ctx_user() AND d.revoked_at IS NULL))
$$;
REVOKE ALL ON FUNCTION eduos_supply_approver(uuid) FROM PUBLIC;
