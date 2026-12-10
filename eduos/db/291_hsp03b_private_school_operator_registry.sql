-- HSP-03b slice 1: private-school operator registry and explicit school associations.
-- Operators are not districts. Each associated private school remains its own tenant.

CREATE TABLE private_school_operators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legal_name text NOT NULL CHECK (length(btrim(legal_name)) BETWEEN 2 AND 200),
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 2 AND 120),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','closing','closed')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE private_school_operator_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES private_school_operators(id),
  user_id uuid NOT NULL REFERENCES users(id),
  role text NOT NULL CHECK (role IN ('operator_owner','group_admin','group_finance_viewer','group_auditor')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  added_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid REFERENCES users(id),
  revoked_at timestamptz,
  CHECK ((status = 'revoked') = (revoked_at IS NOT NULL)),
  UNIQUE (operator_id, id)
);
CREATE UNIQUE INDEX private_school_operator_memberships_active
  ON private_school_operator_memberships(operator_id,user_id,role) WHERE status='active';

CREATE TABLE private_school_operator_schools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES private_school_operators(id),
  private_school_id uuid NOT NULL REFERENCES private_schools(id),
  relationship text NOT NULL DEFAULT 'managed' CHECK (relationship IN ('managed','affiliated')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended')),
  added_by uuid NOT NULL REFERENCES users(id),
  added_at timestamptz NOT NULL DEFAULT now(),
  ended_by uuid REFERENCES users(id),
  ended_at timestamptz,
  CHECK ((status = 'ended') = (ended_at IS NOT NULL)),
  UNIQUE (operator_id, private_school_id, id)
);
CREATE UNIQUE INDEX private_school_operator_one_active_group
  ON private_school_operator_schools(private_school_id) WHERE status='active';
CREATE INDEX private_school_operator_schools_by_operator
  ON private_school_operator_schools(operator_id,status,added_at DESC);

CREATE TABLE private_school_operator_audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operator_id uuid NOT NULL REFERENCES private_school_operators(id),
  actor_user_id uuid REFERENCES users(id),
  action text NOT NULL CHECK (length(action) BETWEEN 1 AND 60),
  resource_type text NOT NULL CHECK (length(resource_type) BETWEEN 1 AND 60),
  resource_id text,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX private_school_operator_audit_time ON private_school_operator_audit_events(operator_id,occurred_at DESC);
CREATE TRIGGER private_school_operator_audit_append_only BEFORE UPDATE OR DELETE ON private_school_operator_audit_events
  FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();

CREATE FUNCTION eduos_ps_operator_roles(p_operator uuid)
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT coalesce(array_agg(m.role),'{}') FROM private_school_operator_memberships m
   JOIN private_school_operators o ON o.id=m.operator_id AND o.status='active'
  WHERE m.operator_id=p_operator AND m.user_id=eduos_ctx_user() AND m.status='active'
$$;
CREATE FUNCTION eduos_ps_operator_can_manage(p_operator uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT eduos_ps_operator_roles(p_operator) && ARRAY['operator_owner','group_admin']::text[]
$$;

ALTER TABLE private_school_operators ENABLE ROW LEVEL SECURITY;
ALTER TABLE private_school_operators FORCE ROW LEVEL SECURITY;
CREATE POLICY operator_member_read ON private_school_operators FOR SELECT
  USING (eduos_is_table_owner() OR cardinality(eduos_ps_operator_roles(id)) > 0);
CREATE POLICY operator_owner_update ON private_school_operators FOR UPDATE
  USING (eduos_is_table_owner() OR 'operator_owner'=ANY(eduos_ps_operator_roles(id)));

ALTER TABLE private_school_operator_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE private_school_operator_memberships FORCE ROW LEVEL SECURITY;
CREATE POLICY operator_membership_scope ON private_school_operator_memberships
  USING (eduos_is_table_owner() OR cardinality(eduos_ps_operator_roles(operator_id)) > 0);
ALTER TABLE private_school_operator_schools ENABLE ROW LEVEL SECURITY;
ALTER TABLE private_school_operator_schools FORCE ROW LEVEL SECURITY;
CREATE POLICY operator_school_scope ON private_school_operator_schools
  USING (eduos_is_table_owner() OR cardinality(eduos_ps_operator_roles(operator_id)) > 0)
  WITH CHECK (eduos_is_table_owner() OR eduos_ps_operator_can_manage(operator_id));
ALTER TABLE private_school_operator_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE private_school_operator_audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY operator_audit_scope ON private_school_operator_audit_events
  USING (eduos_is_table_owner() OR cardinality(eduos_ps_operator_roles(operator_id)) > 0)
  WITH CHECK (eduos_is_table_owner() OR actor_user_id=eduos_ctx_user());

-- Bootstrap inserts are performed only by the SECURITY DEFINER functions above.
-- FORCE RLS still applies to their owner, so each insert has a narrow WITH CHECK
-- policy. Runtime table privileges remain revoked; callers cannot insert rows
-- directly and the functions bind every identity to eduos_ctx_user().
CREATE POLICY operator_create_self ON private_school_operators FOR INSERT
  WITH CHECK (created_by=eduos_ctx_user());
CREATE POLICY operator_membership_bootstrap ON private_school_operator_memberships FOR INSERT
  WITH CHECK (user_id=eduos_ctx_user() AND added_by=eduos_ctx_user() AND role='operator_owner');


CREATE FUNCTION eduos_ps_operator_contexts(p_user uuid)
RETURNS TABLE(operator_id uuid,membership_id uuid,operator_name text,role text,operator_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT o.id,m.id,o.display_name,m.role,o.status
 FROM private_school_operator_memberships m JOIN private_school_operators o ON o.id=m.operator_id
 WHERE p_user=eduos_ctx_user() AND m.user_id=p_user AND m.status='active' AND o.status='active'
 ORDER BY o.display_name,m.role,m.id
$$;

CREATE FUNCTION eduos_ps_operator_create(p_user uuid,p_legal text,p_display text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE oid uuid:=gen_random_uuid(); mid uuid;
BEGIN
 IF p_user IS NULL OR p_user IS DISTINCT FROM eduos_ctx_user() THEN RAISE EXCEPTION 'not your account' USING ERRCODE='insufficient_privilege'; END IF;
 IF length(btrim(p_legal)) NOT BETWEEN 2 AND 200 OR length(btrim(p_display)) NOT BETWEEN 2 AND 120 THEN
   RAISE EXCEPTION 'invalid operator name' USING ERRCODE='check_violation';
 END IF;
 INSERT INTO private_school_operators(id,legal_name,display_name,created_by) VALUES(oid,btrim(p_legal),btrim(p_display),p_user);
 INSERT INTO private_school_operator_memberships(operator_id,user_id,role,added_by)
   VALUES(oid,p_user,'operator_owner',p_user) RETURNING id INTO mid;
 INSERT INTO private_school_operator_audit_events(operator_id,actor_user_id,action,resource_type,resource_id)
   VALUES(oid,p_user,'create','operator',oid::text);
 RETURN jsonb_build_object('operatorId',oid,'membershipId',mid,'role','operator_owner');
END $$;

CREATE FUNCTION eduos_ps_operator_add_school(p_user uuid,p_operator uuid,p_school uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE assoc uuid;
BEGIN
 IF p_user IS NULL OR p_user IS DISTINCT FROM eduos_ctx_user() OR NOT eduos_ps_operator_can_manage(p_operator) THEN
   RAISE EXCEPTION 'operator management permission required' USING ERRCODE='insufficient_privilege';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM private_school_memberships m JOIN private_schools s ON s.id=m.school_id
   WHERE m.user_id=p_user AND m.school_id=p_school AND m.role='school_admin' AND m.status='active' AND s.status IN ('pending_verification','active')) THEN
   RAISE EXCEPTION 'active school administrator membership required' USING ERRCODE='insufficient_privilege';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM private_school_operators WHERE id=p_operator AND status='active') THEN
   RAISE EXCEPTION 'operator_not_found' USING ERRCODE='no_data_found';
 END IF;
 INSERT INTO private_school_operator_schools(operator_id,private_school_id,added_by)
   VALUES(p_operator,p_school,p_user) RETURNING id INTO assoc;
 INSERT INTO private_school_operator_audit_events(operator_id,actor_user_id,action,resource_type,resource_id)
   VALUES(p_operator,p_user,'associate_school','private_school',p_school::text);
 RETURN jsonb_build_object('associationId',assoc,'operatorId',p_operator,'schoolId',p_school);
END $$;

CREATE FUNCTION eduos_ps_operator_end_school(p_user uuid,p_operator uuid,p_school uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE aid uuid;
BEGIN
 IF p_user IS NULL OR p_user IS DISTINCT FROM eduos_ctx_user() OR NOT eduos_ps_operator_can_manage(p_operator) THEN
   RAISE EXCEPTION 'operator management permission required' USING ERRCODE='insufficient_privilege';
 END IF;
 UPDATE private_school_operator_schools SET status='ended',ended_by=p_user,ended_at=now()
  WHERE operator_id=p_operator AND private_school_id=p_school AND status='active' RETURNING id INTO aid;
 IF aid IS NULL THEN RETURN false; END IF;
 INSERT INTO private_school_operator_audit_events(operator_id,actor_user_id,action,resource_type,resource_id)
   VALUES(p_operator,p_user,'end_school_association','private_school',p_school::text);
 RETURN true;
END $$;

CREATE FUNCTION eduos_ps_operator_overview(p_user uuid,p_operator uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF p_user IS NULL OR p_user IS DISTINCT FROM eduos_ctx_user() OR cardinality(eduos_ps_operator_roles(p_operator))=0 THEN
   RAISE EXCEPTION 'operator membership required' USING ERRCODE='insufficient_privilege';
 END IF;
 SELECT jsonb_build_object(
   'operatorId',o.id,'displayName',o.display_name,'role',eduos_ps_operator_roles(o.id),
   'schoolCount',count(DISTINCT ps.private_school_id),
   'activeSchoolCount',count(DISTINCT ps.private_school_id) FILTER (WHERE s.status='active'),
   'pendingVerificationCount',count(DISTINCT ps.private_school_id) FILTER (WHERE s.status='pending_verification')
 ) INTO result
 FROM private_school_operators o
 LEFT JOIN private_school_operator_schools ps ON ps.operator_id=o.id AND ps.status='active'
 LEFT JOIN private_schools s ON s.id=ps.private_school_id
 WHERE o.id=p_operator AND o.status='active'
 GROUP BY o.id;
 IF result IS NULL THEN RAISE EXCEPTION 'operator_not_found' USING ERRCODE='no_data_found'; END IF;
 RETURN result;
END $$;


CREATE FUNCTION eduos_ps_operator_schools(p_user uuid,p_operator uuid)
RETURNS TABLE(association_id uuid,school_id uuid,school_name text,school_status text,relationship text,added_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$ 
 SELECT a.id,s.id,s.display_name,s.status,a.relationship,a.added_at
 FROM private_school_operator_schools a JOIN private_school_operators o ON o.id=a.operator_id AND o.status='active' JOIN private_schools s ON s.id=a.private_school_id
 WHERE p_user=eduos_ctx_user() AND p_user IN (SELECT m.user_id FROM private_school_operator_memberships m
   WHERE m.operator_id=p_operator AND m.status='active')
   AND a.operator_id=p_operator AND a.status='active'
 ORDER BY s.display_name,s.id
$$;

REVOKE ALL ON FUNCTION eduos_ps_operator_roles(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_ps_operator_can_manage(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_ps_operator_contexts(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_ps_operator_create(uuid,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_ps_operator_add_school(uuid,uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_ps_operator_end_school(uuid,uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_ps_operator_overview(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_ps_operator_schools(uuid,uuid) FROM PUBLIC;


-- New operator tables are not available to the chief of staff or volunteer roles.
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('private_school_operators');
    PERFORM eduos_close_to_chief_of_staff('private_school_operator_memberships');
    PERFORM eduos_close_to_chief_of_staff('private_school_operator_schools');
    PERFORM eduos_close_to_chief_of_staff('private_school_operator_audit_events');
  END IF;
  IF to_regprocedure('eduos_close_to_volunteer(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_volunteer('private_school_operators');
    PERFORM eduos_close_to_volunteer('private_school_operator_memberships');
    PERFORM eduos_close_to_volunteer('private_school_operator_schools');
    PERFORM eduos_close_to_volunteer('private_school_operator_audit_events');
  END IF;
END $$;
