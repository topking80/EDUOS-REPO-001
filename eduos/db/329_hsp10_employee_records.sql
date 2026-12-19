-- HSP-10 slice 1 (docs/HSP-10-PRIVATE-SCHOOL-EMPLOYEES-REQUIREMENTS.md): private-school employee records.
-- Credentials with an expiry date, contracts, and a simple onboarding and offboarding checklist, kept per staff member
-- of one private school. The school administrator and an HR representative manage them; an employee reads their own
-- and may submit a credential, which the school approves or rejects (never the same person who submitted it).
--
-- assumed (owner questions A to D are still open, see the brief):
--   A. an HR representative is a flag on an office membership (registrar, finance or staff), set by the school administrator;
--   B. district oversight is not built in this slice (a private school has no district of its own);
--   C. the credential kinds, contract kinds and checklist steps below are a fixed list;
--   D. a submitted credential is seen by the school's administrators and HR, and the employee, before it is decided.
-- Records are never deleted by the application. Retention (5 years after leaving) and the reminder job come later.
-- No document upload, no pay or tax data, no background-check result: only that a check is on file.
ALTER TABLE private_school_memberships
  ADD COLUMN hr_representative boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT private_school_hr_office_role CHECK (NOT hr_representative OR role IN ('registrar', 'finance', 'staff'));

-- May the session's membership manage employee records: an administrator or an HR representative?
CREATE FUNCTION eduos_ps_employee_manager() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM private_school_memberships m JOIN private_schools s ON s.id = m.school_id AND s.status IN ('pending_verification', 'active', 'closing')
    WHERE m.id = eduos_ctx_ps_membership() AND m.school_id = eduos_ctx_private_school() AND m.user_id = eduos_ctx_user() AND m.status = 'active'
      AND (m.role = 'school_admin' OR m.hr_representative))
$$;
REVOKE ALL ON FUNCTION eduos_ps_employee_manager() FROM PUBLIC;

-- The school's staff (not guardians) for a manager.
CREATE FUNCTION eduos_ps_employees() RETURNS TABLE(membership_id uuid, name text, role text, hr_representative boolean, status text, campus_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.id, u.display_name, m.role, m.hr_representative, m.status, m.campus_id
    FROM private_school_memberships m JOIN users u ON u.id = m.user_id
   WHERE eduos_ps_employee_manager() AND m.school_id = eduos_ctx_private_school() AND m.role <> 'guardian'
   ORDER BY m.status, u.display_name, m.id
$$;
REVOKE ALL ON FUNCTION eduos_ps_employees() FROM PUBLIC;

CREATE TABLE ps_employee_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES private_schools(id),
  membership_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('teaching_license', 'first_aid', 'cpr', 'background_check_on_file', 'child_safety_training')),
  issuer text CHECK (issuer IS NULL OR length(btrim(issuer)) BETWEEN 2 AND 120),
  reference text CHECK (reference IS NULL OR (length(btrim(reference)) BETWEEN 1 AND 40 AND reference !~ '[0-9]{9,}')),
  issued_on date,
  expires_on date,
  status text NOT NULL CHECK (status IN ('submitted', 'approved', 'rejected')),
  submitted_by uuid NOT NULL REFERENCES users(id),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, membership_id) REFERENCES private_school_memberships(school_id, id),
  CHECK (expires_on IS NULL OR issued_on IS NULL OR expires_on >= issued_on),
  CHECK ((status = 'submitted') = (decided_by IS NULL AND decided_at IS NULL)),
  CHECK (decided_by IS NULL OR decided_by <> submitted_by OR status = 'approved')
);
-- A double click or a repeated submission does not make two records.
CREATE UNIQUE INDEX ps_employee_credentials_once ON ps_employee_credentials(school_id, membership_id, kind, coalesce(issued_on, '-infinity'), coalesce(expires_on, 'infinity')) WHERE status <> 'rejected';

CREATE TABLE ps_employee_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES private_schools(id),
  membership_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('employment', 'fixed_term', 'contractor', 'volunteer')),
  starts_on date NOT NULL,
  ends_on date,
  signed_on date,
  recorded_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, membership_id) REFERENCES private_school_memberships(school_id, id),
  CHECK (ends_on IS NULL OR ends_on >= starts_on),
  UNIQUE (school_id, membership_id, kind, starts_on)
);

CREATE TABLE ps_employee_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES private_schools(id),
  membership_id uuid NOT NULL,
  phase text NOT NULL CHECK (phase IN ('onboarding', 'offboarding')),
  step text NOT NULL CHECK (step IN ('contract_signed', 'credentials_on_file', 'background_check_on_file', 'handbook_acknowledged', 'equipment_issued',
    'access_removed', 'equipment_returned', 'exit_conversation_held')),
  done_by uuid NOT NULL REFERENCES users(id),
  done_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, membership_id) REFERENCES private_school_memberships(school_id, id),
  CHECK ((phase = 'onboarding') = (step IN ('contract_signed', 'credentials_on_file', 'background_check_on_file', 'handbook_acknowledged', 'equipment_issued'))),
  UNIQUE (school_id, membership_id, phase, step)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ps_employee_credentials', 'ps_employee_contracts', 'ps_employee_steps'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY school_isolation ON %I
      USING (eduos_is_table_owner() OR school_id = eduos_ctx_private_school())
      WITH CHECK (eduos_is_table_owner() OR school_id = eduos_ctx_private_school())$p$, t);
    EXECUTE format($p$CREATE POLICY members_only ON %I AS RESTRICTIVE
      USING (CASE WHEN eduos_is_table_owner() THEN true ELSE cardinality(eduos_ps_roles()) > 0 END)$p$, t);
    -- A manager reads everyone's; anyone else reads only their own membership's.
    EXECUTE format($p$CREATE POLICY own_or_manager ON %I AS RESTRICTIVE FOR SELECT
      USING (CASE WHEN eduos_is_table_owner() THEN true ELSE eduos_ps_employee_manager() OR membership_id = eduos_ctx_ps_membership() END)$p$, t);
  END LOOP;
END $$;
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('ps_employee_credentials');
    PERFORM eduos_close_to_chief_of_staff('ps_employee_contracts');
    PERFORM eduos_close_to_chief_of_staff('ps_employee_steps');
  END IF;
END $$;

-- A manager records an approved credential; an employee may only submit their own for approval.
CREATE POLICY credential_insert ON ps_employee_credentials AS RESTRICTIVE FOR INSERT
  WITH CHECK (CASE WHEN eduos_is_table_owner() THEN true ELSE submitted_by = eduos_ctx_user() AND (
    (eduos_ps_employee_manager() AND status = 'approved' AND decided_by = eduos_ctx_user())
    OR (membership_id = eduos_ctx_ps_membership() AND status = 'submitted')) END);
-- Only a manager decides, only a submitted record, and never their own submission.
CREATE POLICY credential_decide ON ps_employee_credentials AS RESTRICTIVE FOR UPDATE
  USING (CASE WHEN eduos_is_table_owner() THEN true ELSE eduos_ps_employee_manager() AND status = 'submitted' AND submitted_by <> eduos_ctx_user() END)
  WITH CHECK (CASE WHEN eduos_is_table_owner() THEN true ELSE eduos_ps_employee_manager() AND status IN ('approved', 'rejected') AND decided_by = eduos_ctx_user() END);
CREATE POLICY contract_insert ON ps_employee_contracts AS RESTRICTIVE FOR INSERT
  WITH CHECK (CASE WHEN eduos_is_table_owner() THEN true ELSE eduos_ps_employee_manager() AND recorded_by = eduos_ctx_user() END);
CREATE POLICY step_insert ON ps_employee_steps AS RESTRICTIVE FOR INSERT
  WITH CHECK (CASE WHEN eduos_is_table_owner() THEN true ELSE eduos_ps_employee_manager() AND done_by = eduos_ctx_user() END);

-- A record only for a staff member of this school, never a guardian.
CREATE FUNCTION eduos_ps_employee_member_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM private_school_memberships m WHERE m.id = NEW.membership_id AND m.school_id = NEW.school_id AND m.role <> 'guardian') THEN
    RAISE EXCEPTION 'not a staff member of this school' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_ps_employee_member_check() FROM PUBLIC;
CREATE TRIGGER ps_employee_credentials_member BEFORE INSERT ON ps_employee_credentials FOR EACH ROW EXECUTE FUNCTION eduos_ps_employee_member_check();
CREATE TRIGGER ps_employee_contracts_member BEFORE INSERT ON ps_employee_contracts FOR EACH ROW EXECUTE FUNCTION eduos_ps_employee_member_check();
CREATE TRIGGER ps_employee_steps_member BEFORE INSERT ON ps_employee_steps FOR EACH ROW EXECUTE FUNCTION eduos_ps_employee_member_check();
