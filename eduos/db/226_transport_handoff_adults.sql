-- Return only approved pickup choices to the assigned driver on an active run.
CREATE FUNCTION eduos_transport_handoff_adults(p_run uuid, p_student uuid)
RETURNS TABLE(id uuid, name text, relationship text, kind text, eligible boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT a.id, a.full_name, a.relationship, a.kind,
    eduos_release_adult_ok(p_student, a.id)
  FROM pickup_adults a
  JOIN transport_runs r ON r.id = p_run AND r.school_id = a.school_id
    AND r.district_id = a.district_id AND r.status = 'in_progress'
  WHERE a.student_id = p_student AND a.status = 'approved'
    AND eduos_reunification_driver(r.id)
    AND EXISTS (SELECT 1 FROM transport_handoffs h WHERE h.run_id = r.id
      AND h.student_id = p_student AND h.status = 'boarded')
$$;
REVOKE ALL ON FUNCTION eduos_transport_handoff_adults(uuid, uuid) FROM PUBLIC;
