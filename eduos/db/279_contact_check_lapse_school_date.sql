-- SAFE-08 slice 2 fix: db/276 decided that a custody restriction had expired, and so
-- lapsed contact checks, by the database's UTC date and UTC midnight. Everything else
-- that asks whether a restriction is still in force (db/205, eduos_custody_in_force)
-- uses the school's own date, so between UTC midnight and the school's midnight the two
-- disagreed: a restriction that still blocked the parent had already lapsed the check.
-- The effective-change timestamp now uses the school's date and the school's midnight.
-- Only the function body changes; the grant from db/276 stays.

CREATE OR REPLACE FUNCTION eduos_emergency_contact_effective_change(p_student uuid, p_district uuid)
RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $eff$
  SELECT GREATEST(m.contacts_changed_at, (
    SELECT max((r.ends_on + 1)::timestamp AT TIME ZONE coalesce(
             (SELECT s.timezone FROM schools s WHERE s.id=m.school_id AND s.district_id=m.district_id
                 AND EXISTS(SELECT 1 FROM pg_timezone_names z WHERE z.name=s.timezone)), 'UTC'))
      FROM student_custody_restrictions r
     WHERE r.student_id=m.student_id AND r.district_id=m.district_id
       AND r.lifted_at IS NULL AND NOT eduos_custody_in_force(r.school_id, r.ends_on)
  ))
    FROM emergency_contact_change_markers m
    WHERE m.student_id=p_student AND m.district_id=p_district
      AND p_district=eduos_ctx_district()
      AND (eduos_safety_lead(m.school_id) OR eduos_pickup_family(m.student_id))
$eff$;
