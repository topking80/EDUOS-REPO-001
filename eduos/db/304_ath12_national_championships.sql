CREATE TABLE athletic_national_championships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  association_ref text NOT NULL CHECK (association_ref ~ '^[a-z0-9][a-z0-9-]{1,79}$'),
  activity_title text NOT NULL CHECK (length(activity_title) BETWEEN 2 AND 160 AND activity_title ~ '[^[:space:]]'),
  level text NOT NULL CHECK (level IN ('varsity','junior_varsity','freshman','middle_school')),
  classification text CHECK (length(classification) <= 100 AND classification ~ '[^[:space:]]'),
  name text NOT NULL CHECK (length(name) <= 200 AND name ~ '[^[:space:]]'),
  format text NOT NULL CHECK (format IN ('single_elimination','double_elimination','round_robin','meet')),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  entry_limit smallint NOT NULL CHECK (entry_limit BETWEEN 1 AND 512),
  source_evidence text NOT NULL CHECK (eduos_championship_evidence(source_evidence)),
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'published',
  cancelled_by uuid REFERENCES users(id),
  cancelled_at timestamptz,
  cancel_reason text CHECK (eduos_championship_evidence(cancel_reason)),
  UNIQUE (district_id, id),
  CHECK (isfinite(starts_on) AND isfinite(ends_on) AND starts_on <= ends_on),
  CHECK ((status = 'published' AND num_nonnulls(cancelled_by, cancelled_at, cancel_reason) = 0)
      OR (status = 'cancelled' AND num_nonnulls(cancelled_by, cancelled_at, cancel_reason) = 3))
);

CREATE TABLE athletic_national_championship_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  championship_id uuid NOT NULL,
  state_entry_id uuid NOT NULL REFERENCES athletic_championship_entries(id),
  qualification_basis text NOT NULL CHECK (qualification_basis IN ('state_finish','at_large','appeal_decision')),
  qualification_evidence text CHECK (eduos_championship_evidence(qualification_evidence)),
  seed smallint CHECK (seed BETWEEN 1 AND 512),
  entered_by uuid NOT NULL REFERENCES users(id),
  entered_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'entered',
  confirmed_by uuid REFERENCES users(id),
  confirmed_at timestamptz,
  confirmation_evidence text CHECK (eduos_championship_evidence(confirmation_evidence)),
  final_placement smallint CHECK (final_placement BETWEEN 1 AND 512),
  placed_by uuid REFERENCES users(id),
  placed_at timestamptz,
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, championship_id) REFERENCES athletic_national_championships(district_id, id),
  CHECK (qualification_basis NOT IN ('at_large','appeal_decision') OR qualification_evidence IS NOT NULL),
  CHECK (num_nonnulls(confirmed_by, confirmed_at, confirmation_evidence) IN (0,3)),
  CHECK ((status = 'entered' AND confirmed_by IS NULL) OR (status = 'confirmed' AND confirmed_by IS NOT NULL)),
  CHECK (num_nonnulls(final_placement, placed_by, placed_at) = CASE WHEN final_placement IS NULL THEN 0 ELSE 3 END),
  CHECK (final_placement IS NULL OR status = 'confirmed')
);

CREATE INDEX national_championship_entries_scope ON athletic_national_championship_entries (district_id, championship_id, school_id);
CREATE UNIQUE INDEX national_championship_entry_school ON athletic_national_championship_entries (championship_id, school_id);
CREATE UNIQUE INDEX national_championship_entry_seed ON athletic_national_championship_entries (championship_id, seed)
  WHERE seed IS NOT NULL;
CREATE UNIQUE INDEX national_championship_entry_final_placement ON athletic_national_championship_entries (championship_id, final_placement)
  WHERE final_placement IS NOT NULL;

CREATE INDEX national_championship_state_entry ON athletic_national_championship_entries (state_entry_id);

CREATE FUNCTION eduos_national_championship_writer(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id AND u.status = 'active'
    WHERE m.user_id = eduos_ctx_user() AND m.district_id = eduos_ctx_district()
      AND m.status = 'active' AND m.role NOT IN ('parent','pupil')
      AND m.school_id IS NOT DISTINCT FROM eduos_ctx_school()
      AND (m.role = eduos_ctx_role() OR (m.role = 'vice_principal' AND eduos_ctx_role() = 'principal'))
      AND (eduos_championship_superintendent() OR
        (p_school = m.school_id AND eduos_contest_host_writer(p_school)))
  )
$$;

ALTER TABLE athletic_national_championships ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_national_championships FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_national_championships');
CREATE POLICY tenant_isolation ON athletic_national_championships
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY national_championship_read ON athletic_national_championships AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_national_championship_writer(eduos_ctx_school()));
CREATE POLICY national_championship_record ON athletic_national_championships AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_national_championship_writer(NULL) AND recorded_by = eduos_ctx_user() AND status = 'published');
CREATE POLICY national_championship_cancel ON athletic_national_championships AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_national_championship_writer(NULL))
  WITH CHECK (eduos_national_championship_writer(NULL) AND status = 'cancelled' AND cancelled_by = eduos_ctx_user());

ALTER TABLE athletic_national_championship_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_national_championship_entries FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_national_championship_entries');
CREATE POLICY tenant_isolation ON athletic_national_championship_entries
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY national_championship_entry_read ON athletic_national_championship_entries AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_national_championship_writer(school_id));
CREATE POLICY national_championship_entry_insert ON athletic_national_championship_entries AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_national_championship_writer(school_id) AND status = 'entered' AND entered_by = eduos_ctx_user());
CREATE POLICY national_championship_entry_update ON athletic_national_championship_entries AS RESTRICTIVE FOR UPDATE
  USING (eduos_national_championship_writer(NULL))
  WITH CHECK (eduos_national_championship_writer(NULL) AND status = 'confirmed'
    AND confirmed_by <> entered_by
    AND CASE WHEN final_placement IS NULL THEN confirmed_by = eduos_ctx_user() ELSE placed_by = eduos_ctx_user() END);

CREATE FUNCTION eduos_national_championship_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['status','cancelled_by','cancelled_at','cancel_reason'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','cancelled_by','cancelled_at','cancel_reason']) THEN
    RAISE EXCEPTION 'national championship record is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status <> 'published' OR NEW.status <> 'cancelled' THEN
    RAISE EXCEPTION 'invalid national championship transition' USING ERRCODE = '23514', CONSTRAINT = 'national_championship_not_published';
  END IF;
  NEW.cancelled_at := clock_timestamp();
  RETURN NEW;
END $$;

CREATE FUNCTION eduos_national_championship_entry_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  ch athletic_national_championships%ROWTYPE;
  state_entry athletic_championship_entries%ROWTYPE;
  write_at timestamptz;
  today date;
BEGIN
  IF (NEW.district_id = eduos_ctx_district() AND (
    (TG_OP = 'INSERT' AND eduos_national_championship_writer(NEW.school_id)
      AND NEW.status = 'entered' AND NEW.entered_by = eduos_ctx_user()) OR
    (TG_OP = 'UPDATE' AND eduos_national_championship_writer(NULL) AND NEW.status = 'confirmed'
      AND CASE WHEN NEW.final_placement IS NULL THEN NEW.confirmed_by = eduos_ctx_user()
               ELSE NEW.placed_by = eduos_ctx_user() END))) IS NOT TRUE THEN
    RAISE EXCEPTION 'national championship entry write is forbidden' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['status','confirmed_by','confirmed_at','confirmation_evidence','final_placement','placed_by','placed_at'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','confirmed_by','confirmed_at','confirmation_evidence','final_placement','placed_by','placed_at']) THEN
      RAISE EXCEPTION 'national championship entry is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'entered' AND NEW.final_placement IS NULL THEN
      IF NEW.confirmed_by = OLD.entered_by THEN
        RAISE EXCEPTION 'entrant cannot confirm entry' USING ERRCODE = '23514', CONSTRAINT = 'national_championship_self_confirmation';
      END IF;
    ELSIF OLD.status = 'confirmed' AND OLD.final_placement IS NULL AND NEW.final_placement IS NOT NULL THEN
      IF ROW(NEW.confirmed_by,NEW.confirmed_at,NEW.confirmation_evidence)
         IS DISTINCT FROM ROW(OLD.confirmed_by,OLD.confirmed_at,OLD.confirmation_evidence) THEN
        RAISE EXCEPTION 'national championship confirmation is immutable' USING ERRCODE = '23514';
      END IF;
    ELSE
      RAISE EXCEPTION 'invalid national championship entry transition' USING ERRCODE = '23514', CONSTRAINT = 'national_championship_entry_transition';
    END IF;
  END IF;

  IF current_setting('transaction_isolation') NOT IN ('read committed','read uncommitted') THEN
    RAISE EXCEPTION 'national championship writes require read committed isolation' USING ERRCODE = '25000';
  END IF;
  -- The championship row serializes entry capacity and cancellation.
  SELECT * INTO ch FROM athletic_national_championships
    WHERE district_id = NEW.district_id AND id = NEW.championship_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'national championship not found' USING ERRCODE = '23514', CONSTRAINT = 'national_championship_not_found';
  END IF;
  IF ch.status <> 'published' THEN
    RAISE EXCEPTION 'national championship is cancelled' USING ERRCODE = '23514', CONSTRAINT = 'national_championship_not_published';
  END IF;
  IF NEW.final_placement IS NOT NULL THEN
    write_at := clock_timestamp();
    today := eduos_championship_local_date(NEW.school_id, write_at);
    IF (ch.ends_on < today) IS NOT TRUE THEN
      RAISE EXCEPTION 'national championship has not ended' USING ERRCODE = '23514', CONSTRAINT = 'national_championship_not_ended';
    END IF;
    IF NEW.final_placement > ch.entry_limit THEN
      RAISE EXCEPTION 'placement exceeds entry limit' USING ERRCODE = '23514', CONSTRAINT = 'national_championship_rank_out_of_range';
    END IF;
    NEW.placed_at := write_at;
    RETURN NEW;
  END IF;
  SELECT * INTO state_entry FROM athletic_championship_entries e
    WHERE e.id = NEW.state_entry_id AND e.district_id = NEW.district_id AND e.school_id = NEW.school_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'state entry not found' USING ERRCODE = '23514', CONSTRAINT = 'national_championship_state_entry_not_found';
  END IF;
  PERFORM 1 FROM athletic_championships s WHERE s.id = state_entry.championship_id
    AND s.district_id = NEW.district_id AND s.status = 'published'
    AND s.activity_title = ch.activity_title AND s.level = ch.level FOR SHARE;
  IF NOT FOUND OR state_entry.status <> 'confirmed'
      OR (NEW.qualification_basis = 'state_finish' AND state_entry.final_placement IS NULL) THEN
    RAISE EXCEPTION 'state entry is ineligible' USING ERRCODE = '23514', CONSTRAINT = 'national_championship_state_entry_ineligible';
  END IF;
  write_at := clock_timestamp();
  IF TG_OP = 'INSERT' THEN
    today := eduos_championship_local_date(NEW.school_id, write_at);
    IF (ch.starts_on > today) IS NOT TRUE THEN
      RAISE EXCEPTION 'national championship entry is closed' USING ERRCODE = '23514', CONSTRAINT = 'national_championship_entry_closed';
    END IF;
    IF NEW.seed > ch.entry_limit THEN
      RAISE EXCEPTION 'seed exceeds entry limit' USING ERRCODE = '23514', CONSTRAINT = 'national_championship_rank_out_of_range';
    END IF;
    IF (SELECT count(*) FROM athletic_national_championship_entries e
        WHERE e.championship_id = ch.id) >= ch.entry_limit THEN
      RAISE EXCEPTION 'national championship is full' USING ERRCODE = '23514', CONSTRAINT = 'national_championship_entry_limit';
    END IF;
    NEW.entered_at := write_at;
  ELSE
    NEW.confirmed_at := write_at;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER national_championship_guard BEFORE UPDATE ON athletic_national_championships
  FOR EACH ROW EXECUTE FUNCTION eduos_national_championship_guard();
CREATE TRIGGER national_championship_entry_guard BEFORE INSERT OR UPDATE ON athletic_national_championship_entries
  FOR EACH ROW EXECUTE FUNCTION eduos_national_championship_entry_guard();

REVOKE ALL ON FUNCTION eduos_national_championship_writer(uuid), eduos_national_championship_guard(),
  eduos_national_championship_entry_guard() FROM PUBLIC;
