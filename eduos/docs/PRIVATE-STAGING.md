# INF-03: private single-host staging rehearsal

This is a **synthetic-data-only**, opt-in district Compose profile for an older Linux server. No production data, school users, paid hosting, external communications, or deployment is authorized by this change. It does not provision Master Control; that is a separate service with a separate database and operator acceptance. Use the existing [ENG-07 release gates](ENG-07-RELEASE-EVIDENCE-REVIEW.md).

## Before starting

- Record CPU architecture and virtualization support, total/available RAM, disk health and free space. Use a supported 64-bit Linux host with current security updates, Docker Engine 28+ (older engines had a localhost publishing caveat), and Compose supporting [`!override`](https://docs.docker.com/reference/compose-file/merge/#replace-value). Eight GB RAM is a preliminary single-service planning target; 16 GB for the district stack is a suggested starting point, **not** a verified minimum. Use a dedicated disposable host or VM, never an existing school installation.
- Copy `.env.example` to an untracked, owner-readable-only `.env.staging`; generate distinct non-production database passwords and use an isolated test IdP with HTTPS and exact callback `https://localhost:8443/auth/callback` (the bundled one is described under [Test sign-in provider](#test-sign-in-provider)). Do not copy a school environment or production database. Supply every other required setting from the existing production preflight. Do not use live messaging, webhooks, payments, AI, SIS, Mux, or other provider credentials. Keep non-test outbound traffic blocked by an operator-managed firewall; the override disables background webhook dispatch, live commerce, notification adapters, SIS sync dispatch, the weather-alert fetch and external AI (an env file naming an external AI provider then stops the app from starting), but is not an exhaustive provider firewall.
- No public port-forwarding. Use local console or an operator-only SSH tunnel over a private network; never enable Tailscale Funnel or publish the database. Confirm the server-side firewall denies non-loopback access to 8443 from LAN and internet including Docker-forwarded traffic. Verify from a second machine, not just from the host. The operator must trust the local Caddy CA on the isolated test browser and confirm the exact HTTPS origin, not bypass TLS verification.

## Render and validate

From `eduos/`, run in Bash. This checks the effective merged configuration without saving or displaying the secret-bearing JSON. It does not start containers or invoke migrations.

```bash
set -o pipefail
export EDUOS_ENV_FILE=.env.staging
unset COMPOSE_PROFILES
dc=(docker compose --env-file .env.staging -p eduos-private-staging
    -f docker-compose.yml -f docker-compose.staging.yml --profile edge)
"${dc[@]}" config --format json | node scripts/private-staging-preflight.js
```

A HOLD stops the rehearsal. The expected sole published port is TCP `127.0.0.1:8443 -> edge:443`; no HTTP/QUIC, direct app or PostgreSQL port. The named project owns new volumes, the database uses an internal network, and the app/migrator use a distinct image tag and distinct existing roles. Never point this project at another stack's volumes. The base production Compose ports are unchanged. Do not combine this overlay with dev, EDEN, ops or production overlays. The static gate checks only the listed properties; it is not a Docker/firewall security certification.

Only after the owner approves a disposable synthetic rehearsal and verifies the host, run the explicit service target `"${dc[@]}" up -d --build edge` (starts its dependencies, including the one-time migration). Do not enable the ops profile. Use the existing district bootstrap procedure with provider-issued synthetic subjects. Then verify HTTPS health and login/logout, teacher/guardian/student roles and two-district allow/deny, signed directory handoff separately when Master Control is available, and a separate database restore. Record exact commit, image digest, duration, peak RAM/CPU, disk growth, failures and rollback owner. Stop with `"${dc[@]}" down` (retains volumes); never delete volumes without explicit approval and verified recovery. No public rollout from this profile.

## Test sign-in provider

`docker-compose.staging-idp.yml` adds Keycloak on the same machine, for this rehearsal only: made-up accounts, no sign-up with any company and no route out. EduOS's own practice provider stays refused in production mode. It serves `https://idp.localhost:8443/realms/eduos-rehearsal` through the same loopback port; the admin console is not reachable. It needs `openssl` on the host, and used about 750 MB of memory on a test run.

1. In `.env.staging` add `OIDC_CLIENT_SECRET` and `EDUOS_REHEARSAL_PASSWORD` (the one password of every made-up account), each from `openssl rand -hex 24`. The overlay sets the issuer and client ID itself.
2. Run `./scripts/staging-idp-certs.sh` once. It writes `.staging-idp/`, good for 90 days; move that folder away before making a new one.
3. Add `-f docker-compose.staging-idp.yml` after the staging file in every `docker compose` command here, including the setup check and the restore drill.
4. On the test browser (Chrome or Firefox, which resolve `*.localhost` themselves) trust both `.staging-idp/ca.crt` and Caddy's local authority.

Accounts, with the subject to give EduOS when creating each one:

| Sign-in name | Email | Subject |
|---|---|---|
| superintendent-a | superintendent-a@example.test | `a0000000-0000-4000-8000-000000000001` |
| principal-a | principal-a@example.test | `a0000000-0000-4000-8000-000000000002` |
| teacher-a | teacher-a@example.test | `a0000000-0000-4000-8000-000000000003` |
| parent-a | parent-a@example.test | `a0000000-0000-4000-8000-000000000004` |
| student-a | student-a@example.test | `a0000000-0000-4000-8000-000000000005` |
| superintendent-b | superintendent-b@example.test | `b0000000-0000-4000-8000-000000000001` |
| not-provisioned | not-provisioned@example.test | never set up: it must be refused |

Signing out of EduOS does not sign out of the provider, so use a new private window for each account. To check sign-in without a browser, after the bootstrap of districts A and B, give Node both authorities in one file as `NODE_EXTRA_CA_CERTS`, set `EDUOS_REHEARSAL_PASSWORD` and run `node scripts/staging-signin-check.mjs`. Run it before creating principal-a or teacher-a by hand, because it expects them in the school it makes. It creates a school, a principal and a teacher in district A, checks that district B can't see or change them, and that signing out ends the session. It doesn't set up or sign in the parent or student account. CI does this on every pull request.

## Restore drill

The database publishes no port and the app image has no backup tools, so the drill runs on the host. The host needs Node 24 with the app's packages (`npm ci --omit=dev` in `eduos/`) and PostgreSQL 16 client tools. Both districts need at least one student, or the drill refuses to pass. From `eduos/`, with the stack running and `EDUOS_ENV_FILE` exported as above:

```bash
# Your decision, no default: what must stay free on the host and on the database's disk after the copy.
export DRILL_MIN_FREE_BYTES=<bytes> DRILL_MIN_FREE_INODES=<inodes>
./scripts/compose-restore-drill.sh ~/eduos-drill-1 --env-file .env.staging -p eduos-private-staging \
  -f docker-compose.yml -f docker-compose.staging.yml --profile edge
```

It snapshots the `eduos` database, restores it into a new `eduos_drill_…` database on the same server and writes `report.json`. It drops nothing: the copy and the dump stay, so keep the output directory private and use a new one each time. What the drill checks is in [MIGRATIONS.md](MIGRATIONS.md#restore-rehearsal-inf-05). CI runs the same script against the local development stack, not against this staging profile.

## Self-hosted tools: optional follow-ups, not runtime dependencies

| Candidate | EdOS use / acceptance gate |
|---|---|
| [Tailscale](https://tailscale.com/docs/features/access-control/grants) | Private operator transport for SSH local forwarding (for example an approved SSH connection forwarding local 8443 to the server's 127.0.0.1:8443). Explicit operator grants/device approval and non-member denial; verify applicable plan terms. Do not expose district or Master Control access through public sharing. |
| [Rclone crypt](https://rclone.org/crypt/) | INF-05: transfer an already-completed, encrypted/versioned synthetic PostgreSQL dump to approved independent storage. Confirm ciphertext destination, key recovery, retained older versions and clean restore with the original runtime roles. Never sync the live PostgreSQL data directory or use destructive mirror mode; no real backups sent to a provider without approval. |
| [Uptime Kuma](https://github.com/louislam/uptime-kuma) | INF-17: optional independent HTTP health probe in a private environment, ideally separate from the application host. Keep existing Prometheus/SLOs; measure availability and exercise a fake outage/recovery. No Docker socket, pupil information, real alerts or new public port. |
| [Whisper](https://github.com/openai/whisper) | APP-03: separate offline, teacher-controlled caption experiment against approved synthetic audio. Compare time, RAM and word errors against a teacher-reviewed transcript; no recording students, voice identification, automatic publishing or persistent AI service on staging. |
| [Proxmox VE](https://www.proxmox.com/en/products/proxmox-virtual-environment/requirements) | Optional VM isolation when the old Dell supports it; budget host resources in addition to guest allocations. Plain supported Linux with Docker is the earlier, simpler option. No privileged community helper scripts or AI management of the hypervisor. |

Reference: [27 self-hosted apps, Dec 22](https://www.tiktok.com/@mapplebox.com/photo/7722207009386335510). Its reported 10.1 GB total RAM represents the author's own workload, not EduOS. Benchmark the existing application before adding services. The original stack already supplies Caddy, PostgreSQL, Docker health checks and Prometheus endpoint; no new app runtime packages or subscriptions are needed for this slice.
