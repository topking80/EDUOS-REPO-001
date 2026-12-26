-- Master Control runtime role (FED-03). It gets this schema only; nothing in
-- the EduOS (public) schema or any other.
REVOKE ALL ON SCHEMA public FROM mc_app;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM mc_app;
GRANT USAGE ON SCHEMA master_control TO mc_app;
GRANT SELECT, INSERT, UPDATE ON master_control.nodes, master_control.operators, master_control.role_assignments,
  master_control.delegations, master_control.policy_settings TO mc_app;
GRANT SELECT, INSERT, DELETE ON master_control.pending_logins, master_control.sessions TO mc_app;
GRANT UPDATE (last_seen_at) ON master_control.sessions TO mc_app;
GRANT SELECT, INSERT ON master_control.audit_log TO mc_app;
-- FED-04
GRANT SELECT, INSERT, UPDATE ON master_control.identity_providers, master_control.invitations TO mc_app;
-- FED-05
GRANT SELECT, INSERT, UPDATE ON master_control.policy_releases TO mc_app;
GRANT SELECT, INSERT ON master_control.policy_bundles, master_control.policy_acknowledgements TO mc_app;
-- FED-06
GRANT SELECT, INSERT, UPDATE ON master_control.exchange_agreements TO mc_app;
GRANT SELECT, INSERT ON master_control.exchange_deliveries TO mc_app;
-- FED-08
GRANT SELECT, INSERT, UPDATE ON master_control.signing_keys, master_control.incidents TO mc_app;
-- FED-10
GRANT SELECT, INSERT ON master_control.restore_events TO mc_app;
-- FED-09
GRANT SELECT ON master_control.service_catalog, master_control.service_entitlements,
  master_control.cost_allocations, master_control.cost_allocation_lines TO mc_app;
GRANT INSERT (key, name, description, billing_unit) ON master_control.service_catalog TO mc_app;
GRANT INSERT (id, district_node_id, service_key, effective_from, effective_to, granted_by)
  ON master_control.service_entitlements TO mc_app;
GRANT INSERT (id, service_key, period_start, period_end, total_cents, currency, basis, student_counts, recorded_by)
  ON master_control.cost_allocations TO mc_app;
GRANT UPDATE (status, retired_at, retire_reason) ON master_control.service_catalog TO mc_app;
GRANT UPDATE (revoked_by, revoke_reason) ON master_control.service_entitlements TO mc_app;
GRANT UPDATE (status, approved_by, voided_by, void_reason) ON master_control.cost_allocations TO mc_app;
GRANT EXECUTE ON FUNCTION master_control.service_platform_operator() TO mc_app;

-- DIR-03C: directory read access is additionally constrained by RLS.
GRANT SELECT ON master_control.district_directory_releases, master_control.district_directory_agencies TO mc_app;

-- DIR-06F6: RLS limits operator reads to published boundaries.
GRANT SELECT ON master_control.district_boundary_releases, master_control.district_boundary_features,
  master_control.district_boundary_publications TO mc_app;
-- DIR-06F7: selection never grants writes to publication evidence.
GRANT SELECT ON master_control.district_boundary_selections TO mc_app;
GRANT EXECUTE ON FUNCTION master_control.select_boundary_release(uuid,integer,text) TO mc_app;
