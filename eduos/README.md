# EduOS District Edition 37.7.4

**Package version 37.7.4.** Work merged since 37.7.4 is listed under "What's in it", with links to each
feature's document. The release notes for 37.7.x are `RELEASE-NOTES-37.7.*.md`, and the older sections
under "Release history" are kept as they were written.

## What's in it

EduOS serves three kinds of school, each kept apart by the database, through one sign-in. A person can hold
roles in several of them and switch between them.

**School districts**
- Every role has its own home and app: superintendent, principal, vice principal, teacher, coach, counselor,
  nurse, librarian, bus driver, SRO, IT, operations staff, families and students.
- **Learning:** courses, lessons, assignments, quizzes, a weighted gradebook in which ungraded work never
  counts as zero, explainable standards mastery, and the Christie tutor (approved content only).
- **School safety:** lockdown, shelter and evacuation with roll call and reunification, and car pick-up
  verification. Weather alerts only prompt; a person still starts a shelter (`docs/WEATHER-ALERTS.md`).
- **Operations:** arrival and transportation handoff, the school-day command center, staffing and coverage,
  library circulation, clubs and sports (eligibility, physicals, Arbiter links), event tickets and commerce.
- **Student history and Time Capsules:**
  - families and schools add items, and capsules hold them for later;
  - media goes to S3-compatible storage with malware scanning (`docs/STUDENT-HISTORY-TIME-CAPSULES.md`,
    `docs/MEDIA-STORAGE.md`);
  - preservation, donations and the preservation fund (`docs/HISTORY-PRESERVATION.md`).
- **Records between districts:** a signed history transfer file. Districts on the same deployment can deliver it
  online instead, and the receiving district still accepts each item (`docs/HISTORY-TRANSFER.md`).
- **Integrations:**
  - SIS import and scheduled sync;
  - LTI 1.3 and Canvas;
  - an app catalog with district approval and licences;
  - webhooks;
  - external AI, which is off unless the district allows it (`docs/AI-PROVIDER-EGRESS.md`).
- **Offline schools (EDEN):**
  - school nodes keep a school running when the district link is down;
  - only aggregate counts leave a school;
  - a partner school can take over in a failover (`docs/EDEN-32.7.0.md`, `deploy/school-node/`).

**Homeschool families and private schools** (`docs/product/homeschool-private-school-hub-plan.md`)
- **Homeschool families:**
  - adults with set authority over each learner;
  - courses, attendance and instructional time, work samples and reading lists;
  - progress reports and transcripts labelled as family records;
  - invite-only, adult-only co-ops with moderated posts.
- **Private schools:**
  - verified by the platform, with campuses;
  - admissions, classes, attendance and report cards;
  - tuition and billing with a second person on every step that moves money;
  - messages between a learner's guardians and the staff who work with them.
- **Learner transfers:** families, private schools and districts can send a learner's records to each other.
  A guardian releases them, the receiver accepts explicitly, and nothing moves on its own
  (`docs/product/hsp-06-learner-transfers.md`, `hsp-06c-district-transfers.md`).
- **Compliance planning:** templates published by the platform, each with its sources and a named reviewer, or
  a family's or school's own targets. A planning aid only: EduOS files nothing with any agency
  (`docs/product/hsp-06b-compliance-profiles.md`).

**Federation (Master Control)**
- Master Control runs across districts and nodes:
  - delegated authority and identity federation;
  - signed policy bundles;
  - jurisdiction rules;
  - an exchange gateway that carries aggregate reports only;
  - signed sports eligibility attestations.
- It has its own audit chain, security operations, monitoring and restore checks (`../docs/architecture/federation/`,
  `docs/OPERATIONS-FEDERATION.md`).

**Apps**
- **Web:** the web app, and the installable phone app at `/app/`.
- **Native:** the Flutter app for phones, tablets and desktop (`mobile/flutter/README.md`; every tab is native,
  and a test checks every server address it calls).
- **Roku:** a look-only Roku TV channel where families view their Time Capsules and school history (`clients/roku/`).

**Planned:** an offline learning-resource library built natively from Project NOMAD's capabilities. It's waiting
on approval of the architecture and a licence review (`docs/PROJECT-NOMAD-CAPABILITY-EXTRACTION-INTEGRATION-PLAN.md`).

## Security model

- PostgreSQL row-level security is forced on every tenant table.
- The API runs as a non-owner runtime role without BYPASSRLS, and refuses to start otherwise.
- Every session carries one context: a district, a family or a private school. Database policies key on it.
- Writes that cross a boundary (transfers, co-ops, deliveries) go through definer functions that re-check the
  session and are audited.
- Details: `SECURITY.md`, `docs/security/district-governance-feature-acceptance.md`, `docs/MIGRATIONS.md`.

## Run and test

- **Try it:** `make up` starts everything with a local sign-in provider and a demo district (`GETTING-STARTED.md`).
- **Unit tests:** `npm test`.
- **Database tests:** `EDUOS_TEST_PG_URL=postgres://<superuser>@<host>/postgres npm run test:integration` runs the
  suite against real PostgreSQL as the runtime role.
- **Browser tests:** `make smoke-browser` (axe accessibility scans included).
- **Mobile app:** in `mobile/flutter`, run `flutter analyze` and `flutter test` (Flutter 3.47.9, as in CI).
- **Deploying:** see "Deploy with Docker Compose" and "Without Docker" below.

## Release history

**Historical summary (37.7.4 and earlier):** This README's detailed feature inventory below is historical context, not a complete inventory of changes through 37.7.4. Consult `RELEASE-NOTES-37.7.4.md` for the weather-warning safety fixes, `RELEASE-NOTES-37.7.3.md` for the broken-connections audit fixes, `RELEASE-NOTES-37.7.2.md` for the notification reliability and release-audit fixes, `RELEASE-NOTES-37.7.1.md` for district payment providers, and `RELEASE-NOTES-37.7.0.md` (plus `RELEASE-NOTES-37.5.0.md` for monitoring additions) for earlier changes and deployment requirements.

**32.7.0. Offline school nodes, the aggregation gate, EDEN and DECN.**
- **School node:** a small box at each school (Pi 5-class profile; arm64 not
  yet tested on hardware). It runs one school's EduOS, so attendance, bus
  check-ins, SafetyOS roll call, pick-up, Christie and gradebook reads keep
  working when the district uplink is down. Writes merge append-only, ordered
  by when they were observed.
- **Aggregation gate:** only allowlisted count tables leave a school. The
  minimum cell size is 5, with complementary suppression verified by linear
  algebra and an identifier scan. It is enforced at the single egress point
  and again at the hub, with leak tests. Consent-gated record transfers are
  off by default.
- **EDEN:** root → district → school under one trust root. Node identity is
  signed (Ed25519 and ML-DSA-65 certificates, signed and replay-proof requests); it is not
  mTLS. Versioned, signed bundles go down and gated aggregates go up.
- **DECN:** a partner school holds a sealed minimum continuity package. The
  superintendent authorizes a time-limited failover, handback is automatic,
  and the partner purges its copy. All of it is audited.
- **Phones:** an encrypted (non-extractable key) 24-hour queue for roll call,
  check-ins and attendance. Nothing else is cached.
- **Admin/IT:** a Nodes screen and a school-node status screen.
- Historical 32.7.0 documents: `FIX-REPORT-32.7.0.md`, **`docs/EDEN-32.7.0.md`** (design and
  what is simulated vs proven) and `docs/UPGRADING-32.7.0.md`. School-node
  install: `deploy/school-node/`. Local simulation: `make eden-sim`.

**32.6.0. Learning core, assessments and the first step of EDAL.**
- **Learning core:**
  - Courses, units and lessons tagged with standards.
  - Assignments with rubrics and teacher feedback.
  - A weighted gradebook. Ungraded work never counts as zero, and missing
    work is flagged.
  - An **explainable per-standard mastery model** that shows every piece of
    evidence and its share of the result. It makes no predictions or
    rankings.
- **Assessments:**
  - Multiple-choice, numeric and short-answer quizzes. They are auto-scored,
    and the teacher reviews anything that can't be.
  - Accommodations: extra time and on-device read-aloud.
  - Attempts and a retake policy. Keys are kept from learners until their
    last attempt.
- **Primary sources:** real public-domain items linked to the Library of
  Congress and the National Archives only, with guiding questions.
- **Christie** gives hints from approved lesson text only.
- **EDAL:** a tamper-evident, append-only hash chain for final grades,
  credentials and mastery milestones, with a verify endpoint, per-record
  proofs, checkpoints and a CLI (`npm run edal:verify`). **It is not a
  blockchain**, and external anchoring is a documented plan only.
- **Family "Grades & progress"** for linked children only.
- Documents: `FIX-REPORT-32.6.0.md` and **`docs/UPGRADING-32.6.0.md`**
  (migration 014, EDAL operations, the anchoring plan).

**32.5.0. SafetyOS (lockdown / emergency) and car pick-up verification.**
- **SafetyOS:** staff start a lockdown, shelter, evacuate or hold alert in two
  steps with a drill / real flag. Every role app at the school, bus drivers
  included, switches to a full-screen state. Teachers take roll call; leaders
  get a live accountability board, reunification and all clear. Families get a
  generic in-app notice about their own child only. The event log is
  append-only and audited. No student location is tracked. Transport shows only
  the bus's position from the driver's phone during an active run; that run's
  guardians and school leaders can see it, and it is cleared when the run ends.
  No facial recognition, cameras or threat scoring.
- **Car pick-up:** guardian and authorized-adult passes (QR + code, hash only),
  staff verify the pass plus a photo ID, custody and do-not-release flags
  (do-not-release blocks and alerts the office), early dismissal, school
  approval of new adults and an audited release log.
- School time zones, retention for the role-app tables, in-app dialogs.
- Documents: `FIX-REPORT-32.5.0.md` and **`docs/UPGRADING-32.5.0.md`**
  (migration 013, school time zone, new env vars, qrcode dependency).

**32.4.0. Mobile role apps, real transport, the Christie tutor and the Comms Hub.**
- An installable, dark, phone-first app at `/app/` for students, teachers,
  families, administrators and the new **bus driver** role, with bottom tabs
  and per-school branding.
- **Transport:** drivers record check-ins at stops, and guardians see their own
  children's check-ins and get alerts. The only location is the bus's position
  from the driver's phone during an active run; that run's guardians and school
  leaders can see it, and it is cleared when the run ends. No student location.
- **Christie:** a hint-first tutor that uses approved content only. Turns are
  stored and audited, and teachers review sessions. It runs a local
  deterministic provider by default; an external adapter is optional, gated
  by env vars, and redacted. No external AI calls by default.
- **Comms Hub:** announcements, family and staff threads with read receipts,
  moderation, and a notification outbox. Email, SMS and push adapters are off
  by default (`docs/PUSH.md`). Students have no private messages with adults.
- Documents: `FIX-REPORT-32.4.0.md` and **`docs/UPGRADING-32.4.0.md`**
  (migration 012, driver role, optional env vars, notify job).

**32.3.0. School branding: mascots, school colors and icon displays.**
- Each school designs its own look in the **School branding** tab (principals
  for their school; superintendents and IT admins for any school and a
  district default):
  - mascot upload (PNG/JPG/WebP/SVG, re-encoded or strictly sanitized);
  - primary, secondary and accent colors, a safe font and a motto;
  - tile presets (Mascot classic, Bold colors, Minimal) and per-tile shape,
    colors, icon, label and visibility;
  - live previews for teacher, student, young student (K-2) and parent;
  - draft, publish, version history, restore and reset.
- **WCAG AA guardrails:** live contrast checks with suggested shades. The
  server refuses to publish text that fails AA. There is a per-user
  high-contrast theme, and `prefers-contrast`, `forced-colors` and
  reduced motion are respected.
- The published branding appears in the header, on every Home, on launcher
  tiles, in the K-2 view, in the guardian portal and on the sign-in page, and
  provides the per-school favicon and PWA manifest. People in several schools
  see the school they have selected.
- Documents: `FIX-REPORT-32.3.0.md` (what changed and how it was verified) and
  **`docs/UPGRADING-32.3.0.md`** (operator actions: migration 011, sharp, two
  optional env vars).

**32.2.0. No product limits, district resource mesh, and a home for every role.**
- **No product limits.** There is no fixed maximum number of schools, students,
  users, webhooks or apps. Lists are paged, and the audit export streams every
  event. SIS imports have no row cap: 50,000 students import in one batch in
  about 2.5 s. Districts can set their own caps, which are unlimited by default.
  Security limits (sign-in, invitation, body size, session) are kept and
  configurable. See `docs/LIMITS.md`.
- **Apps bought once, used everywhere.** The district app catalog records each
  app's licenses (seat-limited or unlimited, with terms) and who can use it:
  the whole district, or chosen schools, grades and roles. Schools can share
  apps they bought. Principals request apps and the district decides. A
  launcher serves teachers, students and families and supports web links,
  OIDC SSO and **LTI 1.3**. Privacy gates check the DPA status and COPPA
  flag. PostgreSQL RLS keeps sharing from ever widening student-data access
  across schools.
- **New IT admin role** for district systems, without student-record access.
- **A Home screen for every role.** Superintendent, IT admin, principal,
  teacher, student (a simplified version for grades K–2) and guardian each get
  a Home with "What needs attention". The layout is responsive, and axe-core
  WCAG 2.1 AA scans passed with 0 violations at the time. What is checked on
  every change now, and what still needs manual review, is in
  [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md).

Documents for this release:
- What changed, measured and verified: `FIX-REPORT-32.2.0.md`
- **Operator actions**: `docs/UPGRADING-32.2.0.md`

**32.1.0, working platform.** One command (`make up`) now
starts the complete stack with a local sign-in provider and a seeded demo
district. **Start here: `GETTING-STARTED.md`.**
- Every core flow works end to end in the browser and is covered by an automated
  smoke test (`make smoke`, `make smoke-browser`, and CI in `.github/workflows/ci.yml`).
  Covered flows: sign-in, administration (schools, people, roles), rosters,
  draft/publish assignments, guardian invitations, SIS CSV import, webhooks, audit,
  FERPA export/delete, retention and metrics.
- Production setup: `npm run db:bootstrap` creates the district and the first
  superintendent. Administration API and UI; configurable edge network and ports.
- Fixes: impossible dates are rejected; the login rate limit no longer locks out
  a school behind one NAT address; pg 9 client concurrency; the parent "Submit
  work" button is gone; guardian invitation links now work.

Documents for this release:
- What changed: `FIX-REPORT-32.1.0.md`
- **Operator actions**: `docs/UPGRADING-32.1.0.md`

**32.0.54, edge hardening follow-up.**
- Edge images no longer contain committed password hashes or SSH keys. They
  are supplied at build time, and the build fails on missing values or
  placeholders.
- The student kiosk account has no admin rights.
- The un-hardened `platform/edge-runtime-reference` copy is deprecated.
- The API refuses to start against an unmigrated database.

Documents for this release:
- What changed: `FIX-REPORT-32.0.54.md`
- **Operator actions**: `docs/UPGRADING-32.0.54.md`

**32.0.53, security and privacy fixes.** This release fixed
all 24 findings of the 32.0.52 review: database role separation so RLS is
enforced, complete runtime grants, school and roster scoping, FERPA read
auditing, export/delete and retention, session hardening, edge security
headers, demo-mode gating and edge-platform provisioning.
- What changed and why: `FIX-REPORT-32.0.53.md`
- **Operator actions before upgrading**: `docs/UPGRADING-32.0.53.md`
- How it was tested (including live PostgreSQL): `VALIDATION-32.0.53-SECURITY-PRIVACY.md`

The rest of this file is the 32.0 integration overview. Per-release notes
are in the `README-32.0.*` / `VALIDATION-32.0.*` files at the repository root.

## 32.0 integration overview

This release incorporates the uploaded Phase 32.0 Performance & Efficiency
standalone interface into the authenticated Phase 28 server foundation.

## Included
- Phase 32.0 district interface at `public/index.html`.
- Original Phase 32.0 standalone HTML preserved in `demo/`.
- Authenticated same-origin API bridge and OIDC session foundation.
- Server-backed student directory/profile, assignments, submissions/grading,
  attendance and family acknowledgement.
- PostgreSQL-backed access requests, superintendent approval/denial,
  expiring permission grants and revocation.
- District RLS policies, CSRF protection and server audit.
- Earlier Phase 25 UI preserved in `demo/`.

## Data boundary
The Phase 32.0 interface retains local synthetic demonstration data and
localStorage-based editing. The Connected Services bar is a separate,
authenticated server workspace. It does not silently synchronize local demo
records to PostgreSQL. Persona switching in the demonstration UI is not
authentication or authorization. Only authenticated server APIs enforce
server-side permissions and database tenant policies.

The standalone screen includes synthetic examples and illustrative metrics.
Do not treat these as real district/student data or production performance
claims.

## Run

### Local evaluation (one command)
Requirements: Docker with Compose v2.20+, curl, Node.js 22+ (only for the smoke tests).
`make up`, then open https://localhost:8443/ and pick a demo account. Details,
demo logins and troubleshooting: `GETTING-STARTED.md`. `make down` stops it.

### Deploy with Docker Compose
1. `cp .env.example .env`. Set `NODE_ENV=production`, the three database
   passwords (`openssl rand -hex 24`), `PUBLIC_ORIGIN=https://<your host>`,
   `EDUOS_SITE_ADDRESS=<your host>`, and the `OIDC_*` values from your district's
   identity provider (the issuer must be https).
   Optional: `WEBHOOK_SIGNING_KEY`, `METRICS_TOKEN`.
2. `docker compose --profile edge up -d --build`. This creates the roles, runs the
   migrations as the owner and starts the API as the runtime role behind Caddy.
3. Turn on time sync on the host (chrony, systemd-timesyncd or your cloud's
   time service). Every container uses the host's clock, and a wrong clock
   breaks sign-in and stamps records with the wrong time.
4. Create the district and its first superintendent (once), with its location
   and time zone:
   `docker compose run --rm migrate node src/bootstrap-district.js --district "<name>" --sub "<their OIDC sub>" --name "<full name>" --email <email> --location "<city, region, country>" --time-zone <IANA zone, e.g. America/Chicago>`
   In a terminal it asks for a missing location or time zone. Before saving,
   it checks this server's clock against a time server (`TIME_SERVER`,
   default `pool.ntp.org`; `--time-server <host>`) and refuses a clock more
   than `CLOCK_MAX_OFFSET_MS` (2 s) off. The API keeps checking every
   `TIME_CHECK_INTERVAL_MINUTES` (15) and shows the result to the
   superintendent and IT administrator on the Account page, where they can
   also change the location and time zone. New schools start in the
   district's time zone. `TIME_SERVER=off` turns the checks off (a host with
   no outbound UDP 123).
5. The superintendent signs in and adds schools, principals, teachers, families
   and students under **Administration**, or imports students with **SIS import**.
6. Schedule `docker compose --profile ops run --rm retention` nightly.
   Webhooks (`WEBHOOK_SIGNING_KEY`) are sent by the API on its own every
   `WEBHOOK_DISPATCH_INTERVAL_SECONDS` (default 60); scheduling
   `docker compose --profile ops run --rm webhooks` is optional (docs/WEBHOOKS.md).
7. Schedule `docker compose --profile ops run --rm arrival-alerts` every five
   minutes on school days. It tells school leaders when a learner's arrival is
   still waiting for staff or for the first attendance mark; nothing else
   starts it (ARRIVAL-ESCALATION-34.6.md).

### Without Docker
Requirements: Node.js 22+, PostgreSQL 15+.

1. `npm ci`
2. Copy `.env.example` to `.env` and configure database, session and OIDC values.
3. Create an owner role that owns the database, and a runtime role
   (`NOSUPERUSER NOBYPASSRLS`, not an owner). Compose does this for you
   (`db/init/00-eduos-roles.sh`).
4. Run migrations as the owner: `DATABASE_URL=<owner url> EDUOS_APP_ROLE=eduos_app npm run db:migrate`.
   This also applies `db/runtime_grants.template.sql` to the runtime role.
5. `npm test` (unit). Optionally run
   `EDUOS_TEST_PG_URL=postgres://<superuser>@host/postgres npm run test:integration`
   for the live PostgreSQL suite.
6. `npm start` with `DATABASE_URL` set to the **runtime** role. The server refuses
   to start as a superuser, a BYPASSRLS role or the table owner, and (32.0.54)
   against a database with missing migrations.
7. Create the district and first superintendent with the owner role:
   `DATABASE_URL=<owner url> npm run db:bootstrap -- --district "<name>" --sub <sub> --name "<name>" --email <email> --location "<city, region, country>" --time-zone <IANA zone>`.
   It checks the server's clock against a time server first (see the Docker steps above).
   (Before 32.1.0 this step was missing: nobody could sign in to a fresh install.)
8. Open the configured service URL and use district OIDC sign-in.
9. Schedule `npm run db:retention` (owner role) for data retention.
   With webhooks enabled the API sends due webhooks itself every minute; `npm run webhooks:dispatch` (owner role) is optional (docs/WEBHOOKS.md).

## Validation

### Local checks on a shared Linux development machine (HIVE-05B)

Run manually from `eduos/` in an isolated, trusted checkout with synthetic
fixtures, Python 3.10+, Node 24.7+ and the CI Flutter SDK for mobile stages.
Use the committed lockfiles. For Node dependencies, use `npm ci --prefer-offline`
in a **fresh** checkout (npm ci replaces node_modules). The runner never
installs Node packages or starts Docker.

| Command | Work |
|---|---|
| `python3 scripts/local_checks.py quick` | Fast feedback on web unit tests sharing one Node process. Global state can leak between tests. Always confirm with `web`. |
| `python3 scripts/local_checks.py web` | The same web files with process isolation and bounded concurrency. |
| `python3 scripts/local_checks.py flutter test/account_guide_test.dart` | Resolve locked packages once, then test the named files. Omit paths for the full Flutter suite. |
| `python3 scripts/local_checks.py android` | Local debug APK with Gradle build caching, bounded workers and a 1536 MiB Gradle heap. Requires the Android toolchain. |
| `python3 scripts/local_checks.py prepr` | Check tracked whitespace against local origin/main, runner tests, isolated web tests, locked Pub resolution, Flutter analysis and all Flutter tests, then recheck whitespace. |

Refresh the base separately and review `git status --short` and the full diff,
including new files. These checks supplement the required CI, browser/axe,
database and task-specific checks. No commit, push or deployment is performed.

One plan runs per worktree. Each stage checks Linux MemAvailable and workspace
space again. Minimums are 1 GiB available RAM and 2 GiB free disk, rising to
2 GiB RAM for Flutter tests and analysis and 3 GiB RAM / 8 GiB disk for Android.
Two workers are allowed only with at least four CPUs, 4 GiB available RAM and
one-minute load below half the CPU count. Otherwise the budget is one.
These are admission checks, not hard process limits. Allow extra space for
SDK and package caches on other filesystems. Reuse the worktree's Node compile
cache under its Git directory and the developer's private npm, Pub and Gradle
caches. Never share writable caches across trust boundaries.

Record the commit, selected plan, tool versions, cache warmth, pass counts,
elapsed seconds, exit status and free space. The Linux peak RSS figure is the
largest child observed so far, not aggregate memory. Compare repeated runs on
the same files under similar load. Keep raw output local and redact reports.
On failure, inspect the first failing stage and its output. For a signal exit,
check memory pressure and the kernel OOM counter before retrying. After an
interruption verify no children remain, recheck the revision and available
space, then rerun the same plan. The OS releases the lock on exit. No earlier
pass is reused and no automatic retry or cache cleanup runs.

32.7.0: see "Results" in `FIX-REPORT-32.7.0.md`: 375 unit tests, 81 PostgreSQL
integration tests (6 for EDEN/DECN with a hub and two nodes), 39 smoke steps, 34
desktop, 12 mobile, 20 SafetyOS and 18 learning phone steps, a 10-step EDEN
simulation (partition, failover, handback), and axe WCAG 2.1 AA with 0
violations on 112 scans.
32.6.0: see "Results" in `FIX-REPORT-32.6.0.md`: 337 unit tests, 75 PostgreSQL
integration tests (12 for the learning core and EDAL), 39 smoke steps, 34
desktop, 12 mobile, 20 SafetyOS and 18 learning phone browser steps, and axe
WCAG 2.1 AA with 0 violations on 101 scans.
32.5.0: see "Results" in `FIX-REPORT-32.5.0.md`: 324 unit tests, 63 PostgreSQL
integration tests (7 for SafetyOS and pick-up), 38 smoke steps, 34 desktop, 12
mobile and 20 SafetyOS phone browser steps, and axe WCAG 2.1 AA with 0
violations on 79 scans.
32.4.0: see "Results" in `FIX-REPORT-32.4.0.md`: 313 unit tests, 56 PostgreSQL
integration tests (7 for role apps), 36 smoke steps, 34 desktop and 12 mobile
browser steps, and axe WCAG 2.1 AA with 0 violations on 60 scans.
32.3.0: see "Results" in `FIX-REPORT-32.3.0.md`: 303 unit tests, 49 PostgreSQL
integration tests (7 for branding RLS, lifecycle, the AA gate and uploads), 31
smoke steps, 34 browser steps, and axe WCAG 2.1 AA with 0 violations on 38
scans, including branded screens.
32.2.0: see "Results" in `FIX-REPORT-32.2.0.md`. That covers 296 unit tests and
42 PostgreSQL integration tests (including cross-school isolation for the app
mesh), 30 smoke steps, 24 browser steps, axe WCAG 2.1 AA with 0 violations, the
large-district load check and the edge checks.
32.1.0: see "Results" in `FIX-REPORT-32.1.0.md`. Covers unit and PostgreSQL integration tests,
the edge checks, and the full-stack HTTP and headless-browser smoke tests run against `make up`.
32.0.54: see the "Results" section of `FIX-REPORT-32.0.54.md`: 271 unit tests,
26 PostgreSQL integration tests, and the edge lint plus `butane --strict` check.
32.0.53: see `VALIDATION-32.0.53-SECURITY-PRIVACY.md`. It covers unit tests and
24 integration tests against a real PostgreSQL 16 server, a mock OIDC provider
and the API running as a non-superuser role. Live third-party IdPs (Entra ID,
Google), Docker Compose itself and full browser end-to-end testing were not
run. This is not a production certification.

The 32.0 integration validation notes are in `docs/VALIDATION-32.0.md`. (Earlier
copies of this README pointed to `docs/VALIDATION-32.0-INTEGRATED.md`, which was
never shipped.)


Phase 32.0 adds Student 360, intervention cases, append-only case notes, and timeline APIs. See docs/VALIDATION-32.0.md for implementation scope and validation limits.


## Phase 32.0.1 quality update
- Student 360 family-facing case responses no longer include internal support-plan fields.
- Opening Student 360 from the intervention register keeps the workspace tabs available and adds a close-profile control.
- Added regression tests for both fixes.


## Latest quality update — 32.0.6

See `README-32.0.6-AGENT-ORCHESTRATION.txt` and `docs/VALIDATION-32.0.6.md` for the bounded local agent-orchestration update. The orchestration remains a synthetic browser demonstration, not an authenticated AI runtime.

## Latest quality update — 32.0.7 Operational Oversight
- Authenticated superintendent/principal agent-run metadata can be written to the append-only server audit register. Only the run ID, approved category, and exact specialist route are accepted; original questions and generated summaries are not sent.
- The Unified AI Command workspace distinguishes server-recorded runs from local-only or failed audit recording.
- The leadership audit view separates bounded agent orchestration metadata from general audit rows.
- Connected Services shows role-scoped operational notices for pending district access requests, denied actions, overdue visible intervention follow-ups, and high-priority visible cases.
- Missing operational data feeds are labeled as incomplete rather than a false all-clear.
- See `README-32.0.7-OPERATIONAL-OVERSIGHT.txt` and `docs/VALIDATION-32.0.7.md`.


## Latest security update — 32.0.10
- OIDC state cookies are now unique per authorization attempt, allowing parallel login flows in separate tabs without overwriting each other's browser binding.
- Pending OIDC transactions are expired and bounded to 1,000 entries to limit memory growth.
- Callback state is consumed once and oversized state values are rejected.
- ID-token authorized-party (`azp`) validation is enforced for multiple audiences and whenever the claim is present.
- See `README-32.0.10-SESSION-HARDENING.txt` and `docs/VALIDATION-32.0.10.md`.


Latest integrated UI update: EduOS 32.0.11. See `README-32.0.11-UI-REFRESH.txt` and `docs/VALIDATION-32.0.11.md`.


## Release 32.0.15 — Project Artwork Expansion
See `README-32.0.15-PROJECT-ARTWORK-EXPANSION.txt` and `docs/VALIDATION-32.0.15.md`.


## 32.0.23 deployment hardening

See `README-32.0.23-DEPLOYMENT-HARDENING.txt` and `VALIDATION-32.0.23.md` for edge network isolation, proxy trust, cache policy, and test limitations.


## Release 32.0.52 — Arrival & Transportation Handoff

See `README-32.0.52-ARRIVAL-TRANSPORTATION-HANDOFF.md` and `VALIDATION-32.0.52-ARRIVAL-TRANSPORTATION-HANDOFF.md` for details and test scope.
