import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const route = fs.readFileSync("src/classroom-media-routes.js", "utf8");
const server = fs.readFileSync("src/server.js", "utf8");

test("classroom media candidate roster is server-derived from active course enrollment", () => {
  assert.match(route, /FROM course_enrollments e/);
  assert.match(route, /e\.status='active'/);
  assert.match(route, /e\.district_id=\$2/);
  assert.match(route, /s\.school_id=\$3/);
  assert.match(route, /s\.records_deleted_at IS NULL/);
  assert.match(route, /eduos_can_manage_course\(id\)/);
  assert.doesNotMatch(route, /req\.body|studentIds|participantIds/);
});

test("roster route is limited to teacher and principal and rate-limits after session", () => {
  assert.match(route, /new Set\(\["teacher", "principal"\]\)/);
  assert.match(route, /requireSession, limiter, requirePermission\("learning", "read"\), onlyClassroomMediaStaff/);
  assert.match(route, /Cache-Control", "no-store"/);
  assert.match(route, /audit\(client, req, "read", "classroom_media_roster"/);
});

test("classroom media routes are registered by the API server", () => {
  assert.match(server, /import \{ registerClassroomMediaRoutes \} from "\.\/classroom-media-routes\.js"/);
  assert.match(server, /registerClassroomMediaRoutes\(app\)/);
});
