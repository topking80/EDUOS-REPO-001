-- APP-08 / OPS-14: counselor MTSS referrals, plans, sessions, teams, and confidential notes.
-- Student 360 cases remain unchanged; this workflow covers referral through team intervention.
-- Counselor notes stay separate from Student 360.
-- District compliance access needs a later explicit policy decision.
CREATE FUNCTION eduos_intervention_manager(p_school uuid) RETURNS boolean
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
        (eduos_ctx_role() = 'superintendent' AND m.role = 'superintendent')
        OR (eduos_ctx_role() = 'principal' AND m.role IN ('principal', 'vice_principal')
          AND m.school_id = p_school AND p_school = eduos_ctx_school())
        OR (eduos_ctx_role() = 'counselor' AND m.role = 'counselor'
          AND m.school_id = p_school AND p_school = eduos_ctx_school())
      )
  )
$$;
REVOKE ALL ON FUNCTION eduos_intervention_manager(uuid) FROM PUBLIC;

CREATE FUNCTION eduos_intervention_staff(p_school uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
    FROM users u
    JOIN memberships m ON m.user_id = u.id
    WHERE u.id = p_user
      AND u.status = 'active'
      AND m.district_id = eduos_ctx_district()
      AND m.school_id = p_school
      AND m.status = 'active'
      AND m.role NOT IN ('parent', 'pupil', 'chief_of_staff')
  )
$$;
REVOKE ALL ON FUNCTION eduos_intervention_staff(uuid, uuid) FROM PUBLIC;

CREATE FUNCTION eduos_intervention_referral_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  manager boolean := eduos_intervention_manager(NEW.school_id);
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'open' OR NEW.assigned_to IS NOT NULL OR NEW.team_id IS NOT NULL
      OR NEW.referred_by <> eduos_ctx_user() THEN
      RAISE EXCEPTION 'invalid referral insert' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF ROW(NEW.student_id, NEW.school_id, NEW.district_id, NEW.referred_by, NEW.created_at)
      IS DISTINCT FROM ROW(OLD.student_id, OLD.school_id, OLD.district_id, OLD.referred_by, OLD.created_at) THEN
      RAISE EXCEPTION 'immutable referral fields' USING ERRCODE = '23514';
    END IF;
    IF OLD.status IN ('closed', 'declined') OR NOT (
      (OLD.status = 'open' AND NEW.status IN ('triaged', 'assigned', 'declined'))
      OR (OLD.status = 'triaged' AND NEW.status IN ('assigned', 'declined'))
      OR (OLD.status = 'assigned' AND NEW.status IN ('in_progress', 'declined'))
      OR (OLD.status = 'in_progress' AND NEW.status IN ('resolved', 'closed'))
      OR (OLD.status = 'resolved' AND NEW.status = 'closed')
    ) THEN
      RAISE EXCEPTION 'invalid referral transition' USING ERRCODE = '23514';
    END IF;
    IF NOT manager AND (
      NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
      OR NEW.team_id IS DISTINCT FROM OLD.team_id
      OR NEW.category IS DISTINCT FROM OLD.category
      OR NEW.urgency IS DISTINCT FROM OLD.urgency
      OR NEW.description IS DISTINCT FROM OLD.description
    ) THEN
      RAISE EXCEPTION 'assignee cannot change referral details' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.status IN ('assigned', 'in_progress')
    AND NEW.assigned_to IS NULL AND NEW.team_id IS NULL THEN
    RAISE EXCEPTION 'assignment required' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IN ('declined', 'resolved', 'closed')
    AND length(btrim(coalesce(NEW.outcome_note, ''))) = 0 THEN
    RAISE EXCEPTION 'outcome required' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.status = 'triaged' AND OLD.status <> 'triaged' THEN NEW.triaged_at = now(); END IF;
    IF NEW.status = 'assigned' AND OLD.status <> 'assigned' THEN NEW.assigned_at = now(); END IF;
    IF NEW.status = 'resolved' AND OLD.status <> 'resolved' THEN NEW.resolved_at = now(); END IF;
    IF NEW.status = 'closed' AND OLD.status <> 'closed' THEN NEW.closed_at = now(); END IF;
  END IF;
  NEW.updated_at = now();
  NEW.updated_by = eduos_ctx_user();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_intervention_referral_transition() FROM PUBLIC;

CREATE FUNCTION eduos_intervention_plan_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('draft', 'active') OR NEW.created_by <> eduos_ctx_user() THEN
      RAISE EXCEPTION 'invalid plan insert' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF ROW(NEW.student_id, NEW.school_id, NEW.district_id, NEW.created_by, NEW.created_at)
      IS DISTINCT FROM ROW(OLD.student_id, OLD.school_id, OLD.district_id, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'immutable plan fields' USING ERRCODE = '23514';
    END IF;
    IF NOT eduos_intervention_manager(NEW.school_id) AND (
      NEW.student_id IS DISTINCT FROM OLD.student_id
      OR NEW.team_id IS DISTINCT FROM OLD.team_id
      OR NEW.lead_user_id IS DISTINCT FROM OLD.lead_user_id
    ) THEN
      RAISE EXCEPTION 'team lead cannot move plan references' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'closed' THEN
      RAISE EXCEPTION 'closed plan is terminal' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'completed' AND NEW.status <> 'closed' THEN
      RAISE EXCEPTION 'completed plan is terminal' USING ERRCODE = '23514';
    END IF;
    IF OLD.status IS DISTINCT FROM NEW.status AND NOT (
      (OLD.status = 'draft' AND NEW.status IN ('active', 'closed'))
      OR (OLD.status = 'active' AND NEW.status IN ('on_hold', 'completed', 'closed'))
      OR (OLD.status = 'on_hold' AND NEW.status IN ('active', 'closed'))
      OR (OLD.status = 'completed' AND NEW.status = 'closed')
    ) THEN
      RAISE EXCEPTION 'invalid plan transition' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.review_date < NEW.start_date THEN
    RAISE EXCEPTION 'invalid plan review date' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'active'
      AND NEW.review_date < eduos_school_today(NEW.school_id) THEN
      RAISE EXCEPTION 'invalid plan review date' USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'active' THEN NEW.activated_at = now(); END IF;
  ELSE
    IF NEW.status = 'active' AND OLD.status <> 'active'
      AND NEW.review_date < eduos_school_today(NEW.school_id) THEN
      RAISE EXCEPTION 'invalid plan review date' USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'active' AND OLD.status <> 'active' THEN NEW.activated_at = now(); END IF;
    IF NEW.status = 'completed' AND OLD.status <> 'completed' THEN NEW.completed_at = now(); END IF;
    IF NEW.status = 'closed' AND OLD.status <> 'closed' THEN NEW.closed_at = now(); END IF;
  END IF;
  NEW.updated_at = now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_intervention_plan_transition() FROM PUBLIC;

CREATE FUNCTION eduos_intervention_session_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.logged_by <> eduos_ctx_user() THEN
    RAISE EXCEPTION 'invalid session logger' USING ERRCODE = '23514';
  END IF;
  IF NEW.started_at > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'session starts too far in future' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_intervention_session_insert() FROM PUBLIC;

CREATE FUNCTION eduos_counselor_note_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT eduos_is_table_owner() THEN
    RAISE EXCEPTION 'counselor notes are append-only' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_counselor_note_immutable() FROM PUBLIC;

CREATE TABLE support_teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  name text NOT NULL CHECK(name = btrim(name) AND length(name) BETWEEN 1 AND 120),
  team_type text NOT NULL CHECK(team_type IN ('mtss','rti','student_support','other')),
  status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','inactive')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(district_id,school_id) REFERENCES schools(district_id,id),
  UNIQUE(district_id,school_id,id)
);
CREATE UNIQUE INDEX support_teams_name ON support_teams(district_id,school_id,lower(name));
CREATE TABLE support_team_members (
  team_id uuid NOT NULL,
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  team_role text NOT NULL CHECK(team_role IN ('lead','member')),
  status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','inactive')),
  added_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(team_id,user_id),
  FOREIGN KEY(district_id,school_id,team_id) REFERENCES support_teams(district_id,school_id,id) ON DELETE CASCADE
);
CREATE FUNCTION eduos_intervention_team_member(
  p_team uuid,
  p_user uuid,
  p_role text DEFAULT NULL
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
    FROM support_team_members tm
    JOIN support_teams t ON t.id = tm.team_id
    WHERE tm.team_id = p_team
      AND tm.user_id = p_user
      AND p_user = eduos_ctx_user()
      AND tm.status = 'active'
      AND t.status = 'active'
      AND t.district_id = eduos_ctx_district()
      AND eduos_intervention_staff(t.school_id, p_user)
      AND (p_role IS NULL OR tm.team_role = p_role)
  )
$$;
REVOKE ALL ON FUNCTION eduos_intervention_team_member(uuid, uuid, text) FROM PUBLIC;

CREATE TABLE student_referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  referred_by uuid NOT NULL REFERENCES users(id),
  category text NOT NULL CHECK(category IN ('academic','attendance','behavior','social_emotional','family','health','other')),
  urgency text NOT NULL CHECK(urgency IN ('routine','priority','urgent')),
  description text NOT NULL CHECK(length(btrim(description)) BETWEEN 1 AND 2000),
  status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','triaged','assigned','in_progress','resolved','closed','declined')),
  assigned_to uuid REFERENCES users(id),
  team_id uuid,
  outcome_note text CHECK(outcome_note IS NULL OR length(btrim(outcome_note)) BETWEEN 1 AND 1000),
  triaged_at timestamptz,
  assigned_at timestamptz,
  resolved_at timestamptz,
  closed_at timestamptz,
  updated_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(district_id,school_id) REFERENCES schools(district_id,id),
  FOREIGN KEY(district_id,school_id,student_id) REFERENCES students(district_id,school_id,id) ON DELETE CASCADE,
  FOREIGN KEY(district_id,school_id,team_id) REFERENCES support_teams(district_id,school_id,id),
  UNIQUE(district_id,school_id,student_id,id)
);
COMMENT ON COLUMN student_referrals.description IS
  'Minimum necessary support context; no diagnosis.';

CREATE TABLE student_support_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  referral_id uuid,
  team_id uuid,
  lead_user_id uuid NOT NULL REFERENCES users(id),
  tier smallint NOT NULL CHECK(tier BETWEEN 1 AND 3),
  focus_area text NOT NULL CHECK(focus_area IN ('academic','attendance','behavior','social_emotional','family','health','other')),
  goals text NOT NULL CHECK(length(btrim(goals)) BETWEEN 1 AND 2000),
  start_date date NOT NULL,
  review_date date NOT NULL CHECK(review_date>=start_date),
  status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','active','on_hold','completed','closed')),
  created_by uuid NOT NULL REFERENCES users(id),
  activated_at timestamptz,
  completed_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(district_id,school_id) REFERENCES schools(district_id,id),
  FOREIGN KEY(district_id,school_id,student_id) REFERENCES students(district_id,school_id,id) ON DELETE CASCADE,
  FOREIGN KEY (district_id, school_id, student_id, referral_id)
    REFERENCES student_referrals(district_id, school_id, student_id, id) ON DELETE CASCADE,
  FOREIGN KEY(district_id,school_id,team_id) REFERENCES support_teams(district_id,school_id,id),
  UNIQUE(district_id,school_id,student_id,id)
);
CREATE TABLE support_plan_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  logged_by uuid NOT NULL REFERENCES users(id),
  session_kind text NOT NULL CHECK(session_kind IN ('session','check_in','group','observation')),
  started_at timestamptz NOT NULL,
  ended_at timestamptz CHECK(ended_at IS NULL OR ended_at>=started_at),
  summary text CHECK(summary IS NULL OR length(summary)<=1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (district_id, school_id, student_id, plan_id)
    REFERENCES student_support_plans(district_id, school_id, student_id, id) ON DELETE CASCADE
);
CREATE TABLE counselor_case_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  referral_id uuid,
  plan_id uuid,
  author_user_id uuid NOT NULL REFERENCES users(id),
  note text NOT NULL CHECK(length(btrim(note)) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(district_id,school_id) REFERENCES schools(district_id,id),
  FOREIGN KEY(district_id,school_id,student_id) REFERENCES students(district_id,school_id,id) ON DELETE CASCADE,
  FOREIGN KEY (district_id, school_id, student_id, referral_id)
    REFERENCES student_referrals(district_id, school_id, student_id, id) ON DELETE CASCADE,
  FOREIGN KEY (district_id, school_id, student_id, plan_id)
    REFERENCES student_support_plans(district_id, school_id, student_id, id) ON DELETE CASCADE
);
CREATE INDEX student_referrals_school_status ON student_referrals (district_id,school_id,status,created_at DESC);
CREATE INDEX student_referrals_student ON student_referrals (district_id,student_id,created_at DESC);
CREATE INDEX student_support_plans_school_status ON student_support_plans (district_id,school_id,status,created_at DESC);
CREATE INDEX student_support_plans_student ON student_support_plans (district_id,student_id,created_at DESC);
CREATE INDEX support_plan_sessions_plan ON support_plan_sessions (district_id,school_id,plan_id,started_at DESC);
CREATE INDEX counselor_case_notes_student ON counselor_case_notes (district_id,school_id,student_id,created_at DESC);
CREATE TRIGGER student_referrals_lifecycle
  BEFORE INSERT OR UPDATE ON student_referrals
  FOR EACH ROW EXECUTE FUNCTION eduos_intervention_referral_transition();
CREATE TRIGGER student_support_plans_lifecycle
  BEFORE INSERT OR UPDATE ON student_support_plans
  FOR EACH ROW EXECUTE FUNCTION eduos_intervention_plan_transition();
CREATE TRIGGER support_plan_sessions_lifecycle
  BEFORE INSERT ON support_plan_sessions
  FOR EACH ROW EXECUTE FUNCTION eduos_intervention_session_insert();
CREATE TRIGGER counselor_case_notes_append_only
  BEFORE UPDATE ON counselor_case_notes
  FOR EACH ROW EXECUTE FUNCTION eduos_counselor_note_immutable();
ALTER TABLE support_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_teams FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON support_teams
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY teams_read ON support_teams AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_intervention_manager(school_id)
    OR eduos_intervention_team_member(id, eduos_ctx_user()));
CREATE POLICY teams_insert ON support_teams AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (
    eduos_intervention_manager(school_id) AND created_by = eduos_ctx_user()
  ));
CREATE POLICY teams_update ON support_teams AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_intervention_manager(school_id))
  WITH CHECK (eduos_is_table_owner() OR eduos_intervention_manager(school_id));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('support_teams');
  END IF;
END $$;

ALTER TABLE support_team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_team_members FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON support_team_members
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY members_read ON support_team_members AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_intervention_manager(school_id)
    OR user_id = eduos_ctx_user()
    OR eduos_intervention_team_member(team_id, eduos_ctx_user()));
CREATE POLICY members_insert ON support_team_members AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (
    eduos_intervention_manager(school_id)
    AND added_by = eduos_ctx_user()
    AND eduos_intervention_staff(school_id, user_id)
  ));
CREATE POLICY members_update ON support_team_members AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_intervention_manager(school_id))
  WITH CHECK (eduos_is_table_owner() OR (
    eduos_intervention_manager(school_id)
    AND (status <> 'active' OR eduos_intervention_staff(school_id, user_id))
  ));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('support_team_members');
  END IF;
END $$;

ALTER TABLE student_referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_referrals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON student_referrals
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY referrals_read ON student_referrals AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_intervention_manager(school_id)
    OR referred_by = eduos_ctx_user() OR assigned_to = eduos_ctx_user()
    OR eduos_intervention_team_member(team_id, eduos_ctx_user()));
CREATE POLICY referrals_insert ON student_referrals AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (
    eduos_ctx_role() NOT IN ('it_admin', 'superintendent')
    AND school_id = eduos_ctx_school()
    AND referred_by = eduos_ctx_user() AND status = 'open'
    AND assigned_to IS NULL AND team_id IS NULL
    AND eduos_intervention_staff(school_id, eduos_ctx_user())
    AND EXISTS (
      SELECT 1 FROM students s
      WHERE s.id = student_referrals.student_id
        AND s.district_id = student_referrals.district_id
        AND s.school_id = student_referrals.school_id
        AND s.records_deleted_at IS NULL
    )
  ));
CREATE POLICY referrals_update ON student_referrals AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_intervention_manager(school_id)
    OR (assigned_to = eduos_ctx_user() AND status IN ('assigned', 'in_progress')))
  WITH CHECK (eduos_is_table_owner() OR (
    (eduos_intervention_manager(school_id)
      OR (assigned_to = eduos_ctx_user() AND status IN ('in_progress', 'resolved')))
    AND (assigned_to IS NULL OR eduos_intervention_staff(school_id, assigned_to))
    AND (team_id IS NULL OR EXISTS (
      SELECT 1 FROM support_teams t
      WHERE t.id = student_referrals.team_id
        AND t.district_id = student_referrals.district_id
        AND t.school_id = student_referrals.school_id
        AND t.status = 'active'
    ))
    AND EXISTS (
      SELECT 1 FROM students s
      WHERE s.id = student_referrals.student_id
        AND s.district_id = student_referrals.district_id
        AND s.school_id = student_referrals.school_id
        AND s.records_deleted_at IS NULL
    )
  ));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('student_referrals');
  END IF;
END $$;

ALTER TABLE student_support_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_support_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON student_support_plans
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY plans_read ON student_support_plans AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_intervention_manager(school_id)
    OR lead_user_id = eduos_ctx_user()
    OR eduos_intervention_team_member(team_id, eduos_ctx_user()));
CREATE POLICY plans_insert ON student_support_plans AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (
    eduos_intervention_manager(school_id)
    AND created_by = eduos_ctx_user()
    AND eduos_intervention_staff(school_id, lead_user_id)
    AND EXISTS (
      SELECT 1 FROM students s
      WHERE s.id = student_support_plans.student_id
        AND s.district_id = student_support_plans.district_id
        AND s.school_id = student_support_plans.school_id
        AND s.records_deleted_at IS NULL
    )
    AND (team_id IS NULL OR EXISTS (
      SELECT 1 FROM support_teams t
      WHERE t.id = student_support_plans.team_id
        AND t.district_id = student_support_plans.district_id
        AND t.school_id = student_support_plans.school_id
        AND t.status = 'active'
    ))
  ));
CREATE POLICY plans_update ON student_support_plans AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_intervention_manager(school_id)
    OR (lead_user_id = eduos_ctx_user()
      AND eduos_intervention_team_member(team_id, eduos_ctx_user(), 'lead')))
  WITH CHECK (eduos_is_table_owner() OR (
    (eduos_intervention_manager(school_id)
      OR (lead_user_id = eduos_ctx_user()
        AND eduos_intervention_team_member(team_id, eduos_ctx_user(), 'lead')))
    AND eduos_intervention_staff(school_id, lead_user_id)
    AND (team_id IS NULL OR EXISTS (
      SELECT 1 FROM support_teams t
      WHERE t.id = student_support_plans.team_id
        AND t.district_id = student_support_plans.district_id
        AND t.school_id = student_support_plans.school_id
        AND t.status = 'active'
    ))
    AND EXISTS (
      SELECT 1 FROM students s
      WHERE s.id = student_support_plans.student_id
        AND s.district_id = student_support_plans.district_id
        AND s.school_id = student_support_plans.school_id
        AND s.records_deleted_at IS NULL
    )

  ));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('student_support_plans');
  END IF;
END $$;

ALTER TABLE support_plan_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_plan_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON support_plan_sessions
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY sessions_read ON support_plan_sessions AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR EXISTS (
    SELECT 1 FROM student_support_plans p
    WHERE p.id = plan_id
      AND (eduos_intervention_manager(p.school_id) OR p.lead_user_id = eduos_ctx_user()
        OR eduos_intervention_team_member(p.team_id, eduos_ctx_user()))
  ));
CREATE POLICY sessions_insert ON support_plan_sessions AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (
    logged_by = eduos_ctx_user()
    AND EXISTS (
      SELECT 1 FROM student_support_plans p
      WHERE p.id = plan_id AND p.status = 'active'
        AND (eduos_intervention_manager(p.school_id) OR p.lead_user_id = eduos_ctx_user()
          OR eduos_intervention_team_member(p.team_id, eduos_ctx_user()))
    )
  ));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('support_plan_sessions');
  END IF;
END $$;

ALTER TABLE counselor_case_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE counselor_case_notes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON counselor_case_notes
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Counselor-only confidential notes; district compliance access needs a later explicit policy decision.
CREATE POLICY notes_read ON counselor_case_notes AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR (
    eduos_ctx_role() = 'counselor'
    AND eduos_ctx_school() = counselor_case_notes.school_id
    AND EXISTS (
      SELECT 1 FROM memberships m
      WHERE m.user_id = eduos_ctx_user()
        AND m.district_id = counselor_case_notes.district_id
        AND m.school_id = counselor_case_notes.school_id
        AND m.role = 'counselor'
        AND m.status = 'active'
    )
  ));
CREATE POLICY notes_insert ON counselor_case_notes AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (
    eduos_ctx_role() = 'counselor'
    AND eduos_ctx_school() = counselor_case_notes.school_id
    AND author_user_id = eduos_ctx_user()
    AND EXISTS (
      SELECT 1 FROM memberships m
      WHERE m.user_id = eduos_ctx_user()
        AND m.district_id = counselor_case_notes.district_id
        AND m.school_id = counselor_case_notes.school_id
        AND m.role = 'counselor'
        AND m.status = 'active'
    )
    AND EXISTS (
      SELECT 1 FROM students s
      WHERE s.id = counselor_case_notes.student_id
        AND s.district_id = counselor_case_notes.district_id
        AND s.school_id = counselor_case_notes.school_id
        AND s.records_deleted_at IS NULL
    )
  ));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('counselor_case_notes');
  END IF;
END $$;
