// SEC-02 (docs/RUFLO-BUGHUNTER-CAPABILITY-AUDIT.md §5.1): every table that
// holds a student's records must limit reads to that student's own people,
// not just to the district or school. Fails CI when a new table, or a changed
// policy, leaves student rows readable district- or school-wide by the runtime
// role, unless the table is on the reviewed list below with a reason.
//
// A table passes when the runtime role can't read it, or when no permissive
// read policy is "broad" (checks only district, school, role or table owner),
// or when a restrictive read policy that isn't broad narrows it.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, run, baseEnv, createDatabase } from "./harness.js";
import { isBroad, isOwnerOnly, isDistrictPinned } from "./rls-coverage-rules.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

// Reviewed exceptions. Each needs a reason; SEC-01 removes the "pending" ones.
// An entry that starts passing must be removed (the test says so).
export const REVIEWED = {
  eden_consent_exceptions: "Leaders only: a restrictive policy limits reads to the EDEN agent, the superintendent and the student's own school principal (records-transfer consent exceptions); no pupil, parent or teacher access",
};

// Tables a chief of staff may reach (db/186); every other table with row security is closed to the role.
export const COS_OPEN = {
  cos_followups: "the role's own follow-up tracker, under its own policies",
  districts: "district name for the app and overview",
  schools: "school names for the overview and follow-ups",
  branding_profiles: "the app's look",
  user_preferences: "the role's own display settings",
  notification_outbox: "the role's own notifications (per-user policy)",
  users: "staff accounts only, via chief_of_staff_staff_only",
  memberships: "staff memberships only, via chief_of_staff_staff_only",
  district_users: "staff only, via chief_of_staff_staff_only",
  audit_events: "it writes its own audit rows and can't read the log (chief_of_staff_writes_only)",
};

// OPS-11 slice 5a (db/259): the volunteer is closed by default like the chief of staff.
export const VOLUNTEER_OPEN = {
  districts: "district name for the app",
  schools: "school names for the app",
  branding_profiles: "the app's look",
  user_preferences: "the role's own display settings",
  notification_outbox: "the role's own notifications (per-user policy)",
  users: "its own account only, via volunteer_own_only",
  memberships: "its own memberships only, via volunteer_own_only",
  district_users: "its own row only, via volunteer_own_only",
  audit_events: "it writes its own audit rows and can't read the log (volunteer_writes_only)",
  volunteer_certifications: "its own certification, under its own policies",
  activity_volunteers: "its own assignments, under its own policies",
};

// ATH-14 part C step A (db/347): the athletic trainer is closed by default like the volunteer.
export const ATHLETIC_TRAINER_OPEN = {
  districts: "district name for the app",
  schools: "school names for the app",
  branding_profiles: "the app's look",
  user_preferences: "the role's own display settings",
  notification_outbox: "the role's own notifications (per-user policy)",
  users: "its own account only, via athletic_trainer_own_only",
  memberships: "its own memberships only, via athletic_trainer_own_only",
  district_users: "its own row only, via athletic_trainer_own_only",
  audit_events: "it writes its own audit rows and can't read the log (athletic_trainer_writes_only)",
};

// B6: district tables (a district_id column) that don't enable and force row security. Reviewed; each needs a reason.
export const NOT_FORCED = {
  sessions: "row security off: looked up by its unguessable token before any district is known (src/auth.js)",
  native_login_handoffs: "row security off: single-use, 60-second native sign-in handoff, redeemed before any district is known",
  commerce_payments: "db/078: not forced so the owner-run webhook definers work without a tenant; row security still binds the runtime role",
  commerce_provider_accounts: "db/078: not forced so the owner-run webhook definers work without a tenant; row security still binds the runtime role",
  commerce_webhook_endpoints: "db/078: not forced so the owner-run webhook definers work without a tenant; row security still binds the runtime role",
  commerce_webhook_events: "db/078: not forced so the owner-run webhook definers work without a tenant; row security still binds the runtime role",
  memberships: "db/186: row security enabled, not forced, only to narrow the chief of staff; the district is checked by the API",
  district_users: "db/186: row security enabled, not forced, only to narrow the chief of staff; the district is checked by the API",
  users: "db/186: row security enabled, not forced, only to narrow the chief of staff; the district is checked by the API",
  districts: "row security off: a district's name, status and theme settings, read before sign-in; the runtime role can't write it",
  oidc_pending_logins: "row security off: one-time OIDC login state, looked up by its unguessable state before any district is known",
  device_sign_in_requests: "row security off: short-lived device sign-in, looked up by its code's hash before any district is known (db/150)",
  schema_migrations: "row security off: the names of applied migrations; the runtime role can't write it",
};

// B6: district tables with row security whose reads the database doesn't pin to the caller's district.
export const NOT_PINNED = {
  memberships: "db/186 as_before USING (true): the API checks the district (users, memberships and district_users have always been API-scoped)",
  district_users: "db/186 as_before USING (true): the API checks the district (users, memberships and district_users have always been API-scoped)",
};

// These policies shut out or narrow one role each (db/186, db/259, db/347); they narrow nothing for the others.
const CLOSED_TO_ONE_ROLE = new Set(["no_chief_of_staff", "no_volunteer", "no_athletic_trainer", "chief_of_staff_staff_only", "volunteer_own_only", "athletic_trainer_own_only"]);

// B6: tables without a district_id whose rows every session may read.
export const OPEN_WITHOUT_DISTRICT = {
  users: "db/186 as_before USING (true): the API checks the district (users, memberships and district_users have always been API-scoped)",
  integration_service_actors: "fixed names of the system's own import and sync actors, no person; the runtime role only reads it",
};

// B6: tables the runtime role may DELETE from. Everything else keeps its rows (or retires them by status).
export const DELETE_OK = {
  classroom_exchange_saved_searches: "exchange participants can forget their own filters",
  cte_program_courses: "draft sequence rows can be replaced; the program trigger freezes published and retired sequences",
  curriculum_unit_standards: "a draft unit's standards tags can be removed; the guard freezes them once the unit is submitted",
  teacher_student_rosters: "a roster link, removed when a teacher stops teaching the learner",
  oidc_pending_logins: "one-time OIDC login state, deleted when the sign-in completes",
  native_login_handoffs: "single-use native sign-in handoff, deleted on redemption",
  device_sign_in_requests: "one-time device sign-in request, deleted when used or expired",
  branding_profiles: "unpublished drafts may be discarded; published and archived history is kept by row security",
  eden_nonces: "replay-protection nonces, pruned after their window",
  integration_school_map: "a connector's school mapping, edited by district leads",
  integration_staff_map: "manual teacher matches for SIS class rosters, edited by district leads",
  integration_canvas_oauth_states: "one-time Canvas OAuth state, deleted when used",
  integration_canvas_oauth_grants: "a Canvas OAuth grant, deleted when the connection is revoked",
  lti_content_links: "LTI Deep Linking placements are removed, never edited",
  lti_course_sharing: "a teacher stops sharing a class list with an LTI tool",
  school_weather_points: "a school's weather point, cleared by its leaders",
  school_bell_periods: "bell schedule periods, edited by the school lead",
  course_seat_assignments: "a seat in a seating chart, moved by the course teacher or school lead",
  ps_class_meetings: "a private-school class meeting slot, removed from the timetable",
  ps_billing_account_learners: "a learner taken off a private-school billing account",
  learning_resource_collection_items: "an item removed from a resource collection",
  assignment_co_teachers: "an assignment owner removes a co-teacher",
  course_groups: "LRN-06 (db/374): the course's teacher deletes its groups when the course ends (the owner's decision); versions and work stay",
  course_group_members: "LRN-06 (db/374): the course's teacher moves a learner to another group or takes them out; one group per learner per course",
  field_trip_buses: "TRN-GPS (db/405): a lead takes a bus off a trip that is still open; the audit log keeps who linked and unlinked it",
};

describe("SEC-02 row-security coverage for student records", { skip }, () => {
  let db, admin, tables;
  before(async () => {
    db = await createDatabase();
    const m = await run(["src/migrate.js"], { ...baseEnv({ EDUOS_APP_ROLE: db.names.app }), DATABASE_URL: db.ownerUrl });
    assert.equal(m.code, 0, m.out);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    tables = (await admin.query(`
      SELECT k.relname AS name, k.relrowsecurity AS rls, k.relforcerowsecurity AS forced, has_any_column_privilege($1, k.oid, 'SELECT') AS app_select,
        coalesce((SELECT json_agg(json_build_object('name', p.policyname, 'permissive', p.permissive = 'PERMISSIVE', 'cmd', p.cmd, 'qual', p.qual))
          FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = k.relname), '[]') AS policies
      FROM pg_class k JOIN pg_namespace n ON n.oid = k.relnamespace AND n.nspname = 'public'
      WHERE k.relkind = 'r' AND (k.relname = 'students' OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = k.oid AND a.attnum > 0 AND NOT a.attisdropped
        AND a.attname IN ('student_id', 'learner_id')))
      ORDER BY 1`, [db.names.app])).rows;
  });
  after(async () => { await admin?.end(); await db?.drop(); });

  const verdict = t => {
    if (!t.app_select) return { ok: true };
    const reads = t.policies.filter(p => ["SELECT", "ALL"].includes(p.cmd));
    const broad = reads.filter(p => p.permissive && isBroad(p.qual) && !isOwnerOnly(p.qual));
    const narrowing = reads.filter(p => !p.permissive && !isBroad(p.qual) && !CLOSED_TO_ONE_ROLE.has(p.name));
    return { ok: broad.length === 0 || narrowing.length > 0, broad: broad.map(p => p.name) };
  };

  it("finds the student tables, all with forced row security", () => {
    assert.ok(tables.length >= 80, `found ${tables.length}`);
    const weak = tables.filter(t => !t.rls || !t.forced).map(t => t.name);
    assert.deepEqual(weak, [], "row security enabled and forced");
  });

  it("the runtime role cannot execute, or attach, a SECURITY DEFINER trigger function", async () => {
    const { rows } = await admin.query(`
      SELECT p.proname, has_function_privilege($1, p.oid, 'EXECUTE') AS app_exec
        FROM pg_proc p
       WHERE p.pronamespace='public'::regnamespace AND p.prosecdef AND p.prorettype='trigger'::regtype`, [db.names.app]);
    assert.ok(rows.length > 0, "found the SECURITY DEFINER trigger functions");
    assert.deepEqual(rows.filter(r => r.app_exec).map(r => r.proname), [], "no owner-run trigger is executable by the runtime role");
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      await app.query("CREATE TEMP TABLE t(id uuid)");
      await assert.rejects(
        app.query("CREATE TRIGGER t_guard BEFORE INSERT ON t FOR EACH ROW EXECUTE FUNCTION eduos_athletic_contest_result_guard()"),
        e => e.code === "42501", "attaching an owner-run guard to its own table is refused");
    } finally { await app.end(); }
  });

  it("every student table limits reads per student, or is on the reviewed list with a reason", () => {
    const failing = tables.filter(t => !verdict(t).ok);
    const unreviewed = failing.filter(t => !REVIEWED[t.name]).map(t => `${t.name} (broad: ${verdict(t).broad.join(", ") || "no USING"})`);
    assert.deepEqual(unreviewed, [], "these tables let the runtime role read student rows district- or school-wide. Add a per-student policy (see db/173, db/176), or add them to REVIEWED with a reason");
  });

  it("the reviewed list is current: every entry exists, still needs its exception, and has a reason", () => {
    const byName = new Map(tables.map(t => [t.name, t]));
    for (const [name, reason] of Object.entries(REVIEWED)) {
      assert.ok(byName.has(name), `${name} is on the reviewed list but isn't a student table any more`);
      assert.ok(typeof reason === "string" && reason.length >= 10, `${name} needs a reason`);
      assert.equal(verdict(byName.get(name)).ok, false, `${name} now limits reads per student: take it off the reviewed list`);
    }
  });

  // COS-01 (db/186): the Chief of Staff is coordination only, so every table
  // with row security is closed to the role except the reviewed few it needs.
  it("every table with row security is closed to the chief of staff, or reviewed as open", async () => {
    const rls = (await admin.query(`SELECT k.relname AS name,
        EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = k.relname AND p.policyname = 'no_chief_of_staff' AND p.permissive = 'RESTRICTIVE' AND p.cmd = 'ALL') AS closed
      FROM pg_class k JOIN pg_namespace n ON n.oid = k.relnamespace AND n.nspname = 'public'
      WHERE k.relkind = 'r' AND k.relrowsecurity ORDER BY 1`)).rows;
    const open = rls.filter(t => !t.closed && !COS_OPEN[t.name]).map(t => t.name);
    assert.deepEqual(open, [], "a new table must call eduos_close_to_chief_of_staff('<table>') in its migration, or be reviewed in COS_OPEN with a reason");
    for (const [name, reason] of Object.entries(COS_OPEN)) {
      const t = rls.find(x => x.name === name);
      // A listed table without row security (districts) is open to every role by design.
      assert.ok((!t || !t.closed) && reason.length >= 10, `${name}: on COS_OPEN, open to the role, with a reason`);
    }
  });

  it("every table with row security is closed to the volunteer, or reviewed as open", async () => {
    const rls = (await admin.query(`SELECT k.relname AS name,
        EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = k.relname AND p.policyname = 'no_volunteer' AND p.permissive = 'RESTRICTIVE' AND p.cmd = 'ALL') AS closed
      FROM pg_class k JOIN pg_namespace n ON n.oid = k.relnamespace AND n.nspname = 'public'
      WHERE k.relkind = 'r' AND k.relrowsecurity ORDER BY 1`)).rows;
    const open = rls.filter(t => !t.closed && !VOLUNTEER_OPEN[t.name]).map(t => t.name);
    assert.deepEqual(open, [], "a new table must call eduos_close_to_chief_of_staff('<table>') in its migration (it closes the volunteer too), or be reviewed in VOLUNTEER_OPEN with a reason");
    for (const [name, reason] of Object.entries(VOLUNTEER_OPEN)) {
      const t = rls.find(x => x.name === name);
      assert.ok((!t || !t.closed) && reason.length >= 10, `${name}: on VOLUNTEER_OPEN, open to the role, with a reason`);
    }
  });

  it("every table with row security is closed to the athletic trainer, or reviewed as open", async () => {
    const rls = (await admin.query(`SELECT k.relname AS name,
        EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = k.relname AND p.policyname = 'no_athletic_trainer' AND p.permissive = 'RESTRICTIVE' AND p.cmd = 'ALL') AS closed
      FROM pg_class k JOIN pg_namespace n ON n.oid = k.relnamespace AND n.nspname = 'public'
      WHERE k.relkind = 'r' AND k.relrowsecurity ORDER BY 1`)).rows;
    const open = rls.filter(t => !t.closed && !ATHLETIC_TRAINER_OPEN[t.name]).map(t => t.name);
    assert.deepEqual(open, [], "a new table must call eduos_close_to_chief_of_staff('<table>') in its migration (it closes the athletic trainer too), or be reviewed in ATHLETIC_TRAINER_OPEN with a reason");
    for (const [name, reason] of Object.entries(ATHLETIC_TRAINER_OPEN)) {
      const t = rls.find(x => x.name === name);
      assert.ok((!t || !t.closed) && reason.length >= 10, `${name}: on ATHLETIC_TRAINER_OPEN, open to the role, with a reason`);
    }
  });

  // B6: every table in the public schema, with what the runtime role can do and its policies.
  const everyTable = async () => (await admin.query(`
      SELECT k.relname AS name, k.relrowsecurity AS rls, k.relforcerowsecurity AS forced,
        EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = k.oid AND a.attname = 'district_id' AND a.attnum > 0 AND NOT a.attisdropped) AS district,
        has_any_column_privilege($1, k.oid, 'SELECT') AS app_select, has_table_privilege($1, k.oid, 'DELETE') AS app_delete,
        has_any_column_privilege($1, k.oid, 'SELECT, INSERT, UPDATE') OR has_table_privilege($1, k.oid, 'DELETE') AS app_any,
        coalesce((SELECT json_agg(json_build_object('name', p.policyname, 'permissive', p.permissive = 'PERMISSIVE', 'cmd', p.cmd, 'qual', p.qual))
          FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = k.relname), '[]') AS policies
      FROM pg_class k JOIN pg_namespace n ON n.oid = k.relnamespace AND n.nspname = 'public'
      WHERE k.relkind IN ('r', 'p') ORDER BY 1`, [db.names.app])).rows;
  const reviewed = (list, failing, label) => {
    const byName = new Map(failing.map(t => [t.name, t]));
    assert.deepEqual(failing.map(t => t.name).filter(n => !list[n]), [], label);
    for (const [name, reason] of Object.entries(list)) {
      assert.ok(byName.has(name), `${name} no longer needs its exception: take it off the list`);
      assert.ok(reason.length >= 10, `${name} needs a reason`);
    }
  };

  it("B6: every district table, and every table the runtime role can use, enables and forces row security, or is reviewed", async () => {
    const tables = await everyTable();
    assert.ok(tables.filter(t => t.district).length >= 300, "found the district tables");
    reviewed(NOT_FORCED, tables.filter(t => (t.district || t.app_any) && !(t.rls && t.forced)),
      "enable and force row security on these tables (ALTER TABLE … FORCE ROW LEVEL SECURITY), or add them to NOT_FORCED with a reason");
  });

  it("B6: every district table pins the runtime role's reads to its district, or is reviewed", async () => {
    const unpinned = (await everyTable()).filter(t => {
      if (!t.district || !t.rls || !t.app_select) return false;
      const reads = t.policies.filter(p => ["SELECT", "ALL"].includes(p.cmd));
      if (reads.some(p => !p.permissive && isDistrictPinned(p.qual))) return false;
      return reads.some(p => p.permissive && !isOwnerOnly(p.qual) && !isDistrictPinned(p.qual));
    });
    reviewed(NOT_PINNED, unpinned,
      "a read policy here doesn't check the district (district_id = eduos_ctx_district()): add a tenant_isolation policy, or add the table to NOT_PINNED with a reason");
  });

  // A table with no district_id belongs to a family, a private school, a person or everyone.
  it("B6: a table without a district lets the runtime role read rows by family, school, person or token, or is reviewed", async () => {
    const open = (await everyTable()).filter(t => {
      if (t.district || !t.rls || !t.app_select) return false;
      const reads = t.policies.filter(p => ["SELECT", "ALL"].includes(p.cmd));
      if (reads.some(p => !p.permissive && !isBroad(p.qual) && !CLOSED_TO_ONE_ROLE.has(p.name))) return false;
      return reads.some(p => p.permissive && isBroad(p.qual) && !isOwnerOnly(p.qual));
    });
    reviewed(OPEN_WITHOUT_DISTRICT, open,
      "every session can read every row of these: narrow the read policy, or add the table to OPEN_WITHOUT_DISTRICT with a reason");
  });

  it("B6: the runtime role deletes only from reviewed tables", async () => {
    reviewed(DELETE_OK, (await everyTable()).filter(t => t.app_delete),
      "the runtime role can DELETE from these: revoke it in runtime_grants.template.sql (retire rows by status instead), or add them to DELETE_OK with a reason");
  });
});
