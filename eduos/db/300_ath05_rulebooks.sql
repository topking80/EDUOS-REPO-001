CREATE TABLE athletic_rulebooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  association_ref text NOT NULL CHECK (association_ref ~ '^[a-z0-9][a-z0-9-]{1,79}$'),
  activity_id uuid NOT NULL,
  season_label text NOT NULL CHECK (length(season_label) <= 100 AND season_label ~ '[^[:space:]]'),
  effective_from date NOT NULL,
  effective_to date NOT NULL,
  title text NOT NULL CHECK (length(title) <= 200 AND title ~ '[^[:space:]]'),
  edition_label text NOT NULL CHECK (length(edition_label) <= 100 AND edition_label ~ '[^[:space:]]'),
  publisher_url text CHECK (length(publisher_url) <= 2048 AND strpos(publisher_url, chr(92)) = 0
    AND publisher_url ~ '^https://([a-zA-Z0-9.-]+|\[[a-fA-F0-9:.]+\])(?::[0-9]{1,5})?([/?#][^[:space:][:cntrl:]]*)?$'
    AND coalesce(substring(publisher_url FROM '^https://[^/?#]+:([0-9]{1,5})(?:[/?#]|$)')::integer, 0) <= 65535),
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'active',
  retired_by uuid REFERENCES users(id),
  retired_at timestamptz,
  retire_reason text CHECK (length(retire_reason) <= 500 AND length(regexp_replace(retire_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g')) >= 3),
  UNIQUE (district_id, id),
  CHECK (isfinite(effective_from) AND isfinite(effective_to) AND effective_to >= effective_from),
  CHECK ((status = 'active' AND retired_by IS NULL AND retired_at IS NULL AND retire_reason IS NULL)
      OR (status = 'retired' AND retired_by IS NOT NULL AND retired_at IS NOT NULL AND retire_reason IS NOT NULL))
);

CREATE TABLE athletic_rule_modifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  rulebook_id uuid NOT NULL,
  section_ref text NOT NULL CHECK (length(section_ref) <= 100 AND section_ref ~ '[^[:space:]]'),
  summary text NOT NULL CHECK (length(summary) <= 500 AND summary ~ '[^[:space:]]'),
  rationale text NOT NULL CHECK (length(rationale) <= 500 AND rationale ~ '[^[:space:]]'),
  proposed_by uuid NOT NULL REFERENCES users(id),
  proposed_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'proposed',
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  withdrawn_by uuid REFERENCES users(id),
  withdrawn_at timestamptz,
  withdraw_reason text CHECK (length(withdraw_reason) <= 500 AND length(regexp_replace(withdraw_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g')) >= 3),
  CONSTRAINT athletic_rule_modification_rulebook_fk FOREIGN KEY (district_id, rulebook_id) REFERENCES athletic_rulebooks(district_id, id),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  CHECK ((status = 'proposed' AND approved_by IS NULL)
      OR (status = 'approved' AND approved_by IS NOT NULL) OR status = 'withdrawn'),
  CHECK ((status = 'withdrawn') = (withdrawn_by IS NOT NULL)
     AND (status = 'withdrawn') = (withdrawn_at IS NOT NULL)
     AND (status = 'withdrawn') = (withdraw_reason IS NOT NULL))
);

CREATE INDEX athletic_rulebooks_activity ON athletic_rulebooks(district_id, activity_id, association_ref);
CREATE INDEX athletic_rule_modifications_rulebook ON athletic_rule_modifications(district_id, rulebook_id);

ALTER TABLE athletic_rulebooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_rulebooks FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_rulebooks');

CREATE POLICY tenant_isolation ON athletic_rulebooks
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY athletic_rulebook_read ON athletic_rulebooks AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent','principal')
    OR eduos_is_athletic_director(eduos_ctx_school()));
-- Like ATH-08 credentials, rulebooks are district records controlled by the superintendent.
CREATE POLICY athletic_rulebook_record ON athletic_rulebooks AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL
    AND status = 'active' AND recorded_by = eduos_ctx_user());
-- The parent guard needs the owner's row-lock access to the book.
CREATE POLICY athletic_rulebook_retire ON athletic_rulebooks AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL))
  WITH CHECK (retired_by = eduos_ctx_user());

CREATE FUNCTION eduos_rulebook_director(p_rulebook uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM athletic_rulebooks b JOIN school_activities a
      ON a.id = b.activity_id AND a.district_id = b.district_id
    WHERE b.id = p_rulebook AND a.kind = 'sport' AND eduos_is_athletic_director(a.school_id)
  )
$$;

ALTER TABLE athletic_rule_modifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_rule_modifications FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_rule_modifications');

CREATE POLICY tenant_isolation ON athletic_rule_modifications
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY athletic_rule_modification_read ON athletic_rule_modifications AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent','principal')
    OR eduos_is_athletic_director(eduos_ctx_school()));
CREATE POLICY athletic_rule_modification_propose ON athletic_rule_modifications AS RESTRICTIVE FOR INSERT
  WITH CHECK (status = 'proposed' AND proposed_by = eduos_ctx_user()
    AND ((eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL) OR eduos_rulebook_director(rulebook_id)));
CREATE POLICY athletic_rule_modification_update ON athletic_rule_modifications AS RESTRICTIVE FOR UPDATE
  USING ((eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL) OR eduos_rulebook_director(rulebook_id))
  WITH CHECK ((status = 'approved' AND eduos_ctx_role() = 'superintendent'
    AND approved_by = eduos_ctx_user()) OR (status = 'withdrawn' AND withdrawn_by = eduos_ctx_user()));

CREATE FUNCTION eduos_athletic_rulebook_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM school_activities a WHERE a.id = NEW.activity_id
        AND a.district_id = NEW.district_id AND a.kind = 'sport') THEN
      RAISE EXCEPTION 'rulebook activity not found' USING ERRCODE = '23514', CONSTRAINT = 'rulebook_activity_not_found';
    END IF;
    -- The overlap query must see inserts committed while waiting for this key.
    IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
      RAISE EXCEPTION 'rulebook recording requires read committed isolation' USING ERRCODE = '25000';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('athletic-rulebook:' || NEW.district_id || ':' ||
      NEW.activity_id || ':' || NEW.association_ref, 0));
    IF NEW.status = 'active' AND EXISTS (
      SELECT 1 FROM athletic_rulebooks b WHERE b.id <> NEW.id AND b.status = 'active'
        AND b.district_id = NEW.district_id AND b.activity_id = NEW.activity_id AND b.association_ref = NEW.association_ref
        AND b.effective_from <= NEW.effective_to AND b.effective_to >= NEW.effective_from
    ) THEN
      RAISE EXCEPTION 'active rulebook overlaps' USING ERRCODE = '23P01', CONSTRAINT = 'rulebook_overlap';
    END IF;
    RETURN NEW;
  END IF;

  IF ROW(NEW.id, NEW.district_id, NEW.activity_id, NEW.association_ref, NEW.season_label, NEW.effective_from,
         NEW.effective_to, NEW.title, NEW.edition_label, NEW.publisher_url, NEW.recorded_by, NEW.recorded_at)
     IS DISTINCT FROM
     ROW(OLD.id, OLD.district_id, OLD.activity_id, OLD.association_ref, OLD.season_label, OLD.effective_from,
         OLD.effective_to, OLD.title, OLD.edition_label, OLD.publisher_url, OLD.recorded_by, OLD.recorded_at) THEN
    RAISE EXCEPTION 'rulebook edition is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status <> 'active' THEN
    RAISE EXCEPTION 'invalid rulebook transition' USING ERRCODE = '23514';
  END IF;
  NEW.retired_at := now();
  RETURN NEW;
END $$;

CREATE FUNCTION eduos_athletic_rule_modification_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF ROW(NEW.id, NEW.district_id, NEW.rulebook_id, NEW.section_ref, NEW.summary, NEW.rationale, NEW.proposed_by, NEW.proposed_at)
     IS DISTINCT FROM
     ROW(OLD.id, OLD.district_id, OLD.rulebook_id, OLD.section_ref, OLD.summary, OLD.rationale, OLD.proposed_by, OLD.proposed_at) THEN
    RAISE EXCEPTION 'rule modification proposal is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'proposed' AND NEW.status = 'approved' THEN
    NEW.approved_at := now();
  ELSIF OLD.status IN ('proposed','approved') AND NEW.status = 'withdrawn' THEN
    IF ROW(NEW.approved_by, NEW.approved_at) IS DISTINCT FROM ROW(OLD.approved_by, OLD.approved_at) THEN
      RAISE EXCEPTION 'rule modification approval is immutable' USING ERRCODE = '23514';
    END IF;
    NEW.withdrawn_at := now();
  ELSE
    RAISE EXCEPTION 'invalid rule modification transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

-- The trigger locks the parent against retirement without giving directors update access to rulebooks.
CREATE FUNCTION eduos_athletic_rule_modification_parent_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  parent_status text;
  parent_end date;
BEGIN
  SELECT b.status, b.effective_to INTO STRICT parent_status, parent_end
    FROM athletic_rulebooks b WHERE b.id = NEW.rulebook_id AND b.district_id = NEW.district_id FOR SHARE;
  IF parent_status <> 'active' THEN
    RAISE EXCEPTION 'rulebook is retired' USING ERRCODE = '23514', CONSTRAINT = 'rulebook_retired';
  END IF;
  IF NEW.status = 'approved' THEN
    IF NEW.approved_by = NEW.proposed_by THEN
      RAISE EXCEPTION 'proposer cannot approve this modification' USING ERRCODE = '23514';
    END IF;
    IF parent_end < current_date THEN
      RAISE EXCEPTION 'rulebook has expired' USING ERRCODE = '23514', CONSTRAINT = 'rulebook_expired';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER athletic_rulebook_insert_guard AFTER INSERT ON athletic_rulebooks
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_rulebook_guard();
CREATE TRIGGER athletic_rulebook_update_guard BEFORE UPDATE ON athletic_rulebooks
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_rulebook_guard();
CREATE TRIGGER athletic_rule_modification_update_guard BEFORE UPDATE ON athletic_rule_modifications
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_rule_modification_guard();
CREATE TRIGGER athletic_rule_modification_approval_guard AFTER UPDATE ON athletic_rule_modifications
  FOR EACH ROW WHEN (NEW.status = 'approved') EXECUTE FUNCTION eduos_athletic_rule_modification_parent_guard();
CREATE TRIGGER athletic_rule_modification_insert_guard AFTER INSERT ON athletic_rule_modifications
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_rule_modification_parent_guard();

REVOKE ALL ON FUNCTION eduos_rulebook_director(uuid), eduos_athletic_rulebook_guard(),
  eduos_athletic_rule_modification_guard(), eduos_athletic_rule_modification_parent_guard() FROM PUBLIC;
