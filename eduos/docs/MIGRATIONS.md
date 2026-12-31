# Database migrations, backup, rollback and recovery

## Inventory

Numbered `db/NNN_*.sql` migration files are discovered and applied in
lexicographic order by `src/db.js` and `src/migrate.js`. Each one is recorded
in `schema_migrations` once applied. The API refuses to start if any discovered
migration is missing from that table. After the migrations, `src/migrate.js`
re-applies the runtime role's grants (`db/runtime_grants.template.sql`) on
every run.

## Roles

| Role | Used for | Must be |
|---|---|---|
| Owner (`DATABASE_URL` when migrating) | `npm run db:migrate`, notification dispatch, retention | Owns the tables; not a superuser |
| Runtime (`EDUOS_APP_ROLE`, the API's `DATABASE_URL`) | The API | Not a superuser, no `BYPASSRLS`, owns nothing |
| Backup | `pg_dump` | A superuser or a role with `BYPASSRLS` |

The owner can't take backups. Most tables have forced row-level security,
and `pg_dump` stops at the first one ("query would be affected by
row-level security policy"). `test/integration/backup-restore.test.js` pins
this.

## Upgrading

1. Take a backup with the backup role and keep it until the new version has
   run for a while:
   `pg_dump -Fc -f eduos-before-<version>.dump "<backup-role URL>/eduos"`
2. Stop the API, or put it in maintenance mode.
3. Run `npm run db:migrate` with the owner's URL and `EDUOS_APP_ROLE` set.
   Each migration runs in its own transaction. If one fails, that migration
   is rolled back completely, the run stops, and the API won't start on the
   new version (a migration is missing). Fix the cause and run it again; the
   migrations that already succeeded are skipped.
4. Start the new version of the API.

`test/integration/upgrade-path.test.js` upgrades a populated database from
an older release this way and checks the result.

## Rolling back

Migrations only go forward; there are no down migrations. To undo an
upgrade, restore the backup from step 1 and run the previous version:

```bash
createdb -O <owner> eduos_restored
pg_restore --exit-on-error --no-owner --role <owner> -d "<superuser URL>/eduos_restored" eduos-before-<version>.dump
DATABASE_URL="<owner URL>/eduos_restored" EDUOS_APP_ROLE=<runtime role> npm run db:migrate   # re-applies grants; nothing else to do
```

Then point the previous API version's `DATABASE_URL` (runtime role) at
`eduos_restored`, or rename the databases. Anything written after the backup
is lost, so restore only if the new version can't be fixed forward.

`--exit-on-error` makes any failed statement stop the restore, so you never
run on a partial copy. `test/integration/backup-restore.test.js` runs this
procedure on every CI run: it backs up a populated database, restores it into
a new one, re-applies grants, and checks that the API serves it as the
runtime role with districts still isolated.

### Recovering after loss of the PostgreSQL server

A database dump does not carry cluster-level login roles or their credentials.
On the replacement server, before creating the restored database, recreate
the owner and runtime roles with the exact role names referenced by the dump
and new credentials from your secret store. Neither role should be a
superuser or have `BYPASSRLS`; the runtime role should not own any restored
objects. Provision any other referenced roles and required extensions before
restoring. Use a database name that is not serving traffic and leave the API
pointed away from that database until the restore, grants and smoke checks
are complete. If the restore fails midstream, do not reuse the partial
database for another attempt; start with a new empty database.

The integration workflow runs this rehearsal against a **second PostgreSQL
cluster**, then signs in through OIDC and verifies the restored API as the
runtime role. To run just the drill locally, set `EDUOS_TEST_PG_URL` and
`EDUOS_TEST_RESTORE_PG_URL` to superuser URLs on two disposable clusters and
run `node --test test/integration/backup-restore.test.js` from `eduos/`.
Without a restore URL it runs only the same-cluster rollback case. Do not
point the rehearsal at a live cluster. This drill does not validate
production backup retention, point-in-time recovery, or recovery times.

## Restore rehearsal (INF-05)

Use only trusted synthetic data on isolated disposable clusters. From `eduos/`,
use a private directory with fresh filenames and keep the completed files
unchanged. A checksum detects corruption but cannot authenticate a dump.
Use matching PostgreSQL clients on PATH or set `PG_BIN` to their directory.
Supply credentials through a protected `PGPASSFILE` or inject `PGPASSWORD`
through the environment. Example for a local throwaway cluster with the
roles above and at least two districts with students (demo seed alone has one):

```sh
export PGHOST=127.0.0.1 PGPORT=5481 PGUSER=postgres
export DRILL_MIN_FREE_BYTES=<bytes> DRILL_MIN_FREE_INODES=<inodes>
# Free space on the database server's data disk now, from `df` there. Inodes: `none` if it has no fixed count.
export DRILL_DATA_FREE_BYTES=<bytes> DRILL_DATA_FREE_INODES=<inodes>
PGDATABASE=eduos_demo npm run db:restore-drill -- snapshot demo.dump demo.sha256 demo.json
PGDATABASE=postgres npm run db:restore-drill -- restore demo.dump demo.sha256 demo.json eduos_copy eduos_owner eduos_app report.json
```

Both `DRILL_MIN_FREE_*` settings are required positive whole numbers with no
default: the free bytes and inodes the operator requires to remain. The byte
check first subtracts the source database's size, for the dump and again for
the copy. Leave room in the setting for write-ahead log and other work. The
inode check doesn't estimate the files a copy adds, so allow for those too. The
snapshot checks the dump's directory before it creates a file. The restore
needs `DRILL_DATA_FREE_BYTES` and `DRILL_DATA_FREE_INODES`, what `df` shows free
on the database server's data disk, and checks them before `CREATE DATABASE`.
The drill runs no command on that server, so these are the operator's
measurement; `compose-restore-drill.sh` takes them from the database container.
If the write-ahead log is on another disk, give the smaller figures. A disk with
no fixed inode count takes `none`. Low headroom stops the drill with nothing
created.

Snapshot needs all-table read access, RLS bypass and permission to run
`pg_control_system()`. It keeps a read-only
repeatable-read transaction open for `pg_dump -Fc --snapshot`. The sidecar
is a bare SHA-256 hex digest. JSON contains `source` (database name), `systemId`
(cluster system identifier as a string), `sha256`, `constraints` (public
constraint entries with `relname`, `conname` and `convalidated`),
`counts` (public table names to decimal strings), `forced` (forced RLS table
names), `districts` (number with students), `snapshotAt` (UTC start of the
snapshot transaction) and `databaseBytes` (source size). Manifests made before
these last two fields existed are refused; take a new snapshot.

For restore, point the environment at the target cluster's maintenance
database as superuser. After the three files, pass the new database, existing
owner and runtime login roles, and new report path. Use simple lowercase SQL
identifiers. The drill checks the digest and archive listing before creation,
rejects the source name on the same cluster, and allows it on a replacement
cluster with a different system identifier. It uses
`CREATE DATABASE ... TEMPLATE template0` so an existing name fails atomically.
It checks emptiness and never drops anything. Keep failed copies isolated
for diagnosis and use a fresh name for each retry.

The drill compares the exact shipped migration names, counts, forced RLS
and public constraint names, tables and validation states. Checks deferred
by migrations 138, 220 and 319 stay deferred. Invalid indexes fail the drill.
It compares direct runtime grants before and after applying the release
template as owner, then rolls back the transaction. When the runtime role
has another name, direct table, column, sequence or function grants to
`eduos_app` also fail the check. It tests the restored permissions for
own-district visibility and cross-district denial under runtime session
authorization. For every forced-RLS table with a `district_id` that the runtime
role may read, it also requires no rows of another district and no rows at all
without a district, as no role and as superintendent, from two districts. No
forced table is exempt: the policies on `transferred_records` and
`viewer_pass_orders` that let a named family, private school or viewer see
across districts must show nothing when no such person is set. The report's
`isolation` gives how many tables were checked, how many of those held rows (an empty
table proves nothing), and the names of district tables outside the check
because the runtime role can't read them or row security isn't forced
(reviewed in `test/integration/rls-coverage.test.js`). Student inserts and
updates across districts, or without one, must be refused while the same
own-district writes work; all are rolled back. Fewer than two populated districts fails. Master Control
archives stop before creation with instructions to run `npm run mc:after-restore`
before serving a separately restored Master Control instance. With migration
017, recording a restore appends a clear to existing boundary selection history.
A backup may predate a withdrawal or clear. Check current publication and
withdrawal records before an operator selects again or uses an explicit
release ID. Districts need no such step.

Exit 0 means success, 1 failure, 2 bad usage. Restore writes JSON with
`ok`, `created`, total `ms`, `checks` keyed by attempted step with `ok` and
`ms`, `afterRestore` once identified, `dumpBytes`, `sourceDatabaseBytes`,
`databaseBytes` (the restored copy), `snapshotAt`, `headroom` and `isolation`. It stops at the first failure.
The synthetic Compose CI run retains a sanitized JSON projection of check outcomes, timings, sizes, headroom and isolation counts: successful reports for 30 days, failed reports (when created and valid) for 7 days. No raw dump, checksum, manifest, table names, arbitrary text or credentials are uploaded. A failure before report creation retains no report; a missing or invalid successful report fails CI. This does not change operator backup retention or cleanup.\nTimings measure this run only. The owner still supplies the approved recovery
environment and evidence for real backups, retention, off-site copies,
point-in-time recovery and recovery times.
See [INF-04 disaster recovery acceptance](INF-04-DISASTER-RECOVERY-ACCEPTANCE.md) for the full sequence and sign-off.

## School and district backup candidate evaluation (INF-05)

Keep the existing logical dump and restore drill above as the accepted baseline; file-copy and synchronization tools are not database backup mechanisms. On an owner-approved disposable host, evaluate only synthetic data and compare two distinct candidate roles:

- [pgBackRest](https://github.com/pgbackrest/pgbackrest) ([MIT license](https://github.com/pgbackrest/pgbackrest/blob/main/LICENSE)) for PostgreSQL-consistent physical backup/WAL archive and point-in-time recovery. Verify the pinned release supports PostgreSQL 16 and required platform, and test a complete isolated recovery including missing/corrupted WAL and wrong system identifier. Physical backup includes tenant data and cluster-level state; it is never a school-level export, and must not be served or shared across district boundaries.
- [restic](https://github.com/restic/restic) (BSD-2-Clause) for encrypted, deduplicated snapshots of approved non-database artifacts and already-consistent dump outputs, plus integrity checking and fresh-directory restore. Do not snapshot live PostgreSQL data directories, secrets, or private student assets into a general-purpose repository. Synchronization and RAID do not provide independent backup or prove point-in-time recovery.

The two techniques are complementary, not replacements for the exact-schema, counts, grants and runtime-role isolation assertions in this drill. Separate district ownership, keys and repositories; separate Master Control from district recovery. Store recovery credentials separately from backup data, never in command output. Require resource-headroom checks (free bytes and inodes, bounded CPU/memory and an owner-approved abort threshold), digest/manifest reconciliation, failure on missing or corrupt data, no automatic deletion/retention changes, and no serving traffic from a partially restored cluster. Exercise a disconnected synthetic restore to a fresh target and verify non-owner, non-BYPASSRLS access before measuring RTO/RPO; report actual evidence, not promised recovery time. Respect the existing migration-414 rollback floor and forward-fix posture.

An independent operator must approve exact versions/licenses, storage, retention, encryption/key recovery, disk limits and restoration procedure before installation or automation. No package, live database, backup destination, retention setting or restore was changed by this documentation slice. Production remains HOLD.

## Writing migrations

- **Changing existing rows:** migrations run as the owner with no district
  set, and most tenant policies have no owner exception. A plain `UPDATE`,
  `DELETE` or `INSERT ... SELECT` over a tenant table silently matches
  nothing. Loop over the districts in a `DO` block and set `app.district_id`
  for each one (see `db/049_rls_backfill_repair.sql`). Then add a row to
  `upgrade-path.test.js` that the migration must change.
- **Functions used by generated columns, indexes, defaults or constraints:**
  name the schema of everything they call (`public.eduos_redact_tokens(...)`).
  `pg_restore` runs with an empty `search_path` (see
  `db/050_restore_safe_generated_columns.sql`).
- **New functions** start with no EXECUTE for anyone: the grants template
  revokes PUBLIC on every run. Grant the runtime role only what it calls,
  including any helper a row-level security policy calls.
  `upgrade-path.test.js` fails if a policy helper isn't executable by the
  runtime role, or if any EduOS function is executable by PUBLIC.
