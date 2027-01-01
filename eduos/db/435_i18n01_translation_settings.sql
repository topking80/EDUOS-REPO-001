-- I18N-01: administrator-controlled translation setup (docs/I18N-01-TRANSLATION-SETUP-REQUIREMENTS.md; owner, 31
-- December 2026). One setting per linked person and child: on or off, and in which language. Off unless a school
-- leader turned it on. Nothing is translated by this; no translation surface exists yet. The runtime role has no
-- grant on the table: every read and write goes through the functions below, which check the caller's role.
-- Additive: one new table, six functions and one trigger on student_user_links.

CREATE TABLE translation_settings (
  district_id uuid NOT NULL REFERENCES districts(id),
  student_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  enabled boolean NOT NULL,
  language text NOT NULL CHECK (language IN ('es', 'zh-Hans', 'tl', 'vi')),
  version integer NOT NULL DEFAULT 1,
  set_by uuid NOT NULL REFERENCES users(id),
  set_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (district_id, student_id, user_id),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id)
);

ALTER TABLE translation_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE translation_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON translation_settings
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY owner_only ON translation_settings AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
SELECT eduos_close_to_chief_of_staff('translation_settings');

-- The school leaders who may set it: the child's principal or vice principal (role 'principal'), or the
-- superintendent. The same people who invite guardians. Called only by the functions below.
CREATE FUNCTION eduos_translation_leads(p_student uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM students s
    WHERE s.id = p_student AND s.district_id = eduos_ctx_district() AND s.records_deleted_at IS NULL
      AND (eduos_ctx_role() = 'superintendent' OR (eduos_ctx_role() = 'principal' AND s.school_id = eduos_ctx_school())))
$$;

CREATE FUNCTION eduos_translation_for_student(p_student uuid)
RETURNS TABLE(user_id uuid, name text, relationship text, enabled boolean, language text, version integer, by_them boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT eduos_translation_leads(p_student) THEN RAISE EXCEPTION 'student_not_found' USING ERRCODE = 'TS001'; END IF;
  RETURN QUERY
    SELECT l.user_id, u.display_name, l.relationship, coalesce(t.enabled, false), t.language, coalesce(t.version, 0),
           coalesce(t.set_by = t.user_id AND NOT t.enabled, false)
      FROM (SELECT DISTINCT ON (k.user_id) k.user_id, k.relationship, k.district_id, k.student_id FROM student_user_links k
             WHERE k.district_id = eduos_ctx_district() AND k.student_id = p_student AND k.status = 'active'
             ORDER BY k.user_id, k.relationship) l
      JOIN users u ON u.id = l.user_id
      LEFT JOIN translation_settings t ON t.district_id = l.district_id AND t.student_id = l.student_id AND t.user_id = l.user_id
     ORDER BY u.display_name, l.user_id;
END $$;

-- A save carries the version it read. Saving what is already there changes nothing, so a retry after a lost
-- reply is safe; saving over a change the caller has not seen is refused.
CREATE FUNCTION eduos_translation_set(p_student uuid, p_user uuid, p_enabled boolean, p_language text, p_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); t translation_settings; changed boolean := false;
BEGIN
  IF NOT eduos_translation_leads(p_student) THEN RAISE EXCEPTION 'student_not_found' USING ERRCODE = 'TS001'; END IF;
  -- Hold the link until the save commits, so one that is ending cannot be left with the setting on.
  PERFORM 1 FROM student_user_links l
    WHERE l.district_id = d AND l.student_id = p_student AND l.user_id = p_user AND l.status = 'active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'link_not_found' USING ERRCODE = 'TS001'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('translation:' || p_student::text || p_user::text, 0));
  -- Locked: the person's own turn-off takes no advisory lock, and must not be overwritten by a save that read before it.
  SELECT * INTO t FROM translation_settings x WHERE x.district_id = d AND x.student_id = p_student AND x.user_id = p_user FOR UPDATE;
  IF t.user_id IS NULL THEN
    IF p_enabled THEN
      IF p_version <> 0 THEN RAISE EXCEPTION 'setting_changed' USING ERRCODE = 'TS001'; END IF;
      INSERT INTO translation_settings(district_id, student_id, user_id, enabled, language, set_by)
        VALUES (d, p_student, p_user, true, p_language, eduos_ctx_user()) RETURNING * INTO t;
      changed := true;
    END IF;
  ELSIF t.enabled <> p_enabled OR coalesce(p_language, t.language) <> t.language THEN
    IF p_version <> t.version THEN RAISE EXCEPTION 'setting_changed' USING ERRCODE = 'TS001'; END IF;
    UPDATE translation_settings x SET enabled = p_enabled, language = coalesce(p_language, x.language),
        version = x.version + 1, set_by = eduos_ctx_user(), set_at = now()
      WHERE x.district_id = d AND x.student_id = p_student AND x.user_id = p_user RETURNING * INTO t;
    changed := true;
  END IF;
  RETURN jsonb_build_object('enabled', coalesce(t.enabled, false), 'language', t.language, 'version', coalesce(t.version, 0),
    'changed', changed);
END $$;

-- What a guardian or a pupil sees about themselves: their own setting for each child they can open in the app.
CREATE FUNCTION eduos_translation_mine()
RETURNS TABLE(student_id uuid, student_name text, enabled boolean, language text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.display_name, coalesce(t.enabled, false), t.language
    FROM students s
    LEFT JOIN translation_settings t ON t.district_id = s.district_id AND t.student_id = s.id AND t.user_id = eduos_ctx_user()
   WHERE s.district_id = eduos_ctx_district() AND s.records_deleted_at IS NULL AND eduos_is_linked_student(s.id)
   ORDER BY s.display_name, s.id
$$;

-- A person may turn their own off. Only a school leader turns it on.
CREATE FUNCTION eduos_translation_off(p_student uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT eduos_is_linked_student(p_student) THEN RAISE EXCEPTION 'link_not_found' USING ERRCODE = 'TS001'; END IF;
  UPDATE translation_settings SET enabled = false, version = version + 1, set_by = eduos_ctx_user(), set_at = now()
    WHERE district_id = eduos_ctx_district() AND student_id = p_student AND user_id = eduos_ctx_user() AND enabled;
  RETURN FOUND;
END $$;

-- An ended link turns the setting off, so a restored link starts off. The change is audited like any other.
CREATE FUNCTION eduos_translation_link_ended() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t translation_settings;
BEGIN
  IF NEW.status = 'disabled' AND OLD.status IS DISTINCT FROM 'disabled' AND NOT EXISTS (SELECT 1 FROM student_user_links l
      WHERE l.student_id = NEW.student_id AND l.user_id = NEW.user_id AND l.status = 'active') THEN
    UPDATE translation_settings SET enabled = false, version = version + 1, set_by = coalesce(NEW.disabled_by, set_by), set_at = now()
      WHERE district_id = NEW.district_id AND student_id = NEW.student_id AND user_id = NEW.user_id AND enabled RETURNING * INTO t;
    IF FOUND AND NEW.disabled_by IS NOT NULL THEN
      INSERT INTO audit_events(district_id, actor_user_id, actor_role, action, resource_type, resource_id, detail)
        VALUES (t.district_id, NEW.disabled_by, coalesce(nullif(eduos_ctx_membership_role(), ''), eduos_ctx_role(), 'system'),
          'set', 'translation_setting', t.student_id::text, 'user=' || t.user_id || ';off;' || t.language);
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER student_user_links_translation_off AFTER UPDATE OF status ON student_user_links
  FOR EACH ROW EXECUTE FUNCTION eduos_translation_link_ended();

REVOKE ALL ON FUNCTION eduos_translation_leads(uuid), eduos_translation_for_student(uuid),
  eduos_translation_set(uuid, uuid, boolean, text, integer), eduos_translation_mine(), eduos_translation_off(uuid),
  eduos_translation_link_ended() FROM PUBLIC;
