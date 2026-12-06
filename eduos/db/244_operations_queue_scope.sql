-- Operations queues: who sees which queue (owner decisions, 6 December;
-- docs/OPS-QUEUE-SCOPE-REQUIREMENTS.md). school_service_work and
-- school_operation_schedules had only district isolation, so on direct SQL
-- any role in the district read and changed the facilities, health-office,
-- counseling and meal-service queues, and the teacher dashboard and staff
-- workspace listed other queues' unassigned items (a counseling crisis item
-- reached every teacher at the school). Now:
--   read    the queue's own team at its school; principals and vice principals
--           all four queues at their school; the district every school; anyone
--           an item assigned to them
--   add     the queue's team or a principal or vice principal at the school;
--           the district (due schedules)
--   change  the queue's team or a principal or vice principal at the school;
--           the district
--   schedules  principals and vice principals at their school, and the district
-- Counts-only digests use definer functions and are unchanged. Restrictive
-- policies only narrow access; grants are unchanged.

-- The role that works a queue.
CREATE FUNCTION eduos_service_work_team(p_domain text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_domain WHEN 'facilities' THEN 'maintenance' WHEN 'health_office' THEN 'nurse'
    WHEN 'counseling' THEN 'counselor' WHEN 'meal_service' THEN 'lunch_staff' END
$$;
REVOKE ALL ON FUNCTION eduos_service_work_team(text) FROM PUBLIC;

-- Works this item's queue at its school: the team, a principal or vice principal, or the district.
CREATE FUNCTION eduos_service_work_keeper(p_domain text, p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_ctx_role() IN ('superintendent', 'it_admin')
    OR (p_school = eduos_ctx_school() AND eduos_ctx_role() IN ('principal', eduos_service_work_team(p_domain)))
$$;
REVOKE ALL ON FUNCTION eduos_service_work_keeper(text, uuid) FROM PUBLIC;

CREATE POLICY service_work_read ON school_service_work AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_service_work_keeper(domain, school_id) OR assigned_to = eduos_ctx_user());
CREATE POLICY service_work_insert ON school_service_work AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_service_work_keeper(domain, school_id) AND created_by = eduos_ctx_user()));
CREATE POLICY service_work_update ON school_service_work AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_service_work_keeper(domain, school_id))
  WITH CHECK (eduos_is_table_owner() OR eduos_service_work_keeper(domain, school_id));

CREATE POLICY operation_schedule_scope ON school_operation_schedules AS RESTRICTIVE
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'it_admin')
         OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school()))
  WITH CHECK (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'it_admin')
         OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school()));
