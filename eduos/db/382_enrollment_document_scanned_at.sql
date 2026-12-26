-- SEC: scan older enrollment documents before they open (owner's decision,
-- 22 December 2026, "Scan before opening").
-- Enrollment documents (db/062) were stored without a malware scan until
-- uploads went through ClamAV (src/enrollment-routes.js). scanned_at records
-- when a document passed ClamAV: every new upload sets it after a clean scan,
-- and a document without it is scanned before it is served, then marked.
-- Existing rows keep NULL (never scanned); nothing is backfilled, moved or
-- deleted here. Forced RLS and the db/062 policies are unchanged; the runtime
-- role's UPDATE column grant gains scanned_at in runtime_grants.template.sql.

ALTER TABLE enrollment_documents ADD COLUMN scanned_at timestamptz;
