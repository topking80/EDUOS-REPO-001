// HSP-04 slice 1: parent-managed outside sites and a syllabus, against real PostgreSQL as the
// runtime role. Who may write (owner, teaching co-educator), who may only read, other
// families, bad links, grading by hand, and the audit trail without addresses.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { USERS, ID, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client, PG_URL } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const day = n => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() - n * 86400_000));

describe("HSP-04 homeschool resources and syllabus", { skip }, () => {
  let db, idp, server, admin, s = {}, ids = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const switchTo = async (name, membershipId) => {
    const r = await fetch(`${server.base}/api/session/context`, { method: "POST", headers: { "content-type": "application/json", cookie: s[name].cookie, "x-csrf-token": s[name].csrf },
      body: JSON.stringify({ kind: "homeschool_family", membershipId }) });
    const j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j));
    s[name] = { cookie: r.headers.getSetCookie().map(c => c.split(";")[0]).find(c => !c.endsWith("=")), csrf: j.csrfToken };
  };
  const familyOf = async name => (await as(name)("GET", "/api/session/contexts")).body.data.contexts.find(c => c.kind === "homeschool_family").membershipId;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["pa", "pb", "t1", "p1"]) s[n] = await login(server.base, idp, n, { email_verified: true });
    // Family A: pa owns; t1 teaches Mia; pb views Mia. Family B: p1.
    const a = ok(await as("pa")("POST", "/api/homeschool/families", { name: "Ortiz Homeschool" }), 201);
    await switchTo("pa", a.membershipId);
    ids.mia = ok(await as("pa")("POST", "/api/homeschool/learners", { displayName: "Mia", gradeBand: "9" }), 201).id;
    ids.leo = ok(await as("pa")("POST", "/api/homeschool/learners", { displayName: "Leo", gradeBand: "k" }), 201).id;
    const ti = ok(await as("pa")("POST", "/api/homeschool/invitations", { email: USERS.t1[2], role: "co_educator", learnerIds: [ids.mia] }), 201).token;
    const pi = ok(await as("pa")("POST", "/api/homeschool/invitations", { email: USERS.pb[2], role: "guardian_viewer", learnerIds: [ids.mia] }), 201).token;
    ok(await as("t1")("POST", "/api/homeschool/invitations/accept", { token: ti }));
    ok(await as("pb")("POST", "/api/homeschool/invitations/accept", { token: pi }));
    await switchTo("t1", await familyOf("t1")); await switchTo("pb", await familyOf("pb"));
    const b = ok(await as("p1")("POST", "/api/homeschool/families", { name: "Nguyen Learning" }), 201);
    await switchTo("p1", b.membershipId);
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  const SITE = "https://www.khanacademy.org/math/algebra";
  const audits = async type => (await admin.query("SELECT action, detail FROM family_audit_events WHERE resource_type=$1 ORDER BY occurred_at, id", [type])).rows;

  it("sites: the owner and a teaching co-educator add them; a viewer reads; another family sees nothing", async () => {
    const url = `/api/homeschool/learners/${ids.mia}/resources`;
    const bad = [{}, { title: "x" }, { title: "x", url: "http://khan.org/a" }, { title: "x", url: "javascript:alert(1)" }, { title: "x", url: "data:text/html,hi" },
      { title: "x", url: "https://user:pw@khan.org/a" }, { title: "x", url: "https://khan.org/a b" }, { title: "x", url: `https://khan.org/${"a".repeat(2000)}` },
      { title: "", url: SITE }, { title: "x".repeat(161), url: SITE }, { title: "x", url: SITE, provider: "K" }, { title: "x", url: SITE, notes: "n".repeat(1001) }, { title: "x", url: 5 }];
    for (const b of bad) assert.equal((await as("pa")("POST", url, b)).status, 400, JSON.stringify(b).slice(0, 60));
    assert.equal((await as("pa")("POST", `/api/homeschool/learners/not-a-uuid/resources`, { title: "x", url: SITE })).status, 400);
    assert.equal((await admin.query("SELECT count(*)::int n FROM family_resources")).rows[0].n, 0, "every refusal left nothing");

    ids.kh = ok(await as("pa")("POST", url, { title: "Khan Academy algebra", url: SITE, provider: "Khan Academy", notes: "Units 1 to 3" }), 201);
    assert.equal(ids.kh.url, SITE);
    ids.ixl = ok(await as("t1")("POST", url, { title: "IXL grade 9 math", url: "https://www.ixl.com/math/grade-9" }), 201);
    assert.equal(ids.ixl.provider, null);
    ids.leoSite = ok(await as("pa")("POST", `/api/homeschool/learners/${ids.leo}/resources`, { title: "ABCmouse", url: "https://www.abcmouse.com/" }), 201);
    assert.equal((await as("pb")("POST", url, { title: "x", url: SITE })).body.error, "not_allowed_for_this_learner", "a viewer cannot add");
    assert.equal((await as("t1")("POST", `/api/homeschool/learners/${ids.leo}/resources`, { title: "x", url: SITE })).status, 404, "not their learner");
    assert.equal((await as("p1")("POST", url, { title: "x", url: SITE })).status, 404, "another family");

    const mine = ok(await as("pb")("GET", `/api/homeschool/learners/${ids.mia}/syllabus`));
    assert.equal(mine.canTeach, false); assert.deepEqual(mine.resources.map(r => r.title), ["Khan Academy algebra", "IXL grade 9 math"]);
    assert.equal((await as("pb")("GET", `/api/homeschool/learners/${ids.leo}/syllabus`)).status, 404, "a viewer of Mia sees nothing of Leo");
    assert.equal((await as("p1")("GET", `/api/homeschool/learners/${ids.mia}/syllabus`)).status, 404);

    assert.equal((await as("pb")("PATCH", `/api/homeschool/resources/${ids.ixl.id}`, { title: "Changed" })).status, 403);
    assert.equal((await as("p1")("PATCH", `/api/homeschool/resources/${ids.ixl.id}`, { title: "Changed" })).status, 404);
    for (const b of [{ url: "http://ixl.com" }, { title: "" }, { provider: "I" }]) assert.equal((await as("pa")("PATCH", `/api/homeschool/resources/${ids.ixl.id}`, b)).status, 400, JSON.stringify(b));
    const upd = ok(await as("pa")("PATCH", `/api/homeschool/resources/${ids.ixl.id}`, { title: "IXL maths", provider: "IXL Learning", notes: null }));
    assert.deepEqual([upd.title, upd.provider, upd.url], ["IXL maths", "IXL Learning", "https://www.ixl.com/math/grade-9"]);

    assert.equal((await as("pb")("POST", `/api/homeschool/resources/${ids.ixl.id}/archive`, {})).status, 403);
    assert.equal((await as("p1")("POST", `/api/homeschool/resources/${ids.ixl.id}/archive`, {})).status, 404);
    assert.equal((await as("t1")("POST", `/api/homeschool/resources/${ids.ixl.id}/archive`, {})).status, 200);
    assert.equal((await as("pa")("POST", `/api/homeschool/resources/${ids.ixl.id}/archive`, {})).status, 404, "already archived");
    assert.deepEqual(ok(await as("pa")("GET", `/api/homeschool/learners/${ids.mia}/syllabus`)).resources.map(r => r.title), ["Khan Academy algebra"]);
    assert.equal((await admin.query("SELECT count(*)::int n FROM family_resources WHERE archived_at IS NOT NULL")).rows[0].n, 1, "archived, not deleted");
    for (const a of await audits("family_resource")) assert.doesNotMatch(a.detail ?? "", /https?:|khan|ixl|Units/i, "no address or note in the audit");
  });

  it("syllabus: items in order, edited until graded, refused to everyone who must not write", async () => {
    ids.alg = ok(await as("pa")("POST", `/api/homeschool/learners/${ids.mia}/courses`, { title: "Algebra I", schoolYear: "2026-2027" }), 201).id;
    ids.leoCourse = ok(await as("pa")("POST", `/api/homeschool/learners/${ids.leo}/courses`, { title: "Phonics", schoolYear: "2026-2027" }), 201).id;
    const url = `/api/homeschool/courses/${ids.alg}/syllabus-items`;
    const bad = [{}, { title: "" }, { title: "x", kind: "party" }, { title: "x", dueOn: "2026-13-40" }, { title: "x", dueOn: "2026-02-30" }, { title: "x", dueOn: 5 }, { title: "x", points: 0 }, { title: "x", points: -1 },
      { title: "x", points: "10" }, { title: "x", points: 10001 }, { title: "x", notes: "n".repeat(2001) }, { title: "x".repeat(201) }];
    for (const b of bad) assert.equal((await as("pa")("POST", url, b)).status, 400, JSON.stringify(b).slice(0, 60));
    assert.equal((await as("pa")("POST", "/api/homeschool/courses/not-a-uuid/syllabus-items", { title: "x" })).status, 400);
    assert.equal((await as("pa")("POST", "/api/homeschool/courses/00000000-0000-4000-8000-000000000000/syllabus-items", { title: "x" })).status, 404);
    assert.equal((await as("pa")("POST", url, { title: "x", resourceId: "nope" })).status, 400);
    assert.equal((await as("pa")("POST", url, { title: "x", resourceId: ids.leoSite.id })).status, 404, "a site for another learner");
    assert.equal((await as("pa")("POST", url, { title: "x", resourceId: ids.ixl.id })).status, 404, "an archived site");
    assert.equal((await as("pb")("POST", url, { title: "x" })).status, 403, "a viewer cannot write");
    assert.equal((await as("p1")("POST", url, { title: "x" })).status, 404, "another family");
    assert.equal((await as("t1")("POST", `/api/homeschool/courses/${ids.leoCourse}/syllabus-items`, { title: "x" })).status, 404, "a co-educator of Mia only");
    assert.equal((await admin.query("SELECT count(*)::int n FROM family_syllabus_items")).rows[0].n, 0, "every refusal left nothing");

    ids.i1 = ok(await as("pa")("POST", url, { title: "Unit 1 lessons", kind: "reading", dueOn: day(-7), resourceId: ids.kh.id }), 201);
    ids.i2 = ok(await as("t1")("POST", url, { title: "Unit 1 quiz", kind: "test", points: 20, resourceId: ids.kh.id }), 201);
    ids.i3 = ok(await as("pa")("POST", url, { title: "Practice set" }), 201);
    assert.deepEqual([ids.i1.position, ids.i2.position, ids.i3.position], [1, 2, 3]);
    await assert.rejects(
      admin.query(`INSERT INTO family_syllabus_items(family_id, learner_id, course_id, position, title, created_by)
        SELECT family_id, learner_id, course_id, position, 'Duplicate position probe', created_by
        FROM family_syllabus_items WHERE id=$1`, [ids.i1.id]),
      error => error.code === "23505",
      "the database rejects duplicate positions even when bypassing the route"
    );
    assert.deepEqual([ids.i1.status, ids.i1.kind, ids.i3.kind, ids.i3.grade], ["planned", "reading", "assignment", null]);

    // Items added at the same moment still get their own positions.
    const burst = await Promise.all([1, 2, 3, 4, 5, 6].map(n => as(n % 2 ? "pa" : "t1")("POST", url, { title: `Burst ${n}` })));
    assert.deepEqual(burst.map(r => r.status), Array(6).fill(201));
    assert.deepEqual(burst.map(r => r.body.data.position).sort((x, y) => x - y), [4, 5, 6, 7, 8, 9], "six distinct positions after the first three");
    await admin.query("UPDATE family_syllabus_items SET archived_by=created_by, archived_at=now() WHERE title LIKE 'Burst %'");

    const list = ok(await as("pb")("GET", `/api/homeschool/learners/${ids.mia}/syllabus?courseId=${ids.alg}`));
    assert.deepEqual(list.items.map(i => i.title), ["Unit 1 lessons", "Unit 1 quiz", "Practice set"], "a viewer reads in order");
    assert.equal((await as("pa")("GET", `/api/homeschool/learners/${ids.mia}/syllabus?courseId=nope`)).status, 400);
    assert.equal(ok(await as("pa")("GET", `/api/homeschool/learners/${ids.mia}/syllabus?courseId=${ids.leoCourse}`)).items.length, 0);

    const item = id => `/api/homeschool/syllabus-items/${id}`;
    assert.equal((await as("pb")("PATCH", item(ids.i3.id), { title: "Changed" })).status, 403);
    assert.equal((await as("p1")("PATCH", item(ids.i3.id), { title: "Changed" })).status, 404);
    assert.equal((await as("pa")("PATCH", item("not-a-uuid"), { title: "x" })).status, 400);
    for (const b of [{ title: "" }, { kind: "party" }, { dueOn: "soon" }, { points: 0 }, { notes: "n".repeat(2001) }, { resourceId: ids.leoSite.id }])
      assert.equal((await as("pa")("PATCH", item(ids.i3.id), b)).status, b.resourceId ? 404 : 400, JSON.stringify(b));
    const upd = ok(await as("t1")("PATCH", item(ids.i3.id), { title: "Practice set 1", points: 10, dueOn: day(-3), resourceId: ids.kh.id }));
    assert.deepEqual([upd.title, upd.points, upd.resourceId, upd.position], ["Practice set 1", 10, ids.kh.id, 3]);
    const cleared = ok(await as("pa")("PATCH", item(ids.i3.id), { dueOn: null, resourceId: null }));
    assert.deepEqual([cleared.dueOn, cleared.resourceId, cleared.points], [null, null, 10], "null clears; absent keeps");
    for (const a of await audits("family_syllabus_item")) assert.doesNotMatch(a.detail ?? "", /https?:|Unit|Practice/i, "ids and field names only");
  });

  it("grading by hand writes ordinary work; once only; voiding the work reopens the item", async () => {
    const grade = (id, b, who = "pa") => as(who)("POST", `/api/homeschool/syllabus-items/${id}/grade`, b);
    const i2 = ids.i2.id, i3 = ids.i3.id;
    for (const b of [{}, { doneOn: "yesterday", score: 1 }, { doneOn: day(-2), score: 1 }, { doneOn: day(0), score: -1 }, { doneOn: day(0), score: 41 }, { doneOn: day(0), score: "9" },
      { doneOn: day(0) }, { doneOn: day(0), score: 5, maxScore: 0 }, { doneOn: day(0), gradeLabel: "x".repeat(21) }, { doneOn: day(0), gradeLabel: "A", notes: "n".repeat(2001) }])
      assert.equal((await grade(i2, b)).status, 400, JSON.stringify(b));
    assert.equal((await grade(ids.i1.id, { doneOn: day(0), score: 5 })).status, 400, "a score needs points on the item or a maxScore");
    assert.equal((await grade(i2, { doneOn: day(0), score: 18 }, "pb")).status, 403, "a viewer cannot grade");
    assert.equal((await grade(i2, { doneOn: day(0), score: 18 }, "p1")).status, 404, "another family cannot grade");
    assert.equal((await grade("not-a-uuid", { doneOn: day(0), score: 18 })).status, 400);
    assert.equal((await admin.query("SELECT count(*)::int n FROM family_work")).rows[0].n, 0, "every refusal left no work");

    const g = ok(await grade(i2, { doneOn: day(1), score: 18, notes: "Checked on the site." }));
    assert.deepEqual([g.status, g.grade.score, g.grade.maxScore, g.grade.doneOn], ["graded", 18, 20, day(1)]);
    const w = (await admin.query("SELECT * FROM family_work WHERE id=$1", [g.grade.workId])).rows[0];
    assert.deepEqual([w.title, w.kind, w.course_id, w.provenance, w.source], ["Unit 1 quiz", "test", ids.alg, "external", "Khan Academy"], "work from a named site is outside work");
    assert.equal((await grade(i2, { doneOn: day(0), score: 19 })).status, 409, "once only");

    // Editing and grading serialize on the syllabus item row. The edit either wins
    // before grading (and is the title recorded in work) or loses with 409.
    const raceItem = ok(await as("pa")("POST", `/api/homeschool/courses/${ids.alg}/syllabus-items`, { title: "Race item" }), 201);
    const [raceGrade, raceEdit] = await Promise.all([
      grade(raceItem.id, { doneOn: day(0), gradeLabel: "A" }),
      as("t1")("PATCH", `/api/homeschool/syllabus-items/${raceItem.id}`, { title: "Concurrent edit" })
    ]);
    assert.equal(raceGrade.status, 200, JSON.stringify(raceGrade.body));
    assert.ok([200, 409].includes(raceEdit.status), JSON.stringify(raceEdit.body));
    const raceFinal = ok(await as("pa")("GET", `/api/homeschool/learners/${ids.mia}/syllabus?courseId=${ids.alg}`)).items.find(x => x.id === raceItem.id);
    assert.equal(raceFinal.status, "graded");
    assert.equal(raceFinal.title, raceEdit.status === 200 ? "Concurrent edit" : "Race item");
    assert.ok(raceFinal.grade?.workId, "the graded race item links its ordinary work row");
    const raceWork = (await admin.query("SELECT title, course_id, learner_id FROM family_work WHERE id=$1", [raceFinal.grade.workId])).rows[0];
    assert.deepEqual([raceWork.title, raceWork.course_id, raceWork.learner_id], [raceFinal.title, ids.alg, ids.mia],
      "the work row must reflect the winning serialized item state");
    assert.equal((await as("pa")("PATCH", `/api/homeschool/syllabus-items/${raceItem.id}`, { title: "Too late" })).status, 409);
    assert.equal((await as("pa")("PATCH", `/api/homeschool/syllabus-items/${i2}`, { title: "Changed" })).status, 409, "a graded item is not edited");
    assert.equal((await admin.query("SELECT count(*)::int n FROM family_work")).rows[0].n, 2, "only the original grade and the concurrent grade created work");

    const own = ok(await grade(i3, { doneOn: day(0), gradeLabel: "B+" }, "t1"));
    assert.deepEqual([own.grade.score, own.grade.gradeLabel], [null, "B+"]);
    const w3 = (await admin.query("SELECT provenance, source FROM family_work WHERE id=$1", [own.grade.workId])).rows[0];
    assert.deepEqual([w3.provenance, w3.source], ["parent_entered", null], "no site, so parent-entered");
    assert.ok(ok(await as("pb")("GET", `/api/homeschool/learners/${ids.mia}/work`)).some(x => x.title === "Unit 1 quiz"), "it is in the learner's ordinary work record");

    assert.equal((await as("pa")("POST", `/api/homeschool/work/${g.grade.workId}/void`, { reason: "Entered on the wrong item" })).status, 200);
    const back = ok(await as("pa")("GET", `/api/homeschool/learners/${ids.mia}/syllabus?courseId=${ids.alg}`)).items.find(i => i.id === i2);
    assert.deepEqual([back.status, back.grade], ["planned", null], "voiding the work reopens the item");
    const again = ok(await grade(i2, { doneOn: day(0), score: 16 }));
    assert.notEqual(again.grade.workId, g.grade.workId, "a new work row");
    assert.equal((await admin.query("SELECT count(*)::int n FROM family_work WHERE voided_at IS NULL")).rows[0].n, 3, "the concurrent grade, new grade, and separate learner grade remain active");

    assert.equal((await as("pb")("POST", `/api/homeschool/syllabus-items/${i3}/archive`, {})).status, 403);
    assert.equal((await as("p1")("POST", `/api/homeschool/syllabus-items/${i3}/archive`, {})).status, 404);
    assert.equal((await as("pa")("POST", `/api/homeschool/syllabus-items/${i3}/archive`, {})).status, 200);
    assert.equal((await as("pa")("POST", `/api/homeschool/syllabus-items/${i3}/archive`, {})).status, 404, "already archived");
    assert.equal((await grade(i3, { doneOn: day(0), score: 1 })).status, 404, "an archived item is not graded");
    const remaining = ok(await as("pa")("GET", `/api/homeschool/learners/${ids.mia}/syllabus`)).items;
    assert.deepEqual(remaining.map(i => i.title), ["Unit 1 lessons", "Unit 1 quiz", raceFinal.title], "the archived item is gone; the separately graded race item remains");
    const retained = await admin.query("SELECT id, archived_at FROM family_syllabus_items WHERE id = ANY($1::uuid[])", [[ids.i1.id, i2, i3, raceItem.id]]);
    assert.equal(retained.rows.length, 4, "all four syllabus records remain stored after one is archived");
    const retainedById = new Map(retained.rows.map(row => [row.id, row.archived_at]));
    assert.ok(retainedById.get(i3), "the archived item remains stored with its archive timestamp");
    assert.equal(retainedById.get(raceItem.id), null, "the independently graded race item remains active");
    for (const a of await audits("family_syllabus_item")) assert.doesNotMatch(a.detail ?? "", /https?:|Checked on the site/i);

    // Archiving and grading use the same item-row lock. Whichever wins, the archived
    // item must never be left with a half-created or orphaned work record.
    const archiveRace = ok(await as("pa")("POST", `/api/homeschool/courses/${ids.alg}/syllabus-items`, { title: "Archive race item" }), 201);
    const workCountBefore = (await admin.query("SELECT count(*)::int n FROM family_work")).rows[0].n;
    const [archiveGrade, archiveResult] = await Promise.all([
      grade(archiveRace.id, { doneOn: day(0), gradeLabel: "C" }),
      as("pa")("POST", `/api/homeschool/syllabus-items/${archiveRace.id}/archive`, {})
    ]);
    assert.equal(archiveResult.status, 200, JSON.stringify(archiveResult.body));
    assert.ok([200, 404].includes(archiveGrade.status), JSON.stringify(archiveGrade.body));
    const archivedState = (await admin.query("SELECT archived_at, work_id FROM family_syllabus_items WHERE id=$1", [archiveRace.id])).rows[0];
    assert.ok(archivedState.archived_at, "the archive operation wins or follows the grade, but the item ends archived");
    const workCountAfter = (await admin.query("SELECT count(*)::int n FROM family_work")).rows[0].n;
    if (archiveGrade.status === 200) {
      assert.ok(archivedState.work_id, "a grade that wins remains linked after archive");
      assert.equal(archivedState.work_id, archiveGrade.body.data.grade.workId);
      assert.equal(workCountAfter, workCountBefore + 1, "a successful concurrent grade commits exactly one work row");
    } else {
      assert.equal(archivedState.work_id, null, "an archive that wins prevents grading");
      assert.equal(workCountAfter, workCountBefore, "a refused concurrent grade leaves no work row");
    }
  });

  it("the database refuses what the API would: no delete, no address without https, forced row-level security", async () => {
    const own = new pg.Client(db.appUrl); await own.connect();
    try {
      await assert.rejects(own.query("DELETE FROM family_resources"), /permission denied/);
      await assert.rejects(own.query("DELETE FROM family_syllabus_items"), /permission denied/);
    } finally { await own.end(); }
    await assert.rejects(admin.query("INSERT INTO family_resources(family_id, learner_id, title, url, created_by) SELECT family_id, id, 'x', 'http://x.org', created_by FROM family_learners LIMIT 1"), /family_resources_url_check/);
    const { rows } = await admin.query("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname IN ('family_resources','family_syllabus_items')");
    assert.equal(rows.length, 2); for (const r of rows) assert.ok(r.relrowsecurity && r.relforcerowsecurity);
  });
});
