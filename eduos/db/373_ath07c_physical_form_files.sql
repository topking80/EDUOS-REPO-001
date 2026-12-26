-- ATH-07C. Status remains separate from the clinical file.
ALTER TABLE ho_settings ADD COLUMN physical_form_retention_days integer
  CHECK (physical_form_retention_days BETWEEN 30 AND 36500);
ALTER TABLE ho_read_log DROP CONSTRAINT IF EXISTS ho_read_log_record_type_check;
ALTER TABLE ho_read_log ADD CONSTRAINT ho_read_log_record_type_check
  CHECK (record_type IN ('visit','visit_list','family_visits','care_plans','family_care_plans','card','card_list','emergency','emergency_contacts','access_grants',
    'travel_card_list','travel_card_send','travel_cards','travel_card_follow_ups','home_athlete_cards','physical_form'));

CREATE TABLE ho_physical_forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  FOREIGN KEY (district_id,school_id) REFERENCES schools(district_id,id),
  FOREIGN KEY (district_id,student_id) REFERENCES students(district_id,id),
  uploaded_by uuid NOT NULL REFERENCES users(id),
  scanned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  mime_type text NOT NULL CHECK (mime_type IN ('application/pdf','image/png','image/jpeg')),
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  credential text CHECK (credential IN ('MD','DO','NP','PA','other')),
  waiting boolean NOT NULL,
  clearance_id uuid REFERENCES student_physical_clearances(id),
  CHECK (NOT waiting OR clearance_id IS NULL)
);
CREATE INDEX ho_physical_forms_student ON ho_physical_forms(district_id,student_id,scanned_at DESC);

CREATE TABLE ho_physical_links (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  district_id uuid NOT NULL REFERENCES districts(id),
  form_id uuid NOT NULL REFERENCES ho_physical_forms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '1 minute'
);
CREATE INDEX ho_physical_links_form ON ho_physical_links(form_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ho_physical_forms','ho_physical_links'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (eduos_is_table_owner() OR district_id=eduos_ctx_district())', t);
    EXECUTE format('CREATE POLICY definers_only ON %I AS RESTRICTIVE FOR ALL USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner())', t);
    PERFORM eduos_close_to_chief_of_staff(t::regclass);
  END LOOP;
END $$;

CREATE FUNCTION eduos_ho_form_retention(days integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_ctx_role() <> 'superintendent' OR days IS NULL THEN
    RAISE EXCEPTION 'superintendent_required' USING ERRCODE='42501';
  END IF;
  UPDATE ho_settings SET physical_form_retention_days=days, updated_by=eduos_ctx_user(), updated_at=now()
    WHERE district_id=eduos_ctx_district();
  IF NOT FOUND THEN
    INSERT INTO ho_settings(district_id,physical_form_retention_days,updated_by)
      VALUES (eduos_ctx_district(),days,eduos_ctx_user());
  END IF;
END $$;

-- The status reader also admits coaches and directors. Never use it for files.
CREATE FUNCTION eduos_physical_form_school(p_student uuid, uploading boolean) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.school_id FROM students s
  WHERE s.district_id=eduos_ctx_district() AND s.id=p_student AND (
    (uploading AND eduos_ho_guardian_of(s.id))
    OR (eduos_can_record_physical(s.school_id) AND (eduos_ctx_role()='nurse' OR EXISTS (
      SELECT FROM activity_roster_entries r JOIN school_activities a
        ON a.id=r.activity_id AND a.district_id=r.district_id AND a.school_id=r.school_id
      WHERE r.district_id=s.district_id AND r.school_id=s.school_id AND r.student_id=s.id
        AND r.status='active' AND a.kind='sport' AND a.status='published'))))
$$;

CREATE FUNCTION eduos_add_physical_form(p_student uuid, mime text, bytes integer, digest text, clinician text)
RETURNS TABLE(id uuid, waiting boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE school uuid := eduos_physical_form_school(p_student,true);
BEGIN
  IF school IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT FROM ho_settings WHERE district_id=eduos_ctx_district() AND physical_form_retention_days IS NOT NULL)
    THEN RAISE EXCEPTION 'retention_not_set'; END IF;
  RETURN QUERY INSERT INTO ho_physical_forms AS f(district_id,school_id,student_id,uploaded_by,mime_type,size_bytes,sha256,credential,waiting)
    VALUES (eduos_ctx_district(),school,p_student,eduos_ctx_user(),mime,bytes,digest,clinician,eduos_ctx_role()='parent')
    RETURNING f.id,f.waiting;
END $$;

CREATE FUNCTION eduos_physical_forms(p_student uuid)
RETURNS TABLE(id uuid, scanned_at timestamptz, mime_type text, size_bytes integer, credential text, waiting boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT id,scanned_at,mime_type,size_bytes,credential,waiting FROM ho_physical_forms
    WHERE district_id=eduos_ctx_district() AND student_id=p_student AND school_id=eduos_physical_form_school(p_student,false)
    ORDER BY scanned_at DESC
$$;

CREATE FUNCTION eduos_review_physical_form(p_form uuid, p_clearance uuid) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE ho_physical_forms f SET waiting=false, clearance_id=c.id FROM student_physical_clearances c
    WHERE f.id=p_form AND f.district_id=eduos_ctx_district() AND f.waiting
      AND f.school_id=eduos_physical_form_school(f.student_id,false)
      AND c.id=p_clearance AND c.student_id=f.student_id AND c.district_id=f.district_id AND c.school_id=f.school_id
      AND c.recorded_by=eduos_ctx_user() AND c.recorded_at>=f.scanned_at
    RETURNING f.id
$$;

CREATE FUNCTION eduos_physical_link(p_form uuid, digest text) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO ho_physical_links(token_hash,district_id,form_id,user_id)
    SELECT digest,district_id,id,eduos_ctx_user() FROM ho_physical_forms
    WHERE id=p_form AND district_id=eduos_ctx_district() AND school_id=eduos_physical_form_school(student_id,false)
    RETURNING form_id
$$;

CREATE FUNCTION eduos_open_physical_form(digest text)
RETURNS TABLE(id uuid, mime_type text, size_bytes integer, sha256 text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE f ho_physical_forms;
BEGIN
  DELETE FROM ho_physical_links l USING ho_physical_forms x
    WHERE l.token_hash=digest AND l.user_id=eduos_ctx_user() AND l.expires_at>clock_timestamp()
      AND l.district_id=eduos_ctx_district() AND x.district_id=l.district_id AND x.id=l.form_id
      AND x.school_id=eduos_physical_form_school(x.student_id,false)
    RETURNING x.* INTO f;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM eduos_ho_log(f.school_id,f.student_id,'physical_form',f.id,1);
  RETURN QUERY SELECT f.id,f.mime_type,f.size_bytes,f.sha256;
END $$;

CREATE FUNCTION eduos_retention_feature_physical_forms(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); n integer;
BEGIN
  IF eduos_ctx_role() <> '' OR d IS NULL THEN RAISE EXCEPTION 'retention_only' USING ERRCODE='42501'; END IF;
  -- Also protect direct calls during a hold, as in db/316.
  IF EXISTS (
    SELECT 1 FROM (
      SELECT DISTINCT ON (key_fingerprint) bundle
      FROM district_policy_bundles
      WHERE district_id = d
        AND bundle->>'effective_from' <= to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD')
      ORDER BY key_fingerprint, version DESC
    ) effective
    CROSS JOIN LATERAL jsonb_array_elements(effective.bundle->'policies') AS policy
    WHERE policy->>'id' = 'records.legal_hold' AND policy->'value' IS DISTINCT FROM 'false'::jsonb
  ) THEN RETURN jsonb_build_object('ho_physical_forms',0); END IF;
  DELETE FROM ho_physical_links WHERE district_id=d AND expires_at<=now();
  WITH expired AS (
    DELETE FROM ho_physical_forms f USING ho_settings s
      WHERE f.district_id=d AND s.district_id=d AND NOT eduos_history_on_hold(d,f.student_id)
        AND f.scanned_at < now()-make_interval(days=>s.physical_form_retention_days)
      RETURNING f.id
  )
  INSERT INTO storage_deletions(district_id,storage_key,reason)
    SELECT d,'health/'||d||'/physicals/'||id,'learner_records_deleted' FROM expired;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('ho_physical_forms',n);
END $$;

REVOKE ALL ON FUNCTION eduos_ho_form_retention(integer), eduos_physical_form_school(uuid,boolean),
  eduos_add_physical_form(uuid,text,integer,text,text), eduos_physical_forms(uuid), eduos_review_physical_form(uuid,uuid),
  eduos_physical_link(uuid,text), eduos_open_physical_form(text), eduos_retention_feature_physical_forms(jsonb) FROM PUBLIC;
