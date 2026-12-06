-- SIGN-01 (slice 2): a parent's answer to a field-trip permission is a signing,
-- so it needs a fresh sign-in made for these exact terms: this permission, this
-- learner, the trip's destination, day and times, and the answer (granted or
-- declined). The proof is the single-use row from db/249.
ALTER TABLE trip_permissions ADD COLUMN signing_verification_id uuid REFERENCES signing_verifications(id);

CREATE FUNCTION eduos_trip_signing_sha256(p_permission uuid, p_decision text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT encode(sha256(convert_to('trip_permission|' || p.id || '|' || p.activity_id || '|' || p.student_id || '|'
           || t.destination || '|' || t.trip_date || '|' || t.departs_at || '|' || t.returns_at || '|' || p_decision, 'UTF8')), 'hex')
    FROM trip_permissions p JOIN field_trips t ON t.activity_id = p.activity_id
   WHERE p.id = p_permission
$$;
REVOKE ALL ON FUNCTION eduos_trip_signing_sha256(uuid, text) FROM PUBLIC;

CREATE FUNCTION eduos_trip_permission_verify() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  -- A missing proof finds no row to consume, so it is refused the same way.
  PERFORM eduos_consume_signing_verification(NEW.signing_verification_id, 'trip_permission',
    eduos_trip_signing_sha256(NEW.id, NEW.status));
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_trip_permission_verify() FROM PUBLIC;
-- Named to run after trip_permissions_guard (db/247); only an answer is a signing.
CREATE TRIGGER trip_permissions_verify BEFORE UPDATE ON trip_permissions
  FOR EACH ROW WHEN (NEW.status IN ('granted', 'declined')) EXECUTE FUNCTION eduos_trip_permission_verify();
