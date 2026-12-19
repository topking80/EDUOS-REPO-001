-- DIST-LINKS slice 1: the district's and each school's own official web pages
-- (home page, calendar, athletics, board meetings, enrollment, report card),
-- linked inside EduOS. Staff type each address; nothing is guessed or filled in
-- by code, and only https addresses are kept.
--
--   * Everyone in the district reads them: they are the district's public pages.
--   * The superintendent sets the district's links and any school's.
--   * A principal (and so a vice principal) sets their own school's links only.
--   * One live link per kind for the district and for each school ("other" may
--     repeat). Replacing a link retires the old one; nothing is deleted.
CREATE TABLE district_page_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid,
  kind text NOT NULL CHECK (kind IN ('home','calendar','athletics','board','enrollment','report_card','other')),
  title text CHECK (title IS NULL OR length(btrim(title)) BETWEEN 1 AND 120),
  url text NOT NULL CHECK (url ~ '^https://[^[:space:]]+$' AND length(url) <= 500),
  added_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz,
  retired_by uuid REFERENCES users(id),
  CHECK (kind <> 'other' OR title IS NOT NULL),
  CHECK ((retired_at IS NULL) = (retired_by IS NULL)),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  UNIQUE (district_id, id)
);
CREATE UNIQUE INDEX district_page_links_one_per_kind ON district_page_links(district_id, coalesce(school_id, '00000000-0000-0000-0000-000000000000'::uuid), kind)
  WHERE retired_at IS NULL AND kind <> 'other';
CREATE INDEX district_page_links_live ON district_page_links(district_id, school_id) WHERE retired_at IS NULL;

ALTER TABLE district_page_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE district_page_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON district_page_links
  USING (district_id = nullif(current_setting('app.district_id', true), '')::uuid)
  WITH CHECK (district_id = nullif(current_setting('app.district_id', true), '')::uuid);
CREATE POLICY lead_insert ON district_page_links AS RESTRICTIVE FOR INSERT WITH CHECK (eduos_is_table_owner() OR (added_by = eduos_ctx_user() AND retired_at IS NULL AND (
  eduos_ctx_role() = 'superintendent' OR (eduos_ctx_role() = 'principal' AND school_id IS NOT NULL AND school_id = eduos_ctx_school()))));
CREATE POLICY lead_update ON district_page_links AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent' OR (eduos_ctx_role() = 'principal' AND school_id IS NOT NULL AND school_id = eduos_ctx_school()))
  WITH CHECK (eduos_is_table_owner() OR (retired_by = eduos_ctx_user() AND (
    eduos_ctx_role() = 'superintendent' OR (eduos_ctx_role() = 'principal' AND school_id IS NOT NULL AND school_id = eduos_ctx_school()))));
SELECT eduos_close_to_chief_of_staff('district_page_links');
