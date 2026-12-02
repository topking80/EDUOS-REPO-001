-- Push notifications: the phones a person signed in on, so the notification
-- dispatcher (src/notify-dispatch.js, owner role) can reach them through
-- Apple (APNs) and Google (FCM), directly or through the publisher's relay
-- (src/push-relay.js). A push only ever says "You have a new EduOS
-- notification": the title and body stay in the app.
--
-- One row per person per install (a random id the app keeps private). A push
-- token is live on one install at a time, across every district on this
-- server: a reinstall or a phone handed to someone else supersedes the old
-- row, so nobody gets another person's notices or the same notice twice. The
-- runtime role reaches the table only through the definer functions below, as
-- the signed-in person, for their own installs.

CREATE TABLE push_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  user_id uuid NOT NULL REFERENCES users(id),
  install_id text NOT NULL CHECK (install_id ~ '^[A-Za-z0-9._:-]{16,128}$'),
  app_id text NOT NULL CHECK (app_id ~ '^[A-Za-z0-9._-]{3,120}$'),
  platform text NOT NULL CHECK (platform IN ('ios','android')),
  provider text NOT NULL CHECK (provider IN ('apns','fcm')),
  environment text NOT NULL DEFAULT 'production' CHECK (environment IN ('production','development')),
  token text NOT NULL CHECK (length(token) BETWEEN 16 AND 4096 AND token !~ '\s'),
  active boolean NOT NULL DEFAULT true,
  inactive_reason text CHECK (inactive_reason IN ('signed_out','superseded','provider_unregistered')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (active = (inactive_reason IS NULL)),
  CHECK ((platform = 'ios') = (provider = 'apns'))
);
CREATE UNIQUE INDEX push_devices_install ON push_devices(district_id, user_id, install_id);
CREATE UNIQUE INDEX push_devices_live_token ON push_devices(provider, token) WHERE active;
CREATE INDEX push_devices_recipient ON push_devices(district_id, user_id) WHERE active;

ALTER TABLE push_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_devices FORCE ROW LEVEL SECURITY;
-- The runtime role has no table privileges; definers and the dispatcher use these as defence in depth.
CREATE POLICY tenant_isolation ON push_devices
  USING (eduos_is_table_owner() OR (district_id = eduos_ctx_district() AND user_id = eduos_ctx_user()))
  WITH CHECK (eduos_is_table_owner() OR (district_id = eduos_ctx_district() AND user_id = eduos_ctx_user()));
CREATE POLICY district_only ON push_devices AS RESTRICTIVE FOR ALL
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());

-- Register (or refresh) this install for the signed-in person, superseding the
-- token anywhere else it was live. Returns the row id.
CREATE FUNCTION eduos_push_register(p_install text, p_app text, p_platform text, p_environment text, p_token text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE me uuid := eduos_ctx_user(); dist uuid := eduos_ctx_district(); prov text; out_id uuid;
BEGIN
  IF me IS NULL OR dist IS NULL THEN RAISE EXCEPTION 'session_required' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM users u JOIN memberships m ON m.user_id = u.id
                  WHERE u.id = me AND u.status = 'active' AND m.district_id = dist AND m.status = 'active') THEN
    RAISE EXCEPTION 'not_a_member' USING ERRCODE = '42501';
  END IF;
  prov := CASE p_platform WHEN 'ios' THEN 'apns' WHEN 'android' THEN 'fcm' END;
  -- The token is someone else's install's now: that row stops.
  UPDATE push_devices SET active = false, inactive_reason = 'superseded', updated_at = now()
   WHERE provider = prov AND token = p_token AND active
     AND NOT (district_id = dist AND user_id = me AND install_id = p_install);
  INSERT INTO push_devices(district_id, user_id, install_id, app_id, platform, provider, environment, token)
  VALUES (dist, me, p_install, p_app, p_platform, prov, coalesce(p_environment, 'production'), p_token)
  ON CONFLICT (district_id, user_id, install_id) DO UPDATE
     SET app_id = EXCLUDED.app_id, platform = EXCLUDED.platform, provider = EXCLUDED.provider, environment = EXCLUDED.environment,
         token = EXCLUDED.token, active = true, inactive_reason = NULL, updated_at = now()
  RETURNING id INTO out_id;
  RETURN out_id;
END $$;
REVOKE ALL ON FUNCTION eduos_push_register(text,text,text,text,text) FROM PUBLIC;

-- Signing out on this install: its pushes stop for the signed-in person in every
-- district (they may have registered in one district and switched to another).
-- Needs a district session, like registering; no membership check, because
-- turning off one's own phone is always allowed. True if there was one.
CREATE FUNCTION eduos_push_unregister(p_install text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH x AS (UPDATE push_devices SET active = false, inactive_reason = 'signed_out', updated_at = now()
              WHERE eduos_ctx_district() IS NOT NULL AND user_id = eduos_ctx_user() AND install_id = p_install AND active RETURNING 1)
  SELECT count(*) > 0 FROM x
$$;
REVOKE ALL ON FUNCTION eduos_push_unregister(text) FROM PUBLIC;

-- The signed-in person's own installs (never a token).
CREATE FUNCTION eduos_push_my_devices() RETURNS TABLE(install_id text, platform text, active boolean, inactive_reason text, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT install_id, platform, active, inactive_reason, updated_at FROM push_devices
   WHERE district_id = eduos_ctx_district() AND user_id = eduos_ctx_user() ORDER BY updated_at DESC
$$;
REVOKE ALL ON FUNCTION eduos_push_my_devices() FROM PUBLIC;

DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('push_devices');
  END IF;
END $$;
