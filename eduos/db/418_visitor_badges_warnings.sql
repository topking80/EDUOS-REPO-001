-- VISIT-01 slice 4: badges, and two warnings to the people who decide on a visitor (416).
--   Badges: each school's principal picks none, a printed badge or a numbered sticker. With either, a visit gets the
--   day's next number.
--   Volunteers: the desk sees whether a volunteer's certification (259) is current; an expired one warns the deciders.
--   Custody: only where the district or the school turns it on (202, off by default), a visitor whose name is close to
--   a guardian under a restriction in force at this school warns the deciders. The desk is never told, and nothing
--   here returns the order, the student or the guardian: only that this visit has a warning.
-- A warning never holds or refuses anyone.

CREATE TABLE school_visitor_settings (
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  badge text NOT NULL DEFAULT 'none' CHECK (badge IN ('none','printed','sticker')),
  set_by uuid NOT NULL REFERENCES users(id),
  set_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (district_id, school_id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
ALTER TABLE school_visitor_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_visitor_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_visitor_settings
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY desk_read ON school_visitor_settings AS RESTRICTIVE FOR SELECT USING (eduos_is_table_owner() OR eduos_visitor_desk(school_id));
CREATE POLICY manager_insert ON school_visitor_settings AS RESTRICTIVE FOR INSERT WITH CHECK (eduos_is_table_owner() OR (eduos_crew_manager(school_id) AND set_by = eduos_ctx_user()));
CREATE POLICY manager_update ON school_visitor_settings AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_crew_manager(school_id)) WITH CHECK (eduos_is_table_owner() OR (eduos_crew_manager(school_id) AND set_by = eduos_ctx_user()));
SELECT eduos_close_to_chief_of_staff('school_visitor_settings');

ALTER TABLE school_visits ADD COLUMN badge_number integer CHECK (badge_number > 0),
  ADD COLUMN volunteer_check text CHECK (volunteer_check IN ('current','expired','not_found'));

-- The custody reach, beside 202's two: the district's choice is the minimum and a school can only add it.
-- Null means never chosen, which reads as off.
ALTER TABLE custody_scope_settings ADD COLUMN visitor_desk boolean, ADD CONSTRAINT custody_scope_visitor_school CHECK (school_id IS NULL OR visitor_desk IS NOT FALSE);
CREATE OR REPLACE FUNCTION eduos_custody_scope(p_school uuid, p_what text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce((SELECT CASE p_what WHEN 'parent_app' THEN c.parent_app WHEN 'safety_alerts' THEN c.safety_alerts WHEN 'visitor_desk' THEN c.visitor_desk END
                     FROM custody_scope_settings c WHERE c.district_id = eduos_ctx_district() AND c.school_id IS NULL), false)
      OR coalesce((SELECT CASE p_what WHEN 'parent_app' THEN c.parent_app WHEN 'safety_alerts' THEN c.safety_alerts WHEN 'visitor_desk' THEN c.visitor_desk END
                     FROM custody_scope_settings c WHERE c.district_id = eduos_ctx_district() AND c.school_id = p_school), false)
$$;
DROP FUNCTION eduos_custody_scope_settings();
CREATE FUNCTION eduos_custody_scope_settings()
RETURNS TABLE(level text, school_id uuid, parent_app boolean, safety_alerts boolean, updated_at timestamptz, updated_by_name text, visitor_desk boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN c.school_id IS NULL THEN 'district' ELSE 'school' END, c.school_id, c.parent_app, c.safety_alerts, c.updated_at, u.display_name, c.visitor_desk
    FROM custody_scope_settings c JOIN users u ON u.id = c.updated_by
   WHERE c.district_id = eduos_ctx_district() AND coalesce(eduos_ctx_role(), '') IN ('superintendent', 'principal')
     AND (c.school_id IS NULL OR (eduos_ctx_role() = 'principal' AND c.school_id = eduos_ctx_school())
          OR (eduos_ctx_role() = 'superintendent'))
$$;
-- Called right after eduos_save_custody_scope() (202), which checks who may save at this level and writes the row.
-- An app that doesn't know this choice leaves it alone.
CREATE FUNCTION eduos_save_custody_visitor_desk(p_school uuid, p_on boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT coalesce(eduos_ctx_role() = 'superintendent' OR (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school()), false) THEN
    RAISE EXCEPTION 'school_leaders_only' USING ERRCODE = '42501';
  ELSIF p_school IS NOT NULL AND p_on IS FALSE THEN
    RAISE EXCEPTION 'schools_can_only_add' USING ERRCODE = 'P0001';
  END IF;
  UPDATE custody_scope_settings SET visitor_desk = p_on, updated_by = eduos_ctx_user(), updated_at = now()
   WHERE district_id = eduos_ctx_district() AND school_id IS NOT DISTINCT FROM p_school;
END $$;

-- What a visit was flagged for. Read only through the two functions below; deleted with the visit.
CREATE TABLE school_visit_warnings (
  district_id uuid NOT NULL REFERENCES districts(id),
  visit_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('volunteer_expired','custody')),
  PRIMARY KEY (visit_id, kind),
  FOREIGN KEY (district_id, visit_id) REFERENCES school_visits(district_id, id) ON DELETE CASCADE
);
ALTER TABLE school_visit_warnings ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_visit_warnings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_visit_warnings
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY owner_only ON school_visit_warnings AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
SELECT eduos_close_to_chief_of_staff('school_visit_warnings');

-- 416's check, plus the badge number, the volunteer's certification and the two warnings.
CREATE OR REPLACE FUNCTION eduos_visit_name_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE today date := eduos_school_today(NEW.school_id);
BEGIN
  IF TG_WHEN = 'BEFORE' THEN
    NEW.office_check := CASE WHEN EXISTS (SELECT 1 FROM eduos_no_entry_matches(NEW.district_id, NEW.school_id, NEW.visitor_name)) THEN 'waiting' ELSE 'clear' END;
    -- Someone with the same name and a current certification counts as current.
    NEW.volunteer_check := CASE WHEN NEW.visitor_type = 'volunteer' THEN (
      SELECT CASE WHEN bool_or(c.expires_on >= today) THEN 'current' WHEN count(*) > 0 THEN 'expired' ELSE 'not_found' END
        FROM volunteer_certifications c JOIN users u ON u.id = c.user_id
       WHERE c.district_id = NEW.district_id AND c.school_id = NEW.school_id AND c.ended_at IS NULL AND eduos_names_alike(u.display_name, NEW.visitor_name)) END;
    NEW.badge_number := NULL;
    IF EXISTS (SELECT 1 FROM school_visitor_settings s WHERE s.district_id = NEW.district_id AND s.school_id = NEW.school_id AND s.badge <> 'none') THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('visitor-badge:' || NEW.school_id, 0)); -- two desks never give out one number
      NEW.badge_number := 1 + coalesce((SELECT max(v.badge_number) FROM school_visits v WHERE v.district_id = NEW.district_id AND v.school_id = NEW.school_id AND v.service_date = today), 0);
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.office_check = 'waiting' THEN
    INSERT INTO school_visit_matches(district_id, visit_id, entry_id) SELECT NEW.district_id, NEW.id, e FROM eduos_no_entry_matches(NEW.district_id, NEW.school_id, NEW.visitor_name) e;
  END IF;
  IF NEW.volunteer_check = 'expired' THEN
    INSERT INTO school_visit_warnings(district_id, visit_id, kind) VALUES (NEW.district_id, NEW.id, 'volunteer_expired');
  END IF;
  IF eduos_custody_scope(NEW.school_id, 'visitor_desk') AND EXISTS (
    SELECT 1 FROM student_custody_restrictions r JOIN students st ON st.id = r.student_id AND st.school_id = NEW.school_id JOIN users u ON u.id = r.restricted_user_id
     WHERE r.district_id = NEW.district_id AND r.lifted_at IS NULL AND eduos_custody_in_force(r.school_id, r.ends_on) AND eduos_names_alike(u.display_name, NEW.visitor_name)) THEN
    INSERT INTO school_visit_warnings(district_id, visit_id, kind) VALUES (NEW.district_id, NEW.id, 'custody');
  END IF;
  RETURN NEW;
END $$;

-- For the deciders: today's visits with a warning, and any still signed in.
CREATE FUNCTION eduos_visit_warnings() RETURNS TABLE(id uuid, visitor_name text, visitor_type text, reason text, signed_in_at timestamptz, signed_out_at timestamptz, kinds text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT v.id, v.visitor_name, v.visitor_type, v.reason, v.signed_in_at, v.signed_out_at, array_agg(w.kind ORDER BY w.kind)
    FROM school_visits v JOIN school_visit_warnings w ON w.visit_id = v.id
   WHERE v.district_id = eduos_ctx_district() AND v.school_id = eduos_ctx_school() AND eduos_visit_decider(v.school_id) AND v.office_check <> 'refused'
     AND (v.signed_out_at IS NULL OR v.service_date = eduos_school_today(v.school_id))
   GROUP BY v.id ORDER BY v.signed_in_at DESC, v.id LIMIT 200
$$;
-- Who the server tells about a new visit with a warning: ids only, and none when it has no warning.
CREATE FUNCTION eduos_visit_warned(p_visit uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT d FROM school_visits v, eduos_visit_deciders(v.school_id) d
   WHERE v.id = p_visit AND v.district_id = eduos_ctx_district() AND EXISTS (SELECT 1 FROM school_visit_warnings w WHERE w.visit_id = v.id)
$$;
REVOKE ALL ON FUNCTION eduos_custody_scope_settings(), eduos_save_custody_visitor_desk(uuid, boolean), eduos_visit_warnings(), eduos_visit_warned(uuid) FROM PUBLIC;
