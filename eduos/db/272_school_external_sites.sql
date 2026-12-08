-- HSP-04 slice 3a: outside learning sites a school's principal has approved
-- (docs/ENG-04-HOMESCHOOL-RESOURCES-SYLLABUS.md). Link-out only: EduOS stores the address, never a login
-- for the site, and shares no student data with it. A member of the school's staff proposes a site; the
-- school's principal, or the superintendent, approves or declines it (a decline needs a note). The proposer
-- can withdraw it while it waits; the principal or superintendent can withdraw an approved site (a note is
-- needed). Nobody decides their own proposal. Pupils, families and staff of the school see only approved
-- sites; a proposer sees their own; leaders see their school's (the district's, for the superintendent).
-- The database enforces the rules, so direct SQL as the runtime role can do no more than the API.
-- shortcut: no district-wide block of an address (a superintendent withdraws it school by school) and no
-- link to a course yet; add both when a district asks.

CREATE FUNCTION eduos_site_approver(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent'
      OR (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school())
$$;
REVOKE ALL ON FUNCTION eduos_site_approver(uuid) FROM PUBLIC;

CREATE TABLE school_external_sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  proposed_by uuid NOT NULL REFERENCES users(id),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  url text NOT NULL CHECK (length(url) <= 2000 AND url ~ '^https://[^/@\s]+(/\S*)?$'),
  provider text CHECK (provider IS NULL OR length(btrim(provider)) BETWEEN 2 AND 120),
  notes text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'declined', 'withdrawn')),
  proposed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decision_note text CHECK (decision_note IS NULL OR length(btrim(decision_note)) BETWEEN 1 AND 500),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK ((status = 'proposed') = (decided_at IS NULL AND decided_by IS NULL)),
  CHECK (status <> 'declined' OR decision_note IS NOT NULL)
);
CREATE INDEX school_external_sites_school ON school_external_sites(district_id, school_id, status, proposed_at DESC);
-- One live entry per address in a school.
CREATE UNIQUE INDEX school_external_sites_live ON school_external_sites(school_id, lower(url)) WHERE status IN ('proposed', 'approved');

CREATE FUNCTION eduos_school_site_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.school_id = eduos_ctx_school(); NEW.proposed_by = eduos_ctx_user(); NEW.proposed_at = clock_timestamp();
    NEW.status = 'proposed'; NEW.decision_note = NULL; NEW.decided_by = NULL; NEW.decided_at = NULL;
    IF eduos_text_names_student(NEW.school_id, NEW.title || ' ' || coalesce(NEW.provider, '') || ' ' || coalesce(NEW.notes, '')) THEN
      RAISE EXCEPTION 'a site can''t name a student' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'proposed' AND NEW.status IN ('approved', 'declined') THEN
    IF NOT eduos_site_approver(OLD.school_id) OR OLD.proposed_by = eduos_ctx_user() THEN
      RAISE EXCEPTION 'not allowed to decide this site' USING ERRCODE = '23514';
    END IF;
  ELSIF OLD.status = 'proposed' AND NEW.status = 'withdrawn' THEN
    IF OLD.proposed_by <> eduos_ctx_user() THEN RAISE EXCEPTION 'only the proposer withdraws it' USING ERRCODE = '23514'; END IF;
    NEW.decision_note = OLD.decision_note;
  ELSIF OLD.status = 'approved' AND NEW.status = 'withdrawn' THEN
    IF NOT eduos_site_approver(OLD.school_id) OR NEW.decision_note IS NULL THEN
      RAISE EXCEPTION 'withdrawing an approved site needs a leader and a note' USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'invalid status change' USING ERRCODE = '23514';
  END IF;
  IF eduos_text_names_student(OLD.school_id, coalesce(NEW.decision_note, '')) THEN
    RAISE EXCEPTION 'a note can''t name a student' USING ERRCODE = '23514';
  END IF;
  NEW.decided_by = eduos_ctx_user(); NEW.decided_at = clock_timestamp();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_school_site_guard() FROM PUBLIC;
CREATE TRIGGER school_external_sites_guard BEFORE INSERT OR UPDATE ON school_external_sites
  FOR EACH ROW EXECUTE FUNCTION eduos_school_site_guard();

ALTER TABLE school_external_sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_external_sites FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_external_sites
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY site_read ON school_external_sites AS RESTRICTIVE FOR SELECT
  USING (proposed_by = eduos_ctx_user() OR eduos_site_approver(school_id) OR (status = 'approved' AND school_id = eduos_ctx_school()));
CREATE POLICY site_insert ON school_external_sites AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_ctx_role() IN ('teacher', 'counselor', 'nurse', 'librarian', 'coach', 'maintenance', 'lunch_staff', 'school_secretary', 'principal')
              AND school_id = eduos_ctx_school());
CREATE POLICY site_update ON school_external_sites AS RESTRICTIVE FOR UPDATE
  USING (proposed_by = eduos_ctx_user() OR eduos_site_approver(school_id))
  WITH CHECK (proposed_by = eduos_ctx_user() OR eduos_site_approver(school_id));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('school_external_sites');
  END IF;
END $$;
