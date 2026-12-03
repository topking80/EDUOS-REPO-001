import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const migration = fs.readFileSync("db/223_classroom_media_foundation.sql", "utf8");

test("TEACH-08 classroom media foundation is separate from activity media", () => {
  assert.match(migration, /CREATE TABLE classroom_media_assets/);
  assert.match(migration, /REFERENCES courses\(district_id, school_id, id\)/);
  assert.doesNotMatch(migration, /REFERENCES activity_media_assets/);
  assert.match(migration, /media_kind text NOT NULL DEFAULT 'image' CHECK \(media_kind = 'image'\)/);
});

test("depicted learners are constrained to the course enrollment relation", () => {
  assert.match(migration, /CREATE TABLE classroom_media_participants/);
  assert.match(migration, /REFERENCES course_enrollments\(course_id, student_id\)/);
  assert.match(migration, /UNIQUE \(district_id, school_id, asset_id, student_id\)/);
});

test("guardian consent is bound to each asset, learner, guardian and audience", () => {
  assert.match(migration, /CREATE TABLE classroom_media_consents/);
  assert.match(migration, /guardian_user_id uuid NOT NULL REFERENCES users\(id\)/);
  assert.match(migration, /audience text NOT NULL CHECK \(audience IN \('teacher_only', 'course_students'\)\)/);
  assert.match(migration, /UNIQUE \(district_id, school_id, asset_id, student_id, guardian_user_id, audience\)/);
  assert.match(migration, /CREATE TABLE classroom_media_consent_history/);
  assert.match(migration, /decision text NOT NULL CHECK \(decision IN \('approved', 'denied', 'withdrawn'\)\)/);
});

test("private registry binding requires the same asset UUID and image-only classroom media", () => {
  assert.match(migration, /ADD COLUMN classroom_media_asset_id uuid/);
  assert.match(migration, /classroom_media_asset_id = asset_id/);
  assert.match(migration, /classroom_media_asset_id IS NULL OR media_kind = 'image'/);
});

test("classroom media tables are forced-RLS and owner-only until service grants exist", () => {
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /FORCE ROW LEVEL SECURITY/);
  assert.match(migration, /AS RESTRICTIVE USING \(eduos_is_table_owner\(\)\)/);
  assert.match(migration, /eduos_close_to_chief_of_staff/);
  assert.doesNotMatch(migration, /\bGRANT\b/i);
  assert.doesNotMatch(migration, /\beduos_app\b/i);
});
