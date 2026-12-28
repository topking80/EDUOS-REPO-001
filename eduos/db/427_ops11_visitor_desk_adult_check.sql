-- OPS-11 (backlog 2.11 part a, owner 28 December: "Flag at the desk only"): the visitor desk reads
-- "Needs ID check" for a volunteer whose live, unexpired certification has no checked-adult mark (db/426).
-- Only the desk sees it: no warning goes to the deciders, and the volunteer's activities and rosters keep working.
ALTER TABLE school_visits DROP CONSTRAINT school_visits_volunteer_check_check,
  ADD CONSTRAINT school_visits_volunteer_check_check CHECK (volunteer_check IN ('current','needs_id_check','expired','not_found'));

-- 422's check; only the volunteer's answer changes.
CREATE OR REPLACE FUNCTION eduos_visit_name_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE today date := eduos_school_today(NEW.school_id);
BEGIN
  IF TG_WHEN = 'BEFORE' THEN
    NEW.office_check := CASE WHEN EXISTS (SELECT 1 FROM eduos_no_entry_matches(NEW.district_id, NEW.school_id, NEW.visitor_name))
      OR EXISTS (SELECT 1 FROM eduos_offender_matches(NEW.district_id, NEW.visitor_name)) THEN 'waiting' ELSE 'clear' END;
    -- Someone with the same name and a current, checked certification counts as current.
    NEW.volunteer_check := CASE WHEN NEW.visitor_type = 'volunteer' THEN (
      SELECT CASE WHEN bool_or(c.expires_on >= today AND c.adult_id_seen) THEN 'current' WHEN bool_or(c.expires_on >= today) THEN 'needs_id_check'
                  WHEN count(*) > 0 THEN 'expired' ELSE 'not_found' END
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
    INSERT INTO school_visit_state_matches(district_id, visit_id, state_code, person_name, birth_year)
      SELECT NEW.district_id, NEW.id, m.state_code, m.person_name, m.birth_year FROM eduos_offender_matches(NEW.district_id, NEW.visitor_name) m;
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
