-- SIGN-01 (slice 3): a guardian's approval of media showing their child is a
-- signing, so it needs a fresh sign-in made for these exact terms (db/249).
-- Only an approval is gated: denying or withdrawing a consent protects the
-- child and must never wait on a second sign-in.

-- Club and sport media (db/053): the terms are the asset's identity and
-- content (key, type, size), the learner and the approval.
ALTER TABLE activity_media_consents ADD COLUMN signing_verification_id uuid REFERENCES signing_verifications(id);
CREATE FUNCTION eduos_media_signing_sha256(p_asset uuid, p_student uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT encode(sha256(convert_to('media_consent|' || m.id || '|' || p_student || '|' || m.storage_key || '|' || m.mime_type
           || '|' || m.byte_size || '|approved', 'UTF8')), 'hex')
    FROM activity_media_assets m WHERE m.id = p_asset
$$;
REVOKE ALL ON FUNCTION eduos_media_signing_sha256(uuid, uuid) FROM PUBLIC;
CREATE FUNCTION eduos_media_consent_verify() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  -- A missing proof finds no row to consume, so it is refused the same way.
  PERFORM eduos_consume_signing_verification(NEW.signing_verification_id, 'media_consent',
    eduos_media_signing_sha256(NEW.media_asset_id, NEW.student_id));
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_media_consent_verify() FROM PUBLIC;
CREATE TRIGGER activity_media_consents_verify BEFORE INSERT OR UPDATE ON activity_media_consents
  FOR EACH ROW WHEN (NEW.status = 'approved') EXECUTE FUNCTION eduos_media_consent_verify();

-- Classroom media (db/225): the consent tables are owner-only and written by a
-- definer, where the owner bypass is true, so the check is explicit. The
-- runtime role gets a signed wrapper instead of the old function.
-- The terms are the asset, the learner, who may see it (audience) and the approval.
CREATE FUNCTION eduos_classroom_media_signing_sha256(p_asset uuid, p_student uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT encode(sha256(convert_to('classroom_media_consent|' || a.id || '|' || p_student || '|' || a.audience || '|approved', 'UTF8')), 'hex')
    FROM classroom_media_assets a
    JOIN classroom_media_participants cp ON cp.asset_id = a.id AND cp.district_id = a.district_id AND cp.student_id = p_student
    JOIN student_user_links l ON l.student_id = p_student AND l.district_id = a.district_id
     AND l.user_id = eduos_ctx_user() AND l.status = 'active' AND l.relationship IN ('parent', 'guardian')
   WHERE a.id = p_asset AND a.district_id = eduos_ctx_district() AND a.deleted_at IS NULL AND a.lifecycle_status <> 'deleted'
$$;
REVOKE ALL ON FUNCTION eduos_classroom_media_signing_sha256(uuid, uuid) FROM PUBLIC;
CREATE FUNCTION eduos_classroom_media_consent_signed(p_asset uuid, p_student uuid, p_decision text, p_verification uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_decision = 'approved' THEN
    PERFORM eduos_consume_signing_verification(p_verification, 'classroom_media_consent',
      eduos_classroom_media_signing_sha256(p_asset, p_student));
  END IF;
  RETURN eduos_classroom_media_consent(p_asset, p_student, p_decision);
END
$$;
REVOKE ALL ON FUNCTION eduos_classroom_media_consent_signed(uuid, uuid, text, uuid) FROM PUBLIC;
