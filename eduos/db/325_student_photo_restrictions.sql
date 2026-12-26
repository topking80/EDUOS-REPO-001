-- PHOTO-01 slice 4 (docs/PHOTO-01-PROFILE-PHOTOS-REQUIREMENTS.md): district and school restrictions.
-- Owner decision: the stricter rule wins. A restriction names a place where a learner's photo is not
-- shown or not taken: the teacher's roll, a bus driver's active run, the pick-up queue, or taking
-- a new photo. A district row (school_id NULL) restricts every school; a school row restricts that school.
-- If either exists, the place is restricted. Families, students and the school's own leaders are not
-- affected, so a family still sees their child's photo and a principal can still review it.
--
-- Definer-only table: the runtime role has no direct grant (see runtime_grants.template.sql).
-- Display only. Nothing here reads image content.
--
-- shortcut: no emergency override. During an active alert a restricted place stays restricted
-- until someone lifts it. Revisit with the withdrawal slice.
CREATE TABLE student_photo_restrictions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid,
  place text NOT NULL CHECK (place IN ('roll', 'run', 'pickup', 'capture')),
  set_by uuid NOT NULL REFERENCES users(id),
  set_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  UNIQUE NULLS NOT DISTINCT (district_id, school_id, place)
);
ALTER TABLE student_photo_restrictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_photo_restrictions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON student_photo_restrictions
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY owner_only ON student_photo_restrictions AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('student_photo_restrictions');
  END IF;
END $$;

-- True when no district or school restriction covers this place at this school.
CREATE FUNCTION eduos_student_photo_place_open(p_school uuid, p_place text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM student_photo_restrictions r
    WHERE r.district_id = eduos_ctx_district() AND r.place = p_place AND (r.school_id IS NULL OR r.school_id = p_school))
$$;
REVOKE ALL ON FUNCTION eduos_student_photo_place_open(uuid, text) FROM PUBLIC;

-- The restrictions the caller may see: the superintendent all of the district's, a principal the district's and their school's.
CREATE FUNCTION eduos_student_photo_restrictions() RETURNS TABLE(school_id uuid, place text, set_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.school_id, r.place, r.set_at FROM student_photo_restrictions r
   WHERE r.district_id = eduos_ctx_district()
     AND (eduos_ctx_role() = 'superintendent' OR (eduos_ctx_role() = 'principal' AND (r.school_id IS NULL OR r.school_id = eduos_ctx_school())))
   ORDER BY r.school_id NULLS FIRST, r.place
$$;
REVOKE ALL ON FUNCTION eduos_student_photo_restrictions() FROM PUBLIC;

-- Turn a restriction on or off. The superintendent sets district-wide (p_school NULL) or any school's;
-- a principal sets only their own school's. Returns false when the caller may not, or the school is not in the district.
CREATE FUNCTION eduos_student_photo_restrict(p_place text, p_on boolean, p_school uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_place NOT IN ('roll', 'run', 'pickup', 'capture') THEN RETURN false; END IF;
  IF eduos_ctx_role() = 'principal' THEN
    IF p_school IS DISTINCT FROM eduos_ctx_school() THEN RETURN false; END IF;
  ELSIF eduos_ctx_role() = 'superintendent' THEN
    IF p_school IS NOT NULL AND NOT EXISTS (SELECT 1 FROM schools WHERE id = p_school AND district_id = eduos_ctx_district()) THEN RETURN false; END IF;
  ELSE
    RETURN false;
  END IF;
  IF p_on THEN
    INSERT INTO student_photo_restrictions(district_id, school_id, place, set_by) VALUES (eduos_ctx_district(), p_school, p_place, eduos_ctx_user())
      ON CONFLICT (district_id, school_id, place) DO NOTHING;
  ELSE
    DELETE FROM student_photo_restrictions WHERE district_id = eduos_ctx_district() AND school_id IS NOT DISTINCT FROM p_school AND place = p_place;
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION eduos_student_photo_restrict(text, boolean, uuid) FROM PUBLIC;

-- The reader: every earlier clause kept; the teacher's roll, the driver's run and the pick-up queue now also need their place open.
CREATE OR REPLACE FUNCTION eduos_student_photo_reader(p_student uuid, p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school())
      OR (eduos_ctx_role() = 'teacher' AND p_school = eduos_ctx_school() AND eduos_teaches_student(p_student)
          AND eduos_student_photo_place_open(p_school, 'roll'))
      OR (eduos_ctx_role() = 'parent' AND eduos_is_linked_student(p_student) AND NOT eduos_custody_blocked(p_student, eduos_ctx_user()))
      OR (eduos_ctx_role() = 'pupil' AND eduos_is_linked_student(p_student))
      OR (eduos_ctx_role() = 'driver' AND p_school = eduos_ctx_school() AND eduos_student_photo_place_open(p_school, 'run') AND EXISTS (
            SELECT 1 FROM transport_rider_assignments a
              JOIN transport_routes r ON r.id = a.route_id AND r.district_id = a.district_id
              JOIN transport_runs x ON x.route_id = r.id AND x.district_id = r.district_id
             WHERE a.student_id = p_student AND a.revoked_at IS NULL AND a.district_id = eduos_ctx_district()
               AND r.driver_user_id = eduos_ctx_user() AND x.driver_user_id = eduos_ctx_user()
               AND x.status = 'in_progress' AND x.service_date = eduos_school_today(r.school_id)))
      OR (eduos_dismissal_crew(p_school) AND eduos_student_photo_place_open(p_school, 'pickup') AND EXISTS (
            SELECT 1 FROM pickup_events e
             WHERE e.student_id = p_student AND e.school_id = p_school AND e.district_id = eduos_ctx_district()
               AND e.service_date = eduos_school_today(p_school)))
$$;
REVOKE ALL ON FUNCTION eduos_student_photo_reader(uuid, uuid) FROM PUBLIC;

-- Taking a new photo: refused where the "capture" place is restricted. Same signature as db/280, grants unchanged.
CREATE OR REPLACE FUNCTION eduos_student_photo_begin(p_student uuid, p_asset uuid, p_storage_key text, p_mime text, p_bytes bigint,
  p_caption text, p_alt text, p_upload_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s students%ROWTYPE; existing record;
BEGIN
  SELECT * INTO s FROM students WHERE id = p_student AND district_id = eduos_ctx_district();
  IF NOT FOUND OR eduos_ctx_role() <> 'principal' OR s.school_id IS DISTINCT FROM eduos_ctx_school() THEN
    RETURN jsonb_build_object('error', 'student_not_found');
  END IF;
  IF NOT coalesce((SELECT enabled FROM district_student_photo_settings WHERE district_id = s.district_id), false) THEN
    RETURN jsonb_build_object('error', 'photos_not_enabled');
  END IF;
  IF NOT eduos_student_photo_place_open(s.school_id, 'capture') THEN RETURN jsonb_build_object('error', 'photos_restricted'); END IF;
  IF p_bytes > 5242880 THEN RETURN jsonb_build_object('error', 'photo_too_large', 'maxBytes', 5242880); END IF;
  IF p_upload_key IS NOT NULL THEN
    SELECT p.asset_id, p.status INTO existing FROM student_profile_photos p WHERE p.student_id = s.id AND p.upload_key = p_upload_key;
    IF FOUND THEN RETURN jsonb_build_object('assetId', existing.asset_id, 'existing', true, 'status', existing.status); END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('student-photo:' || s.id::text, 0));
  UPDATE student_profile_photos SET status = 'replaced' WHERE student_id = s.id AND status = 'pending';
  INSERT INTO private_media_objects(asset_id, district_id, school_id, storage_key, media_kind, mime_type, byte_size, purpose)
    VALUES (p_asset, s.district_id, s.school_id, p_storage_key, 'image', p_mime, p_bytes, 'profile');
  INSERT INTO student_profile_photos(district_id, school_id, student_id, asset_id, alt_text, uploaded_by, upload_key)
    VALUES (s.district_id, s.school_id, s.id, p_asset, p_alt, eduos_ctx_user(), p_upload_key);
  RETURN jsonb_build_object('assetId', p_asset, 'studentId', s.id);
END $$;
