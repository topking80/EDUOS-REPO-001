<!--
EduOS pull request. Fill in every section; write "None" where nothing applies.
A section left blank is a review question, not an answer. Progress is measured
by completed, tested capabilities, not by merged PRs (repository audit, Nov 27).

How to make the change: AGENTS.md (smallest change that works, one item per PR).
Security, validation, accessibility, error handling, RLS and audit are never
trimmed to make a change smaller. Findings use eduos/docs/AUDIT-STANDARD.md.
-->

## What and why

<!-- One or two sentences: the capability, the finding it closes, or the bug it fixes. Link the roadmap item (e.g. SEC-07, LRH-08, Phase 2 nurse). -->

**Roadmap item:**
**Root cause:** <!-- bug fixes: where the wrong value starts, and how you found it (AGENTS.md "Find the cause before you fix"); otherwise None -->
**Status after merge:** <!-- complete and tested | partial (what's left) | plan or audit only -->

## Applications affected

<!-- Tick each app whose behaviour or data changes, and say how (web, Flutter, both). -->

- [ ] Student
- [ ] Parent / guardian
- [ ] Teacher
- [ ] Principal
- [ ] Vice principal
- [ ] Nurse
- [ ] Superintendent / district
- [ ] Maintenance
- [ ] Bus driver
- [ ] SRO / safety
- [ ] Homeschool / private school
- [ ] Devices, kiosks, EDEN nodes, integrations
- [ ] None (docs, CI or tooling only)

## API endpoints

<!-- New or changed routes, with method and path. Each new route needs a session guard, or an entry in the PUBLIC list of test/route-inventory.test.js (docs/API-ROUTE-INVENTORY.md). -->

## Database migrations

<!-- db/NNN_*.sql files, and whether each one is safe on a populated database and on upgrade (test/integration/upgrade-path.test.js). Grants added to db/runtime_grants.template.sql. -->

## Authorization rules

<!-- Roles, row-level security policies and definer functions added or changed. Who can now read or write what, at which scope (own record, roster, school, district). Confirm nothing widens an existing boundary. -->

## Tests

<!-- What proves it works: unit, integration against real PostgreSQL as the runtime role, e2e/axe, Flutter. Include a negative test for every new permission. Paste local results. -->

- Unit:
- Integration:
- Other:
- Fails without the fix: <!-- for a bug fix: yes, checked by running the new test without the change -->

## Callers checked

<!-- Every caller of what you changed (routes, definers, triggers, other modules, the web and Flutter clients), and the data it feeds. Name them; "searched for X" with the result is enough. -->

## Regression risk

<!-- What could break, for whom, and what covers it. Name any behaviour that changes on purpose, and any existing test you updated because it encoded the old rule. -->

## Not verified

<!-- What you didn't run or check (a client, a platform, load, an upgrade path), and anything you noticed but left for another PR. -->

## Release dependencies

<!-- Config or environment flags, feature switches, external services, data backfills, mobile releases or other PRs this needs or blocks. -->

## Governance checklist

- [ ] No vendor gets unrestricted student-data access.
- [ ] No external grade changes without district authorization.
- [ ] No weakening of existing RLS or school boundaries.
- [ ] No automatic student transfers.
- [ ] No unapproved third-party data sharing.
- [ ] No compliance claims without documented evidence and appropriate review.
- [ ] No GPS tracking of bus drivers; no camera access (getUserMedia); the web app stores nothing in localStorage.
- [ ] No secrets or real credentials in the change; test credentials are generated at runtime.
