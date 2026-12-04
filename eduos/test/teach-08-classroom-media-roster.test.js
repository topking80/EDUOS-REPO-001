import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const route = fs.readFileSync("src/classroom-media-routes.js", "utf8");
const server = fs.readFileSync("src/server.js", "utf8");
const migration = fs.readFileSync("db/224_classroom_media_asset_participants.sql", "utf8");
const consentMigration = fs.readFileSync("db/225_classroom_media_guardian_consent.sql", "utf8");
const grants = fs.readFileSync("db/runtime_grants.template.sql", "utf8");

test("classroom media candidate roster is server-derived from active course enrollment", () => {
  assert.match(route, /FROM course_enrollments e/);
  assert.match(route, /e\.status='active'/);
  assert.match(route, /e\.district_id=\$2/);
  assert.match(route, /s\.school_id=\$3/);
  assert.match(route, /s\.records_deleted_at IS NULL/);
  assert.match(route, /eduos_can_manage_course\(id\)/);
});

test("asset creation requires explicit bounded participant selection and CSRF", () => {
  assert.match(route, /requireSession, limiter, requireCsrf, requirePermission\("learning", "teach"\), onlyClassroomMediaStaff/);
  assert.match(route, /body\.studentIds\.length > 100/);
  assert.match(route, /new Set\(body\.studentIds\)/);
  assert.match(route, /eduos_classroom_media_asset_create/);
  assert.match(route, /uploadEnabled: false/);
  assert.doesNotMatch(route, /req\.body\.assetId|body\.assetId/);
});

test("database definer binds participants to active enrollments in the managed course", () => {
  assert.match(migration, /SECURITY DEFINER[\s\S]*SET search_path = public, pg_temp/);
  assert.match(migration, /eduos_can_manage_course\(id\)/);
  assert.match(migration, /e\.status = 'active'/);
  assert.match(migration, /s\.school_id = v_course\.school_id/);
  assert.match(migration, /s\.records_deleted_at IS NULL/);
  assert.match(migration, /FOR UPDATE OF e, s/);
  assert.match(migration, /gen_random_uuid\(\)/);
  assert.match(migration, /REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC/);
});

test("runtime role gets only the narrow definer, not classroom table access", () => {
  assert.match(grants, /GRANT EXECUTE ON FUNCTION eduos_classroom_media_asset_create\(uuid, uuid\[\], text, text, text\) TO eduos_app/);
  assert.doesNotMatch(grants, /GRANT [^;]* ON classroom_media_(assets|participants|consents|consent_history) TO eduos_app/);
});

test("guardian consent is session-bound, custody-aware, asset-specific, and not delivery", () => {
  assert.match(route, /requireSession, guardianLimiter, requireCsrf/);
  assert.match(route, /req\.actor\?\.role !== "parent"/);
  assert.match(route, /eduos_classroom_media_consent/);
  assert.match(route, /deliveryEnabled: false/);
  assert.match(consentMigration, /SECURITY DEFINER[\s\S]*SET search_path = public, pg_temp/);
  assert.match(consentMigration, /eduos_family_member_ok\(p_student, eduos_ctx_user\(\)\)/);
  assert.match(consentMigration, /e\.status = 'active'/);
  assert.match(consentMigration, /FOR UPDATE OF cp, s, e, l/);
  assert.match(consentMigration, /guardian_user_id[\s\S]*eduos_ctx_user\(\)/);
  assert.match(consentMigration, /INSERT INTO classroom_media_consent_history/);
  assert.match(consentMigration, /approved_consent_required_for_withdrawal/);
  assert.match(consentMigration, /REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC/);
  assert.match(consentMigration, /CREATE FUNCTION eduos_classroom_media_consent_history_immutable/);
  assert.match(consentMigration, /BEFORE UPDATE OR DELETE ON classroom_media_consent_history/);
  assert.match(consentMigration, /BEFORE TRUNCATE ON classroom_media_consent_history/);
  assert.match(grants, /REVOKE ALL ON classroom_media_assets, classroom_media_participants,[\s\S]*classroom_media_consent_history FROM eduos_app/);
  assert.match(grants, /REVOKE UPDATE, DELETE, TRUNCATE ON classroom_media_consent_history FROM PUBLIC, eduos_app/);
  assert.match(grants, /GRANT EXECUTE ON FUNCTION eduos_classroom_media_consent\(uuid, uuid, text\) TO eduos_app/);
});

test("classroom media routes are registered by the API server", () => {
  assert.match(server, /import \{ registerClassroomMediaRoutes \} from "\.\/classroom-media-routes\.js"/);
  assert.match(server, /registerClassroomMediaRoutes\(app\)/);
});
