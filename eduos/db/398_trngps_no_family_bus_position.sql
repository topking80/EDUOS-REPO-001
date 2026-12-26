-- TRN-GPS (owner, 24 December 2026): no family sees a bus's position, on a map or otherwise, in any app. Families get only
-- the preset arrival notices (TRN-ETA). This narrows db/215's read policy: the assigned driver of the run, the school's
-- principal and vice principals, and the superintendent keep their reads; the parent branch is gone. Nothing gains access.
DROP POLICY scope_read ON transport_bus_positions;
CREATE POLICY scope_read ON transport_bus_positions AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_drives_run(run_id)
    OR (eduos_ctx_role() IN ('principal','vice_principal') AND school_id = eduos_ctx_school())
    OR eduos_ctx_role() = 'superintendent');
