-- PHOTO-01 slice 7b (docs/PHOTO-01-PROFILE-PHOTOS-REQUIREMENTS.md, section 10; owner answer 3 of 26 December 2026):
-- the named dismissal crew sees an authorized guardian's approved photo at pickup, and a rider's family can ask for the
-- assigned driver's photo on the family transport view. Display only: nothing here compares or identifies a face.
--
-- The pickup rule mirrors the student's (db/324): the crew member's school, a guardian with an account who is approved for
-- a child, and a pass for that guardian verified today at this school. A blocked or denied pass shows no photo.
-- Functions test roles with eduos_ctx_role() and never call a helper that trusts the table owner.

CREATE FUNCTION eduos_user_photo_at_pickup(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_ctx_school() IS NOT NULL AND eduos_dismissal_crew(eduos_ctx_school()) AND EXISTS (
    SELECT 1 FROM pickup_events e JOIN pickup_adults ad ON ad.id = e.adult_id AND ad.district_id = e.district_id
     WHERE ad.user_id = p_user AND ad.kind = 'guardian' AND ad.status = 'approved' AND e.event = 'verified'
       AND e.district_id = eduos_ctx_district() AND e.school_id = eduos_ctx_school()
       AND e.service_date = eduos_school_today(eduos_ctx_school()))
$$;
REVOKE ALL ON FUNCTION eduos_user_photo_at_pickup(uuid) FROM PUBLIC;

-- The reader (db/407) with the pickup crew added.
CREATE OR REPLACE FUNCTION eduos_user_photo_reader(p_user uuid, p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_user = eduos_ctx_user()
      OR (eduos_ctx_role() = 'principal' AND eduos_ctx_school() IS NOT NULL AND (
            p_school = eduos_ctx_school()
            OR EXISTS (SELECT 1 FROM student_user_links l JOIN students s ON s.id = l.student_id
                        WHERE l.user_id = p_user AND l.status = 'active' AND s.school_id = eduos_ctx_school() AND s.district_id = eduos_ctx_district())))
      OR (eduos_ctx_role() = 'parent' AND EXISTS (
            SELECT 1 FROM transport_rider_assignments a
              JOIN transport_routes r ON r.id = a.route_id AND r.district_id = a.district_id
              JOIN transport_runs x ON x.route_id = r.id AND x.district_id = r.district_id
             WHERE r.driver_user_id = p_user AND x.driver_user_id = p_user AND a.revoked_at IS NULL AND a.district_id = eduos_ctx_district()
               AND x.status = 'in_progress' AND x.service_date = eduos_school_today(r.school_id)
               AND eduos_is_linked_student(a.student_id) AND NOT eduos_custody_blocked(a.student_id, eduos_ctx_user())))
      OR eduos_user_photo_at_pickup(p_user)
$$;
REVOKE ALL ON FUNCTION eduos_user_photo_reader(uuid, uuid) FROM PUBLIC;

-- The approved photos of the given people, only the ones the caller may see.
CREATE FUNCTION eduos_user_photos_for(p_users uuid[])
RETURNS TABLE(user_id uuid, asset_id uuid, alt_text text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.user_id, p.asset_id, p.alt_text
    FROM user_profile_photos p JOIN private_media_objects o ON o.asset_id = p.asset_id
   WHERE p.district_id = eduos_ctx_district() AND p.user_id = ANY (p_users) AND p.status = 'approved'
     AND o.scan_status = 'clean' AND o.processing_status = 'processed'
     AND eduos_user_photo_reader(p.user_id, p.school_id)
$$;

-- The photo of a pickup adult who has an account, for the pass screen: nothing unless the caller may see it.
CREATE FUNCTION eduos_pickup_adult_photo(p_adult uuid)
RETURNS TABLE(asset_id uuid, alt_text text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT f.asset_id, f.alt_text FROM pickup_adults ad, eduos_user_photos_for(ARRAY[ad.user_id]) f
   WHERE ad.id = p_adult AND ad.district_id = eduos_ctx_district() AND ad.user_id IS NOT NULL
$$;
REVOKE ALL ON FUNCTION eduos_user_photos_for(uuid[]), eduos_pickup_adult_photo(uuid) FROM PUBLIC;
