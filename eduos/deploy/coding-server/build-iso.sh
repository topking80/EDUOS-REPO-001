#!/usr/bin/env bash
# SRV-01: builds the EdOS coding server's USB/iDRAC installer from the official Ubuntu Server ISO.
#   ./build-iso.sh EdOS-Server-amd64.iso [already-downloaded-ubuntu.iso]
# Needs curl and xorriso. The ISO holds no password, key or token. Never commit it.
set -euo pipefail

# From https://releases.ubuntu.com/24.04/SHA256SUMS, whose signature by Ubuntu's CD image key
# (843938DF228D22F7B3742BC0D94AA3F0EFE21092) was checked when this was pinned. Recheck it when updating.
UBUNTU=ubuntu-24.04.5-live-server-amd64.iso
UBUNTU_SHA256=97f3d7ffb032c3eb3b23d2c8be9cc76e60c2c1f2c0146ba5ba9fe01cafae0fd8

out=${1:?usage: build-iso.sh <output.iso> [ubuntu.iso]}
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
[ ! -e "$out" ] || { echo "$out already exists" >&2; exit 1; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp" "$out.part"' EXIT
base=${2:-$tmp/$UBUNTU}
[ -n "${2:-}" ] || curl -fL --retry 5 "https://releases.ubuntu.com/24.04/$UBUNTU" -o "$base"
echo "$UBUNTU_SHA256  $base" | sha256sum -c -

# "replay" keeps Ubuntu's own BIOS and UEFI boot setup.
xorriso -indev "$base" -outdev "stdio:$out.part" -boot_image any replay \
  -map "$here/autoinstall.yaml" /autoinstall.yaml \
  -map "$here/setup.sh" /edos/setup.sh \
  -map "$here/edos-setup.service" /edos/edos-setup.service
mv "$out.part" "$out"
sha256sum "$out"
