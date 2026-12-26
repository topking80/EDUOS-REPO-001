-- SAFE-06: the sending school clears its own administrative notices, but
-- eduos_school_notices_for_me() lists only receiving schools, so a sender lost
-- the id once the page was gone. This lists the signed-in principal's or vice
-- principal's own school's uncleared notices, with how many schools got each.
CREATE FUNCTION eduos_school_notices_sent() RETURNS TABLE(id uuid,code text,created_at timestamptz,schools integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT n.id,n.code,n.created_at,(SELECT count(*)::int FROM school_safety_notice_schools t WHERE t.notice_id=n.id AND t.district_id=n.district_id)
 FROM school_safety_notices n WHERE n.district_id=eduos_ctx_district() AND n.sender_school_id=eduos_ctx_school() AND n.cleared_at IS NULL
   AND eduos_safe06_school_notice_sender(eduos_ctx_school()) ORDER BY n.created_at
$$;
REVOKE ALL ON FUNCTION eduos_school_notices_sent() FROM PUBLIC;
