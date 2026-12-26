-- OPS-07b: purchasing suppliers are distinct from marketplace app providers.
CREATE TABLE procurement_vendors (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), district_id uuid NOT NULL REFERENCES districts(id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 160),
 website text CHECK(website IS NULL OR (length(website)<=300 AND website ~ '^https://[^[:space:]]+$')),
 contact_name text CHECK(contact_name IS NULL OR length(contact_name) BETWEEN 1 AND 120),
 contact_email text CHECK(contact_email IS NULL OR (length(contact_email)<=200 AND contact_email ~ '^[^@[:space:]]+@[^@[:space:]]+$')),
 phone text CHECK(phone IS NULL OR length(phone) BETWEEN 1 AND 40),
 notes text CHECK(notes IS NULL OR length(notes) BETWEEN 1 AND 500),
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended')),
 created_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_by uuid NOT NULL REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(district_id,id)
);
CREATE UNIQUE INDEX procurement_vendors_name ON procurement_vendors(district_id,lower(name));
CREATE INDEX procurement_vendors_status_name ON procurement_vendors(district_id,status,lower(name));
CREATE FUNCTION eduos_procurement_vendor_actor_scope(p_district uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $function$
 SELECT EXISTS(SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id AND u.status='active'
 WHERE m.user_id=eduos_ctx_user() AND m.district_id=p_district AND m.status='active'
 AND m.role IN ('superintendent','principal','vice_principal'))
$function$;
CREATE FUNCTION eduos_procurement_vendor_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $function$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'procurement vendors are retained; suspend instead' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
  IF NOT eduos_procurement_vendor_actor_scope(eduos_ctx_district()) THEN RAISE EXCEPTION 'procurement vendor scope denied' USING ERRCODE='42501'; END IF;
  NEW.district_id:=eduos_ctx_district(); NEW.created_by:=eduos_ctx_user(); NEW.updated_by:=eduos_ctx_user();
  NEW.created_at:=clock_timestamp(); NEW.updated_at:=NEW.created_at;
  IF NEW.district_id IS NULL OR NEW.created_by IS NULL THEN RAISE EXCEPTION 'procurement vendor actor required' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.id IS DISTINCT FROM OLD.id OR NEW.district_id IS DISTINCT FROM OLD.district_id OR NEW.name IS DISTINCT FROM OLD.name
 OR NEW.website IS DISTINCT FROM OLD.website OR NEW.contact_name IS DISTINCT FROM OLD.contact_name
 OR NEW.contact_email IS DISTINCT FROM OLD.contact_email OR NEW.phone IS DISTINCT FROM OLD.phone OR NEW.notes IS DISTINCT FROM OLD.notes
 OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at
 OR NEW.status IS NOT DISTINCT FROM OLD.status THEN RAISE EXCEPTION 'only a vendor status transition is permitted' USING ERRCODE='23514'; END IF;
 IF NOT eduos_procurement_vendor_actor_scope(eduos_ctx_district()) THEN RAISE EXCEPTION 'procurement vendor scope denied' USING ERRCODE='42501'; END IF;
 NEW.updated_by:=eduos_ctx_user(); NEW.updated_at:=clock_timestamp(); RETURN NEW;
END $function$;
CREATE TRIGGER procurement_vendors_guard BEFORE INSERT OR UPDATE OR DELETE ON procurement_vendors FOR EACH ROW EXECUTE FUNCTION eduos_procurement_vendor_guard();
ALTER TABLE procurement_vendors ENABLE ROW LEVEL SECURITY;
ALTER TABLE procurement_vendors FORCE ROW LEVEL SECURITY;
CREATE POLICY procurement_vendors_scope ON procurement_vendors
 USING(eduos_is_table_owner() OR (district_id=eduos_ctx_district() AND eduos_procurement_vendor_actor_scope(district_id)))
 WITH CHECK(eduos_is_table_owner() OR (district_id=eduos_ctx_district() AND eduos_procurement_vendor_actor_scope(district_id)));
DO $$ BEGIN IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN PERFORM eduos_close_to_chief_of_staff('procurement_vendors'); END IF; END $$;
REVOKE ALL ON FUNCTION eduos_procurement_vendor_actor_scope(uuid),eduos_procurement_vendor_guard() FROM PUBLIC;
