-- DIR-06F5E: append-only release identity and one-way publication seal.
SET search_path = master_control, pg_temp;
ALTER TABLE district_boundary_releases ADD COLUMN sealed boolean NOT NULL DEFAULT false;
UPDATE district_boundary_releases r SET sealed=true
 WHERE EXISTS (SELECT 1 FROM district_boundary_publications p WHERE p.boundary_release_id=r.id);

CREATE FUNCTION boundary_release_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,master_control AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Boundary release is immutable' USING ERRCODE='23514'; END IF;
 IF (to_jsonb(NEW)-'sealed') IS DISTINCT FROM (to_jsonb(OLD)-'sealed')
 OR (OLD.sealed AND NOT NEW.sealed) THEN
  RAISE EXCEPTION 'Boundary release is immutable' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER boundary_release_guard BEFORE UPDATE OR DELETE ON district_boundary_releases
 FOR EACH ROW EXECUTE FUNCTION boundary_release_guard();

CREATE FUNCTION boundary_feature_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,master_control AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Boundary feature is immutable' USING ERRCODE='23514'; END IF;
 -- A real row update serializes insertion against publication, including
 -- repeatable-read transactions (which must retry serialization failures).
 UPDATE district_boundary_releases SET sealed=false
 WHERE id=NEW.boundary_release_id AND NOT sealed;
 IF NOT FOUND THEN RAISE EXCEPTION 'Boundary release missing or sealed' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER boundary_feature_guard BEFORE INSERT OR UPDATE OR DELETE ON district_boundary_features
 FOR EACH ROW EXECUTE FUNCTION boundary_feature_guard();

CREATE FUNCTION boundary_publication_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,master_control AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  UPDATE district_boundary_releases SET sealed=true WHERE id=NEW.boundary_release_id AND NOT sealed;
  IF NOT FOUND THEN RAISE EXCEPTION 'Boundary release missing or sealed' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL
   AND (to_jsonb(NEW)-'withdrawn_at'-'withdrawal_reason')=(to_jsonb(OLD)-'withdrawn_at'-'withdrawal_reason') THEN
   RETURN NEW;
  END IF;
 END IF;
 RAISE EXCEPTION 'Boundary publication evidence is immutable' USING ERRCODE='23514';
END $$;
CREATE TRIGGER boundary_publication_guard BEFORE INSERT OR UPDATE OR DELETE ON district_boundary_publications
 FOR EACH ROW EXECUTE FUNCTION boundary_publication_guard();

CREATE FUNCTION boundary_no_truncate() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,master_control AS $$
BEGIN
 RAISE EXCEPTION 'Boundary history cannot be truncated' USING ERRCODE='23514';
END $$;
CREATE TRIGGER boundary_release_no_truncate BEFORE TRUNCATE ON district_boundary_releases
 FOR EACH STATEMENT EXECUTE FUNCTION boundary_no_truncate();
CREATE TRIGGER boundary_feature_no_truncate BEFORE TRUNCATE ON district_boundary_features
 FOR EACH STATEMENT EXECUTE FUNCTION boundary_no_truncate();
CREATE TRIGGER boundary_publication_no_truncate BEFORE TRUNCATE ON district_boundary_publications
 FOR EACH STATEMENT EXECUTE FUNCTION boundary_no_truncate();
REVOKE ALL ON FUNCTION boundary_release_guard(),boundary_feature_guard(),boundary_publication_guard(),boundary_no_truncate() FROM PUBLIC;
