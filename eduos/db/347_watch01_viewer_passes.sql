-- WATCH-01 slice 3 (db/344): a viewer buys a stream pass. A viewer has no
-- district account, but every order, payment, receipt, audit event and EDAL
-- entry names a users row. So each viewer who buys gets one buyer row in
-- users that can never sign in (its issuer is no identity provider) and can
-- never join a district, family or private school. The purchase then runs
-- the existing checkout in the event district's context as that buyer with
-- the role 'viewer': the existing "own orders only" policies scope the
-- viewer to their own orders, payments and receipts, and the existing
-- order, refund and money-split rules apply unchanged. A viewer may buy only
-- one stream pass or season stream pass at a time (a restrictive policy),
-- and only for a stream that is public in a district that allows it (the
-- place definer below, which the API asks first).

ALTER TABLE viewer_accounts ADD COLUMN buyer_user_id uuid UNIQUE REFERENCES users(id);

-- The viewer's buyer row, made on first use. Returns NULL for a disabled or unknown viewer.
CREATE FUNCTION eduos_viewer_buyer_user(p_viewer uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v viewer_accounts; u uuid;
BEGIN
  SELECT * INTO v FROM viewer_accounts WHERE id = p_viewer AND status = 'active' FOR UPDATE;
  IF v.id IS NULL THEN RETURN NULL; END IF;
  IF v.buyer_user_id IS NOT NULL THEN RETURN v.buyer_user_id; END IF;
  INSERT INTO users(oidc_issuer, oidc_subject, display_name, email) VALUES ('urn:eduos:viewer', v.id::text, v.display_name, v.email) RETURNING id INTO u;
  UPDATE viewer_accounts SET buyer_user_id = u WHERE id = v.id;
  RETURN u;
END $$;

-- A buyer row never joins a district, a homeschool family or a private school.
CREATE FUNCTION eduos_viewer_buyer_no_membership() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- Runs as the caller, who can read users (and not viewer_accounts): the issuer marks a buyer row.
  IF EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND oidc_issuer = 'urn:eduos:viewer') THEN
    RAISE EXCEPTION 'a viewer account cannot join a district, family or school' USING ERRCODE = 'check_violation', CONSTRAINT = 'viewer_buyer_no_membership';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER district_users_viewer_buyer_refused BEFORE INSERT OR UPDATE OF user_id ON district_users FOR EACH ROW EXECUTE FUNCTION eduos_viewer_buyer_no_membership();
CREATE TRIGGER family_memberships_viewer_buyer_refused BEFORE INSERT OR UPDATE OF user_id ON family_memberships FOR EACH ROW EXECUTE FUNCTION eduos_viewer_buyer_no_membership();
CREATE TRIGGER private_school_memberships_viewer_buyer_refused BEFORE INSERT OR UPDATE OF user_id ON private_school_memberships FOR EACH ROW EXECUTE FUNCTION eduos_viewer_buyer_no_membership();

-- A viewer buys one stream pass or season stream pass per order, nothing else.
CREATE POLICY viewer_stream_passes_only ON event_ticket_orders AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR eduos_ctx_role() <> 'viewer'
              OR (quantity = 1 AND EXISTS (SELECT 1 FROM event_ticket_types t WHERE t.id = ticket_type_id AND t.pass_kind IN ('stream_pass','season_stream_pass'))));

-- The viewer pays for their own pass (as parents do) and appends its settlement.
DROP POLICY scope_insert ON commerce_payments;
CREATE POLICY scope_insert ON commerce_payments AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (payer_user_id = eduos_ctx_user() AND (
       (purpose = 'event_tickets' AND eduos_ctx_role() IN ('parent','viewer'))
    OR (purpose = 'marketplace_license' AND eduos_ctx_role() = 'superintendent'))));
DROP POLICY scope_insert ON edal_entries;
CREATE POLICY scope_insert ON edal_entries AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (recorded_by = eduos_ctx_user() AND (
       (kind = 'final_grade' AND eduos_learning_staff(school_id, subject_student_id))
    OR (kind IN ('credential','credential_revoked') AND eduos_is_school_lead(school_id))
    OR (kind = 'mastery_milestone' AND (eduos_learning_staff(school_id, subject_student_id) OR (eduos_ctx_role() = 'pupil' AND eduos_is_linked_student(subject_student_id))))
    OR (kind = 'commerce_settlement' AND subject_student_id IS NULL AND eduos_ctx_role() IN ('parent','superintendent','viewer'))
    OR (kind = 'commerce_refund' AND subject_student_id IS NULL
        AND (eduos_ctx_role() = 'superintendent' OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school()))))));

-- Where each of a viewer's orders lives, so the viewer can find it again across districts.
CREATE TABLE viewer_pass_orders (
  order_id uuid PRIMARY KEY REFERENCES event_ticket_orders(id),
  viewer_id uuid NOT NULL REFERENCES viewer_accounts(id),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL REFERENCES schools(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX viewer_pass_orders_viewer ON viewer_pass_orders(viewer_id, created_at DESC);
ALTER TABLE viewer_pass_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE viewer_pass_orders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON viewer_pass_orders
  USING (eduos_is_table_owner() OR viewer_id = eduos_ctx_viewer())
  WITH CHECK (eduos_is_table_owner() OR (viewer_id = eduos_ctx_viewer() AND eduos_ctx_role() = 'viewer'
              AND district_id = nullif(current_setting('app.district_id', true), '')::uuid));
SELECT eduos_close_to_chief_of_staff('viewer_pass_orders');

CREATE FUNCTION eduos_viewer_pass_orders(p_viewer uuid)
RETURNS TABLE(order_id uuid, district_id uuid, school_id uuid, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT o.order_id, o.district_id, o.school_id, o.created_at FROM viewer_pass_orders o
   WHERE o.viewer_id = p_viewer ORDER BY o.created_at DESC LIMIT 200
$$;

-- Where a viewer can buy this pass: its district, school and event, when the pass is on sale and priced,
-- and its event's (or, for a season pass, its season's) latest stream is public, not over, in a district
-- that allows public streams. Read one district at a time, as the catalog does (db/340).
CREATE FUNCTION eduos_viewer_pass_place(p_viewer uuid, p_type uuid)
RETURNS TABLE(district_id uuid, school_id uuid, event_id uuid, pass_kind text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid; prev_district text := current_setting('app.district_id', true); prev_role text := current_setting('app.role', true);
        prev_school text := current_setting('app.school_id', true);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM viewer_accounts WHERE id = p_viewer AND status = 'active') THEN RETURN; END IF;
  FOR d IN SELECT id FROM districts WHERE status = 'active' ORDER BY id LOOP
    PERFORM set_config('app.district_id', d::text, true), set_config('app.role', 'superintendent', true), set_config('app.school_id', '', true);
    CONTINUE WHEN NOT coalesce((SELECT public_streams_allowed FROM district_stream_settings WHERE district_stream_settings.district_id = d), false);
    RETURN QUERY
      WITH latest AS (
        SELECT DISTINCT ON (x.event_id) x.* FROM event_streams x WHERE x.district_id = d ORDER BY x.event_id, x.created_at DESC, x.id DESC
      ), open_public AS (
        SELECT l.* FROM latest l
          JOIN school_events e ON e.id = l.event_id AND e.district_id = d AND e.status = 'published'
          JOIN schools sc ON sc.id = e.school_id AND sc.district_id = d AND sc.status = 'active'
         WHERE l.audience = 'public' AND l.status NOT IN ('ended','cancelled') AND l.ends_at > now()
      )
      SELECT t.district_id, t.school_id, t.event_id, t.pass_kind
        FROM event_ticket_types t
        JOIN school_events te ON te.id = t.event_id AND te.district_id = d AND te.status = 'published'
       WHERE t.id = p_type AND t.district_id = d AND t.sales_open AND t.price_cents > 0
         AND ((t.pass_kind = 'stream_pass' AND EXISTS (SELECT 1 FROM open_public s WHERE s.event_id = t.event_id))
           OR (t.pass_kind = 'season_stream_pass' AND EXISTS (SELECT 1 FROM open_public s WHERE s.stream_season_id = t.stream_season_id)));
    EXIT WHEN FOUND;
  END LOOP;
  PERFORM set_config('app.district_id', coalesce(prev_district, ''), true), set_config('app.role', coalesce(prev_role, ''), true),
          set_config('app.school_id', coalesce(prev_school, ''), true);
END $$;

-- The catalog now names each pass's ticket type, so a viewer can buy it.
CREATE OR REPLACE FUNCTION eduos_viewer_event_catalog_rows()
RETURNS TABLE(event_id uuid, title text, event_kind text, school_name text, starts_at timestamptz, ends_at timestamptz,
              stream_status text, access_mode text, passes jsonb)
LANGUAGE plpgsql VOLATILE SET search_path = public, pg_temp AS $$
DECLARE d uuid; prev_district text := current_setting('app.district_id', true); prev_role text := current_setting('app.role', true);
        prev_school text := current_setting('app.school_id', true);
BEGIN
  FOR d IN SELECT id FROM districts WHERE status = 'active' ORDER BY id LOOP
    PERFORM set_config('app.district_id', d::text, true), set_config('app.role', 'superintendent', true), set_config('app.school_id', '', true);
    CONTINUE WHEN NOT coalesce((SELECT public_streams_allowed FROM district_stream_settings WHERE district_id = d), false);
    RETURN QUERY
      WITH latest AS (
        SELECT DISTINCT ON (x.event_id) x.* FROM event_streams x WHERE x.district_id = d ORDER BY x.event_id, x.created_at DESC, x.id DESC
      )
      SELECT e.id, e.title, e.event_kind, sc.name, s.starts_at, s.ends_at, s.status, s.access_mode,
             coalesce((SELECT jsonb_agg(jsonb_build_object('ticketTypeId', tt.id, 'kind', tt.pass_kind, 'priceCents', tt.price_cents, 'currency', tt.currency) ORDER BY tt.pass_kind, tt.price_cents, tt.id)
                         FROM event_ticket_types tt
                         JOIN school_events te ON te.id = tt.event_id AND te.district_id = d AND te.status = 'published'
                        WHERE tt.district_id = d AND tt.sales_open AND tt.price_cents > 0
                          AND ((tt.event_id = e.id AND tt.pass_kind = 'stream_pass')
                            OR (s.stream_season_id IS NOT NULL AND tt.pass_kind = 'season_stream_pass' AND tt.stream_season_id = s.stream_season_id))), '[]'::jsonb)
        FROM latest s
        JOIN school_events e ON e.id = s.event_id AND e.district_id = d AND e.status = 'published'
        JOIN schools sc ON sc.id = e.school_id AND sc.district_id = d AND sc.status = 'active'
       WHERE s.audience = 'public' AND s.status NOT IN ('ended','cancelled') AND s.ends_at > now()
       ORDER BY s.starts_at LIMIT 200;
  END LOOP;
  PERFORM set_config('app.district_id', coalesce(prev_district, ''), true), set_config('app.role', coalesce(prev_role, ''), true),
          set_config('app.school_id', coalesce(prev_school, ''), true);
END $$;

REVOKE ALL ON FUNCTION eduos_viewer_buyer_user(uuid), eduos_viewer_buyer_no_membership(), eduos_viewer_pass_orders(uuid),
  eduos_viewer_pass_place(uuid, uuid), eduos_viewer_event_catalog_rows() FROM PUBLIC;
