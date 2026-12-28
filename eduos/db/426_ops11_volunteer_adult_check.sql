-- OPS-11 (backlog 2.11 part a): the volunteer's checked-adult mark (owner, 27 and
-- 28 December). The coordinator certifying a volunteer marks that they saw photo
-- ID showing the volunteer is an adult. Only that yes is kept: no birth date, age,
-- ID type, ID image or ID number. Certifications made before this column are
-- false, so those volunteers need checking again before a new assignment; their
-- existing assignments keep working.
ALTER TABLE volunteer_certifications ADD COLUMN adult_id_seen boolean NOT NULL DEFAULT false;

-- 259's guard, plus: a new certification needs the mark, and ending one keeps it.
CREATE OR REPLACE FUNCTION eduos_volunteer_certification_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE today date;
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    today := eduos_school_today(NEW.school_id);
    IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = NEW.user_id AND m.district_id = NEW.district_id
                     AND m.school_id = NEW.school_id AND m.role = 'volunteer' AND m.status = 'active') THEN
      RAISE EXCEPTION 'not an active volunteer at this school' USING ERRCODE = '23514';
    END IF;
    IF NEW.expires_on <= today OR NEW.expires_on > today + 1096 THEN
      RAISE EXCEPTION 'the expiry must be in the future, within three years' USING ERRCODE = '23514';
    END IF;
    IF NEW.adult_id_seen IS NOT TRUE THEN
      RAISE EXCEPTION 'a coordinator must see photo ID showing the volunteer is an adult' USING ERRCODE = '23514';
    END IF;
    NEW.certified_by = eduos_ctx_user();
    NEW.certified_at = clock_timestamp();
    NEW.ended_by = NULL; NEW.ended_at = NULL;
  ELSE
    IF OLD.ended_at IS NOT NULL THEN RAISE EXCEPTION 'the certification has ended' USING ERRCODE = '23514'; END IF;
    NEW.adult_id_seen = OLD.adult_id_seen;
    NEW.ended_by = eduos_ctx_user();
    NEW.ended_at = clock_timestamp();
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_volunteer_certification_guard() FROM PUBLIC;

-- 259's guard, plus: a new assignment needs a certification with the mark.
CREATE OR REPLACE FUNCTION eduos_activity_volunteer_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM volunteer_certifications c WHERE c.school_id = NEW.school_id AND c.user_id = NEW.user_id
                     AND c.ended_at IS NULL AND c.expires_on >= eduos_school_today(NEW.school_id) AND c.adult_id_seen) THEN
      RAISE EXCEPTION 'the volunteer has no live certification with a checked photo ID; check their ID and certify them again' USING ERRCODE = '23514';
    END IF;
    NEW.assigned_by = eduos_ctx_user();
    NEW.assigned_at = clock_timestamp();
    NEW.ended_by = NULL; NEW.ended_at = NULL;
  ELSE
    IF OLD.ended_at IS NOT NULL THEN RAISE EXCEPTION 'the assignment has ended' USING ERRCODE = '23514'; END IF;
    NEW.ended_by = eduos_ctx_user();
    NEW.ended_at = clock_timestamp();
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_activity_volunteer_guard() FROM PUBLIC;
