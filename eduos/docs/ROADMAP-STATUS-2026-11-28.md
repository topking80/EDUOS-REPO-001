# EduOS roadmap status, 28 November 2026

> **Superseded** by [`ROADMAP-STATUS-2026-11-30.md`](ROADMAP-STATUS-2026-11-30.md) for current status. This file stays as the record of 28–29 November.

This doc measures progress against the roadmap in the 27 November comprehensive repository audit (§7, phases 1–6, and §8, immediate actions). It counts completed and tested capabilities, not merged PRs. Main is the source of truth: at the time of writing, every CI and CodeQL check on main passes.

## Summary

| Phase | Status |
|---|---|
| 1. Security closure | **Complete**, except guardian custody verification |
| 2. Core application completion | Not started under this roadmap. Earlier student-app work covers part of the student list |
| 3. School operations | Audit document merged (#231); no build work yet |
| 4. Education ecosystem | Not started under this roadmap |
| 5. Infrastructure and integrations | Plans and evaluations only (#240 Class Share and media playback; #236 and #254 open-source evaluations) |
| 6. National release | Not started |

## Phase 1: security closure

| Audit item | Evidence |
|---|---|
| Complete outstanding RLS work | Per-student row security on intervention cases (db/176), family messages and guardian invitations (#242, db/177), attendance (#243, db/178), the student directory (#244, db/179), family links and teacher rosters (#245, db/180), consents and club media (#246, db/181). Staff read students at their own school only (#248, db/183). `test/integration/rls-coverage.test.js` (#241) fails CI if any table lets the runtime role read student rows district- or school-wide. One reviewed exception remains: `eden_consent_exceptions`, which is limited to the EDEN agent, the superintendent and the student's own principal |
| Resolve grade-release privacy | Grades a teacher hasn't returned are hidden from learners and families (db/174) |
| Assignment submission visibility (historical finding) | Learners see only their own submissions (db/173) |
| Validate guardian authorization | Invitations are verified and single-use (#242). A principal can revoke and restore a guardian link with a reason, and only a pending invitation can activate one (#247, db/182). **Open:** custody verification |
| Complete security regression testing | Route inventory: every route needs a session or a reviewed exception; no-store by default (#249). Secrets removed before AI calls (#250). Hostile-content fixtures for Christie (#251). Count-only redaction records (#252). Concurrency bursts, which fixed a quiz attempt that could be submitted 8 times at once (#253, db/185) |
| Verify boundaries with the runtime database role | Integration tests run as the non-owner, non-BYPASSRLS runtime role against real PostgreSQL |
| 2026-11-29 audit, High 1: stored provider secrets | **SEC-02 delivered** (db/195). The runtime role has column-level SELECT that leaves out every stored secret (payment processors, livestream, SIS/Canvas client secret and tokens, sports connectors); it can still write them. One record's ciphertext is read only through a district-scoped definer, just before the API decrypts it. `test/integration/sealed-secrets.test.js` also fails on any new secret-looking column the role can read. **High 2, SEC-03 delivered** (db/196): only a superintendent or principal can create or change stream seasons and event streams, in the database as well as the API; `test/integration/stream-write-policies.test.js`. **High 3, SEC-04 delivered** (#296): grants come only from `runtime_grants.template.sql`, which revokes everything from the runtime role first; `migrate.js` strips a stray `eduos_app` that isn't the runtime role; no new migration may grant. **Medium, duplicate migration numbers 083 and 086, DB-01:** new duplicates were already refused (`test/migration-numbering.test.js`); `test/integration/migration-duplicate-order.test.js` now shows each pair gives the identical schema in either order, so upgraded databases that applied them in merge order match new ones. **Medium, student ID in the physical-clearance audit log, SEC-05 delivered:** new clearance and Health Office break-glass audit events name the record (clearance, emergency grant), not the learner, so audit readers such as IT can't tie a learner to health information; events written before it lose the student ID too (SEC-06, db/198, approved by the district owner: a one-time owner-run edit inside the migration's transaction, each edited row marked `redacted=student_id`). **Medium, Flutter stream viewer and pass purchase, MOB-STREAM-01 delivered:** the family Tickets screen labels livestream and season passes (bought like any ticket, through the district's payment page) and adds Watch stream, which asks EduOS for access and says why when it's refused; it plays no video, because EduOS doesn't connect to a streaming service yet. All items from the 2026-11-29 audit are now delivered |

Test counts over this work: integration 721 → 733, unit 1,050 → 1,080.

Still open from `docs/RUFLO-BUGHUNTER-CAPABILITY-AUDIT.md`:
- **OPS-02:** a CI run with optional integrations absent.
- **OPS-03:** an authorized staging-only scan under a signed scope.

Neither blocks Phase 2.

## Audit §8: immediate actions

| # | Action | Status |
|---|---|---|
| 1 | Finish main CI and CodeQL | Done: green |
| 2 | Revalidate the two historical privacy findings | Done (db/173, db/174) |
| 3 | Security remediation PRs for the remaining RLS exceptions | Done (#241–#248) |
| 4 | Complete the three application audits | Done: #229, #230 and #231 merged |
| 5 | Turn audit findings into implementation PRs | **Not started** |
| 6 | Reconcile outstanding branches against main | **In progress:** see below |
| 7 | Release-readiness dashboard | **Not started.** This doc is the interim record |

The audit also asked every PR to state the apps, endpoints, migrations, authorization rules, tests and release dependencies it affects. **#255** adds a PR template that asks for exactly these, with the governance checklist.

## Branches not merged into main (43, plus the #231 branch)

- **22 are safe to delete.** Each one's PR was merged and the branch is unchanged since, so it can be restored from the PR. They can't be deleted from the agent session, so they need to be removed in GitHub. Turning on "Automatically delete head branches" prevents a new backlog.
- **7 have commits after their PR merged.** Check each before deleting: `tc/12-preservation-fund-r2`, `feat/clubs-sports-classrooms`, `feat/classrooms-seating-bell`, `feature/federation-jurisdiction-registry`, `security/district-ai-privacy-controls`, `feat/twilio-verified-sms`, `feat/37.7-commerce-sandbox`.
- **6 had their PR closed without merging:** `ui/02-school-theme`, `feat/notification-smtp-consent`, `audit/timeline-runtime-security-gate`, `feature/timeline-authorization-foundation`, `feature/canvas-lti-advantage`, `feature/student-history-time-capsule`.
- **9 never had a PR:** `feat/37.6-leo-edison`, `feat/event-tickets-paid-streams-v2`, `fix/37.7.4-weather-safety`, `fix/37.7.4-weather-safety-r2`, `repair/pr-75-refund-isolation-on-current-main`, `tc/08-archival-storage`, `tc/09-donations`, `tc/10-donation-accounting`, `tc/12-preservation-fund`.

The last three groups need a read-only comparison with main before any decision, to find work that isn't on main yet.

## Phase 2 starting point

Student-app work merged before this roadmap covers part of the audit's student list:
- learning resources catalog (#226)
- day planner (#227)
- grades and progress (#228)
- the Today card (#235)
- help and display settings (#237)

Not yet built from the audit's lists:
- **Nurse:** the biggest gap. Health encounters, emergency care plans, allergy alerts, medication administration, immunization and screening records, parent notification, return-to-class notes, and clinical records with their own permissions and audit.
- **Parent:** native academic progress and child-specific schedules.
- **Teacher:** the daily command center and coverage.
- **Principal and vice principal:** command center, attendance exceptions and discipline workflows.

## Engineering process (ENG), informed by Ponytail

[DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) is an MIT-licensed set of coding-agent instructions, skills and hooks (`@dietrichgebert/ponytail` 5.3.3). It pushes agents to reuse existing code, keep changes small, review a change against the code around it, and audit whole repositories.

Checked from a shallow clone on 2026-11-28 (last commit 2026-11-22):
- **Integrations.** It has 16 hook scripts and configs for Claude Code, Codex, Copilot, Cursor, Gemini and others.
- **Processes.** Some hooks start processes: `execFileSync` in `ponytail-activate.js` and `ponytail-map.js`; `spawn` in `ponytail-mode-tracker.js`, which starts the band import in the background.
- **The band import.** `ponytail-band-import.js` reads Claude Code transcripts (`~/.claude/projects/*.jsonl`) and writes per-project CSVs of cost, tokens and agent time under `~/.config/ponytail/band`. No network calls were found in it. (The band module itself can POST each session's row to a configured webhook; see `docs/AGENT-HOOKS.md`.)
- **Not done.** Its tests weren't run, and this wasn't a full security review. The benchmark figures in its README are the author's own.

**Disposition: adopt the practices in EduOS's own guidance; don't install the hooks yet.** EduOS keeps its existing rules on top: tenant isolation and forced row security, consent, clinical records kept apart, role authorization, accessibility, and the six governance rules. A minimal change never removes a safeguard.

| ID | Work package | Exit evidence |
|---|---|---|
| ENG-01 | Minimal-change engineering standard: reuse existing helpers and patterns; no new dependency, service or abstraction without a stated reason; one item per PR. Written into EduOS's own `AGENTS.md` and contributor guide | `AGENTS.md` and `CONTRIBUTING` updated; the PR template links them; it says explicitly that security, validation, accessibility, error handling, RLS and audit are never trimmed |
| | **ENG-01 to ENG-03 delivered:** `AGENTS.md` (repository root, imported by `CLAUDE.md`), `docs/AUDIT-TEMPLATE.md`, and the PR template's "Callers and regression risk" and "Not verified" headings, tested by `test/pr-template.test.js`. Ponytail text is credited in `docs/THIRD-PARTY-NOTICES.md` | |
| ENG-02 | Repository audit standard: a ranked findings format (severity, file and line, a concrete failure scenario, evidence), with EduOS checks added: RLS on every table, `no_chief_of_staff`, route inventory, CSRF and session order, rate limiters after `requireSession`, grants for new functions, consent and retention | An audit template in `docs/`; one subsystem audited with it as the worked example |
| ENG-03 | Pull-request review standard: trace callers and data flows, analyse regressions, require focused tests for security-sensitive or non-trivial logic, and list anything left unverified | The PR template gains "Callers checked", "Regression risk" and "Not verified" headings; the template test is updated |
| ENG-04 | Agent hook security review: an approved list of agent hooks and tools, with the filesystem and process access of each; banned from production containers, school nodes and CI runners | `docs/AGENT-HOOKS.md` with the review of each Ponytail hook before any is enabled; nothing enabled by this item |
| ENG-05 | Optional developer metrics: evaluate local-only usage reporting (tokens, time, cost) that never collects source code, student information or prompts, and never sends transcripts to a shared EduOS service | A written decision; if adopted, opt-in only and local-only, with what's read and written documented |
| (ENG practices) | Test-first, evidence and receiving-review practices (not ENG-06, which on `main` is reproduction-first diagnosis, #316), borrowed from obra/superpowers (MIT): find the cause before fixing; watch a new test fail for the right reason; no "done" without fresh evidence; check a review comment against the code before acting on it | After the 30 Nov merge with `main`: `AGENTS.md` (main's) gains the test-first and time-of-day rules, the evidence rules under "Running the tests", and "Receiving review" under "Reviewing"; finding the cause is main's ENG-06. The PR template asks bug fixes for the root cause (`test/pr-template.test.js`). Rules only: no superpowers skill, hook or plugin is installed |

**Status (2026-11-29):** ENG-01 to ENG-03 are done: [`AGENTS.md`](../../AGENTS.md) and [`CONTRIBUTING.md`](../../CONTRIBUTING.md) hold the minimal-change standard, [`docs/AUDIT-STANDARD.md`](AUDIT-STANDARD.md) the audit format with HO-01 as its worked example, and the PR template the review headings (checked by `test/pr-template.test.js`). ENG-04 is done: [`docs/AGENT-HOOKS.md`](AGENT-HOOKS.md) reviews each Ponytail hook from source and approves none, and `test/agent-hooks.test.js` keeps hooks out of the repo, containers, school nodes and CI. The review corrects the line above: the band module has an optional webhook that would send each session's first prompt line. ENG-05 is decided: no developer or agent usage metrics are collected, and the band stays unapproved ([`docs/DEVELOPER-METRICS.md`](DEVELOPER-METRICS.md)). All ENG items are closed; no hooks are installed. The superpowers practices (2026-11-30) are done the same way: the practices are written into `AGENTS.md`, and nothing from superpowers is installed.

An example ENG-02 would catch, found while writing CS-04 (#264): in 23 route files, a per-account rate limiter runs before `requireSession`. `req.actor` isn't set yet, so every account shares one counter. Fixing those is a separate SEC item.

## Audit follow-ups (IMP), 2026-11-29

The findings this session's audits left open ([`AUDIT-STANDARD.md`](AUDIT-STANDARD.md)), fixed in this order, each with a test that fails without the fix.

| ID | Finding | Fix |
|---|---|---|
| IMP-01 | The records export missed most record types added since 32.0.53 | `otherRecords`: every other learner table, as the records officer, secrets left out; health office records never included |
| IMP-02 | Deleting records left the learner's photos and documents in the bucket | db/206: files no remaining row points at are queued and removed after the deletion commits; retention retries |
| IMP-03 | The nurse's day list was missing from learners' read reviews | db/207: one read-log row per learner the list showed |
| IMP-04 | Saving Health Office settings reset fields the request left out | Omitted fields keep their value |
| IMP-05 | Two saves of one visit could overwrite each other | db/208: only the fields sent change, under the lock; a stale `updatedAt` is refused (web and Flutter send it) |
| IMP-06 | A co-teacher couldn't grade a colleague's standalone assignment | db/209: co-teachers, named by the assignment's owner |
| IMP-07 | SIS imports outranked later EduOS attendance corrections | Imported marks are observed at `recorded_at`, or the start of that school day |
| IMP-08 | Staff couldn't reach families beyond the first 500 contacts | Thread creation checks that learner's guardians; contacts take `?q=` and `?studentId=`; web search |
| IMP-09 | Adults a guardian added stayed approved for pick-up after the guardian lost standing | db/210: back to pending for school review, passes stopped |

Flutter: done natively too, verified with Flutter 3.24.5 (`flutter analyze --fatal-infos`, `flutter test`): contact search (IMP-08), the IMP-05 save, co-teachers (IMP-06), custody-restriction settings (db/202) and the grading queue's filter. Not built here: the Android APK (no Android SDK in this environment); CI builds it.

## Interface quality (UI), informed by Hallmark

[Nutlope/hallmark](https://github.com/Nutlope/hallmark) (MIT, `hallmark` 2.0.0, by Together AI) is a web-design skill for coding agents. It has a build mode, `audit` (report only), `redesign` (keep the content and wiring, change the visual layer) and `study`.

Checked from a shallow clone on 2026-11-28 (last commit 2026-11-11):
- **Themes.** 50 theme files (`references/themes/*.md`) describe materials, type, colour and components.
- **Browser lint.** `sloplint-render.mjs` renders pages in a local Chrome through `puppeteer` at 8 widths (320, 375, 414, 768, 1024, 1280, 1440 and 1920).
- **Photos.** `photos.json` lists 755 photographs **hot-linked from Wikimedia Commons**, each with its own licence. Most are CC BY-SA 4.0 (405) or CC BY-SA 3.0 (106): attribution is required, and share-alike applies to adapted images. 73 are CC0.
- **Image generation.** `imagegen.mjs` sends prompts to Together AI's image API only when `TOGETHER_API_KEY` is set. It's opt-in, and it's off by default.

**What EduOS already has.**
- Per-school and district-default branding with draft, publish and restore, and editors limited by role (`src/branding-routes.js`, db/011). Publishing is blocked below WCAG AA 4.5:1.
- Display preferences: high contrast, reduced motion and reading spacing.
- axe in the CI browser smoke test.
- REI Cedar is recorded as the reference for design tokens (OSS-11, #266).
- OSS-11 / UI-05 delivered: `design-tokens/eduos-tokens.json` is the one source; `scripts/build-tokens.mjs` generates the web app's and landing page's CSS variables and the Flutter `EduOsTokens`. `test/design-tokens.test.js` fails on stale generated files, hand-copied values (any CSS token definition or Flutter `Color(0x…)` literal elsewhere), or an unrecorded web/Flutter difference. No visual change; the two known differences (primary and accent) are listed for UI-01 to settle.

The web app is plain JavaScript with CSS custom properties, and the apps are Flutter. EduOS has no React, and none is needed.

**Disposition: a design reference; don't install it or let it redesign screens.** Two things stay out of EduOS pages:
- **Hot-linked third-party photos.** Every view would send the learner's IP address to Wikimedia. Any photo EduOS uses is copied in, reviewed and credited.
- **Image generation.** It would send prompts to an outside API, which is third-party data sharing.

| ID | Work package | Exit evidence |
|---|---|---|
| UI-01 | EduOS design standards and visual identity: one written direction for every role's screens (cards, status, hierarchy, density) built on the OSS-11 tokens; EduOS's own identity, not a borrowed theme | A design standards doc; Student, Parent, Teacher, Principal and district screens checked against it |
| UI-02 | School theme presets on the existing branding editor: a small set of approved presets (type pairing, surfaces, accent use) that a school can pick and adjust, still blocked below WCAG AA, still draft, publish and restore, with no change to behaviour | Presets in the branding editor; contrast and motion checks pass for every preset at each display preference; RLS and role limits unchanged |
| UI-03 | Responsive and accessibility quality gate in CI: render key screens at the 8 widths above, checking overflow, contrast, a visible keyboard focus, focus order and reduced motion, on top of the axe run | A CI job that fails on overflow, contrast or focus regressions; baseline screenshots stored as CI artifacts only, with synthetic data |
| | **UI-03 delivered (layout and motion):** the browser smoke test checks every screen at the 8 widths (sideways scrolling, bottom tabs reachable) and with reduced motion asked for (nothing animates), on top of axe and the focus check; a self-test proves both checks catch what they're for. Screenshot baselines are left out: they'd need stored artifacts and add review noise | |
| UI-04 | Safe redesign and audit workflow: audit is report-only; a redesign must keep routes, controls, labels, form fields and event wiring, proven by the existing smoke and widget tests before and after; no agent redesign without a human review | A checklist in the PR template for UI changes; the smoke test's expected-text lists stand as the "nothing removed" proof |
| UI-05 | Web and Flutter consistency: both read the generated OSS-11 tokens, with the same names for status, surface and type roles | A token-parity test between the generated CSS and the Flutter theme. **Delivered** (tokens, generator, parity test); the primary and accent differences wait for UI-01 |

**Boundaries:**
- Browser rendering for UI-03 runs in CI or a developer machine against synthetic data, never against a live district.
- No third-party hosted images, fonts or scripts in EduOS pages.
- Photo use follows each photo's licence, with credits shown.

## Recommended order

1. Merge #255 (PR template) and clear the 22 safe branches.
2. Review the remaining 22 branches read-only against main.
3. Phase 2, starting with the nurse app: clinical records separated from operations under their own row security. The design and threat model are in `docs/HEALTH-OFFICE-ARCHITECTURE.md` (HO-00); slices HO-01 to HO-08 start once it's approved.
4. Build the release-readiness dashboard alongside Phase 2, so each capability is marked complete only with tests and evidence.
5. ENG-01 to ENG-04 as documentation alongside Phase 2; ENG-05 only as a decision. No third-party agent hooks are installed or enabled until ENG-04 approves them.
6. UI-01 and UI-03 first: the standard, and the gate that holds it. Then UI-05 with OSS-11's tokens, then UI-02 and UI-04. The Impeccable review (IMP-01…09, evaluation §13) maps onto these items, adding IMP-04 (a Flutter native audit) and IMP-05 (its detector in CI, offline). Its hooks and live mode wait for ENG-04.
7. Speech (SPEECH-01 and SPEECH-08, evaluation §15): a design and threat model for a district-hosted transcription service, approved before any code, as HO-00 was for health records.

## Native Parent App (decided 2026-11-29)

A first-class native iPhone and Android parent app in the Flutter project, not the web portal in a wrapper. It serves all three education environments (public districts, independent private schools, homeschool families) from one account, each in its own isolated education context (the existing membership switcher); district and private-school views share the school endpoints, homeschool family views are their own phase.

Status words follow ENG-05: *Merged* means on main with CI green and widget tests passing; nothing here is *Verified* on a real iPhone or Android device yet, and that is part of PARENT-09.

| Phase | Deliverable | Status |
|---|---|---|
| PARENT-01 | Grade privacy and authorization blockers (RP-01, RP-02) | **Merged before this plan:** db/173 student-scoped `assignment_submissions` RLS; db/174 held-back grades hidden from learners and families until returned |
| PARENT-02 | Parent dashboard and multi-child navigation | Children tab exists (a card per child: attendance, work due, health, bus). **Shared child switcher merged with PARENT-04 (#309):** Grades and Schedule show the same chosen child, held in memory for the session and cleared on sign-out and on an education-context switch. **Merged (#310):** each child's card opens that child's grades or schedule |
| PARENT-03 | Native Grades & Progress | **Merged (#308):** Grades tab, child picker, the learner Grades screen asked for the chosen child, family wording, no learner-only actions |
| PARENT-04 | Native Schedule and calendar | **Merged (#309):** Schedule tab (first under More), the learner's Schedule screen asked for the chosen child, week by week in school time, no-school days and club events |
| PARENT-05 | Messaging and notifications | Messages and Alerts tabs exist; gaps to audit |
| PARENT-06 | Transportation, attendance and lunchroom | Arrival and Pick-up exist. **Attendance acknowledgement merged (#311):** each child's card lists absences and late arrivals waiting for the family, acknowledged one by one (the endpoint existed; the summary now carries record ids). **Lunchroom needs a decision:** EduOS has no family-facing meal data today (meal service is a staff work queue); menus, meal accounts and balances, and meal-benefit status, which is confidential, would be new |
| PARENT-07 | Payments, forms and permissions | Payments exist in the app (Tickets: checkout, receipts and payment history; stream passes, #304). **Permission slips merged (#315)** and, merged in #319, **club sign-up approval, sports sharing (MaxPreps, Hudl and the athletic association) and well-being check-in consent**: one Forms tab for everything a family signs or agrees to. Nothing in it is queued offline |
| PARENT-08 | Homeschool and private-school family experience | **Planned:** requirements brief `docs/product/parent-08-family-contexts.md` (ENG-04) with seven slices (environment switcher; private-school guardian; tuition statement; homeschool read; homeschool record; paying tuition in the app and homeschool learner sign-in, each needing server work and its own design first). Decisions recorded 2026-11-30. The Flutter app has no non-district environment yet |
| PARENT-09 | Accessibility, security and production release audit | Open |

Standing requirements carried forward: no bus-driver GPS tracking, no camera access, nothing stored in browser localStorage, and the six governance rules in the PR template.
