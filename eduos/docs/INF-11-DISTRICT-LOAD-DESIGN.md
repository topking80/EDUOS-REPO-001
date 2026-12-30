# INF-11 synthetic district load and resource benchmark

No district-scale concurrent load run or target-hardware run has been performed.

## Single-school baseline

`EDUOS_TEST_PG_URL=… npm run test:load` sets `EDUOS_LOAD=1` in [package.json](../package.json).
[load.test.js](../test/integration/load.test.js) defaults to 50 sessions (`EDUOS_LOAD_SESSIONS`),
30 seconds (`EDUOS_LOAD_SECONDS`) and 2,000 added students at one school (`EDUOS_LOAD_STUDENTS`).
Sessions share five accounts with a raised per-account ceiling. [Performance](PERFORMANCE.md#load-many-sessions-at-once)
records about 500 requests/s and every route's p99 below 250 ms at 50 sessions and 2,000 students
on a four-core development container with a local DB. This gives no production capacity estimate.

## Proposed workload (assumptions for owner review)

- One district, 50 schools × 1,000 students = 50,000 students, following the defaults in
  [seed-large.mjs](../dev/seed-large.mjs). Assume 40 teachers and one principal per school
  plus one superintendent (2,051 staff), giving 25 students per teacher.
- Seed one attendance mark per student for 20 prior school days (1 million rows) and
  180,000 notifications across 3,000 recipients, mostly read, as in the notification fixture
  in [performance-paths.test.js](../test/integration/performance-paths.test.js).
- Use 501 distinct signed-in sessions, ten per school (four teachers, one principal, three
  parents, two pupils) plus the superintendent. This models simultaneous morning roll calls.
- Stagger starts during warm-up. Repeat the load test's role loops every 30 seconds, one request at a time.
  All read profile, unread count, safety status and assignments, then poll unread once more.
  Parents and pupils add one poll. Teachers read daily attendance and post one roster mark,
  rotating students. Principals read daily attendance and students. The superintendent reads daily attendance.
- Warm up for 5 minutes, then measure 15 minutes (30 cycles per session). Exclude sign-in and warm-up.

## Prerequisites and decisions

Owners must approve district size, traffic, acceptable latency and target hardware, and name the operator.
Prepare a multi-school fixture and driver with scoped rosters and family links. The current test creates its own DB.
Use an isolated, disposable synthetic-only environment with production-like API hardware, a separate
production-like PostgreSQL host and an independent driver. Disable external delivery. Keep runtime-role
RLS, CSRF and normal account limits. Restore the same fixture and run ANALYZE before each trial.

## Measurements and proposed verdict

Sample API and DB host CPU, memory and active/total DB connections every 5 seconds. Record mean and peak,
connection limits and database size before and after measurement. Report client latency by role and route
and overall, completed requests/s and failed attempts / total attempts. Retain aggregates only.

Pass only if all cycles complete, at least 99% of measured requests finish within 1 second and at least
99.9% avoid 5xx, using the [internal request SLOs](../src/slo.js). As in the load test, fail on any
unexpected status (≥300). Also fail on timeout or connection failure. These proposed short-run checks
cannot establish 30-day uptime. Resource readings are descriptive pending owner-approved limits.

## Results (one copy per trial)

| Record | Value |
|---|---|
| UTC window, operator, commit SHA, fixture seed/counts, workload deviations | |
| Per-host CPU/RAM/disk, network RTT, OS, Node, PostgreSQL and driver versions | |
| API replicas, pool, rate limits, DB settings, time zone, warm-up and duration | |
| CPU %, memory MiB, active/total connections (mean/peak), connection cap, DB bytes before/after | |
| Cycles, attempts, requests/s, error count/rate, non-5xx %, ≤1 s % | |
| Overall and per-role/route p50/p95/p99 ms | |
| Pass/fail and reason | |
