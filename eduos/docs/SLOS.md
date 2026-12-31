# Service level objectives (CMP-05)

EduOS measures three service levels from the Prometheus metrics it already
exports. Each comes with an error budget, burn-rate alerts and a period report.

These are **proposed internal operating targets**, not a contractual SLA or an
uptime guarantee. A district agrees its own targets, support hours and
maintenance windows. Any figure published to families or in a contract needs
the report below as evidence, and review.

| Objective | Target (30 days) | Counts as bad |
| --- | --- | --- |
| Requests succeed | 99.9% | an API request answered with a 5xx server error |
| Requests answered within 1s | 99% | an API request taking longer than 1 second |
| Service reachable | 99.9% | a minute in which Prometheus could scrape no EduOS API instance (about 43 minutes a month) |

Not counted: Prometheus scrapes (`/metrics`), health checks (`/health`) and the
operations event stream, which stays open by design. Requests that wait on an
AI provider (`/api/ai/run`, Christie turns, Edison briefs, Leo drafts) count
for "requests succeed" but not for the 1-second target. 4xx answers
(validation, permission, not found) are the client's error, so they count as
good.

The targets, exclusions and alert thresholds live in one place,
`src/slo.js`. `monitoring/eduos-slo.yml` and its `promtool` tests
(`monitoring/eduos-slo.test.yml`) are generated from it:

```sh
node scripts/generate-slo-rules.mjs          # after changing src/slo.js
node scripts/generate-slo-rules.mjs --check  # CI: fails if the files are stale
```

CI runs `promtool check rules` and `promtool test rules` on them. The tests
cover healthy traffic, a 10% error outage, slow responses, a quiet night with
a few failures (must not page), and 15 minutes unreachable. CI also runs
`monitoring/eduos-alerts.test.yml`, the queue and API alert cases.

## Install

Alongside `monitoring/eduos-alerts.yml` (see
[OPERATIONS-QUEUE-ALERTS.md](OPERATIONS-QUEUE-ALERTS.md) for the scrape
configuration):

```yaml
rule_files:
  - /etc/prometheus/rules/eduos-alerts.yml
  - /etc/prometheus/rules/eduos-slo.yml
```

The scrape job must be named `eduos`. Prometheus needs **at least 30 days of
retention** for the 30-day budget series and the reports.

## Alerts

Multi-window, multi-burn-rate alerts, as in the Google SRE Workbook. A burn
rate of 1 spends exactly the 30-day budget in 30 days. An alert needs both its
long and short window over the threshold: the long window shows it matters,
and the short one shows it is still happening, so alerts clear soon after a
fix.

| Alert | Windows | Burn rate | Severity | Meaning |
| --- | --- | --- | --- | --- |
| `…BudgetBurnFast` | 1h and 5m | 14.4x | critical (page) | 2% of the month's budget gone in an hour |
| `…BudgetBurnSteady` | 6h and 30m | 6x | critical (page) | 5% in six hours |
| `…BudgetBurnSlow` | 1d and 2h | 3x | warning (ticket) | 10% in a day |
| `…BudgetBurnCreeping` | 3d and 6h | 1x | warning (ticket) | on course to miss the month |
| `EduOSUptimeBudgetExhausted` | 30d | — | warning | the month's uptime budget is spent |

Each exists for `Availability` and `Latency`. `EduOSScrapeUnavailable` is a warning-level
alert in `eduos-alerts.yml`; paging depends on the deployment's configured routing.
Below 0.01 requests a second
(36 an hour) the burn alerts stay quiet, so a few failures at 3 a.m. don't page
anyone. `EduOSHttpServerErrorRatioHigh` still covers sustained errors.

**When one fires:**
1. Check what changed: recent deploys, configuration, migrations.
2. Find the routes: `sum by (route, status) (rate(eduos_http_requests_total{job="eduos"}[5m]))`,
   or for latency, `histogram_quantile(0.99, sum by (route, le) (rate(eduos_http_request_duration_seconds_bucket{job="eduos"}[5m])))`.
3. Check the database pool (`eduos_db_pool_connections`) and the queue alerts.
4. Use request IDs in the application logs. Don't copy learner data into
   tickets.

## Error budget policy (proposed)

Recorded per objective as `eduos:slo_error_budget_remaining:ratio{slo="…"}`
(1 = untouched, 0 = spent, negative = overspent).

- **Budget left:** ship normally.
- **Under 25% left:** release only fixes and low-risk changes, and review the
  causes of the spend.
- **Spent:** freeze feature releases until the 30-day window recovers, except
  security and data-protection fixes, and write up what used it.

The district decides whether to adopt this policy and who can grant
exceptions.

## Report

```sh
PROMETHEUS_URL=http://prometheus.internal:9090 node src/slo-report.js --month 2026-10
PROMETHEUS_URL=… node src/slo-report.js --days 7 --json
```

The report prints a Markdown table (or JSON) with, for each objective:

- the target;
- the measured result;
- how much of the error budget was used;
- met or missed.

It also gives about how many minutes the service was unreachable. The exit
code is `0` when everything was met, `1` when any objective was missed and `2`
when there was no data or the report failed. That makes it suitable for a
monthly cron job, filed with the district's operations records.

The report only queries the district's own Prometheus. It reads aggregate
counters (no district, school, user or student labels exist), and it sends
nothing anywhere else. Set `PROMETHEUS_TOKEN_FILE` if that Prometheus needs a
bearer token. "No data" is never reported as met. The uptime report requires a
minute-resolution query sample for the whole requested period (allowing an extra
evaluation-boundary sample). This checks returned sample coverage, not proof of
individual raw scrapes or Prometheus lookback behavior. Partial query coverage cannot establish uptime;
no measured uptime or downtime estimate is reported for that objective. Request
SLIs still measure the observed request counters, not an independent coverage guarantee.
Each aggregate must return one finite numeric sample, with a bad-event ratio
between 0 and 1 and a nonnegative event count. Empty, invalid or ambiguous
samples are not evidence of an objective being met. Missing or invalid counts
are `null` in JSON, distinct from an observed zero; fractional request counts
from Prometheus increase calculations remain valid.

## Limits

- **Measured from inside.** Prometheus scrapes inside the district network, so
  a failure in front of it (DNS, the edge proxy, the internet link) isn't
  seen. For that, add an external probe (for example the Prometheus
  blackbox exporter on `/health` from outside the network) and treat it as a
  fourth objective.
- **Per-process counters.** Requests in flight when a process dies are lost
  from the counts. Counter resets are handled by `rate`/`increase`.
- **Calendar.** The windows are 30 days around the clock. They don't follow
  school hours or holidays.

## Host and private reachability evaluation (INF-17, proposed)

Reuse the district Prometheus and existing SLO rules. Do not create a competing monitoring stack. Candidate upstream references, not installed dependencies:

- [Prometheus Node Exporter](https://github.com/prometheus/node_exporter) (Apache-2.0): aggregate host CPU, memory, disk capacity, inode usage and filesystem health. First measure overhead and choose a small collector set on approved hardware; a 6 GB coding Dell is not a validated district host. Do not scrape environment variables, student data, filesystem contents or name-bearing labels.
- [Prometheus Blackbox Exporter](https://github.com/prometheus/blackbox_exporter) (Apache-2.0): an independent operator-controlled synthetic HTTPS health probe can distinguish service reachability or certificate failure from the app's internal scrape. Restrict targets to an immutable approved list, verify TLS normally, deny arbitrary target URLs/redirects and public access to the exporter. Never probe student URLs, classroom devices or real emergency endpoints.

Evaluate on a disposable, synthetic school/district topology with private authenticated scrape access and bounded cardinality; no public metrics, credentials in logs, cross-district query grants or notification destinations. Retain existing request SLOs unchanged; host health is diagnostic, not an extra SLA. Have the operator agree on disk/inode/RAM and time bounds before running tests; distinguish no data from observed zero. Exercise high resource pressure using bounded synthetic fixtures, unavailable probe, invalid test certificate, recovery and scrape failure; verify that only the intended neutral label and internal synthetic sink are affected. Report sample coverage, collector overhead and query latency; alert delivery and response remain a separate approval. No actual installation, traffic, scrape or routing change is authorized by this document.

## INF-17 completion evidence (release HOLD)

The following separates repository checks from deployment evidence. At main
`d7319d12d8a1b00fff7ae4f1e1de97db35db2373`, the
[Prometheus CI job](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51892981584/job/160438627331)
passed rule syntax validation for queue, SLO and federation rules and synthetic
SLO/federation rule evaluation. The
[unit job](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51892981584/job/160438627317)
passed, including the incomplete-uptime and invalid-measurement report
regressions (#1052, #1058). Neither is a live alert or delivery receipt.

| Gate | Remaining evidence and owner |
| --- | --- |
| Rule evaluation | `monitoring/eduos-alerts.test.yml` evaluates every queue and API alert on synthetic series: missing and failed scrape, backlog-read failure, threshold crossing and recovery (`promtool test rules eduos-alerts.test.yml`, run from `monitoring/`; passed with promtool 3.5.0). The `prometheus-rules` CI job runs it on every pull request. |
| Private staging | Operator-approved synthetic-only staging scrape, exact candidate and target recorded. Prove internal authenticated scrape and bounded labels, zero forbidden personal/secret/raw-path labels; do not expose metrics publicly. |
| Alert pipeline | Inject synthetic scrape loss, queue backlog/failure, latency/error and pool wait; capture fired and resolved states, expected grouping/deduplication and recovery. Use an isolated notification sink; no real SMS, email, webhook or emergency egress. Verify monitoring-pipeline failure is detectable. In CI only, the `staging-signin` job runs `scripts/compose-alert-drill.sh`: a temporary Prometheus scrapes the synthetic staging stack with its token, the app is stopped until `EduOSScrapeUnavailable` fires, then started until it clears. The job log for a commit is the evidence; it is CI evidence, not target-host evidence. It covers scrape loss only: no sink, grouping, delivery, queue, latency or pool-wait injection. |
| Operator response | Named operations owner and reviewer record timestamps, severity, response, containment, remediation and verified closure. District owner decides paging thresholds, quiet hours, escalation and routing; the warning rule alone is not proof of a page. |
| Report evidence | Verify the exact deployment's complete observation window and underlying scrape coverage before using a period report. Incomplete, impossible, unknown or absent measurements must remain No data, not a pass. Independently review bounded error-budget and deployment policy; no contractual availability claim. |

Keep INF-17 Partial until these artifacts exist for the approved target. All
target-environment checks are unverified here. No
production connection, deployment, credentials, new notification channel or
release authorization is implied by this checklist.
