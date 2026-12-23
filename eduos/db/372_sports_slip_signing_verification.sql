-- SIGN-01: a guardian's signature on the district sports slip (db/348) is a
-- signing like every other guardian signature, so it needs a fresh sign-in
-- made for these exact terms (db/249). The terms are the slip, its statement's
-- SHA-256 and the learner, so a new version of the statement or a sibling needs
-- its own sign-in. The slip is a consent to share a child's medical action card,
-- so, as for the other consents (db/251, db/252), only granting is gated:
-- declining, which also withdraws an earlier yes, never waits on a second
-- sign-in. The signature table is written by a definer, where the owner
-- bypass is true, so the check is explicit in the definer, after the slip's
-- own checks; the proof stays with the signature as custody evidence (db/254
-- keeps a referenced proof).

ALTER TABLE district_sports_slip_signatures ADD COLUMN signing_verification_id uuid REFERENCES signing_verifications(id);

-- Nothing unless the caller is a guardian of this learner (custody applied)
-- and the slip is open and in season in their district. A definer because the
-- slip tables are definer-only.
CREATE FUNCTION eduos_sports_slip_signing_sha256(p_slip uuid, p_student uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT encode(sha256(convert_to('district_sports_slip|' || s.id || '|' || s.statement_sha256 || '|' || p_student || '|granted', 'UTF8')), 'hex')
    FROM district_sports_slips s
   WHERE s.id = p_slip AND s.district_id = eduos_ctx_district() AND s.status = 'open' AND s.season_ends_on >= current_date
     AND eduos_ho_guardian_of(p_student)
$$;
REVOKE ALL ON FUNCTION eduos_sports_slip_signing_sha256(uuid, uuid) FROM PUBLIC;

-- db/348's signing, now with the proof. The unsigned version is dropped so
-- nothing can call it.
DROP FUNCTION eduos_sports_slip_sign(uuid, uuid, text, text, text);
CREATE FUNCTION eduos_sports_slip_sign(p_slip uuid, p_student uuid, p_decision text, p_signed_name text, p_sha256 text, p_verification uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s district_sports_slips; new_id uuid;
BEGIN
  IF NOT eduos_ho_guardian_of(p_student) THEN RAISE EXCEPTION 'sports_slip_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO s FROM district_sports_slips WHERE id = p_slip AND district_id = eduos_ctx_district();
  IF s.id IS NULL THEN RAISE EXCEPTION 'sports_slip_not_found' USING ERRCODE = 'P0002'; END IF;
  IF s.status <> 'open' OR s.season_ends_on < current_date THEN RAISE EXCEPTION 'sports_slip_closed' USING ERRCODE = 'P0001'; END IF;
  IF p_sha256 IS DISTINCT FROM s.statement_sha256 THEN RAISE EXCEPTION 'sports_slip_text_changed' USING ERRCODE = 'P0001'; END IF;
  -- A missing proof finds no row to consume, so it is refused the same way. A no carries none.
  IF p_decision = 'granted' THEN
    PERFORM eduos_consume_signing_verification(p_verification, 'district_sports_slip', eduos_sports_slip_signing_sha256(s.id, p_student));
  ELSE
    p_verification := NULL;
  END IF;
  INSERT INTO district_sports_slip_signatures(district_id, slip_id, student_id, guardian_user_id, decision, signed_name, statement, statement_version, statement_sha256, signing_verification_id)
    VALUES (s.district_id, s.id, p_student, eduos_ctx_user(), p_decision, btrim(p_signed_name), s.statement, s.version, s.statement_sha256, p_verification)
    RETURNING id INTO new_id;
  RETURN new_id;
END $$;
REVOKE ALL ON FUNCTION eduos_sports_slip_sign(uuid, uuid, text, text, text, uuid) FROM PUBLIC;
