-- SAFE-10 (backlog 4.11), slice 3: a school plan version needs approval. Owner
-- decision of 7 December 2026: "A plan needs an approval step"; nobody else reads
-- plans, and the student-name check (db/269) stays.
--
-- A version counts as approved once a leader of its school other than its author
-- approves it. The leaders are the ones who publish (eduos_safety_lead: the school's
-- principal, which includes a vice principal acting as principal, and the
-- superintendent for any school of the district). So a principal's plan is approved
-- by the superintendent or the vice principal, and the superintendent's by the
-- school's principal or vice principal. Only the newest version of a kind can be
-- approved; one approval per version; approvals are appended and never changed.
-- Who reads approvals is exactly who reads plans (db/269 plan_read).
-- The database enforces the rules, so direct SQL as the runtime role can do no more
-- than the API.
-- shortcut: a version published while another leader approves the previous one can
-- leave that previous one approved but superseded; the newer one still needs its own
-- approval, so nothing unapproved is ever shown as approved.

ALTER TABLE safety_school_plans ADD UNIQUE (id, district_id, school_id);

CREATE TABLE safety_school_plan_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  plan_id uuid NOT NULL UNIQUE,
  approved_by uuid NOT NULL REFERENCES users(id),
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (plan_id, district_id, school_id) REFERENCES safety_school_plans(id, district_id, school_id)
);

-- The database sets who and when; the insert policy below checks the rest.
CREATE FUNCTION eduos_safety_plan_approval_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  NEW.approved_by = eduos_ctx_user(); NEW.approved_at = clock_timestamp();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_safety_plan_approval_guard() FROM PUBLIC;
CREATE TRIGGER safety_school_plan_approvals_guard BEFORE INSERT ON safety_school_plan_approvals
  FOR EACH ROW EXECUTE FUNCTION eduos_safety_plan_approval_guard();
CREATE TRIGGER safety_school_plan_approvals_append_only BEFORE UPDATE OR DELETE ON safety_school_plan_approvals
  FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();

ALTER TABLE safety_school_plan_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE safety_school_plan_approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON safety_school_plan_approvals
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY approval_read ON safety_school_plan_approvals AS RESTRICTIVE FOR SELECT
  USING (eduos_safety_lead(school_id) OR (eduos_ctx_role() = 'teacher' AND school_id = eduos_ctx_school()));
CREATE POLICY approval_insert ON safety_school_plan_approvals AS RESTRICTIVE FOR INSERT WITH CHECK (
  eduos_is_table_owner() OR (
    eduos_safety_lead(school_id) AND approved_by = eduos_ctx_user()
    AND EXISTS (SELECT 1 FROM safety_school_plans p
                 WHERE p.id = safety_school_plan_approvals.plan_id AND p.district_id = safety_school_plan_approvals.district_id
                   AND p.school_id = safety_school_plan_approvals.school_id AND p.created_by <> eduos_ctx_user()
                   AND NOT EXISTS (SELECT 1 FROM safety_school_plans n
                                    WHERE n.district_id = p.district_id AND n.school_id = p.school_id
                                      AND n.kind = p.kind AND n.version > p.version))));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('safety_school_plan_approvals');
  END IF;
END $$;
