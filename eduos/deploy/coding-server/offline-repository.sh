#!/usr/bin/env bash
# Package a trusted local main revision, or restore without a network remote.
set -euo pipefail
usage() { echo "usage: bash $0 pack REPO PAYLOAD | restore PAYLOAD DEST" >&2; exit 2; }
[[ $# == 3 ]] || usage
case "$1" in
  pack)
    repo=$(realpath "$2")
    mkdir -p "$3"
    payload=$(realpath "$3")
    [[ ! -e "$payload/repository.bundle" && ! -e "$payload/repository.commit" ]] || exit 1
    [[ $(git -C "$repo" rev-parse --is-shallow-repository) == false ]] || { echo "Full history required" >&2; exit 1; }
    revision=$(git -C "$repo" rev-parse --verify refs/heads/main^{commit})
    tmp=$(mktemp -d "$payload/.bundle.XXXXXX")
    trap 'rm -rf "$tmp"' EXIT
    git -C "$repo" bundle create "$tmp/repository.bundle" refs/heads/main
    [[ $(git bundle list-heads "$tmp/repository.bundle" refs/heads/main) == "$revision refs/heads/main" ]]
    git -C "$repo" bundle verify "$tmp/repository.bundle"
    printf '%s\n' "$revision" > "$tmp/repository.commit"
    mv "$tmp/repository.bundle" "$payload/repository.bundle"
    mv "$tmp/repository.commit" "$payload/repository.commit"
    ;;
  restore)
    payload=$(realpath "$2")
    dest=$(realpath -m "$3")
    [[ ! -e "$dest" ]] || { echo "Destination already exists" >&2; exit 1; }
    revision=$(cat "$payload/repository.commit")
    [[ "$revision" =~ ^[0-9a-f]{40}$ ]] || exit 1
    [[ $(git bundle list-heads "$payload/repository.bundle" refs/heads/main) == "$revision refs/heads/main" ]]
    tmp=$(mktemp -d "$(dirname "$dest")/.restore.XXXXXX")
    trap 'rm -rf "$tmp"' EXIT
    # Keep main unchecked out until the bundle fetch succeeds.
    git -C "$tmp" init -q -b eduos-restore
    git -C "$tmp" bundle verify "$payload/repository.bundle"
    git -C "$tmp" -c core.hooksPath=/dev/null fetch --no-tags "$payload/repository.bundle" refs/heads/main:refs/heads/main
    git -C "$tmp" -c core.hooksPath=/dev/null checkout -q main
    [[ $(git -C "$tmp" rev-parse HEAD) == "$revision" ]]
    git -C "$tmp" fsck --full
    mv -T --no-clobber "$tmp" "$dest"
    [[ ! -d "$tmp" ]] || exit 1
    ;;
  *) usage ;;
esac
