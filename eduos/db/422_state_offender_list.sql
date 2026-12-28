-- VISIT-01, the state offender list. A superintendent turns on a state's own public list; the server copies the
-- state's file in once a day (src/offender-lists.js) and keeps only each person's name and birth year. A
-- visitor's name is compared here, like 416's no-entry list: nothing about a visitor is sent anywhere, a close
-- name waits for a person to decide, and the desk is told only to wait. The copy belongs to the state and not to
-- a district, so the runtime role can't read it. It is deleted once no district uses it.

CREATE TABLE state_offender_lists (
  state_code text PRIMARY KEY CHECK (state_code ~ '^[A-Z]{2}$'),
  tried_at timestamptz NOT NULL,
  loaded_at timestamptz,
  entries integer NOT NULL DEFAULT 0 CHECK (entries >= 0),
  problem text CHECK (problem IN ('unreachable','unreadable','shrunk'))
);
CREATE TABLE state_offender_entries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  state_code text NOT NULL REFERENCES state_offender_lists(state_code) ON DELETE CASCADE,
  person_name text NOT NULL CHECK (length(person_name) BETWEEN 2 AND 200),
  birth_year smallint CHECK (birth_year BETWEEN 1880 AND 2100),
  words smallint NOT NULL,
  keys text[] NOT NULL
);
CREATE INDEX state_offender_entries_state ON state_offender_entries (state_code);

CREATE TABLE district_offender_list_settings (
  district_id uuid NOT NULL REFERENCES districts(id),
  state_code text NOT NULL CHECK (state_code ~ '^[A-Z]{2}$'),
  enabled boolean NOT NULL,
  set_by uuid NOT NULL REFERENCES users(id),
  set_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (district_id, state_code)
);
-- What a waiting visitor's name was close to, copied because the state's file is replaced daily. Deleted with the visit.
CREATE TABLE school_visit_state_matches (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  district_id uuid NOT NULL REFERENCES districts(id),
  visit_id uuid NOT NULL,
  state_code text NOT NULL,
  person_name text NOT NULL,
  birth_year smallint,
  FOREIGN KEY (district_id, visit_id) REFERENCES school_visits(district_id, id) ON DELETE CASCADE
);
CREATE INDEX school_visit_state_matches_visit ON school_visit_state_matches (district_id, visit_id);

ALTER TABLE state_offender_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE state_offender_lists FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON state_offender_lists USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
ALTER TABLE state_offender_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE state_offender_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON state_offender_entries USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
ALTER TABLE school_visit_state_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_visit_state_matches FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_visit_state_matches
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY owner_only ON school_visit_state_matches AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
ALTER TABLE district_offender_list_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE district_offender_list_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON district_offender_list_settings
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY superintendent_only ON district_offender_list_settings AS RESTRICTIVE
  USING (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND eduos_ctx_membership_role() = 'superintendent'))
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND eduos_ctx_membership_role() = 'superintendent' AND set_by = eduos_ctx_user()));
SELECT eduos_close_to_chief_of_staff(t) FROM unnest(ARRAY['state_offender_lists','state_offender_entries','school_visit_state_matches','district_offender_list_settings']) t;

-- 416's short names, moved so that one name's can be looked up: its test of two names now reads them from here.
-- shortcut: common English and Spanish short names only; add a line when a school reports a miss.
CREATE FUNCTION eduos_name_nicknames(p text) RETURNS text[]
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN (SELECT coalesce(array_agg(DISTINCT n), '{}') FROM unnest(ARRAY[
      'abigail abby gail','albert al bert alberto beto','alexander alex al xander sandy alejandro ale','alexandra alex sandra sandy lexi alejandra','alfred al fred alfredo','alan allan allen al',
      'andrew andy drew andres','angela angie','anthony tony antonio','barbara barb barbie','benjamin ben benny','bradley brad','brian bryan','catherine katherine kathryn cathy kathy kate katie kat kitty catalina',
      'charles charlie chuck chas carlos','christina christine kristina kristine chris tina kris cristina','christopher chris topher kristopher cristobal','cynthia cindy','daniel dan danny','david dave davey',
      'deborah debra deb debbie','dennis denny','donald don donnie','dorothy dot dottie','douglas doug','edward ed eddie ted ned eduardo','elizabeth elisabeth liz lizzie beth betty eliza libby isabel',
      'emmanuel manuel manny','eugene gene','frances fran','francis frank francisco paco pancho','franklin frank','frederick fred freddy','gabriel gabe','gerald jerry gerry','gregory greg','harold hal harry',
      'henry hank harry enrique','jacob jake','jacqueline jackie','james jim jimmy jamie jaime','janet jan','jeffrey geoffrey jeff geoff','jennifer jen jenny','jessica jess jessie','john johnny jack jon juan',
      'jonathan jon','joseph joe joey jose pepe','joshua josh','judith judy','kenneth ken kenny','kimberly kim','lawrence laurence larry lorenzo','leonard leo len lenny','louis lewis lou luis','margaret maggie meg peggy marge margarita',
      'mark marc marcus marcos','martin marty','matthew matt mateo','michael mike micky mick mickey miguel','michelle shelly','nancy nan','nathaniel nathan nate','nicholas nick nicky nicolas','pamela pam','patricia pat patty tricia trish',
      'patrick pat paddy','peter pete pedro','philip phil felipe','raymond ray ramon','rebecca becky becca','richard rick ricky rich dick ricardo','robert rob bob bobby robbie bert roberto beto','ronald ron ronnie','rudolph rudy rodolfo',
      'russell russ','samantha sam','samuel sam sammy','sharon shari','stephen steven stefan steve esteban','stephanie steph','stuart stewart stu','susan sue susie suzanne','teresa theresa terry tess','terrence terrance terry',
      'theodore ted teddy theo','thomas tom tommy tomas','timothy tim','valerie val','victoria vicky tori','vincent vince vinny vicente','walter walt','william will bill billy willie liam guillermo memo','zachary zach zack'
    ]) g, unnest(string_to_array(g, ' ')) n WHERE string_to_array(g, ' ') @> ARRAY[p]);
END $$;
CREATE OR REPLACE FUNCTION eduos_name_nickname(a text, b text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN b = ANY(eduos_name_nicknames(a));
END $$;

-- A word's sound, its first two letters and its last two: one wrong letter leaves at least one of them the same.
CREATE FUNCTION eduos_name_keys(p text) RETURNS text[]
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s text := eduos_name_sound(p);
BEGIN
  RETURN CASE WHEN length(s) >= 3 THEN ARRAY[s, '^' || left(s, 2), right(s, 2) || '$'] ELSE ARRAY[s] END;
END $$;

-- 416's comparison takes about a millisecond a name, too slow for a whole state. So a cheap test comes first: two
-- of the visitor's words (one, if either name has only one) share a key with the entry. Then 416 decides.
-- shortcut: reads one state's list from start to end; index the keys when a district turns on several states.
CREATE FUNCTION eduos_offender_matches(p_district uuid, p_name text) RETURNS TABLE(state_code text, person_name text, birth_year smallint)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM district_offender_list_settings s WHERE s.district_id = p_district AND s.enabled) THEN RETURN; END IF;
  RETURN QUERY
  WITH w AS MATERIALIZED (
    SELECT eduos_name_keys(x) || ARRAY(SELECT eduos_name_sound(n) FROM unnest(eduos_name_nicknames(x)) n) AS keys FROM unnest(eduos_name_words(p_name)) x WHERE length(x) > 1
  ), near AS MATERIALIZED (
    SELECT e.state_code, e.person_name, e.birth_year FROM district_offender_list_settings s JOIN state_offender_entries e ON e.state_code = s.state_code
     WHERE s.district_id = p_district AND s.enabled AND (SELECT count(*) FROM w WHERE w.keys && e.keys) >= least(2, e.words, (SELECT count(*) FROM w))
  )
  SELECT n.state_code, n.person_name, n.birth_year FROM near n WHERE eduos_names_alike(n.person_name, p_name)
   ORDER BY (eduos_name_words(n.person_name) @> eduos_name_words(p_name)) DESC, n.person_name, n.birth_year LIMIT 20;
END $$;

-- 418's check, plus the state's list.
CREATE OR REPLACE FUNCTION eduos_visit_name_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE today date := eduos_school_today(NEW.school_id);
BEGIN
  IF TG_WHEN = 'BEFORE' THEN
    NEW.office_check := CASE WHEN EXISTS (SELECT 1 FROM eduos_no_entry_matches(NEW.district_id, NEW.school_id, NEW.visitor_name))
      OR EXISTS (SELECT 1 FROM eduos_offender_matches(NEW.district_id, NEW.visitor_name)) THEN 'waiting' ELSE 'clear' END;
    -- Someone with the same name and a current certification counts as current.
    NEW.volunteer_check := CASE WHEN NEW.visitor_type = 'volunteer' THEN (
      SELECT CASE WHEN bool_or(c.expires_on >= today) THEN 'current' WHEN count(*) > 0 THEN 'expired' ELSE 'not_found' END
        FROM volunteer_certifications c JOIN users u ON u.id = c.user_id
       WHERE c.district_id = NEW.district_id AND c.school_id = NEW.school_id AND c.ended_at IS NULL AND eduos_names_alike(u.display_name, NEW.visitor_name)) END;
    NEW.badge_number := NULL;
    IF EXISTS (SELECT 1 FROM school_visitor_settings s WHERE s.district_id = NEW.district_id AND s.school_id = NEW.school_id AND s.badge <> 'none') THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('visitor-badge:' || NEW.school_id, 0)); -- two desks never give out one number
      NEW.badge_number := 1 + coalesce((SELECT max(v.badge_number) FROM school_visits v WHERE v.district_id = NEW.district_id AND v.school_id = NEW.school_id AND v.service_date = today), 0);
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.office_check = 'waiting' THEN
    INSERT INTO school_visit_matches(district_id, visit_id, entry_id) SELECT NEW.district_id, NEW.id, e FROM eduos_no_entry_matches(NEW.district_id, NEW.school_id, NEW.visitor_name) e;
    INSERT INTO school_visit_state_matches(district_id, visit_id, state_code, person_name, birth_year)
      SELECT NEW.district_id, NEW.id, m.state_code, m.person_name, m.birth_year FROM eduos_offender_matches(NEW.district_id, NEW.visitor_name) m;
  END IF;
  IF NEW.volunteer_check = 'expired' THEN
    INSERT INTO school_visit_warnings(district_id, visit_id, kind) VALUES (NEW.district_id, NEW.id, 'volunteer_expired');
  END IF;
  IF eduos_custody_scope(NEW.school_id, 'visitor_desk') AND EXISTS (
    SELECT 1 FROM student_custody_restrictions r JOIN students st ON st.id = r.student_id AND st.school_id = NEW.school_id JOIN users u ON u.id = r.restricted_user_id
     WHERE r.district_id = NEW.district_id AND r.lifted_at IS NULL AND eduos_custody_in_force(r.school_id, r.ends_on) AND eduos_names_alike(u.display_name, NEW.visitor_name)) THEN
    INSERT INTO school_visit_warnings(district_id, visit_id, kind) VALUES (NEW.district_id, NEW.id, 'custody');
  END IF;
  RETURN NEW;
END $$;

-- For the people who decide: the state's entries a waiting visitor was close to.
CREATE FUNCTION eduos_visit_state_matches(p_visit uuid) RETURNS TABLE(state_code text, person_name text, birth_year smallint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT m.state_code, m.person_name, m.birth_year FROM school_visits v JOIN school_visit_state_matches m ON m.district_id = v.district_id AND m.visit_id = v.id
   WHERE v.id = p_visit AND v.district_id = eduos_ctx_district() AND eduos_visit_decider(v.school_id) ORDER BY m.id
$$;
-- Which lists this district uses and how fresh each copy is: for its superintendent and the people who decide.
CREATE FUNCTION eduos_offender_list_status() RETURNS TABLE(state_code text, loaded_at timestamptz, entries integer, problem text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.state_code, l.loaded_at, coalesce(l.entries, 0), l.problem FROM district_offender_list_settings s LEFT JOIN state_offender_lists l ON l.state_code = s.state_code
   WHERE s.district_id = eduos_ctx_district() AND s.enabled
     AND ((eduos_ctx_role() = 'superintendent' AND eduos_ctx_membership_role() = 'superintendent') OR eduos_visit_decider(eduos_ctx_school()))
$$;

-- The server's daily copy, with no session. Deletes a copy nobody uses, then hands each list that is due to one
-- caller: 20 hours after a good copy, an hour after anything else.
CREATE FUNCTION eduos_offender_lists_due() RETURNS SETOF text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM state_offender_lists l WHERE NOT EXISTS (SELECT 1 FROM district_offender_list_settings s JOIN districts d ON d.id = s.district_id AND d.status = 'active' WHERE s.enabled AND s.state_code = l.state_code);
  RETURN QUERY INSERT INTO state_offender_lists AS l (state_code, tried_at)
    SELECT DISTINCT s.state_code, now() FROM district_offender_list_settings s JOIN districts d ON d.id = s.district_id AND d.status = 'active' WHERE s.enabled
    ON CONFLICT (state_code) DO UPDATE SET tried_at = now()
      WHERE l.tried_at < now() - CASE WHEN l.problem IS NULL AND l.loaded_at >= l.tried_at THEN interval '20 hours' ELSE interval '1 hour' END
    RETURNING l.state_code;
END $$;
-- A copy less than half the size of the last is not believed. If the state's list really shrank that much, turn it
-- off, wait for the next check and turn it on again.
CREATE FUNCTION eduos_offender_list_store(p_state text, p_people jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE had int; n int := jsonb_array_length(p_people);
BEGIN
  SELECT l.entries INTO had FROM state_offender_lists l WHERE l.state_code = p_state FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF n = 0 OR n * 2 < had THEN UPDATE state_offender_lists SET problem = 'shrunk' WHERE state_code = p_state; RETURN; END IF;
  DELETE FROM state_offender_entries WHERE state_code = p_state;
  INSERT INTO state_offender_entries(state_code, person_name, birth_year, words, keys)
    SELECT p_state, x.name, x."birthYear", cardinality(x.w), ARRAY(SELECT k FROM unnest(x.w) y, unnest(eduos_name_keys(y)) k WHERE length(y) > 1)
      FROM (SELECT p.name, p."birthYear", eduos_name_words(p.name) AS w FROM jsonb_to_recordset(p_people) AS p(name text, "birthYear" smallint)) x;
  UPDATE state_offender_lists SET loaded_at = now(), entries = n, problem = NULL WHERE state_code = p_state;
END $$;
CREATE FUNCTION eduos_offender_list_failed(p_state text, p_problem text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE state_offender_lists SET problem = p_problem WHERE state_code = p_state
$$;

REVOKE ALL ON FUNCTION eduos_name_nicknames(text), eduos_name_keys(text), eduos_offender_matches(uuid, text), eduos_visit_state_matches(uuid), eduos_offender_list_status(),
  eduos_offender_lists_due(), eduos_offender_list_store(text, jsonb), eduos_offender_list_failed(text, text) FROM PUBLIC;
