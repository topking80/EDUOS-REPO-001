#!/usr/bin/env bash
# INF-17: scrape-loss drill against a running Compose stack. A temporary Prometheus scrapes /metrics with
# the stack's own METRICS_TOKEN and evaluates monitoring/eduos-alerts.yml unchanged; the app is stopped
# until EduOSScrapeUnavailable fires, then started until it clears. About three minutes.
# Synthetic rehearsal stacks only: the app is down for over two minutes. No Alertmanager and no
# receiver, so nothing is sent; Prometheus joins only the internal network and publishes no port.
#
#   ./scripts/compose-alert-drill.sh <docker compose arguments...>
set -euo pipefail
[ $# -ge 1 ] || { echo "usage: $0 <docker compose arguments...>" >&2; exit 2; }
cd "$(dirname "$0")/.."
dc=(docker compose "$@")
app=$("${dc[@]}" ps -q app)
[ -n "$app" ] || { echo "no running app service in that Compose project" >&2; exit 1; }
# It stops the app, so it runs only against the private staging project.
project=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$app")
[ "$project" = eduos-private-staging ] || { echo "refused: this drill stops the app and runs only on the eduos-private-staging project" >&2; exit 1; }
net=$(docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$app" | grep '_backend$')

umask 077
work=$(mktemp -d)
prom=eduos-alert-drill-$$
cleanup() {
  local code=$?
  [ "$code" = 0 ] || docker logs --tail 40 "$prom" >&2 || true
  docker start "$app" >/dev/null || true
  docker rm -fv "$prom" >/dev/null 2>&1 || true
  rm -rf "$work"
  exit "$code"
}
trap cleanup EXIT

"${dc[@]}" exec -T app printenv METRICS_TOKEN | tr -d '\r\n' > "$work/token"
[ -s "$work/token" ] || { echo "METRICS_TOKEN is not set for the app" >&2; exit 1; }
cat > "$work/prometheus.yml" <<'YAML'
global: { scrape_interval: 5s, scrape_timeout: 4s, evaluation_interval: 5s }
rule_files: [/drill/eduos-alerts.yml]
scrape_configs:
  - job_name: eduos
    authorization: { credentials_file: /drill/token }
    static_configs: [{ targets: ["app:8080"] }]
YAML
cp monitoring/eduos-alerts.yml "$work/"
# Runs as this user so it can read the private files above; its data stays in memory.
docker run -d --name "$prom" --network "$net" --user "$(id -u):$(id -g)" \
  -v "$work:/drill:ro" --tmpfs /data:mode=1777 prom/prometheus:v3.5.0 \
  --config.file=/drill/prometheus.yml --storage.tsdb.path=/data >/dev/null

# wait_for <what> <seconds> <PromQL>: passes once the query returns a sample. Every query names something
# that must exist, so an unreachable or empty Prometheus never passes.
wait_for() {
  local start=$SECONDS out
  while [ $((SECONDS - start)) -lt "$2" ]; do
    out=$(docker exec "$prom" promtool query instant http://127.0.0.1:9090 "$3" 2>/dev/null) || out=
    case $out in *" => "*) echo "PASS: $1 after $((SECONDS - start))s: $out"; return ;; esac
    sleep 2
  done
  echo "FAIL: $1 not seen within $2s" >&2
  return 1
}
alert='ALERTS{alertname="EduOSScrapeUnavailable"'
healthy="eduos_queue_backlog_up{job=\"eduos\"} == 1 unless on() $alert}"

wait_for "authenticated scrape healthy, alert inactive" 60 "$healthy"
docker stop "$app" >/dev/null
wait_for "alert fired with the app stopped" 200 "$alert,alertstate=\"firing\"}"
docker start "$app" >/dev/null
wait_for "alert cleared with the app back" 90 "$healthy"
