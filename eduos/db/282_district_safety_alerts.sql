-- SAFE-06 slice 1 (docs/SAFE-06-DISTRICT-COMMUNICATION-REQUIREMENTS.md, owner answers 8-9 December):
-- a district-owned alert sent to chosen schools (or all). The superintendent and a safety lead the
-- superintendent names can start and clear it. It sits BESIDE any school incident: it never creates,
-- changes or ends a school's incident, and only the district clears it.
--
-- The runtime role has no direct grant on the alert tables: every read and write goes through the
-- SECURITY DEFINER functions below, which test roles with eduos_ctx_role() and never call a helper
-- that trusts the table owner.
--
-- shortcut: no free text (the message is a code from a fixed list in src/district-alert-model.js);
-- no automatic end for weather alerts (the district clears it); no notifications, administrative
-- notices to other schools, snow-day or in-service notices, school list extensions or private-school
-- declaration. Those come in later slices.

CREATE TABLE district_safety_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  user_id uuid NOT NULL REFERENCES users(id),
  named_by uuid NOT NULL REFERENCES users(id),
  named_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  removed_by uuid REFERENCES users(id),
  removed_at timestamptz,
  CHECK ((removed_at IS NULL) = (removed_by IS NULL))
);
CREATE UNIQUE INDEX district_safety_leads_active ON district_safety_leads(district_id, user_id) WHERE removed_at IS NULL;

CREATE TABLE district_safety_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  message_code text NOT NULL CHECK (message_code IN ('weather', 'intruder', 'utility_outage', 'secure_area')),
  is_drill boolean NOT NULL DEFAULT false,
  all_schools boolean NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cleared')),
  started_by uuid NOT NULL REFERENCES users(id),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  cleared_by uuid REFERENCES users(id),
  cleared_at timestamptz,
  CHECK ((status = 'cleared') = (cleared_by IS NOT NULL AND cleared_at IS NOT NULL))
);
-- A double click or a second sender cannot start the same live alert twice.
CREATE UNIQUE INDEX district_safety_alerts_one_live ON district_safety_alerts(district_id, message_code, is_drill) WHERE status = 'active';

CREATE TABLE district_safety_alert_schools (
  alert_id uuid NOT NULL REFERENCES district_safety_alerts(id),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  PRIMARY KEY (alert_id, school_id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['district_safety_leads', 'district_safety_alerts', 'district_safety_alert_schools'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
      WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district())$p$, t);
  END LOOP;
END $$;

-- The chief of staff and volunteers get no direct access to these tables (they hold no safety permission).
DO $$
BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('district_safety_leads');
    PERFORM eduos_close_to_chief_of_staff('district_safety_alerts');
    PERFORM eduos_close_to_chief_of_staff('district_safety_alert_schools');
  END IF;
END $$;

-- May the caller start and clear district alerts: the superintendent, or a named safety lead acting in a
-- staff role. Parents and students never qualify, even if the same account is named.
CREATE FUNCTION eduos_district_alert_sender() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_ctx_role() = 'superintendent'
      OR (coalesce(eduos_ctx_role(), 'pupil') IN ('principal', 'vice_principal')
          AND EXISTS (SELECT 1 FROM district_safety_leads l
                       WHERE l.district_id = eduos_ctx_district() AND l.user_id = eduos_ctx_user() AND l.removed_at IS NULL))
$$;

-- The superintendent names or removes a safety lead. The person must hold a staff membership in the district.
CREATE FUNCTION eduos_district_safety_lead_set(p_user uuid, p_on boolean) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF eduos_ctx_role() IS DISTINCT FROM 'superintendent' THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF p_on THEN
    IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.district_id = eduos_ctx_district() AND m.user_id = p_user AND m.status = 'active'
                    AND m.role IN ('principal', 'vice_principal')) THEN
      RAISE EXCEPTION 'not_eligible' USING ERRCODE = '22023';
    END IF;
    SELECT id INTO v_id FROM district_safety_leads WHERE district_id = eduos_ctx_district() AND user_id = p_user AND removed_at IS NULL;
    IF v_id IS NULL THEN
      INSERT INTO district_safety_leads(district_id, user_id, named_by) VALUES (eduos_ctx_district(), p_user, eduos_ctx_user()) RETURNING id INTO v_id;
    END IF;
  ELSE
    UPDATE district_safety_leads SET removed_by = eduos_ctx_user(), removed_at = clock_timestamp()
     WHERE district_id = eduos_ctx_district() AND user_id = p_user AND removed_at IS NULL RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END $$;

CREATE FUNCTION eduos_district_safety_leads() RETURNS TABLE (user_id uuid, name text, named_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.user_id, u.display_name, l.named_at FROM district_safety_leads l JOIN users u ON u.id = l.user_id
   WHERE eduos_ctx_role() = 'superintendent' AND l.district_id = eduos_ctx_district() AND l.removed_at IS NULL ORDER BY u.display_name
$$;

-- Start an alert. p_schools null or empty means every school in the district. Returns the new id, or
-- null when the same live alert already exists (the caller turns that into a 409).
CREATE FUNCTION eduos_district_alert_start(p_code text, p_drill boolean, p_schools uuid[]) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid; v_all boolean := coalesce(cardinality(p_schools), 0) = 0; v_ids uuid[];
BEGIN
  IF NOT eduos_district_alert_sender() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF v_all THEN
    SELECT array_agg(s.id) INTO v_ids FROM schools s WHERE s.district_id = eduos_ctx_district();
  ELSE
    SELECT array_agg(DISTINCT s.id) INTO v_ids FROM schools s WHERE s.district_id = eduos_ctx_district() AND s.id = ANY(p_schools);
    IF coalesce(cardinality(v_ids), 0) <> (SELECT count(DISTINCT x) FROM unnest(p_schools) x) THEN RAISE EXCEPTION 'unknown_school' USING ERRCODE = '22023'; END IF;
  END IF;
  IF coalesce(cardinality(v_ids), 0) = 0 THEN RAISE EXCEPTION 'no_schools' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM district_safety_alerts a WHERE a.district_id = eduos_ctx_district() AND a.message_code = p_code AND a.is_drill = p_drill AND a.status = 'active') THEN
    RETURN NULL;
  END IF;
  INSERT INTO district_safety_alerts(district_id, message_code, is_drill, all_schools, started_by)
    VALUES (eduos_ctx_district(), p_code, p_drill, v_all, eduos_ctx_user()) RETURNING id INTO v_id;
  INSERT INTO district_safety_alert_schools(alert_id, district_id, school_id) SELECT v_id, eduos_ctx_district(), x FROM unnest(v_ids) x;
  RETURN v_id;
END $$;

-- Clear an alert. Only the district's senders; a school can never clear it.
CREATE FUNCTION eduos_district_alert_clear(p_alert uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT eduos_district_alert_sender() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  UPDATE district_safety_alerts SET status = 'cleared', cleared_by = eduos_ctx_user(), cleared_at = clock_timestamp()
   WHERE id = p_alert AND district_id = eduos_ctx_district() AND status = 'active';
  RETURN FOUND;
END $$;

-- Live alerts the caller may see: senders see all of the district's; a parent sees alerts that include a
-- school where their linked child is enrolled; everyone else sees alerts that include their own school.
CREATE FUNCTION eduos_district_alerts_for_me() RETURNS TABLE (id uuid, message_code text, is_drill boolean, all_schools boolean, started_at timestamptz, school_ids uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.id, a.message_code, a.is_drill, a.all_schools, a.started_at,
         (SELECT array_agg(x.school_id ORDER BY x.school_id) FROM district_safety_alert_schools x WHERE x.alert_id = a.id)
    FROM district_safety_alerts a
   WHERE a.district_id = eduos_ctx_district() AND a.status = 'active'
     AND (eduos_district_alert_sender()
          OR (eduos_ctx_role() = 'parent' AND EXISTS (
                SELECT 1 FROM district_safety_alert_schools x JOIN students s ON s.school_id = x.school_id AND s.district_id = x.district_id
                  JOIN student_user_links l ON l.student_id = s.id AND l.district_id = s.district_id
                 WHERE x.alert_id = a.id AND l.user_id = eduos_ctx_user() AND l.status = 'active' AND l.relationship IN ('parent', 'guardian')))
          OR (coalesce(eduos_ctx_role(), 'x') <> 'parent' AND eduos_ctx_school() IS NOT NULL AND EXISTS (
                SELECT 1 FROM district_safety_alert_schools x WHERE x.alert_id = a.id AND x.school_id = eduos_ctx_school())))
   ORDER BY a.started_at
$$;

-- Nothing is executable by PUBLIC; db/runtime_grants.template.sql grants the runtime role what it needs.
REVOKE ALL ON FUNCTION eduos_district_alert_sender(), eduos_district_safety_lead_set(uuid, boolean), eduos_district_safety_leads(),
  eduos_district_alert_start(text, boolean, uuid[]), eduos_district_alert_clear(uuid), eduos_district_alerts_for_me() FROM PUBLIC;
