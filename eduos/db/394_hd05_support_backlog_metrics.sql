-- HD-05 (docs/HELP-DESK-ROADMAP.md): operators see support requests nobody has
-- picked up, without /metrics naming a district, school or person. Like
-- eduos_queue_backlog() (db/071), this walks the districts under forced row
-- security and returns only one total and the age of the oldest.
CREATE FUNCTION eduos_support_backlog()
RETURNS TABLE(queue text, state text, jobs bigint, oldest_seconds double precision)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d uuid;
  prior text := current_setting('app.district_id', true);
  n bigint := 0; oldest timestamptz; r record;
BEGIN
  FOR d IN SELECT id FROM districts LOOP
    PERFORM set_config('app.district_id', d::text, true);
    SELECT count(*) AS waiting, min(created_at) AS since INTO r FROM support_requests WHERE district_id=d AND status='new';
    n := n + r.waiting;
    oldest := least(oldest, r.since);
  END LOOP;
  PERFORM set_config('app.district_id', coalesce(prior, ''), true);
  RETURN QUERY VALUES ('support', 'ready', n, coalesce(extract(epoch FROM now() - oldest)::float8, 0));
END $$;
REVOKE ALL ON FUNCTION eduos_support_backlog() FROM PUBLIC;
CREATE INDEX support_requests_new ON support_requests(district_id, created_at) WHERE status = 'new';
