#!/usr/bin/env python3
"""Build or verify a portable offline payload manifest (Python standard library)."""
import argparse
import hashlib
import json
from pathlib import Path

MANIFEST = "manifest.json"
REQUIRED = ("repository.bundle", "apt", "npm", "flutter", "containers")

def inventory(root):
    result = {}
    for path in sorted(root.rglob("*")):
        if path.is_symlink():
            raise ValueError(f"symlink refused: {path}")
        if path.is_dir():
            continue
        if not path.is_file():
            raise ValueError(f"nonregular file: {path}")
        name = path.relative_to(root).as_posix()
        if name == MANIFEST:
            continue
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        result[name] = {"sha256": digest, "bytes": path.stat().st_size}
    if not result.get("repository.bundle", {}).get("bytes"):
        raise ValueError("missing repository bundle")
    for category in REQUIRED[1:]:
        if not any(name.startswith(category + "/") and item["bytes"]
                   for name, item in result.items()):
            raise ValueError(f"missing payload category: {category}")
    return {"version": 1, "files": result}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("build", "verify"))
    parser.add_argument("root", type=Path)
    args = parser.parse_args()
    root = args.root.resolve(strict=True)
    manifest = root / MANIFEST
    if manifest.is_symlink():
        raise ValueError("manifest symlink refused")
    actual = inventory(root)
    if args.mode == "build":
        with manifest.open("x", encoding="utf-8") as stream:
            json.dump(actual, stream, indent=2, sort_keys=True)
            stream.write("\n")
    else:
        if json.loads(manifest.read_text(encoding="utf-8")) != actual:
            raise ValueError("payload differs from manifest")
    print(f"{args.mode}: {len(actual['files'])} files")

if __name__ == "__main__":
    main()
