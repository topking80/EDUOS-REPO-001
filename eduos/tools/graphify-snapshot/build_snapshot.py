#!/usr/bin/env python3
"""Fail-closed builder and evidence gate for the GRAPH-02 sanitized corpus.

This tool copies only an exact, versioned allowlist from a clean Git checkout.
It never scans content itself and never treats a scanner result as human review.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import stat
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from typing import Any

SCHEMA_VERSION = 1
EXPECTED_SOURCE_COMMIT = "73b24b42432e63fa18897403496f73605b514412"
EXPECTED_ALLOWLIST_SHA256 = "b1036bf42451005f399626a00dc80f73b27fa088e05f0f8d3229b179aa8085dc"


class GateError(Exception):
    """Raised when a safety or integrity gate fails."""


def _canonical_json(value: Any) -> bytes:
    return (json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8")


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _read_json(path: Path, label: str) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise GateError(f"{label} is unreadable or invalid JSON: {exc}") from exc
    if not isinstance(value, dict):
        raise GateError(f"{label} must be a JSON object")
    return value


def _git(source: Path, *args: str) -> str:
    try:
        result = subprocess.run(
            ["git", "-C", str(source), *args],
            check=True, capture_output=True, text=True, encoding="utf-8",
        )
    except (OSError, subprocess.CalledProcessError) as exc:
        detail = getattr(exc, "stderr", "") or str(exc)
        raise GateError(f"Git verification failed: {detail.strip()}") from exc
    return result.stdout.strip()


def _validate_manifest(path: Path) -> dict[str, Any]:
    if path.is_symlink() or not path.is_file():
        raise GateError("Allowlist manifest must be a regular, non-symlink file")
    if _sha256_file(path) != EXPECTED_ALLOWLIST_SHA256:
        raise GateError("Allowlist file hash differs from the reviewed manifest; create a separately reviewed revision")
    manifest = _read_json(path, "Allowlist manifest")
    if manifest.get("schema_version") != SCHEMA_VERSION:
        raise GateError("Unsupported allowlist schema_version")
    if manifest.get("source_repository") != "topking80/EDUOS-REPO-001":
        raise GateError("Unexpected source_repository")
    commit = manifest.get("source_commit")
    if commit != EXPECTED_SOURCE_COMMIT:
        raise GateError(f"Allowlist source_commit must remain pinned to {EXPECTED_SOURCE_COMMIT}")
    files = manifest.get("files")
    if not isinstance(files, list) or not files:
        raise GateError("Allowlist files must be a non-empty array")
    if len(files) != 23 or len(set(files)) != len(files):
        raise GateError("Allowlist must contain exactly 23 unique paths")
    for item in files:
        if not isinstance(item, str) or not item or "\\" in item:
            raise GateError(f"Invalid allowlist path: {item!r}")
        rel = PurePosixPath(item)
        if rel.is_absolute() or any(part in ("", ".", "..") for part in rel.parts):
            raise GateError(f"Unsafe allowlist path: {item!r}")
        if rel.as_posix() != item:
            raise GateError(f"Non-canonical allowlist path: {item!r}")
    return manifest


def _verify_source(source: Path, expected_commit: str) -> None:
    if source.is_symlink() or not source.is_dir():
        raise GateError("Source root must be a real directory, not a symlink")
    resolved = source.resolve(strict=True)
    top = Path(_git(resolved, "rev-parse", "--show-toplevel")).resolve(strict=True)
    if top != resolved:
        raise GateError("source_root must be the Git repository root")
    head = _git(resolved, "rev-parse", "HEAD")
    if head != expected_commit:
        raise GateError(f"Source HEAD {head} does not match pinned commit {expected_commit}")
    status = _git(resolved, "status", "--porcelain", "--untracked-files=all")
    if status:
        raise GateError("Source checkout is not clean; modified or untracked files are present")


def _safe_source_file(root: Path, relative: str) -> Path:
    current = root
    parts = PurePosixPath(relative).parts
    for part in parts:
        current = current / part
        try:
            mode = current.lstat().st_mode
        except OSError as exc:
            raise GateError(f"Allowlisted path is missing or inaccessible: {relative}") from exc
        if stat.S_ISLNK(mode):
            raise GateError(f"Symlink is forbidden in allowlisted path: {relative}")
    if not stat.S_ISREG(current.lstat().st_mode):
        raise GateError(f"Allowlisted path is not a regular file: {relative}")
    if not current.resolve(strict=True).is_relative_to(root.resolve(strict=True)):
        raise GateError(f"Allowlisted path escapes source root: {relative}")
    return current


def _inventory_payload(source_commit: str, entries: list[dict[str, Any]]) -> dict[str, Any]:
    return {"schema_version": SCHEMA_VERSION, "source_commit": source_commit, "files": entries}


def _snapshot_digest(source_commit: str, entries: list[dict[str, Any]]) -> str:
    return _sha256_bytes(_canonical_json(_inventory_payload(source_commit, entries)))


def _atomic_json(path: Path, value: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            json.dump(value, handle, sort_keys=True, indent=2, ensure_ascii=False)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp_name, path)
    except Exception:
        try:
            os.unlink(temp_name)
        except OSError:
            pass
        raise


def prepare(args: argparse.Namespace) -> dict[str, Any]:
    manifest = _validate_manifest(args.allowlist)
    source = args.source_root.expanduser().absolute()
    destination = args.destination.expanduser().absolute()
    manifest_output = args.manifest_output.expanduser().absolute() if args.manifest_output else destination.with_name(destination.name + ".manifest.json")
    _verify_source(source, manifest["source_commit"])
    source_real = source.resolve(strict=True)
    destination_parent = destination.parent.resolve(strict=True)
    destination = destination_parent / destination.name
    if destination == source_real or source_real in destination.parents:
        raise GateError("Destination must be outside the source checkout")
    if destination.exists() or destination.is_symlink():
        raise GateError("Destination must not exist; refusing to overwrite")
    if manifest_output.exists() or manifest_output.is_symlink():
        raise GateError("Manifest output must not exist; refusing to overwrite")
    if manifest_output == destination or destination in manifest_output.parents:
        raise GateError("Inventory manifest must be outside the snapshot directory")
    if manifest_output == source_real or source_real in manifest_output.parents:
        raise GateError("Inventory manifest must be outside the source checkout")
    if manifest_output.parent != destination.parent:
        raise GateError("Inventory manifest must be a sibling of the snapshot directory")

    temp_dir = Path(tempfile.mkdtemp(prefix=f".{destination.name}.staging-", dir=destination.parent))
    entries: list[dict[str, Any]] = []
    try:
        for relative in sorted(manifest["files"]):
            source_file = _safe_source_file(source_real, relative)
            before = _sha256_file(source_file)
            size = source_file.stat().st_size
            target = temp_dir.joinpath(*PurePosixPath(relative).parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            with source_file.open("rb") as src, target.open("xb") as dst:
                shutil.copyfileobj(src, dst, length=1024 * 1024)
                dst.flush()
                os.fsync(dst.fileno())
            after_source = _sha256_file(source_file)
            copied = _sha256_file(target)
            if before != after_source or before != copied or target.stat().st_size != size:
                raise GateError(f"Source changed during copy or copy integrity failed: {relative}")
            entries.append({"path": relative, "size_bytes": size, "sha256": copied})

        digest = _snapshot_digest(manifest["source_commit"], entries)
        inventory = {
            **_inventory_payload(manifest["source_commit"], entries),
            "source_repository": manifest["source_repository"],
            "snapshot_sha256": digest,
            "file_count": len(entries),
            "total_bytes": sum(item["size_bytes"] for item in entries),
            "allowlist_sha256": _sha256_file(args.allowlist),
            "created_at_utc": datetime.now(timezone.utc).isoformat(),
        }
        os.replace(temp_dir, destination)
        _atomic_json(manifest_output, inventory)
        return {"snapshot": str(destination), "inventory": str(manifest_output), "snapshot_sha256": digest,
                "file_count": len(entries), "total_bytes": inventory["total_bytes"]}
    except Exception:
        if temp_dir.exists():
            shutil.rmtree(temp_dir, ignore_errors=True)
        if destination.exists() and not manifest_output.exists():
            shutil.rmtree(destination, ignore_errors=True)
        raise


def _validate_snapshot(snapshot: Path, inventory_path: Path) -> dict[str, Any]:
    inventory = _read_json(inventory_path, "Snapshot inventory")
    if inventory.get("schema_version") != SCHEMA_VERSION:
        raise GateError("Unsupported inventory schema_version")
    commit = inventory.get("source_commit")
    if commit != EXPECTED_SOURCE_COMMIT:
        raise GateError("Inventory source commit is not the pinned reviewed commit")
    entries = inventory.get("files")
    if not isinstance(entries, list) or len(entries) != 23:
        raise GateError("Inventory must describe exactly 23 files")
    expected: dict[str, dict[str, Any]] = {}
    for entry in entries:
        if not isinstance(entry, dict):
            raise GateError("Malformed inventory entry")
        relative = entry.get("path")
        if not isinstance(relative, str) or relative in expected:
            raise GateError("Invalid or duplicate inventory path")
        rel = PurePosixPath(relative)
        if rel.is_absolute() or "\\" in relative or any(p in ("", ".", "..") for p in rel.parts):
            raise GateError(f"Unsafe inventory path: {relative!r}")
        if not isinstance(entry.get("size_bytes"), int) or entry["size_bytes"] < 0:
            raise GateError(f"Invalid size for {relative}")
        if not isinstance(entry.get("sha256"), str) or len(entry["sha256"]) != 64:
            raise GateError(f"Invalid SHA-256 for {relative}")
        expected[relative] = entry
    if inventory.get("file_count") != len(entries):
        raise GateError("Inventory file_count mismatch")
    if inventory.get("total_bytes") != sum(item["size_bytes"] for item in entries):
        raise GateError("Inventory total_bytes mismatch")
    digest = _snapshot_digest(commit, entries)
    if inventory.get("snapshot_sha256") != digest:
        raise GateError("Inventory snapshot digest mismatch")

    if snapshot.is_symlink() or not snapshot.is_dir():
        raise GateError("Snapshot must be a real directory, not a symlink")
    actual: set[str] = set()
    actual_dirs: set[str] = set()
    for current, dirs, files in os.walk(snapshot, followlinks=False):
        current_path = Path(current)
        for name in list(dirs):
            path = current_path / name
            if path.is_symlink():
                raise GateError(f"Symlink directory found in snapshot: {path}")
            if not path.is_dir():
                raise GateError(f"Non-directory path found in snapshot: {path}")
            actual_dirs.add(path.relative_to(snapshot).as_posix())
        for name in files:
            path = current_path / name
            if path.is_symlink() or not path.is_file():
                raise GateError(f"Non-regular file found in snapshot: {path}")
            actual.add(path.relative_to(snapshot).as_posix())
    if actual != set(expected):
        missing = sorted(set(expected) - actual)
        extra = sorted(actual - set(expected))
        raise GateError(f"Snapshot file set mismatch; missing={missing}, extra={extra}")
    expected_dirs = {parent.as_posix() for rel in expected for parent in list(PurePosixPath(rel).parents)[:-1] if parent.as_posix() != "."}
    if actual_dirs != expected_dirs:
        raise GateError(f"Snapshot directory set mismatch; missing={sorted(expected_dirs - actual_dirs)}, extra={sorted(actual_dirs - expected_dirs)}")
    for relative, entry in expected.items():
        path = snapshot.joinpath(*PurePosixPath(relative).parts)
        if path.stat().st_size != entry["size_bytes"] or _sha256_file(path) != entry["sha256"]:
            raise GateError(f"Snapshot content differs from inventory: {relative}")
    return inventory


def _validate_timestamp(value: Any, label: str) -> None:
    if not isinstance(value, str):
        raise GateError(f"{label} timestamp is required")
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise GateError(f"{label} timestamp must be ISO-8601") from exc


def verify(args: argparse.Namespace) -> dict[str, Any]:
    if args.snapshot.expanduser().is_symlink():
        raise GateError("Snapshot root must not be a symlink")
    if args.allowlist.expanduser().is_symlink():
        raise GateError("Allowlist manifest must not be a symlink")
    if args.inventory.expanduser().is_symlink() or args.scan_report.expanduser().is_symlink() or args.approval.expanduser().is_symlink():
        raise GateError("Evidence files must not be symlinks")
    snapshot = args.snapshot.expanduser().resolve(strict=True)
    inventory_path = args.inventory.expanduser().resolve(strict=True)
    scan_path = args.scan_report.expanduser().resolve(strict=True)
    approval_path = args.approval.expanduser().resolve(strict=True)
    allowlist_path = args.allowlist.expanduser().resolve(strict=True)
    manifest = _validate_manifest(allowlist_path)
    for evidence in (inventory_path, scan_path, approval_path):
        if evidence.is_relative_to(snapshot):
            raise GateError("Evidence files must remain outside the snapshot")
    inventory = _validate_snapshot(snapshot, inventory_path)
    if inventory.get("allowlist_sha256") != _sha256_file(allowlist_path):
        raise GateError("Inventory was created from a different allowlist file")
    if set(manifest["files"]) != {entry["path"] for entry in inventory["files"]}:
        raise GateError("Inventory paths do not exactly match the reviewed allowlist")
    digest = inventory["snapshot_sha256"]
    commit = inventory["source_commit"]

    scan = _read_json(scan_path, "Secret-scan report")
    if scan.get("schema_version") != SCHEMA_VERSION or scan.get("status") != "passed":
        raise GateError("Secret-scan report must use schema v1 and status=passed")
    scanner = scan.get("scanner")
    if not isinstance(scanner, dict) or not all(isinstance(scanner.get(k), str) and scanner[k].strip() for k in ("name", "version")):
        raise GateError("Secret-scan report must identify scanner name and version")
    if scan.get("source_commit") != commit or scan.get("snapshot_sha256") != digest:
        raise GateError("Secret-scan report does not match this source commit and snapshot digest")
    if (type(scan.get("findings")) is not int or scan["findings"] != 0
            or type(scan.get("suppressed_errors")) is not int or scan["suppressed_errors"] != 0):
        raise GateError("Secret scan must report integer zero findings and zero suppressed errors")
    _validate_timestamp(scan.get("scanned_at_utc"), "Secret-scan")

    approval = _read_json(approval_path, "Independent review approval")
    if approval.get("schema_version") != SCHEMA_VERSION or approval.get("approved") is not True:
        raise GateError("Independent review approval must use schema v1 and approved=true")
    if approval.get("source_commit") != commit or approval.get("snapshot_sha256") != digest:
        raise GateError("Reviewer approval does not match this source commit and snapshot digest")
    reviewer = approval.get("reviewer")
    if not isinstance(reviewer, str) or not reviewer.strip():
        raise GateError("Reviewer identity is required")
    if approval.get("reviewer_role") != "independent":
        raise GateError("Approval must be from an independent reviewer")
    _validate_timestamp(approval.get("reviewed_at_utc"), "Reviewer")

    attestation_path = args.attestation.expanduser().absolute()
    if attestation_path.exists() or attestation_path.is_symlink():
        raise GateError("Attestation output must not exist; refusing to overwrite")
    if attestation_path.resolve(strict=False).is_relative_to(snapshot):
        raise GateError("Attestation must be stored outside the snapshot")
    attestation = {
        "schema_version": SCHEMA_VERSION,
        "status": "ready_for_separate_environment_gate_only",
        "source_commit": commit,
        "snapshot_sha256": digest,
        "inventory_sha256": _sha256_file(inventory_path),
        "secret_scan_report_sha256": _sha256_file(scan_path),
        "independent_approval_sha256": _sha256_file(approval_path),
        "scanner": scanner,
        "reviewer": reviewer.strip(),
        "verified_at_utc": datetime.now(timezone.utc).isoformat(),
        "limitations": [
            "This attestation does not verify no-egress execution controls.",
            "This attestation does not approve Graphify package installation or adoption.",
            "GRAPH-01 remains a separate prerequisite and adoption hold.",
        ],
    }
    _atomic_json(attestation_path, attestation)
    return {"status": attestation["status"], "snapshot_sha256": digest, "attestation": str(attestation_path)}


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    p_prepare = sub.add_parser("prepare", help="copy the exact allowlist and write a hash inventory")
    p_prepare.add_argument("--source-root", type=Path, required=True)
    p_prepare.add_argument("--allowlist", type=Path, required=True)
    p_prepare.add_argument("--destination", type=Path, required=True)
    p_prepare.add_argument("--manifest-output", type=Path)
    p_prepare.set_defaults(func=prepare)
    p_verify = sub.add_parser("verify", help="verify snapshot, scanner evidence, and independent approval")
    p_verify.add_argument("--snapshot", type=Path, required=True)
    p_verify.add_argument("--allowlist", type=Path, required=True)
    p_verify.add_argument("--inventory", type=Path, required=True)
    p_verify.add_argument("--scan-report", type=Path, required=True)
    p_verify.add_argument("--approval", type=Path, required=True)
    p_verify.add_argument("--attestation", type=Path, required=True)
    p_verify.set_defaults(func=verify)
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        result = args.func(args)
    except GateError as exc:
        print(f"BLOCKED: {exc}", file=sys.stderr)
        return 2
    except OSError as exc:
        print(f"ERROR: filesystem operation failed: {exc}", file=sys.stderr)
        return 3
    print(json.dumps(result, sort_keys=True, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
