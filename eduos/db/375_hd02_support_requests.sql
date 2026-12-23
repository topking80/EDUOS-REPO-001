-- HD-02 (docs/HELP-DESK-ROADMAP.md): support requests and their replies.
-- An adult reads and writes only their own, in the school context it was made
-- in. No support staff read them yet (HD-04 adds the queue and its policies).
-- Pupils have none, and neither do the closed-by-default roles. Text only.
CREATE TABLE support_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid,
  requester_user_id uuid NOT NULL REFERENCES users(id),
  reference text NOT NULL DEFAULT 'HD-' || upper(left(replace(gen_random_uuid()::text, '-', ''), 10)),
  category text NOT NULL CHECK (category IN ('account', 'accessibility', 'teaching', 'family', 'school_operations', 'finance', 'technical', 'other')),
  impact text NOT NULL CHECK (impact IN ('blocked', 'degraded', 'question')),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 120),
  description text NOT NULL CHECK (length(description) BETWEEN 1 AND 4000),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'triaged', 'assigned', 'waiting_on_requester', 'in_progress', 'resolved', 'closed')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (district_id, id),
  UNIQUE (district_id, reference),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
CREATE INDEX support_requests_requester ON support_requests(district_id, requester_user_id, created_at DESC);

CREATE TABLE support_request_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  request_id uuid NOT NULL,
  author_user_id uuid NOT NULL REFERENCES users(id),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, request_id) REFERENCES support_requests(district_id, id) ON DELETE CASCADE
);
CREATE INDEX support_request_replies_request ON support_request_replies(request_id, created_at);

-- A requester only ever closes; the other statuses belong to the queue (HD-04).
CREATE FUNCTION eduos_support_request_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR NEW.status IN (OLD.status, 'closed') THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'a requester can only close a request' USING ERRCODE = '23514';
END $$;
REVOKE ALL ON FUNCTION eduos_support_request_guard() FROM PUBLIC;
CREATE TRIGGER support_requests_guard BEFORE UPDATE ON support_requests
  FOR EACH ROW EXECUTE FUNCTION eduos_support_request_guard();

ALTER TABLE support_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON support_requests
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY own_requests ON support_requests AS RESTRICTIVE FOR ALL
  USING (eduos_is_table_owner() OR (requester_user_id = eduos_ctx_user() AND school_id IS NOT DISTINCT FROM eduos_ctx_school()
    AND eduos_ctx_role() NOT IN ('pupil', 'volunteer', 'chief_of_staff', 'athletic_trainer')))
  WITH CHECK (eduos_is_table_owner() OR (requester_user_id = eduos_ctx_user() AND school_id IS NOT DISTINCT FROM eduos_ctx_school()
    AND eduos_ctx_role() NOT IN ('pupil', 'volunteer', 'chief_of_staff', 'athletic_trainer')));

-- A reply follows its request: the subquery runs under the request's policies.
ALTER TABLE support_request_replies ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_request_replies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON support_request_replies
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY own_request_replies ON support_request_replies AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR EXISTS (SELECT 1 FROM support_requests r WHERE r.id = request_id));
CREATE POLICY own_reply_insert ON support_request_replies AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (author_user_id = eduos_ctx_user()
    AND EXISTS (SELECT 1 FROM support_requests r WHERE r.id = request_id AND r.status <> 'closed')));

DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('support_requests');
    PERFORM eduos_close_to_chief_of_staff('support_request_replies');
  END IF;
END $$;
