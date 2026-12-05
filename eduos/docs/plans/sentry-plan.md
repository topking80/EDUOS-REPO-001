# B7: Optional error monitoring (Sentry) — plan

**Status:** plan only. No code, dependency or setting changes until the owner approves it.
**Owner decisions needed:** the four marked **Decision** below.
**Related:** `AGENTS.md` (Never cut), `docs/SLOS.md`, `docs/AI-PROVIDER-EGRESS.md`, `src/redact-secrets.js`.

## Problem

When a request fails today, the server logs `Request failed {requestId, message}`
(`src/server.js`, the last error handler) and answers `500 internal_server_error`
with the same `requestId`. Background sweeps (webhooks, weather, SIS) log the
same way. Nobody is alerted to a new kind of failure until someone reads the
logs or the 5xx SLO burns (`docs/SLOS.md`). The Flutter and web apps report
nothing at all: a crash on a teacher's phone is invisible.

Sentry, or a Sentry-compatible server, groups failures by stack and alerts on
new ones. The risk is the obvious one: an error report can carry a child's
data to a third party. The design below treats that as the main requirement,
not as a setting.

## Requirements

1. **Off by default.** With `SENTRY_DSN` unset, nothing is loaded, nothing
   leaves the server, and behaviour is identical to today. A test proves it.
2. **Allowlist, not scrubbing.** Each report is built field by field from
   values that can't hold personal data. Nothing is sent by default and then
   filtered. Scrubbing in Sentry stays on too, as defense in depth only.
3. **Never sent:**
   - request or response bodies, query strings, cookies or headers;
   - IP addresses, user, actor, student or school IDs, and names;
   - error messages (see below), breadcrumbs, console output, local variables
     and SQL text.
4. **Same-origin clients.** The Flutter and web apps don't talk to Sentry. They
   report to EduOS, which applies the same allowlist and forwards. The CSP keeps
   `connect-src 'self'`; no vendor SDK goes onto a child's device.
5. **Governance:** a vendor that receives EduOS data needs approval like any other
   (`AGENTS.md`, "no unapproved third-party data sharing"), even when the data
   is designed to be anonymous.

### Why error messages are not sent

Messages carry data. A PostgreSQL unique violation reads
`Key (email)=(parent@example.org) already exists`; a validation error can quote
the input. So a report carries only what identifies *where* and *what kind*:

| Field | Source | Example |
|---|---|---|
| `exception.type` | `err.name` / constructor | `TypeError`, `DatabaseError` |
| `sqlstate`, `constraint` | `err.code`, `err.constraint` (pg) | `23505`, `memberships_pkey` |
| `stacktrace` | parsed frames: file (relative to the repo), function, line, column | `src/meal-service-routes.js`, `voidMeal`, 212 |
| `route` | the Express route *pattern* (`req.route.path`), not the URL; `unmatched` when the error came before routing | `PATCH /api/meal-service/records/:id` |
| `status` | HTTP status answered | `500` |
| `requestId` | `req.requestId` | links the report to EduOS's own logs |
| `release`, `environment` | `SENTRY_RELEASE`, `SENTRY_ENVIRONMENT` | `37.7.4`, `staging` |

A request's IDs stay in EduOS's logs, which the `requestId` reaches. Staff who
need the full message look there, inside the district's own systems.

## Design

### Server (Node)

- **New module `src/error-report.js`, about 80 lines, with no new dependency.**
  Node 22's `fetch` posts one Sentry *envelope* per event to
  `https://<host>/api/<project>/envelope/`, with the DSN's public key in
  `X-Sentry-Auth`.
  - The official `@sentry/node` SDK isn't used. It auto-instruments HTTP,
    Express and `pg`, and records breadcrumbs. That is exactly the data the
    allowlist excludes; switching each feature off is harder to prove than not
    having it.
  - A dependency stays an option if this grows, per `AGENTS.md` step 4, with
    the reason stated in its PR.
- **Call sites:**
  - the final error handler in `src/server.js`, after the 4xx branches (5xx only);
  - the background sweeps' `.catch`;
  - `process.on("uncaughtException" | "unhandledRejection")`. These report
    and wait for the send (up to the 2-second timeout), then keep today's
    behaviour, so a crash is still reported before the process exits.
- **Reporting never affects the response:** fire-and-forget with a 2-second
  timeout. Errors in the reporter itself are logged once and swallowed.
- **Rate cap:** at most 30 reports a minute per process, plus the same group key
  (type + top frame) once a minute. A loop that fails every request mustn't
  flood the vendor or the network.

### Client errors (Flutter and web app)

- **New route `POST /api/client-errors`:**
  - `requireSession`, then CSRF, then a per-account rate limiter **after**
    `requireSession` (`test/limiter-order.test.js`);
  - a 16 KiB body limit;
  - the handler checks its input before anything else.
- **Accepts only:**
  - `platform` (`flutter-android` | `flutter-ios` | `flutter-windows` | `web`);
  - `appVersion`, `type` and `screen`, each matched against a pattern; `screen`
    is a route name such as `/meal-service`, never a URL with IDs;
  - parsed frames: file, function, line.

  Any other key is a 400. There's no free text, so a message can't smuggle data.
- **No database writes or audit events:** the route forwards through
  `src/error-report.js`, or does nothing when the DSN is unset (still 204).
  It goes in `API-ROUTE-INVENTORY.md` and the route inventory test.
- **Flutter:** `FlutterError.onError` and `PlatformDispatcher.instance.onError`
  in `main.dart` post through the existing `ApiClient`. Reports are never queued
  offline: the path is not added to `OfflineQueue.queueablePaths`, so a report
  that fails is dropped.
- **Web app:** `window.onerror` and `unhandledrejection` in a small separate
  file loaded before `app.js`, so `app.js` itself doesn't change.

### Configuration

| Variable | Meaning |
|---|---|
| `SENTRY_DSN` | unset ⇒ off (default) |
| `SENTRY_ENVIRONMENT` | `production`, `staging`, … |
| `SENTRY_RELEASE` | defaults to the package version |

The DSN is a secret in deployments (🔑). It goes in the environment's secret
store and never in compose files or the repository.

## Decisions for the owner

1. **Decision — host.** Options:
   - **(a) Self-hosted** Sentry, or GlitchTip (Sentry-compatible, lighter), on district or
     EduOS infrastructure. No new vendor; someone has to run it.
   - **(b) Sentry SaaS**, US region, after a vendor review: DPA, retention,
     no training use, sub-processors. Less to run; a vendor approval.

   Recommendation: (a) GlitchTip for pilots. The module speaks the same
   protocol, so (b) stays open.
2. **Decision — retention:** 30 days suggested, with IP storage and default
   PII off at the project level too.
3. **Decision — client reporting:** server only first, then clients in a second
   PR? Recommended: yes, two PRs. The server side is smaller and proves the allowlist.
4. **Decision — who gets alerts:** the on-call engineer only. Reports never go to
   district staff or families.

## Tests (each PR)

- **Off means off:** with `SENTRY_DSN` unset, a 500 makes no outbound request
  (a stubbed `fetch` is never called).
- **Allowlist:** a fixture error carries a student name, an email address, a
  JWT and SQL in its message, a request body, cookies and a query string. The
  serialized envelope contains none of them, checked with a `doesNotMatch` over
  the whole JSON, and has exactly the keys in the table.
- **4xx not reported:** `HttpError` 403/404/409 and body-parser 400/413 make no
  report.
- **Rate cap and timeout:** 100 identical errors produce one report a minute; a
  vendor that hangs doesn't delay the 500.
- **`/api/client-errors`:**
  - 401 without a session and 403 without CSRF;
  - 400 for any extra key, a free-text field, a URL in `screen`, or an oversized body;
  - 429 from an isolated actor's own counter;
  - 204 with the DSN unset.
- **Flutter:** a unit test that the handler builds only the allowed keys and is
  never put in the offline queue.

## Rollout

1. PR 1: server module and call sites. PR 2: `/api/client-errors`, Flutter and web.
2. Enable in `staging` with a test DSN, trigger a 500, and check the event in
   the Sentry UI holds only the allowlisted fields.
3. Production only after the release review (`docs/ENG-07-RELEASE-EVIDENCE-REVIEW.md`),
   with the vendor decision recorded.

## Not in scope

- Performance tracing or profiling: it samples request data, so it needs its
  own review. Prometheus and the SLOs already cover latency.
- Session replay or user feedback widgets.
- Sending any report to anyone other than the engineering on-call.
