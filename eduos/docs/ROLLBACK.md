# Rolling back a deployment (INF-16)

Migrations only go forward. A rollback redeploys the previous release's code against the newer
schema; it never reverses a migration or removes data. Whether that works depends on the two
releases, so rehearse it for the exact pair **before** you upgrade.

## Oldest release you can roll back to

On this schema the floor is `765344ca` (the merge of #1203, 27 December 2026). CI rehearses a rollback
to it on every change (the `integration-shards (1/4)` job in `.github/workflows/ci.yml`), so a change that
would end that fails before it merges.

Releases before it can't be redeployed: their runtime grants name `eduos_readiness_family_records(uuid)`,
which `db/414` removed, so their migrator fails. No EduOS release has been deployed to production, so
nothing running needs that rollback.

When the check fails, keep the object the older release names (drop it in a later release, once the floor
has passed it). Moving the floor forward gives up rollback to the releases before it: that is the owner's
decision, recorded in the pull request. After the first production deployment, the floor is the commit
running in production.

## Before an upgrade

1. Record the commit running in production, and take a database backup
   (`npm run db:restore-drill` checks that a backup restores).
2. From a checkout of the release you are about to deploy, with full git history and a scratch
   PostgreSQL 16 superuser (never a production database):

       EDUOS_TEST_PG_URL=postgres://… EDUOS_ROLLBACK_FROM=<production commit> npm run rollback:rehearsal

The rehearsal migrates a new database with this release, runs the previous release's migrator on it
(as redeploying that release would), starts the previous server as the runtime role, and requests
its parameterless `/api` GET routes as each test account. Every test account must sign in and
return its expected identity from `/api/me`. The rehearsal fails on a migrator or sign-in error,
an identity mismatch, or any 5xx response.

Before rolling back, it also starts this release and records an assignment, a submission, a grade
and attendance. The previous server must read those rows, answer a few reads by id, accept the same
kinds of write, and refuse another district's reads and writes. Sessions opened on this release are
used on the previous one. Other writes and reads by id are not covered; rehearse the ones the failed
release changed by hand.

## If the rehearsal passes

Redeploy the previous release's image. Let its `migrate` step run as usual: it applies no new
migrations and puts that release's runtime grants back. Then check `/health`, sign in as one staff
account, and open the screens the failed release changed. If you were also using tools from the
newer release (jobs, dispatchers), run those from the previous release too.

## If it fails

**Do not roll back to that release.** Choose one, and record the choice with the release evidence
([ENG-07](ENG-07-RELEASE-EVIDENCE-REVIEW.md)):

- **Fix forward** (preferred): ship a corrected release on the current schema.
- **Restore the pre-upgrade backup** and deploy the previous release. Everything written since the
  backup is lost, so this needs the district's explicit decision.

The usual failure is `its migrator failed (function … does not exist)`: a newer migration replaced a
database function that the previous release's grants name. The grants are applied as one statement
batch, so a failed run changes nothing, and in `docker-compose.yml` the `app` service will not start
because `migrate` did not complete. Do not get around this with `MIGRATE_APPLY_GRANTS=false`: the old
code would still call the replaced function.

## What the rehearsal does not cover

Writes, routes that take an id, background jobs, the web and Flutter clients, Master Control, and
behaviour with production data or volumes.
