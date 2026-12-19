// HSP-10 slice 1: private-school employee records against real PostgreSQL as the runtime role: who may manage
// them, an employee's own record, a submitted credential, the expiry list, the school boundary and the audit.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

describe("HSP-10 private-school employee records", { skip }, () => {
  let db, idp, server, admin, s = {}, ids = {};
  const as = name => client(server.base, s[name]);
  const E = "/api/private-school/employees";
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const switchTo = async (name, membershipId) => {
    const r = await fetch(`${server.base}/api/session/context`, { method: "POST", headers: { "content-type": "application/json", cookie: s[name].cookie, "x-csrf-token": s[name].csrf },
      body: JSON.stringify({ kind: "private_school", membershipId }) });
    const j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j));
    s[name] = { cookie: r.headers.getSetCookie().map(c => c.split(";")[0]).find(c => !c.endsWith("=")), csrf: j.csrfToken };
  };
  const join = async (by, body, who) => {
    const t = ok(await as(by)("POST", "/api/private-school/invitations", body), 201).token;
    const r = ok(await as(who)("POST", "/api/private-school/invitations/accept", { token: t }));
    await switchTo(who, r.membershipId);
    return r.membershipId;
  };
  const found = async (path, params = []) => (await admin.query(path, params)).rows;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["pa", "pb", "t1", "p1", "supt1", "supt2", "supt1b", "p2"]) s[n] = await login(server.base, idp, n, { email_verified: true });
    const r = ok(await as("pa")("POST", "/api/private-school/schools", { legalName: "Hillside Academy, Inc.", displayName: "Hillside Academy", campusName: "Main Campus", timeZone: "UTC" }), 201);
    ids.school = r.schoolId; ids.main = r.campusId; ids.admin = r.membershipId;
    await switchTo("pa", r.membershipId);
    assert.equal((await run(["src/private-school-verify.js", "--school", ids.school, "--ref", "Registry", "--by", "Trust"], { ...env, DATABASE_URL: db.ownerUrl })).code, 0);
    ids.learner = ok(await as("pa")("POST", "/api/private-school/learners", { displayName: "Ava Lin", campusId: ids.main, gradeLevel: "4" }), 201).id;
    ids.hr = await join("pa", { email: USERS.supt1[2], role: "registrar" }, "supt1");
    ids.finance = await join("pa", { email: USERS.supt2[2], role: "finance" }, "supt2");
    ids.teacher = await join("pa", { email: USERS.t1[2], role: "teacher", campusId: ids.main }, "t1");
    ids.colleague = await join("pa", { email: USERS.p1[2], role: "staff", campusId: ids.main }, "p1");
    ids.guardian = await join("pa", { email: USERS.pb[2], role: "guardian", learnerIds: [ids.learner] }, "pb");
    const r2 = ok(await as("supt1b")("POST", "/api/private-school/schools", { legalName: "Other School, Inc.", displayName: "Other School", campusName: "North", timeZone: "UTC" }), 201);
    ids.school2 = r2.schoolId; await switchTo("supt1b", r2.membershipId);
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("only the school administrator names an HR representative, and only on an office role", async () => {
    for (const who of ["t1", "supt1", "supt2", "pb"]) assert.equal((await as(who)("PUT", `${E}/${ids.hr}/hr`, { on: true })).status, 403, `${who} cannot name one`);
    assert.equal((await as("pa")("PUT", `${E}/${ids.teacher}/hr`, { on: true })).status, 400, "a teacher is not an office role");
    assert.equal((await as("pa")("PUT", `${E}/${ids.hr}/hr`, { on: "yes" })).status, 400);
    assert.equal(ok(await as("pa")("PUT", `${E}/${ids.hr}/hr`, { on: true })).hrRepresentative, true);
    assert.equal((await as("supt1b")("PUT", `${E}/${ids.hr}/hr`, { on: true })).status, 404, "another school's administrator cannot reach it");
  });

  it("the administrator and the HR representative list the staff; nobody else can", async () => {
    for (const who of ["pa", "supt1"]) {
      const list = ok(await as(who)("GET", E));
      assert.ok(list.some(x => x.membershipId === ids.teacher) && list.some(x => x.membershipId === ids.hr), who);
      assert.ok(!list.some(x => x.membershipId === ids.guardian), "guardians are not employees");
    }
    for (const who of ["supt2", "t1", "p1", "pb", "p2"]) assert.equal((await as(who)("GET", E)).status, 403, `${who} cannot list`);
  });

  it("HR records credentials, a contract and onboarding steps for a teacher; bad input and repeats are refused", async () => {
    const cred = { kind: "teaching_license", issuer: "State Board", reference: "TL-4410", issuedOn: "2024-08-01", expiresOn: day(400) };
    ok(await as("supt1")("POST", `${E}/${ids.teacher}/credentials`, cred), 201);
    assert.equal((await as("supt1")("POST", `${E}/${ids.teacher}/credentials`, cred)).status, 409, "a double click is not a second record");
    for (const bad of [{ ...cred, kind: "pilot" }, { ...cred, reference: "123456789012" }, { ...cred, expiresOn: "2020-01-01" }, { ...cred, extra: 1 }, { ...cred, issuedOn: "2024-13-40" }])
      assert.equal((await as("supt1")("POST", `${E}/${ids.teacher}/credentials`, bad)).status, 400, JSON.stringify(bad));
    assert.equal((await as("supt1")("POST", `${E}/${ids.guardian}/credentials`, cred)).status, 404, "never a guardian");
    assert.equal((await as("supt1")("POST", `${E}/${ids.teacher}/contracts`, { kind: "employment", startsOn: "2024-08-01", endsOn: "2023-01-01" })).status, 400);
    ok(await as("supt1")("POST", `${E}/${ids.teacher}/contracts`, { kind: "employment", startsOn: "2024-08-01", signedOn: "2024-07-20" }), 201);
    assert.equal((await as("supt1")("POST", `${E}/${ids.teacher}/contracts`, { kind: "employment", startsOn: "2024-08-01" })).status, 409);
    ok(await as("supt1")("POST", `${E}/${ids.teacher}/steps`, { phase: "onboarding", step: "contract_signed" }), 201);
    assert.equal((await as("supt1")("POST", `${E}/${ids.teacher}/steps`, { phase: "onboarding", step: "access_removed" })).status, 400, "a step belongs to its phase");
    assert.equal((await as("supt1")("POST", `${E}/${ids.teacher}/steps`, { phase: "onboarding", step: "contract_signed" })).status, 409);
    const rec = ok(await as("pa")("GET", `${E}/${ids.teacher}`));
    assert.equal(rec.credentials.length, 1); assert.equal(rec.credentials[0].status, "approved");
    assert.equal(rec.contracts.length, 1); assert.deepEqual(rec.steps.map(x => x.step), ["contract_signed"]);
  });

  it("an employee reads their own record only, and cannot record for others or manage anything", async () => {
    const mine = ok(await as("t1")("GET", `${E}/me`));
    assert.equal(mine.credentials.length, 1);
    assert.equal(ok(await as("t1")("GET", `${E}/${ids.teacher}`)).contracts.length, 1, "own record by id");
    assert.equal((await as("t1")("GET", `${E}/${ids.colleague}`)).status, 403, "not a colleague's");
    assert.equal((await as("t1")("GET", `${E}/${ids.hr}`)).status, 403);
    assert.deepEqual(ok(await as("p1")("GET", `${E}/me`)).credentials, [], "a colleague sees none of the teacher's");
    assert.equal((await as("t1")("POST", `${E}/${ids.colleague}/credentials`, { kind: "cpr", expiresOn: day(100) })).status, 403);
    for (const path of ["contracts", "steps"]) assert.equal((await as("t1")("POST", `${E}/${ids.teacher}/${path}`, path === "contracts" ? { kind: "employment", startsOn: "2025-01-01" } : { phase: "onboarding", step: "equipment_issued" })).status, 403, path);
    assert.equal((await as("supt2")("GET", `${E}/${ids.teacher}`)).status, 403, "a finance member is not HR");
    assert.equal((await as("pb")("GET", `${E}/me`)).status, 200, "a guardian has an empty own record");
    assert.equal((await as("pb")("GET", `${E}/${ids.teacher}`)).status, 403);
    assert.equal((await as("p2")("GET", `${E}/me`)).status, 403, "a district user has no private-school context");
  });

  it("an employee submits their own credential; a manager other than them decides", async () => {
    const sub = ok(await as("t1")("POST", `${E}/${ids.teacher}/credentials`, { kind: "first_aid", issuer: "Red Cross", expiresOn: day(20) }), 201);
    assert.equal(sub.status, "submitted");
    assert.equal(ok(await as("t1")("GET", `${E}/me`)).credentials.find(x => x.id === sub.id).status, "submitted");
    for (const who of ["t1", "p1", "supt2", "pb"]) assert.equal((await as(who)("POST", `${E}/credentials/${sub.id}/decision`, { decision: "approve" })).status, 403, `${who} cannot decide`);
    assert.equal((await as("pa")("POST", `${E}/credentials/${sub.id}/decision`, { decision: "maybe" })).status, 400);
    assert.equal(ok(await as("supt1")("POST", `${E}/credentials/${sub.id}/decision`, { decision: "approve" })).status, "approved");
    assert.equal((await as("pa")("POST", `${E}/credentials/${sub.id}/decision`, { decision: "reject" })).status, 404, "already decided");
    const rej = ok(await as("t1")("POST", `${E}/${ids.teacher}/credentials`, { kind: "cpr", expiresOn: day(200) }), 201);
    assert.equal(ok(await as("pa")("POST", `${E}/credentials/${rej.id}/decision`, { decision: "reject" })).status, "rejected");
    assert.equal((await as("supt1b")("POST", `${E}/credentials/${rej.id}/decision`, { decision: "approve" })).status, 404, "another school's administrator cannot see it");
  });

  it("the expiry list shows approved credentials that expire soon or have expired, to managers only", async () => {
    ok(await as("supt1")("POST", `${E}/${ids.colleague}/credentials`, { kind: "cpr", expiresOn: day(-5) }), 201);
    const soon = ok(await as("pa")("GET", `${E}/expiring?days=30`));
    assert.ok(soon.some(x => x.kind === "first_aid" && x.expired === false), "first aid in 20 days");
    assert.ok(soon.some(x => x.kind === "cpr" && x.expired === true), "an expired credential is flagged, not deleted");
    assert.ok(!soon.some(x => x.kind === "teaching_license"), "the license is a year away");
    assert.ok(!soon.some(x => x.status === "rejected"));
    assert.equal((await as("pa")("GET", `${E}/expiring?days=0`)).status, 400);
    for (const who of ["t1", "supt2", "pb"]) assert.equal((await as(who)("GET", `${E}/expiring`)).status, 403, who);
  });

  it("another private school sees nothing of this one, and reading another person's record is audited", async () => {
    assert.deepEqual(ok(await as("supt1b")("GET", E)).filter(x => x.membershipId === ids.teacher), []);
    assert.equal((await as("supt1b")("GET", `${E}/${ids.teacher}`)).status, 404);
    assert.equal((await as("supt1b")("POST", `${E}/${ids.teacher}/credentials`, { kind: "cpr", expiresOn: day(50) })).status, 404);
    assert.equal((await as("supt1b")("GET", `${E}/expiring?days=365`)).body.data.length, 0);
    const audit = await found("SELECT action, resource_type, school_id FROM private_school_audit_events WHERE resource_type LIKE 'employee%' AND resource_id=$1 AND action='read'", [ids.teacher]);
    assert.ok(audit.length >= 1 && audit.every(a => a.school_id === ids.school), "the administrator's read of the teacher is audited");
    const own = await found("SELECT 1 FROM private_school_audit_events WHERE action='read' AND resource_type='employee_record' AND actor_user_id=$1", [USERS.t1[0]]);
    assert.equal(own.length, 0, "reading your own record is not audited");
  });
});
