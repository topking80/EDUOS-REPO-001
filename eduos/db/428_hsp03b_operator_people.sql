-- HSP-03b slice 2: a school group's owner adds and removes its people.
-- An invitation is a one-time link bound to an email address, like a private
-- school's own (db/162). Joining a group still opens no school's records.

CREATE TABLE private_school_operator_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES private_school_operators(id),
  email text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  role text NOT NULL CHECK (role IN ('group_admin','group_finance_viewer','group_auditor')),
  token_hash text NOT NULL UNIQUE,
  invited_by uuid NOT NULL REFERENCES users(id),
  invited_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days',
  accepted_by uuid REFERENCES users(id),
  accepted_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX private_school_operator_invitations_by_operator
  ON private_school_operator_invitations(operator_id, invited_at DESC);

-- Only the functions below (which run as the table owner) read or write it.
ALTER TABLE private_school_operator_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE private_school_operator_invitations FORCE ROW LEVEL SECURITY;
CREATE POLICY operator_invitation_functions_only ON private_school_operator_invitations
  USING (eduos_is_table_owner());

CREATE FUNCTION eduos_ps_operator_require_owner(p_operator uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF NOT coalesce('operator_owner' = ANY(eduos_ps_operator_roles(p_operator)), false) THEN
    RAISE EXCEPTION 'operator owner required' USING ERRCODE='insufficient_privilege';
  END IF;
END $$;

CREATE FUNCTION eduos_ps_operator_people(p_operator uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  PERFORM eduos_ps_operator_require_owner(p_operator);
  RETURN jsonb_build_object(
    'people', coalesce((SELECT jsonb_agg(jsonb_build_object('membershipId',m.id,'name',u.display_name,'email',u.email,'role',m.role) ORDER BY u.display_name,m.id)
      FROM private_school_operator_memberships m JOIN users u ON u.id=m.user_id
      WHERE m.operator_id=p_operator AND m.status='active'), '[]'::jsonb),
    'invitations', coalesce((SELECT jsonb_agg(jsonb_build_object('id',i.id,'email',i.email,'role',i.role,'expiresAt',i.expires_at) ORDER BY i.invited_at DESC,i.id)
      FROM private_school_operator_invitations i
      WHERE i.operator_id=p_operator AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()), '[]'::jsonb));
END $$;

CREATE FUNCTION eduos_ps_operator_invite(p_operator uuid, p_email text, p_role text, p_token_hash text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE i private_school_operator_invitations%ROWTYPE;
BEGIN
  PERFORM eduos_ps_operator_require_owner(p_operator);
  -- One live link per address: asking again replaces the earlier one. The lock
  -- makes two askings at once take turns.
  PERFORM 1 FROM private_school_operators WHERE id=p_operator FOR UPDATE;
  UPDATE private_school_operator_invitations SET revoked_at=now()
    WHERE operator_id=p_operator AND email=p_email AND accepted_at IS NULL AND revoked_at IS NULL;
  INSERT INTO private_school_operator_invitations(operator_id,email,role,token_hash,invited_by)
    VALUES (p_operator,p_email,p_role,p_token_hash,eduos_ctx_user()) RETURNING * INTO i;
  INSERT INTO private_school_operator_audit_events(operator_id,actor_user_id,action,resource_type,resource_id)
    VALUES (p_operator,eduos_ctx_user(),'invite_person','operator_invitation',i.id::text);
  RETURN jsonb_build_object('id',i.id,'expiresAt',i.expires_at);
END $$;

CREATE FUNCTION eduos_ps_operator_revoke_invitation(p_operator uuid, p_invitation uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  PERFORM eduos_ps_operator_require_owner(p_operator);
  UPDATE private_school_operator_invitations SET revoked_at=now()
    WHERE id=p_invitation AND operator_id=p_operator AND accepted_at IS NULL AND revoked_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO private_school_operator_audit_events(operator_id,actor_user_id,action,resource_type,resource_id)
    VALUES (p_operator,eduos_ctx_user(),'revoke_invitation','operator_invitation',p_invitation::text);
  RETURN true;
END $$;

-- The API passes the session's verified email, as for a school invitation.
CREATE FUNCTION eduos_ps_operator_accept(p_user uuid, p_email text, p_token_hash text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE i private_school_operator_invitations%ROWTYPE; o private_school_operators%ROWTYPE; mid uuid;
BEGIN
  IF p_user IS NULL OR p_user IS DISTINCT FROM eduos_ctx_user() THEN RAISE EXCEPTION 'not your account' USING ERRCODE='insufficient_privilege'; END IF;
  SELECT * INTO i FROM private_school_operator_invitations WHERE token_hash=p_token_hash FOR UPDATE;
  IF NOT FOUND OR i.revoked_at IS NOT NULL OR i.accepted_at IS NOT NULL OR i.expires_at < now() THEN RETURN jsonb_build_object('ok',false,'error','invitation_not_valid'); END IF;
  IF p_email IS NULL OR lower(p_email) <> i.email THEN RETURN jsonb_build_object('ok',false,'error','invitation_for_another_email'); END IF;
  SELECT * INTO o FROM private_school_operators WHERE id=i.operator_id AND status='active' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error','invitation_not_valid'); END IF;
  IF EXISTS (SELECT 1 FROM private_school_operator_memberships WHERE operator_id=i.operator_id AND user_id=p_user AND status='active') THEN
    RETURN jsonb_build_object('ok',false,'error','already_a_member');
  END IF;
  INSERT INTO private_school_operator_memberships(operator_id,user_id,role,added_by) VALUES (i.operator_id,p_user,i.role,i.invited_by) RETURNING id INTO mid;
  UPDATE private_school_operator_invitations SET accepted_by=p_user, accepted_at=now() WHERE id=i.id;
  INSERT INTO private_school_operator_audit_events(operator_id,actor_user_id,action,resource_type,resource_id)
    VALUES (i.operator_id,p_user,'accept_invitation','operator_invitation',i.id::text);
  RETURN jsonb_build_object('ok',true,'operatorId',i.operator_id,'operatorName',o.display_name,'membershipId',mid,'role',i.role);
END $$;

-- An owner can't be removed here, so a group never loses its last owner.
CREATE FUNCTION eduos_ps_operator_remove_person(p_operator uuid, p_membership uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  PERFORM eduos_ps_operator_require_owner(p_operator);
  UPDATE private_school_operator_memberships SET status='revoked', revoked_by=eduos_ctx_user(), revoked_at=now()
    WHERE id=p_membership AND operator_id=p_operator AND status='active' AND role <> 'operator_owner';
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO private_school_operator_audit_events(operator_id,actor_user_id,action,resource_type,resource_id)
    VALUES (p_operator,eduos_ctx_user(),'remove_person','operator_membership',p_membership::text);
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION eduos_ps_operator_require_owner(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_ps_operator_people(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_ps_operator_invite(uuid,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_ps_operator_revoke_invitation(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_ps_operator_accept(uuid,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_ps_operator_remove_person(uuid,uuid) FROM PUBLIC;

DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('private_school_operator_invitations');
  END IF;
  IF to_regprocedure('eduos_close_to_volunteer(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_volunteer('private_school_operator_invitations');
  END IF;
END $$;
