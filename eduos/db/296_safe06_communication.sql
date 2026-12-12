-- SAFE-06 slice 2: school message extensions, peer notices and district calendar notices.

ALTER TABLE district_safety_alerts ADD COLUMN expires_at timestamptz;
ALTER TABLE district_safety_alerts ADD CONSTRAINT district_safety_alert_expiry_after_start
  CHECK (expires_at IS NULL OR expires_at > started_at);
-- Keep the immutable partial-index predicate; the start function clears expired rows first.

REVOKE ALL ON FUNCTION eduos_district_alert_start(text,boolean,uuid[]) FROM PUBLIC;
DROP FUNCTION eduos_district_alert_start(text,boolean,uuid[]);
CREATE FUNCTION eduos_district_alert_start(p_code text, p_drill boolean, p_schools uuid[], p_expires_at timestamptz DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid; v_all boolean := coalesce(cardinality(p_schools), 0) = 0; v_ids uuid[];
BEGIN
  IF NOT eduos_district_alert_sender() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF p_code NOT IN ('weather','intruder','utility_outage','secure_area') OR p_drill IS NULL THEN RAISE EXCEPTION 'invalid_alert' USING ERRCODE = '22023'; END IF;
  IF p_code = 'weather' AND (p_expires_at IS NULL OR p_expires_at <= clock_timestamp() OR p_expires_at > clock_timestamp() + interval '7 days') THEN RAISE EXCEPTION 'invalid_expiry' USING ERRCODE = '22023'; END IF;
  IF p_code <> 'weather' AND p_expires_at IS NOT NULL THEN RAISE EXCEPTION 'invalid_expiry' USING ERRCODE = '22023'; END IF;
  UPDATE district_safety_alerts SET status='cleared', cleared_by=eduos_ctx_user(), cleared_at=clock_timestamp()
   WHERE district_id=eduos_ctx_district() AND status='active' AND expires_at IS NOT NULL AND expires_at <= clock_timestamp();
  IF v_all THEN
    SELECT array_agg(s.id) INTO v_ids FROM schools s WHERE s.district_id = eduos_ctx_district();
  ELSE
    SELECT array_agg(DISTINCT s.id) INTO v_ids FROM schools s WHERE s.district_id = eduos_ctx_district() AND s.id = ANY(p_schools);
    IF coalesce(cardinality(v_ids), 0) <> (SELECT count(DISTINCT x) FROM unnest(p_schools) x) THEN RAISE EXCEPTION 'unknown_school' USING ERRCODE = '22023'; END IF;
  END IF;
  IF coalesce(cardinality(v_ids), 0) = 0 THEN RAISE EXCEPTION 'no_schools' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM district_safety_alerts a WHERE a.district_id=eduos_ctx_district() AND a.message_code=p_code AND a.is_drill=p_drill AND a.status='active' AND (a.expires_at IS NULL OR a.expires_at>clock_timestamp())) THEN RETURN NULL; END IF;
  INSERT INTO district_safety_alerts(district_id,message_code,is_drill,all_schools,started_by,expires_at)
  VALUES(eduos_ctx_district(),p_code,p_drill,v_all,eduos_ctx_user(),p_expires_at) RETURNING id INTO v_id;
  INSERT INTO district_safety_alert_schools(alert_id,district_id,school_id) SELECT v_id,eduos_ctx_district(),x FROM unnest(v_ids) x;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION eduos_district_alerts_for_me() RETURNS TABLE (id uuid, message_code text, is_drill boolean, all_schools boolean, started_at timestamptz, school_ids uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.id,a.message_code,a.is_drill,a.all_schools,a.started_at,
    (SELECT array_agg(x.school_id ORDER BY x.school_id) FROM district_safety_alert_schools x WHERE x.alert_id=a.id)
  FROM district_safety_alerts a WHERE a.district_id=eduos_ctx_district() AND a.status='active'
    AND (a.expires_at IS NULL OR a.expires_at>now())
    AND (eduos_district_alert_sender() OR (eduos_ctx_role()='parent' AND EXISTS (
      SELECT 1 FROM district_safety_alert_schools x JOIN students s ON s.school_id=x.school_id AND s.district_id=x.district_id
      JOIN student_user_links l ON l.student_id=s.id AND l.district_id=s.district_id WHERE x.alert_id=a.id AND l.user_id=eduos_ctx_user() AND l.status='active' AND l.relationship IN ('parent','guardian')))
      OR (coalesce(eduos_ctx_role(),'x')<>'parent' AND eduos_ctx_school() IS NOT NULL AND EXISTS (
      SELECT 1 FROM district_safety_alert_schools x WHERE x.alert_id=a.id AND x.school_id=eduos_ctx_school()))) ORDER BY a.started_at
$$;
REVOKE ALL ON FUNCTION eduos_district_alert_start(text,boolean,uuid[],timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_district_alerts_for_me() FROM PUBLIC;

CREATE FUNCTION eduos_district_alert_expiry_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT eduos_district_alert_sender() OR NEW.district_id IS DISTINCT FROM eduos_ctx_district() OR NEW.started_by IS DISTINCT FROM eduos_ctx_user() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF NEW.message_code='weather' AND (NEW.expires_at IS NULL OR NEW.expires_at<=clock_timestamp() OR NEW.expires_at>clock_timestamp()+interval '7 days') THEN RAISE EXCEPTION 'invalid_expiry' USING ERRCODE='23514'; END IF;
 IF NEW.message_code<>'weather' AND NEW.expires_at IS NOT NULL THEN RAISE EXCEPTION 'invalid_expiry' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER district_safety_alert_expiry_guard BEFORE INSERT OR UPDATE OF message_code,expires_at ON district_safety_alerts FOR EACH ROW EXECUTE FUNCTION eduos_district_alert_expiry_guard();
REVOKE ALL ON FUNCTION eduos_district_alert_expiry_guard() FROM PUBLIC;
CREATE POLICY district_alert_insert ON district_safety_alerts AS RESTRICTIVE FOR INSERT
 WITH CHECK(eduos_district_alert_sender() AND district_id=eduos_ctx_district() AND started_by=eduos_ctx_user());

CREATE TABLE school_safety_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), district_id uuid NOT NULL REFERENCES districts(id), school_id uuid NOT NULL,
  code text NOT NULL CHECK(code ~ '^[a-z][a-z0-9_]{1,47}$'), label text NOT NULL CHECK(length(btrim(label)) BETWEEN 2 AND 60),
  created_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), retired_by uuid REFERENCES users(id), retired_at timestamptz,
  CHECK((retired_by IS NULL)=(retired_at IS NULL)), FOREIGN KEY(district_id,school_id) REFERENCES schools(district_id,id), UNIQUE(district_id,id)
);
CREATE UNIQUE INDEX school_safety_messages_active ON school_safety_messages(school_id,code) WHERE retired_at IS NULL;

CREATE TABLE school_safety_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), district_id uuid NOT NULL REFERENCES districts(id), sender_school_id uuid NOT NULL,
  code text NOT NULL CHECK(code IN ('weather','intruder','utility_outage','secure_area') OR code ~ '^[a-z][a-z0-9_]{1,47}$'),
  created_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), cleared_by uuid REFERENCES users(id), cleared_at timestamptz,
  CHECK((cleared_by IS NULL)=(cleared_at IS NULL)), FOREIGN KEY(district_id,sender_school_id) REFERENCES schools(district_id,id), UNIQUE(district_id,id)
);
CREATE TABLE school_safety_notice_schools (
  notice_id uuid NOT NULL, district_id uuid NOT NULL REFERENCES districts(id), school_id uuid NOT NULL,
  PRIMARY KEY(notice_id,school_id), FOREIGN KEY(district_id,notice_id) REFERENCES school_safety_notices(district_id,id), FOREIGN KEY(district_id,school_id) REFERENCES schools(district_id,id)
);
CREATE INDEX school_safety_notice_school_lookup ON school_safety_notice_schools(district_id,school_id,notice_id);

CREATE TABLE district_notice_settings (
  district_id uuid NOT NULL REFERENCES districts(id), kind text NOT NULL CHECK(kind IN ('snow_day','in_service')),
  groups text[] NOT NULL CHECK(cardinality(groups)>0 AND groups <@ ARRAY['staff','families','students']::text[]),
  updated_by uuid NOT NULL REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(district_id,kind)
);
CREATE TABLE district_calendar_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), district_id uuid NOT NULL REFERENCES districts(id),
  kind text NOT NULL CHECK(kind IN ('snow_day','in_service')), start_date date NOT NULL, end_date date NOT NULL,
  all_schools boolean NOT NULL, created_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by uuid REFERENCES users(id), cancelled_at timestamptz, CHECK(end_date>=start_date),
  CHECK((cancelled_by IS NULL)=(cancelled_at IS NULL)), UNIQUE(district_id,id)
);
CREATE TABLE district_calendar_notice_schools (
  notice_id uuid NOT NULL, district_id uuid NOT NULL REFERENCES districts(id), school_id uuid NOT NULL,
  PRIMARY KEY(notice_id,school_id), FOREIGN KEY(district_id,notice_id) REFERENCES district_calendar_notices(district_id,id), FOREIGN KEY(district_id,school_id) REFERENCES schools(district_id,id)
);
CREATE INDEX district_calendar_notice_range ON district_calendar_notices(district_id,start_date,end_date) WHERE cancelled_at IS NULL;
CREATE INDEX district_calendar_notice_school_lookup ON district_calendar_notice_schools(district_id,school_id,notice_id);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['school_safety_messages','school_safety_notices','school_safety_notice_schools','district_notice_settings','district_calendar_notices','district_calendar_notice_schools'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I USING(eduos_is_table_owner() OR district_id=eduos_ctx_district()) WITH CHECK(eduos_is_table_owner() OR district_id=eduos_ctx_district())$p$,t);
    IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN PERFORM eduos_close_to_chief_of_staff(t::regclass); END IF;
  END LOOP;
END $$;

-- These checks intentionally use session identity and membership rows, not owner-trusting safety helpers.
CREATE FUNCTION eduos_safe06_school_principal(p_school uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT eduos_ctx_role()='principal' AND eduos_ctx_user() IS NOT NULL AND p_school=eduos_ctx_school() AND EXISTS(
 SELECT 1 FROM memberships m WHERE m.user_id=eduos_ctx_user() AND m.district_id=eduos_ctx_district() AND m.school_id=p_school
 AND m.status='active' AND m.role='principal')
$$;
CREATE FUNCTION eduos_safe06_school_notice_sender(p_school uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT eduos_ctx_role()='principal' AND eduos_ctx_user() IS NOT NULL AND p_school=eduos_ctx_school() AND EXISTS(
 SELECT 1 FROM memberships m WHERE m.user_id=eduos_ctx_user() AND m.district_id=eduos_ctx_district() AND m.school_id=p_school
 AND m.status='active' AND m.role IN('principal','vice_principal'))
$$;
CREATE FUNCTION eduos_safe06_district_sender() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT eduos_ctx_role()='superintendent' OR (eduos_ctx_role()='principal' AND EXISTS(SELECT 1 FROM district_safety_leads l
 WHERE l.district_id=eduos_ctx_district() AND l.user_id=eduos_ctx_user() AND l.removed_at IS NULL
 AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=l.user_id AND m.district_id=l.district_id AND m.status='active' AND m.role IN('principal','vice_principal'))))
$$;

CREATE FUNCTION eduos_school_message_add(p_code text,p_label text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_id uuid;
BEGIN
 IF NOT eduos_safe06_school_notice_sender(eduos_ctx_school()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_code IS NULL OR p_label IS NULL OR p_code IN('weather','intruder','utility_outage','secure_area') OR p_code !~ '^[a-z][a-z0-9_]{1,47}$' OR length(btrim(p_label)) NOT BETWEEN 2 AND 60 OR p_label ~* '\m(student|pupil|child|room|classroom|street|address)\M'
   -- shortcut: the existing name helper ignores tokens under three characters; upgrade if labels become audience-visible.
   OR eduos_text_names_student(eduos_ctx_school(),btrim(p_label)) THEN RAISE EXCEPTION 'invalid_message' USING ERRCODE='22023'; END IF;
 INSERT INTO school_safety_messages(district_id,school_id,code,label,created_by) VALUES(eduos_ctx_district(),eduos_ctx_school(),p_code,btrim(p_label),eduos_ctx_user()) RETURNING id INTO v_id;
 RETURN v_id;
END $$;
CREATE FUNCTION eduos_school_message_retire(p_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT eduos_safe06_school_principal(eduos_ctx_school()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 UPDATE school_safety_messages SET retired_by=eduos_ctx_user(),retired_at=now() WHERE id=p_id AND district_id=eduos_ctx_district() AND school_id=eduos_ctx_school() AND retired_at IS NULL;
 RETURN FOUND;
END $$;
CREATE FUNCTION eduos_school_message_catalog() RETURNS TABLE(id uuid,code text,label text,school_id uuid,active boolean) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT c.id,c.code,c.label,c.school_id,(c.retired_at IS NULL) FROM school_safety_messages c WHERE c.district_id=eduos_ctx_district()
 AND (eduos_safe06_district_sender() OR eduos_safe06_school_principal(c.school_id)) ORDER BY c.code
$$;
CREATE FUNCTION eduos_school_message_recipients() RETURNS TABLE(user_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT DISTINCT m.user_id FROM memberships m WHERE eduos_safe06_school_notice_sender(eduos_ctx_school()) AND m.district_id=eduos_ctx_district() AND m.status='active' AND m.role='superintendent'
 UNION SELECT l.user_id FROM district_safety_leads l JOIN memberships m ON m.user_id=l.user_id AND m.district_id=l.district_id AND m.status='active'
 WHERE eduos_safe06_school_notice_sender(eduos_ctx_school()) AND l.district_id=eduos_ctx_district() AND l.removed_at IS NULL AND m.role IN ('principal','vice_principal')
$$;

CREATE FUNCTION eduos_school_notice_send(p_code text,p_schools uuid[]) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_id uuid; v_ids uuid[];
BEGIN
 IF NOT eduos_safe06_school_principal(eduos_ctx_school()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_code NOT IN ('weather','intruder','utility_outage','secure_area') AND NOT EXISTS(SELECT 1 FROM school_safety_messages m WHERE m.district_id=eduos_ctx_district() AND m.school_id=eduos_ctx_school() AND m.code=p_code AND m.retired_at IS NULL) THEN RAISE EXCEPTION 'invalid_message' USING ERRCODE='22023'; END IF;
 SELECT array_agg(DISTINCT s.id) INTO v_ids FROM schools s WHERE s.district_id=eduos_ctx_district() AND s.id=ANY(p_schools) AND s.id<>eduos_ctx_school();
 IF coalesce(cardinality(p_schools),0)=0 OR coalesce(cardinality(v_ids),0)<> (SELECT count(DISTINCT x) FROM unnest(p_schools) x) THEN RAISE EXCEPTION 'invalid_schools' USING ERRCODE='22023'; END IF;
 INSERT INTO school_safety_notices(district_id,sender_school_id,code,created_by) VALUES(eduos_ctx_district(),eduos_ctx_school(),p_code,eduos_ctx_user()) RETURNING id INTO v_id;
 INSERT INTO school_safety_notice_schools(notice_id,district_id,school_id) SELECT v_id,eduos_ctx_district(),x FROM unnest(v_ids) x;
 RETURN v_id;
END $$;
CREATE FUNCTION eduos_school_notice_clear(p_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT (eduos_safe06_district_sender() OR eduos_safe06_school_notice_sender(eduos_ctx_school())) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM school_safety_notices n WHERE n.id=p_id AND n.district_id=eduos_ctx_district() AND n.sender_school_id<>eduos_ctx_school())
   AND NOT eduos_safe06_district_sender() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 UPDATE school_safety_notices SET cleared_by=eduos_ctx_user(),cleared_at=now() WHERE id=p_id AND district_id=eduos_ctx_district() AND cleared_at IS NULL
 AND (sender_school_id=eduos_ctx_school() OR eduos_safe06_district_sender());
 IF NOT FOUND THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 RETURN true;
END $$;
CREATE FUNCTION eduos_school_notices_for_me() RETURNS TABLE(id uuid,code text,sender_school_id uuid,created_at timestamptz) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT n.id,CASE WHEN eduos_ctx_role() IN('parent','pupil') THEN 'administrative_notice' ELSE n.code END,n.sender_school_id,n.created_at
 FROM school_safety_notices n JOIN school_safety_notice_schools t ON t.notice_id=n.id AND t.district_id=n.district_id
 WHERE n.district_id=eduos_ctx_district() AND n.cleared_at IS NULL AND (eduos_safe06_district_sender()
   OR (eduos_ctx_role()='parent' AND EXISTS(SELECT 1 FROM students s JOIN student_user_links l ON l.student_id=s.id AND l.district_id=s.district_id
       WHERE s.school_id=t.school_id AND s.district_id=t.district_id AND l.user_id=eduos_ctx_user() AND l.status='active' AND l.relationship IN('parent','guardian')))
   OR (coalesce(eduos_ctx_role(),'x') NOT IN('parent','pupil') AND t.school_id=eduos_ctx_school())
   OR (eduos_ctx_role()='pupil' AND t.school_id=eduos_ctx_school())) ORDER BY n.created_at
$$;

CREATE FUNCTION eduos_district_notice_settings_get() RETURNS TABLE(kind text,groups text[]) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT s.kind,s.groups FROM district_notice_settings s WHERE s.district_id=eduos_ctx_district() AND eduos_safe06_district_sender()
 UNION ALL SELECT d.kind,CASE WHEN d.kind='in_service' THEN ARRAY['staff']::text[] ELSE ARRAY['families','students','staff']::text[] END
 FROM (VALUES('snow_day'::text),('in_service'::text)) d(kind) WHERE eduos_safe06_district_sender()
 AND NOT EXISTS(SELECT 1 FROM district_notice_settings s WHERE s.district_id=eduos_ctx_district() AND s.kind=d.kind)
$$;
CREATE FUNCTION eduos_district_notice_settings_set(p_kind text,p_groups text[]) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF eduos_ctx_role()<>'superintendent' THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_kind IS NULL OR p_kind NOT IN ('snow_day','in_service') OR cardinality(p_groups)=0 OR p_groups IS NULL OR EXISTS(SELECT 1 FROM unnest(p_groups) g WHERE g NOT IN('staff','families','students')) THEN RAISE EXCEPTION 'invalid_groups' USING ERRCODE='22023'; END IF;
 UPDATE district_notice_settings SET groups=p_groups,updated_by=eduos_ctx_user(),updated_at=now() WHERE district_id=eduos_ctx_district() AND kind=p_kind;
 IF NOT FOUND THEN INSERT INTO district_notice_settings(district_id,kind,groups,updated_by) VALUES(eduos_ctx_district(),p_kind,p_groups,eduos_ctx_user()); END IF; RETURN true;
END $$;

CREATE FUNCTION eduos_district_calendar_notice_create(p_kind text,p_start date,p_end date,p_schools uuid[]) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_id uuid; v_ids uuid[]; v_all boolean:=coalesce(cardinality(p_schools),0)=0;
BEGIN
 IF NOT eduos_safe06_district_sender() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_kind IS NULL OR p_kind NOT IN('snow_day','in_service') OR p_start IS NULL OR p_end IS NULL OR p_end<p_start THEN RAISE EXCEPTION 'invalid_notice' USING ERRCODE='22023'; END IF;
 IF v_all THEN SELECT array_agg(id) INTO v_ids FROM schools WHERE district_id=eduos_ctx_district();
 ELSE SELECT array_agg(DISTINCT id) INTO v_ids FROM schools WHERE district_id=eduos_ctx_district() AND id=ANY(p_schools);
   IF coalesce(cardinality(v_ids),0)<>(SELECT count(DISTINCT x) FROM unnest(p_schools) x) THEN RAISE EXCEPTION 'invalid_schools' USING ERRCODE='22023'; END IF; END IF;
 IF coalesce(cardinality(v_ids),0)=0 OR EXISTS(SELECT 1 FROM unnest(v_ids) x WHERE p_start<eduos_school_today(x)) THEN RAISE EXCEPTION 'invalid_date' USING ERRCODE='22023'; END IF;
 INSERT INTO district_calendar_notices(district_id,kind,start_date,end_date,all_schools,created_by) VALUES(eduos_ctx_district(),p_kind,p_start,p_end,v_all,eduos_ctx_user()) RETURNING id INTO v_id;
 INSERT INTO district_calendar_notice_schools(notice_id,district_id,school_id) SELECT v_id,eduos_ctx_district(),x FROM unnest(v_ids) x; RETURN v_id;
END $$;
CREATE FUNCTION eduos_district_calendar_notice_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT eduos_safe06_district_sender() OR NEW.district_id IS DISTINCT FROM eduos_ctx_district() OR NEW.created_by IS DISTINCT FROM eduos_ctx_user()
   OR NEW.kind NOT IN('snow_day','in_service') OR NEW.end_date<NEW.start_date
   THEN
   RAISE EXCEPTION 'invalid_notice' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER district_calendar_notice_guard BEFORE INSERT ON district_calendar_notices FOR EACH ROW EXECUTE FUNCTION eduos_district_calendar_notice_guard();
REVOKE ALL ON FUNCTION eduos_district_calendar_notice_guard() FROM PUBLIC;
CREATE FUNCTION eduos_district_calendar_notice_targets_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE n district_calendar_notices%ROWTYPE; target_n integer;
BEGIN
 SELECT * INTO n FROM district_calendar_notices WHERE id=NEW.notice_id;
 SELECT count(*)::int INTO target_n FROM district_calendar_notice_schools WHERE notice_id=n.id AND district_id=n.district_id;
 IF target_n=0 OR EXISTS(SELECT 1 FROM district_calendar_notice_schools t WHERE t.notice_id=n.id AND n.start_date<eduos_school_today(t.school_id))
   OR (n.all_schools AND target_n<>(SELECT count(*) FROM schools WHERE district_id=n.district_id)) THEN
   RAISE EXCEPTION 'invalid_notice_targets' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER district_calendar_notice_targets_guard AFTER INSERT ON district_calendar_notice_schools
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eduos_district_calendar_notice_targets_guard();
REVOKE ALL ON FUNCTION eduos_district_calendar_notice_targets_guard() FROM PUBLIC;
CREATE FUNCTION eduos_district_calendar_notice_cancel(p_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT eduos_safe06_district_sender() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 UPDATE district_calendar_notices SET cancelled_by=eduos_ctx_user(),cancelled_at=now() WHERE id=p_id AND district_id=eduos_ctx_district() AND cancelled_at IS NULL; RETURN FOUND;
END $$;
CREATE FUNCTION eduos_district_calendar_notices_for_me(p_from date,p_to date) RETURNS TABLE(id uuid,kind text,start_date date,end_date date,groups text[],school_ids uuid[],cancelled boolean) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT n.id,n.kind,n.start_date,n.end_date,coalesce(s.groups,CASE WHEN n.kind='in_service' THEN ARRAY['staff']::text[] ELSE ARRAY['families','students','staff']::text[] END),
 (SELECT array_agg(t.school_id ORDER BY t.school_id) FROM district_calendar_notice_schools t WHERE t.notice_id=n.id),n.cancelled_at IS NOT NULL
 FROM district_calendar_notices n LEFT JOIN district_notice_settings s ON s.district_id=n.district_id AND s.kind=n.kind
 WHERE n.district_id=eduos_ctx_district() AND n.start_date<=p_to AND n.end_date>=p_from AND (eduos_safe06_district_sender()
   OR (eduos_ctx_role()='parent' AND 'families'=ANY(coalesce(s.groups,ARRAY['families','students','staff']::text[])) AND EXISTS(
     SELECT 1 FROM district_calendar_notice_schools t JOIN students st ON st.school_id=t.school_id AND st.district_id=t.district_id
       JOIN student_user_links l ON l.student_id=st.id AND l.district_id=st.district_id
     WHERE t.notice_id=n.id AND l.user_id=eduos_ctx_user() AND l.status='active' AND l.relationship IN('parent','guardian')))
   OR (eduos_ctx_role()='pupil' AND 'students'=ANY(coalesce(s.groups,ARRAY['families','students','staff']::text[])) AND EXISTS(
     SELECT 1 FROM district_calendar_notice_schools t WHERE t.notice_id=n.id AND t.school_id=eduos_ctx_school()))
   OR (eduos_ctx_role() NOT IN('parent','pupil') AND 'staff'=ANY(coalesce(s.groups,ARRAY['families','students','staff']::text[])) AND EXISTS(
     SELECT 1 FROM district_calendar_notice_schools t WHERE t.notice_id=n.id AND t.school_id=eduos_ctx_school())))
 AND (n.cancelled_at IS NULL OR eduos_safe06_district_sender()) ORDER BY n.start_date,n.kind
$$;

-- Direct SQL write policies repeat the same active principal identity and scope checks.
CREATE POLICY school_message_write ON school_safety_messages AS RESTRICTIVE FOR INSERT WITH CHECK(eduos_safe06_school_principal(school_id) AND created_by=eduos_ctx_user());
CREATE POLICY school_message_retire ON school_safety_messages AS RESTRICTIVE FOR UPDATE USING(eduos_safe06_school_principal(school_id) AND retired_at IS NULL) WITH CHECK(eduos_safe06_school_principal(school_id) AND retired_by=eduos_ctx_user());
CREATE POLICY school_notice_write ON school_safety_notices AS RESTRICTIVE FOR INSERT WITH CHECK(eduos_safe06_school_notice_sender(sender_school_id) AND created_by=eduos_ctx_user());
CREATE POLICY school_notice_clear ON school_safety_notices AS RESTRICTIVE FOR UPDATE USING(eduos_safe06_district_sender() OR (eduos_safe06_school_notice_sender(sender_school_id) AND cleared_at IS NULL)) WITH CHECK((eduos_safe06_district_sender() OR eduos_safe06_school_notice_sender(sender_school_id)) AND cleared_by=eduos_ctx_user());
CREATE POLICY school_notice_targets_write ON school_safety_notice_schools AS RESTRICTIVE FOR INSERT WITH CHECK(eduos_safe06_school_notice_sender((SELECT sender_school_id FROM school_safety_notices WHERE id=notice_id)) AND school_id<>eduos_ctx_school() AND EXISTS(SELECT 1 FROM school_safety_notices n JOIN schools s ON s.district_id=n.district_id WHERE n.id=notice_id AND s.id=school_id));
CREATE POLICY district_settings_write ON district_notice_settings AS RESTRICTIVE FOR INSERT WITH CHECK(eduos_ctx_role()='superintendent' AND updated_by=eduos_ctx_user());
CREATE POLICY district_settings_update ON district_notice_settings AS RESTRICTIVE FOR UPDATE USING(eduos_ctx_role()='superintendent' AND district_id=eduos_ctx_district()) WITH CHECK(eduos_ctx_role()='superintendent' AND updated_by=eduos_ctx_user());
CREATE POLICY district_calendar_write ON district_calendar_notices AS RESTRICTIVE FOR INSERT WITH CHECK(eduos_safe06_district_sender() AND created_by=eduos_ctx_user());
CREATE POLICY district_calendar_cancel ON district_calendar_notices AS RESTRICTIVE FOR UPDATE USING(eduos_safe06_district_sender() AND cancelled_at IS NULL) WITH CHECK(eduos_safe06_district_sender() AND cancelled_by=eduos_ctx_user());
CREATE POLICY district_calendar_targets_write ON district_calendar_notice_schools AS RESTRICTIVE FOR INSERT WITH CHECK(eduos_safe06_district_sender() AND EXISTS(SELECT 1 FROM district_calendar_notices n JOIN schools s ON s.id=district_calendar_notice_schools.school_id AND s.district_id=n.district_id WHERE n.id=district_calendar_notice_schools.notice_id AND n.district_id=district_calendar_notice_schools.district_id));

REVOKE ALL ON FUNCTION eduos_safe06_school_principal(uuid),eduos_safe06_school_notice_sender(uuid),eduos_safe06_district_sender(),eduos_school_message_add(text,text),eduos_school_message_retire(uuid),eduos_school_message_catalog(),eduos_school_message_recipients(),eduos_school_notice_send(text,uuid[]),eduos_school_notice_clear(uuid),eduos_school_notices_for_me(),eduos_district_notice_settings_get(),eduos_district_notice_settings_set(text,text[]),eduos_district_calendar_notice_create(text,date,date,uuid[]),eduos_district_calendar_notice_cancel(uuid),eduos_district_calendar_notices_for_me(date,date) FROM PUBLIC;
