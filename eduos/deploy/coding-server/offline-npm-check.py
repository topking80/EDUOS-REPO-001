#!/usr/bin/env python3
"""Rehearse npm ci from a trusted prepared cache in a disposable directory."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def check(project, cache):
    if project.is_symlink() or not project.is_dir():
        raise ValueError("project must be a real directory")
    if cache.is_symlink() or not cache.is_dir():
        raise ValueError("cache must be a real directory")
    files = [project / "package.json", project / "package-lock.json"]
    if any(p.is_symlink() or not p.is_file() for p in files):
        raise ValueError("package.json and package-lock.json must be regular files")
    # Only copy the package content cache, not npm logs, credentials or settings.
    content = cache / "_cacache"
    if content.is_symlink() or not content.is_dir():
        raise ValueError("missing npm content cache (_cacache)")
    for p in content.rglob("*"):
        if p.is_symlink() or not (p.is_file() or p.is_dir()):
            raise ValueError("npm content cache must contain only regular files and directories")
    with tempfile.TemporaryDirectory(prefix="eduos-npm-check-") as tmp:
        root = Path(tmp)
        home = root / "home"
        home.mkdir()
        work = root / "work"
        work.mkdir()
        dest = root / "cache"
        dest.mkdir()
        for p in files:
            shutil.copy2(p, work / p.name)
        shutil.copytree(content, dest / "_cacache")
        env = {"PATH": os.environ.get("PATH", os.defpath), "HOME": str(home),
               "NPM_CONFIG_USERCONFIG": str(home / "user.npmrc"),
               "NPM_CONFIG_GLOBALCONFIG": str(home / "global.npmrc")}
        subprocess.run(["npm", "ci", "--offline", "--ignore-scripts",
                        "--no-audit", "--no-fund", "--no-update-notifier",
                        "--cache", str(dest)], cwd=work, env=env, check=True)
    print("npm cache check: locked install succeeded (lifecycle scripts disabled)")
    print("Native builds, optional packages for other platforms and network isolation are not verified.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("cache", type=Path)
    args = parser.parse_args()
    try:
        check(args.project, args.cache)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f"npm cache check failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
