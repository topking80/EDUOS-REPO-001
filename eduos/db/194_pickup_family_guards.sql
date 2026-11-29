-- Pick-up follows the family's standing with the school (db/013, db/118, db/182).
--
-- Before this, a pick-up pass ignored two things the office records:
--  * a guardian link ended (db/182): the parent's pass still verified, and
--    staff were told to check ID and release;
--  * a custody restriction (db/118, court order or disputed guardianship):
--    the restricted parent kept their pass, issued new ones, saw the pick-up
--    log and was told who collected the child.
-- And a parent could issue a pass for the other parent's guardian row.
--
-- Now:
--  * eduos_pickup_family(student): a parent with an active link and no
--    custody restriction. Every family branch of the pick-up policies uses it.
--  * The lookup reports a guardian whose link has ended as 'link_ended' (the
--    release is refused) and a custody-restricted guardian as do-not-release
--    (refused, and the office is alerted). Any custody restriction on the
--    learner is a custody order staff must acknowledge before releasing to
--    anyone else; the detail shown is generic, never the basis.
--  * A parent issues passes only for their own guardian row or an authorized
--    adult, and eduos_pickup_retire_passes() retires every earlier pass for
--    that adult, whoever issued it.

CREATE FUNCTION eduos_pickup_family(p_student uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(eduos_ctx_role(), '') = 'parent' AND eduos_is_linked_student(p_student)
     AND NOT eduos_custody_blocked(p_student, eduos_ctx_user())
$$;

-- Retire every live pass for an adult before a new one is issued (or when the
-- adult is revoked): school leads, or a family member allowed to manage that adult.
CREATE FUNCTION eduos_pickup_retire_passes(p_adult uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a pickup_adults; n integer;
BEGIN
  SELECT * INTO a FROM pickup_adults WHERE id = p_adult AND district_id = eduos_ctx_district();
  IF a.id IS NULL THEN RETURN 0; END IF;
  IF NOT (eduos_safety_lead(a.school_id)
          OR (eduos_pickup_family(a.student_id) AND (a.kind = 'authorized' OR a.user_id = eduos_ctx_user()))) THEN
    RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501';
  END IF;
  UPDATE pickup_tags SET revoked_at = now() WHERE adult_id = a.id AND district_id = a.district_id AND revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION eduos_pickup_ensure_guardian(p_student uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a uuid; s record; u record;
BEGIN
  IF NOT eduos_pickup_family(p_student) THEN RETURN NULL; END IF;
  SELECT id INTO a FROM pickup_adults WHERE student_id=p_student AND user_id=eduos_ctx_user() AND kind='guardian' AND status='approved';
  IF a IS NOT NULL THEN RETURN a; END IF;
  SELECT id, school_id INTO s FROM students WHERE id=p_student AND district_id=eduos_ctx_district();
  SELECT display_name INTO u FROM users WHERE id=eduos_ctx_user();
  INSERT INTO pickup_adults(district_id,school_id,student_id,user_id,full_name,relationship,kind,status,requested_by,decided_at,decision_note)
    VALUES(eduos_ctx_district(), s.school_id, p_student, eduos_ctx_user(), u.display_name, 'Guardian', 'guardian', 'approved', eduos_ctx_user(), now(), 'Linked guardian account')
    ON CONFLICT DO NOTHING RETURNING id INTO a;
  IF a IS NULL THEN  -- a pending/approved row with the same name exists: promote it
    UPDATE pickup_adults SET user_id=eduos_ctx_user(), kind='guardian', status='approved', decided_at=now(), decision_note='Linked guardian account'
     WHERE student_id=p_student AND lower(full_name)=lower(u.display_name) AND status IN ('pending','approved') RETURNING id INTO a;
  END IF;
  RETURN a;
END; $$;

CREATE OR REPLACE FUNCTION eduos_pickup_lookup(p_hash text)
RETURNS TABLE(tag_id uuid, tag_state text, adult_id uuid, adult_name text, relationship text, adult_kind text, adult_status text,
              student_id uuid, student_name text, grade_level text,
              do_not_release boolean, custody_order boolean, restriction_detail text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id,
         CASE WHEN t.revoked_at IS NOT NULL THEN 'revoked' WHEN t.expires_at <= now() THEN 'expired' ELSE 'valid' END,
         a.id, a.full_name, a.relationship, a.kind,
         -- A guardian row stands only while the guardian's link does.
         CASE WHEN a.kind = 'guardian' AND NOT EXISTS (SELECT 1 FROM student_user_links l
                WHERE l.student_id = a.student_id AND l.district_id = a.district_id AND l.user_id = a.user_id
                  AND l.status = 'active' AND l.relationship IN ('parent','guardian'))
              THEN 'link_ended' ELSE a.status END,
         s.id, s.display_name, s.grade_level,
         EXISTS(SELECT 1 FROM pickup_restrictions r WHERE r.student_id=a.student_id AND r.status='active' AND r.kind='do_not_release'
                  AND (r.adult_id=a.id OR lower(btrim(r.person_name))=lower(btrim(a.full_name))))
           OR (a.kind = 'guardian' AND a.user_id IS NOT NULL AND eduos_custody_blocked(a.student_id, a.user_id)),
         EXISTS(SELECT 1 FROM pickup_restrictions r WHERE r.student_id=a.student_id AND r.status='active' AND r.kind='custody_order')
           OR EXISTS(SELECT 1 FROM student_custody_restrictions c WHERE c.student_id=a.student_id AND c.district_id=a.district_id
                       AND c.lifted_at IS NULL AND (c.ends_on IS NULL OR c.ends_on >= current_date)),
         nullif(concat_ws(' | ',
           (SELECT string_agg(r.detail, ' | ' ORDER BY r.created_at) FROM pickup_restrictions r WHERE r.student_id=a.student_id AND r.status='active'
              AND (r.kind='custody_order' OR r.adult_id=a.id OR lower(btrim(r.person_name))=lower(btrim(a.full_name)))),
           CASE WHEN a.kind = 'guardian' AND a.user_id IS NOT NULL AND eduos_custody_blocked(a.student_id, a.user_id)
                  THEN 'A custody restriction on file names this guardian. See the office.'
                WHEN EXISTS(SELECT 1 FROM student_custody_restrictions c WHERE c.student_id=a.student_id AND c.district_id=a.district_id
                       AND c.lifted_at IS NULL AND (c.ends_on IS NULL OR c.ends_on >= current_date))
                  THEN 'A custody restriction is on file for this learner. See the office if unsure.' END), '')
    FROM pickup_tags t JOIN pickup_adults a ON a.id=t.adult_id JOIN students s ON s.id=a.student_id
   WHERE t.code_hash=p_hash AND t.district_id=eduos_ctx_district() AND t.school_id=eduos_ctx_school()
     AND eduos_ctx_role() IN ('principal','teacher')
$$;

-- Who hears about a release: active guardians without a custody restriction.
CREATE OR REPLACE FUNCTION eduos_pickup_guardians(p_student uuid) RETURNS TABLE(user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.user_id FROM student_user_links l JOIN students s ON s.id=l.student_id
   WHERE l.student_id=p_student AND l.district_id=eduos_ctx_district() AND s.school_id=eduos_ctx_school()
     AND l.status='active' AND l.relationship IN ('parent','guardian') AND eduos_ctx_role() IN ('principal','teacher')
     AND NOT eduos_custody_blocked(p_student, l.user_id)
$$;

-- The family branches of the pick-up policies.
ALTER POLICY scope_read ON pickup_adults
  USING (eduos_is_table_owner() OR eduos_safety_lead(school_id) OR eduos_pickup_family(student_id));
ALTER POLICY scope_insert ON pickup_adults
  WITH CHECK (eduos_is_table_owner() OR (requested_by=eduos_ctx_user() AND (eduos_safety_lead(school_id)
    OR (eduos_pickup_family(student_id) AND status='pending' AND kind='authorized'))));
ALTER POLICY scope_update ON pickup_adults
  USING (eduos_is_table_owner() OR eduos_safety_lead(school_id) OR eduos_pickup_family(student_id))
  WITH CHECK (eduos_is_table_owner() OR eduos_safety_lead(school_id) OR (eduos_pickup_family(student_id) AND status='revoked'));
-- A parent issues a pass for their own guardian row or an approved authorized adult, never another guardian's.
ALTER POLICY scope_insert ON pickup_tags
  WITH CHECK (eduos_is_table_owner() OR (issued_by=eduos_ctx_user() AND (eduos_safety_lead(school_id)
    OR (eduos_ctx_role()='parent' AND EXISTS(SELECT 1 FROM pickup_adults a WHERE a.id=adult_id AND a.status='approved'
          AND eduos_pickup_family(a.student_id) AND (a.kind='authorized' OR a.user_id=eduos_ctx_user()))))));
ALTER POLICY scope_read ON pickup_early_dismissals
  USING (eduos_is_table_owner() OR eduos_safety_lead(school_id) OR eduos_pickup_family(student_id)
         OR (eduos_ctx_role()='teacher' AND school_id=eduos_ctx_school()));
ALTER POLICY scope_insert ON pickup_early_dismissals
  WITH CHECK (eduos_is_table_owner() OR (requested_by=eduos_ctx_user() AND (eduos_safety_lead(school_id)
    OR (eduos_pickup_family(student_id) AND status='requested'))));
ALTER POLICY scope_update ON pickup_early_dismissals
  USING (eduos_is_table_owner() OR eduos_safety_staff(school_id) OR eduos_pickup_family(student_id))
  WITH CHECK (eduos_is_table_owner() OR eduos_safety_staff(school_id) OR (eduos_pickup_family(student_id) AND status='cancelled'));
ALTER POLICY scope_read ON pickup_events
  USING (eduos_is_table_owner() OR eduos_safety_lead(school_id) OR (eduos_ctx_role()='teacher' AND school_id=eduos_ctx_school())
         OR eduos_pickup_family(student_id));

DO $$ BEGIN
  REVOKE ALL ON FUNCTION eduos_pickup_family(uuid), eduos_pickup_retire_passes(uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eduos_app') THEN
    GRANT EXECUTE ON FUNCTION eduos_pickup_family(uuid), eduos_pickup_retire_passes(uuid) TO eduos_app;
  END IF;
END $$;
