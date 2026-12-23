SET search_path = master_control, pg_temp;

CREATE POLICY boundary_publication_read ON district_boundary_publications FOR SELECT
  USING ((SELECT service_platform_operator()) AND withdrawn_at IS NULL);

CREATE POLICY boundary_release_read ON district_boundary_releases FOR SELECT
  USING ((SELECT service_platform_operator()) AND sealed AND EXISTS (
    SELECT 1 FROM district_boundary_publications p
    WHERE p.boundary_release_id = district_boundary_releases.id AND p.withdrawn_at IS NULL
  ));

CREATE POLICY boundary_feature_read ON district_boundary_features FOR SELECT
  USING ((SELECT service_platform_operator()) AND EXISTS (
    SELECT 1 FROM district_boundary_releases r
    JOIN district_boundary_publications p ON p.boundary_release_id = r.id
    WHERE r.id = district_boundary_features.boundary_release_id AND r.sealed AND p.withdrawn_at IS NULL
  ));
