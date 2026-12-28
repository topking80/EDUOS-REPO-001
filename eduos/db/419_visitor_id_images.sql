-- VISIT-01 slice 5: an image of the ID a visitor showed, uploaded as a file by the desk. It is scanned, re-encoded
-- and kept in private storage under visitors/<district>/<visit>. The principal chooses who may open one; the desk
-- that added it can't, unless chosen. It is a record for people to look at: nothing here or in the API reads the
-- picture, and it is never compared with a face or a name. It goes when the visit goes.

ALTER TABLE school_visitor_staff DROP CONSTRAINT school_visitor_staff_duty_check,
  ADD CONSTRAINT school_visitor_staff_duty_check CHECK (duty IN ('desk','safety_contact','roster','id_viewer'));
ALTER TABLE school_visits ADD COLUMN id_image boolean NOT NULL DEFAULT false, -- set only by eduos_add_visit_id_image()
  ADD COLUMN id_image_sent boolean NOT NULL DEFAULT false; -- set only by eduos_visit_id_image_sending(), before the file is
ALTER TABLE storage_deletions DROP CONSTRAINT storage_deletions_reason_check,
  ADD CONSTRAINT storage_deletions_reason_check CHECK (reason IN ('learner_records_deleted','visitor_record_deleted'));

CREATE TABLE school_visit_id_images (
  visit_id uuid PRIMARY KEY,
  district_id uuid NOT NULL REFERENCES districts(id),
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 20971520),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by uuid NOT NULL REFERENCES users(id),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (district_id, visit_id) REFERENCES school_visits(district_id, id) ON DELETE CASCADE
);
ALTER TABLE school_visit_id_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_visit_id_images FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_visit_id_images
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY owner_only ON school_visit_id_images AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
SELECT eduos_close_to_chief_of_staff('school_visit_id_images');

-- The file is removed after the visit, by the same queue learner files use (204). It goes by id_image_sent, not the image row:
-- storage can keep a file whose upload then failed here, and that file has no row.
CREATE FUNCTION eduos_visit_id_image_deleted() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO storage_deletions(district_id, storage_key, reason) VALUES (OLD.district_id, 'visitors/' || OLD.district_id || '/' || OLD.id, 'visitor_record_deleted');
  RETURN OLD;
END $$;
CREATE TRIGGER school_visits_id_image_deleted AFTER DELETE ON school_visits FOR EACH ROW WHEN (OLD.id_image_sent) EXECUTE FUNCTION eduos_visit_id_image_deleted();

-- The principal, a vice principal and the people the principal names for it.
CREATE FUNCTION eduos_visit_id_viewer(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_crew_manager(p_school) OR eduos_visitor_duty(p_school, 'id_viewer')
$$;

-- Whether the desk may add an image to this visit: their school's, today's or still open, an ID was shown, and none was added yet.
CREATE FUNCTION eduos_visit_takes_id_image(p_visit uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN v.id_type = 'none' THEN 'no_id_shown' WHEN v.id_image THEN 'already_added'
              WHEN v.signed_out_at IS NOT NULL AND v.service_date < eduos_school_today(v.school_id) THEN 'visit_over' ELSE 'ok' END
    FROM school_visits v WHERE v.id = p_visit AND v.district_id = eduos_ctx_district() AND eduos_visitor_desk(v.school_id)
$$;
-- Committed before the file is sent, so no file can be in storage without the visit knowing.
CREATE FUNCTION eduos_visit_id_image_sending(p_visit uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE state text := eduos_visit_takes_id_image(p_visit);
BEGIN
  IF state = 'ok' THEN UPDATE school_visits SET id_image_sent = true WHERE id = p_visit; END IF;
  RETURN state;
END $$;
CREATE FUNCTION eduos_add_visit_id_image(p_visit uuid, p_mime text, p_bytes integer, p_sha256 text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE state text;
BEGIN
  PERFORM 1 FROM school_visits WHERE id = p_visit AND district_id = eduos_ctx_district() FOR UPDATE; -- one image, however many uploads arrive together
  state := eduos_visit_takes_id_image(p_visit);
  IF state = 'ok' THEN
    INSERT INTO school_visit_id_images(visit_id, district_id, mime_type, size_bytes, sha256, uploaded_by) VALUES (p_visit, eduos_ctx_district(), p_mime, p_bytes, p_sha256, eduos_ctx_user());
    UPDATE school_visits SET id_image = true WHERE id = p_visit;
  END IF;
  RETURN state;
END $$;
CREATE FUNCTION eduos_visit_id_image(p_visit uuid) RETURNS TABLE(mime_type text, size_bytes integer, sha256 text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT i.mime_type, i.size_bytes, i.sha256 FROM school_visit_id_images i JOIN school_visits v ON v.id = i.visit_id
   WHERE i.visit_id = p_visit AND i.district_id = eduos_ctx_district() AND eduos_visit_id_viewer(v.school_id)
$$;
-- What a viewer picks from: visits with an image, newest first.
CREATE FUNCTION eduos_visit_id_images() RETURNS TABLE(id uuid, visitor_name text, id_type text, signed_in_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT v.id, v.visitor_name, v.id_type, v.signed_in_at FROM school_visits v
   WHERE v.district_id = eduos_ctx_district() AND v.school_id = eduos_ctx_school() AND v.id_image AND eduos_visit_id_viewer(v.school_id)
   ORDER BY v.signed_in_at DESC, v.id LIMIT 200
$$;
REVOKE ALL ON FUNCTION eduos_visit_id_image_deleted(), eduos_visit_id_viewer(uuid), eduos_visit_takes_id_image(uuid), eduos_visit_id_image_sending(uuid),
  eduos_add_visit_id_image(uuid, text, integer, text), eduos_visit_id_image(uuid), eduos_visit_id_images() FROM PUBLIC;
