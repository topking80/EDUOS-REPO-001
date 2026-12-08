-- HSP-04 slice 1: parent-managed outside sites and a syllabus (docs/ENG-04-HOMESCHOOL-RESOURCES-SYLLABUS.md).
--   family_resources       a link to an outside site the parent chose for one learner (https only; no login is stored)
--   family_syllabus_items  planned work in a course, in order; graded later by linking a family_work row
-- Same authority rules as the other learning records (db/161): anyone with authority over the
-- learner reads; the owner or an educational co-educator writes. Items and links are
-- archived, never deleted. A graded item points at its family_work row; voiding that work
-- (db/161) returns the item to planned in the API, which reads the link through the work.

CREATE TABLE family_resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL,
  learner_id uuid NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  url text NOT NULL CHECK (length(url) <= 2000 AND url ~ '^https://[^/@\s]+(/\S*)?$'),
  provider text CHECK (provider IS NULL OR length(btrim(provider)) BETWEEN 2 AND 120),
  notes text CHECK (notes IS NULL OR length(notes) <= 1000),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_by uuid REFERENCES users(id),
  archived_at timestamptz,
  FOREIGN KEY (family_id, learner_id) REFERENCES family_learners(family_id, id),
  CHECK ((archived_at IS NULL) = (archived_by IS NULL)),
  UNIQUE (family_id, id)
);
CREATE INDEX family_resources_learner ON family_resources(family_id, learner_id);

CREATE TABLE family_syllabus_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL,
  learner_id uuid NOT NULL,
  course_id uuid NOT NULL,
  resource_id uuid,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 1000),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  kind text NOT NULL DEFAULT 'assignment' CHECK (kind IN ('assignment','project','test','reading','activity','certificate')),
  due_on date,
  points numeric(7,2) CHECK (points IS NULL OR points > 0),
  notes text CHECK (notes IS NULL OR length(notes) <= 2000),
  work_id uuid REFERENCES family_work(id),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_by uuid REFERENCES users(id),
  archived_at timestamptz,
  FOREIGN KEY (family_id, learner_id) REFERENCES family_learners(family_id, id),
  FOREIGN KEY (family_id, course_id) REFERENCES family_courses(family_id, id),
  FOREIGN KEY (family_id, resource_id) REFERENCES family_resources(family_id, id),
  CHECK ((archived_at IS NULL) = (archived_by IS NULL)),
  UNIQUE (family_id, id)
);
-- Position uniqueness is a database invariant; the advisory lock in the route avoids routine conflicts,
-- while this index also protects direct SQL and any future writer.
CREATE UNIQUE INDEX family_syllabus_course_position ON family_syllabus_items(family_id, course_id, position);
-- One live grade per work row.
CREATE UNIQUE INDEX family_syllabus_work ON family_syllabus_items(work_id) WHERE work_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['family_resources','family_syllabus_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY family_isolation ON %I
      USING (eduos_is_table_owner() OR family_id = eduos_ctx_family())
      WITH CHECK (eduos_is_table_owner() OR family_id = eduos_ctx_family())$p$, t);
    EXECUTE format($p$CREATE POLICY learner_read ON %I AS RESTRICTIVE FOR SELECT
      USING (CASE WHEN eduos_is_table_owner() THEN true ELSE eduos_family_authority(learner_id) IS NOT NULL END)$p$, t);
    EXECUTE format($p$CREATE POLICY learner_write ON %I AS RESTRICTIVE FOR INSERT
      WITH CHECK (CASE WHEN eduos_is_table_owner() THEN true ELSE eduos_family_can_teach(learner_id) END)$p$, t);
    EXECUTE format($p$CREATE POLICY learner_update ON %I AS RESTRICTIVE FOR UPDATE
      USING (CASE WHEN eduos_is_table_owner() THEN true ELSE eduos_family_can_teach(learner_id) END)$p$, t);
  END LOOP;
END $$;

-- A district chief of staff or volunteer has no part in a family's records.
SELECT eduos_close_to_chief_of_staff('family_resources');
SELECT eduos_close_to_chief_of_staff('family_syllabus_items');
