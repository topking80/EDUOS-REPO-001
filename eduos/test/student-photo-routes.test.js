// PHOTO-01: profile photos are display-only. Nothing may compare, match or identify faces.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = f => fs.readFileSync(new URL(f, import.meta.url), "utf8");
const sql = read("../db/280_student_profile_photos.sql");
const routes = read("../src/student-photo-routes.js");
const app = read("../public/app/app.js");

test("no face, embedding or biometric column, function or name", () => {
  const code = [sql, routes].join("\n").split("\n").filter(l => !/^\s*(--|\/\/)/.test(l)).join("\n");
  assert.doesNotMatch(code, /face|embedding|biometric|similarity|recogni[sz]/i);
});

test("migration names no runtime role and grants nothing", () => {
  assert.doesNotMatch(sql.split("\n").filter(l => !l.trim().startsWith("--")).join("\n"), /eduos_app|\bGRANT\b/i);
});

test("both new tables force row level security and the district switch defaults off", () => {
  for (const t of ["district_student_photo_settings", "student_profile_photos"]) {
    assert.match(sql, new RegExp(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`));
    assert.match(sql, new RegExp(`ALTER TABLE ${t} FORCE ROW LEVEL SECURITY`));
  }
  assert.match(sql, /enabled\s+boolean NOT NULL DEFAULT false/);
});

test("rate limiter runs after requireSession on every photo route", () => {
  for (const m of routes.matchAll(/app\.(?:get|put|post)\([^\n]*\)/g)) {
    assert.ok(m[0].indexOf("requireSession") < m[0].indexOf("limiter"), m[0]);
  }
  assert.match(routes, /app\.post\("\/api\/students\/:id\/profile-photo\/decision"[^\n]*requireCsrf/);
  assert.match(routes, /app\.put\("\/api\/student-photos\/settings"[^\n]*requireCsrf/);
  assert.match(routes, /app\.put\("\/api\/student-photos\/restrictions"[^\n]*requireCsrf/);
});

test("web portrait is decorative-safe: initials hidden from assistive tech, photo has a description", () => {
  assert.match(app, /class: "portrait fallback", "aria-hidden": "true"/);
  assert.match(app, /alt: photo\.alt \|\| `Photo of \$\{name\}`/);
});

// Slice 7a (db/407): an adult's own photo.
const adultSql = read("../db/407_user_profile_photos.sql") + read("../db/408_user_photo_pickup_family.sql") + read("../db/409_user_photo_missing_notices.sql");
test("adult photos: display only, no grants, forced RLS, state changes need CSRF", () => {
  const code = [adultSql, routes].join("\n").split("\n").filter(l => !/^\s*(--|\/\/)/.test(l)).join("\n");
  assert.doesNotMatch(code, /face|embedding|biometric|similarity|recogni[sz]/i);
  assert.doesNotMatch(adultSql.split("\n").filter(l => !l.trim().startsWith("--")).join("\n"), /eduos_app|\bGRANT\b/i);
  assert.match(adultSql, /ALTER TABLE user_profile_photos FORCE ROW LEVEL SECURITY/);
  assert.match(routes, /app\.post\("\/api\/users\/:id\/profile-photo\/decision"[^\n]*requireCsrf/);
  assert.match(routes, /app\.post\("\/api\/users\/:id\/profile-photo\/withdraw"[^\n]*requireCsrf/);
});
