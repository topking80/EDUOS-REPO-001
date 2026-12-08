-- SAFE-08, slice 2: lapse a check after any stored emergency-contact source
-- changes. Health Office contacts (db/194 and db/205) are derived from active
-- parent/guardian student_user_links (including guardian enrollment, account
-- linking, guardian-link changes, and learner deletion), linked users.display_name,
-- verified user_preferences phone fields, any pickup_adults row (requests,
-- approvals and revocations, conservatively; including
-- pickup routes, guardian approval, DECN import, and learner deletion),
-- pickup_restrictions, and student_custody_restrictions (including custody
-- creation/lift and its existing pickup-review trigger). These source-table
-- triggers cover direct SQL and every API/import function that writes them.
-- Health Office has no separately stored emergency-contact rows. Check rows
-- remain append-only and contain no contact data. The marker stores timestamps
-- only; its initial NULL value preserves prior checks until a source changes.

CREATE TABLE emergency_contact_change_markers (
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  student_id uuid PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
  contacts_changed_at timestamptz,
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id) ON DELETE CASCADE
);
-- The trigger definer needs a cross-district link lookup after a guardian name
-- changes; the runtime role remains behind the existing restrictive link policy.
CREATE POLICY contact_lapse_owner_link_lookup ON student_user_links
  FOR SELECT USING (eduos_is_table_owner());
INSERT INTO emergency_contact_change_markers(district_id, school_id, student_id)
  SELECT district_id, school_id, id FROM students;

ALTER TABLE emergency_contact_change_markers ENABLE ROW LEVEL SECURITY;
ALTER TABLE emergency_contact_change_markers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON emergency_contact_change_markers
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY contact_change_marker_read ON emergency_contact_change_markers AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_safety_lead(school_id) OR eduos_pickup_family(student_id));
CREATE POLICY contact_change_marker_insert ON emergency_contact_change_markers AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner());
CREATE POLICY contact_change_marker_update ON emergency_contact_change_markers AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
CREATE POLICY contact_change_marker_delete ON emergency_contact_change_markers AS RESTRICTIVE FOR DELETE
  USING (eduos_is_table_owner());

-- Custody rows are intentionally invisible to families under their table RLS.
-- This definer returns only the effective timestamp, and only for a caller who
-- can already read this student's contact-check status.
CREATE FUNCTION eduos_emergency_contact_effective_change(p_student uuid, p_district uuid)
RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $eff$
  SELECT GREATEST(m.contacts_changed_at, (
    SELECT max((r.ends_on + 1)::timestamp AT TIME ZONE current_setting('TimeZone'))
      FROM student_custody_restrictions r
     WHERE r.student_id=m.student_id AND r.district_id=m.district_id
       AND r.lifted_at IS NULL AND r.ends_on < current_date
  ))
    FROM emergency_contact_change_markers m
    WHERE m.student_id=p_student AND m.district_id=p_district
      AND p_district=eduos_ctx_district()
      AND (eduos_safety_lead(m.school_id) OR eduos_pickup_family(m.student_id))
$eff$;
REVOKE ALL ON FUNCTION eduos_emergency_contact_effective_change(uuid, uuid) FROM PUBLIC;

DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('emergency_contact_change_markers');
  END IF;
END $$;

CREATE FUNCTION eduos_emergency_contact_touch_marker(p_student uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  -- Every student gets a marker on insert. Student deletion cascades to the marker;
  -- a late child-row trigger during the same purge is therefore harmless.
  UPDATE emergency_contact_change_markers SET contacts_changed_at=clock_timestamp() WHERE student_id=p_student;
END $$;
REVOKE ALL ON FUNCTION eduos_emergency_contact_touch_marker(uuid) FROM PUBLIC;

CREATE FUNCTION eduos_emergency_contact_check_time_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM 1 FROM emergency_contact_change_markers
    WHERE student_id=NEW.student_id AND district_id=NEW.district_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'contact_marker_missing' USING ERRCODE='23514'; END IF;
  NEW.checked_at := clock_timestamp();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_emergency_contact_check_time_guard() FROM PUBLIC;
CREATE TRIGGER emergency_contact_check_time_guard BEFORE INSERT ON emergency_contact_checks
  FOR EACH ROW EXECUTE FUNCTION eduos_emergency_contact_check_time_guard();

CREATE FUNCTION eduos_emergency_contact_mark_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  sid uuid;
  uid uuid;
  d uuid;
  link_row record;
BEGIN
  IF TG_TABLE_NAME = 'students' THEN
    INSERT INTO emergency_contact_change_markers(district_id, school_id, student_id)
      VALUES (NEW.district_id, NEW.school_id, NEW.id);
    RETURN NEW;
  ELSIF TG_TABLE_NAME = 'student_user_links' THEN
    IF TG_OP <> 'INSERT' AND OLD.relationship IN ('parent','guardian') THEN
      sid := OLD.student_id;
      PERFORM eduos_emergency_contact_touch_marker(sid);
    END IF;
    IF TG_OP <> 'DELETE' AND NEW.relationship IN ('parent','guardian')
       AND (TG_OP <> 'UPDATE' OR (NEW.student_id,NEW.user_id,NEW.relationship,NEW.status)
            IS DISTINCT FROM (OLD.student_id,OLD.user_id,OLD.relationship,OLD.status)) THEN
      PERFORM eduos_emergency_contact_touch_marker(NEW.student_id);
    END IF;
  ELSIF TG_TABLE_NAME IN ('pickup_adults','pickup_restrictions','student_custody_restrictions') THEN
    IF TG_OP <> 'INSERT' THEN
      PERFORM eduos_emergency_contact_touch_marker(OLD.student_id);
    END IF;
    IF TG_OP <> 'DELETE' AND (TG_OP <> 'UPDATE' OR to_jsonb(NEW) - 'id' IS DISTINCT FROM to_jsonb(OLD) - 'id') THEN
      PERFORM eduos_emergency_contact_touch_marker(NEW.student_id);
    END IF;
  ELSIF TG_TABLE_NAME = 'users' THEN
    uid := CASE WHEN TG_OP='DELETE' THEN OLD.id ELSE NEW.id END;
    FOR link_row IN SELECT DISTINCT student_id FROM student_user_links WHERE user_id=uid AND relationship IN ('parent','guardian') LOOP
      PERFORM eduos_emergency_contact_touch_marker(link_row.student_id);
    END LOOP;
  ELSIF TG_TABLE_NAME = 'user_preferences' THEN
    uid := CASE WHEN TG_OP='DELETE' THEN OLD.user_id ELSE NEW.user_id END;
    d := CASE WHEN TG_OP='DELETE' THEN OLD.district_id ELSE NEW.district_id END;
    FOR link_row IN SELECT DISTINCT student_id FROM student_user_links WHERE user_id=uid AND district_id=d AND relationship IN ('parent','guardian') LOOP
      PERFORM eduos_emergency_contact_touch_marker(link_row.student_id);
    END LOOP;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_emergency_contact_mark_changed() FROM PUBLIC;

CREATE TRIGGER emergency_contact_marker_student AFTER INSERT ON students
  FOR EACH ROW EXECUTE FUNCTION eduos_emergency_contact_mark_changed();
CREATE TRIGGER emergency_contact_marker_guardian_link AFTER INSERT OR UPDATE OR DELETE ON student_user_links
  FOR EACH ROW EXECUTE FUNCTION eduos_emergency_contact_mark_changed();
CREATE TRIGGER emergency_contact_marker_pickup_adult AFTER INSERT OR UPDATE OR DELETE ON pickup_adults
  FOR EACH ROW EXECUTE FUNCTION eduos_emergency_contact_mark_changed();
CREATE TRIGGER emergency_contact_marker_pickup_restriction AFTER INSERT OR UPDATE OR DELETE ON pickup_restrictions
  FOR EACH ROW EXECUTE FUNCTION eduos_emergency_contact_mark_changed();
CREATE TRIGGER emergency_contact_marker_custody AFTER INSERT OR UPDATE OR DELETE ON student_custody_restrictions
  FOR EACH ROW EXECUTE FUNCTION eduos_emergency_contact_mark_changed();
CREATE TRIGGER emergency_contact_marker_user AFTER UPDATE OF display_name ON users
  FOR EACH ROW WHEN (OLD.display_name IS DISTINCT FROM NEW.display_name)
  EXECUTE FUNCTION eduos_emergency_contact_mark_changed();
CREATE TRIGGER emergency_contact_marker_phone_insert AFTER INSERT ON user_preferences
  FOR EACH ROW WHEN (NEW.phone_e164 IS NOT NULL OR NEW.phone_verified_at IS NOT NULL)
  EXECUTE FUNCTION eduos_emergency_contact_mark_changed();
CREATE TRIGGER emergency_contact_marker_phone_update AFTER UPDATE OF phone_e164, phone_verified_at ON user_preferences
  FOR EACH ROW WHEN (OLD.phone_e164 IS DISTINCT FROM NEW.phone_e164 OR OLD.phone_verified_at IS DISTINCT FROM NEW.phone_verified_at)
  EXECUTE FUNCTION eduos_emergency_contact_mark_changed();
CREATE TRIGGER emergency_contact_marker_phone_delete AFTER DELETE ON user_preferences
  FOR EACH ROW WHEN (OLD.phone_e164 IS NOT NULL OR OLD.phone_verified_at IS NOT NULL)
  EXECUTE FUNCTION eduos_emergency_contact_mark_changed();
