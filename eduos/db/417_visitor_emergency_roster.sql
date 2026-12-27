-- VISIT-01 slice 3: the visitor roster during an emergency or a drill. While an incident is live at a school, its
-- roster readers see each visitor once and mark them accounted for, not found or already gone. The principal
-- chooses the readers: until they name one, the school officer and the visitor desk are. The superintendent
-- reads and never marks. After the all clear only the school's leaders and the superintendent read it, for the
-- debrief. Marks are only ever added, as roll call entries are; the latest one counts.

ALTER TABLE school_visitor_staff DROP CONSTRAINT school_visitor_staff_duty_check,
  ADD CONSTRAINT school_visitor_staff_duty_check CHECK (duty IN ('desk','safety_contact','roster'));

-- Works only for the caller's own school. A named reader who has left the school doesn't switch the default off.
CREATE FUNCTION eduos_visitor_roster_reader(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_crew_manager(p_school) OR eduos_visitor_duty(p_school, 'roster') OR (
    (eduos_visitor_duty(p_school, 'desk') OR eduos_no_entry_keeper(p_school)) AND NOT EXISTS (
      SELECT 1 FROM school_visitor_staff v JOIN users u ON u.id = v.user_id AND u.status = 'active'
        JOIN memberships m ON m.user_id = v.user_id AND m.district_id = v.district_id AND m.school_id = v.school_id AND m.status = 'active' AND m.role = ANY(eduos_visitor_staff_roles())
       WHERE v.district_id = eduos_ctx_district() AND v.school_id = p_school AND v.duty = 'roster' AND v.removed_at IS NULL))
$$;

-- What the caller may do with one incident's roster: 'mark', 'read', 'over' (a reader, after the all clear) or null.
CREATE FUNCTION eduos_visitor_roster_access(p_incident uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
      WHEN eduos_ctx_role() = 'superintendent' AND eduos_ctx_membership_role() = 'superintendent' THEN 'read'
      WHEN NOT eduos_visitor_roster_reader(i.school_id) THEN NULL
      WHEN i.status IN ('active','reunification') THEN 'mark'
      WHEN eduos_crew_manager(i.school_id) THEN 'read'
      ELSE 'over' END
    FROM safety_incidents i WHERE i.id = p_incident AND i.district_id = eduos_ctx_district() AND i.status IN ('active','reunification','closed')
$$;

CREATE TABLE school_visit_marks (
  n bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, -- the order they were made in
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  incident_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('accounted','not_found','left_before')),
  marked_by uuid NOT NULL REFERENCES users(id),
  marked_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, incident_id) REFERENCES safety_incidents(district_id, id) ON DELETE CASCADE,
  FOREIGN KEY (district_id, visit_id) REFERENCES school_visits(district_id, id) ON DELETE CASCADE
);
CREATE INDEX school_visit_marks_latest ON school_visit_marks (incident_id, visit_id, n DESC);
CREATE INDEX school_visit_marks_visit ON school_visit_marks (visit_id);

-- Everyone in the building when the incident was live: signed in, or still waiting at the office. Someone signed
-- out after it started stays on the roster, so nobody drops off it unexplained. Never why a visitor waits.
CREATE FUNCTION eduos_visitor_roster(p_incident uuid) RETURNS TABLE(id uuid, visitor_name text, visitor_type text, destination text, host_name text, waiting boolean,
  signed_in_at timestamptz, signed_out_at timestamptz, earlier_day boolean, mark text, marked_by text, marked_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT v.id, v.visitor_name, v.visitor_type, v.destination, h.display_name, v.office_check = 'waiting', v.signed_in_at, v.signed_out_at,
         v.service_date < (i.initiated_at AT TIME ZONE eduos_zone_or_utc(s.timezone))::date, k.status, b.display_name, k.marked_at
    FROM safety_incidents i JOIN schools s ON s.id = i.school_id
    JOIN school_visits v ON v.district_id = i.district_id AND v.school_id = i.school_id AND v.office_check <> 'refused'
     AND v.signed_in_at <= coalesce(i.closed_at, now()) AND (v.signed_out_at IS NULL OR v.signed_out_at >= i.initiated_at)
    LEFT JOIN users h ON h.id = v.host_user_id
    LEFT JOIN LATERAL (SELECT m.status, m.marked_by, m.marked_at FROM school_visit_marks m WHERE m.incident_id = i.id AND m.visit_id = v.id ORDER BY m.n DESC LIMIT 1) k ON true
    LEFT JOIN users b ON b.id = k.marked_by
   WHERE i.id = p_incident AND eduos_visitor_roster_access(p_incident) IN ('mark','read')
   ORDER BY v.visitor_name, v.id
$$;

CREATE FUNCTION eduos_visit_mark_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() THEN RETURN NEW; END IF;
  IF NEW.marked_by IS DISTINCT FROM eduos_ctx_user() OR eduos_visitor_roster_access(NEW.incident_id) IS DISTINCT FROM 'mark'
     OR NOT EXISTS (SELECT 1 FROM eduos_visitor_roster(NEW.incident_id) r WHERE r.id = NEW.visit_id) THEN
    RAISE EXCEPTION 'visitor not on this roster' USING ERRCODE = '23514';
  END IF;
  NEW.marked_at = now();
  RETURN NEW;
END $$;
CREATE TRIGGER school_visit_marks_guard BEFORE INSERT ON school_visit_marks FOR EACH ROW EXECUTE FUNCTION eduos_visit_mark_guard();

ALTER TABLE school_visit_marks ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_visit_marks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_visit_marks
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY reader_only ON school_visit_marks AS RESTRICTIVE
  USING (eduos_is_table_owner() OR eduos_visitor_roster_reader(school_id))
  WITH CHECK (eduos_is_table_owner() OR eduos_visitor_roster_reader(school_id));
SELECT eduos_close_to_chief_of_staff('school_visit_marks');

REVOKE ALL ON FUNCTION eduos_visitor_roster_reader(uuid), eduos_visitor_roster_access(uuid), eduos_visitor_roster(uuid), eduos_visit_mark_guard() FROM PUBLIC;
