// The PR template asks every change for what the Nov 27 repository audit
// requires (apps, endpoints, migrations, authorization, tests, release
// dependencies) and carries the governance checklist, so those prompts
// can't be dropped by accident.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const template = readFileSync(new URL("../../.github/pull_request_template.md", import.meta.url), "utf8");

test("the PR template asks for every field the audit requires", () => {
  for (const heading of ["What and why", "Applications affected", "API endpoints", "Database migrations", "Authorization rules", "Tests",
    // ENG-03: the review standard's two questions.
    "Callers and regression risk", "Not verified", "Release dependencies", "Governance checklist"])
    assert.match(template, new RegExp(`^## ${heading}$`, "m"), heading);
  for (const app of ["Student", "Parent / guardian", "Teacher", "Principal", "Vice principal", "Nurse", "Maintenance", "Bus driver", "SRO / safety"])
    assert.ok(template.includes(`- [ ] ${app}`), app);
});

test("the governance checklist keeps every standing rule", () => {
  for (const rule of [
    "No vendor gets unrestricted student-data access.",
    "No external grade changes without district authorization.",
    "No weakening of existing RLS or school boundaries.",
    "No automatic student transfers.",
    "No unapproved third-party data sharing.",
    "No compliance claims without documented evidence and appropriate review.",
    "No GPS tracking of bus drivers",
  ]) assert.ok(template.includes(rule), rule);
});

// ENG-01/02: the working rules and the audit template exist, keep the "never cut" rules, and credit what they adapt.
test("AGENTS.md and the audit template keep the never-cut rules and their attribution", () => {
  const agents = readFileSync(new URL("../../AGENTS.md", import.meta.url), "utf8");
  const audit = readFileSync(new URL("../docs/AUDIT-TEMPLATE.md", import.meta.url), "utf8");
  const notices = readFileSync(new URL("../docs/THIRD-PARTY-NOTICES.md", import.meta.url), "utf8");
  for (const must of ["## Never cut", "FORCE ROW LEVEL SECURITY", "after** `requireSession`", "eduos_is_table_owner()", "facial recognition", "voiceprints", "negative** test"])
    assert.ok(agents.includes(must), must);
  for (const must of ["## 2. Look for", "EduOS checks", "concrete case", "Not checked"]) assert.ok(audit.includes(must), must);
  for (const doc of [agents, audit]) assert.ok(doc.includes("Ponytail") && doc.includes("THIRD-PARTY-NOTICES.md"));
  assert.ok(notices.includes("Copyright (c) 2026 DietrichGebert") && notices.includes("MIT License"));
  assert.match(readFileSync(new URL("../../CLAUDE.md", import.meta.url), "utf8"), /@AGENTS\.md/);
});

// A bug fix names its root cause; UI changes go through DESIGN.md.
test("the PR template asks a bug fix for its root cause, and AGENTS.md links DESIGN.md", () => {
  assert.ok(template.includes("**Root cause:**"));
  assert.ok(readFileSync(new URL("../../AGENTS.md", import.meta.url), "utf8").includes("[`DESIGN.md`](DESIGN.md)"));
});
