-- TEACH-08: guardian consent for an explicitly depicted classroom learner.
-- The guardian identity is always derived from the authenticated DB context.
-- Current relationship and custody authority are rechecked at every decision;
-- a stored approval is not, by itself, delivery authorization.
CREATE FUNCTION eduos_classroom_media_consent(
  p_asset uuid,
  p_student uuid,
  p_decision text
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_asset classroom_media_assets%ROWTYPE;
  v_participant uuid;
  v_prior_status text;
BEGIN
  IF coalesce(eduos_ctx_role(), '') <> 'parent' THEN
    RAISE EXCEPTION 'classroom_media_guardian_only' USING ERRCODE = '42501';
  END IF;

  IF p_asset IS NULL OR p_student IS NULL
     OR p_decision IS NULL
     OR p_decision NOT IN ('approved', 'denied', 'withdrawn') THEN
    RAISE EXCEPTION 'invalid_classroom_media_consent' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM users
     WHERE id = eduos_ctx_user() AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'active_guardian_account_required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_asset
    FROM classroom_media_assets
   WHERE id = p_asset
     AND district_id = eduos_ctx_district()
     AND lifecycle_status <> 'deleted'
     AND deleted_at IS NULL
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'classroom_media_asset_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- The participant, learner, and current enrollment are locked so a
  -- concurrent removal/drop cannot race the consent decision.
  SELECT cp.id INTO v_participant
    FROM classroom_media_participants cp
    JOIN students s
      ON s.id = cp.student_id
     AND s.district_id = cp.district_id
    JOIN course_enrollments e
      ON e.course_id = cp.course_id
     AND e.student_id = cp.student_id
     AND e.district_id = cp.district_id
    JOIN student_user_links l
      ON l.student_id = cp.student_id
     AND l.district_id = cp.district_id
     AND l.user_id = eduos_ctx_user()
     AND l.status = 'active'
     AND l.relationship IN ('parent', 'guardian')
   WHERE cp.district_id = eduos_ctx_district()
     AND cp.school_id = v_asset.school_id
     AND cp.asset_id = v_asset.id
     AND cp.student_id = p_student
     AND s.school_id = v_asset.school_id
     AND s.records_deleted_at IS NULL
     AND e.status = 'active'
     AND eduos_family_member_ok(p_student, eduos_ctx_user())
   FOR UPDATE OF cp, s, e, l;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'active_guardian_relationship_or_participant_required' USING ERRCODE = '42501';
  END IF;

  SELECT status INTO v_prior_status
    FROM classroom_media_consents
   WHERE district_id = eduos_ctx_district()
     AND school_id = v_asset.school_id
     AND asset_id = v_asset.id
     AND student_id = p_student
     AND guardian_user_id = eduos_ctx_user()
     AND audience = v_asset.audience
   FOR UPDATE;

  IF p_decision = 'withdrawn' AND v_prior_status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'approved_consent_required_for_withdrawal' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO classroom_media_consents (
    district_id, school_id, asset_id, student_id, guardian_user_id,
    audience, status, decided_at
  ) VALUES (
    eduos_ctx_district(), v_asset.school_id, v_asset.id, p_student,
    eduos_ctx_user(), v_asset.audience, p_decision, now()
  )
  ON CONFLICT (district_id, school_id, asset_id, student_id, guardian_user_id, audience)
  DO UPDATE SET status = EXCLUDED.status, decided_at = EXCLUDED.decided_at;

  INSERT INTO classroom_media_consent_history (
    district_id, school_id, asset_id, student_id, guardian_user_id,
    audience, decision, decided_at
  ) VALUES (
    eduos_ctx_district(), v_asset.school_id, v_asset.id, p_student,
    eduos_ctx_user(), v_asset.audience, p_decision, now()
  );

  RETURN p_decision;
END
$$;

REVOKE ALL ON FUNCTION eduos_classroom_media_consent(uuid, uuid, text) FROM PUBLIC;

-- Preserve the audit ledger when a participant or district is retired.
-- The foundation migration used ON DELETE CASCADE for both foreign keys; that
-- conflicts with the immutable DELETE trigger below and would otherwise make
-- legitimate parent deletes fail unpredictably during FK cascades. Retention
-- is intentional: remove/soft-delete the related records, never cascade-delete
-- consent evidence.
DO $do$
DECLARE
  fk record;
BEGIN
  -- PostgreSQL truncates generated constraint identifiers at 63 bytes.
  -- Discover the two parent FKs by their referenced tables instead of relying
  -- on a guessed generated name that varies with identifier truncation.
  FOR fk IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'classroom_media_consent_history'::regclass
       AND contype = 'f'
       AND confrelid IN (
         'districts'::regclass,
         'classroom_media_participants'::regclass
       )
  LOOP
    EXECUTE format(
      'ALTER TABLE classroom_media_consent_history DROP CONSTRAINT %I',
      fk.conname
    );
  END LOOP;
END
$do$;

ALTER TABLE classroom_media_consent_history
  ADD CONSTRAINT classroom_media_consent_history_district_fk
    FOREIGN KEY (district_id) REFERENCES districts(id) ON DELETE RESTRICT,
  ADD CONSTRAINT classroom_media_consent_history_participant_fk
    FOREIGN KEY (district_id, school_id, asset_id, student_id)
    REFERENCES classroom_media_participants(district_id, school_id, asset_id, student_id)
    ON DELETE RESTRICT;

-- Consent history is an audit ledger, not a mutable projection. Enforce
-- immutability in PostgreSQL as well as withholding runtime table privileges.
CREATE FUNCTION eduos_classroom_media_consent_history_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'classroom_media_consent_history_immutable'
    USING ERRCODE = '55000';
END
$$;

REVOKE ALL ON FUNCTION eduos_classroom_media_consent_history_immutable() FROM PUBLIC;

CREATE TRIGGER classroom_media_consent_history_no_row_mutation
BEFORE UPDATE OR DELETE ON classroom_media_consent_history
FOR EACH ROW
EXECUTE FUNCTION eduos_classroom_media_consent_history_immutable();

CREATE TRIGGER classroom_media_consent_history_no_truncate
BEFORE TRUNCATE ON classroom_media_consent_history
FOR EACH STATEMENT
EXECUTE FUNCTION eduos_classroom_media_consent_history_immutable();
