# Upgrading to EduOS 37.7.4

## 1. Check the runtime

Use Node.js 22 or later and PostgreSQL 15 or later. The package requires
Node.js 22+. For local development, `src/config.js` optionally loads variables
through `dotenv/config` when that package is available; production can inject
environment variables directly.

## 2. Run migrations as the owner

From the `eduos/` package, run migrations with the database owner URL:

```sh
DATABASE_URL=<owner url> npm run db:migrate
```

The runner has a fixed migration list through
`050_restore_safe_generated_columns.sql`. It discovers later numbered files
with `shippedMigrations()` and applies them in filename order. This checkout
ships 197 numbered migrations through
`205_custody_school_local_end_date.sql`; migration numbers 084 and 141–149 are
unused. Do not add later migrations to the fixed list.

After migrations, the runner reapplies `db/runtime_grants.template.sql` on
every run unless `MIGRATE_APPLY_GRANTS=false`. The template substitutes
`EDUOS_APP_ROLE` (default `eduos_app`) and the connected database name. The
runtime role must already exist, must not be a superuser or have `BYPASSRLS`,
and must not own EduOS tables. Migration and server startup refuse unsafe
runtime roles.

## 3. Start the application

`assertSchemaReady()` refuses startup if `schema_migrations` is missing, the
runtime role cannot read it because grants are stale, or any shipped migration
is unapplied. Its error directs operators to run `npm run db:migrate` with
`DATABASE_URL` set to the migration owner role.

## 4. 37.7.4 changes

The weather Update/Cancel fix is migration
`133_weather_alert_updates.sql`. It replaces `eduos_weather_record` with
`CREATE OR REPLACE`; it makes no table changes and adds no grants. See
`RELEASE-NOTES-37.7.4.md` for the release details.

The Flutter app version in `mobile/flutter/pubspec.yaml` is
`37.7.4+370704`, aligned with the package version 37.7.4.
