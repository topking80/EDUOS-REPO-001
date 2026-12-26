SET search_path = master_control, pg_temp;

CREATE TABLE district_boundary_selections (
  version integer PRIMARY KEY CHECK (version > 0),
  boundary_release_id uuid REFERENCES district_boundary_publications(boundary_release_id),
  selected_by text NOT NULL,
  selected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 200 AND reason ~ '[^[:space:]]')
);
ALTER TABLE district_boundary_selections ENABLE ROW LEVEL SECURITY;
ALTER TABLE district_boundary_selections FORCE ROW LEVEL SECURITY;
CREATE POLICY selection_read ON district_boundary_selections FOR SELECT
  USING ((SELECT service_platform_operator()) OR current_user = pg_get_userbyid(
    (SELECT relowner FROM pg_class WHERE oid='master_control.district_boundary_selections'::regclass)));
CREATE POLICY selection_append ON district_boundary_selections FOR INSERT
  WITH CHECK (((SELECT service_platform_operator()) AND selected_by=current_setting('mc.principal_id',true)
    AND (boundary_release_id IS NULL OR EXISTS (
      SELECT 1 FROM district_boundary_publications p JOIN district_boundary_releases r ON r.id=p.boundary_release_id
      WHERE r.id=district_boundary_selections.boundary_release_id AND r.sealed AND p.withdrawn_at IS NULL)))
    OR (pg_trigger_depth() > 0 AND selected_by='system:restore' AND boundary_release_id IS NULL));
REVOKE ALL ON district_boundary_selections FROM PUBLIC;
CREATE TRIGGER selection_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON district_boundary_selections
  FOR EACH STATEMENT EXECUTE FUNCTION reject_change();

-- Only the owner can take a row lock on publication evidence. SHARE conflicts with withdrawal.
CREATE FUNCTION select_boundary_release(target uuid, expected integer, explanation text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = master_control, pg_temp AS $$
DECLARE latest integer;
BEGIN
  IF NOT service_platform_operator() THEN
    RAISE insufficient_privilege;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('eduos-master-control'));
  SELECT coalesce(max(version),0) INTO latest FROM district_boundary_selections;
  IF expected IS DISTINCT FROM latest THEN RETURN 0; END IF;
  IF target IS NOT NULL THEN
    PERFORM 1 FROM district_boundary_publications p JOIN district_boundary_releases r ON r.id=p.boundary_release_id
      WHERE r.id=target AND r.sealed AND p.withdrawn_at IS NULL FOR SHARE OF p;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO district_boundary_selections(version,boundary_release_id,selected_by,reason)
    VALUES (latest+1,target,current_setting('mc.principal_id'),explanation);
  RETURN latest+1;
END $$;

-- A backup may predate a withdrawal or clear. Keep the original choice as history.
CREATE FUNCTION clear_boundary_on_restore() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = master_control, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('eduos-master-control'));
  INSERT INTO district_boundary_selections(version,selected_by,reason)
    SELECT version+1,'system:restore','Restore ' || NEW.id FROM district_boundary_selections
    ORDER BY version DESC LIMIT 1;
  RETURN NEW;
END $$;
CREATE TRIGGER clear_boundary_on_restore AFTER INSERT ON restore_events
  FOR EACH ROW EXECUTE FUNCTION clear_boundary_on_restore();
REVOKE ALL ON FUNCTION select_boundary_release(uuid,integer,text),clear_boundary_on_restore() FROM PUBLIC;
