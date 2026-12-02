-- IMP-05 (db/209, db/211): two nurses saving the same visit can't overwrite each other.
--
-- PATCH /api/health/visits/:id read the visit's notes before the row was
-- locked and wrote every field back, so a save that crossed another nurse's
-- replaced their change with what was on screen when the visit was opened.
-- (Earlier versions were kept, so nothing was lost for good, but the visit
-- showed the wrong notes.)
--
-- This version changes only the fields named in p_set, read and written under
-- the row lock, and, when p_expected is given (the updatedAt the nurse opened),
-- refuses with visit_changed_since_opened if someone saved in between.
-- Timestamps are compared to the millisecond, the precision the clients hold.

CREATE FUNCTION eduos_ho_update_visit(p_visit uuid, p_reason text, p_assessment text, p_care text, p_family_note text,
                                      p_set text[], p_expected timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v ho_visits; cats text[];
BEGIN
  SELECT * INTO v FROM ho_visits WHERE id = p_visit AND district_id = eduos_ctx_district() FOR UPDATE;
  IF v.id IS NULL OR NOT eduos_ho_nurse_at(v.school_id) THEN RAISE EXCEPTION 'visit_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v.left_at IS NOT NULL AND v.left_at < now() - interval '24 hours' THEN RAISE EXCEPTION 'visit_locked_after_24_hours' USING ERRCODE = 'P0001'; END IF;
  IF p_expected IS NOT NULL AND date_trunc('milliseconds', v.updated_at) <> date_trunc('milliseconds', p_expected) THEN
    RAISE EXCEPTION 'visit_changed_since_opened' USING ERRCODE = 'P0001';
  END IF;
  IF 'reasonCategory' = ANY (p_set) THEN
    SELECT reason_categories INTO cats FROM ho_settings WHERE district_id = eduos_ctx_district();
    IF p_reason IS NULL OR NOT p_reason = ANY (cats) THEN RAISE EXCEPTION 'reason_not_in_district_list' USING ERRCODE = 'P0001'; END IF;
  END IF;
  UPDATE ho_visits SET
    reason_category = CASE WHEN 'reasonCategory' = ANY (p_set) THEN p_reason ELSE reason_category END,
    assessment      = CASE WHEN 'assessment' = ANY (p_set) THEN p_assessment ELSE assessment END,
    care_given      = CASE WHEN 'careGiven' = ANY (p_set) THEN p_care ELSE care_given END,
    family_note     = CASE WHEN 'familyNote' = ANY (p_set) THEN p_family_note ELSE family_note END,
    updated_by = eduos_ctx_user()
  WHERE id = p_visit;
END $$;


REVOKE ALL ON FUNCTION eduos_ho_update_visit(uuid, text, text, text, text, text[], timestamptz) FROM PUBLIC;
-- Existing installations received EXECUTE on the five-argument function in
-- db/192. The route now uses the versioned seven-argument function only:
-- retire the legacy entry point and grant the replacement during upgrade.
REVOKE ALL ON FUNCTION eduos_ho_update_visit(uuid, text, text, text, text) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eduos_app') THEN
    REVOKE ALL ON FUNCTION eduos_ho_update_visit(uuid, text, text, text, text) FROM eduos_app;
    GRANT EXECUTE ON FUNCTION eduos_ho_update_visit(uuid, text, text, text, text, text[], timestamptz) TO eduos_app;
  END IF;
END $$;
