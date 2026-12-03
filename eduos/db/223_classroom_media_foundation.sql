-- TEACH-08: classroom-owned private media schema foundation.
-- This migration creates no upload routes and grants no runtime access.
-- Classroom media remains unavailable until the dedicated authorization and
-- storage service is implemented in a later phase.
--
-- IMPORTANT:
-- * Classroom assets belong to courses, not clubs/sports activities.
-- * The only initial audience choices are teacher_only and course_students.
-- * Depicted learners must be explicitly selected from the course enrollment.
-- * Guardian authority is revalidated at decision and delivery time by the
--   service; a stored consent row is not proof of current authority.
-- * No camera, video, PDF/DOCX, OCR, face/voice identification, or GPS support.

-- Enforce course-to-school binding for classroom media's composite foreign key.
ALTER TABLE courses
  ADD CONSTRAINT courses_district_school_id_unique UNIQUE (district_id, school_id, id);

CREATE TABLE classroom_media_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id) ON DELETE CASCADE,
  school_id uuid NOT NULL,
  course_id uuid NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  media_kind text NOT NULL DEFAULT 'image' CHECK (media_kind = 'image'),
  audience text NOT NULL DEFAULT 'teacher_only'
    CHECK (audience IN ('teacher_only', 'course_students')),
  lifecycle_status text NOT NULL DEFAULT 'pending_upload'
    CHECK (lifecycle_status IN ('pending_upload', 'processing', 'ready', 'rejected', 'deleted')),
  moderation_status text NOT NULL DEFAULT 'pending'
    CHECK (moderation_status IN ('pending', 'approved', 'rejected')),
  caption text CHECK (caption IS NULL OR length(caption) <= 500),
  alt_text text CHECK (alt_text IS NULL OR length(btrim(alt_text)) BETWEEN 1 AND 500),
  moderated_by uuid REFERENCES users(id),
  moderated_at timestamptz,
  retention_expires_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (district_id, school_id, id),
  UNIQUE (district_id, school_id, id, course_id),
  FOREIGN KEY (district_id, school_id, course_id)
    REFERENCES courses(district_id, school_id, id),
  CHECK (
    (moderation_status = 'pending' AND moderated_by IS NULL AND moderated_at IS NULL)
    OR
    (moderation_status IN ('approved', 'rejected') AND moderated_by IS NOT NULL AND moderated_at IS NOT NULL)
  ),
  CHECK (
    (lifecycle_status = 'deleted' AND deleted_at IS NOT NULL)
    OR
    (lifecycle_status <> 'deleted' AND deleted_at IS NULL)
  )
);

CREATE INDEX classroom_media_assets_course_idx
  ON classroom_media_assets(district_id, school_id, course_id, created_at DESC);
CREATE INDEX classroom_media_assets_retention_idx
  ON classroom_media_assets(retention_expires_at)
  WHERE lifecycle_status <> 'deleted' AND retention_expires_at IS NOT NULL;

-- A participant must be an actual course enrollee. The service additionally
-- checks enrollment.status='active' at selection and again before delivery.
CREATE TABLE classroom_media_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id) ON DELETE CASCADE,
  school_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  course_id uuid NOT NULL,
  student_id uuid NOT NULL,
  added_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (district_id, school_id, asset_id, course_id)
    REFERENCES classroom_media_assets(district_id, school_id, id, course_id)
    ON DELETE CASCADE,
  FOREIGN KEY (district_id, student_id)
    REFERENCES students(district_id, id),
  FOREIGN KEY (course_id, student_id)
    REFERENCES course_enrollments(course_id, student_id),
  UNIQUE (district_id, school_id, asset_id, student_id)
);

CREATE INDEX classroom_media_participants_student_idx
  ON classroom_media_participants(district_id, student_id, asset_id);

-- One current decision per guardian, depicted learner, asset and audience.
-- A change replaces this current row and appends an immutable history record.
CREATE TABLE classroom_media_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id) ON DELETE CASCADE,
  school_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  student_id uuid NOT NULL,
  guardian_user_id uuid NOT NULL REFERENCES users(id),
  audience text NOT NULL CHECK (audience IN ('teacher_only', 'course_students')),
  status text NOT NULL CHECK (status IN ('approved', 'denied', 'withdrawn')),
  decided_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (district_id, school_id, asset_id, student_id)
    REFERENCES classroom_media_participants(district_id, school_id, asset_id, student_id)
    ON DELETE CASCADE,
  UNIQUE (district_id, school_id, asset_id, student_id, guardian_user_id, audience)
);

CREATE INDEX classroom_media_consents_guardian_idx
  ON classroom_media_consents(district_id, guardian_user_id, student_id, asset_id);

-- Append-only audit history. It records decisions, not uploaded media or
-- sensitive narrative. Current guardian authority is checked by the service.
CREATE TABLE classroom_media_consent_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id) ON DELETE CASCADE,
  school_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  student_id uuid NOT NULL,
  guardian_user_id uuid NOT NULL REFERENCES users(id),
  audience text NOT NULL CHECK (audience IN ('teacher_only', 'course_students')),
  decision text NOT NULL CHECK (decision IN ('approved', 'denied', 'withdrawn')),
  decided_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (district_id, school_id, asset_id, student_id)
    REFERENCES classroom_media_participants(district_id, school_id, asset_id, student_id)
    ON DELETE CASCADE
);

CREATE INDEX classroom_media_consent_history_lookup_idx
  ON classroom_media_consent_history(district_id, school_id, asset_id, student_id, decided_at DESC);

-- Bind the generic private-object registry to classroom-owned assets without
-- changing existing activity/history records. The classroom pipeline must
-- reserve the asset UUID first and use that exact UUID in both records.
ALTER TABLE private_media_objects
  ADD COLUMN classroom_media_asset_id uuid,
  ADD CONSTRAINT private_media_objects_classroom_asset_fk
    FOREIGN KEY (district_id, school_id, classroom_media_asset_id)
    REFERENCES classroom_media_assets(district_id, school_id, id),
  ADD CONSTRAINT private_media_objects_classroom_asset_unique
    UNIQUE (classroom_media_asset_id),
  ADD CONSTRAINT private_media_objects_classroom_image_only
    CHECK (classroom_media_asset_id IS NULL OR media_kind = 'image'),
  ADD CONSTRAINT private_media_objects_classroom_id_match
    CHECK (classroom_media_asset_id IS NULL OR classroom_media_asset_id = asset_id);

CREATE INDEX private_media_objects_classroom_asset_idx
  ON private_media_objects(district_id, school_id, classroom_media_asset_id)
  WHERE classroom_media_asset_id IS NOT NULL;

-- Every new classroom table is forced-RLS and tenant/school scoped. A
-- restrictive owner-only policy deliberately keeps the schema dark to the
-- runtime role until the classroom-specific service, grants and policies land.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'classroom_media_assets',
    'classroom_media_participants',
    'classroom_media_consents',
    'classroom_media_consent_history'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (
         district_id = eduos_ctx_district()
         AND (school_id = eduos_ctx_school()
              OR eduos_ctx_role() IN (''superintendent'', ''it_admin''))
       ) WITH CHECK (
         district_id = eduos_ctx_district()
         AND (school_id = eduos_ctx_school()
              OR eduos_ctx_role() IN (''superintendent'', ''it_admin''))
       )',
      t || '_tenant_scope', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON %I AS RESTRICTIVE USING (eduos_is_table_owner())
       WITH CHECK (eduos_is_table_owner())',
      t || '_owner_only', t
    );
  END LOOP;
END
$$;

-- Keep the new classroom tables out of chief-of-staff default access where
-- that optional hardening helper is installed.
DO $$
BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('classroom_media_assets');
    PERFORM eduos_close_to_chief_of_staff('classroom_media_participants');
    PERFORM eduos_close_to_chief_of_staff('classroom_media_consents');
    PERFORM eduos_close_to_chief_of_staff('classroom_media_consent_history');
  END IF;
END
$$;

COMMENT ON TABLE classroom_media_assets IS
  'TEACH-08 classroom-owned private image assets; no upload or delivery until classroom authorization is enabled.';
COMMENT ON TABLE classroom_media_participants IS
  'TEACH-08 explicitly teacher-selected depicted learners, constrained to course enrollment.';
COMMENT ON TABLE classroom_media_consents IS
  'TEACH-08 current per-guardian, per-learner, per-asset, per-audience consent decisions.';
COMMENT ON TABLE classroom_media_consent_history IS
  'TEACH-08 append-only consent decision history; never update or delete decisions.';
