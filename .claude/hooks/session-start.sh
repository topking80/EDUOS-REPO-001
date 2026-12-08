#!/bin/bash
set -euo pipefail

# Cloud sessions only.
if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-.}/eduos"

# Reinstall only when the manifest, lockfile or this script changed since the last good install.
hashes=node_modules/.session-start.sha256
if ! sha256sum --check --status "$hashes" 2>/dev/null; then
  rm -f "$hashes"
  npm ci --no-audit --no-fund
  sha256sum package.json package-lock.json ../.claude/hooks/session-start.sh > "$hashes" || rm -f "$hashes"
fi
