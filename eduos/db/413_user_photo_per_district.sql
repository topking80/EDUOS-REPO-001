-- PHOTO-01: an adult who works in two districts keeps one approved photo in each (owner decision, 27 December 2026).
-- db/407 kept one per person, so confirming a photo in one district retired the approved one in the other,
-- and a photo waiting there was dropped too. Each district already saw only its own photo; that doesn't change.
DROP INDEX user_profile_photos_one_pending, user_profile_photos_one_approved, user_profile_photos_upload_key;
CREATE UNIQUE INDEX user_profile_photos_one_pending ON user_profile_photos(district_id, user_id) WHERE status = 'pending';
CREATE UNIQUE INDEX user_profile_photos_one_approved ON user_profile_photos(district_id, user_id) WHERE status = 'approved';
CREATE UNIQUE INDEX user_profile_photos_upload_key ON user_profile_photos(district_id, user_id, upload_key) WHERE upload_key IS NOT NULL;

-- Only the listed conditions change. Each function keeps its owner, grants and settings.
DO $$
DECLARE f record; def text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    ('eduos_user_photo_begin(uuid,uuid,text,text,bigint,text,text,text)', 'WHERE p.user_id = p_user AND p.upload_key = p_upload_key', 'WHERE p.district_id = eduos_ctx_district() AND p.user_id = p_user AND p.upload_key = p_upload_key'),
    ('eduos_user_photo_begin(uuid,uuid,text,text,bigint,text,text,text)', 'WHERE user_id = p_user AND status = ''pending''', 'WHERE district_id = eduos_ctx_district() AND user_id = p_user AND status = ''pending'''),
    ('eduos_user_photo_decide(uuid,text)', 'WHERE user_id = p_user AND status = ''approved''', 'WHERE district_id = p.district_id AND user_id = p_user AND status = ''approved'''),
    ('eduos_user_photo_status(uuid)', 'WHERE mine AND p.user_id = p_user AND p.status = ''pending''', 'WHERE mine AND p.district_id = eduos_ctx_district() AND p.user_id = p_user AND p.status = ''pending'''),
    -- The weekly notice asks for a photo in each district that has photos on. It stays one notice a week per person.
    ('eduos_user_photo_missing_due(integer)', 'WHERE p.user_id = m.user_id AND p.status IN', 'WHERE p.district_id = d AND p.user_id = m.user_id AND p.status IN')
  ) AS x(sig, was, becomes) LOOP
    def := pg_get_functiondef(f.sig::regprocedure);
    IF length(def) - length(replace(def, f.was, '')) <> length(f.was) THEN RAISE EXCEPTION '% changed: expected "%" once', f.sig, f.was; END IF;
    EXECUTE replace(def, f.was, f.becomes);
  END LOOP;
END $$;
