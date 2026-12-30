# INF-14 architecture and dependency review preparation

This internal handoff at `4d6fa32e` is neither an independent review nor a certification. INF-14 still needs an owner-appointed reviewer.
I compared the [map](CODEBASE-MAP.md), [request path](diagrams/architecture.html) and [three-module import sample](diagrams/dependency.html) with selected source files, manifests and CI configuration. Paths below start in `eduos/` unless indicated.

## Components and trust boundaries

- The plain JS web app (`public/app/app.js`), Flutter client (`mobile/flutter/lib/`) and read-only Roku channel (`clients/roku/src/`) are outside the trusted API. Node 24 and Express 5 (`src/server.js`) route requests through session and authorization checks.
- `src/db.js` sets tenant context in a transaction. PostgreSQL 16 applies forced row-level security under a non-owner runtime role. Numbered migrations in `db/` define policies and `db/runtime_grants.template.sql` controls privileges.
- History media crosses from API authorization and scanning to separate object storage (`src/history-media-routes.js`, `src/s3-storage.js`). Webhook workers send queued data to external endpoints (`src/webhook-outbox.js`).
- The web service worker caches the shell (`public/app/sw.js`). Flutter persists queued writes locally (`mobile/flutter/lib/core/offline_queue.dart`). EDEN connects offline school nodes to a district hub (`src/eden/node.js`, `hub.js`). Device enrollment and updates live in `edge-platform/eduos/`.

## Dependency inventory

| Input | Direct main / dev | Transitive (of which dev-only) |
| --- | --- | --- |
| `package-lock.json` | 8 / 0 | 144 (0) |
| `clients/roku/package-lock.json` | 0 / 2 | 131 (131) |
| `dev/ui-sdk-lab/package-lock.json` | 2 / 2 within the lab | 26 (26) |
| `mobile/flutter/pubspec.lock` | 12 / 3 | 80 (split unavailable) |
| `scripts/lesson-media/requirements.txt` | 0 / 2 offline authoring pins | Unknown, no resolved tree |

The table summarizes these commands run from `eduos/`. npm counts lock paths including optional and nested copies, excluding the root and subtracting direct paths. Flutter counts dependency labels including SDK entries. Python lists `manim==0.19.0` and `librosa==0.11.0`.

```sh
node <<'JS'
for (const dir of ['.', 'clients/roku', 'dev/ui-sdk-lab']) {
  const {'': root, ...entries} = require('./' + dir + '/package-lock.json').packages
  for (const field of ['dependencies', 'devDependencies']) {
    const names = Object.keys(root[field] || {})
    console.log(dir, field, names.length)
    for (const name of names) delete entries['node_modules/' + name]
  }
  console.log(dir, 'transitive', Object.keys(entries).length, 'dev', Object.values(entries).filter(p => p.dev).length)
}
JS
grep '^    dependency:' mobile/flutter/pubspec.lock | sort | uniq -c
grep -v '^#' scripts/lesson-media/requirements.txt
grep -n '"deprecated":' package-lock.json clients/roku/package-lock.json dev/ui-sdk-lab/package-lock.json
```

## Evidence and limits

The sole npm deprecation marker is in the Roku lock at line 887 for transitive dev tool dependency `lodash.isequal@4.5.0`. Deprecation alone establishes no vulnerability.
[Registry 33.3](../DEPENDENCY-REGISTRY-33.3.md) and [audit 33.6](../DEPENDENCY-AUDIT-33.6.md) are historical. Root `node_modules` was absent. No install, live advisory, freshness, maintainer, runtime or hosted CI checks were performed.
The repository’s `.github/workflows/ci.yml` job `dependency-security` checks root npm registry and lock policy, installs with `npm ci`, archives audit, SPDX, license and provenance evidence, then gates on audit success (`scripts/audit-dependencies.js` fails on high or critical findings). This job does not establish coverage for the other four inputs.

## Observations and independent reviewer checklist

- [ ] Compare runtime grants and forced policies with the owner-run scheduler in `src/webhook-dispatch.js`. Can a retry deliver another district’s payload? Trace two synthetic districts through claims and delivery.
- [ ] Flutter binds writes to membership. Verify school changes and revoked access prevent stale replay on both clients. Check EDEN reconnects separately against `src/eden/hub.js`.
- [ ] Trace a withdrawn photo through `src/media-delivery-authorization.js` and object storage. How long can a previously issued link still work?
- [ ] Match CI artifacts to the reviewed revision, check advisories and maintenance across all five inputs, and identify a supported Roku tooling upgrade if available.

**Owner decisions** — Appoint an independent reviewer, agree on the revision and deployment scope, and assign remediation or documented risk acceptance after receiving the reviewer’s findings.
