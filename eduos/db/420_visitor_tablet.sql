-- VISIT-01 slice 6: visitors sign themselves in on the school's front-desk tablet. A principal makes a one-time code
-- (ten minutes); typing it on the tablet's /visit/ page pairs that browser. The tablet holds no staff session: its
-- key can only add a visit at its own school and learn whether to wait. It reads no list and can't look anyone up,
-- so a visitor picks a kind, a reason and a place, never a staff member. The name check (416), warnings (418) and
-- the lockdown rule run as they do for the desk. The desk then checks the ID and may add who they came to see.

CREATE TABLE school_visitor_tablets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  code_hash text UNIQUE CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  code_expires_at timestamptz,
  token_hash text UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  made_by uuid NOT NULL REFERENCES users(id),
  made_at timestamptz NOT NULL DEFAULT now(),
  paired_at timestamptz,
  removed_by uuid REFERENCES users(id),
  removed_at timestamptz,
  UNIQUE (district_id, id),
  CHECK ((token_hash IS NULL) = (paired_at IS NULL)),
  CHECK ((removed_at IS NULL) = (removed_by IS NULL)),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
CREATE INDEX school_visitor_tablets_school ON school_visitor_tablets (district_id, school_id) WHERE removed_at IS NULL;
CREATE FUNCTION eduos_visitor_tablet_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.made_by IS DISTINCT FROM eduos_ctx_user() OR NEW.code_hash IS NULL OR NEW.token_hash IS NOT NULL OR NEW.removed_by IS NOT NULL THEN
      RAISE EXCEPTION 'invalid visitor tablet' USING ERRCODE = '23514';
    END IF;
    NEW.made_at = now(); NEW.code_expires_at = now() + interval '10 minutes';
  ELSE
    IF OLD.removed_at IS NOT NULL OR NEW.removed_by IS DISTINCT FROM eduos_ctx_user() THEN RAISE EXCEPTION 'invalid visitor tablet removal' USING ERRCODE = '23514'; END IF;
    NEW.removed_at = now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER school_visitor_tablets_guard BEFORE INSERT OR UPDATE ON school_visitor_tablets FOR EACH ROW EXECUTE FUNCTION eduos_visitor_tablet_guard();
ALTER TABLE school_visitor_tablets ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_visitor_tablets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_visitor_tablets
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY manager_only ON school_visitor_tablets AS RESTRICTIVE
  USING (eduos_is_table_owner() OR eduos_crew_manager(school_id)) WITH CHECK (eduos_is_table_owner() OR eduos_crew_manager(school_id));
SELECT eduos_close_to_chief_of_staff('school_visitor_tablets');

-- A visit is signed in by a named person or by a tablet, never neither. A tablet's visit waits for the desk to check the ID.
ALTER TABLE school_visits ALTER COLUMN signed_in_by DROP NOT NULL, ADD COLUMN tablet_id uuid, ADD COLUMN id_checked_by uuid REFERENCES users(id),
  ADD FOREIGN KEY (district_id, tablet_id) REFERENCES school_visitor_tablets(district_id, id),
  ADD CONSTRAINT school_visits_who_signed_in CHECK ((signed_in_by IS NULL) = (tablet_id IS NOT NULL)),
  DROP CONSTRAINT school_visits_id_type_check,
  ADD CONSTRAINT school_visits_id_type_check CHECK (id_type IN ('drivers_license','state_id','passport','military_id','work_id','other','none','unchecked')),
  ADD CONSTRAINT school_visits_unchecked CHECK (id_type <> 'unchecked' OR (tablet_id IS NOT NULL AND id_checked_by IS NULL));

-- 416's guard, plus the desk's ID check on a tablet visit: once, by the desk, with an optional host.
CREATE OR REPLACE FUNCTION eduos_visit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.signed_in_by IS DISTINCT FROM eduos_ctx_user() OR NEW.signed_out_by IS NOT NULL OR NEW.decided_by IS NOT NULL OR NEW.id_checked_by IS NOT NULL OR NOT eduos_visitor_desk(NEW.school_id) THEN
      RAISE EXCEPTION 'invalid visit' USING ERRCODE = '23514';
    END IF;
    IF eduos_visits_suspended(NEW.school_id) THEN RAISE EXCEPTION 'visits suspended' USING ERRCODE = '23514'; END IF;
    IF NEW.host_user_id IS NOT NULL AND NOT eduos_visitor_staff_member(NEW.school_id, NEW.host_user_id, true) THEN
      RAISE EXCEPTION 'visit host not found' USING ERRCODE = '23514';
    END IF;
    NEW.signed_in_at = now();
    NEW.service_date = eduos_school_today(NEW.school_id);
  ELSIF NEW.id_type IS DISTINCT FROM OLD.id_type OR NEW.host_user_id IS DISTINCT FROM OLD.host_user_id OR NEW.id_checked_by IS DISTINCT FROM OLD.id_checked_by THEN
    IF OLD.id_type <> 'unchecked' OR NEW.id_type = 'unchecked' OR NEW.id_checked_by IS DISTINCT FROM eduos_ctx_user() OR OLD.signed_out_at IS NOT NULL OR OLD.office_check = 'refused'
       OR NEW.signed_out_by IS NOT NULL OR NEW.office_check IS DISTINCT FROM OLD.office_check OR NEW.decided_by IS DISTINCT FROM OLD.decided_by OR NOT eduos_visitor_desk(NEW.school_id)
       OR (NEW.host_user_id IS NOT NULL AND NOT eduos_visitor_staff_member(NEW.school_id, NEW.host_user_id, true)) THEN
      RAISE EXCEPTION 'invalid ID check' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.office_check IS DISTINCT FROM OLD.office_check THEN
    IF OLD.office_check <> 'waiting' OR NEW.office_check NOT IN ('admitted','refused') OR OLD.signed_out_at IS NOT NULL OR NEW.signed_out_by IS NOT NULL
       OR NEW.decided_by IS DISTINCT FROM eduos_ctx_user() OR NOT eduos_visit_decider(NEW.school_id) OR (NEW.office_check = 'admitted' AND eduos_visits_suspended(NEW.school_id)) THEN
      RAISE EXCEPTION 'invalid visit decision' USING ERRCODE = '23514';
    END IF;
    NEW.decided_at = now();
  ELSE
    IF OLD.signed_out_at IS NOT NULL OR NEW.signed_out_by IS DISTINCT FROM eduos_ctx_user() OR NEW.decided_by IS DISTINCT FROM OLD.decided_by
       OR OLD.office_check = 'refused' OR NOT eduos_visitor_desk(NEW.school_id) THEN
      RAISE EXCEPTION 'invalid sign-out' USING ERRCODE = '23514';
    END IF;
    NEW.signed_out_at = now();
  END IF;
  RETURN NEW;
END $$;

-- 419's rule, plus: the ID is checked before its image is added.
CREATE OR REPLACE FUNCTION eduos_visit_takes_id_image(p_visit uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN v.id_type IN ('none','unchecked') THEN 'no_id_shown' WHEN v.id_image THEN 'already_added'
              WHEN v.signed_out_at IS NOT NULL AND v.service_date < eduos_school_today(v.school_id) THEN 'visit_over' ELSE 'ok' END
    FROM school_visits v WHERE v.id = p_visit AND v.district_id = eduos_ctx_district() AND eduos_visitor_desk(v.school_id)
$$;

-- 416's list of deciders, without its check on who is asking: for the definers here only, so it has no grant.
CREATE FUNCTION eduos_visit_decider_ids(p_district uuid, p_school uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT u.id FROM users u JOIN memberships m ON m.user_id = u.id
   WHERE u.status = 'active' AND m.status = 'active' AND m.district_id = p_district AND m.school_id = p_school
     AND (m.role IN ('principal','vice_principal','sro') OR (m.role = ANY(eduos_visitor_staff_roles()) AND EXISTS (
       SELECT 1 FROM school_visitor_staff v WHERE v.district_id = p_district AND v.school_id = p_school AND v.user_id = u.id AND v.duty = 'safety_contact' AND v.removed_at IS NULL)))
$$;
CREATE OR REPLACE FUNCTION eduos_visit_deciders(p_school uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT d FROM eduos_visit_decider_ids(eduos_ctx_district(), p_school) d WHERE eduos_visitor_desk(p_school)
$$;

-- The tablet's three steps. None needs a session; each needs an unguessable code or key, of which only the hash is kept.
CREATE FUNCTION eduos_visitor_tablet_pair(p_code_hash text, p_token_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE school_visitor_tablets SET token_hash = p_token_hash, paired_at = now(), code_hash = NULL
   WHERE code_hash = p_code_hash AND code_expires_at > now() AND removed_at IS NULL AND token_hash IS NULL;
  RETURN FOUND;
END $$;
CREATE FUNCTION eduos_visitor_tablet(p_token_hash text) RETURNS TABLE(id uuid, district_id uuid, school_id uuid, made_by uuid, school_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t school_visitor_tablets%ROWTYPE;
BEGIN
  SELECT * INTO t FROM school_visitor_tablets x WHERE x.token_hash = p_token_hash AND x.removed_at IS NULL;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM set_config('app.district_id', t.district_id::text, true); -- schools and districts are tenant-isolated, as for the ID-card kiosk (111)
  RETURN QUERY SELECT t.id, t.district_id, t.school_id, t.made_by, s.name FROM schools s JOIN districts d ON d.id = s.district_id AND d.status = 'active'
    WHERE s.id = t.school_id AND s.status = 'active';
END $$;
-- The server sets the district and school from eduos_visitor_tablet() first; this checks the key against them again.
CREATE FUNCTION eduos_visitor_tablet_sign_in(p_token_hash text, p_request uuid, p_name text, p_type text, p_reason text, p_place text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t school_visitor_tablets%ROWTYPE; v school_visits%ROWTYPE; again boolean := false;
BEGIN
  SELECT * INTO t FROM school_visitor_tablets WHERE token_hash = p_token_hash AND removed_at IS NULL AND district_id = eduos_ctx_district() AND school_id = eduos_ctx_school();
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF eduos_visits_suspended(t.school_id) THEN RETURN jsonb_build_object('outcome', 'suspended'); END IF;
  INSERT INTO school_visits(district_id, school_id, request_id, visitor_name, visitor_type, reason, destination, id_type, tablet_id, service_date)
    VALUES (t.district_id, t.school_id, p_request, btrim(p_name), p_type, p_reason, p_place, 'unchecked', t.id, eduos_school_today(t.school_id))
    ON CONFLICT (school_id, request_id) DO NOTHING RETURNING * INTO v;
  IF v.id IS NULL THEN
    again := true;
    SELECT * INTO v FROM school_visits WHERE school_id = t.school_id AND request_id = p_request AND tablet_id = t.id;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  RETURN jsonb_build_object('outcome', CASE v.office_check WHEN 'waiting' THEN 'waiting' ELSE 'signed_in' END, 'visitId', v.id, 'again', again, 'tell', CASE
    WHEN again THEN '[]'::jsonb
    WHEN v.office_check = 'waiting' OR EXISTS (SELECT 1 FROM school_visit_warnings w WHERE w.visit_id = v.id) THEN (SELECT coalesce(jsonb_agg(d), '[]') FROM eduos_visit_decider_ids(t.district_id, t.school_id) d)
    ELSE '[]'::jsonb END);
END $$;
REVOKE ALL ON FUNCTION eduos_visitor_tablet_guard(), eduos_visit_decider_ids(uuid, uuid), eduos_visitor_tablet_pair(text, text), eduos_visitor_tablet(text),
  eduos_visitor_tablet_sign_in(text, uuid, text, text, text, text) FROM PUBLIC;
