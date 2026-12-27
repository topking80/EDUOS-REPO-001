#!/usr/bin/env bash
# SRV-04: installs the offline coding worker. Needs no internet, and the local model first (offline-model.sh).
# Run it from a trusted checkout as the person who will hand it jobs: sudo eduos/deploy/coding-server/offline-worker-install.sh
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
die() { echo "EdOS agent: $*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "run it with sudo"
owner=${SUDO_USER:-root}
[ "$owner" != root ] || die "run it with sudo from your own account, not as root"
id edos-model >/dev/null 2>&1 || die "install the local model first: offline-model.sh"
command -v node >/dev/null || die "Node is missing: run setup.sh first"

id edos-agent >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /usr/sbin/nologin edos-agent
install -d -m 755 /opt/edos/agent
# The service runs these root-owned copies, never the checkout.
install -m 644 "$here"/offline-worker.py "$here"/offline-unit.py "$here"/offline-model-check.py /opt/edos/agent/
install -d -m 755 -o "$owner" /var/spool/edos-agent
install -d -m 755 -o edos-agent -g edos-agent /var/lib/edos-agent
install -m 644 "$here/edos-agent.service" /etc/systemd/system/
systemctl daemon-reload
echo "EdOS agent: installed for $owner"
