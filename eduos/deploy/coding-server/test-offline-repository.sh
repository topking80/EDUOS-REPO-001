#!/usr/bin/env bash
set -euo pipefail
script=$(realpath "$(dirname "$0")/offline-repository.sh")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git init -q -b main "$tmp/source"
git -C "$tmp/source" config user.name Fixture
git -C "$tmp/source" config user.email fixture@example.invalid
echo initial > "$tmp/source/file"
git -C "$tmp/source" add file
git -C "$tmp/source" commit -qm initial
bash "$script" pack "$tmp/source" "$tmp/payload"
for default_branch in main master; do
  GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=init.defaultBranch GIT_CONFIG_VALUE_0="$default_branch" \
    bash "$script" restore "$tmp/payload" "$tmp/restored-$default_branch"
  [[ $(git -C "$tmp/restored-$default_branch" rev-parse HEAD) == "$(git -C "$tmp/source" rev-parse HEAD)" ]]
  [[ $(git -C "$tmp/restored-$default_branch" branch --show-current) == main ]]
  cmp "$tmp/source/file" "$tmp/restored-$default_branch/file"
  [[ -z $(git -C "$tmp/restored-$default_branch" remote) ]]
done
mv "$tmp/restored-main" "$tmp/restored"
git -C "$tmp/restored" switch -qc offline/task
git -C "$tmp/restored" -c user.name=Fixture -c user.email=fixture@example.invalid commit --allow-empty -qm offline
if bash "$script" restore "$tmp/payload" "$tmp/restored"; then exit 1; fi
printf '%040d\n' 0 > "$tmp/payload/repository.commit"
if bash "$script" restore "$tmp/payload" "$tmp/rejected"; then exit 1; fi
[[ ! -e "$tmp/rejected" ]]
