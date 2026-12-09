-- PHOTO-01 slice 1 (docs/PHOTO-01-PROFILE-PHOTOS-REQUIREMENTS.md): a student's profile photo.
-- The school's principal or vice principal uploads it; a linked guardian must approve it (the
-- first photo included) before anyone else sees it; once approved it shows on the class roll
-- of the student's teachers, to the school's leaders, to the family and to the student.
--
-- DISPLAY ONLY. Nothing here compares, searches or identifies a face. No column or function
-- name says face, embedding, biometric or match (test/student-photo-routes.test.js).
--
-- The runtime role has no direct grant on the new table: every read and write goes through the
-- SECURITY DEFINER functions below, which check the caller's role, school, guardian link and
-- custody restrictions. They test roles with eduos_ctx_role() and never call a helper that
-- trusts the table owner (the owner is true inside a definer).
--
-- shortcut: students only; the assigned driver's active-run list, pickup and dismissal, adults'
-- own photos, district and school restrictions, withdrawal and the missing-photo notice come in
-- later slices. A student with no linked guardian cannot get a photo approved. The superintendent
-- reads no photo in this slice (district oversight is the restrictions slice).

ALTER TABLE private_media_objects DROP CONSTRAINT IF EXISTS private_media_objects_purpose_check;
ALTER TABLE private_media_objects ADD CONSTRAINT private_media_objects_purpose_check CHECK (purpose IN ('activity', 'history', 'profile'));

-- The district switch: photos stay off until the superintendent turns them on.
CREATE TABLE district_student_photo_settings (
  district_id uuid PRIMARY KEY REFERENCES districts(id),
  enabled boolean NOT NULL DEFAULT false,
  set_by uuid NOT NULL REFERENCES users(id),
  set_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE district_student_photo_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE district_student_photo_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON district_student_photo_settings
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY photo_settings_write ON district_student_photo_settings AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent');
CREATE POLICY photo_settings_update ON district_student_photo_settings AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent')
  WITH CHECK (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent');

CREATE TABLE student_profile_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  student_id uuid NOT NULL REFERENCES students(id),
  asset_id uuid NOT NULL UNIQUE REFERENCES private_media_objects(asset_id),
  alt_text text NOT NULL CHECK (length(alt_text) BETWEEN 3 AND 300),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'replaced')),
  uploaded_by uuid NOT NULL REFERENCES users(id),
  upload_key text CHECK (upload_key IS NULL OR upload_key ~ '^[A-Za-z0-9_-]{8,64}$'),
  width integer,
  height integer,
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK (status NOT IN ('approved', 'rejected') OR decided_by IS NOT NULL),
  CHECK (status <> 'pending' OR decided_by IS NULL)
);
CREATE UNIQUE INDEX student_profile_photos_one_pending ON student_profile_photos(student_id) WHERE status = 'pending';
CREATE UNIQUE INDEX student_profile_photos_one_approved ON student_profile_photos(student_id) WHERE status = 'approved';
CREATE UNIQUE INDEX student_profile_photos_upload_key ON student_profile_photos(student_id, upload_key) WHERE upload_key IS NOT NULL;
ALTER TABLE student_profile_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_profile_photos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON student_profile_photos
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Only the functions below (running as the owner) read or write rows.
CREATE POLICY owner_only ON student_profile_photos AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('student_profile_photos');
    PERFORM eduos_close_to_chief_of_staff('district_student_photo_settings');
  END IF;
END $$;

-- Who may see a student's photo: the school's leaders, the student's teachers, the linked
-- guardian (unless a custody restriction applies) and the student. Not granted to the runtime role.
CREATE FUNCTION eduos_student_photo_reader(p_student uuid, p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school())
      OR (eduos_ctx_role() = 'teacher' AND p_school = eduos_ctx_school() AND eduos_teaches_student(p_student))
      OR (eduos_ctx_role() = 'parent' AND eduos_is_linked_student(p_student) AND NOT eduos_custody_blocked(p_student, eduos_ctx_user()))
      OR (eduos_ctx_role() = 'pupil' AND eduos_is_linked_student(p_student))
$$;
REVOKE ALL ON FUNCTION eduos_student_photo_reader(uuid, uuid) FROM PUBLIC;

-- Who may approve: a linked guardian with no custody restriction.
CREATE FUNCTION eduos_student_photo_approver(p_student uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_ctx_role() = 'parent' AND eduos_is_linked_student(p_student) AND NOT eduos_custody_blocked(p_student, eduos_ctx_user())
$$;
REVOKE ALL ON FUNCTION eduos_student_photo_approver(uuid) FROM PUBLIC;

-- Reserve a photo for a student of the caller's school (principal or vice principal only). A newer
-- pending photo replaces an older pending one; the approved photo stays until the new one is approved.
CREATE FUNCTION eduos_student_photo_begin(p_student uuid, p_asset uuid, p_storage_key text, p_mime text, p_bytes bigint,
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

-- Record the outcome of the checks. Same signature as the history photo's, so one upload path serves both.
CREATE FUNCTION eduos_student_photo_set(p_asset uuid, p_storage_key text, p_bytes bigint, p_scan text, p_processing text, p_width int, p_height int)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE p student_profile_photos%ROWTYPE;
BEGIN
  SELECT * INTO p FROM student_profile_photos WHERE asset_id = p_asset AND district_id = eduos_ctx_district();
  IF NOT FOUND OR eduos_ctx_role() <> 'principal' OR p.school_id IS DISTINCT FROM eduos_ctx_school() THEN RETURN false; END IF;
  UPDATE private_media_objects SET storage_key = coalesce(p_storage_key, storage_key), byte_size = coalesce(p_bytes, byte_size),
         scan_status = p_scan, processing_status = p_processing, updated_at = now()
   WHERE asset_id = p_asset AND district_id = p.district_id;
  UPDATE student_profile_photos SET width = p_width, height = p_height WHERE id = p.id;
  RETURN true;
END $$;

-- A linked guardian approves or rejects the pending photo. Approving makes it the student's photo
-- and retires the previous one.
CREATE FUNCTION eduos_student_photo_decide(p_student uuid, p_decision text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE p student_profile_photos%ROWTYPE;
BEGIN
  IF p_decision NOT IN ('approve', 'reject') THEN RETURN jsonb_build_object('error', 'invalid_decision'); END IF;
  IF NOT eduos_student_photo_approver(p_student) THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  SELECT pp.* INTO p FROM student_profile_photos pp JOIN private_media_objects o ON o.asset_id = pp.asset_id
   WHERE pp.student_id = p_student AND pp.district_id = eduos_ctx_district() AND pp.status = 'pending'
     AND o.scan_status = 'clean' AND o.processing_status = 'processed'
   FOR UPDATE OF pp;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'no_pending_photo'); END IF;
  IF p_decision = 'approve' THEN
    UPDATE student_profile_photos SET status = 'replaced' WHERE student_id = p_student AND status = 'approved';
    UPDATE student_profile_photos SET status = 'approved', decided_by = eduos_ctx_user(), decided_at = clock_timestamp() WHERE id = p.id;
  ELSE
    UPDATE student_profile_photos SET status = 'rejected', decided_by = eduos_ctx_user(), decided_at = clock_timestamp() WHERE id = p.id;
  END IF;
  RETURN jsonb_build_object('status', CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END, 'assetId', p.asset_id);
END $$;

-- A photo's storage record for someone who may see it. An approved photo is seen by every reader;
-- a pending one only by the school's leaders and the guardian who must approve it.
CREATE FUNCTION eduos_student_photo_get(p_asset uuid)
RETURNS TABLE(asset_id uuid, storage_key text, mime_type text, scan_status text, processing_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT o.asset_id, o.storage_key, o.mime_type, o.scan_status, o.processing_status
    FROM student_profile_photos p JOIN private_media_objects o ON o.asset_id = p.asset_id
   WHERE p.asset_id = p_asset AND p.district_id = eduos_ctx_district()
     AND ((p.status = 'approved' AND eduos_student_photo_reader(p.student_id, p.school_id))
       OR (p.status = 'pending' AND ((eduos_ctx_role() = 'principal' AND p.school_id = eduos_ctx_school()) OR eduos_student_photo_approver(p.student_id))))
$$;

-- The photo state of one student for the reader's screen: the approved photo, and the pending one
-- for those who may see it. Null when the caller may not see this student's photos at all.
CREATE FUNCTION eduos_student_photo_status(p_student uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s students%ROWTYPE; ap record; pe record; canPending boolean;
BEGIN
  SELECT * INTO s FROM students WHERE id = p_student AND district_id = eduos_ctx_district();
  IF NOT FOUND OR NOT eduos_student_photo_reader(s.id, s.school_id) THEN RETURN NULL; END IF;
  canPending := (eduos_ctx_role() = 'principal') OR eduos_student_photo_approver(s.id);
  SELECT p.asset_id, p.alt_text INTO ap FROM student_profile_photos p JOIN private_media_objects o ON o.asset_id = p.asset_id
   WHERE p.student_id = s.id AND p.status = 'approved' AND o.scan_status = 'clean' AND o.processing_status = 'processed';
  SELECT p.asset_id, p.alt_text INTO pe FROM student_profile_photos p JOIN private_media_objects o ON o.asset_id = p.asset_id
   WHERE canPending AND p.student_id = s.id AND p.status = 'pending' AND o.scan_status = 'clean' AND o.processing_status = 'processed';
  RETURN jsonb_build_object('studentId', s.id,
    'approved', CASE WHEN ap.asset_id IS NULL THEN NULL ELSE jsonb_build_object('assetId', ap.asset_id, 'alt', ap.alt_text) END,
    'pending', CASE WHEN pe.asset_id IS NULL THEN NULL ELSE jsonb_build_object('assetId', pe.asset_id, 'alt', pe.alt_text) END,
    'canUpload', eduos_ctx_role() = 'principal', 'canDecide', eduos_student_photo_approver(s.id));
END $$;

-- The approved photos of the given students, for a roll: only the ones the caller may see.
CREATE FUNCTION eduos_student_photos_for(p_students uuid[])
RETURNS TABLE(student_id uuid, asset_id uuid, alt_text text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.student_id, p.asset_id, p.alt_text
    FROM student_profile_photos p JOIN private_media_objects o ON o.asset_id = p.asset_id
   WHERE p.district_id = eduos_ctx_district() AND p.student_id = ANY (p_students) AND p.status = 'approved'
     AND o.scan_status = 'clean' AND o.processing_status = 'processed'
     AND eduos_student_photo_reader(p.student_id, p.school_id)
$$;
REVOKE ALL ON FUNCTION eduos_student_photo_begin(uuid, uuid, text, text, bigint, text, text, text), eduos_student_photo_set(uuid, text, bigint, text, text, int, int),
  eduos_student_photo_decide(uuid, text), eduos_student_photo_get(uuid), eduos_student_photo_status(uuid), eduos_student_photos_for(uuid[]) FROM PUBLIC;
