-- VISIT-01 slice 2: each school's no-entry list. The principal, a vice principal and the school officer keep it.
-- Every visitor's name is compared with it here, inside the database, when the visit is written, so no visit
-- can skip the check and the desk never reads the list. A possible match waits, off the on-site list, until a
-- named person decides. The comparison reads two adults' names and nothing else, and it decides nothing.
-- No reason for an entry is stored: an answer, a notice or an audit row can't leak what isn't kept.

-- What a person was named for: the desk (415), or the safety contact who is warned and decides.
ALTER TABLE school_visitor_staff ADD COLUMN duty text NOT NULL DEFAULT 'desk' CHECK (duty IN ('desk','safety_contact'));
DROP INDEX school_visitor_staff_active;
CREATE UNIQUE INDEX school_visitor_staff_active ON school_visitor_staff (district_id, school_id, user_id, duty) WHERE removed_at IS NULL;

CREATE FUNCTION eduos_visitor_duty(p_school uuid, p_duty text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_ctx_role() = ANY(eduos_visitor_staff_roles()) AND p_school = eduos_ctx_school() AND EXISTS (
    SELECT 1 FROM users u
    JOIN memberships m ON m.user_id = u.id
    JOIN school_visitor_staff v ON v.user_id = u.id AND v.district_id = m.district_id AND v.school_id = m.school_id AND v.duty = p_duty AND v.removed_at IS NULL
    WHERE u.id = eduos_ctx_user() AND u.status = 'active' AND m.district_id = eduos_ctx_district() AND m.school_id = p_school
      AND m.status = 'active' AND m.role = eduos_ctx_role() AND m.role = eduos_ctx_membership_role())
$$;
CREATE OR REPLACE FUNCTION eduos_visitor_desk(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_crew_manager(p_school) OR eduos_visitor_duty(p_school, 'desk')
$$;
-- Who keeps the list: the principal, a vice principal and the school's officer.
CREATE FUNCTION eduos_no_entry_keeper(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_crew_manager(p_school) OR (eduos_ctx_role() = 'sro' AND eduos_ctx_membership_role() = 'sro' AND p_school = eduos_ctx_school() AND EXISTS (
    SELECT 1 FROM users u JOIN memberships m ON m.user_id = u.id
    WHERE u.id = eduos_ctx_user() AND u.status = 'active' AND m.district_id = eduos_ctx_district() AND m.school_id = p_school AND m.status = 'active' AND m.role = 'sro'))
$$;
-- Who decides on a possible match: the keepers and the safety contact the principal named.
CREATE FUNCTION eduos_visit_decider(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_no_entry_keeper(p_school) OR eduos_visitor_duty(p_school, 'safety_contact')
$$;
-- Who the desk's screen warns: ids only.
CREATE FUNCTION eduos_visit_deciders(p_school uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT u.id FROM users u JOIN memberships m ON m.user_id = u.id
   WHERE eduos_visitor_desk(p_school) AND u.status = 'active' AND m.status = 'active' AND m.district_id = eduos_ctx_district() AND m.school_id = p_school
     AND (m.role IN ('principal','vice_principal','sro') OR (m.role = ANY(eduos_visitor_staff_roles()) AND EXISTS (
       SELECT 1 FROM school_visitor_staff v WHERE v.district_id = m.district_id AND v.school_id = p_school AND v.user_id = u.id AND v.duty = 'safety_contact' AND v.removed_at IS NULL)))
$$;

CREATE TABLE school_no_entry_list (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  person_name text NOT NULL CHECK (length(btrim(person_name)) BETWEEN 2 AND 120),
  other_names text[] NOT NULL DEFAULT '{}' CHECK (cardinality(other_names) <= 5 AND array_position(other_names, NULL) IS NULL AND length(array_to_string(other_names, '')) <= 600),
  added_by uuid NOT NULL REFERENCES users(id),
  added_at timestamptz NOT NULL DEFAULT now(),
  removed_by uuid REFERENCES users(id),
  removed_at timestamptz,
  CHECK ((removed_at IS NULL) = (removed_by IS NULL)),
  UNIQUE (district_id, id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
CREATE INDEX school_no_entry_list_school ON school_no_entry_list (district_id, school_id) WHERE removed_at IS NULL;

ALTER TABLE school_visits ADD COLUMN office_check text NOT NULL DEFAULT 'clear' CHECK (office_check IN ('clear','waiting','admitted','refused')),
  ADD COLUMN decided_by uuid REFERENCES users(id), ADD COLUMN decided_at timestamptz,
  ADD CONSTRAINT school_visits_decision CHECK ((office_check IN ('admitted','refused')) = (decided_by IS NOT NULL) AND (decided_by IS NULL) = (decided_at IS NULL)
    AND NOT (office_check = 'refused' AND signed_out_at IS NOT NULL));

-- Which entries a waiting name was close to. Read only through eduos_visit_matches().
CREATE TABLE school_visit_matches (
  district_id uuid NOT NULL REFERENCES districts(id),
  visit_id uuid NOT NULL,
  entry_id uuid NOT NULL,
  PRIMARY KEY (visit_id, entry_id),
  FOREIGN KEY (district_id, visit_id) REFERENCES school_visits(district_id, id) ON DELETE CASCADE,
  FOREIGN KEY (district_id, entry_id) REFERENCES school_no_entry_list(district_id, id) ON DELETE CASCADE
);
CREATE INDEX school_visit_matches_entry ON school_visit_matches (entry_id);

-- These are plpgsql so their plans are kept: comparing a list of 500 people takes about half a second.
-- A name as lower-case words: no accents, punctuation or Jr./III.
CREATE FUNCTION eduos_name_words(p text) RETURNS text[]
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN (SELECT coalesce(array_agg(w ORDER BY n), '{}') FROM unnest(regexp_split_to_array(
      regexp_replace(translate(lower(regexp_replace(normalize(replace(p, 'ß', 'ss'), NFKD), '[\u0300-\u036f''’`.]', '', 'g')), 'øłđı', 'oldi'), '[!-/:-@\[-`{-~[:space:]]+', ' ', 'g'), ' ')) WITH ORDINALITY x(w, n)
    WHERE w <> '' AND w NOT IN ('jr','sr','ii','iii','iv'));
END $$;
-- Letters that are often swapped in a spelling made the same: Phillips and Filips, Meyer and Meier.
CREATE FUNCTION eduos_name_sound(p text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN (SELECT regexp_replace(translate(replace(replace(p, 'ph', 'f'), 'ck', 'k'), 'zy', 'si'), '(.)\1+', '\1', 'g'));
END $$;
-- One letter added, dropped or changed, or two next to each other swapped.
CREATE FUNCTION eduos_name_one_edit(a text, b text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE la int := length(a); lb int := length(b); i int := 0; j int := 0; ra text; rb text;
BEGIN
  IF abs(la - lb) > 1 THEN RETURN false; END IF;
  WHILE i < least(la, lb) AND substr(a, i + 1, 1) = substr(b, i + 1, 1) LOOP i := i + 1; END LOOP;
  WHILE j < least(la, lb) - i AND substr(a, la - j, 1) = substr(b, lb - j, 1) LOOP j := j + 1; END LOOP;
  ra := substr(a, i + 1, la - i - j); rb := substr(b, i + 1, lb - i - j);
  RETURN greatest(length(ra), length(rb)) <= 1 OR (length(ra) = 2 AND ra = reverse(rb));
END $$;
-- shortcut: common English and Spanish short names only; add a line when a school reports a miss.
CREATE FUNCTION eduos_name_nickname(a text, b text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN (SELECT EXISTS (SELECT 1 FROM unnest(ARRAY[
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
    ]) g WHERE string_to_array(g, ' ') @> ARRAY[a, b]));
END $$;
-- Every word of the shorter name has a close word in the longer one, in any order, or the names differ by one
-- letter once the spaces are gone. A single letter counts as an initial only beside another matching word.
CREATE FUNCTION eduos_names_alike(p_a text, p_b text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN (WITH n AS (SELECT eduos_name_words(p_a) AS a, eduos_name_words(p_b) AS b),
         o AS (SELECT CASE WHEN cardinality(a) <= cardinality(b) THEN a ELSE b END AS s, CASE WHEN cardinality(a) <= cardinality(b) THEN b ELSE a END AS l FROM n)
    SELECT cardinality(s) > 0 AND (
      (length(array_to_string(s, '')) >= 6 AND eduos_name_one_edit(eduos_name_sound(array_to_string(s, '')), eduos_name_sound(array_to_string(l, ''))))
      OR NOT EXISTS (SELECT 1 FROM unnest(s) x WHERE NOT EXISTS (SELECT 1 FROM unnest(l) y WHERE x = y OR eduos_name_sound(x) = eduos_name_sound(y)
        OR (least(length(x), length(y)) >= 4 AND eduos_name_one_edit(eduos_name_sound(x), eduos_name_sound(y)))
        OR (cardinality(s) > 1 AND least(length(x), length(y)) = 1 AND left(x, 1) = left(y, 1))
        OR eduos_name_nickname(x, y))))
    FROM o);
END $$;
CREATE FUNCTION eduos_no_entry_matches(p_district uuid, p_school uuid, p_name text) RETURNS SETOF uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT e.id FROM school_no_entry_list e WHERE e.district_id = p_district AND e.school_id = p_school AND e.removed_at IS NULL
    AND EXISTS (SELECT 1 FROM unnest(e.person_name || e.other_names) n WHERE eduos_names_alike(n, p_name))
$$;

-- The check runs as the table owner, because the desk can't read the list. It always sets the outcome itself.
CREATE FUNCTION eduos_visit_name_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_WHEN = 'BEFORE' THEN
    NEW.office_check := CASE WHEN EXISTS (SELECT 1 FROM eduos_no_entry_matches(NEW.district_id, NEW.school_id, NEW.visitor_name)) THEN 'waiting' ELSE 'clear' END;
  ELSIF NEW.office_check = 'waiting' THEN
    INSERT INTO school_visit_matches(district_id, visit_id, entry_id) SELECT NEW.district_id, NEW.id, e FROM eduos_no_entry_matches(NEW.district_id, NEW.school_id, NEW.visitor_name) e;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER school_visits_check BEFORE INSERT ON school_visits FOR EACH ROW EXECUTE FUNCTION eduos_visit_name_check();
CREATE TRIGGER school_visits_matches AFTER INSERT ON school_visits FOR EACH ROW EXECUTE FUNCTION eduos_visit_name_check();

-- For the people who decide: the list names a waiting visitor was close to.
CREATE FUNCTION eduos_visit_matches(p_visit uuid) RETURNS TABLE(person_name text, other_names text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT e.person_name, e.other_names FROM school_visits v JOIN school_visit_matches x ON x.visit_id = v.id JOIN school_no_entry_list e ON e.id = x.entry_id
   WHERE v.id = p_visit AND v.district_id = eduos_ctx_district() AND eduos_visit_decider(v.school_id) ORDER BY e.person_name, e.id
$$;

CREATE FUNCTION eduos_no_entry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.added_by IS DISTINCT FROM eduos_ctx_user() OR NEW.removed_by IS NOT NULL OR EXISTS (
      SELECT 1 FROM unnest(NEW.person_name || NEW.other_names) n WHERE length(array_to_string(eduos_name_words(n), '')) < 2) THEN
      RAISE EXCEPTION 'invalid no-entry list entry' USING ERRCODE = '23514';
    END IF;
    NEW.added_at = now();
  ELSE
    IF OLD.removed_at IS NOT NULL OR NEW.removed_by IS DISTINCT FROM eduos_ctx_user() THEN
      RAISE EXCEPTION 'invalid no-entry list removal' USING ERRCODE = '23514';
    END IF;
    NEW.removed_at = now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER school_no_entry_list_guard BEFORE INSERT OR UPDATE ON school_no_entry_list FOR EACH ROW EXECUTE FUNCTION eduos_no_entry_guard();

-- 415's guard, plus the office's decision: once, on a visitor still waiting, by someone who decides; nobody is
-- let in while visits are paused.
CREATE OR REPLACE FUNCTION eduos_visit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.signed_in_by IS DISTINCT FROM eduos_ctx_user() OR NEW.signed_out_by IS NOT NULL OR NEW.decided_by IS NOT NULL OR NOT eduos_visitor_desk(NEW.school_id) THEN
      RAISE EXCEPTION 'invalid visit' USING ERRCODE = '23514';
    END IF;
    IF eduos_visits_suspended(NEW.school_id) THEN RAISE EXCEPTION 'visits suspended' USING ERRCODE = '23514'; END IF;
    IF NEW.host_user_id IS NOT NULL AND NOT eduos_visitor_staff_member(NEW.school_id, NEW.host_user_id, true) THEN
      RAISE EXCEPTION 'visit host not found' USING ERRCODE = '23514';
    END IF;
    NEW.signed_in_at = now();
    NEW.service_date = eduos_school_today(NEW.school_id);
  ELSIF NEW.office_check IS DISTINCT FROM OLD.office_check THEN
    IF OLD.office_check <> 'waiting' OR NEW.office_check NOT IN ('admitted','refused') OR OLD.signed_out_at IS NOT NULL OR NEW.signed_out_by IS NOT NULL
       OR NEW.decided_by IS DISTINCT FROM eduos_ctx_user() OR NOT eduos_visit_decider(NEW.school_id) OR (NEW.office_check = 'admitted' AND eduos_visits_suspended(NEW.school_id)) THEN
      RAISE EXCEPTION 'invalid visit decision' USING ERRCODE = '23514';
    END IF;
    NEW.decided_at = now();
  ELSE
    IF OLD.signed_out_at IS NOT NULL OR NEW.signed_out_by IS DISTINCT FROM eduos_ctx_user() OR NEW.decided_by IS DISTINCT FROM OLD.decided_by
       OR OLD.office_check = 'refused' OR NOT eduos_visitor_desk(NEW.school_id) THEN
      RAISE EXCEPTION 'invalid sign-out' USING ERRCODE = '23514';
    END IF;
    NEW.signed_out_at = now();
  END IF;
  RETURN NEW;
END $$;

ALTER TABLE school_no_entry_list ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_no_entry_list FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_no_entry_list
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY keeper_only ON school_no_entry_list AS RESTRICTIVE
  USING (eduos_is_table_owner() OR eduos_no_entry_keeper(school_id))
  WITH CHECK (eduos_is_table_owner() OR eduos_no_entry_keeper(school_id));

ALTER TABLE school_visit_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_visit_matches FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_visit_matches
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY owner_only ON school_visit_matches AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());

-- Widens 415's desk_only by one case: whoever decides also reaches the visits that had a possible match, never the rest.
DROP POLICY desk_only ON school_visits;
CREATE POLICY desk_only ON school_visits AS RESTRICTIVE
  USING (eduos_is_table_owner() OR eduos_visitor_desk(school_id) OR (office_check <> 'clear' AND eduos_visit_decider(school_id)))
  WITH CHECK (eduos_is_table_owner() OR eduos_visitor_desk(school_id) OR (office_check <> 'clear' AND eduos_visit_decider(school_id)));

SELECT eduos_close_to_chief_of_staff('school_no_entry_list');
SELECT eduos_close_to_chief_of_staff('school_visit_matches');

-- 415's nightly step, plus: an entry taken off the list is deleted 60 days later.
CREATE OR REPLACE FUNCTION eduos_retention_feature_visits(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := nullif(current_setting('app.district_id', true), '')::uuid; n int; e int;
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'app.district_id is required'; END IF;
  DELETE FROM school_visits v USING schools s
   WHERE v.district_id = d AND s.id = v.school_id AND v.signed_in_at < now() - interval '60 days'
     AND NOT EXISTS (SELECT 1 FROM safety_incidents i WHERE i.district_id = d AND i.school_id = v.school_id AND NOT i.is_drill AND i.confirmed_at IS NOT NULL
       AND v.service_date BETWEEN (i.confirmed_at AT TIME ZONE eduos_zone_or_utc(s.timezone))::date
                              AND (coalesce(i.closed_at, now()) AT TIME ZONE eduos_zone_or_utc(s.timezone))::date);
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM school_no_entry_list WHERE district_id = d AND removed_at < now() - interval '60 days';
  GET DIAGNOSTICS e = ROW_COUNT;
  RETURN jsonb_build_object('school_visits', n, 'school_no_entry_list', e);
END $$;

REVOKE ALL ON FUNCTION eduos_visitor_duty(uuid, text), eduos_no_entry_keeper(uuid), eduos_visit_decider(uuid), eduos_visit_deciders(uuid), eduos_name_words(text), eduos_name_sound(text),
  eduos_name_one_edit(text, text), eduos_name_nickname(text, text), eduos_names_alike(text, text), eduos_no_entry_matches(uuid, uuid, text), eduos_visit_name_check(),
  eduos_visit_matches(uuid), eduos_no_entry_guard() FROM PUBLIC;
