#!/usr/bin/env bash
# SRV-01: installs the EdOS coding server's tools on Ubuntu Server 24.04.
# Runs as root on first boot (edos-setup.service). Safe to run again: sudo /opt/edos/setup.sh
# Coding and testing with made-up data only; never a home for district data.
set -euo pipefail

NODE_MAJOR=24
FLUTTER=3.47.9
ANDROID_TOOLS=commandlinetools-linux-17093898_latest.zip
ANDROID_TOOLS_SHA1=004febf4fc1c08a429c3a8bb9811ce5b48c69652 # Google publishes only SHA-1 for this file
CHROME_KEY=EB4C1BFD4F042F6DDDCCEC917721F63BD38B4796
IMPECCABLE=3c761b60f7ef4c27c8254692b7138b63ff9a90df

die() { echo "EdOS setup: $*" >&2; exit 1; }
step() { echo "EdOS setup: $*"; }

[ "$(id -u)" = 0 ] || die "run it with sudo"
# shellcheck source=/dev/null
. /etc/os-release
[ "$ID $VERSION_ID" = "ubuntu 24.04" ] || die "needs Ubuntu 24.04, found $PRETTY_NAME"
admin=$(getent passwd 1000 | cut -d: -f1)
[ -n "$admin" ] || die "no admin user (UID 1000)"
home=$(getent passwd 1000 | cut -d: -f6)
as_admin() { runuser -u "$admin" -- env HOME="$home" "$@"; }

exec 9> /run/edos-setup.lock
flock -n 9 || { step "already running (first boot starts it); waiting for that to finish"; flock 9; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fetch() { curl -fsSL --retry 5 --retry-connrefused "$1" -o "$2"; }
# fetch_checked URL FILE HASH TOOL
fetch_checked() {
  fetch "$1" "$2"
  echo "$3  $2" | "${4:-sha256sum}" -c - # sha256sum -c, or sha1sum -c
}

# Ubuntu's own automatic updates may hold the package lock for a while.
apt() { apt-get -o DPkg::Lock::Timeout=600 "$@"; }

step "system packages"
export DEBIAN_FRONTEND=noninteractive
apt update -q
apt install -yq git gh docker.io docker-buildx docker-compose-v2 ufw unattended-upgrades \
  openssh-server curl gnupg make python3 openjdk-17-jdk-headless unzip xz-utils zip libglu1-mesa
# Without its extras, which would add a second network manager.
apt install -yq --no-install-recommends cockpit

step "access"
if [ -s "$home/.ssh/authorized_keys" ]; then
  # Sorts before 50-cloud-init.conf: sshd keeps the first value it reads.
  printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no\n' > /etc/ssh/sshd_config.d/10-edos.conf
  systemctl try-reload-or-restart ssh
else
  echo "WARNING: $admin has no SSH key. Add one to $home/.ssh/authorized_keys, then run this script again." >&2
fi
ufw default deny incoming
ufw allow OpenSSH
ufw --force enable
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
# Reach the dashboard with: ssh -L 9090:127.0.0.1:9090 <server>
mkdir -p /etc/systemd/system/cockpit.socket.d
printf '[Socket]\nListenStream=\nListenStream=127.0.0.1:9090\n' > /etc/systemd/system/cockpit.socket.d/edos.conf
systemctl daemon-reload
systemctl enable cockpit.socket
systemctl restart cockpit.socket

step "containers"
# Published container ports bypass ufw, so they bind to this machine unless a compose file says otherwise.
cat > "$tmp/daemon.json" <<'JSON'
{
  "ip": "127.0.0.1",
  "default-network-opts": { "bridge": { "com.docker.network.bridge.host_binding_ipv4": "127.0.0.1" } }
}
JSON
if ! cmp -s "$tmp/daemon.json" /etc/docker/daemon.json; then
  install -D -m 644 "$tmp/daemon.json" /etc/docker/daemon.json
  systemctl restart docker
fi
usermod -aG docker "$admin"

step "Node $NODE_MAJOR"
if [ ! -x /opt/node/bin/node ]; then
  base=https://nodejs.org/dist/latest-v$NODE_MAJOR.x
  fetch "$base/SHASUMS256.txt" "$tmp/node.sums"
  read -r sum file < <(grep 'linux-x64.tar.xz$' "$tmp/node.sums")
  fetch_checked "$base/$file" "$tmp/node.tar.xz" "$sum"
  rm -rf /opt/node.new && mkdir /opt/node.new
  tar -xJf "$tmp/node.tar.xz" -C /opt/node.new --strip-components=1 --no-same-owner
  mv /opt/node.new /opt/node
fi
ln -sf /opt/node/bin/{node,npm,npx} /usr/local/bin/

step "Flutter $FLUTTER"
if [ ! -x /opt/flutter/bin/flutter ]; then
  base=https://storage.googleapis.com/flutter_infra_release/releases
  fetch "$base/releases_linux.json" "$tmp/flutter.json"
  read -r file sum < <(python3 -I -c 'import json, sys
r = next(r for r in json.load(open(sys.argv[1]))["releases"] if r["version"] == sys.argv[2] and r["channel"] == "stable")
print(r["archive"], r["sha256"])' "$tmp/flutter.json" "$FLUTTER")
  fetch_checked "$base/$file" "$tmp/flutter.tar.xz" "$sum"
  rm -rf /opt/flutter.new && mkdir /opt/flutter.new
  tar -xJf "$tmp/flutter.tar.xz" -C /opt/flutter.new --strip-components=1
  chown -R "$admin:" /opt/flutter.new
  mv /opt/flutter.new /opt/flutter
fi
ln -sf /opt/flutter/bin/{flutter,dart} /usr/local/bin/

step "Android tools"
sdk=/opt/android-sdk
if [ ! -x $sdk/cmdline-tools/latest/bin/sdkmanager ]; then
  fetch_checked "https://dl.google.com/android/repository/$ANDROID_TOOLS" "$tmp/android.zip" "$ANDROID_TOOLS_SHA1" sha1sum
  rm -rf $sdk/cmdline-tools && mkdir -p $sdk/cmdline-tools
  unzip -q "$tmp/android.zip" -d "$tmp"
  mv "$tmp/cmdline-tools" $sdk/cmdline-tools/latest
  chown -R "$admin:" $sdk
fi
echo "export ANDROID_HOME=$sdk" > /etc/profile.d/edos.sh

step "Chrome for browser tests"
if ! command -v google-chrome >/dev/null; then
  fetch https://dl.google.com/linux/linux_signing_key.pub "$tmp/chrome.pub"
  gpg --batch --homedir "$tmp" --show-keys --with-colons "$tmp/chrome.pub" | grep -q "^fpr:*$CHROME_KEY:" || die "unexpected Chrome signing key"
  gpg --batch --homedir "$tmp" --yes --dearmor -o /usr/share/keyrings/google-chrome.gpg "$tmp/chrome.pub"
  # The package keeps this same file up to date afterwards.
  echo "deb [arch=amd64 signed-by=/usr/share/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" > /etc/apt/sources.list.d/google-chrome.list
  apt update -q
  apt install -yq google-chrome-stable
fi

step "Claude Code and Impeccable"
[ -x /opt/node/bin/claude ] || npm install --global --no-audit --no-fund @anthropic-ai/claude-code
ln -sf /opt/node/bin/claude /usr/local/bin/
skill=$home/.claude/skills/impeccable
if [ ! -f "$skill/SKILL.md" ]; then
  # The commit id is the checksum. Only the skill is copied, not its automatic hooks.
  git init -q "$tmp/impeccable"
  git -C "$tmp/impeccable" fetch -q --depth 1 https://github.com/pbakaus/impeccable "$IMPECCABLE"
  git -C "$tmp/impeccable" checkout -q FETCH_HEAD
  as_admin mkdir -p "$home/.claude/skills"
  cp -r "$tmp/impeccable/plugin/skills/impeccable" "$skill"
  chown -R "$admin:" "$skill"
fi

step "checking every tool as $admin"
for tool in "git --version" "gh --version" "docker compose version" "node --version" "flutter --version" \
  "java -version" "google-chrome --version" "claude --version"; do
  # shellcheck disable=SC2086 # a command and its argument
  as_admin $tool || die "$tool failed"
done
mkdir -p /var/lib/edos
touch /var/lib/edos/setup-done
step "finished"
