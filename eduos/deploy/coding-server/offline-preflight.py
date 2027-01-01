#!/usr/bin/env python3
"""Check a prepared, trusted offline payload without installing or checking out code."""
import argparse
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

MANIFEST = Path(__file__).with_name("offline-manifest.py")


def preflight(root):
    if root.is_symlink() or not root.is_dir():
        raise ValueError("payload must be a directory, not a symlink")
    root = root.resolve(strict=True)
    subprocess.run([sys.executable, str(MANIFEST), "verify", str(root)], check=True)
    with (root / "repository.commit").open("rb") as stream:
        pin = stream.read(42)
    if not re.fullmatch(rb"[0-9a-f]{40}\n?", pin):
        raise ValueError("invalid repository commit pin")
    revision = pin.decode("ascii").strip()
    bundle = str(root / "repository.bundle")
    with tempfile.TemporaryDirectory(prefix="eduos-preflight-") as directory:
        # Ignore inherited Git settings and permit local bundle transport only.
        env = {"PATH": os.environ.get("PATH", os.defpath), "HOME": directory,
               "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull,
               "GIT_ALLOW_PROTOCOL": "file", "GIT_TERMINAL_PROMPT": "0"}
        def git(*args):
            return subprocess.run(["git", "-C", directory, *args], env=env,
                                  check=True, text=True, capture_output=True).stdout
        git("init", "--bare", "--object-format=sha1", "-q")
        if git("bundle", "list-heads", bundle).strip() != f"{revision} refs/heads/main":
            raise ValueError("bundle must contain only the pinned main ref")
        # An empty repository refuses incremental bundles with missing prerequisites.
        git("bundle", "verify", bundle)
        git("fetch", "--no-tags", "--no-write-fetch-head", bundle, "refs/heads/main:refs/heads/main")
        if git("rev-parse", "--verify", "refs/heads/main^{commit}").strip() != revision:
            raise ValueError("restored main differs from pin")
        git("fsck", "--full")
    print(f"preflight: manifest and complete Git bundle verified ({revision})")
    print("Package dependency closure, artifact authenticity and offline installation are not verified.")
    print("Offline security qualification: unavailable (not assessed by preflight). "
          "Advisory freshness is unverified.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    args = parser.parse_args()
    try:
        preflight(args.root)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f"preflight failed: {error}", file=sys.stderr)
        if isinstance(error, subprocess.CalledProcessError) and error.stderr:
            print(error.stderr.strip(), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
