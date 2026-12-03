import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import fs from "node:fs";

const root = new URL('../', import.meta.url);

test('37.1 staff workspace is reachable from all intended staff role tabs', async () => {
  const app = await readFile(new URL('public/app/app.js', root), 'utf8');
  // A vice principal gets every principal tab (db/121), staffing included.
  assert.match(app, /const tabsFor = \(\) => isVP\(\) \? \[\.\.\.ROLE_TABS\.vice_principal, \.\.\.ROLE_TABS\.principal\]/);
  for (const role of ['teacher','principal','superintendent','counselor','nurse','maintenance','lunch_staff']) {
    const line = app.split('\n').find(x => x.startsWith(`  ${role}:`));
    assert.ok(line, `${role} role tab definition exists`);
    assert.match(line, /\["staffing", "Staffing", "people"\]/, `${role} can open staffing`);
  }
  assert.match(app, /VIEWS\.staffing = async \(\) =>/);
  assert.match(app, /api\.get\("\/api\/staff-management"\)/);
});

test('37.1 staffing UI calls the authenticated API workflows and exposes no medical free-text field', async () => {
  const app = await readFile(new URL('public/app/app.js', root), 'utf8');
  assert.match(app, /\/api\/staff-management\/absences/);
  assert.match(app, /\/api\/staff-management\/coverage/);
  assert.match(app, /\/api\/staff-management\/absences\/\$\{id\}\/review/);
  assert.match(app, /\/api\/staff-management\/coverage\/\$\{id\}\/decision/);
  assert.match(app, /Do not include medical details or sensitive personal information/);
  assert.doesNotMatch(app, /medicalNotes|diagnosis|illnessDetails/);
});

test('37.1 staffing actions validate intervals and use API client with CSRF handling', async () => {
  const app = await readFile(new URL('public/app/app.js', root), 'utf8');
  assert.match(app, /end\.input\.value < start\.input\.value/);
  assert.match(app, /to\.input\.value<=from\.input\.value/);
  assert.match(app, /api\.post\("\/api\/staff-management\/absences"/);
  assert.match(app, /api\.post\("\/api\/staff-management\/coverage"/);
});

test('counselor case notes follow the selected student and refresh on selection', async () => {
  const app = await readFile(new URL('public/app/app.js', root), 'utf8');
  assert.match(app, /state\.caseNoteStudentId = noteStudent\.value;\s*go\("interventions", \{ push: false \}\)/);
  assert.match(app, /case-notes\?studentId=\$\{encodeURIComponent\(caseNoteStudentId\)\}/);
  assert.match(app, /noteStudent\.value = caseNoteStudentId/);
});

// Audit: coverage requests are created 'pending' (032_district_staff_management),
// so that's the status the decision buttons must appear for.
test("web staffing offers decisions for pending coverage and a school picker for district leads", () => {
  const ui = fs.readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
  const sql = fs.readFileSync(new URL("../db/032_district_staff_management.sql", import.meta.url), "utf8");
  assert.match(sql, /substitute_coverage_requests[\s\S]*status text NOT NULL DEFAULT 'pending'/);
  assert.match(ui, /staffLead\(\) && \["pending","approved"\]\.includes\(c\.status\)/);
  assert.doesNotMatch(ui, /\["requested","approved"\]\.includes\(c\.status\)/);
  assert.match(ui, /const staffDistrict = \(\) => \["superintendent", "it_admin"\]\.includes\(state\.me\?\.role\) && !state\.me\?\.schoolId/);
});

test("APP-15 web coverage UI uses safe optional payloads and protects completion timing", () => {
  const ui = fs.readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
  assert.match(ui, /\/api\/substitute-coverage\/shifts\?mode=open/);
  assert.match(ui, /Someone already took this shift\./);
  assert.match(ui, /You already have a shift at that time\./);
  assert.match(ui, /disabled: completeDisabled/);
  assert.match(ui, /const endsAt = Date\.parse\(shift\.endsAt\)/);
  assert.match(ui, /const completeDisabled = !Number\.isFinite\(endsAt\) \|\| endsAt > Date\.now\(\)/);
  assert.match(ui, /start\.node\.hidden = !custom/);
  assert.match(ui, /end\.node\.hidden = !custom/);
  assert.match(ui, /\.\.\.\(custom \? \{startTime:start\.input\.value, endTime:end\.input\.value\} : \{\}\)/);
  assert.match(ui, /location\.input\.value\.trim\(\) \? \{locationLabel:/);
  assert.match(ui, /notes\.input\.value\.trim\(\) \? \{handoffNotes:/);
  assert.match(ui, /if \(lead && !absent\.value\) return toast\("Choose a staff member\."\)/);
  assert.match(ui, /\.\.\.\(lead \? \{absentUserId:absent\.value\} : \{absentUserId:state\.me\?\.userId\}\)/);
  assert.match(ui, /kind === "own" && shift\.status === "open"/);
  assert.match(ui, /Awaiting completion by the school office/);
});

test("APP-08 web support hides counselor notes from other roles and validates dates", async () => {
  const app = await readFile(new URL('public/app/app.js', root), 'utf8');
  const view = app.slice(app.indexOf('const interventionBody = values =>'), app.indexOf('async function substituteCoverageView'));
  assert.match(view, /const interventionBody = values => Object\.fromEntries\([\s\S]{0,100}Object\.entries\(values\)\.filter\(/);
  assert.match(view, /if \(counselor && caseNoteStudentId\) \{[\s\S]*?api\.get\(/);
  assert.match(view, /role === "counselor"/);
  assert.match(view, /nextStatus === "assigned" && !assignee\.value/);
  assert.match(view, /nextStatus === "assigned" && assignee\.value \? \{ assignedTo: assignee\.value \} : \{\}/);
  assert.match(view, /if \(interventionsWriteBusy\) return false;[\s\S]*?interventionsWriteBusy = true;/);
  assert.match(view, /await go\("interventions", \{ push: false \}\)/);
  assert.match(view, /finally \{\s*interventionsWriteBusy = false;/);
  assert.match(view, /reviewDate\.input\.value < startDate\.input\.value/);
  assert.match(view, /return toast\("Add an outcome before this change\."\)/);
  assert.match(view, /endedAt <= startedAt/);
  assert.match(view, /item\.status === "active" \? h\("form"/);
  assert.match(view, /startedAt\.toISOString\(\)/);
  assert.match(view, /h\("h3", \{\}, "Confidential counselor case notes"\)/);
  assert.ok(view.includes('`${session.sessionKind.replaceAll("_", " ")} · ${fmtDay(session.startedAt)}`'));
  assert.doesNotMatch(view, /session\.session_kind|session\.started_at/);
});
