-- HSP-03b: match invite lock order. Only the locked reread can authorize acceptance.
CREATE OR REPLACE FUNCTION eduos_ps_operator_accept(p_user uuid, p_email text, p_token_hash text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE i private_school_operator_invitations%ROWTYPE; o private_school_operators%ROWTYPE; mid uuid;
BEGIN
  IF p_user IS NULL OR p_user IS DISTINCT FROM eduos_ctx_user() THEN RAISE EXCEPTION 'not your account' USING ERRCODE='insufficient_privilege'; END IF;
  SELECT op.* INTO o FROM private_school_operators op
    JOIN private_school_operator_invitations inv ON inv.operator_id=op.id
    WHERE inv.token_hash=p_token_hash AND op.status='active' FOR UPDATE OF op;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error','invitation_not_valid'); END IF;
  SELECT * INTO i FROM private_school_operator_invitations
    WHERE operator_id=o.id AND token_hash=p_token_hash FOR UPDATE;
  IF NOT FOUND OR i.revoked_at IS NOT NULL OR i.accepted_at IS NOT NULL OR i.expires_at <= clock_timestamp() THEN RETURN jsonb_build_object('ok',false,'error','invitation_not_valid'); END IF;
  IF p_email IS NULL OR lower(p_email) <> i.email THEN RETURN jsonb_build_object('ok',false,'error','invitation_for_another_email'); END IF;
  IF EXISTS (SELECT 1 FROM private_school_operator_memberships WHERE operator_id=i.operator_id AND user_id=p_user AND status='active') THEN
    RETURN jsonb_build_object('ok',false,'error','already_a_member');
  END IF;
  INSERT INTO private_school_operator_memberships(operator_id,user_id,role,added_by) VALUES (i.operator_id,p_user,i.role,i.invited_by) RETURNING id INTO mid;
  UPDATE private_school_operator_invitations SET accepted_by=p_user, accepted_at=now() WHERE id=i.id;
  INSERT INTO private_school_operator_audit_events(operator_id,actor_user_id,action,resource_type,resource_id)
    VALUES (i.operator_id,p_user,'accept_invitation','operator_invitation',i.id::text);
  RETURN jsonb_build_object('ok',true,'operatorId',i.operator_id,'operatorName',o.display_name,'membershipId',mid,'role',i.role);
END $$;
