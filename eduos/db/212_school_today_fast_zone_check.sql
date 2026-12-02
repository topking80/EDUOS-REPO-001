-- eduos_school_today() is called once per row by many queries (teacher and
-- principal homes, arrival, transport, pick-up, staff checklists, SIS
-- imports). It checked the school's zone against pg_timezone_names, which
-- reads the whole time-zone database: about 9 ms a call, so 30 students cost
-- a quarter of a second and a 6,000-mark SIS import close to a minute.
--
-- The same result, cheaply: try the zone, and use UTC if PostgreSQL doesn't
-- know it. Unchanged: the school's own date; UTC for an unknown zone; UTC for
-- a school outside the caller's district.

CREATE FUNCTION eduos_zone_or_utc(p_zone text) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
BEGIN
  IF p_zone IS NULL THEN RETURN 'UTC'; END IF;
  PERFORM now() AT TIME ZONE p_zone;
  RETURN p_zone;
EXCEPTION WHEN invalid_parameter_value THEN
  RETURN 'UTC';
END $$;
REVOKE ALL ON FUNCTION eduos_zone_or_utc(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION eduos_school_today(p_school uuid) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (now() AT TIME ZONE eduos_zone_or_utc(
    (SELECT s.timezone FROM schools s WHERE s.id = p_school AND s.district_id = eduos_ctx_district())))::date
$$;

REVOKE ALL ON FUNCTION eduos_school_today(uuid) FROM PUBLIC;
