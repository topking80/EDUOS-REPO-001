-- Use the same default to display district settings and authorize notice reads.
CREATE FUNCTION eduos_district_notice_default_groups(p_kind text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE p_kind
   WHEN 'in_service' THEN ARRAY['staff']::text[]
   WHEN 'snow_day' THEN ARRAY['families','students','staff']::text[]
   ELSE ARRAY[]::text[]
 END
$$;
REVOKE ALL ON FUNCTION eduos_district_notice_default_groups(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION eduos_district_notice_settings_get() RETURNS TABLE(kind text,groups text[]) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT s.kind,s.groups FROM district_notice_settings s WHERE s.district_id=eduos_ctx_district() AND eduos_safe06_district_sender()
 UNION ALL SELECT d.kind,public.eduos_district_notice_default_groups(d.kind)
 FROM (VALUES('snow_day'::text),('in_service'::text)) d(kind) WHERE eduos_safe06_district_sender()
 AND NOT EXISTS(SELECT 1 FROM district_notice_settings s WHERE s.district_id=eduos_ctx_district() AND s.kind=d.kind)
$$;

CREATE OR REPLACE FUNCTION eduos_district_calendar_notices_for_me(p_from date,p_to date) RETURNS TABLE(id uuid,kind text,start_date date,end_date date,groups text[],school_ids uuid[],cancelled boolean) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT n.id,n.kind,n.start_date,n.end_date,audience.groups,
 (SELECT array_agg(t.school_id ORDER BY t.school_id) FROM district_calendar_notice_schools t WHERE t.notice_id=n.id),n.cancelled_at IS NOT NULL
 FROM district_calendar_notices n LEFT JOIN district_notice_settings s ON s.district_id=n.district_id AND s.kind=n.kind
 CROSS JOIN LATERAL (SELECT coalesce(s.groups,public.eduos_district_notice_default_groups(n.kind)) AS groups) audience
 WHERE n.district_id=eduos_ctx_district() AND n.start_date<=p_to AND n.end_date>=p_from AND (eduos_safe06_district_sender()
   OR (eduos_ctx_role()='parent' AND 'families'=ANY(audience.groups) AND EXISTS(
     SELECT 1 FROM district_calendar_notice_schools t JOIN students st ON st.school_id=t.school_id AND st.district_id=t.district_id
       JOIN student_user_links l ON l.student_id=st.id AND l.district_id=st.district_id
     WHERE t.notice_id=n.id AND l.user_id=eduos_ctx_user() AND l.status='active' AND l.relationship IN('parent','guardian')))
   OR (eduos_ctx_role()='pupil' AND 'students'=ANY(audience.groups) AND EXISTS(
     SELECT 1 FROM district_calendar_notice_schools t WHERE t.notice_id=n.id AND t.school_id=eduos_ctx_school()))
   OR (eduos_ctx_role() NOT IN('parent','pupil') AND 'staff'=ANY(audience.groups) AND EXISTS(
     SELECT 1 FROM district_calendar_notice_schools t WHERE t.notice_id=n.id AND t.school_id=eduos_ctx_school())))
 AND (n.cancelled_at IS NULL OR eduos_safe06_district_sender()) ORDER BY n.start_date,n.kind
$$;
