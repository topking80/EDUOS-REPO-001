---
name: verify-eduos
description: Verify EduOS through its Node/Express API, PostgreSQL with forced RLS, and plain-JavaScript web app served by the API. Use when launching a disposable local stack, driving a real role journey, or collecting proof.
---

# Verify EduOS

## Launch

From the repository root, with PostgreSQL 16 (15 or later works) at the configured local test URL and `eduos/node_modules` installed:

```sh
node .cursor/skills/verify-eduos/control-eduos.mjs launch --pg-url 'postgres://postgres@127.0.0.1:55432/postgres'
```

The helper creates a unique database and non-superuser owner/runtime roles, applies all migrations, seeds the synthetic Riverside demo district, then starts the real API and `dev/dev-idp.js` on free loopback ports. It records run IDs, ports, PIDs, URLs and DB/role names under `.cursor/skills/verify-eduos/run/`. Ready means `doctor` passes and `/api/transport/routes` as a transport manager such as `principal` or `/api/transport/today` as `driver` returns seeded `Route 7 Morning`.

Every invocation operates only on this helper's run state. Do not point it at a production database. It creates and drops only its uniquely named DB and roles. Do not run two commands that mutate one run concurrently.

## Doctor

```sh
node .cursor/skills/verify-eduos/control-eduos.mjs doctor
```

This read-only check confirms recorded PIDs are alive, each listening port belongs to its recorded PID, the recorded database exists, migrations are current, demo route seed exists, and the stored driver's cookie still authenticates at `/api/me`.

## Drive

Read [the feature index](./features/README.md), then use the helper's authenticated real HTTP client. The web client is served at `/app/`; the legacy district UI is at `/`.

```sh
node .cursor/skills/verify-eduos/control-eduos.mjs login --as driver
node .cursor/skills/verify-eduos/control-eduos.mjs api GET /api/transport/today --as driver
node .cursor/skills/verify-eduos/control-eduos.mjs login --as principal
node .cursor/skills/verify-eduos/control-eduos.mjs api GET /api/transport/routes --as principal
```

Use actual methods and paths listed in feature files. Mutating requests include the stored CSRF token. `--data` takes JSON. The helper saves each response under the run's evidence directory; capture the action, status, response and a second read for writes. Never use internal setters or test-only routes as proof.

## Evidence

Evidence goes to `.cursor/skills/verify-eduos/evidence/<run-id>/`. This location is outside run state and survives cleanup. Capture the exact command/action, account, URL, status, response body, and any independent DB/read-after-write result. Keep identifiers and synthetic data intact for reproducibility; do not include secrets. A successful health check alone is not proof. Verify the user-visible API result and stored side effect. External systems stay local to the dev IdP; no external services are mocked inside the API.

## Cleanup

```sh
node .cursor/skills/verify-eduos/control-eduos.mjs cleanup --dry-run
node .cursor/skills/verify-eduos/control-eduos.mjs cleanup
```

Cleanup signals only PIDs recorded in run state, verifies they exit, then drops only that run's database and two roles. It never kills by process name and never removes evidence. A PID can belong to another program after the machine restarts, so run the dry run first and check them. If cleanup fails, retain state and inspect recorded PIDs/DB names before retrying.

## Helpers

`control-eduos.mjs` creates its own isolated database and roles, selects free ports, and supplies the required local OIDC environment to each child. Commands:

```sh
node .cursor/skills/verify-eduos/control-eduos.mjs --help
node .cursor/skills/verify-eduos/control-eduos.mjs launch --pg-url '<local PostgreSQL superuser URL>'
node .cursor/skills/verify-eduos/control-eduos.mjs doctor
node .cursor/skills/verify-eduos/control-eduos.mjs seed
node .cursor/skills/verify-eduos/control-eduos.mjs login --as driver
node .cursor/skills/verify-eduos/control-eduos.mjs api GET /api/me --as driver
node .cursor/skills/verify-eduos/control-eduos.mjs db-check "SELECT count(*) FROM transport_routes"
node .cursor/skills/verify-eduos/control-eduos.mjs evidence
node .cursor/skills/verify-eduos/control-eduos.mjs cleanup --dry-run
node .cursor/skills/verify-eduos/control-eduos.mjs cleanup
```

`seed` is idempotent. `launch` runs migrations and seed automatically. Run `cleanup` after any failed proof attempt.
