-- HD-04 (docs/HELP-DESK-ROADMAP.md): the support staff queue.
-- The school's principal and vice principal (who runs as principal) read and
-- work their school's requests. The district (superintendent, IT admin) reads
-- its own staff's requests, and a school's only once the school escalates it.
-- This widens db/375's own_requests; test/integration/support-queue.test.js
-- proves who gains access. Requesters can now also answer and reopen.
ALTER TABLE support_requests
  ADD COLUMN priority text CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  ADD COLUMN assignee_user_id uuid REFERENCES users(id),
  ADD COLUMN escalated_at timestamptz,
  ADD COLUMN resolved_at timestamptz;
CREATE INDEX support_requests_queue ON support_requests(district_id, school_id, created_at);

CREATE FUNCTION eduos_support_staff(p_school uuid, p_escalated timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school()) IS TRUE
    OR (eduos_ctx_role() IN ('superintendent', 'it_admin') AND (p_school IS NULL OR p_escalated IS NOT NULL))
$$;
REVOKE ALL ON FUNCTION eduos_support_staff(uuid, timestamptz) FROM PUBLIC;

-- Which changes each side may make. Messages are the API's error codes.
CREATE OR REPLACE FUNCTION eduos_support_request_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE staff boolean; own boolean;
BEGIN
  IF eduos_is_table_owner() THEN RETURN NEW; END IF;
  staff := eduos_support_staff(OLD.school_id, OLD.escalated_at);
  own := OLD.requester_user_id = eduos_ctx_user() AND OLD.school_id IS NOT DISTINCT FROM eduos_ctx_school();
  IF OLD.status = 'closed'
     OR (NOT staff AND (NEW.priority IS DISTINCT FROM OLD.priority OR NEW.assignee_user_id IS DISTINCT FROM OLD.assignee_user_id
                        OR NEW.escalated_at IS DISTINCT FROM OLD.escalated_at))
     OR (NEW.status <> OLD.status AND NOT (
          (own AND (NEW.status = 'closed' OR (NEW.status = 'in_progress' AND (OLD.status = 'waiting_on_requester'
             OR (OLD.status = 'resolved' AND OLD.resolved_at > clock_timestamp() - interval '14 days')))))
          OR (staff AND OLD.status || '>' || NEW.status IN ('new>triaged', 'triaged>assigned', 'triaged>in_progress', 'triaged>resolved',
             'assigned>in_progress', 'assigned>waiting_on_requester', 'assigned>resolved', 'in_progress>assigned',
             'in_progress>waiting_on_requester', 'in_progress>resolved', 'waiting_on_requester>in_progress',
             'waiting_on_requester>resolved', 'resolved>in_progress', 'resolved>closed')))) THEN
    RAISE EXCEPTION 'invalid_transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'triaged' AND NEW.priority IS NULL THEN
    RAISE EXCEPTION 'priority_required' USING ERRCODE = '23514';
  END IF;
  -- The assignee is someone who can work this request.
  IF (NEW.status = 'assigned' AND NEW.assignee_user_id IS NULL)
     OR (NEW.assignee_user_id IS DISTINCT FROM OLD.assignee_user_id AND NOT EXISTS (
       SELECT 1 FROM memberships m WHERE m.district_id = NEW.district_id AND m.user_id = NEW.assignee_user_id AND m.status = 'active'
          AND ((m.school_id = NEW.school_id AND m.role IN ('principal', 'vice_principal'))
            OR ((NEW.school_id IS NULL OR NEW.escalated_at IS NOT NULL) AND m.role IN ('superintendent', 'it_admin'))))) THEN
    RAISE EXCEPTION 'invalid_assignee' USING ERRCODE = '23514';
  END IF;
  -- Times are the database's: escalation is one-way; resolved_at follows the status.
  NEW.escalated_at := coalesce(OLD.escalated_at, CASE WHEN NEW.escalated_at IS NOT NULL THEN clock_timestamp() END);
  NEW.resolved_at := CASE WHEN NEW.status = 'resolved' AND OLD.status <> 'resolved' THEN clock_timestamp()
                          WHEN NEW.status = 'in_progress' THEN NULL ELSE OLD.resolved_at END;
  RETURN NEW;
END $$;

DROP POLICY own_requests ON support_requests;
CREATE POLICY request_read ON support_requests AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_support_staff(school_id, escalated_at)
    OR (requester_user_id = eduos_ctx_user() AND school_id IS NOT DISTINCT FROM eduos_ctx_school()
      AND eduos_ctx_role() NOT IN ('pupil', 'volunteer', 'chief_of_staff', 'athletic_trainer')));
CREATE POLICY request_insert ON support_requests AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (requester_user_id = eduos_ctx_user() AND school_id IS NOT DISTINCT FROM eduos_ctx_school()
    AND eduos_ctx_role() NOT IN ('pupil', 'volunteer', 'chief_of_staff', 'athletic_trainer')));
CREATE POLICY request_update ON support_requests AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_support_staff(school_id, escalated_at)
    OR (requester_user_id = eduos_ctx_user() AND school_id IS NOT DISTINCT FROM eduos_ctx_school()
      AND eduos_ctx_role() NOT IN ('pupil', 'volunteer', 'chief_of_staff', 'athletic_trainer')));
