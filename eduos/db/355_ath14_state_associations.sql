-- ATH-14 state association accounts, slice 1
-- (docs/ATH-14-STATE-ASSOCIATION-ACCOUNTS-REQUIREMENTS.md, owner's answers in section 7).
--
--   * A state athletic association (UIL, TAPPS, FHSAA...) is not a district: its
--     rows live outside every district tenant, like WATCH-01 viewer accounts
--     (db/336). Every table here is owner-only; the runtime role reaches them
--     only through the definers below (no table grants).
--   * No student data, and no association function reads a district table.
--     A district's leaders (superintendent, district IT) propose and vouch; the
--     definers read only their own membership to check who they are.
--   * An association starts 'pending'. It becomes 'active' when leaders of
--     three different districts have vouched (one vouch per district), or when
--     the platform operator activates it (scripts/activate-state-association.js,
--     run as the owner). Until then nobody on it can act and its page is hidden.
--   * Association staff are viewer accounts. Each staff row has one title, the
--     association's own words, mapped to one fixed role group. Only the admin
--     group manages the page, titles, staff and district chairs. Officials,
--     eligibility and oversight are later slices: the groups are labels here.
--   * A staff member's name, work email and work phone show on the public page
--     only once that person turns them on.

CREATE TABLE state_associations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160 AND name = btrim(name)),
  short_name text NOT NULL CHECK (length(short_name) BETWEEN 1 AND 20 AND short_name = btrim(short_name)),
  state text NOT NULL CHECK (state IN ('AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME',
    'MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA',
    'WV','WI','WY','AS','GU','MP','PR','VI')),
  website text NOT NULL CHECK (length(website) <= 500 AND website ~ '^https://[^[:space:]]+$'),
  staff_page_url text NOT NULL CHECK (length(staff_page_url) <= 500 AND staff_page_url ~ '^https://[^[:space:]]+$'),
  staff_page_read_on date,
  sports text[] NOT NULL DEFAULT '{}' CHECK (cardinality(sports) <= 30 AND array_position(sports, NULL) IS NULL),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active')),
  proposed_by_district uuid NOT NULL REFERENCES districts(id),
  proposed_by_user uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz,
  activated_by text CHECK (activated_by IN ('vouches','platform_operator')),
  CHECK ((status = 'active') = (activated_at IS NOT NULL) AND (activated_at IS NULL) = (activated_by IS NULL))
);

-- One vouch per district for each association.
CREATE TABLE state_association_vouches (
  association_id uuid NOT NULL REFERENCES state_associations(id),
  district_id uuid NOT NULL REFERENCES districts(id),
  user_id uuid NOT NULL REFERENCES users(id),
  role text NOT NULL CHECK (role IN ('superintendent','it_admin')),
  vouched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (association_id, district_id)
);

CREATE TABLE state_association_titles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  association_id uuid NOT NULL REFERENCES state_associations(id),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120 AND title = btrim(title)),
  role_group text NOT NULL CHECK (role_group IN ('admin','athletics','officials','eligibility','staff')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (association_id, title),
  UNIQUE (association_id, id)
);

CREATE TABLE state_association_staff (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  association_id uuid NOT NULL REFERENCES state_associations(id),
  title_id uuid NOT NULL,
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 160 AND display_name = btrim(display_name)),
  invite_email text NOT NULL CHECK (length(invite_email) <= 320 AND invite_email = lower(invite_email) AND invite_email LIKE '%_@_%'),
  viewer_id uuid REFERENCES viewer_accounts(id),
  status text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','active','removed')),
  show_name boolean NOT NULL DEFAULT false,
  show_email boolean NOT NULL DEFAULT false,
  show_phone boolean NOT NULL DEFAULT false,
  work_email text CHECK (length(work_email) <= 320 AND work_email = lower(work_email) AND work_email LIKE '%_@_%'),
  work_phone text CHECK (length(work_phone) <= 30),
  invited_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  removed_at timestamptz,
  removed_reason text CHECK (length(removed_reason) BETWEEN 1 AND 500),
  FOREIGN KEY (association_id, title_id) REFERENCES state_association_titles(association_id, id),
  UNIQUE (association_id, id),
  CHECK ((status = 'invited') = (viewer_id IS NULL AND accepted_at IS NULL) OR status = 'removed'),
  CHECK ((status = 'removed') = (removed_at IS NOT NULL) AND (removed_at IS NULL) = (removed_reason IS NULL))
);
CREATE UNIQUE INDEX state_association_staff_one_invite ON state_association_staff (association_id, invite_email) WHERE status <> 'removed';
CREATE UNIQUE INDEX state_association_staff_one_viewer ON state_association_staff (association_id, viewer_id) WHERE status = 'active';
CREATE INDEX state_association_staff_viewer ON state_association_staff (viewer_id) WHERE status = 'active';
CREATE INDEX state_association_staff_email ON state_association_staff (invite_email) WHERE status = 'invited';

-- A district chair (UIL's per-sport district roles): one staff member, one sport, one district grouping.
CREATE TABLE state_association_chairs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  association_id uuid NOT NULL,
  staff_id uuid NOT NULL,
  sport text NOT NULL CHECK (length(sport) BETWEEN 1 AND 60 AND sport = btrim(sport)),
  grouping text NOT NULL CHECK (length(grouping) BETWEEN 1 AND 80 AND grouping = btrim(grouping)),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  FOREIGN KEY (association_id, staff_id) REFERENCES state_association_staff(association_id, id)
);

CREATE TABLE state_association_audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  association_id uuid NOT NULL REFERENCES state_associations(id),
  actor text NOT NULL CHECK (actor IN ('district_user','viewer','platform_operator')),
  actor_district_id uuid REFERENCES districts(id),
  actor_user_id uuid REFERENCES users(id),
  actor_viewer_id uuid REFERENCES viewer_accounts(id),
  action text NOT NULL CHECK (action ~ '^[a-z_]{1,40}$'),
  detail text CHECK (length(detail) <= 1000),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((actor = 'district_user') = (actor_district_id IS NOT NULL AND actor_user_id IS NOT NULL)
     AND (actor = 'viewer') = (actor_viewer_id IS NOT NULL))
);
CREATE INDEX state_association_audit_events_association ON state_association_audit_events (association_id, occurred_at);

-- Owner-only: no district, viewer or other tenant reaches a row except through the definers.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['state_associations','state_association_vouches','state_association_titles','state_association_staff',
                           'state_association_chairs','state_association_audit_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner())', t);
    PERFORM eduos_close_to_chief_of_staff(t::regclass);
  END LOOP;
END $$;

-- The audit trail can't be changed.
CREATE FUNCTION eduos_state_association_audit_fixed() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN RAISE EXCEPTION 'state association audit events are append-only' USING ERRCODE = '42501'; END $$;
CREATE TRIGGER state_association_audit_fixed BEFORE UPDATE OR DELETE ON state_association_audit_events
  FOR EACH ROW EXECUTE FUNCTION eduos_state_association_audit_fixed();

-- ---------------------------------------------------------------- helpers (run only inside the definers)
CREATE FUNCTION eduos_state_association_log(p_association uuid, p_actor text, p_viewer uuid, p_action text, p_detail text) RETURNS void
LANGUAGE sql VOLATILE SET search_path = public, pg_temp AS $$
  INSERT INTO state_association_audit_events(association_id, actor, actor_district_id, actor_user_id, actor_viewer_id, action, detail)
  VALUES (p_association, p_actor, CASE WHEN p_actor = 'district_user' THEN eduos_ctx_district() END,
          CASE WHEN p_actor = 'district_user' THEN eduos_ctx_user() END, p_viewer, p_action, left(p_detail, 1000))
$$;

-- The caller is a district-office superintendent or district IT with an active
-- membership in an active district. Read from the request's context, never
-- from eduos_is_table_owner() (true inside a definer).
CREATE FUNCTION eduos_state_association_district_leader() RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT eduos_ctx_role() IN ('superintendent','it_admin') AND eduos_ctx_school() IS NULL AND EXISTS (
    SELECT 1 FROM memberships m JOIN districts d ON d.id = m.district_id AND d.status = 'active'
     WHERE m.user_id = eduos_ctx_user() AND m.district_id = eduos_ctx_district() AND m.school_id IS NULL
       AND m.role = eduos_ctx_role() AND m.status = 'active')
$$;

-- The viewer's active staff row on an active association, with its role group; no row otherwise.
CREATE FUNCTION eduos_state_association_member(p_viewer uuid, p_association uuid) RETURNS TABLE(staff_id uuid, role_group text)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT s.id, t.role_group FROM state_association_staff s
    JOIN state_association_titles t ON t.id = s.title_id
    JOIN state_associations a ON a.id = s.association_id AND a.status = 'active'
    JOIN viewer_accounts v ON v.id = s.viewer_id AND v.status = 'active'
   WHERE s.association_id = p_association AND s.viewer_id = p_viewer AND s.status = 'active'
$$;

-- 404 for a viewer who isn't on the association (or it isn't active), 403 for staff outside the admin group.
CREATE FUNCTION eduos_state_association_require_admin(p_viewer uuid, p_association uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE m record;
BEGIN
  SELECT * INTO m FROM eduos_state_association_member(p_viewer, p_association);
  IF m.staff_id IS NULL THEN RAISE EXCEPTION 'association_not_found' USING ERRCODE = 'P0002'; END IF;
  IF m.role_group <> 'admin' THEN RAISE EXCEPTION 'association_admin_required' USING ERRCODE = '42501'; END IF;
  RETURN m.staff_id;
END $$;

-- After a change: at least one active staff member is still in the admin group.
CREATE FUNCTION eduos_state_association_keep_admin(p_association uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM state_association_staff s JOIN state_association_titles t ON t.id = s.title_id
                  WHERE s.association_id = p_association AND s.status = 'active' AND t.role_group = 'admin') THEN
    RAISE EXCEPTION 'last_admin' USING ERRCODE = 'P0001';
  END IF;
END $$;

-- ---------------------------------------------------------------- public side (no session)
CREATE FUNCTION eduos_state_associations_public() RETURNS TABLE(id uuid, name text, short_name text, state text, website text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.id, a.name, a.short_name, a.state, a.website FROM state_associations a WHERE a.status = 'active' ORDER BY a.state, a.name, a.id
$$;

-- An active association's page: titles, and only the contacts each person turned on. NULL otherwise.
CREATE FUNCTION eduos_state_association_page(p_association uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('id', a.id, 'name', a.name, 'shortName', a.short_name, 'state', a.state, 'website', a.website,
    'sports', to_jsonb(a.sports), 'staffPageUrl', a.staff_page_url, 'staffPageReadOn', a.staff_page_read_on,
    'staff', coalesce((SELECT jsonb_agg(jsonb_build_object('title', t.title,
        'name', CASE WHEN s.show_name THEN s.display_name END,
        'email', CASE WHEN s.show_email THEN s.work_email END,
        'phone', CASE WHEN s.show_phone THEN s.work_phone END)
        ORDER BY array_position(ARRAY['admin','athletics','officials','eligibility','staff'], t.role_group), t.title, s.id)
      FROM state_association_staff s JOIN state_association_titles t ON t.id = s.title_id
     WHERE s.association_id = a.id AND s.status = 'active'), '[]'::jsonb),
    'chairs', coalesce((SELECT jsonb_agg(jsonb_build_object('sport', c.sport, 'grouping', c.grouping,
        'name', CASE WHEN s.status = 'active' AND s.show_name THEN s.display_name END) ORDER BY c.sport, c.grouping, c.id)
      FROM state_association_chairs c JOIN state_association_staff s ON s.id = c.staff_id
     WHERE c.association_id = a.id AND c.removed_at IS NULL AND s.status <> 'removed'), '[]'::jsonb))
  FROM state_associations a WHERE a.id = p_association AND a.status = 'active'
$$;

-- ---------------------------------------------------------------- district side (superintendent or district IT)
CREATE FUNCTION eduos_state_associations_district()
RETURNS TABLE(id uuid, name text, short_name text, state text, status text, vouches integer, vouched_by_us boolean, proposed_by_us boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT eduos_state_association_district_leader() THEN RAISE EXCEPTION 'district_leader_required' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT a.id, a.name, a.short_name, a.state, a.status,
      (SELECT count(*)::integer FROM state_association_vouches v WHERE v.association_id = a.id),
      EXISTS (SELECT 1 FROM state_association_vouches v WHERE v.association_id = a.id AND v.district_id = eduos_ctx_district()),
      a.proposed_by_district = eduos_ctx_district()
    FROM state_associations a ORDER BY a.state, a.name, a.id;
END $$;

-- A new pending association, its "Executive Director" title in the admin group, and the first admin's invite.
CREATE FUNCTION eduos_state_association_propose(p_name text, p_short_name text, p_state text, p_website text, p_staff_page_url text,
  p_sports text[], p_admin_name text, p_admin_email text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE aid uuid; tid uuid;
BEGIN
  IF NOT eduos_state_association_district_leader() THEN RAISE EXCEPTION 'district_leader_required' USING ERRCODE = '42501'; END IF;
  INSERT INTO state_associations(name, short_name, state, website, staff_page_url, sports, proposed_by_district, proposed_by_user)
    VALUES (p_name, p_short_name, p_state, p_website, p_staff_page_url, coalesce(p_sports, '{}'), eduos_ctx_district(), eduos_ctx_user()) RETURNING id INTO aid;
  INSERT INTO state_association_titles(association_id, title, role_group) VALUES (aid, 'Executive Director', 'admin') RETURNING id INTO tid;
  INSERT INTO state_association_staff(association_id, title_id, display_name, invite_email) VALUES (aid, tid, p_admin_name, lower(p_admin_email));
  PERFORM eduos_state_association_log(aid, 'district_user', NULL, 'proposed', format('state=%s;short_name=%s;role=%s', p_state, p_short_name, eduos_ctx_role()));
  RETURN aid;
END $$;

-- One vouch per district. The third district's vouch activates the association.
CREATE FUNCTION eduos_state_association_vouch(p_association uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a state_associations%ROWTYPE; n integer;
BEGIN
  IF NOT eduos_state_association_district_leader() THEN RAISE EXCEPTION 'district_leader_required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO a FROM state_associations WHERE id = p_association FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'association_not_found' USING ERRCODE = 'P0002'; END IF;
  -- Vouching is only for activation; an active or disabled association takes no more.
  IF a.status <> 'pending' THEN RAISE EXCEPTION 'not_pending' USING ERRCODE = 'P0001'; END IF;
  IF EXISTS (SELECT 1 FROM state_association_vouches WHERE association_id = a.id AND district_id = eduos_ctx_district()) THEN
    RAISE EXCEPTION 'already_vouched' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO state_association_vouches(association_id, district_id, user_id, role) VALUES (a.id, eduos_ctx_district(), eduos_ctx_user(), eduos_ctx_role());
  PERFORM eduos_state_association_log(a.id, 'district_user', NULL, 'vouched', 'role=' || eduos_ctx_role());
  SELECT count(*)::integer INTO n FROM state_association_vouches WHERE association_id = a.id;
  IF a.status = 'pending' AND n >= 3 THEN
    UPDATE state_associations SET status = 'active', activated_at = now(), activated_by = 'vouches' WHERE id = a.id;
    PERFORM eduos_state_association_log(a.id, 'district_user', NULL, 'activated', format('vouches=%s', n));
    a.status := 'active';
  END IF;
  RETURN jsonb_build_object('status', a.status, 'vouches', n);
END $$;

-- ---------------------------------------------------------------- staff side (viewer accounts)
-- The viewer's memberships, and invites to its provider-verified email on active associations.
CREATE FUNCTION eduos_state_association_viewer(p_viewer uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'memberships', coalesce((SELECT jsonb_agg(jsonb_build_object('associationId', a.id, 'name', a.name, 'shortName', a.short_name, 'state', a.state,
        'staffId', s.id, 'title', t.title, 'roleGroup', t.role_group, 'admin', t.role_group = 'admin') ORDER BY a.state, a.name, a.id)
      FROM state_association_staff s JOIN state_association_titles t ON t.id = s.title_id
      JOIN state_associations a ON a.id = s.association_id AND a.status = 'active'
     WHERE s.viewer_id = v.id AND s.status = 'active'), '[]'::jsonb),
    'invites', coalesce((SELECT jsonb_agg(jsonb_build_object('staffId', s.id, 'associationId', a.id, 'name', a.name, 'title', t.title) ORDER BY a.name, s.id)
      FROM state_association_staff s JOIN state_association_titles t ON t.id = s.title_id
      JOIN state_associations a ON a.id = s.association_id AND a.status = 'active'
     WHERE s.invite_email = v.email AND s.status = 'invited'), '[]'::jsonb))
  FROM viewer_accounts v WHERE v.id = p_viewer AND v.status = 'active'
$$;

-- Only the viewer whose provider-verified email the invite names can take it.
CREATE FUNCTION eduos_state_association_accept(p_viewer uuid, p_staff uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE aid uuid;
BEGIN
  BEGIN
    UPDATE state_association_staff s SET status = 'active', viewer_id = p_viewer, accepted_at = now()
      FROM viewer_accounts v, state_associations a
     WHERE s.id = p_staff AND s.status = 'invited' AND v.id = p_viewer AND v.status = 'active' AND s.invite_email = v.email
       AND a.id = s.association_id AND a.status = 'active'
    RETURNING s.association_id INTO aid;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'already_member' USING ERRCODE = 'P0001';
  END;
  IF aid IS NULL THEN RAISE EXCEPTION 'invite_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM eduos_state_association_log(aid, 'viewer', p_viewer, 'invite_accepted', 'staff=' || p_staff);
  RETURN aid;
END $$;

CREATE FUNCTION eduos_state_association_admin(p_viewer uuid, p_association uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM eduos_state_association_require_admin(p_viewer, p_association);
  RETURN (SELECT jsonb_build_object(
    'association', jsonb_build_object('id', a.id, 'name', a.name, 'shortName', a.short_name, 'state', a.state, 'website', a.website,
      'staffPageUrl', a.staff_page_url, 'staffPageReadOn', a.staff_page_read_on, 'sports', to_jsonb(a.sports)),
    'titles', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'roleGroup', t.role_group) ORDER BY t.title, t.id)
      FROM state_association_titles t WHERE t.association_id = a.id), '[]'::jsonb),
    'staff', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'displayName', s.display_name, 'email', s.invite_email, 'titleId', t.id,
        'title', t.title, 'roleGroup', t.role_group, 'status', s.status) ORDER BY s.display_name, s.id)
      FROM state_association_staff s JOIN state_association_titles t ON t.id = s.title_id
     WHERE s.association_id = a.id AND s.status <> 'removed'), '[]'::jsonb),
    'chairs', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'staffId', s.id, 'name', s.display_name, 'sport', c.sport, 'grouping', c.grouping)
        ORDER BY c.sport, c.grouping, c.id)
      FROM state_association_chairs c JOIN state_association_staff s ON s.id = c.staff_id
     WHERE c.association_id = a.id AND c.removed_at IS NULL), '[]'::jsonb))
    FROM state_associations a WHERE a.id = p_association);
END $$;

CREATE FUNCTION eduos_state_association_set_page(p_viewer uuid, p_association uuid, p_website text, p_staff_page_url text, p_read_on date, p_sports text[]) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM eduos_state_association_require_admin(p_viewer, p_association);
  UPDATE state_associations SET website = p_website, staff_page_url = p_staff_page_url, staff_page_read_on = p_read_on, sports = coalesce(p_sports, '{}')
   WHERE id = p_association;
  PERFORM eduos_state_association_log(p_association, 'viewer', p_viewer, 'page_changed', format('read_on=%s;sports=%s', p_read_on, cardinality(p_sports)));
END $$;

CREATE FUNCTION eduos_state_association_title_add(p_viewer uuid, p_association uuid, p_title text, p_group text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE tid uuid;
BEGIN
  PERFORM eduos_state_association_require_admin(p_viewer, p_association);
  BEGIN
    INSERT INTO state_association_titles(association_id, title, role_group) VALUES (p_association, p_title, p_group) RETURNING id INTO tid;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'title_exists' USING ERRCODE = 'P0001';
  END;
  PERFORM eduos_state_association_log(p_association, 'viewer', p_viewer, 'title_added', format('title=%s;group=%s', tid, p_group));
  RETURN tid;
END $$;

-- Rename or remap a title. Remapping the last admin's title away from admin is refused.
CREATE FUNCTION eduos_state_association_title_set(p_viewer uuid, p_association uuid, p_title_id uuid, p_title text, p_group text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM eduos_state_association_require_admin(p_viewer, p_association);
  BEGIN
    UPDATE state_association_titles SET title = p_title, role_group = p_group WHERE id = p_title_id AND association_id = p_association;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'title_exists' USING ERRCODE = 'P0001';
  END;
  IF NOT FOUND THEN RAISE EXCEPTION 'title_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM eduos_state_association_keep_admin(p_association);
  PERFORM eduos_state_association_log(p_association, 'viewer', p_viewer, 'title_changed', format('title=%s;group=%s', p_title_id, p_group));
END $$;

CREATE FUNCTION eduos_state_association_staff_add(p_viewer uuid, p_association uuid, p_name text, p_email text, p_title_id uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE sid uuid;
BEGIN
  PERFORM eduos_state_association_require_admin(p_viewer, p_association);
  IF NOT EXISTS (SELECT 1 FROM state_association_titles WHERE id = p_title_id AND association_id = p_association) THEN
    RAISE EXCEPTION 'title_not_found' USING ERRCODE = 'P0002';
  END IF;
  BEGIN
    INSERT INTO state_association_staff(association_id, title_id, display_name, invite_email) VALUES (p_association, p_title_id, p_name, lower(p_email)) RETURNING id INTO sid;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'already_invited' USING ERRCODE = 'P0001';
  END;
  PERFORM eduos_state_association_log(p_association, 'viewer', p_viewer, 'staff_invited', format('staff=%s;title=%s', sid, p_title_id));
  RETURN sid;
END $$;

-- Removes a staff member (or an invite) and ends their chairs. The last active admin stays.
CREATE FUNCTION eduos_state_association_staff_remove(p_viewer uuid, p_association uuid, p_staff uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM eduos_state_association_require_admin(p_viewer, p_association);
  UPDATE state_association_staff SET status = 'removed', removed_at = now(), removed_reason = p_reason
   WHERE id = p_staff AND association_id = p_association AND status <> 'removed';
  IF NOT FOUND THEN RAISE EXCEPTION 'staff_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM eduos_state_association_keep_admin(p_association);
  UPDATE state_association_chairs SET removed_at = now() WHERE staff_id = p_staff AND removed_at IS NULL;
  PERFORM eduos_state_association_log(p_association, 'viewer', p_viewer, 'staff_removed', 'staff=' || p_staff);
END $$;

CREATE FUNCTION eduos_state_association_chair_add(p_viewer uuid, p_association uuid, p_staff uuid, p_sport text, p_grouping text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE cid uuid;
BEGIN
  PERFORM eduos_state_association_require_admin(p_viewer, p_association);
  IF NOT EXISTS (SELECT 1 FROM state_association_staff WHERE id = p_staff AND association_id = p_association AND status <> 'removed') THEN
    RAISE EXCEPTION 'staff_not_found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO state_association_chairs(association_id, staff_id, sport, grouping) VALUES (p_association, p_staff, p_sport, p_grouping) RETURNING id INTO cid;
  PERFORM eduos_state_association_log(p_association, 'viewer', p_viewer, 'chair_added', format('chair=%s;staff=%s', cid, p_staff));
  RETURN cid;
END $$;

CREATE FUNCTION eduos_state_association_chair_remove(p_viewer uuid, p_association uuid, p_chair uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM eduos_state_association_require_admin(p_viewer, p_association);
  UPDATE state_association_chairs SET removed_at = now() WHERE id = p_chair AND association_id = p_association AND removed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'chair_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM eduos_state_association_log(p_association, 'viewer', p_viewer, 'chair_removed', 'chair=' || p_chair);
END $$;

-- Any active staff member, own entry only.
CREATE FUNCTION eduos_state_association_my_contact(p_viewer uuid, p_association uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE sid uuid;
BEGIN
  SELECT staff_id INTO sid FROM eduos_state_association_member(p_viewer, p_association);
  IF sid IS NULL THEN RAISE EXCEPTION 'association_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN (SELECT jsonb_build_object('showName', show_name, 'showEmail', show_email, 'showPhone', show_phone, 'workEmail', work_email, 'workPhone', work_phone)
    FROM state_association_staff WHERE id = sid);
END $$;

CREATE FUNCTION eduos_state_association_set_my_contact(p_viewer uuid, p_association uuid, p_show_name boolean, p_show_email boolean, p_show_phone boolean,
  p_work_email text, p_work_phone text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE sid uuid;
BEGIN
  SELECT staff_id INTO sid FROM eduos_state_association_member(p_viewer, p_association);
  IF sid IS NULL THEN RAISE EXCEPTION 'association_not_found' USING ERRCODE = 'P0002'; END IF;
  UPDATE state_association_staff SET show_name = p_show_name, show_email = p_show_email, show_phone = p_show_phone,
    work_email = lower(p_work_email), work_phone = p_work_phone WHERE id = sid;
  PERFORM eduos_state_association_log(p_association, 'viewer', p_viewer, 'contact_changed',
    format('name=%s;email=%s;phone=%s', p_show_name, p_show_email, p_show_phone));
END $$;

REVOKE ALL ON FUNCTION eduos_state_association_audit_fixed(), eduos_state_association_log(uuid,text,uuid,text,text), eduos_state_association_district_leader(),
  eduos_state_association_member(uuid,uuid), eduos_state_association_require_admin(uuid,uuid), eduos_state_association_keep_admin(uuid),
  eduos_state_associations_public(), eduos_state_association_page(uuid), eduos_state_associations_district(),
  eduos_state_association_propose(text,text,text,text,text,text[],text,text), eduos_state_association_vouch(uuid),
  eduos_state_association_viewer(uuid), eduos_state_association_accept(uuid,uuid), eduos_state_association_admin(uuid,uuid),
  eduos_state_association_set_page(uuid,uuid,text,text,date,text[]), eduos_state_association_title_add(uuid,uuid,text,text),
  eduos_state_association_title_set(uuid,uuid,uuid,text,text), eduos_state_association_staff_add(uuid,uuid,text,text,uuid),
  eduos_state_association_staff_remove(uuid,uuid,uuid,text), eduos_state_association_chair_add(uuid,uuid,uuid,text,text),
  eduos_state_association_chair_remove(uuid,uuid,uuid), eduos_state_association_my_contact(uuid,uuid),
  eduos_state_association_set_my_contact(uuid,uuid,boolean,boolean,boolean,text,text) FROM PUBLIC;
