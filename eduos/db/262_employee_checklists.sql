-- OPS-03 (backlog 2.1): onboarding and offboarding checklists for staff. A
-- checklist is opened for a staff member by the people who review that
-- account (db/241: the principal for their school's staff, the superintendent,
-- the IT administrator below district leadership; never for oneself). Each item
-- is ticked once, with who and when from the database. Two items are tied to
-- the account itself and cannot be ticked while the account says otherwise:
-- "access granted" needs an active membership, and "access removed" needs
-- none. The checklist closes only when every item is done. It records the
-- steps; it grants and removes nothing (access reviews, db/241, do that).
-- Items are fixed per kind, so nothing free-typed (and no PII) is stored.

CREATE FUNCTION eduos_checklist_item_keys(p_kind text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE p_kind
    WHEN 'onboarding' THEN ARRAY['identity_verified', 'background_check_on_file', 'role_and_school_confirmed', 'access_granted', 'training_assigned', 'equipment_issued']
    WHEN 'offboarding' THEN ARRAY['duties_reassigned', 'equipment_returned', 'records_reviewed', 'access_removed']
  END
$$;
REVOKE ALL ON FUNCTION eduos_checklist_item_keys(text) FROM PUBLIC;

CREATE TABLE employee_checklists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid, -- the staff member's school; null for district staff
  user_id uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('onboarding', 'offboarding')),
  opened_by uuid NOT NULL REFERENCES users(id),
  opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  closed_by uuid REFERENCES users(id),
  closed_at timestamptz,
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  UNIQUE (district_id, id),
  CHECK ((closed_by IS NULL) = (closed_at IS NULL))
);
CREATE UNIQUE INDEX employee_checklists_open ON employee_checklists(user_id, kind) WHERE closed_at IS NULL;
CREATE INDEX employee_checklists_user ON employee_checklists(district_id, user_id);

CREATE TABLE employee_checklist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  checklist_id uuid NOT NULL,
  item_key text NOT NULL,
  done_by uuid REFERENCES users(id),
  done_at timestamptz,
  FOREIGN KEY (district_id, checklist_id) REFERENCES employee_checklists(district_id, id),
  UNIQUE (checklist_id, item_key),
  CHECK ((done_by IS NULL) = (done_at IS NULL))
);

-- Does this person hold an active staff membership? A definer: the caller (a
-- principal) cannot see a district-level membership of the same person.
CREATE FUNCTION eduos_has_active_staff_access(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = p_user AND m.district_id = eduos_ctx_district()
                   AND m.status = 'active' AND m.role NOT IN ('parent', 'pupil', 'coach'))
$$;
REVOKE ALL ON FUNCTION eduos_has_active_staff_access(uuid) FROM PUBLIC;

-- Who opens and reads checklists: the district, and a school's principal for that school.
CREATE FUNCTION eduos_checklist_lead(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_ctx_role() IN ('superintendent', 'it_admin')
      OR (eduos_ctx_role() = 'principal' AND NOT eduos_ctx_is_vice_principal() AND p_school IS NOT NULL AND p_school = eduos_ctx_school())
$$;
REVOKE ALL ON FUNCTION eduos_checklist_lead(uuid) FROM PUBLIC;

-- Opening needs a staff account the caller reviews; closing needs every item done.
CREATE FUNCTION eduos_employee_checklist_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m memberships;
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO m FROM memberships x WHERE x.user_id = NEW.user_id AND x.district_id = NEW.district_id AND eduos_access_reviewer(x)
      ORDER BY (x.status = 'active') DESC, x.school_id NULLS LAST LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'not a staff account you manage' USING ERRCODE = '23514'; END IF;
    NEW.school_id = m.school_id;
    NEW.closed_by = NULL; NEW.closed_at = NULL;
    RETURN NEW;
  END IF;
  IF OLD.closed_at IS NOT NULL THEN RAISE EXCEPTION 'the checklist is closed' USING ERRCODE = '23514'; END IF;
  IF EXISTS (SELECT 1 FROM employee_checklist_items i WHERE i.checklist_id = OLD.id AND i.done_at IS NULL) THEN
    RAISE EXCEPTION 'every item must be done first' USING ERRCODE = '23514';
  END IF;
  NEW.closed_by = eduos_ctx_user();
  NEW.closed_at = clock_timestamp();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_employee_checklist_guard() FROM PUBLIC;
CREATE TRIGGER employee_checklists_guard BEFORE INSERT OR UPDATE ON employee_checklists
  FOR EACH ROW EXECUTE FUNCTION eduos_employee_checklist_guard();

-- An item is one of the kind's fixed keys, added with its open checklist, and
-- ticked once. The two access items must agree with the account.
CREATE FUNCTION eduos_employee_checklist_item_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c employee_checklists;
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  SELECT * INTO c FROM employee_checklists x WHERE x.id = NEW.checklist_id AND x.district_id = NEW.district_id;
  -- (A closed checklist has every item, and the keys are unique, so no item can be added to one; kept as a second guard.)
  IF NOT FOUND OR c.closed_at IS NOT NULL THEN RAISE EXCEPTION 'no open checklist' USING ERRCODE = '23514'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT (NEW.item_key = ANY (eduos_checklist_item_keys(c.kind))) THEN RAISE EXCEPTION 'not an item of this checklist' USING ERRCODE = '23514'; END IF;
    NEW.done_by = NULL; NEW.done_at = NULL;
    RETURN NEW;
  END IF;
  IF OLD.done_at IS NOT NULL THEN RAISE EXCEPTION 'the item is done' USING ERRCODE = '23514'; END IF;
  IF NEW.item_key = 'access_granted' AND NOT eduos_has_active_staff_access(c.user_id) THEN
    RAISE EXCEPTION 'the account has no active access' USING ERRCODE = '23514';
  END IF;
  IF NEW.item_key = 'access_removed' AND eduos_has_active_staff_access(c.user_id) THEN
    RAISE EXCEPTION 'the account still has active access' USING ERRCODE = '23514';
  END IF;
  NEW.done_by = eduos_ctx_user();
  NEW.done_at = clock_timestamp();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_employee_checklist_item_guard() FROM PUBLIC;
CREATE TRIGGER employee_checklist_items_guard BEFORE INSERT OR UPDATE ON employee_checklist_items
  FOR EACH ROW EXECUTE FUNCTION eduos_employee_checklist_item_guard();

ALTER TABLE employee_checklists ENABLE ROW LEVEL SECURITY;
ALTER TABLE employee_checklists FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON employee_checklists
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY checklist_read ON employee_checklists AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_checklist_lead(school_id));
CREATE POLICY checklist_insert ON employee_checklists AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (opened_by = eduos_ctx_user() AND eduos_checklist_lead(school_id)));
CREATE POLICY checklist_close ON employee_checklists AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_checklist_lead(school_id))
  WITH CHECK (eduos_is_table_owner() OR eduos_checklist_lead(school_id));

ALTER TABLE employee_checklist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE employee_checklist_items FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON employee_checklist_items
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Items follow their checklist (which the caller can only see if they lead it).
CREATE POLICY checklist_item_read ON employee_checklist_items AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR EXISTS (SELECT 1 FROM employee_checklists c WHERE c.id = checklist_id));
CREATE POLICY checklist_item_insert ON employee_checklist_items AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR EXISTS (SELECT 1 FROM employee_checklists c WHERE c.id = checklist_id));
CREATE POLICY checklist_item_tick ON employee_checklist_items AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR EXISTS (SELECT 1 FROM employee_checklists c WHERE c.id = checklist_id))
  WITH CHECK (eduos_is_table_owner() OR (done_by = eduos_ctx_user() AND EXISTS (SELECT 1 FROM employee_checklists c WHERE c.id = checklist_id)));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('employee_checklists');
    PERFORM eduos_close_to_chief_of_staff('employee_checklist_items');
  END IF;
END $$;
