-- APP-09: library loans, holds, borrower cards and overdue notices were scoped
-- only to the district, so any role there could read or change a child's
-- borrowing history by direct SQL. These restrictive policies add the school
-- and role checks the library API already makes.

-- Library staff at a school: its principal or vice principal, its librarian,
-- its teachers (reading and holds only), or a district superintendent or IT
-- administrator. p_manage leaves teachers out.
CREATE FUNCTION eduos_library_staff(p_school uuid, p_manage boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
    FROM users u
    JOIN memberships m ON m.user_id = u.id
    WHERE u.id = eduos_ctx_user()
      AND u.status = 'active'
      AND m.district_id = eduos_ctx_district()
      AND m.status = 'active'
      AND m.role = eduos_ctx_membership_role()
      AND (
        (eduos_ctx_role() IN ('superintendent', 'it_admin') AND m.role = eduos_ctx_role() AND m.school_id IS NULL)
        OR (m.school_id = p_school AND p_school = eduos_ctx_school() AND (
          (eduos_ctx_role() = 'principal' AND m.role IN ('principal', 'vice_principal'))
          OR (eduos_ctx_role() = 'librarian' AND m.role = 'librarian')
          OR (NOT p_manage AND eduos_ctx_role() = 'teacher' AND m.role = 'teacher')))
      )
  )
$$;
REVOKE ALL ON FUNCTION eduos_library_staff(uuid, boolean) FROM PUBLIC;

-- A parent or guardian may read the loans of a learner they are linked to
-- (custody restrictions apply through eduos_is_linked_student).
CREATE FUNCTION eduos_library_family_borrower(p_borrower uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_ctx_role() = 'parent' AND EXISTS (
    SELECT 1 FROM student_user_links pl
    WHERE pl.user_id = p_borrower AND pl.district_id = eduos_ctx_district()
      AND pl.relationship = 'pupil' AND pl.status = 'active'
      AND eduos_is_linked_student(pl.student_id)
  )
$$;
REVOKE ALL ON FUNCTION eduos_library_family_borrower(uuid) FROM PUBLIC;

-- A learner renewing their own loan cannot see other borrowers' holds, so the
-- hold check is answered here without showing them.
CREATE FUNCTION eduos_library_item_on_hold(p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM library_reservations r
                 WHERE r.item_id = p_item AND r.district_id = eduos_ctx_district() AND r.status IN ('queued', 'ready'))
$$;
REVOKE ALL ON FUNCTION eduos_library_item_on_hold(uuid) FROM PUBLIC;

-- A learner may only renew their own current, not overdue, loan: one more
-- renewal within the school's limit, a later due date at most 120 days on,
-- and nothing else changed.
CREATE FUNCTION eduos_library_loan_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF eduos_ctx_role() <> 'pupil' THEN RETURN NEW; END IF;
  IF OLD.returned_at IS NOT NULL OR OLD.status <> 'checked_out' OR OLD.due_at < now()
     OR NEW.renewal_count <> OLD.renewal_count + 1
     OR NEW.renewal_count > coalesce((SELECT p.max_renewals FROM library_borrowing_policies p
                                       WHERE p.district_id = OLD.district_id AND p.school_id = OLD.school_id), 2)
     OR NEW.due_at <= OLD.due_at OR NEW.due_at > OLD.due_at + interval '120 days'
     OR eduos_library_item_on_hold(OLD.item_id)
     OR (NEW.id, NEW.district_id, NEW.school_id, NEW.item_id, NEW.borrower_user_id, NEW.checked_out_by,
         NEW.checked_out_at, NEW.returned_at, NEW.returned_to, NEW.status, NEW.created_at)
        IS DISTINCT FROM (OLD.id, OLD.district_id, OLD.school_id, OLD.item_id, OLD.borrower_user_id, OLD.checked_out_by,
         OLD.checked_out_at, OLD.returned_at, OLD.returned_to, OLD.status, OLD.created_at) THEN
    RAISE EXCEPTION 'learners may only renew their own loan' USING ERRCODE = '23514';
  END IF;
  NEW.last_renewed_at = now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_library_loan_guard() FROM PUBLIC;
CREATE TRIGGER library_loans_guard BEFORE UPDATE ON library_loans
  FOR EACH ROW EXECUTE FUNCTION eduos_library_loan_guard();

CREATE POLICY library_loan_read ON library_loans AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_library_staff(school_id, false)
         OR (eduos_ctx_role() = 'pupil' AND borrower_user_id = eduos_ctx_user())
         OR eduos_library_family_borrower(borrower_user_id));
CREATE POLICY library_loan_insert ON library_loans AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_library_staff(school_id, true) AND checked_out_by = eduos_ctx_user()));
CREATE POLICY library_loan_update ON library_loans AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_library_staff(school_id, true)
         OR (eduos_ctx_role() = 'pupil' AND borrower_user_id = eduos_ctx_user()))
  WITH CHECK (eduos_is_table_owner() OR eduos_library_staff(school_id, true)
         OR (eduos_ctx_role() = 'pupil' AND borrower_user_id = eduos_ctx_user()));

CREATE POLICY library_reservation_read ON library_reservations AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_library_staff(school_id, false));
CREATE POLICY library_reservation_insert ON library_reservations AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR eduos_library_staff(school_id, false));

CREATE POLICY library_borrower_card_staff ON library_borrower_cards AS RESTRICTIVE FOR ALL
  USING (eduos_is_table_owner() OR eduos_library_staff(school_id, true))
  WITH CHECK (eduos_is_table_owner() OR eduos_library_staff(school_id, true));

CREATE POLICY library_notice_read ON library_notice_ledger AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_library_staff(school_id, false));
CREATE POLICY library_notice_insert ON library_notice_ledger AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR eduos_library_staff(school_id, true));
