-- CS-01 and LSV-00 (docs/LOCALSEND-VLC-INTEGRATION-PLAN.md §2.3, §6): Class
-- Share sessions. A teacher opens a session for one of their classes; the
-- class's devices join with a pinned TLS fingerprint and an opaque,
-- session-scoped id (never a name on the network); every transfer is logged
-- as metadata only (name, type, size, SHA-256, who, when), never content.
-- The transfer itself is CS-02 (teacher handouts, direct) and CS-03
-- (student to student, through the school node, scanned). This file is the
-- record and the rules.
--
-- LSV-00, the district's decisions, start at their safest: Class Share off,
-- student-to-student off, 7-day retention, 25 MB a file, 200 MB a session,
-- documents, images, PDFs, audio and video only. The superintendent changes
-- them; a teacher can only narrow them for a session.
-- Numbered 189 after #257 (186), #259 (187) and #260 (188).

CREATE TABLE class_share_settings (
  district_id uuid PRIMARY KEY REFERENCES districts(id),
  enabled boolean NOT NULL DEFAULT false,
  peer_sharing_allowed boolean NOT NULL DEFAULT false,
  retention_days integer NOT NULL DEFAULT 7 CHECK (retention_days BETWEEN 1 AND 30),
  max_file_mb integer NOT NULL DEFAULT 25 CHECK (max_file_mb BETWEEN 1 AND 500),
  max_session_mb integer NOT NULL DEFAULT 200 CHECK (max_session_mb BETWEEN 1 AND 5000),
  allowed_kinds text[] NOT NULL DEFAULT ARRAY['document','image','pdf','audio','video']
    CHECK (cardinality(allowed_kinds) BETWEEN 1 AND 5 AND allowed_kinds <@ ARRAY['document','image','pdf','audio','video']),
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE class_share_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  course_id uuid NOT NULL,
  teacher_user_id uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','ended')),
  peer_sharing boolean NOT NULL DEFAULT false,
  auto_accept boolean NOT NULL DEFAULT true,
  opened_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  ended_at timestamptz,
  ended_by uuid REFERENCES users(id),
  end_reason text CHECK (end_reason IS NULL OR end_reason IN ('teacher','expired','leader')),
  CHECK (expires_at > opened_at AND expires_at <= opened_at + interval '4 hours'),
  CHECK ((status = 'ended') = (ended_at IS NOT NULL)),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (course_id) REFERENCES courses(id)
);
CREATE UNIQUE INDEX class_share_one_open ON class_share_sessions(course_id) WHERE status = 'open';

-- The session roster as devices join: the teacher and enrolled learners only.
CREATE TABLE class_share_members (
  session_id uuid NOT NULL REFERENCES class_share_sessions(id),
  district_id uuid NOT NULL REFERENCES districts(id),
  user_id uuid NOT NULL REFERENCES users(id),
  member_role text NOT NULL CHECK (member_role IN ('teacher','student')),
  student_id uuid,
  -- Discovery announces this, never a name. Random per member per session.
  opaque_id text NOT NULL CHECK (opaque_id ~ '^[0-9a-f]{32}$'),
  -- SHA-256 of the device's TLS certificate; peers accept only pinned fingerprints.
  fingerprint text CHECK (fingerprint IS NULL OR fingerprint ~ '^[0-9a-f]{64}$'),
  send_paused boolean NOT NULL DEFAULT false,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, user_id),
  UNIQUE (session_id, opaque_id),
  CHECK ((member_role = 'student') = (student_id IS NOT NULL)),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id)
);
CREATE UNIQUE INDEX class_share_one_device ON class_share_members(session_id, fingerprint) WHERE fingerprint IS NOT NULL;

-- Metadata only; never the file.
CREATE TABLE class_share_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES class_share_sessions(id),
  district_id uuid NOT NULL REFERENCES districts(id),
  sender_user_id uuid NOT NULL REFERENCES users(id),
  recipient_user_id uuid REFERENCES users(id),            -- NULL: a teacher's handout to the whole class
  file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('document','image','pdf','audio','video')),
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 524288000),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  route text NOT NULL CHECK (route IN ('direct','node')),
  status text NOT NULL DEFAULT 'offered' CHECK (status IN ('offered','accepted','declined','removed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid REFERENCES users(id)
);
CREATE INDEX class_share_transfers_session ON class_share_transfers(session_id, created_at);

-- Is the caller in this session (teacher or learner)? A definer, so the
-- roster's own policy can use it without recursion.
CREATE FUNCTION eduos_class_share_member(p_session uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM class_share_members m WHERE m.session_id = p_session AND m.user_id = eduos_ctx_user() AND m.district_id = eduos_ctx_district())
$$;
-- May the caller run this session: the course's teacher, its school's principal, the superintendent.
CREATE FUNCTION eduos_class_share_manager(p_session uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM class_share_sessions s WHERE s.id = p_session AND s.district_id = eduos_ctx_district() AND eduos_can_manage_course(s.course_id))
$$;
-- The learner a pupil account joins as, if the session is open and they're in the class; else NULL.
CREATE FUNCTION eduos_class_share_joinable(p_session uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.student_id FROM class_share_sessions s
    JOIN course_enrollments e ON e.course_id = s.course_id AND e.status = 'active'
    JOIN student_user_links l ON l.student_id = e.student_id AND l.district_id = s.district_id AND l.user_id = eduos_ctx_user()
                             AND l.status = 'active' AND l.relationship = 'pupil'
   WHERE s.id = p_session AND s.district_id = eduos_ctx_district() AND s.status = 'open' AND s.expires_at > now()
     AND eduos_ctx_role() = 'pupil'
   LIMIT 1
$$;
-- Open sessions for the pupil's own classes (before joining, the session's own policy hides them).
CREATE FUNCTION eduos_class_share_my_sessions()
RETURNS TABLE(id uuid, course_id uuid, course_title text, expires_at timestamptz, peer_sharing boolean, joined boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT DISTINCT s.id, s.course_id, k.title, s.expires_at, s.peer_sharing,
         EXISTS (SELECT 1 FROM class_share_members m WHERE m.session_id = s.id AND m.user_id = eduos_ctx_user())
    FROM class_share_sessions s JOIN courses k ON k.id = s.course_id
    JOIN course_enrollments e ON e.course_id = s.course_id AND e.status = 'active'
    JOIN student_user_links l ON l.student_id = e.student_id AND l.district_id = s.district_id AND l.user_id = eduos_ctx_user()
                             AND l.status = 'active' AND l.relationship = 'pupil'
   WHERE s.district_id = eduos_ctx_district() AND s.status = 'open' AND s.expires_at > now() AND eduos_ctx_role() = 'pupil'
$$;
REVOKE ALL ON FUNCTION eduos_class_share_member(uuid), eduos_class_share_manager(uuid), eduos_class_share_joinable(uuid), eduos_class_share_my_sessions() FROM PUBLIC;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['class_share_settings','class_share_sessions','class_share_members','class_share_transfers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
      WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district())$p$, t);
  END LOOP;
END $$;

-- Settings: read in the district; the superintendent decides.
CREATE POLICY settings_insert ON class_share_settings AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND updated_by = eduos_ctx_user()));
CREATE POLICY settings_update ON class_share_settings AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent')
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND updated_by = eduos_ctx_user()));

-- Sessions: those who run the class, and the session's own members.
CREATE POLICY session_read ON class_share_sessions AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_can_manage_course(course_id) OR eduos_class_share_member(id));
CREATE POLICY session_open ON class_share_sessions AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_can_manage_course(course_id) AND teacher_user_id = eduos_ctx_user()));
CREATE POLICY session_change ON class_share_sessions AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_can_manage_course(course_id))
  WITH CHECK (eduos_is_table_owner() OR eduos_can_manage_course(course_id));

-- Roster: managers and fellow members of the session.
CREATE POLICY member_read ON class_share_members AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_class_share_manager(session_id) OR eduos_class_share_member(session_id));
-- Only yourself: the teacher who runs it, or a learner in the class while it's open.
CREATE POLICY member_join ON class_share_members AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (user_id = eduos_ctx_user() AND (
    (member_role = 'teacher' AND eduos_class_share_manager(session_id))
    OR (member_role = 'student' AND student_id = eduos_class_share_joinable(session_id)))));
-- A member registers their own device; a manager pauses or resumes sending.
CREATE POLICY member_change ON class_share_members AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR user_id = eduos_ctx_user() OR eduos_class_share_manager(session_id))
  WITH CHECK (eduos_is_table_owner() OR user_id = eduos_ctx_user() OR eduos_class_share_manager(session_id));
-- A learner can't lift their own pause.
CREATE FUNCTION eduos_class_share_member_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT eduos_is_table_owner() AND NOT eduos_class_share_manager(NEW.session_id)
     AND (NEW.send_paused IS DISTINCT FROM OLD.send_paused OR NEW.member_role IS DISTINCT FROM OLD.member_role
          OR NEW.student_id IS DISTINCT FROM OLD.student_id OR NEW.opaque_id IS DISTINCT FROM OLD.opaque_id) THEN
    RAISE EXCEPTION 'class_share_member_may_only_register_a_device' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER class_share_member_guard BEFORE UPDATE ON class_share_members FOR EACH ROW EXECUTE FUNCTION eduos_class_share_member_guard();

-- Transfers: managers see the whole log; a member sees what they sent, what
-- was sent to them, and the class handouts.
CREATE POLICY transfer_read ON class_share_transfers AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_class_share_manager(session_id)
         OR sender_user_id = eduos_ctx_user() OR recipient_user_id = eduos_ctx_user()
         OR (recipient_user_id IS NULL AND eduos_class_share_member(session_id)));
CREATE POLICY transfer_offer ON class_share_transfers AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (sender_user_id = eduos_ctx_user() AND eduos_class_share_member(session_id)));
-- The recipient accepts or declines; a manager removes a file still waiting.
CREATE POLICY transfer_decide ON class_share_transfers AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR recipient_user_id = eduos_ctx_user() OR eduos_class_share_manager(session_id))
  WITH CHECK (eduos_is_table_owner() OR recipient_user_id = eduos_ctx_user() OR eduos_class_share_manager(session_id));

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eduos_app') THEN
    GRANT SELECT, INSERT, UPDATE ON class_share_settings, class_share_sessions, class_share_members, class_share_transfers TO eduos_app;
    GRANT EXECUTE ON FUNCTION eduos_class_share_member(uuid), eduos_class_share_manager(uuid), eduos_class_share_joinable(uuid), eduos_class_share_my_sessions() TO eduos_app;
  END IF;
  -- COS-01 (db/186), when present: close the new tables to the chief of staff.
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('class_share_settings');
    PERFORM eduos_close_to_chief_of_staff('class_share_sessions');
    PERFORM eduos_close_to_chief_of_staff('class_share_members');
    PERFORM eduos_close_to_chief_of_staff('class_share_transfers');
  END IF;
END $$;
