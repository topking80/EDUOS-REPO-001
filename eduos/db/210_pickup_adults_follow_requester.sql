-- IMP-09 (db/201): adults a guardian added for pick-up go back for school
-- review when that guardian loses their standing.
--
-- db/201 made a guardian's own pass stop at the curb once their link ended or
-- a custody restriction named them. But adults they'd added (a grandparent, a
-- neighbour) stayed approved with working passes, so a restricted guardian
-- could still have the child collected by someone they chose.
--
-- Now, when a guardian's link is disabled or a custody restriction names
-- them, every approved authorized adult they added for that child goes back
-- to pending, with a note saying why, and its passes stop working. School
-- leaders see them in the pick-up admin's pending list and re-approve any
-- they still want. Adults added by the other guardian or the school don't change.

CREATE FUNCTION eduos_pickup_adults_back_to_review(p_student uuid, p_guardian uuid, p_note text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  UPDATE pickup_tags t SET revoked_at = now()
    FROM pickup_adults a
   WHERE t.adult_id = a.id AND t.revoked_at IS NULL AND a.student_id = p_student AND a.requested_by = p_guardian
     AND a.kind = 'authorized' AND a.status = 'approved';
  UPDATE pickup_adults SET status = 'pending', decision_note = p_note
   WHERE student_id = p_student AND requested_by = p_guardian AND kind = 'authorized' AND status = 'approved';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE FUNCTION eduos_pickup_link_ended() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.status = 'disabled' AND OLD.status IS DISTINCT FROM 'disabled' AND NEW.relationship IN ('parent', 'guardian') THEN
    PERFORM eduos_pickup_adults_back_to_review(NEW.student_id, NEW.user_id, 'Back for school review: the guardian who added this adult no longer has access.');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER student_user_links_pickup_review AFTER UPDATE OF status ON student_user_links
  FOR EACH ROW EXECUTE FUNCTION eduos_pickup_link_ended();

CREATE FUNCTION eduos_pickup_custody_restricted() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM eduos_pickup_adults_back_to_review(NEW.student_id, NEW.restricted_user_id, 'Back for school review: a custody restriction names the guardian who added this adult.');
  RETURN NEW;
END $$;
CREATE TRIGGER student_custody_restrictions_pickup_review AFTER INSERT ON student_custody_restrictions
  FOR EACH ROW EXECUTE FUNCTION eduos_pickup_custody_restricted();

REVOKE ALL ON FUNCTION eduos_pickup_adults_back_to_review(uuid, uuid, text), eduos_pickup_link_ended(), eduos_pickup_custody_restricted() FROM PUBLIC;
