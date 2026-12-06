-- APP-14 (1.11): staff access reviews (owner decisions, 6 December). Each
-- staff membership has a standing: green (good standing), yellow (up for
-- review), red (suspended) or black (cancelled or old account). The district
-- opens a review window before the school term starts and at mid-year, or
-- when asked earlier; every green account then turns yellow. The school's
-- principal sets green or yellow and proposes red or black; the district
-- (superintendent or IT administrator) signs off. Red and black disable the
-- membership, so it can't sign in or keep using a session; black is final.
-- Family accounts (parent, pupil) and coach profiles are not reviewed here.
-- The history is append-only: a new standing is a new row.

CREATE TABLE access_review_windows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid, -- null: the whole district
  kind text NOT NULL CHECK (kind IN ('term_start', 'mid_year', 'requested')),
  opened_by uuid NOT NULL REFERENCES users(id),
  opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  UNIQUE (district_id, id)
);

CREATE TABLE access_review_standings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid, -- copied from the membership; null for district staff
  membership_id uuid NOT NULL REFERENCES memberships(id),
  user_id uuid NOT NULL REFERENCES users(id),
  standing text NOT NULL CHECK (standing IN ('green', 'yellow', 'red', 'black')),
  state text NOT NULL CHECK (state IN ('proposed', 'in_effect', 'declined')),
  window_id uuid,
  set_by uuid NOT NULL REFERENCES users(id),
  set_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  FOREIGN KEY (district_id, window_id) REFERENCES access_review_windows(district_id, id),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  CHECK (state <> 'proposed' OR decided_by IS NULL),
  CHECK (state <> 'declined' OR decided_by IS NOT NULL),
  CHECK (window_id IS NULL OR standing = 'yellow')
);
CREATE UNIQUE INDEX access_review_standings_open ON access_review_standings(membership_id) WHERE state = 'proposed';
CREATE INDEX access_review_standings_current ON access_review_standings(membership_id, coalesce(decided_at, set_at) DESC) WHERE state = 'in_effect';

-- The standing in effect now; no row means green.
CREATE FUNCTION eduos_access_standing(p_membership uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT standing FROM access_review_standings WHERE membership_id = p_membership AND state = 'in_effect'
                   ORDER BY coalesce(decided_at, set_at) DESC LIMIT 1), 'green')
$$;
REVOKE ALL ON FUNCTION eduos_access_standing(uuid) FROM PUBLIC;

-- Who may review a membership: the principal (not a vice principal) for the staff of their school,
-- the superintendent for any staff, the IT administrator for staff below the
-- district leadership. Nobody reviews themselves.
CREATE FUNCTION eduos_access_reviewer(m memberships) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT m.role NOT IN ('parent', 'pupil', 'coach') AND m.user_id <> eduos_ctx_user() AND CASE
    WHEN eduos_ctx_role() = 'superintendent' THEN true
    WHEN eduos_ctx_role() = 'it_admin' THEN m.role NOT IN ('superintendent', 'it_admin', 'chief_of_staff')
    WHEN eduos_ctx_role() = 'principal' AND NOT eduos_ctx_is_vice_principal() THEN m.school_id = eduos_ctx_school()
      AND m.role IN ('teacher', 'driver', 'librarian', 'vice_principal', 'counselor', 'nurse', 'maintenance', 'lunch_staff', 'school_secretary')
    ELSE false END
$$;
REVOKE ALL ON FUNCTION eduos_access_reviewer(memberships) FROM PUBLIC;

-- A new standing: the principal sets green or yellow and proposes red or black
-- for an account not already red or black; the district sets any standing in
-- effect, and its window rows turn green accounts yellow. Nothing follows black,
-- and nothing is added while a proposal waits. The district then confirms or
-- declines a proposal; nothing else changes.
CREATE FUNCTION eduos_access_review_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m memberships; cur text; district boolean := eduos_ctx_role() IN ('superintendent', 'it_admin');
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  SELECT * INTO m FROM memberships x WHERE x.id = coalesce(NEW.membership_id, OLD.membership_id) AND x.district_id = NEW.district_id;
  IF NOT FOUND OR NOT eduos_access_reviewer(m) THEN
    RAISE EXCEPTION 'not a staff account you review' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    cur := eduos_access_standing(m.id);
    IF cur = 'black'
       OR EXISTS (SELECT 1 FROM access_review_standings s WHERE s.membership_id = m.id AND s.state = 'proposed')
       OR NOT (CASE WHEN district THEN NEW.state = 'in_effect'
         ELSE cur IN ('green', 'yellow') AND NEW.state = (CASE WHEN NEW.standing IN ('green', 'yellow') THEN 'in_effect' ELSE 'proposed' END) END)
       OR (NEW.window_id IS NOT NULL AND (cur <> 'green' OR NOT EXISTS (SELECT 1 FROM access_review_windows w
             WHERE w.id = NEW.window_id AND w.district_id = NEW.district_id AND w.opened_by = eduos_ctx_user()))) THEN
      RAISE EXCEPTION 'invalid access review standing' USING ERRCODE = '23514';
    END IF;
    NEW.school_id = m.school_id; NEW.user_id = m.user_id;
    RETURN NEW;
  END IF;
  IF OLD.state <> 'proposed' OR NEW.state NOT IN ('in_effect', 'declined') THEN
    RAISE EXCEPTION 'the district confirms or declines a proposal, once' USING ERRCODE = '23514';
  END IF;
  NEW.decided_at = clock_timestamp();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_access_review_guard() FROM PUBLIC;
CREATE TRIGGER access_review_standings_guard BEFORE INSERT OR UPDATE ON access_review_standings
  FOR EACH ROW EXECUTE FUNCTION eduos_access_review_guard();

-- A standing in effect sets the membership: red or black disables it, and a
-- return from red enables it again.
CREATE FUNCTION eduos_access_review_apply() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.state <> 'in_effect' OR (TG_OP = 'UPDATE' AND OLD.state = 'in_effect') THEN RETURN NULL; END IF;
  IF NEW.standing IN ('red', 'black') THEN
    UPDATE memberships SET status = 'disabled' WHERE id = NEW.membership_id AND status <> 'disabled';
  ELSIF (SELECT standing FROM access_review_standings WHERE membership_id = NEW.membership_id AND state = 'in_effect' AND id <> NEW.id
         ORDER BY coalesce(decided_at, set_at) DESC LIMIT 1) = 'red' THEN
    UPDATE memberships SET status = 'active' WHERE id = NEW.membership_id AND status <> 'active';
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION eduos_access_review_apply() FROM PUBLIC;
CREATE TRIGGER access_review_standings_apply AFTER INSERT OR UPDATE ON access_review_standings
  FOR EACH ROW EXECUTE FUNCTION eduos_access_review_apply();

-- A red or black account is enabled again only by a new standing, never by
-- setting its status. A definer, so the check sees every standing whoever
-- changes the membership; it trusts no owner shortcut.
CREATE FUNCTION eduos_membership_review_hold() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_access_standing(NEW.id) IN ('red', 'black') THEN
    RAISE EXCEPTION 'this account is suspended or cancelled by an access review' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_membership_review_hold() FROM PUBLIC;
CREATE TRIGGER memberships_review_hold BEFORE UPDATE OF status ON memberships
  FOR EACH ROW WHEN (NEW.status = 'active' AND OLD.status IS DISTINCT FROM 'active')
  EXECUTE FUNCTION eduos_membership_review_hold();

ALTER TABLE access_review_windows ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_review_windows FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON access_review_windows
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY review_window_read ON access_review_windows AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'it_admin')
         OR (eduos_ctx_role() = 'principal' AND NOT eduos_ctx_is_vice_principal() AND (school_id IS NULL OR school_id = eduos_ctx_school())));
CREATE POLICY review_window_insert ON access_review_windows AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() IN ('superintendent', 'it_admin') AND opened_by = eduos_ctx_user()));

ALTER TABLE access_review_standings ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_review_standings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON access_review_standings
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read: the district, the principal for their school, and each person their own.
CREATE POLICY review_standing_read ON access_review_standings AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'it_admin')
         OR (eduos_ctx_role() = 'principal' AND NOT eduos_ctx_is_vice_principal() AND school_id = eduos_ctx_school()) OR user_id = eduos_ctx_user());
CREATE POLICY review_standing_insert ON access_review_standings AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (set_by = eduos_ctx_user() AND (eduos_ctx_role() IN ('superintendent', 'it_admin')
              OR (eduos_ctx_role() = 'principal' AND NOT eduos_ctx_is_vice_principal() AND school_id = eduos_ctx_school()))));
CREATE POLICY review_standing_decide ON access_review_standings AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'it_admin'))
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() IN ('superintendent', 'it_admin') AND decided_by = eduos_ctx_user()));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('access_review_windows');
    PERFORM eduos_close_to_chief_of_staff('access_review_standings');
  END IF;
END $$;
