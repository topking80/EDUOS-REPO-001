-- OPS-08 (backlog 2.5), slice 1: school supply requests. A member of a school's staff
-- (teacher, counselor, nurse, librarian, coach, maintenance, lunch staff, school
-- secretary, principal or vice principal) asks for an item and a quantity for their own
-- school. The school's principal or vice principal, or the superintendent, approves or
-- declines it (a decline needs a note), and later marks an approved request fulfilled.
-- The requester can cancel while it is waiting. Nobody decides their own request.
-- The requester reads their own requests; leaders read their school's (the
-- superintendent, the district's); nobody else reads any.
-- The database enforces the rules, so direct SQL as the runtime role can do no
-- more than the API:
--   * the school, requester and times are set by the database;
--   * the status moves requested to approved, declined or cancelled, and approved to
--     fulfilled, never back, and each step by its own role;
--   * a request can't name a student of the school: it is a supply list, not a record.
-- shortcut: no cost, budget or purchasing link (that is OPS-07 / FIN-13) and no
-- notification; the name check matches whole words of three letters or more, as db/248 does.

-- Does the text name a student of this school? Row security shows the caller only the
-- students they may read, so this runs as the caller.
CREATE FUNCTION eduos_text_names_student(p_school uuid, p_text text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM students s, regexp_split_to_table(s.display_name, '\s+') AS t
                  WHERE s.school_id = p_school AND s.district_id = eduos_ctx_district() AND s.records_deleted_at IS NULL
                    AND length(t) >= 3
                    AND p_text ~* ('\m' || regexp_replace(t, '([]$^*+?(){}|.\\[])', '\\\1', 'g') || '\M'))
$$;
REVOKE ALL ON FUNCTION eduos_text_names_student(uuid, text) FROM PUBLIC;

CREATE FUNCTION eduos_supply_approver(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent'
      OR (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school())
$$;
REVOKE ALL ON FUNCTION eduos_supply_approver(uuid) FROM PUBLIC;

CREATE TABLE school_supply_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  requested_by uuid NOT NULL REFERENCES users(id),
  item text NOT NULL CHECK (length(item) BETWEEN 1 AND 200),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 10000),
  reason text CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'declined', 'cancelled', 'fulfilled')),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decision_note text CHECK (decision_note IS NULL OR length(decision_note) BETWEEN 1 AND 500),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  fulfilled_by uuid REFERENCES users(id),
  fulfilled_at timestamptz,
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK ((status = 'requested') = (decided_at IS NULL AND decided_by IS NULL)),
  CHECK ((status = 'fulfilled') = (fulfilled_at IS NOT NULL AND fulfilled_by IS NOT NULL)),
  CHECK (status <> 'declined' OR decision_note IS NOT NULL)
);
CREATE INDEX school_supply_requests_school ON school_supply_requests(district_id, school_id, status, requested_at DESC);
CREATE INDEX school_supply_requests_requester ON school_supply_requests(requested_by, requested_at DESC);

CREATE FUNCTION eduos_supply_request_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.school_id = eduos_ctx_school(); NEW.requested_by = eduos_ctx_user(); NEW.requested_at = clock_timestamp();
    NEW.status = 'requested'; NEW.decision_note = NULL; NEW.decided_by = NULL; NEW.decided_at = NULL; NEW.fulfilled_by = NULL; NEW.fulfilled_at = NULL;
    IF eduos_text_names_student(NEW.school_id, NEW.item || ' ' || coalesce(NEW.reason, '')) THEN
      RAISE EXCEPTION 'a request can''t name a student' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'requested' AND NEW.status IN ('approved', 'declined') THEN
    IF NOT eduos_supply_approver(OLD.school_id) OR OLD.requested_by = eduos_ctx_user() THEN
      RAISE EXCEPTION 'not allowed to decide this request' USING ERRCODE = '23514';
    END IF;
    IF eduos_text_names_student(OLD.school_id, coalesce(NEW.decision_note, '')) THEN
      RAISE EXCEPTION 'a note can''t name a student' USING ERRCODE = '23514';
    END IF;
    NEW.decided_by = eduos_ctx_user(); NEW.decided_at = clock_timestamp();
  ELSIF OLD.status = 'requested' AND NEW.status = 'cancelled' THEN
    IF OLD.requested_by <> eduos_ctx_user() THEN RAISE EXCEPTION 'only the requester cancels' USING ERRCODE = '23514'; END IF;
    NEW.decision_note = OLD.decision_note; NEW.decided_by = eduos_ctx_user(); NEW.decided_at = clock_timestamp();
  ELSIF OLD.status = 'approved' AND NEW.status = 'fulfilled' THEN
    IF NOT eduos_supply_approver(OLD.school_id) THEN RAISE EXCEPTION 'not allowed to fulfil this request' USING ERRCODE = '23514'; END IF;
    NEW.decision_note = OLD.decision_note; NEW.fulfilled_by = eduos_ctx_user(); NEW.fulfilled_at = clock_timestamp();
  ELSE
    RAISE EXCEPTION 'invalid status change' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_supply_request_guard() FROM PUBLIC;
CREATE TRIGGER school_supply_requests_guard BEFORE INSERT OR UPDATE ON school_supply_requests
  FOR EACH ROW EXECUTE FUNCTION eduos_supply_request_guard();

ALTER TABLE school_supply_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_supply_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_supply_requests
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY supply_read ON school_supply_requests AS RESTRICTIVE FOR SELECT
  USING (requested_by = eduos_ctx_user() OR eduos_supply_approver(school_id));
CREATE POLICY supply_insert ON school_supply_requests AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_ctx_role() IN ('teacher', 'counselor', 'nurse', 'librarian', 'coach', 'maintenance', 'lunch_staff', 'school_secretary', 'principal')
              AND school_id = eduos_ctx_school());
CREATE POLICY supply_update ON school_supply_requests AS RESTRICTIVE FOR UPDATE
  USING (requested_by = eduos_ctx_user() OR eduos_supply_approver(school_id))
  WITH CHECK (requested_by = eduos_ctx_user() OR eduos_supply_approver(school_id));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('school_supply_requests');
  END IF;
END $$;
