-- TEACH-07: prevent overlapping recurring class meetings for a teacher or room.
--
-- course_meetings is the canonical recurring timetable used by the learner day
-- planner. Serialize writes per school before checking overlapping weekdays,
-- effective dates and local-time intervals so concurrent edits cannot double-book.
CREATE FUNCTION eduos_course_meeting_no_collision() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  owner_teacher uuid;
BEGIN
  -- Ending a meeting releases capacity and must never be blocked by another row.
  IF NEW.ended_at IS NOT NULL THEN RETURN NEW; END IF;

  -- A school-scoped transaction lock closes the check-then-insert race between
  -- two teachers (or two school administrators) editing the same timetable.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.school_id::text, 0));

  SELECT teacher_user_id INTO owner_teacher
    FROM courses
   WHERE id = NEW.course_id
     AND district_id = NEW.district_id
     AND school_id = NEW.school_id;

  IF NOT FOUND OR owner_teacher IS NULL THEN
    RAISE EXCEPTION 'course is not at this school' USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM course_meetings other
      JOIN courses other_course
        ON other_course.id = other.course_id
       AND other_course.district_id = other.district_id
       AND other_course.school_id = other.school_id
     WHERE other.district_id = NEW.district_id
       AND other.school_id = NEW.school_id
       AND other.ended_at IS NULL
       AND other.id IS DISTINCT FROM NEW.id
       AND other.weekdays && NEW.weekdays
       AND daterange(other.effective_from, other.effective_until, '[]')
           && daterange(NEW.effective_from, NEW.effective_until, '[]')
       -- PostgreSQL has no built-in time range type. Compare seconds since
       -- local midnight as half-open integer ranges; touching periods are valid.
       AND int4range(extract(epoch FROM other.starts)::integer,
                     extract(epoch FROM other.ends)::integer, '[)')
           && int4range(extract(epoch FROM NEW.starts)::integer,
                        extract(epoch FROM NEW.ends)::integer, '[)')
       AND (
         other_course.teacher_user_id = owner_teacher
         OR (NEW.room_id IS NOT NULL AND other.room_id = NEW.room_id)
       )
  ) THEN
    RAISE EXCEPTION 'teacher or room is already scheduled during this period'
      USING ERRCODE = '23P01', CONSTRAINT = 'course_meetings_no_collision';
  END IF;

  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION eduos_course_meeting_no_collision() FROM PUBLIC;
CREATE TRIGGER course_meetings_no_collision
  BEFORE INSERT OR UPDATE OF school_id, course_id, weekdays, starts, ends, room_id, effective_from, effective_until, ended_at
  ON course_meetings
  FOR EACH ROW EXECUTE FUNCTION eduos_course_meeting_no_collision();
