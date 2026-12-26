-- TRN-01 slice 3. Reuse seq as the active stop position; retired stops keep
-- their ID so rider, check-in, and ETA history references remain valid.
ALTER TABLE transport_stops ADD COLUMN active boolean NOT NULL DEFAULT true;
ALTER TABLE transport_stops ALTER COLUMN seq DROP NOT NULL;
ALTER TABLE transport_stops DROP CONSTRAINT transport_stops_route_id_seq_key;
ALTER TABLE transport_stops ADD CONSTRAINT transport_stops_route_seq_unique UNIQUE(route_id, seq) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX transport_stops_active_order ON transport_stops(route_id, seq) WHERE active;
CREATE POLICY active_manager_insert ON transport_stops AS RESTRICTIVE FOR INSERT WITH CHECK (
  eduos_is_table_owner() OR (eduos_ctx_role() IN ('principal','superintendent') AND district_id=eduos_ctx_district() AND EXISTS (
    SELECT 1 FROM memberships m WHERE m.user_id=eduos_ctx_user() AND m.district_id=transport_stops.district_id
      AND m.role=eduos_ctx_membership_role() AND m.status='active' AND ((m.role='superintendent' AND m.school_id IS NULL) OR m.school_id=transport_stops.school_id))
  AND EXISTS (SELECT 1 FROM transport_routes r WHERE r.id=transport_stops.route_id AND r.district_id=transport_stops.district_id
      AND r.school_id=transport_stops.school_id AND r.status='active')
  AND NOT EXISTS (SELECT 1 FROM transport_runs x WHERE x.route_id=transport_stops.route_id AND x.district_id=transport_stops.district_id
      AND x.status='in_progress' AND x.service_date=eduos_school_today(transport_stops.school_id))));
CREATE POLICY active_manager_update ON transport_stops AS RESTRICTIVE FOR UPDATE USING (
  eduos_is_table_owner() OR (active AND
  eduos_ctx_role() IN ('principal','superintendent') AND district_id=eduos_ctx_district() AND EXISTS (
    SELECT 1 FROM memberships m WHERE m.user_id=eduos_ctx_user() AND m.district_id=transport_stops.district_id
      AND m.role=eduos_ctx_membership_role() AND m.status='active' AND ((m.role='superintendent' AND m.school_id IS NULL) OR m.school_id=transport_stops.school_id)))) WITH CHECK (
  eduos_is_table_owner() OR (eduos_ctx_role() IN ('principal','superintendent') AND district_id=eduos_ctx_district() AND EXISTS (
    SELECT 1 FROM memberships m WHERE m.user_id=eduos_ctx_user() AND m.district_id=transport_stops.district_id
      AND m.role=eduos_ctx_membership_role() AND m.status='active' AND ((m.role='superintendent' AND m.school_id IS NULL) OR m.school_id=transport_stops.school_id))
  AND EXISTS (SELECT 1 FROM transport_routes r WHERE r.id=transport_stops.route_id AND r.district_id=transport_stops.district_id
      AND r.school_id=transport_stops.school_id AND r.status='active')
  AND NOT EXISTS (SELECT 1 FROM transport_runs x WHERE x.route_id=transport_stops.route_id AND x.district_id=transport_stops.district_id
      AND x.status='in_progress' AND x.service_date=eduos_school_today(transport_stops.school_id))
  AND (active OR NOT EXISTS (SELECT 1 FROM transport_rider_assignments a WHERE a.stop_id=transport_stops.id
      AND a.route_id=transport_stops.route_id AND a.revoked_at IS NULL))));

CREATE POLICY active_stop_assignment_insert ON transport_rider_assignments AS RESTRICTIVE FOR INSERT WITH CHECK (
  eduos_is_table_owner() OR EXISTS (SELECT 1 FROM transport_stops s WHERE s.id=transport_rider_assignments.stop_id
    AND s.route_id=transport_rider_assignments.route_id AND s.active));
CREATE POLICY active_stop_checkin_insert ON transport_checkins AS RESTRICTIVE FOR INSERT WITH CHECK (
  eduos_is_table_owner() OR EXISTS (SELECT 1 FROM transport_stops s WHERE s.id=transport_checkins.stop_id
    AND s.route_id=(SELECT r.route_id FROM transport_runs r WHERE r.id=transport_checkins.run_id) AND s.active));

ALTER TABLE transport_route_changes DROP CONSTRAINT transport_route_changes_kind_check;
ALTER TABLE transport_route_changes ADD CONSTRAINT transport_route_changes_kind_check
  CHECK (kind IN ('route_edited','stop_edited','retired','stop_added','stop_retired','stops_reordered'));

CREATE FUNCTION eduos_transport_stop_order_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE r transport_routes; n integer;
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) THEN RETURN NEW; END IF;
  IF eduos_ctx_role() NOT IN ('principal','superintendent') OR NEW.district_id IS DISTINCT FROM eduos_ctx_district()
     OR NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id=eduos_ctx_user() AND m.district_id=NEW.district_id
          AND m.role=eduos_ctx_membership_role() AND m.status='active' AND ((m.role='superintendent' AND m.school_id IS NULL) OR m.school_id=NEW.school_id)) THEN
    RAISE EXCEPTION 'not an active transport manager in scope' USING ERRCODE='42501';
  END IF;
  SELECT * INTO r FROM transport_routes WHERE id=NEW.route_id AND district_id=NEW.district_id FOR UPDATE;
  IF NOT FOUND OR r.school_id<>NEW.school_id OR r.status<>'active' THEN RAISE EXCEPTION 'route is not active' USING ERRCODE='23514'; END IF;
  IF EXISTS (SELECT 1 FROM transport_runs x WHERE x.route_id=r.id AND x.district_id=r.district_id
      AND x.status='in_progress' AND x.service_date=eduos_school_today(r.school_id)) THEN
    RAISE EXCEPTION 'run in progress' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' THEN
    SELECT count(*) INTO n FROM transport_stops WHERE route_id=NEW.route_id AND active;
    IF NOT NEW.active OR NEW.seq<>n+1 OR n>=200 THEN RAISE EXCEPTION 'stop position must append' USING ERRCODE='23514'; END IF;
  ELSIF NEW.active IS DISTINCT FROM OLD.active AND NOT NEW.active AND EXISTS (
      SELECT 1 FROM transport_rider_assignments a WHERE a.stop_id=OLD.id AND a.route_id=OLD.route_id AND a.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'stop has active riders' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_transport_stop_order_guard() FROM PUBLIC;
CREATE TRIGGER transport_stops_order_guard BEFORE INSERT OR UPDATE OF active,seq ON transport_stops
  FOR EACH ROW EXECUTE FUNCTION eduos_transport_stop_order_guard();

CREATE FUNCTION eduos_transport_stop_edit(p_route uuid, p_action text, p_name text DEFAULT NULL, p_time time DEFAULT NULL, p_ids uuid[] DEFAULT NULL)
RETURNS TABLE(stop_id uuid, stop_position integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r transport_routes; st transport_stops; n integer; i integer; wanted uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM memberships m JOIN transport_routes x ON x.id=p_route
         WHERE m.user_id=eduos_ctx_user() AND m.district_id=x.district_id AND x.district_id=eduos_ctx_district()
           AND m.role=eduos_ctx_membership_role() AND m.status='active'
           AND ((eduos_ctx_role()='superintendent' AND m.role='superintendent' AND m.school_id IS NULL)
             OR (eduos_ctx_role()='principal' AND m.role IN ('principal','vice_principal') AND m.school_id=x.school_id))) THEN
    RAISE EXCEPTION 'not an active transport manager in scope' USING ERRCODE='42501';
  END IF;
  SELECT * INTO r FROM transport_routes WHERE id=p_route AND district_id=eduos_ctx_district() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'route not found' USING ERRCODE='42501'; END IF;
  IF r.status<>'active' THEN RAISE EXCEPTION 'route is not active' USING ERRCODE='23514'; END IF;
  IF EXISTS (SELECT 1 FROM transport_runs x WHERE x.route_id=r.id AND x.district_id=r.district_id
      AND x.status='in_progress' AND x.service_date=eduos_school_today(r.school_id)) THEN
    RAISE EXCEPTION 'run in progress' USING ERRCODE='23514';
  END IF;
  SELECT count(*) INTO n FROM transport_stops WHERE route_id=r.id AND active;
  IF p_action='add' THEN
    IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 120 OR n>=200 THEN
      RAISE EXCEPTION 'invalid stop' USING ERRCODE='22023';
    END IF;
    INSERT INTO transport_stops(district_id,school_id,route_id,seq,name,scheduled_time) VALUES(r.district_id,r.school_id,r.id,n+1,btrim(p_name),p_time) RETURNING id,seq INTO stop_id,stop_position;
    RETURN NEXT; RETURN;
  ELSIF p_action='remove' THEN
    SELECT * INTO st FROM transport_stops WHERE id=p_ids[1] AND route_id=r.id AND active FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'stop not found' USING ERRCODE='22023'; END IF;
    IF EXISTS (SELECT 1 FROM transport_rider_assignments a WHERE a.stop_id=st.id AND a.route_id=r.id AND a.revoked_at IS NULL) THEN
      RAISE EXCEPTION 'stop has active riders' USING ERRCODE='23514';
    END IF;
    UPDATE transport_stops SET active=false,seq=NULL WHERE id=st.id;
    UPDATE transport_stops SET seq=seq-1 WHERE route_id=r.id AND active AND seq>st.seq;
    stop_id:=st.id; stop_position:=st.seq; RETURN NEXT; RETURN;
  ELSIF p_action='reorder' THEN
    IF p_ids IS NULL OR cardinality(p_ids)<>n OR (SELECT count(DISTINCT x) FROM unnest(p_ids) x)<>n
       OR EXISTS (SELECT 1 FROM transport_stops s WHERE s.route_id=r.id AND s.active AND NOT (s.id=ANY(p_ids)))
       OR EXISTS (SELECT 1 FROM unnest(p_ids) x WHERE NOT EXISTS (SELECT 1 FROM transport_stops s WHERE s.id=x AND s.route_id=r.id AND s.active)) THEN
      RAISE EXCEPTION 'stop list must contain every active stop once' USING ERRCODE='22023';
    END IF;
    FOR i IN 1..n LOOP
      wanted:=p_ids[i];
      UPDATE transport_stops SET seq=i WHERE id=wanted AND route_id=r.id;
      stop_id:=wanted; stop_position:=i; RETURN NEXT;
    END LOOP;
    RETURN;
  ELSE RAISE EXCEPTION 'invalid stop action' USING ERRCODE='22023'; END IF;
END $$;
REVOKE ALL ON FUNCTION eduos_transport_stop_edit(uuid,text,text,time,uuid[]) FROM PUBLIC;

CREATE FUNCTION eduos_transport_stop_order_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE k text; changes jsonb;
BEGIN
  IF TG_OP='INSERT' THEN
    IF EXISTS (SELECT 1 FROM transport_routes r WHERE r.id=NEW.route_id AND r.created_at>=transaction_timestamp()) THEN RETURN NULL; END IF;
    k:='stop_added'; changes:=jsonb_build_object('position',jsonb_build_object('from',NULL,'to',NEW.seq));
  ELSIF OLD.active AND NOT NEW.active THEN k:='stop_retired'; changes:=jsonb_build_object('position',jsonb_build_object('from',OLD.seq,'to',NULL));
  ELSIF OLD.seq IS DISTINCT FROM NEW.seq THEN k:='stops_reordered'; changes:=jsonb_build_object('position',jsonb_build_object('from',OLD.seq,'to',NEW.seq));
  ELSE RETURN NULL; END IF;
  INSERT INTO transport_route_changes(district_id,school_id,route_id,stop_id,kind,changes,changed_by)
    VALUES(NEW.district_id,NEW.school_id,NEW.route_id,NEW.id,k,changes,eduos_ctx_user());
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION eduos_transport_stop_order_history() FROM PUBLIC;
CREATE TRIGGER transport_stops_order_history AFTER INSERT OR UPDATE OF active,seq ON transport_stops
  FOR EACH ROW EXECUTE FUNCTION eduos_transport_stop_order_history();
