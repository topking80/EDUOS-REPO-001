-- ATH-13 sanctions and appeals, slice 2: appeals
-- (docs/ATH-13-SANCTIONS-APPEALS-REQUIREMENTS.md, section 9; the owner chose
-- every suggested default on 22 December 2026).
--
--   * The sanctioned district files one appeal per sanction version, with its
--     grounds (3 to 2,000 characters), on or before the version's appealBy day
--     in the school's time zone, while the sanction is in force and the
--     district still links to the association. The superintendent files for
--     any school; the sanctioned school's principal for their own (owner's
--     answer 3). A coach can't file: the district files for them, and the coach
--     reads their own suspension's appeal. The filer may withdraw an open appeal
--     with a reason.
--   * The association's athletics and admin groups set or move the hearing
--     date. Only the admin group decides (upheld, reduced, overturned), and
--     never the staff member who issued the appealed version (owner's answer 5).
--     A decision changes the sanction only through slice 1's versioned paths:
--     reduced is an amendment (a new version with new terms) and overturned a
--     rescission, each with its own signed association_sanction message and
--     audit trail. Upheld changes nothing.
--   * An amendment while an appeal is open closes the appeal as superseded; the
--     district may appeal the new version. eduos_state_association_sanction_amend
--     is replaced with one more argument for that signed message.
--   * Every step is a signed message: association_appeal (district to
--     association: filed, withdrawn) and association_appeal_update (association
--     to district: hearing_set, decided, superseded). The district keeps its copy
--     and every message in its own tables (forced RLS, tenant_isolation,
--     definer-only, chief-of-staff closure); the association keeps its copy and
--     an append-only event list outside the tenants (owner-only, definer-only).
--     After the district unlinks, the association still records the outcome, but
--     nothing reaches the district, and the district can't file or withdraw.
--   * No field names a student. Notices are in-app only and carry no grounds,
--     summary or reason (slice 1's eduos_athletic_sanction_notify, reused).
--   * No automatic deletion yet (owner's answer 6), on either side.

-- ---------------------------------------------------------------- the association's side (owner-only)
CREATE TABLE state_association_sanction_appeals (
  id uuid PRIMARY KEY, -- the district's appealRef
  association_id uuid NOT NULL,
  district_id uuid NOT NULL REFERENCES districts(id),
  sanction_id uuid NOT NULL,
  version integer NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','withdrawn','decided','superseded')),
  grounds text NOT NULL CHECK (length(grounds) BETWEEN 3 AND 2000 AND grounds = btrim(grounds)),
  hearing_on date CHECK (isfinite(hearing_on)),
  decision text CHECK (decision IN ('upheld','reduced','overturned')),
  decided_by uuid,
  filed_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (association_id, id),
  -- One appeal per sanction version, whatever became of it.
  UNIQUE (sanction_id, version),
  FOREIGN KEY (association_id, sanction_id) REFERENCES state_association_sanctions(association_id, id),
  FOREIGN KEY (sanction_id, version) REFERENCES state_association_sanction_versions(sanction_id, version),
  FOREIGN KEY (association_id, decided_by) REFERENCES state_association_staff(association_id, id),
  CHECK ((status = 'decided') = (decision IS NOT NULL)),
  CHECK ((decision IS NULL) = (decided_by IS NULL))
);
CREATE INDEX state_association_sanction_appeals_association ON state_association_sanction_appeals (association_id, filed_at);

CREATE TABLE state_association_sanction_appeal_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  association_id uuid NOT NULL,
  appeal_id uuid NOT NULL,
  change text NOT NULL CHECK (change IN ('filed','withdrawn','hearing_set','decided','superseded')),
  hearing_on date,
  decision text CHECK (decision IN ('upheld','reduced','overturned')),
  note text CHECK (length(note) BETWEEN 3 AND 500),
  -- The association's staff member; null for the district's own steps.
  by_staff uuid,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  delivered boolean NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (association_id, appeal_id) REFERENCES state_association_sanction_appeals(association_id, id),
  FOREIGN KEY (association_id, by_staff) REFERENCES state_association_staff(association_id, id),
  CHECK ((change IN ('filed','withdrawn')) = (by_staff IS NULL)),
  CHECK ((change = 'decided') = (decision IS NOT NULL)),
  CHECK ((change IN ('withdrawn','decided')) = (note IS NOT NULL))
);
CREATE INDEX state_association_sanction_appeal_events_appeal ON state_association_sanction_appeal_events (appeal_id, id);

-- ---------------------------------------------------------------- the district's side (tenant, definer-only)
CREATE TABLE athletic_sanction_appeals (
  district_id uuid NOT NULL,
  appeal_ref uuid NOT NULL,
  sanction_ref uuid NOT NULL,
  version integer NOT NULL CHECK (version BETWEEN 1 AND 1000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','withdrawn','decided','superseded')),
  grounds text NOT NULL CHECK (length(grounds) BETWEEN 3 AND 2000 AND grounds = btrim(grounds)),
  hearing_on date CHECK (isfinite(hearing_on)),
  decision text CHECK (decision IN ('upheld','reduced','overturned')),
  filed_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (district_id, appeal_ref),
  UNIQUE (district_id, sanction_ref, version),
  FOREIGN KEY (district_id, sanction_ref) REFERENCES athletic_sanctions_received(district_id, sanction_ref),
  CHECK ((status = 'decided') = (decision IS NOT NULL))
);

-- Every appeal message the district sent or received, as signed.
CREATE TABLE athletic_sanction_appeal_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  district_id uuid NOT NULL,
  sanction_ref uuid NOT NULL,
  appeal_ref uuid NOT NULL,
  direction text NOT NULL CHECK (direction IN ('sent','received')),
  change text NOT NULL CHECK (change IN ('filed','withdrawn','hearing_set','decided','superseded')),
  envelope jsonb NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$' AND sha256 = envelope->'signature'->>'sha256'),
  received_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (district_id, appeal_ref) REFERENCES athletic_sanction_appeals(district_id, appeal_ref),
  CHECK (envelope->>'appealRef' = appeal_ref::text AND envelope->>'sanctionRef' = sanction_ref::text AND envelope->>'change' = change
    AND envelope->>'kind' = CASE direction WHEN 'sent' THEN 'association_appeal' ELSE 'association_appeal_update' END),
  -- The signed messages carry only these keys: none holds a student.
  CONSTRAINT appeal_message_known_keys CHECK (envelope - ARRAY['format','kind','appealRef','sanctionRef','associationId','fromDistrictId','toDistrictId',
    'version','change','grounds','note','hearingOn','decision','sentAt','signature'] = '{}'::jsonb)
);
CREATE INDEX athletic_sanction_appeal_messages_appeal ON athletic_sanction_appeal_messages (district_id, appeal_ref, id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['state_association_sanction_appeals','state_association_sanction_appeal_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner())', t);
    PERFORM eduos_close_to_chief_of_staff(t::regclass);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['athletic_sanction_appeals','athletic_sanction_appeal_messages'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
      WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district())', t);
    EXECUTE format('CREATE POLICY definers_only ON %I AS RESTRICTIVE FOR ALL USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner())', t);
    PERFORM eduos_close_to_chief_of_staff(t::regclass);
  END LOOP;
END $$;

CREATE TRIGGER state_association_sanction_appeal_events_fixed BEFORE UPDATE OR DELETE ON state_association_sanction_appeal_events
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_sanction_history_fixed();
CREATE TRIGGER athletic_sanction_appeal_messages_fixed BEFORE UPDATE OR DELETE ON athletic_sanction_appeal_messages
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_sanction_history_fixed();
-- Each message the association sends tells the notice's readers in the app, as slice 1 does: the school's name only.
CREATE TRIGGER athletic_sanction_appeal_messages_notify AFTER INSERT ON athletic_sanction_appeal_messages
  FOR EACH ROW WHEN (NEW.direction = 'received') EXECUTE FUNCTION eduos_athletic_sanction_notify();

-- ---------------------------------------------------------------- district: filing and withdrawing
-- The caller may file or withdraw for this school: the district's superintendent, or that school's principal
-- with an active membership there. Read from the request's context, never from eduos_is_table_owner().
CREATE FUNCTION eduos_athletic_sanction_appeal_filer(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT eduos_district_association_superintendent()
    OR (coalesce(eduos_ctx_role(), '') = 'principal' AND eduos_ctx_school() = p_school AND EXISTS (
      SELECT 1 FROM memberships m JOIN districts d ON d.id = m.district_id AND d.status = 'active'
       WHERE m.user_id = eduos_ctx_user() AND m.district_id = eduos_ctx_district() AND m.school_id = p_school
         AND m.role = 'principal' AND m.status = 'active'))
$$;

-- The district's message for one appeal step, without sentAt and signature.
CREATE FUNCTION eduos_athletic_sanction_appeal_message(p_district uuid, p_appeal uuid, p_change text, p_note text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('format', 'eduos-athletic-challenge-1', 'kind', 'association_appeal', 'appealRef', a.appeal_ref,
      'sanctionRef', a.sanction_ref, 'associationId', r.association_id, 'fromDistrictId', a.district_id, 'version', a.version, 'change', p_change,
      'grounds', CASE WHEN p_change = 'filed' THEN a.grounds END, 'note', p_note))
    FROM athletic_sanction_appeals a JOIN athletic_sanctions_received r ON r.district_id = a.district_id AND r.sanction_ref = a.sanction_ref
   WHERE a.district_id = p_district AND a.appeal_ref = p_appeal
$$;

-- The checks both district steps share: the caller may act for the sanctioned school, and the district still
-- links to the active association. Returns the district's copy of the sanction, locked. Every appeal step locks
-- the association's sanction row first (then the district's rows), as the amend does, so no two steps deadlock.
CREATE FUNCTION eduos_athletic_sanction_appeal_target(p_sanction uuid) RETURNS athletic_sanctions_received
LANGUAGE plpgsql VOLATILE SET search_path = public, pg_temp AS $$
DECLARE r athletic_sanctions_received;
BEGIN
  IF NOT (eduos_district_association_superintendent() OR coalesce(eduos_ctx_role(), '') = 'principal') THEN
    RAISE EXCEPTION 'appeal_filer_required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM athletic_sanctions_received WHERE district_id = eduos_ctx_district() AND sanction_ref = p_sanction;
  -- A principal of another school learns nothing about this sanction.
  IF r.sanction_ref IS NULL OR NOT eduos_athletic_sanction_appeal_filer(r.school_id) THEN RAISE EXCEPTION 'sanction_not_found' USING ERRCODE = 'P0002'; END IF;
  IF NOT EXISTS (SELECT 1 FROM district_association_links l JOIN state_associations a ON a.id = l.association_id AND a.status = 'active'
      WHERE l.district_id = r.district_id AND l.association_id = r.association_id) THEN
    RAISE EXCEPTION 'link_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM 1 FROM state_association_sanctions WHERE id = r.sanction_ref AND association_id = r.association_id FOR UPDATE;
  SELECT * INTO r FROM athletic_sanctions_received WHERE district_id = r.district_id AND sanction_ref = r.sanction_ref FOR UPDATE;
  RETURN r;
END $$;

-- Keep a district step: the signed message must be exactly this step; the district's copy and the association's
-- copy change in the same transaction.
CREATE FUNCTION eduos_athletic_sanction_appeal_send(p_appeal uuid, p_change text, p_note text, p_envelope jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = public, pg_temp AS $$
DECLARE a athletic_sanction_appeals; r athletic_sanctions_received; sha text := p_envelope->'signature'->>'sha256';
BEGIN
  SELECT * INTO a FROM athletic_sanction_appeals WHERE district_id = eduos_ctx_district() AND appeal_ref = p_appeal;
  SELECT * INTO r FROM athletic_sanctions_received WHERE district_id = a.district_id AND sanction_ref = a.sanction_ref;
  IF NOT coalesce((p_envelope - 'signature' - 'sentAt') = eduos_athletic_sanction_appeal_message(a.district_id, a.appeal_ref, p_change, p_note)
      AND jsonb_typeof(p_envelope->'sentAt') = 'string' AND sha ~ '^[0-9a-f]{64}$', false) THEN
    RAISE EXCEPTION 'message_mismatch' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO athletic_sanction_appeal_messages(district_id, sanction_ref, appeal_ref, direction, change, envelope, sha256)
    VALUES (a.district_id, a.sanction_ref, a.appeal_ref, 'sent', p_change, p_envelope, sha);
  IF p_change = 'filed' THEN
    INSERT INTO state_association_sanction_appeals(id, association_id, district_id, sanction_id, version, grounds)
      VALUES (a.appeal_ref, r.association_id, a.district_id, a.sanction_ref, a.version, a.grounds);
  ELSE
    UPDATE state_association_sanction_appeals SET status = a.status, updated_at = now() WHERE id = a.appeal_ref AND association_id = r.association_id;
  END IF;
  INSERT INTO state_association_sanction_appeal_events(association_id, appeal_id, change, note, sha256, delivered)
    VALUES (r.association_id, a.appeal_ref, p_change, p_note, sha, true);
  PERFORM eduos_state_association_log(r.association_id, 'district_user', NULL, 'appeal_' || p_change,
    format('appeal=%s;sanction=%s;version=%s;sha256=%s', a.appeal_ref, a.sanction_ref, a.version, sha));
END $$;

-- File an appeal against the sanction's current version, before its appealBy day.
CREATE FUNCTION eduos_athletic_sanction_appeal_file(p_appeal uuid, p_sanction uuid, p_grounds text, p_envelope jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r athletic_sanctions_received; s state_association_sanctions;
BEGIN
  r := eduos_athletic_sanction_appeal_target(p_sanction);
  SELECT * INTO s FROM state_association_sanctions WHERE id = r.sanction_ref AND association_id = r.association_id AND district_id = r.district_id FOR UPDATE;
  IF r.status <> 'in_force' OR s.status IS DISTINCT FROM 'in_force' THEN RAISE EXCEPTION 'not_in_force' USING ERRCODE = 'P0001'; END IF;
  IF s.version <> r.version THEN RAISE EXCEPTION 'message_mismatch' USING ERRCODE = 'P0001'; END IF;
  IF eduos_school_today(r.school_id) > (r.latest->>'appealBy')::date THEN RAISE EXCEPTION 'appeal_deadline_passed' USING ERRCODE = 'P0001'; END IF;
  IF EXISTS (SELECT 1 FROM athletic_sanction_appeals WHERE district_id = r.district_id AND sanction_ref = r.sanction_ref AND version = r.version)
      OR EXISTS (SELECT 1 FROM state_association_sanction_appeals WHERE sanction_id = s.id AND version = s.version) THEN
    RAISE EXCEPTION 'already_appealed' USING ERRCODE = 'P0001';
  END IF;
  BEGIN
    INSERT INTO athletic_sanction_appeals(district_id, appeal_ref, sanction_ref, version, grounds) VALUES (r.district_id, p_appeal, r.sanction_ref, r.version, p_grounds);
  EXCEPTION
    WHEN unique_violation THEN RAISE EXCEPTION 'already_appealed' USING ERRCODE = 'P0001';
    WHEN check_violation THEN RAISE EXCEPTION 'invalid_appeal' USING ERRCODE = 'P0001';
  END;
  PERFORM eduos_athletic_sanction_appeal_send(p_appeal, 'filed', NULL, p_envelope);
  RETURN jsonb_build_object('appealRef', p_appeal, 'version', r.version);
END $$;

-- Withdraw an open appeal, with a reason.
CREATE FUNCTION eduos_athletic_sanction_appeal_withdraw(p_appeal uuid, p_note text, p_envelope jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a athletic_sanction_appeals; theirs text;
BEGIN
  SELECT * INTO a FROM athletic_sanction_appeals WHERE district_id = eduos_ctx_district() AND appeal_ref = p_appeal;
  IF a.appeal_ref IS NULL THEN
    IF NOT (eduos_district_association_superintendent() OR coalesce(eduos_ctx_role(), '') = 'principal') THEN
      RAISE EXCEPTION 'appeal_filer_required' USING ERRCODE = '42501';
    END IF;
    RAISE EXCEPTION 'appeal_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM eduos_athletic_sanction_appeal_target(a.sanction_ref);
  SELECT * INTO a FROM athletic_sanction_appeals WHERE district_id = a.district_id AND appeal_ref = p_appeal FOR UPDATE;
  SELECT x.status INTO theirs FROM state_association_sanction_appeals x WHERE x.id = p_appeal FOR UPDATE;
  IF a.status = 'withdrawn' THEN RAISE EXCEPTION 'already_withdrawn' USING ERRCODE = 'P0001'; END IF;
  IF a.status <> 'open' OR theirs IS DISTINCT FROM 'open' THEN RAISE EXCEPTION 'appeal_not_open' USING ERRCODE = 'P0001'; END IF;
  UPDATE athletic_sanction_appeals SET status = 'withdrawn', updated_at = now() WHERE district_id = a.district_id AND appeal_ref = p_appeal;
  PERFORM eduos_athletic_sanction_appeal_send(p_appeal, 'withdrawn', p_note, p_envelope);
  RETURN jsonb_build_object('appealRef', p_appeal, 'status', 'withdrawn');
END $$;

-- The appeals on each sanction the caller may read (eduos_athletic_association_notices decides who reads what),
-- with every message, and whether the caller may file one against the current version now.
CREATE FUNCTION eduos_athletic_sanction_appeals() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('sanctionRef', r.sanction_ref,
      'canAppeal', r.status = 'in_force' AND eduos_athletic_sanction_appeal_filer(r.school_id)
        AND eduos_school_today(r.school_id) <= (r.latest->>'appealBy')::date
        AND NOT EXISTS (SELECT 1 FROM athletic_sanction_appeals a WHERE a.district_id = d AND a.sanction_ref = r.sanction_ref AND a.version = r.version)
        AND EXISTS (SELECT 1 FROM district_association_links l JOIN state_associations sa ON sa.id = l.association_id AND sa.status = 'active'
          WHERE l.district_id = d AND l.association_id = r.association_id),
      'canWithdraw', eduos_athletic_sanction_appeal_filer(r.school_id),
      'appeals', coalesce((SELECT jsonb_agg(jsonb_build_object('appealRef', a.appeal_ref, 'version', a.version, 'status', a.status, 'grounds', a.grounds,
          'hearingOn', a.hearing_on, 'decision', a.decision, 'filedAt', a.filed_at, 'updatedAt', a.updated_at,
          'history', (SELECT jsonb_agg(jsonb_build_object('direction', m.direction, 'change', m.change, 'note', m.envelope->'note',
              'hearingOn', m.envelope->'hearingOn', 'decision', m.envelope->'decision', 'at', m.received_at) ORDER BY m.id)
            FROM athletic_sanction_appeal_messages m WHERE m.district_id = d AND m.appeal_ref = a.appeal_ref)) ORDER BY a.version, a.filed_at)
        FROM athletic_sanction_appeals a WHERE a.district_id = d AND a.sanction_ref = r.sanction_ref), '[]'::jsonb)) ORDER BY r.sanction_ref)
    FROM athletic_sanctions_received r
   WHERE r.district_id = d AND r.sanction_ref IN (SELECT (x->>'sanctionRef')::uuid FROM jsonb_array_elements(eduos_athletic_association_notices()) x)), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------- association: hearing and decision
-- The association's message for one appeal step, without sentAt and signature.
CREATE FUNCTION eduos_state_association_appeal_message(p_appeal uuid, p_change text, p_note text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('format', 'eduos-athletic-challenge-1', 'kind', 'association_appeal_update', 'appealRef', a.id,
      'sanctionRef', a.sanction_id, 'associationId', a.association_id, 'toDistrictId', a.district_id, 'version', a.version, 'change', p_change,
      'hearingOn', a.hearing_on, 'decision', a.decision, 'note', p_note))
    FROM state_association_sanction_appeals a WHERE a.id = p_appeal
$$;

-- After an association step: check the signed message, keep the event, and deliver to the district while it
-- still has a member list here (unlinking deletes it).
CREATE FUNCTION eduos_state_association_appeal_deliver(p_viewer uuid, p_appeal uuid, p_change text, p_note text, p_envelope jsonb, p_staff uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path = public, pg_temp AS $$
DECLARE a state_association_sanction_appeals; sha text := p_envelope->'signature'->>'sha256'; sent boolean;
BEGIN
  SELECT * INTO a FROM state_association_sanction_appeals WHERE id = p_appeal;
  IF NOT coalesce((p_envelope - 'signature' - 'sentAt') = eduos_state_association_appeal_message(p_appeal, p_change, p_note)
      AND jsonb_typeof(p_envelope->'sentAt') = 'string' AND sha ~ '^[0-9a-f]{64}$', false) THEN
    RAISE EXCEPTION 'message_mismatch' USING ERRCODE = 'P0001';
  END IF;
  sent := EXISTS (SELECT 1 FROM state_association_members WHERE association_id = a.association_id AND district_id = a.district_id);
  IF sent THEN
    UPDATE athletic_sanction_appeals SET status = a.status, hearing_on = a.hearing_on, decision = a.decision, updated_at = now()
     WHERE district_id = a.district_id AND appeal_ref = a.id;
    INSERT INTO athletic_sanction_appeal_messages(district_id, sanction_ref, appeal_ref, direction, change, envelope, sha256)
      VALUES (a.district_id, a.sanction_id, a.id, 'received', p_change, p_envelope, sha);
  END IF;
  INSERT INTO state_association_sanction_appeal_events(association_id, appeal_id, change, hearing_on, decision, note, by_staff, sha256, delivered)
    VALUES (a.association_id, a.id, p_change, a.hearing_on, CASE WHEN p_change = 'decided' THEN a.decision END, p_note, p_staff, sha, sent);
  PERFORM eduos_state_association_log(a.association_id, 'viewer', p_viewer, 'appeal_' || p_change,
    format('appeal=%s;sanction=%s;district=%s;version=%s;decision=%s;delivered=%s;sha256=%s', a.id, a.sanction_id, a.district_id, a.version,
      coalesce(a.decision, '-'), sent, sha));
  RETURN sent;
END $$;

-- The association's appeals, each with its history, whether it still reaches the district, and whether this
-- viewer may decide it (the admin group, never the staff member who issued the appealed version).
CREATE FUNCTION eduos_state_association_appeals(p_viewer uuid, p_association uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE staff uuid; grp text;
BEGIN
  staff := eduos_state_association_require_athletics(p_viewer, p_association);
  SELECT m.role_group INTO grp FROM eduos_state_association_member(p_viewer, p_association) m;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'sanctionId', a.sanction_id, 'districtId', a.district_id, 'version', a.version,
      'status', a.status, 'grounds', a.grounds, 'hearingOn', a.hearing_on, 'decision', a.decision, 'filedAt', a.filed_at, 'updatedAt', a.updated_at,
      'delivering', EXISTS (SELECT 1 FROM state_association_members m WHERE m.association_id = a.association_id AND m.district_id = a.district_id),
      'issuedByYou', v.issued_by = staff,
      'canDecide', a.status = 'open' AND grp = 'admin' AND v.issued_by <> staff,
      'history', (SELECT jsonb_agg(jsonb_build_object('change', e.change, 'hearingOn', e.hearing_on, 'decision', e.decision, 'note', e.note,
          'at', e.occurred_at, 'delivered', e.delivered) ORDER BY e.id) FROM state_association_sanction_appeal_events e WHERE e.appeal_id = a.id))
      ORDER BY a.filed_at DESC, a.id)
    FROM state_association_sanction_appeals a JOIN state_association_sanction_versions v ON v.sanction_id = a.sanction_id AND v.version = a.version
   WHERE a.association_id = p_association), '[]'::jsonb);
END $$;

-- The athletics or admin group sets or moves the hearing date of an open appeal (today or later).
CREATE FUNCTION eduos_state_association_appeal_hearing(p_viewer uuid, p_association uuid, p_appeal uuid, p_hearing date, p_envelope jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE staff uuid; a state_association_sanction_appeals; sent boolean;
BEGIN
  staff := eduos_state_association_require_athletics(p_viewer, p_association);
  PERFORM 1 FROM state_association_sanctions s JOIN state_association_sanction_appeals x ON x.sanction_id = s.id
   WHERE x.id = p_appeal AND x.association_id = p_association FOR UPDATE OF s;
  SELECT * INTO a FROM state_association_sanction_appeals WHERE id = p_appeal AND association_id = p_association FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'appeal_not_found' USING ERRCODE = 'P0002'; END IF;
  IF a.status <> 'open' THEN RAISE EXCEPTION 'appeal_not_open' USING ERRCODE = 'P0001'; END IF;
  IF p_hearing IS NULL OR NOT isfinite(p_hearing) OR p_hearing < current_date THEN RAISE EXCEPTION 'invalid_hearing' USING ERRCODE = 'P0001'; END IF;
  IF a.hearing_on = p_hearing THEN RAISE EXCEPTION 'already_set' USING ERRCODE = 'P0001'; END IF;
  UPDATE state_association_sanction_appeals SET hearing_on = p_hearing, updated_at = now() WHERE id = a.id;
  sent := eduos_state_association_appeal_deliver(p_viewer, a.id, 'hearing_set', NULL, p_envelope, staff);
  RETURN jsonb_build_object('id', a.id, 'hearingOn', p_hearing, 'delivered', sent);
END $$;

-- Only the admin group decides, never the staff member who issued the appealed version. Reduced amends the
-- sanction (a new version with p_terms) and overturned rescinds it, each through slice 1's own definer with its
-- own signed message (p_sanction_envelope); upheld changes nothing (p_terms and p_sanction_envelope are null).
CREATE FUNCTION eduos_state_association_appeal_decide(p_viewer uuid, p_association uuid, p_appeal uuid, p_decision text, p_note text,
  p_terms jsonb, p_envelope jsonb, p_sanction_envelope jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE m record; a state_association_sanction_appeals; issuer uuid; sent boolean;
BEGIN
  SELECT * INTO m FROM eduos_state_association_member(p_viewer, p_association);
  IF m.staff_id IS NULL THEN RAISE EXCEPTION 'association_not_found' USING ERRCODE = 'P0002'; END IF;
  IF m.role_group <> 'admin' THEN RAISE EXCEPTION 'admin_group_required' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM state_association_sanctions s JOIN state_association_sanction_appeals x ON x.sanction_id = s.id
   WHERE x.id = p_appeal AND x.association_id = p_association FOR UPDATE OF s;
  SELECT * INTO a FROM state_association_sanction_appeals WHERE id = p_appeal AND association_id = p_association FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'appeal_not_found' USING ERRCODE = 'P0002'; END IF;
  IF a.status = 'decided' THEN RAISE EXCEPTION 'already_decided' USING ERRCODE = 'P0001'; END IF;
  IF a.status <> 'open' THEN RAISE EXCEPTION 'appeal_not_open' USING ERRCODE = 'P0001'; END IF;
  SELECT issued_by INTO issuer FROM state_association_sanction_versions WHERE sanction_id = a.sanction_id AND version = a.version;
  IF issuer = m.staff_id THEN RAISE EXCEPTION 'issuer_cannot_decide' USING ERRCODE = '42501'; END IF;
  IF coalesce(p_decision NOT IN ('upheld','reduced','overturned') OR (p_decision = 'reduced') <> (p_terms IS NOT NULL)
      OR (p_decision = 'upheld') <> (p_sanction_envelope IS NULL) OR p_note IS NULL, true) THEN
    RAISE EXCEPTION 'invalid_decision' USING ERRCODE = 'P0001';
  END IF;
  UPDATE state_association_sanction_appeals SET status = 'decided', decision = p_decision, decided_by = m.staff_id, updated_at = now() WHERE id = a.id;
  sent := eduos_state_association_appeal_deliver(p_viewer, a.id, 'decided', p_note, p_envelope, m.staff_id);
  IF p_decision = 'reduced' THEN
    PERFORM eduos_state_association_sanction_amend(p_viewer, p_association, a.sanction_id, p_terms, p_note, p_sanction_envelope, NULL);
  ELSIF p_decision = 'overturned' THEN
    PERFORM eduos_state_association_sanction_change(p_viewer, p_association, a.sanction_id, 'rescinded', p_note, p_sanction_envelope);
  END IF;
  RETURN jsonb_build_object('id', a.id, 'decision', p_decision, 'delivered', sent);
END $$;

-- ---------------------------------------------------------------- slice 1's amend, now closing an open appeal
-- As db/369, then: an open appeal on the amended version is closed as superseded, with its own signed
-- association_appeal_update message (p_appeal_envelope, null when no appeal is open).
DROP FUNCTION eduos_state_association_sanction_amend(uuid,uuid,uuid,jsonb,text,jsonb);
CREATE FUNCTION eduos_state_association_sanction_amend(p_viewer uuid, p_association uuid, p_sanction uuid, p_terms jsonb, p_note text, p_envelope jsonb,
  p_appeal_envelope jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE staff uuid; s state_association_sanctions; sent boolean; open_appeal uuid;
BEGIN
  staff := eduos_state_association_require_athletics(p_viewer, p_association);
  SELECT * INTO s FROM state_association_sanctions WHERE id = p_sanction AND association_id = p_association FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'sanction_not_found' USING ERRCODE = 'P0002'; END IF;
  IF s.status <> 'in_force' THEN RAISE EXCEPTION 'not_in_force' USING ERRCODE = 'P0001'; END IF;
  SELECT id INTO open_appeal FROM state_association_sanction_appeals WHERE sanction_id = s.id AND version = s.version AND status = 'open' FOR UPDATE;
  IF (open_appeal IS NULL) <> (p_appeal_envelope IS NULL) THEN RAISE EXCEPTION 'appeal_changed' USING ERRCODE = 'P0001'; END IF;
  PERFORM eduos_state_association_sanction_version_add(p_association, s.id, s.version + 1, s.kind, p_terms, staff);
  UPDATE state_association_sanctions SET version = s.version + 1, updated_at = now() WHERE id = s.id;
  sent := eduos_state_association_sanction_deliver(p_viewer, s.id, 'amended', p_note, p_envelope, staff);
  IF open_appeal IS NOT NULL THEN
    UPDATE state_association_sanction_appeals SET status = 'superseded', updated_at = now() WHERE id = open_appeal;
    PERFORM eduos_state_association_appeal_deliver(p_viewer, open_appeal, 'superseded', NULL, p_appeal_envelope, staff);
  END IF;
  RETURN jsonb_strip_nulls(jsonb_build_object('id', s.id, 'version', s.version + 1, 'delivered', sent, 'appealSuperseded', open_appeal));
END $$;

REVOKE ALL ON FUNCTION eduos_athletic_sanction_appeal_filer(uuid), eduos_athletic_sanction_appeal_message(uuid,uuid,text,text),
  eduos_athletic_sanction_appeal_target(uuid), eduos_athletic_sanction_appeal_send(uuid,text,text,jsonb),
  eduos_athletic_sanction_appeal_file(uuid,uuid,text,jsonb), eduos_athletic_sanction_appeal_withdraw(uuid,text,jsonb), eduos_athletic_sanction_appeals(),
  eduos_state_association_appeal_message(uuid,text,text), eduos_state_association_appeal_deliver(uuid,uuid,text,text,jsonb,uuid),
  eduos_state_association_appeals(uuid,uuid), eduos_state_association_appeal_hearing(uuid,uuid,uuid,date,jsonb),
  eduos_state_association_appeal_decide(uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb),
  eduos_state_association_sanction_amend(uuid,uuid,uuid,jsonb,text,jsonb,jsonb) FROM PUBLIC;
