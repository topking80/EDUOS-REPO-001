-- VISIT-01 slice 1 (docs/VISIT-01-FRONT-OFFICE-VISITORS-REQUIREMENTS.md): the front-office visitor desk.
-- A principal or vice principal names the staff who work it (as with the dismissal crew, 227); being
-- named, not the role, opens it, at their own school only. The desk signs each visitor in and out.
-- No visit starts while a lockdown or a lockdown drill is live. Every choice about a visit comes from
-- a fixed list, so no student's name or reason can be typed. Nobody edits or deletes a visit; the
-- nightly job deletes it after 60 days unless a real emergency at that school was on the same day.

CREATE FUNCTION eduos_visitor_staff_roles() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY['teacher','sro','librarian','counselor','nurse','maintenance','lunch_staff','coach','school_secretary','driver']
$$;

CREATE TABLE school_visitor_staff (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  named_by uuid NOT NULL REFERENCES users(id),
  named_at timestamptz NOT NULL DEFAULT now(),
  removed_by uuid REFERENCES users(id),
  removed_at timestamptz,
  CHECK ((removed_at IS NULL) = (removed_by IS NULL)),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
CREATE UNIQUE INDEX school_visitor_staff_active ON school_visitor_staff (district_id, school_id, user_id) WHERE removed_at IS NULL;

-- Who works the desk: the school's principal and vice principal, and each active staff member they named.
CREATE FUNCTION eduos_visitor_desk(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_crew_manager(p_school) OR (eduos_ctx_role() = ANY(eduos_visitor_staff_roles()) AND p_school = eduos_ctx_school() AND EXISTS (
    SELECT 1 FROM users u
    JOIN memberships m ON m.user_id = u.id
    JOIN school_visitor_staff v ON v.user_id = u.id AND v.district_id = m.district_id AND v.school_id = m.school_id AND v.removed_at IS NULL
    WHERE u.id = eduos_ctx_user() AND u.status = 'active' AND m.district_id = eduos_ctx_district() AND m.school_id = p_school
      AND m.status = 'active' AND m.role = eduos_ctx_role() AND m.role = eduos_ctx_membership_role()))
$$;
REVOKE ALL ON FUNCTION eduos_visitor_desk(uuid) FROM PUBLIC;

-- An active staff member of this school: who may be named (staff roles) and who may host a visitor (leaders too).
CREATE FUNCTION eduos_visitor_staff_member(p_school uuid, p_user uuid, p_leaders boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_visitor_desk(p_school) AND EXISTS (
    SELECT 1 FROM users u JOIN memberships m ON m.user_id = u.id
    WHERE u.id = p_user AND u.status = 'active' AND m.district_id = eduos_ctx_district() AND m.school_id = p_school AND m.status = 'active'
      AND (m.role = ANY(eduos_visitor_staff_roles()) OR (p_leaders AND m.role IN ('principal','vice_principal'))))
$$;
REVOKE ALL ON FUNCTION eduos_visitor_staff_member(uuid, uuid, boolean) FROM PUBLIC;

-- The desk finds a host by name: id and name only, at least two characters, 25 at most.
CREATE FUNCTION eduos_visitor_hosts(p_q text) RETURNS TABLE(user_id uuid, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.id, u.display_name FROM users u
   WHERE length(btrim(p_q)) >= 2 AND eduos_visitor_staff_member(eduos_ctx_school(), u.id, true)
     AND u.display_name ILIKE '%' || replace(replace(replace(btrim(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%'
   ORDER BY u.display_name, u.id LIMIT 25
$$;
REVOKE ALL ON FUNCTION eduos_visitor_hosts(text) FROM PUBLIC;

-- True while a lockdown, or a lockdown drill, is live at the caller's own school.
CREATE FUNCTION eduos_visits_suspended(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM safety_incidents WHERE district_id = eduos_ctx_district() AND school_id = p_school AND p_school = eduos_ctx_school()
    AND kind = 'lockdown' AND status IN ('active','reunification'))
$$;
REVOKE ALL ON FUNCTION eduos_visits_suspended(uuid) FROM PUBLIC;

CREATE TABLE school_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  request_id uuid NOT NULL, -- made by the desk's screen, so a double click is one visit
  visitor_name text NOT NULL CHECK (length(btrim(visitor_name)) BETWEEN 2 AND 120),
  visitor_type text NOT NULL CHECK (visitor_type IN ('parent_guardian','contractor','volunteer','guest_speaker','delivery','other')),
  reason text NOT NULL CHECK (reason IN ('meeting','drop_off','delivery','repair','volunteering','classroom_visit','event','other')),
  host_user_id uuid REFERENCES users(id),
  destination text CHECK (destination IN ('front_office','health_office','counseling','cafeteria','library','gym','classroom','facilities','other')),
  id_type text NOT NULL CHECK (id_type IN ('drivers_license','state_id','passport','military_id','work_id','other','none')),
  signed_in_by uuid NOT NULL REFERENCES users(id),
  signed_in_at timestamptz NOT NULL DEFAULT now(),
  service_date date NOT NULL,
  signed_out_by uuid REFERENCES users(id),
  signed_out_at timestamptz,
  CHECK (host_user_id IS NOT NULL OR destination IS NOT NULL),
  CHECK ((signed_out_at IS NULL) = (signed_out_by IS NULL)),
  UNIQUE (district_id, id),
  UNIQUE (school_id, request_id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
CREATE INDEX school_visits_day ON school_visits (district_id, school_id, service_date);
CREATE INDEX school_visits_on_site ON school_visits (district_id, school_id) WHERE signed_out_at IS NULL;

CREATE FUNCTION eduos_visitor_staff_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.named_by IS DISTINCT FROM eduos_ctx_user() OR NEW.removed_by IS NOT NULL OR NOT eduos_visitor_staff_member(NEW.school_id, NEW.user_id, false) THEN
      RAISE EXCEPTION 'visitor desk staff not eligible' USING ERRCODE = '23514';
    END IF;
    NEW.named_at = now();
  ELSE
    IF OLD.removed_at IS NOT NULL OR NEW.removed_by IS DISTINCT FROM eduos_ctx_user() THEN
      RAISE EXCEPTION 'invalid visitor desk removal' USING ERRCODE = '23514';
    END IF;
    NEW.removed_at = now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER school_visitor_staff_guard BEFORE INSERT OR UPDATE ON school_visitor_staff FOR EACH ROW EXECUTE FUNCTION eduos_visitor_staff_guard();

CREATE FUNCTION eduos_visit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.signed_in_by IS DISTINCT FROM eduos_ctx_user() OR NEW.signed_out_by IS NOT NULL THEN
      RAISE EXCEPTION 'invalid visit' USING ERRCODE = '23514';
    END IF;
    IF eduos_visits_suspended(NEW.school_id) THEN RAISE EXCEPTION 'visits suspended' USING ERRCODE = '23514'; END IF;
    IF NEW.host_user_id IS NOT NULL AND NOT eduos_visitor_staff_member(NEW.school_id, NEW.host_user_id, true) THEN
      RAISE EXCEPTION 'visit host not found' USING ERRCODE = '23514';
    END IF;
    NEW.signed_in_at = now();
    NEW.service_date = eduos_school_today(NEW.school_id);
  ELSE
    IF OLD.signed_out_at IS NOT NULL OR NEW.signed_out_by IS DISTINCT FROM eduos_ctx_user() THEN
      RAISE EXCEPTION 'invalid sign-out' USING ERRCODE = '23514';
    END IF;
    NEW.signed_out_at = now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER school_visits_guard BEFORE INSERT OR UPDATE ON school_visits FOR EACH ROW EXECUTE FUNCTION eduos_visit_guard();

ALTER TABLE school_visitor_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_visitor_staff FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_visitor_staff
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY manager_only ON school_visitor_staff AS RESTRICTIVE
  USING (eduos_is_table_owner() OR eduos_crew_manager(school_id))
  WITH CHECK (eduos_is_table_owner() OR eduos_crew_manager(school_id));

ALTER TABLE school_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_visits FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_visits
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY desk_only ON school_visits AS RESTRICTIVE
  USING (eduos_is_table_owner() OR eduos_visitor_desk(school_id))
  WITH CHECK (eduos_is_table_owner() OR eduos_visitor_desk(school_id));

SELECT eduos_close_to_chief_of_staff('school_visitor_staff');
SELECT eduos_close_to_chief_of_staff('school_visits');

-- Runs in src/retention.js after the safety records' own purge, so an emergency day's visits last as
-- long as its incident does. A district legal hold stops the whole job.
CREATE FUNCTION eduos_retention_feature_visits(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := nullif(current_setting('app.district_id', true), '')::uuid; n int;
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'app.district_id is required'; END IF;
  DELETE FROM school_visits v USING schools s
   WHERE v.district_id = d AND s.id = v.school_id AND v.signed_in_at < now() - interval '60 days'
     AND NOT EXISTS (SELECT 1 FROM safety_incidents i WHERE i.district_id = d AND i.school_id = v.school_id AND NOT i.is_drill AND i.confirmed_at IS NOT NULL
       AND v.service_date BETWEEN (i.confirmed_at AT TIME ZONE eduos_zone_or_utc(s.timezone))::date
                              AND (coalesce(i.closed_at, now()) AT TIME ZONE eduos_zone_or_utc(s.timezone))::date);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('school_visits', n);
END $$;
REVOKE ALL ON FUNCTION eduos_visitor_staff_roles(), eduos_visitor_staff_guard(), eduos_visit_guard(), eduos_retention_feature_visits(jsonb) FROM PUBLIC;

-- The host's "Your visitor has arrived" (kind 'visitor'), as 381 added 'support'.
DO $$
DECLARE def text; kinds text[];
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
   WHERE conrelid = 'notification_outbox'::regclass AND conname = 'notification_outbox_kind_check';
  kinds := ARRAY(SELECT DISTINCT (regexp_matches(def, '[''{,]([a-z0-9_]+)(?=[''},])', 'g'))[1]);
  IF NOT 'visitor' = ANY(kinds) THEN
    kinds := kinds || 'visitor'::text;
    ALTER TABLE notification_outbox DROP CONSTRAINT notification_outbox_kind_check;
    EXECUTE format('ALTER TABLE notification_outbox ADD CONSTRAINT notification_outbox_kind_check CHECK (kind = ANY(%L::text[]))', kinds);
  END IF;
END $$;
