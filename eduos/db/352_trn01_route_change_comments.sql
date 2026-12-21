-- TRN-01 follow-up (backlog 4.1): a staff comment on a route or stop change.
-- The API sets the comment for its one transaction in app.route_change_comment
-- (set_config(..., true)); the history triggers from db/265 and db/285 copy it
-- into the change row they already write, as the owner, so the runtime role
-- still only reads the history. Retiring a route needs a comment (the reason),
-- on direct SQL too. Comments are staff notes about routes and stops; the
-- screens say not to name riders or students. Who reads them is unchanged: the
-- change_read policy from db/265.

ALTER TABLE transport_route_changes ADD COLUMN comment text
  CHECK (comment IS NULL OR char_length(comment) BETWEEN 1 AND 500);

-- The caller's comment for this transaction, or null. Unset, empty and blank read as null.
CREATE FUNCTION eduos_transport_change_comment() RETURNS text
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT nullif(btrim(current_setting('app.route_change_comment', true)), '')
$$;
REVOKE ALL ON FUNCTION eduos_transport_change_comment() FROM PUBLIC;

-- db/265's guard, plus: a route is retired only with a comment.
CREATE OR REPLACE FUNCTION eduos_transport_route_edit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF NEW.name IS NOT DISTINCT FROM OLD.name AND NEW.bus_label IS NOT DISTINCT FROM OLD.bus_label AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  IF OLD.status <> 'active' THEN RAISE EXCEPTION 'route is not active' USING ERRCODE = '23514'; END IF;
  IF EXISTS (SELECT 1 FROM transport_runs x WHERE x.route_id = NEW.id AND x.district_id = NEW.district_id
      AND x.status = 'in_progress' AND x.service_date = eduos_school_today(NEW.school_id)) THEN
    RAISE EXCEPTION 'run in progress' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'retired' AND EXISTS (SELECT 1 FROM transport_rider_assignments a WHERE a.route_id = NEW.id AND a.district_id = NEW.district_id AND a.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'route has riders' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'retired' AND eduos_transport_change_comment() IS NULL THEN
    RAISE EXCEPTION 'retiring a route needs a comment' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

-- db/265's history, plus the comment.
CREATE OR REPLACE FUNCTION eduos_transport_route_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c jsonb := '{}'; k text; stop uuid; sch uuid; rte uuid; dist uuid;
BEGIN
  IF TG_TABLE_NAME = 'transport_routes' THEN
    stop := NULL; rte := NEW.id;
    IF NEW.name IS DISTINCT FROM OLD.name THEN c := c || jsonb_build_object('name', jsonb_build_object('from', OLD.name, 'to', NEW.name)); END IF;
    IF NEW.bus_label IS DISTINCT FROM OLD.bus_label THEN c := c || jsonb_build_object('bus_label', jsonb_build_object('from', OLD.bus_label, 'to', NEW.bus_label)); END IF;
    k := CASE WHEN NEW.status IS DISTINCT FROM OLD.status THEN 'retired' ELSE 'route_edited' END;
  ELSE
    stop := NEW.id; rte := NEW.route_id;
    IF NEW.name IS DISTINCT FROM OLD.name THEN c := c || jsonb_build_object('name', jsonb_build_object('from', OLD.name, 'to', NEW.name)); END IF;
    IF NEW.scheduled_time IS DISTINCT FROM OLD.scheduled_time THEN c := c || jsonb_build_object('time', jsonb_build_object('from', OLD.scheduled_time, 'to', NEW.scheduled_time)); END IF;
    k := 'stop_edited';
  END IF;
  IF k = 'retired' THEN c := c || jsonb_build_object('status', jsonb_build_object('from', OLD.status, 'to', NEW.status)); END IF;
  IF c = '{}'::jsonb THEN RETURN NULL; END IF;
  INSERT INTO transport_route_changes(district_id, school_id, route_id, stop_id, kind, changes, changed_by, comment)
    VALUES (NEW.district_id, NEW.school_id, rte, stop, k, c, eduos_ctx_user(), eduos_transport_change_comment());
  RETURN NULL;
END $$;

-- db/285's stop add, retire and reorder history, plus the comment.
CREATE OR REPLACE FUNCTION eduos_transport_stop_order_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE k text; changes jsonb;
BEGIN
  IF TG_OP='INSERT' THEN
    IF EXISTS (SELECT 1 FROM transport_routes r WHERE r.id=NEW.route_id AND r.created_at>=transaction_timestamp()) THEN RETURN NULL; END IF;
    k:='stop_added'; changes:=jsonb_build_object('position',jsonb_build_object('from',NULL,'to',NEW.seq));
  ELSIF OLD.active AND NOT NEW.active THEN k:='stop_retired'; changes:=jsonb_build_object('position',jsonb_build_object('from',OLD.seq,'to',NULL));
  ELSIF OLD.seq IS DISTINCT FROM NEW.seq THEN k:='stops_reordered'; changes:=jsonb_build_object('position',jsonb_build_object('from',OLD.seq,'to',NEW.seq));
  ELSE RETURN NULL; END IF;
  INSERT INTO transport_route_changes(district_id,school_id,route_id,stop_id,kind,changes,changed_by,comment)
    VALUES(NEW.district_id,NEW.school_id,NEW.route_id,NEW.id,k,changes,eduos_ctx_user(),eduos_transport_change_comment());
  RETURN NULL;
END $$;
