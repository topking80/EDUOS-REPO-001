-- Platform operator directory reads only; owner ingestion remains unchanged.
SET search_path = master_control, pg_temp;
CREATE POLICY directory_release_read ON district_directory_releases FOR SELECT
  USING ((SELECT service_platform_operator()));
CREATE POLICY directory_agency_read ON district_directory_agencies FOR SELECT
  USING ((SELECT service_platform_operator()));
