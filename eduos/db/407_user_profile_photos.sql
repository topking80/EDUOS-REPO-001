-- PHOTO-01 slice 7a (docs/PHOTO-01-PROFILE-PHOTOS-REQUIREMENTS.md, section 10): an adult's own profile photo.
-- A staff member, driver or guardian adds their own photo, confirms it themselves, and can withdraw it at any
-- time with no approval (owner answers of 26 December 2026). It shows to:
--   * the person themselves;
--   * the principal or vice principal of their school (staff and drivers) or of a school where a child
--     they are linked to studies (guardians);
--   * the family of a rider, only for that child's assigned driver while that driver's run is in progress today.
-- Not built yet (slice 7b): the pickup crew seeing an authorized guardian at pickup, and the missing-photo
-- notice for adults. Students keep their own table (db/280).
--
-- DISPLAY ONLY. Nothing here compares, searches or identifies a face. No column or function name says face,
-- embedding, biometric or match (test/user-photo-routes.test.js).
--
-- Definer-only table: the runtime role has no direct grant (runtime_grants.template.sql). Functions test roles
-- with eduos_ctx_role() and never call a helper that trusts the table owner (true inside a definer).
-- The district's photo switch (db/280) turns adults' photos on and off too.

ALTER TABLE private_media_objects DROP CONSTRAINT IF EXISTS private_media_objects_purpose_check;
ALTER TABLE private_media_objects ADD CONSTRAINT private_media_objects_purpose_check CHECK (purpose IN ('activity', 'history', 'profile', 'adult_profile'));

CREATE TABLE user_profile_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid,                       -- the school the person acts in when they add it; null for district-level roles and guardians
  user_id uuid NOT NULL REFERENCES users(id),
  asset_id uuid NOT NULL UNIQUE REFERENCES private_media_objects(asset_id),
  alt_text text NOT NULL CHECK (length(alt_text) BETWEEN 3 AND 300),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'replaced', 'withdrawn')),
  upload_key text CHECK (upload_key IS NULL OR upload_key ~ '^[A-Za-z0-9_-]{8,64}$'),
  width integer,
  height integer,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK (status NOT IN ('approved', 'rejected') OR decided_at IS NOT NULL)
);
CREATE UNIQUE INDEX user_profile_photos_one_pending ON user_profile_photos(user_id) WHERE status = 'pending';
CREATE UNIQUE INDEX user_profile_photos_one_approved ON user_profile_photos(user_id) WHERE status = 'approved';
CREATE UNIQUE INDEX user_profile_photos_upload_key ON user_profile_photos(user_id, upload_key) WHERE upload_key IS NOT NULL;
ALTER TABLE user_profile_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_profile_photos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON user_profile_photos
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Only the functions below (running as the owner) read or write rows.
CREATE POLICY owner_only ON user_profile_photos AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('user_profile_photos');
  END IF;
END $$;

-- Who may see this person's approved photo (not the person themselves, who always may).
CREATE FUNCTION eduos_user_photo_reader(p_user uuid, p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_user = eduos_ctx_user()
      OR (eduos_ctx_role() = 'principal' AND eduos_ctx_school() IS NOT NULL AND (
            p_school = eduos_ctx_school()
            OR EXISTS (SELECT 1 FROM student_user_links l JOIN students s ON s.id = l.student_id
                        WHERE l.user_id = p_user AND l.status = 'active' AND s.school_id = eduos_ctx_school() AND s.district_id = eduos_ctx_district())))
      OR (eduos_ctx_role() = 'parent' AND EXISTS (
            SELECT 1 FROM transport_rider_assignments a
              JOIN transport_routes r ON r.id = a.route_id AND r.district_id = a.district_id
              JOIN transport_runs x ON x.route_id = r.id AND x.district_id = r.district_id
             WHERE r.driver_user_id = p_user AND x.driver_user_id = p_user AND a.revoked_at IS NULL AND a.district_id = eduos_ctx_district()
               AND x.status = 'in_progress' AND x.service_date = eduos_school_today(r.school_id)
               AND eduos_is_linked_student(a.student_id) AND NOT eduos_custody_blocked(a.student_id, eduos_ctx_user())))
$$;
REVOKE ALL ON FUNCTION eduos_user_photo_reader(uuid, uuid) FROM PUBLIC;

-- Reserve the caller's own photo. A newer pending photo replaces an older pending one; the approved photo
-- stays until the new one is confirmed. The return keys match the student photo's so one upload path serves both.
CREATE FUNCTION eduos_user_photo_begin(p_user uuid, p_asset uuid, p_storage_key text, p_mime text, p_bytes bigint,
  p_caption text, p_alt text, p_upload_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE existing record;
BEGIN
  IF p_user IS DISTINCT FROM eduos_ctx_user() OR eduos_ctx_role() = 'pupil' THEN RETURN jsonb_build_object('error', 'student_not_found'); END IF;
  IF NOT coalesce((SELECT enabled FROM district_student_photo_settings WHERE district_id = eduos_ctx_district()), false) THEN
    RETURN jsonb_build_object('error', 'photos_not_enabled');
  END IF;
  IF p_bytes > 5242880 THEN RETURN jsonb_build_object('error', 'photo_too_large', 'maxBytes', 5242880); END IF;
  IF p_upload_key IS NOT NULL THEN
    SELECT p.asset_id, p.status INTO existing FROM user_profile_photos p WHERE p.user_id = p_user AND p.upload_key = p_upload_key;
    IF FOUND THEN RETURN jsonb_build_object('assetId', existing.asset_id, 'existing', true, 'status', existing.status); END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('user-photo:' || p_user::text, 0));
  UPDATE user_profile_photos SET status = 'replaced' WHERE user_id = p_user AND status = 'pending';
  INSERT INTO private_media_objects(asset_id, district_id, school_id, storage_key, media_kind, mime_type, byte_size, purpose)
    VALUES (p_asset, eduos_ctx_district(), eduos_ctx_school(), p_storage_key, 'image', p_mime, p_bytes, 'adult_profile');
  INSERT INTO user_profile_photos(district_id, school_id, user_id, asset_id, alt_text, upload_key)
    VALUES (eduos_ctx_district(), eduos_ctx_school(), p_user, p_asset, p_alt, p_upload_key);
  RETURN jsonb_build_object('assetId', p_asset, 'studentId', p_user);
END $$;

-- Record the outcome of the checks (same signature as the student photo's).
CREATE FUNCTION eduos_user_photo_set(p_asset uuid, p_storage_key text, p_bytes bigint, p_scan text, p_processing text, p_width int, p_height int)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE p user_profile_photos%ROWTYPE;
BEGIN
  SELECT * INTO p FROM user_profile_photos WHERE asset_id = p_asset AND district_id = eduos_ctx_district();
  IF NOT FOUND OR p.user_id <> eduos_ctx_user() THEN RETURN false; END IF;
  UPDATE private_media_objects SET storage_key = coalesce(p_storage_key, storage_key), byte_size = coalesce(p_bytes, byte_size),
         scan_status = p_scan, processing_status = p_processing, updated_at = now()
   WHERE asset_id = p_asset AND district_id = p.district_id;
  UPDATE user_profile_photos SET width = p_width, height = p_height WHERE id = p.id;
  RETURN true;
END $$;

-- The person confirms or rejects their own pending photo. Confirming retires the previous one.
CREATE FUNCTION eduos_user_photo_decide(p_user uuid, p_decision text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE p user_profile_photos%ROWTYPE;
BEGIN
  IF p_decision NOT IN ('approve', 'reject') THEN RETURN jsonb_build_object('error', 'invalid_decision'); END IF;
  IF p_user IS DISTINCT FROM eduos_ctx_user() THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  SELECT pp.* INTO p FROM user_profile_photos pp JOIN private_media_objects o ON o.asset_id = pp.asset_id
   WHERE pp.user_id = p_user AND pp.district_id = eduos_ctx_district() AND pp.status = 'pending'
     AND o.scan_status = 'clean' AND o.processing_status = 'processed'
   FOR UPDATE OF pp;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'no_pending_photo'); END IF;
  IF p_decision = 'approve' THEN
    UPDATE user_profile_photos SET status = 'replaced' WHERE user_id = p_user AND status = 'approved';
    UPDATE user_profile_photos SET status = 'approved', decided_at = clock_timestamp() WHERE id = p.id;
  ELSE
    UPDATE user_profile_photos SET status = 'rejected', decided_at = clock_timestamp() WHERE id = p.id;
  END IF;
  RETURN jsonb_build_object('status', CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END, 'assetId', p.asset_id);
END $$;

-- The person withdraws their approved photo at any time. Returns false when there is none.
CREATE FUNCTION eduos_user_photo_withdraw(p_user uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_user IS DISTINCT FROM eduos_ctx_user() THEN RETURN false; END IF;
  UPDATE user_profile_photos SET status = 'withdrawn' WHERE user_id = p_user AND district_id = eduos_ctx_district() AND status = 'approved';
  RETURN FOUND;
END $$;

-- A photo's storage record for someone who may see it: an approved one for every reader, a pending one only for its owner.
CREATE FUNCTION eduos_user_photo_get(p_asset uuid)
RETURNS TABLE(asset_id uuid, storage_key text, mime_type text, scan_status text, processing_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT o.asset_id, o.storage_key, o.mime_type, o.scan_status, o.processing_status
    FROM user_profile_photos p JOIN private_media_objects o ON o.asset_id = p.asset_id
   WHERE p.asset_id = p_asset AND p.district_id = eduos_ctx_district()
     AND ((p.status = 'approved' AND eduos_user_photo_reader(p.user_id, p.school_id))
       OR (p.status = 'pending' AND p.user_id = eduos_ctx_user()))
$$;

-- One person's photo state for a reader's screen. Null when the caller may not see this person's photo at all
-- (the same answer as for an unknown person).
CREATE FUNCTION eduos_user_photo_status(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE ap record; pe record; mine boolean := p_user = eduos_ctx_user();
BEGIN
  SELECT p.asset_id, p.alt_text, p.school_id INTO ap FROM user_profile_photos p JOIN private_media_objects o ON o.asset_id = p.asset_id
   WHERE p.user_id = p_user AND p.district_id = eduos_ctx_district() AND p.status = 'approved' AND o.scan_status = 'clean' AND o.processing_status = 'processed';
  IF NOT mine AND (ap.asset_id IS NULL OR NOT eduos_user_photo_reader(p_user, ap.school_id)) THEN RETURN NULL; END IF;
  SELECT p.asset_id, p.alt_text INTO pe FROM user_profile_photos p JOIN private_media_objects o ON o.asset_id = p.asset_id
   WHERE mine AND p.user_id = p_user AND p.status = 'pending' AND o.scan_status = 'clean' AND o.processing_status = 'processed';
  RETURN jsonb_build_object('userId', p_user,
    'approved', CASE WHEN ap.asset_id IS NULL THEN NULL ELSE jsonb_build_object('assetId', ap.asset_id, 'alt', ap.alt_text) END,
    'pending', CASE WHEN pe.asset_id IS NULL THEN NULL ELSE jsonb_build_object('assetId', pe.asset_id, 'alt', pe.alt_text) END,
    'canUpload', mine AND eduos_ctx_role() <> 'pupil', 'canWithdraw', mine AND ap.asset_id IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION eduos_user_photo_begin(uuid, uuid, text, text, bigint, text, text, text), eduos_user_photo_set(uuid, text, bigint, text, text, int, int),
  eduos_user_photo_decide(uuid, text), eduos_user_photo_withdraw(uuid), eduos_user_photo_get(uuid), eduos_user_photo_status(uuid) FROM PUBLIC;
