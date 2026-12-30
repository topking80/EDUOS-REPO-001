#!/usr/bin/env python3
"""Copy a hand-carried offline payload into quarantine and verify it. Nothing is imported or installed.

The signature is an Ed25519 signature over the payload's manifest.json, kept outside the payload, and
the public key must already be on this machine by a route you trust. Order of checks: signature, then
the revision you expect, then offline-preflight.py (every file against the signed manifest, and the
Git bundle).
"""
import argparse
import os
from pathlib import Path
import re
import stat
import subprocess
import sys

PREFLIGHT = Path(__file__).with_name("offline-preflight.py")
ENTRY = 4096  # charged per file and folder, so empty entries can't use up the disk's inodes


def copy(source, target, room):
    """Copy one regular file without following links; returns the bytes left in the size limit."""
    fd = os.open(source, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as read:
        if not stat.S_ISREG(os.fstat(read.fileno()).st_mode):
            raise ValueError(f"nonregular file: {str(source)!r}")
        with open(target, "xb") as write:
            while chunk := read.read(1024 * 1024):
                room -= len(chunk)
                if room < 0:
                    raise ValueError("payload is larger than --max-bytes")
                write.write(chunk)
    return room


def receive(source, quarantine, key, signature, revision, max_bytes):
    if not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise ValueError("--revision must be the 40-character commit you expect")
    if source.is_symlink() or not source.is_dir():
        raise ValueError("payload must be a directory, not a symlink")
    if quarantine.resolve().is_relative_to(source.resolve()):
        raise ValueError("the quarantine directory can't be inside the payload")
    if key.resolve().is_relative_to(source.resolve()):
        raise ValueError("the public key can't come from the payload")
    if not signature.is_file():
        raise ValueError("can't read the signature file")
    described = subprocess.run(["openssl", "pkey", "-pubin", "-in", str(key), "-noout", "-text"],
                               capture_output=True, text=True)
    if described.returncode or not described.stdout.startswith("ED25519 "):
        raise ValueError("--public-key must be a readable Ed25519 public key")
    os.mkdir(quarantine, 0o700)  # fails if it exists: earlier evidence is never overwritten
    room = max_bytes

    def refuse(error):
        raise error

    # shortcut: links are refused as walked and O_NOFOLLOW guards the last part only. A folder swapped for a
    # link mid-walk could copy local files into the private quarantine, where the manifest check refuses them.
    for folder, folders, files in os.walk(source, onerror=refuse):
        room -= ENTRY * (len(folders) + len(files))
        if room < 0:
            raise ValueError("payload is larger than --max-bytes")
        relative = Path(folder).relative_to(source)
        for name in folders:
            if (Path(folder) / name).is_symlink():
                raise ValueError(f"symlink refused: {str(relative / name)!r}")
            os.mkdir(quarantine / relative / name, 0o700)
        for name in files:
            room = copy(Path(folder) / name, quarantine / relative / name, room)
    # From here only the quarantined copy is read, so the media can't change what was checked.
    checked = subprocess.run(["openssl", "pkeyutl", "-verify", "-pubin", "-inkey", str(key), "-rawin",
                              "-in", str(quarantine / "manifest.json"), "-sigfile", str(signature)],
                             capture_output=True)
    if checked.returncode:
        raise ValueError("signature does not match the manifest and this public key")
    with (quarantine / "repository.commit").open("rb") as stream:
        pinned = stream.read(42).decode("ascii", "replace").strip()
    if pinned != revision:
        raise ValueError(f"payload is for another revision, not {revision}")
    subprocess.run([sys.executable, str(PREFLIGHT), str(quarantine)], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("source", type=Path)
    parser.add_argument("quarantine", type=Path, help="a directory that doesn't exist yet")
    parser.add_argument("--public-key", type=Path, required=True)
    parser.add_argument("--signature", type=Path, required=True)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--max-bytes", type=int, required=True)
    args = parser.parse_args()
    try:
        receive(args.source, args.quarantine, args.public_key, args.signature, args.revision, args.max_bytes)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f"rejected: {error}. Do not use anything in the quarantine directory.", file=sys.stderr)
        return 1
    print("received: signature, revision and contents verified in quarantine. Nothing was imported.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
