-- SAFE-07 / TRN-08: staffed reunification custody and verified transport handoff.
-- SafetyOS manifests and pickup_events remain the incident roll call and car-release log.
-- transport_checkins remain the rider log; these rows record custody transitions only.
-- Verification and release are limited to instructional and student-services staff plus school and district leads.
-- Maintenance, lunch staff, coaches, librarians, and secretaries cannot account, verify, or release learners.
-- The active staff memberships here are teacher, nurse, counselor, and SRO; db/186 defines no aide membership role.
-- Students have no enrollment status column; active here means records_deleted_at IS NULL.

CREATE FUNCTION eduos_reunification_lead(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM users u JOIN memberships m ON m.user_id=u.id
    WHERE u.id=eduos_ctx_user() AND u.status='active'
      AND m.district_id=eduos_ctx_district() AND m.status='active'
      AND m.role=eduos_ctx_membership_role()
      AND ((eduos_ctx_role()='superintendent' AND m.role='superintendent')
        OR (eduos_ctx_role()='principal' AND m.role IN ('principal','vice_principal')
          AND m.school_id=p_school AND eduos_ctx_school()=p_school))
  )
$$;
REVOKE ALL ON FUNCTION eduos_reunification_lead(uuid) FROM PUBLIC;

CREATE FUNCTION eduos_reunification_staff(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_reunification_lead(p_school) OR EXISTS (
    SELECT 1 FROM users u JOIN memberships m ON m.user_id=u.id
    WHERE u.id=eduos_ctx_user() AND u.status='active'
      AND m.district_id=eduos_ctx_district() AND m.school_id=p_school AND m.status='active'
      AND m.role=eduos_ctx_membership_role()
      AND (m.role=eduos_ctx_role() OR (eduos_ctx_role()='principal' AND m.role='vice_principal'))
      AND m.role IN ('teacher','nurse','counselor','sro')
  )
$$;
REVOKE ALL ON FUNCTION eduos_reunification_staff(uuid) FROM PUBLIC;

CREATE FUNCTION eduos_reunification_driver(p_run uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_ctx_role()='driver' AND EXISTS (
    SELECT 1 FROM transport_runs r
    JOIN memberships m ON m.user_id=eduos_ctx_user() AND m.district_id=r.district_id
      AND m.school_id=r.school_id AND m.role='driver' AND m.role=eduos_ctx_membership_role() AND m.status='active'
    JOIN users u ON u.id=m.user_id AND u.status='active'
    WHERE r.id=p_run AND r.district_id=eduos_ctx_district()
      AND r.driver_user_id=eduos_ctx_user() AND r.status='in_progress'
  )
$$;
REVOKE ALL ON FUNCTION eduos_reunification_driver(uuid) FROM PUBLIC;

CREATE FUNCTION eduos_transport_handoff_can_board(p_run uuid, p_student uuid, p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_reunification_staff(p_school) AND EXISTS (
    SELECT 1 FROM transport_runs r JOIN transport_rider_assignments a
      ON a.district_id=r.district_id AND a.school_id=r.school_id AND a.route_id=r.route_id
      AND a.student_id=p_student AND a.revoked_at IS NULL
    JOIN students s ON s.id=a.student_id AND s.district_id=a.district_id
      AND s.school_id=a.school_id AND s.records_deleted_at IS NULL
    WHERE r.id=p_run AND r.district_id=eduos_ctx_district() AND r.school_id=p_school AND r.status='in_progress'
  )
$$;
REVOKE ALL ON FUNCTION eduos_transport_handoff_can_board(uuid,uuid,uuid) FROM PUBLIC;

CREATE FUNCTION eduos_release_adult_ok(p_student uuid, p_adult uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM pickup_adults a JOIN students s ON s.id=a.student_id
    WHERE a.id=p_adult AND a.student_id=p_student AND a.district_id=eduos_ctx_district()
      AND a.status='approved'
      AND s.district_id=a.district_id AND s.school_id=a.school_id AND s.records_deleted_at IS NULL
      AND (eduos_reunification_staff(a.school_id) OR EXISTS (
        SELECT 1 FROM memberships dm JOIN users du ON du.id=dm.user_id AND du.status='active'
        WHERE dm.user_id=eduos_ctx_user() AND dm.district_id=a.district_id AND dm.school_id=a.school_id
          AND dm.role='driver' AND dm.role=eduos_ctx_membership_role() AND dm.status='active'
      ))
      AND (a.kind<>'guardian' OR EXISTS (
        SELECT 1 FROM student_user_links l WHERE l.student_id=p_student AND l.user_id=a.user_id
          AND l.status='active' AND l.relationship IN ('parent','guardian')
      ))
      AND NOT EXISTS (SELECT 1 FROM pickup_restrictions r WHERE r.student_id=p_student
        AND r.adult_id=p_adult AND r.kind='do_not_release' AND r.status='active')
      AND (a.user_id IS NULL OR NOT eduos_custody_blocked(p_student,a.user_id))
  )
$$;
REVOKE ALL ON FUNCTION eduos_release_adult_ok(uuid,uuid) FROM PUBLIC;

CREATE FUNCTION eduos_reunification_custody_order(p_student uuid, p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM student_custody_restrictions c
    JOIN students s ON s.id=c.student_id AND s.district_id=c.district_id
    WHERE c.student_id=p_student AND c.district_id=eduos_ctx_district() AND s.school_id=p_school AND c.lifted_at IS NULL
      AND eduos_custody_in_force(c.school_id,c.ends_on))
$$;
REVOKE ALL ON FUNCTION eduos_reunification_custody_order(uuid,uuid) FROM PUBLIC;

-- Definer access is needed because pickup_adults scope_read excludes counselors, nurses, and SROs.
-- This staff-gated, school-pinned helper returns approved adults only, never restriction details.
CREATE FUNCTION eduos_reunification_adults(p_student uuid, p_school uuid)
RETURNS TABLE(id uuid, name text, relationship text, kind text, eligible boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- SECURITY DEFINER is needed because pickup_adults RLS hides rows from school staff.
  -- This function returns approved adult choices only after checking the caller's active staff membership.
  SELECT a.id,a.full_name,a.relationship,a.kind,eduos_release_adult_ok(p_student,a.id)
  FROM pickup_adults a JOIN students s ON s.id=a.student_id AND s.district_id=a.district_id AND s.school_id=a.school_id
  WHERE a.student_id=p_student AND a.district_id=eduos_ctx_district() AND a.school_id=p_school AND a.status='approved'
    AND s.records_deleted_at IS NULL AND eduos_reunification_staff(a.school_id)
$$;
REVOKE ALL ON FUNCTION eduos_reunification_adults(uuid,uuid) FROM PUBLIC;

CREATE TABLE reunification_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  incident_id uuid,
  site_label text NOT NULL CHECK (
    site_label = btrim(site_label)
    AND length(site_label) BETWEEN 1 AND 120
  ),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
  opened_by uuid NOT NULL REFERENCES users(id),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES users(id),
  closed_at timestamptz,
  CHECK ((status = 'closed') = (closed_at IS NOT NULL)
    AND (status = 'closed') = (closed_by IS NOT NULL)),
  CHECK (closed_at IS NULL OR (closed_at >= opened_at AND closed_at <= now())),
  CHECK (opened_at <= now()),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, incident_id) REFERENCES safety_incidents(district_id, id),
  UNIQUE (district_id, school_id, id)
);
ALTER TABLE students ADD CONSTRAINT students_district_school_id_221 UNIQUE(district_id,school_id,id);
CREATE UNIQUE INDEX reunification_one_active_school ON reunification_events(district_id,school_id) WHERE status='active';

CREATE TABLE reunification_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  event_id uuid NOT NULL,
  student_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'accounted'
    CHECK (status IN ('accounted','guardian_verified','released','exception','transferred')),
  accounted_by uuid NOT NULL REFERENCES users(id),
  accounted_at timestamptz NOT NULL DEFAULT now(),
  pickup_adult_id uuid,
  guardian_user_id uuid REFERENCES users(id),
  verification_method text CHECK (
    verification_method IS NULL OR verification_method IN ('photo_id','pickup_pass','known_to_staff')
  ),
  verified_by uuid REFERENCES users(id),
  verified_at timestamptz,
  id_checked boolean NOT NULL DEFAULT false,
  custody_acknowledged boolean NOT NULL DEFAULT false,
  released_by uuid REFERENCES users(id),
  released_at timestamptz,
  exception_note text,
  transfer_note text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'exception') = (exception_note IS NOT NULL)),
  CHECK ((status = 'transferred') = (transfer_note IS NOT NULL)),
  CHECK (exception_note IS NULL OR length(btrim(exception_note)) BETWEEN 1 AND 500),
  CHECK (transfer_note IS NULL OR length(btrim(transfer_note)) BETWEEN 1 AND 500),
  CHECK (accounted_at <= now()),
  CHECK (verified_at IS NULL OR (verified_at >= accounted_at AND verified_at <= now())),
  CHECK (released_at IS NULL OR (released_at >= verified_at AND released_at <= now())),
  CHECK (status NOT IN ('guardian_verified','released')
    OR verification_method IN ('photo_id','pickup_pass','known_to_staff')),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, school_id, event_id) REFERENCES reunification_events(district_id, school_id, id),
  FOREIGN KEY (district_id, school_id, student_id) REFERENCES students(district_id, school_id, id),
  FOREIGN KEY (district_id, pickup_adult_id) REFERENCES pickup_adults(district_id, id),
  UNIQUE (event_id, student_id)
);

CREATE TABLE transport_handoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  run_id uuid NOT NULL,
  route_id uuid NOT NULL,
  service_date date NOT NULL,
  student_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'boarded'
    CHECK (status IN ('boarded','released_to_guardian','returned_to_school')),
  school_staff_id uuid NOT NULL REFERENCES users(id),
  driver_user_id uuid NOT NULL REFERENCES users(id),
  boarded_at timestamptz NOT NULL DEFAULT now(),
  pickup_adult_id uuid,
  guardian_user_id uuid REFERENCES users(id),
  verification_method text CHECK (
    verification_method IS NULL OR verification_method IN ('photo_id','pickup_pass','known_to_staff')
  ),
  id_checked boolean NOT NULL DEFAULT false,
  custody_acknowledged boolean NOT NULL DEFAULT false,
  released_at timestamptz,
  returned_at timestamptz,
  received_by_staff_id uuid REFERENCES users(id),
  return_note text CHECK (return_note IS NULL OR length(btrim(return_note)) BETWEEN 1 AND 500),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (boarded_at <= now()),
  CHECK (released_at IS NULL OR (released_at >= boarded_at AND released_at <= now())),
  CHECK (returned_at IS NULL OR (returned_at >= boarded_at AND returned_at <= now())),
  CHECK (status <> 'released_to_guardian'
    OR verification_method IN ('photo_id','pickup_pass','known_to_staff')),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, run_id) REFERENCES transport_runs(district_id, id),
  FOREIGN KEY (district_id, school_id, student_id) REFERENCES students(district_id, school_id, id),
  FOREIGN KEY (district_id, pickup_adult_id) REFERENCES pickup_adults(district_id, id),
  UNIQUE (run_id, student_id)
);
CREATE UNIQUE INDEX transport_handoffs_one_boarded_per_day
  ON transport_handoffs(district_id,student_id,service_date) WHERE status='boarded';

CREATE FUNCTION eduos_reunification_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev reunification_events%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME='reunification_events' THEN
    IF TG_OP='INSERT' THEN
      IF NEW.opened_by IS DISTINCT FROM eduos_ctx_user() OR NEW.status<>'active'
        OR NOT eduos_reunification_lead(NEW.school_id) THEN
        RAISE EXCEPTION 'invalid event insert' USING ERRCODE='23514';
      END IF;
      IF NEW.incident_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM safety_incidents i
        WHERE i.id=NEW.incident_id AND i.district_id=NEW.district_id AND i.school_id=NEW.school_id
      ) THEN
        RAISE EXCEPTION 'incident school mismatch' USING ERRCODE='23514';
      END IF;
    ELSE
      IF OLD.status='closed' OR NEW.status<>'closed' OR NEW.closed_by IS DISTINCT FROM eduos_ctx_user()
        OR NOT eduos_reunification_lead(NEW.school_id)
        OR ROW(NEW.district_id,NEW.school_id,NEW.incident_id,NEW.site_label,NEW.opened_by,NEW.opened_at) IS DISTINCT FROM ROW(OLD.district_id,OLD.school_id,OLD.incident_id,OLD.site_label,OLD.opened_by,OLD.opened_at)
        THEN RAISE EXCEPTION 'invalid event transition' USING ERRCODE='23514'; END IF;
      IF EXISTS (
        SELECT 1 FROM reunification_records r
        WHERE r.event_id=OLD.id AND r.status IN ('accounted','guardian_verified')
      ) THEN
        RAISE EXCEPTION 'records still open' USING ERRCODE='23514';
      END IF;
    END IF;
  ELSE
    -- Serialize record writes with event closure; the closer holds this same row lock.
    SELECT * INTO ev FROM reunification_events WHERE id=NEW.event_id FOR UPDATE;
    IF NOT FOUND OR ev.status<>'active' THEN RAISE EXCEPTION 'event closed' USING ERRCODE='23514'; END IF;
    IF TG_OP='INSERT' THEN
      IF NEW.status<>'accounted' OR NEW.accounted_by<>eduos_ctx_user()
        OR NOT eduos_reunification_staff(NEW.school_id)
        OR NEW.pickup_adult_id IS NOT NULL OR NEW.guardian_user_id IS NOT NULL
        OR NEW.verified_by IS NOT NULL OR NEW.verified_at IS NOT NULL
        OR NEW.released_by IS NOT NULL OR NEW.released_at IS NOT NULL
        OR NEW.exception_note IS NOT NULL OR NEW.transfer_note IS NOT NULL THEN
        RAISE EXCEPTION 'invalid record insert' USING ERRCODE='23514';
      END IF;
    ELSE
      IF OLD.status IN ('released','transferred')
        OR ROW(NEW.district_id,NEW.school_id,NEW.event_id,NEW.student_id,NEW.accounted_by,NEW.accounted_at)
          IS DISTINCT FROM ROW(OLD.district_id,OLD.school_id,OLD.event_id,OLD.student_id,OLD.accounted_by,OLD.accounted_at)
        THEN RAISE EXCEPTION 'invalid record transition' USING ERRCODE='23514'; END IF;
      IF OLD.status='accounted' AND (NEW.released_by IS NOT NULL OR NEW.released_at IS NOT NULL)
        OR NEW.status<>'released' AND (NEW.released_by IS NOT NULL OR NEW.released_at IS NOT NULL)
        OR OLD.status='guardian_verified' AND ROW(NEW.pickup_adult_id,NEW.guardian_user_id,NEW.verification_method,NEW.verified_by,NEW.verified_at,NEW.id_checked)
          IS DISTINCT FROM ROW(OLD.pickup_adult_id,OLD.guardian_user_id,OLD.verification_method,OLD.verified_by,OLD.verified_at,OLD.id_checked)
        OR OLD.status='accounted' AND NEW.status<>'guardian_verified' AND (NEW.verified_by IS NOT NULL OR NEW.verified_at IS NOT NULL)
        THEN RAISE EXCEPTION 'invalid record transition' USING ERRCODE='23514'; END IF;
      IF NEW.status IN ('exception','transferred')
        AND ROW(NEW.pickup_adult_id,NEW.guardian_user_id,NEW.verification_method,NEW.verified_by,NEW.verified_at,
          NEW.id_checked,NEW.custody_acknowledged)
          IS DISTINCT FROM ROW(OLD.pickup_adult_id,OLD.guardian_user_id,OLD.verification_method,OLD.verified_by,OLD.verified_at,
          OLD.id_checked,OLD.custody_acknowledged)
        THEN RAISE EXCEPTION 'invalid record transition' USING ERRCODE='23514'; END IF;
      IF OLD.status='accounted' AND NEW.status='guardian_verified'
        AND (NEW.verified_by IS DISTINCT FROM eduos_ctx_user() OR NOT eduos_reunification_staff(NEW.school_id)
          OR NOT eduos_release_adult_ok(NEW.student_id,NEW.pickup_adult_id) OR NOT NEW.id_checked
          OR NEW.verification_method IS NULL
          OR NEW.verification_method NOT IN ('photo_id','pickup_pass','known_to_staff')
          OR NEW.verified_at IS NULL OR NEW.verified_at>now())
        THEN RAISE EXCEPTION 'invalid adult verification' USING ERRCODE='23514';
      ELSIF OLD.status='accounted' AND NEW.status='guardian_verified' THEN
        NEW.guardian_user_id := (SELECT user_id FROM pickup_adults WHERE id=NEW.pickup_adult_id);
      END IF;
      IF NEW.pickup_adult_id IS NOT NULL THEN
        NEW.guardian_user_id := (SELECT user_id FROM pickup_adults WHERE id=NEW.pickup_adult_id);
      ELSIF NEW.status IN ('guardian_verified','released') THEN
        RAISE EXCEPTION 'invalid adult verification' USING ERRCODE='23514';
      ELSE
        NEW.guardian_user_id := NULL;
      END IF;
      IF NEW.status='released' AND (OLD.status<>'guardian_verified'
        OR NEW.released_by IS DISTINCT FROM eduos_ctx_user()
        OR NOT eduos_reunification_staff(NEW.school_id)
        OR OLD.verified_at IS NULL OR NEW.released_at IS NULL OR NEW.released_at>now())
        THEN RAISE EXCEPTION 'invalid release actor' USING ERRCODE='23514'; END IF;
      IF NEW.status='released' AND NOT eduos_release_adult_ok(NEW.student_id,NEW.pickup_adult_id)
        THEN RAISE EXCEPTION 'invalid release adult' USING ERRCODE='23514'; END IF;
      IF NEW.status='released' AND EXISTS (
        SELECT 1 FROM student_custody_restrictions c WHERE c.student_id=NEW.student_id AND c.lifted_at IS NULL
          AND eduos_custody_in_force(c.school_id,c.ends_on)) AND NOT NEW.custody_acknowledged
        THEN RAISE EXCEPTION 'custody acknowledgement required' USING ERRCODE='23514'; END IF;
      IF NEW.pickup_adult_id IS DISTINCT FROM OLD.pickup_adult_id
        AND NEW.pickup_adult_id IS NOT NULL
        AND NOT eduos_release_adult_ok(NEW.student_id,NEW.pickup_adult_id)
        THEN RAISE EXCEPTION 'invalid adult verification' USING ERRCODE='23514'; END IF;
      IF NEW.status NOT IN ('guardian_verified','released','exception','transferred')
        OR OLD.status NOT IN ('accounted','guardian_verified') THEN
        RAISE EXCEPTION 'invalid record transition' USING ERRCODE='23514';
      END IF;
    END IF;
    NEW.updated_at=now();
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_reunification_guard() FROM PUBLIC;
CREATE TRIGGER reunification_events_guard BEFORE INSERT OR UPDATE ON reunification_events FOR EACH ROW EXECUTE FUNCTION eduos_reunification_guard();
CREATE TRIGGER reunification_records_guard BEFORE INSERT OR UPDATE ON reunification_records FOR EACH ROW EXECUTE FUNCTION eduos_reunification_guard();

CREATE FUNCTION eduos_transport_handoff_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r transport_runs%ROWTYPE;
BEGIN
  SELECT * INTO r FROM transport_runs WHERE id=NEW.run_id AND district_id=NEW.district_id FOR SHARE;
  IF NOT FOUND OR r.school_id<>NEW.school_id OR r.route_id<>NEW.route_id
    OR r.service_date<>NEW.service_date OR r.driver_user_id<>NEW.driver_user_id THEN
    RAISE EXCEPTION 'run mismatch' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND NEW.status='released_to_guardian' AND r.status<>'in_progress' THEN
    RAISE EXCEPTION 'run not in progress' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.status<>'boarded' OR NEW.school_staff_id<>eduos_ctx_user()
      OR NOT eduos_reunification_staff(NEW.school_id) OR r.status<>'in_progress'
      OR NOT EXISTS (
        SELECT 1 FROM transport_rider_assignments a
        WHERE a.district_id=NEW.district_id AND a.school_id=NEW.school_id
          AND a.route_id=NEW.route_id AND a.student_id=NEW.student_id AND a.revoked_at IS NULL
      ) THEN
      RAISE EXCEPTION 'invalid boarding' USING ERRCODE='23514';
    END IF;
  ELSE
    -- Runs have no school/route/date immutability rule, so recheck the copied identity on each transition.
    IF OLD.status<>'boarded'
      OR ROW(NEW.id,NEW.district_id,NEW.school_id,NEW.run_id,NEW.route_id,NEW.service_date,
        NEW.student_id,NEW.school_staff_id,NEW.driver_user_id,NEW.boarded_at)
        IS DISTINCT FROM ROW(OLD.id,OLD.district_id,OLD.school_id,OLD.run_id,OLD.route_id,OLD.service_date,
          OLD.student_id,OLD.school_staff_id,OLD.driver_user_id,OLD.boarded_at)
      THEN
      RAISE EXCEPTION 'invalid handoff transition' USING ERRCODE='23514';
    END IF;
    IF NEW.status='released_to_guardian' AND (eduos_ctx_user()<>r.driver_user_id OR NOT eduos_reunification_driver(NEW.run_id)) THEN
      RAISE EXCEPTION 'invalid handoff driver' USING ERRCODE='23514';
    ELSIF NEW.status='released_to_guardian' AND (NEW.released_at IS NULL OR NEW.released_at>now() OR NEW.released_at<NEW.boarded_at) THEN
      RAISE EXCEPTION 'invalid handoff timestamp' USING ERRCODE='23514';
    ELSIF NEW.status='released_to_guardian' AND (NOT NEW.id_checked
      OR NEW.verification_method IS NULL
      OR NEW.verification_method NOT IN ('photo_id','pickup_pass','known_to_staff')
      OR NOT eduos_release_adult_ok(NEW.student_id,NEW.pickup_adult_id)) THEN
      RAISE EXCEPTION 'invalid handoff adult' USING ERRCODE='23514';
    ELSIF NEW.status='released_to_guardian' AND EXISTS (
      SELECT 1 FROM student_custody_restrictions c WHERE c.student_id=NEW.student_id AND c.lifted_at IS NULL
        AND eduos_custody_in_force(c.school_id,c.ends_on)) AND NOT NEW.custody_acknowledged THEN
      RAISE EXCEPTION 'custody acknowledgement required' USING ERRCODE='23514';
    ELSIF NEW.status='released_to_guardian' AND (NEW.returned_at IS NOT NULL OR NEW.received_by_staff_id IS NOT NULL OR NEW.return_note IS NOT NULL) THEN
      RAISE EXCEPTION 'invalid handoff release' USING ERRCODE='23514';
    ELSIF NEW.status='returned_to_school' AND (NEW.received_by_staff_id IS DISTINCT FROM eduos_ctx_user()
      OR NOT eduos_reunification_staff(NEW.school_id)
      OR NEW.returned_at IS NULL OR NEW.returned_at>now() OR NEW.returned_at<NEW.boarded_at
      OR NEW.pickup_adult_id IS NOT NULL OR NEW.guardian_user_id IS NOT NULL OR NEW.verification_method IS NOT NULL
      OR NEW.id_checked OR NEW.custody_acknowledged OR NEW.released_at IS NOT NULL) THEN
      RAISE EXCEPTION 'invalid handoff return' USING ERRCODE='23514';
    ELSIF NEW.status NOT IN ('released_to_guardian','returned_to_school') THEN
      RAISE EXCEPTION 'invalid handoff transition' USING ERRCODE='23514';
    END IF;
    IF NEW.status='released_to_guardian' THEN
      NEW.guardian_user_id := (SELECT user_id FROM pickup_adults WHERE id=NEW.pickup_adult_id);
    ELSE
      NEW.guardian_user_id := NULL;
    END IF;
  END IF;
  NEW.updated_at=now(); RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_transport_handoff_guard() FROM PUBLIC;
CREATE TRIGGER transport_handoff_guard BEFORE INSERT OR UPDATE ON transport_handoffs FOR EACH ROW EXECUTE FUNCTION eduos_transport_handoff_guard();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['reunification_events','reunification_records','transport_handoffs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (eduos_is_table_owner() OR district_id=eduos_ctx_district()) WITH CHECK (eduos_is_table_owner() OR district_id=eduos_ctx_district())',t);
    PERFORM eduos_close_to_chief_of_staff(t);
  END LOOP;
END $$;
CREATE POLICY reunification_events_read ON reunification_events AS RESTRICTIVE FOR SELECT
USING (eduos_is_table_owner() OR eduos_reunification_staff(school_id));
CREATE POLICY reunification_events_insert ON reunification_events AS RESTRICTIVE FOR INSERT
WITH CHECK (eduos_reunification_lead(school_id) AND opened_by=eduos_ctx_user());
CREATE POLICY reunification_events_update ON reunification_events AS RESTRICTIVE FOR UPDATE
USING (eduos_is_table_owner() OR eduos_reunification_lead(school_id))
WITH CHECK (eduos_reunification_lead(school_id) AND closed_by=eduos_ctx_user());
CREATE POLICY reunification_records_read ON reunification_records AS RESTRICTIVE FOR SELECT USING (
  eduos_reunification_staff(school_id) OR eduos_pickup_family(student_id)
);
CREATE POLICY reunification_records_insert ON reunification_records AS RESTRICTIVE FOR INSERT
WITH CHECK (
  eduos_reunification_staff(school_id)
  AND accounted_by=eduos_ctx_user()
  AND status='accounted'
  AND EXISTS (SELECT 1 FROM reunification_events e WHERE e.id=reunification_records.event_id
    AND e.district_id=reunification_records.district_id AND e.school_id=reunification_records.school_id AND e.status='active')
  AND EXISTS (
    SELECT 1 FROM students s
    WHERE s.id=reunification_records.student_id
      AND s.district_id=reunification_records.district_id
      AND s.school_id=reunification_records.school_id
      AND s.records_deleted_at IS NULL
  )
);
CREATE POLICY reunification_records_update ON reunification_records AS RESTRICTIVE FOR UPDATE
USING (eduos_reunification_staff(school_id))
WITH CHECK (
  eduos_reunification_staff(school_id)
  AND EXISTS (SELECT 1 FROM reunification_events e WHERE e.id=event_id
    AND e.district_id=reunification_records.district_id AND e.school_id=reunification_records.school_id AND e.status='active')
  AND (
    (status='guardian_verified' AND verified_by=eduos_ctx_user() AND id_checked
      AND verification_method IN ('photo_id','pickup_pass','known_to_staff')
      AND verified_at IS NOT NULL AND verified_at>=accounted_at AND verified_at<=now()
      AND pickup_adult_id IS NOT NULL AND eduos_release_adult_ok(student_id,pickup_adult_id))
    OR (status='released' AND released_by=eduos_ctx_user() AND id_checked
      AND verification_method IN ('photo_id','pickup_pass','known_to_staff')
      AND released_at IS NOT NULL AND released_at>=verified_at AND released_at<=now()
      AND pickup_adult_id IS NOT NULL AND eduos_release_adult_ok(student_id,pickup_adult_id)
      AND (NOT eduos_reunification_custody_order(student_id,school_id) OR custody_acknowledged))
    OR (status IN ('exception','transferred') AND eduos_reunification_staff(school_id))
  )
);
CREATE POLICY transport_handoffs_read ON transport_handoffs AS RESTRICTIVE FOR SELECT USING (
  eduos_reunification_staff(school_id) OR eduos_reunification_driver(run_id) OR eduos_pickup_family(student_id)
);
CREATE POLICY transport_handoffs_insert ON transport_handoffs AS RESTRICTIVE FOR INSERT WITH CHECK (
  eduos_reunification_staff(school_id) AND school_staff_id=eduos_ctx_user()
  AND eduos_transport_handoff_can_board(run_id,student_id,school_id)
  AND EXISTS(SELECT 1 FROM transport_runs r WHERE r.id=transport_handoffs.run_id
    AND r.district_id=transport_handoffs.district_id AND r.school_id=transport_handoffs.school_id
    AND r.status='in_progress' AND r.route_id=transport_handoffs.route_id
    AND r.service_date=transport_handoffs.service_date AND r.driver_user_id=transport_handoffs.driver_user_id)
);
CREATE POLICY transport_handoffs_update ON transport_handoffs AS RESTRICTIVE FOR UPDATE
USING (status='boarded' AND (eduos_reunification_staff(school_id) OR eduos_reunification_driver(run_id)))
WITH CHECK (
  (status='released_to_guardian' AND eduos_reunification_driver(run_id)
    AND eduos_ctx_user()=driver_user_id AND pickup_adult_id IS NOT NULL
    AND verification_method IN ('photo_id','pickup_pass','known_to_staff')
    AND id_checked AND released_at IS NOT NULL AND released_at>=boarded_at AND released_at<=now()
    AND eduos_release_adult_ok(student_id,pickup_adult_id)
    AND (NOT eduos_reunification_custody_order(student_id,school_id) OR custody_acknowledged))
  OR (status='returned_to_school' AND eduos_reunification_staff(school_id)
    AND eduos_ctx_user()=received_by_staff_id AND received_by_staff_id IS NOT NULL
    AND returned_at IS NOT NULL AND returned_at>=boarded_at AND returned_at<=now())
);
