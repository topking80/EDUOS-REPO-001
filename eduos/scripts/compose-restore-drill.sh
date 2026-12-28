#!/usr/bin/env bash
# INF-05: run the restore drill from the host against the database of a running Compose stack.
# Synthetic data only. Nothing is dropped: the copy database and the files stay for inspection.
#
#   ./scripts/compose-restore-drill.sh <new output directory> <docker compose arguments...>
#
# Needs on the host: Linux, Node 24 with the app's packages (npm ci --omit=dev) and PostgreSQL 16
# client tools (set PG_BIN if they aren't on PATH). The database publishes no port; a Linux host
# still reaches the container at its own address.
set -euo pipefail
[ $# -ge 2 ] || { echo "usage: $0 <new output directory> <docker compose arguments...>" >&2; exit 2; }
out=$(realpath -m "$1"); shift
cd "$(dirname "$0")/.."
dc=(docker compose "$@")
db=$("${dc[@]}" ps -q db)
[ -n "$db" ] || { echo "no running db service in that Compose project" >&2; exit 1; }
PGHOST=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$db")
PGUSER=$("${dc[@]}" exec -T db printenv POSTGRES_USER)
PGPASSWORD=$("${dc[@]}" exec -T db printenv POSTGRES_PASSWORD)
export PGHOST PGUSER PGPASSWORD PGPORT=5432
umask 077
mkdir "$out"   # fails if it already exists: a drill never reuses files
target="eduos_drill_$(date -u +%Y%m%d%H%M%S)"
PGDATABASE=eduos node scripts/restore-drill.js snapshot "$out/eduos.dump" "$out/eduos.sha256" "$out/eduos.json"
PGDATABASE=postgres node scripts/restore-drill.js restore "$out/eduos.dump" "$out/eduos.sha256" "$out/eduos.json" \
  "$target" eduos_owner eduos_app "$out/report.json"
echo "PASS: restored into $target. Report: $out/report.json"
