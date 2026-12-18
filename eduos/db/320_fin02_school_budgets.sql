-- FIN-02: school budgets per school and fiscal year.
-- A school's finance lead drafts lines and submits; district finance approves
-- or returns. The database enforces scope, lifecycle, separation of duties and
-- an approved-budget line lock. Runtime callers use the guarded functions only.

CREATE TABLE school_budgets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  fiscal_year text NOT NULL CHECK (
    fiscal_year ~ '^[0-9]{4}-[0-9]{2}$'
    AND substring(fiscal_year from 6 for 2)::int = (substring(fiscal_year from 1 for 4)::int + 1) % 100),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','approved','returned')),
  prepared_by uuid NOT NULL REFERENCES users(id),
  prepared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  submitted_by uuid REFERENCES users(id),
  submitted_at timestamptz,
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  decision_reason text CHECK (decision_reason IS NULL OR length(decision_reason) <= 500),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  UNIQUE (district_id, school_id, fiscal_year),
  UNIQUE (district_id, id),
  CHECK ((status = 'draft') = (submitted_by IS NULL)),
  CHECK ((submitted_by IS NULL) = (submitted_at IS NULL)),
  CHECK ((status IN ('approved','returned')) = (decided_by IS NOT NULL)),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  CHECK (decided_by IS NULL OR decided_by <> prepared_by),
  CHECK (decided_by IS NULL OR decided_by <> submitted_by),
  CHECK (submitted_at IS NULL OR submitted_at >= prepared_at),
  CHECK (decided_at IS NULL OR (submitted_at IS NOT NULL AND decided_at >= submitted_at))
);
CREATE INDEX school_budgets_scope_recent ON school_budgets(district_id, school_id, fiscal_year DESC);

CREATE TABLE school_budget_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  budget_id uuid NOT NULL,
  line_no integer NOT NULL CHECK (line_no BETWEEN 1 AND 9999),
  category text NOT NULL CHECK (
    length(btrim(category)) BETWEEN 1 AND 80
    AND category ~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]*$'),
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 500),
  amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 0 AND 1000000000000),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, budget_id) REFERENCES school_budgets(district_id, id),
  UNIQUE (budget_id, line_no)
);
CREATE INDEX school_budget_lines_budget ON school_budget_lines(district_id, budget_id, line_no);

-- A district-wide superintendent or a principal/vice principal at the exact
-- school may read and prepare. Anyone else is out of scope.
CREATE FUNCTION eduos_school_budget_scope(p_district uuid, p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id AND u.status = 'active'
     WHERE m.user_id = eduos_ctx_user() AND m.district_id = p_district AND m.status = 'active'
       AND ((m.role = 'superintendent' AND m.school_id IS NULL)
         OR (m.role IN ('principal','vice_principal') AND m.school_id = p_school))
  )
$$;

-- Only a district-wide superintendent approves or returns a submitted budget.
CREATE FUNCTION eduos_school_budget_is_district_finance(p_district uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id AND u.status = 'active'
     WHERE m.user_id = eduos_ctx_user() AND m.district_id = p_district AND m.status = 'active'
       AND m.role = 'superintendent' AND m.school_id IS NULL
  )
$$;

ALTER TABLE school_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_budgets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_budgets
  USING (eduos_is_table_owner() OR (district_id = eduos_ctx_district()
    AND eduos_school_budget_scope(district_id, school_id)))
  WITH CHECK (eduos_is_table_owner() OR (district_id = eduos_ctx_district()
    AND eduos_school_budget_scope(district_id, school_id)));

ALTER TABLE school_budget_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_budget_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_budget_lines
  USING (eduos_is_table_owner() OR (district_id = eduos_ctx_district() AND EXISTS (
    SELECT 1 FROM school_budgets b
     WHERE b.id = school_budget_lines.budget_id AND b.district_id = school_budget_lines.district_id
       AND eduos_school_budget_scope(b.district_id, b.school_id))))
  WITH CHECK (eduos_is_table_owner() OR (district_id = eduos_ctx_district() AND EXISTS (
    SELECT 1 FROM school_budgets b
     WHERE b.id = school_budget_lines.budget_id AND b.district_id = school_budget_lines.district_id
       AND eduos_school_budget_scope(b.district_id, b.school_id))));

DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('school_budgets');
    PERFORM eduos_close_to_chief_of_staff('school_budget_lines');
  END IF;
END $$;

-- Create is idempotent per school and fiscal year, so a retry returns the same
-- budget instead of failing on the unique key.
CREATE FUNCTION eduos_school_budget_create(p_school uuid, p_fiscal_year text,
  OUT budget school_budgets, OUT created boolean)
RETURNS record LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); u uuid := eduos_ctx_user(); b school_budgets;
BEGIN
  IF d IS NULL OR u IS NULL OR p_school IS NULL OR NOT eduos_school_budget_scope(d, p_school)
     OR NOT EXISTS (SELECT 1 FROM schools WHERE district_id = d AND id = p_school) THEN
    RAISE EXCEPTION 'school budget scope denied' USING ERRCODE = '42501';
  END IF;
  IF p_fiscal_year IS NULL OR p_fiscal_year !~ '^[0-9]{4}-[0-9]{2}$'
     OR substring(p_fiscal_year from 6 for 2)::int <> (substring(p_fiscal_year from 1 for 4)::int + 1) % 100 THEN
    RAISE EXCEPTION 'invalid fiscal year' USING ERRCODE = '22023';
  END IF;
  INSERT INTO school_budgets(district_id, school_id, fiscal_year, prepared_by)
  VALUES (d, p_school, p_fiscal_year, u)
  ON CONFLICT (district_id, school_id, fiscal_year) DO NOTHING
  RETURNING * INTO b;
  created := b.id IS NOT NULL;
  IF NOT created THEN
    SELECT * INTO b FROM school_budgets
     WHERE district_id = d AND school_id = p_school AND fiscal_year = p_fiscal_year FOR UPDATE;
  END IF;
  budget := b;
END $$;

CREATE FUNCTION eduos_school_budget_add_line(p_budget uuid, p_line_no integer, p_category text,
  p_description text, p_amount_cents bigint)
RETURNS school_budget_lines LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); u uuid := eduos_ctx_user(); b school_budgets; l school_budget_lines;
BEGIN
  IF d IS NULL OR u IS NULL OR p_budget IS NULL THEN
    RAISE EXCEPTION 'school budget scope denied' USING ERRCODE = '42501';
  END IF;
  IF p_line_no IS NULL OR p_line_no NOT BETWEEN 1 AND 9999
     OR p_category IS NULL OR length(btrim(p_category)) NOT BETWEEN 1 AND 80
     OR p_category !~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]*$'
     OR p_description IS NULL OR length(btrim(p_description)) NOT BETWEEN 1 AND 500
     OR p_amount_cents IS NULL OR p_amount_cents NOT BETWEEN 0 AND 1000000000000 THEN
    RAISE EXCEPTION 'invalid school budget line' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM school_budgets WHERE id = p_budget AND district_id = d FOR UPDATE;
  IF b.id IS NULL OR NOT eduos_school_budget_scope(b.district_id, b.school_id) THEN
    RAISE EXCEPTION 'school budget not found' USING ERRCODE = '42501';
  END IF;
  IF b.status NOT IN ('draft','returned') THEN
    RAISE EXCEPTION 'school budget is locked' USING ERRCODE = '23514';
  END IF;
  INSERT INTO school_budget_lines(district_id, budget_id, line_no, category, description, amount_cents, created_by)
  VALUES (d, b.id, p_line_no, btrim(p_category), btrim(p_description), p_amount_cents, u)
  RETURNING * INTO l;
  RETURN l;
END $$;

CREATE FUNCTION eduos_school_budget_update_line(p_budget uuid, p_line uuid, p_category text,
  p_description text, p_amount_cents bigint)
RETURNS school_budget_lines LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); u uuid := eduos_ctx_user(); b school_budgets; l school_budget_lines; bid uuid;
BEGIN
  IF d IS NULL OR u IS NULL OR p_budget IS NULL OR p_line IS NULL THEN
    RAISE EXCEPTION 'school budget scope denied' USING ERRCODE = '42501';
  END IF;
  IF p_category IS NULL OR length(btrim(p_category)) NOT BETWEEN 1 AND 80
     OR p_category !~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]*$'
     OR p_description IS NULL OR length(btrim(p_description)) NOT BETWEEN 1 AND 500
     OR p_amount_cents IS NULL OR p_amount_cents NOT BETWEEN 0 AND 1000000000000 THEN
    RAISE EXCEPTION 'invalid school budget line' USING ERRCODE = '22023';
  END IF;
  SELECT budget_id INTO bid FROM school_budget_lines WHERE id = p_line AND district_id = d;
  IF bid IS NULL OR bid IS DISTINCT FROM p_budget THEN
    RAISE EXCEPTION 'school budget line not found' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM school_budgets WHERE id = p_budget AND district_id = d FOR UPDATE;
  IF b.id IS NULL OR NOT eduos_school_budget_scope(b.district_id, b.school_id) THEN
    RAISE EXCEPTION 'school budget not found' USING ERRCODE = '42501';
  END IF;
  IF b.status NOT IN ('draft','returned') THEN
    RAISE EXCEPTION 'school budget is locked' USING ERRCODE = '23514';
  END IF;
  UPDATE school_budget_lines SET category = btrim(p_category), description = btrim(p_description),
    amount_cents = p_amount_cents
   WHERE id = p_line AND budget_id = b.id AND district_id = d
  RETURNING * INTO l;
  IF l.id IS NULL THEN
    RAISE EXCEPTION 'school budget line not found' USING ERRCODE = '42501';
  END IF;
  RETURN l;
END $$;

CREATE FUNCTION eduos_school_budget_delete_line(p_budget uuid, p_line uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); u uuid := eduos_ctx_user(); b school_budgets; bid uuid;
BEGIN
  IF d IS NULL OR u IS NULL OR p_budget IS NULL OR p_line IS NULL THEN
    RAISE EXCEPTION 'school budget scope denied' USING ERRCODE = '42501';
  END IF;
  SELECT budget_id INTO bid FROM school_budget_lines WHERE id = p_line AND district_id = d;
  IF bid IS NULL OR bid IS DISTINCT FROM p_budget THEN
    RAISE EXCEPTION 'school budget line not found' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM school_budgets WHERE id = p_budget AND district_id = d FOR UPDATE;
  IF b.id IS NULL OR NOT eduos_school_budget_scope(b.district_id, b.school_id) THEN
    RAISE EXCEPTION 'school budget not found' USING ERRCODE = '42501';
  END IF;
  IF b.status NOT IN ('draft','returned') THEN
    RAISE EXCEPTION 'school budget is locked' USING ERRCODE = '23514';
  END IF;
  DELETE FROM school_budget_lines WHERE id = p_line AND budget_id = b.id AND district_id = d;
END $$;

CREATE FUNCTION eduos_school_budget_submit(p_budget uuid)
RETURNS school_budgets LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); u uuid := eduos_ctx_user(); b school_budgets;
BEGIN
  IF d IS NULL OR u IS NULL OR p_budget IS NULL THEN
    RAISE EXCEPTION 'school budget scope denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM school_budgets WHERE id = p_budget AND district_id = d FOR UPDATE;
  IF b.id IS NULL OR NOT eduos_school_budget_scope(b.district_id, b.school_id) THEN
    RAISE EXCEPTION 'school budget not found' USING ERRCODE = '42501';
  END IF;
  IF b.status NOT IN ('draft','returned') THEN
    RAISE EXCEPTION 'school budget cannot be submitted from this state' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM school_budget_lines WHERE district_id = d AND budget_id = b.id) THEN
    RAISE EXCEPTION 'school budget needs at least one line' USING ERRCODE = '23514';
  END IF;
  UPDATE school_budgets SET status = 'submitted', submitted_by = u, submitted_at = clock_timestamp(),
    decided_by = NULL, decided_at = NULL, decision_reason = NULL
   WHERE id = b.id RETURNING * INTO b;
  RETURN b;
END $$;

CREATE FUNCTION eduos_school_budget_decide(p_budget uuid, p_approve boolean, p_reason text DEFAULT NULL)
RETURNS school_budgets LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); u uuid := eduos_ctx_user(); b school_budgets; next_state text;
BEGIN
  IF d IS NULL OR u IS NULL OR p_budget IS NULL OR NOT eduos_school_budget_is_district_finance(d) THEN
    RAISE EXCEPTION 'school budget approval requires district finance' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM school_budgets WHERE id = p_budget AND district_id = d FOR UPDATE;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'school budget not found' USING ERRCODE = '42501';
  END IF;
  IF NOT eduos_school_budget_is_district_finance(d) THEN
    RAISE EXCEPTION 'school budget approval requires district finance' USING ERRCODE = '42501';
  END IF;
  IF b.status <> 'submitted' THEN
    RAISE EXCEPTION 'school budget is not awaiting a decision' USING ERRCODE = '23514';
  END IF;
  IF b.submitted_by IS NULL OR u = b.prepared_by OR u = b.submitted_by THEN
    RAISE EXCEPTION 'approver must be independent' USING ERRCODE = '42501';
  END IF;
  IF p_approve IS NULL OR (p_reason IS NOT NULL AND length(p_reason) > 500) THEN
    RAISE EXCEPTION 'invalid school budget decision' USING ERRCODE = '22023';
  END IF;
  next_state := CASE WHEN p_approve THEN 'approved' ELSE 'returned' END;
  UPDATE school_budgets SET status = next_state, decided_by = u, decided_at = clock_timestamp(),
    decision_reason = nullif(btrim(p_reason), '')
   WHERE id = b.id RETURNING * INTO b;
  RETURN b;
END $$;

CREATE FUNCTION eduos_school_budget_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutable text[] := ARRAY['status','submitted_by','submitted_at','decided_by','decided_at','decision_reason'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'school budgets are retained' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.submitted_by IS NOT NULL OR NEW.submitted_at IS NOT NULL
       OR NEW.decided_by IS NOT NULL OR NEW.decided_at IS NOT NULL OR NEW.decision_reason IS NOT NULL THEN
      RAISE EXCEPTION 'school budgets start as drafts' USING ERRCODE = '23514';
    END IF;
    NEW.prepared_at := clock_timestamp();
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable) THEN
    RAISE EXCEPTION 'school budget identity is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status IN ('draft','returned') AND NEW.status = 'submitted' THEN
    IF NEW.submitted_by IS NULL THEN
      RAISE EXCEPTION 'school budget submitter is required' USING ERRCODE = '23514';
    END IF;
    NEW.submitted_at := clock_timestamp();
    NEW.decided_by := NULL;
    NEW.decided_at := NULL;
    NEW.decision_reason := NULL;
  ELSIF OLD.status = 'submitted' AND NEW.status IN ('approved','returned') THEN
    IF NEW.decided_by IS NULL OR NEW.decided_by = NEW.prepared_by OR NEW.decided_by = NEW.submitted_by THEN
      RAISE EXCEPTION 'approver must be independent' USING ERRCODE = '23514';
    END IF;
    NEW.decided_at := clock_timestamp();
  ELSE
    RAISE EXCEPTION 'invalid school budget transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

-- Lines are editable only while the parent budget is a draft or returned, and
-- the write takes the parent lock first so a concurrent submit cannot slip in.
CREATE FUNCTION eduos_school_budget_line_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE st text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.district_id, NEW.budget_id, NEW.line_no, NEW.created_by, NEW.created_at)
        IS DISTINCT FROM (OLD.id, OLD.district_id, OLD.budget_id, OLD.line_no, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'school budget line identity is immutable' USING ERRCODE = '23514';
    END IF;
    SELECT status INTO st FROM school_budgets WHERE district_id = OLD.district_id AND id = OLD.budget_id FOR UPDATE;
  ELSIF TG_OP = 'INSERT' THEN
    SELECT status INTO st FROM school_budgets WHERE district_id = NEW.district_id AND id = NEW.budget_id FOR UPDATE;
  ELSE
    SELECT status INTO st FROM school_budgets WHERE district_id = OLD.district_id AND id = OLD.budget_id FOR UPDATE;
  END IF;
  IF st IS NULL THEN
    RAISE EXCEPTION 'school budget not found' USING ERRCODE = '23503';
  END IF;
  IF st NOT IN ('draft','returned') THEN
    RAISE EXCEPTION 'school budget is locked' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.created_at := clock_timestamp();
  ELSIF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION eduos_school_budget_scope(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_school_budget_is_district_finance(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_school_budget_create(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_school_budget_add_line(uuid, integer, text, text, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_school_budget_update_line(uuid, uuid, text, text, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_school_budget_delete_line(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_school_budget_submit(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_school_budget_decide(uuid, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_school_budget_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_school_budget_line_guard() FROM PUBLIC;

CREATE TRIGGER school_budget_guard BEFORE INSERT OR UPDATE OR DELETE ON school_budgets
  FOR EACH ROW EXECUTE FUNCTION eduos_school_budget_guard();
CREATE TRIGGER school_budget_line_guard BEFORE INSERT OR UPDATE OR DELETE ON school_budget_lines
  FOR EACH ROW EXECUTE FUNCTION eduos_school_budget_line_guard();
