-- TEACH-08: create a private classroom image metadata record and explicit participants.
-- No object bytes, storage keys, upload intents, or delivery permissions are created here.
-- The runtime role receives EXECUTE on the narrow definer only; classroom tables
-- remain owner-only and receive no direct runtime grants.

CREATE FUNCTION eduos_classroom_media_asset_create(
  p_course uuid,
  p_student_ids uuid[],
  p_audience text,
  p_alt_text text,
  p_caption text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_course courses%ROWTYPE;
  v_asset uuid := gen_random_uuid();
  v_student uuid;
  v_enrollment uuid;
BEGIN
  IF coalesce(eduos_ctx_role(), '') NOT IN ('teacher', 'principal') THEN
    RAISE EXCEPTION 'classroom_media_staff_only' USING ERRCODE = '42501';
  END IF;

  IF p_course IS NULL OR p_student_ids IS NULL OR cardinality(p_student_ids) < 1 OR cardinality(p_student_ids) > 100
     OR p_audience IS NULL OR p_audience NOT IN ('teacher_only', 'course_students')
     OR p_alt_text IS NULL OR length(btrim(p_alt_text)) NOT BETWEEN 1 AND 500
     OR (p_caption IS NOT NULL AND length(p_caption) > 500) THEN
    RAISE EXCEPTION 'invalid_classroom_media_asset' USING ERRCODE = '22023';
  END IF;

  IF cardinality(p_student_ids) <> (
    SELECT count(DISTINCT selected.student_id)
      FROM unnest(p_student_ids) AS selected(student_id)
  ) THEN
    RAISE EXCEPTION 'duplicate_classroom_media_participant' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_course
    FROM courses
   WHERE id = p_course
     AND district_id = eduos_ctx_district()
     AND status = 'active'
     AND eduos_can_manage_course(id)
   FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'course_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- Lock each selected enrollment and learner row while validating it. This
  -- prevents a concurrent drop/deletion from racing participant insertion.
  FOREACH v_student IN ARRAY p_student_ids LOOP
    SELECT e.student_id INTO v_enrollment
      FROM course_enrollments e
      JOIN students s
        ON s.id = e.student_id
       AND s.district_id = e.district_id
     WHERE e.course_id = v_course.id
       AND e.district_id = eduos_ctx_district()
       AND e.status = 'active'
       AND e.student_id = v_student
       AND s.school_id = v_course.school_id
       AND s.records_deleted_at IS NULL
     FOR UPDATE OF e, s;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'participant_not_active_course_enrollee' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  INSERT INTO classroom_media_assets (
    id, district_id, school_id, course_id, created_by,
    media_kind, audience, lifecycle_status, moderation_status,
    caption, alt_text
  ) VALUES (
    v_asset, eduos_ctx_district(), v_course.school_id, v_course.id,
    eduos_ctx_user(), 'image', p_audience, 'pending_upload', 'pending',
    nullif(btrim(p_caption), ''), btrim(p_alt_text)
  );

  INSERT INTO classroom_media_participants (
    district_id, school_id, asset_id, course_id, student_id, added_by
  )
  SELECT eduos_ctx_district(), v_course.school_id, v_asset, v_course.id,
         selected.student_id, eduos_ctx_user()
    FROM unnest(p_student_ids) AS selected(student_id);

  RETURN v_asset;
END
$$;

REVOKE ALL ON FUNCTION eduos_classroom_media_asset_create(uuid, uuid[], text, text, text) FROM PUBLIC;
