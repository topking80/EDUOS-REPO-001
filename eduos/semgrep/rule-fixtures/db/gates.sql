-- Fixtures for semgrep/eduos-gates.yml, checked by `node scripts/check-semgrep-fixtures.mjs`.
-- CI excludes this directory from the normal scan (--exclude=rule-fixtures).

-- ruleid: eduos.sql.disable-row-level-security
ALTER TABLE students DISABLE ROW LEVEL SECURITY;
-- ok: eduos.sql.disable-row-level-security
ALTER TABLE students ENABLE ROW LEVEL SECURITY;

-- ruleid: eduos.sql.force-row-level-security-off
ALTER TABLE students NO FORCE ROW LEVEL SECURITY;
-- ok: eduos.sql.force-row-level-security-off
ALTER TABLE students FORCE ROW LEVEL SECURITY;

-- ruleid: eduos.sql.runtime-bypassrls
ALTER ROLE eduos_app WITH LOGIN BYPASSRLS;
-- ok: eduos.sql.runtime-bypassrls
ALTER ROLE eduos_app WITH LOGIN NOBYPASSRLS;

-- ruleid: eduos.sql.runtime-grant-all
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO eduos_app;
-- ruleid: eduos.sql.runtime-grant-all
GRANT ALL ON students TO eduos_app;
-- ok: eduos.sql.runtime-grant-all
GRANT SELECT, INSERT ON students TO eduos_app;
