#!/usr/bin/env python3
"""Local durable task/evidence queue. No Git, network, credentials or synchronization."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import tempfile

TASK = re.compile(r"[A-Z][A-Z0-9]*(?:-[A-Za-z0-9]+)+")
BRANCH = re.compile(r"offline/[A-Za-z0-9][A-Za-z0-9._-]*")
SHA = re.compile(r"[0-9a-f]{40}")
DIGEST = re.compile(r"[0-9a-f]{64}")
CHECK = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}")
RESULTS = {"pass", "fail", "skip", "unavailable"}
MAX_QUEUE_BYTES = 2 * 1024 * 1024
MAX_EVIDENCE_BYTES = 16 * 1024 * 1024


def identity(task, base, branch):
    if not isinstance(task, str) or len(task) > 64 or not TASK.fullmatch(task):
        raise ValueError("invalid permanent roadmap task ID")
    if not isinstance(base, str) or not SHA.fullmatch(base):
        raise ValueError("base must be a full commit SHA")
    if (not isinstance(branch, str) or len(branch) > 128 or not BRANCH.fullmatch(branch)
            or ".." in branch or branch.endswith((".", ".lock"))):
        raise ValueError("branch must be an offline task branch")


def attempt_state(checks):
    if (not isinstance(checks, dict) or not checks or len(checks) > 32
            or any(not isinstance(name, str) or not CHECK.fullmatch(name)
                   or result not in RESULTS for name, result in checks.items())):
        raise ValueError("invalid test checks")
    if "fail" in checks.values():
        return "failed"
    return "passed" if all(result == "pass" for result in checks.values()) else "incomplete"


def validate(data):
    if not isinstance(data, dict) or set(data) != {"version", "tasks"} or data["version"] != 1 or not isinstance(data["tasks"], dict):
        raise ValueError("invalid queue format")
    branches = set()
    for task, record in data["tasks"].items():
        if not isinstance(record, dict) or set(record) != {"base", "branch", "state", "attempts"}:
            raise ValueError("invalid task record")
        identity(task, record["base"], record["branch"])
        if record["branch"] in branches:
            raise ValueError("duplicate task branch")
        branches.add(record["branch"])
        attempts = record["attempts"]
        if not isinstance(attempts, list):
            raise ValueError("invalid attempts")
        state = "queued"
        for attempt in attempts:
            if (state == "passed" or not isinstance(attempt, dict)
                    or set(attempt) != {"commit", "checks", "evidence_sha256"}):
                raise ValueError("invalid test attempt")
            if not isinstance(attempt["commit"], str) or not SHA.fullmatch(attempt["commit"]) or attempt["commit"] == record["base"]:
                raise ValueError("invalid attempted commit")
            if not isinstance(attempt["evidence_sha256"], str) or not DIGEST.fullmatch(attempt["evidence_sha256"]):
                raise ValueError("invalid evidence digest")
            state = attempt_state(attempt["checks"])
        if record["state"] != state:
            raise ValueError("task state does not match evidence")


def regular_fd(path, flags, mode=0o600):
    fd = os.open(path, flags | os.O_NOFOLLOW | os.O_NONBLOCK, mode)
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        raise ValueError("queue/evidence must be regular files")
    return fd


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate queue key")
        result[key] = value
    return result


def read_queue(root):
    try:
        fd = regular_fd(root / "queue.json", os.O_RDONLY)
    except FileNotFoundError:
        return {"version": 1, "tasks": {}}
    with os.fdopen(fd, "rb") as stream:
        raw = stream.read(MAX_QUEUE_BYTES + 1)
    if len(raw) > MAX_QUEUE_BYTES:
        raise ValueError("queue exceeds size limit")
    data = json.loads(raw, object_pairs_hook=unique_object)
    validate(data)
    return data


def sync_queue_directory(root):
    fd = os.open(root, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def save_queue(root, data):
    validate(data)
    raw = (json.dumps(data, indent=2, sort_keys=True) + "\n").encode()
    if len(raw) > MAX_QUEUE_BYTES:
        raise ValueError("queue exceeds size limit")
    with tempfile.NamedTemporaryFile(dir=root, prefix=".queue-", delete=False) as stream:
        tmp = Path(stream.name)
        try:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
            os.replace(tmp, root / "queue.json")
            sync_queue_directory(root)
        finally:
            tmp.unlink(missing_ok=True)


def digest_evidence(path):
    with os.fdopen(regular_fd(path, os.O_RDONLY), "rb") as stream:
        content = stream.read(MAX_EVIDENCE_BYTES + 1)
    if not content or len(content) > MAX_EVIDENCE_BYTES:
        raise ValueError("evidence must be nonempty and at most 16 MiB")
    return hashlib.sha256(content).hexdigest()


def apply(args, data):
    records = data["tasks"]
    if args.command == "list":
        return False
    if args.command == "enqueue":
        identity(args.task, args.base, args.branch)
        if args.task in records:
            existing = records[args.task]
            if existing["base"] != args.base or existing["branch"] != args.branch:
                raise ValueError("task already exists with different base or branch")
            return False
        if any(record["branch"] == args.branch for record in records.values()):
            raise ValueError("branch already belongs to another task")
        records[args.task] = {"base": args.base, "branch": args.branch, "state": "queued", "attempts": []}
        return True
    if args.task not in records:
        raise ValueError("unknown task")
    record = records[args.task]
    checks = {}
    for value in args.check:
        name, separator, result = value.partition("=")
        if not separator or name in checks:
            raise ValueError("checks must be unique name=pass|fail|skip|unavailable")
        checks[name] = result
    state = attempt_state(checks)
    if not SHA.fullmatch(args.commit) or args.commit == record["base"]:
        raise ValueError("tested commit must be a full SHA different from base")
    attempt = {"commit": args.commit, "checks": checks, "evidence_sha256": digest_evidence(args.evidence)}
    retry = bool(record["attempts"] and record["attempts"][-1] == attempt)
    if args.expected_binding is not None:
        # Compare under the queue lock, including on retries after a lost acknowledgement.
        prior = record["attempts"][:-1] if retry else record["attempts"]
        binding = [args.task, record["base"], record["branch"], prior, attempt]
        if hashlib.sha256(json.dumps(binding, sort_keys=True).encode()).hexdigest() != args.expected_binding:
            raise ValueError("worker record or evidence changed")
    if retry:
        return False
    if attempt in record["attempts"]:
        raise ValueError("stale test attempt replay")
    if record["state"] == "passed":
        raise ValueError("passing attempt is immutable; synchronization is a separate task")
    record["attempts"].append(attempt)
    record["state"] = state
    return True


def verify_evidence(args, data):
    required = args.required_check
    if (len(required) > 32 or len(set(required)) != len(required)
            or any(not CHECK.fullmatch(name) for name in required)):
        raise ValueError("required checks must be unique valid names")
    record = data["tasks"].get(args.task)
    if not record or record["state"] != "passed":
        raise ValueError("task has no passing attempt")
    attempt = record["attempts"][-1]
    if attempt["commit"] != args.commit:
        raise ValueError("tested commit does not match expected commit")
    if set(attempt["checks"]) != set(required):
        raise ValueError("recorded check set does not match expected checks")
    if digest_evidence(args.evidence) != attempt["evidence_sha256"]:
        raise ValueError("test report digest does not match recorded evidence")
    # The digest only binds supplied bytes to this record, not test authenticity.
    return {"task": args.task, "commit": attempt["commit"], "checks": sorted(required),
            "evidence_sha256": attempt["evidence_sha256"], "state": "matches_recorded_evidence"}


def select_candidate(args, data):
    # Inputs are the operator's already approved, dependency-ready roadmap slice IDs.
    # Existing records (even failed/incomplete) are never selected as new work.
    for ids in (args.tasks, args.exclude):
        if len(set(ids)) != len(ids) or any(len(task) > 64 or not TASK.fullmatch(task) for task in ids):
            raise ValueError("candidate and excluded task IDs must each be unique valid roadmap IDs")
    excluded = set(args.exclude) | set(data["tasks"])
    task = next((task for task in args.tasks if task not in excluded), None)
    return {"task": task, "state": "candidate" if task else "no_eligible_task"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("queue", type=Path, help="dedicated local queue directory")
    commands = parser.add_subparsers(dest="command", required=True)
    enqueue = commands.add_parser("enqueue")
    enqueue.add_argument("task")
    enqueue.add_argument("base")
    enqueue.add_argument("branch")
    record = commands.add_parser("record")
    record.add_argument("task")
    record.add_argument("commit")
    record.add_argument("--expected-binding", help="exact worker attempt and preceding history digest")
    record.add_argument("--check", action="append", required=True,
                        help="name=pass|fail|skip|unavailable (repeat for each check)")
    record.add_argument("--evidence", type=Path, required=True)
    verify = commands.add_parser("verify-evidence")
    verify.add_argument("task")
    verify.add_argument("commit")
    verify.add_argument("--required-check", action="append", required=True)
    verify.add_argument("--evidence", type=Path, required=True)
    commands.add_parser("list")
    select = commands.add_parser("select", help="suggest the first approved unqueued roadmap task; does not reserve it",
                                 description="Supply approved, dependency-ready slice IDs in priority order. "
                                 "Exclude roadmap IDs that are blocked, completed or in active PRs after auditing the roadmap. "
                                 "Recheck eligibility before enqueueing; this is not an approval or a claim.")
    select.add_argument("tasks", nargs="+", help="ordered approved roadmap task IDs")
    select.add_argument("--exclude", action="append", default=[], help="roadmap task ID to exclude (repeatable)")
    args = parser.parse_args()
    try:
        root = args.queue
        if root.is_symlink() or not root.is_dir():
            raise ValueError("queue directory must already exist and not be a symlink")
        root = root.resolve(strict=True)
        with os.fdopen(regular_fd(root / ".lock", os.O_CREAT | os.O_RDWR), "rb+") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            data = read_queue(root)
            if args.command == "verify-evidence":
                print(json.dumps(verify_evidence(args, data), sort_keys=True))
            elif args.command == "select":
                print(json.dumps(select_candidate(args, data), sort_keys=True))
            else:
                if apply(args, data):
                    save_queue(root, data)
                elif args.command in ("enqueue", "record"):
                    # A previous rename may be visible despite a failed directory fsync.
                    sync_queue_directory(root)
                print(json.dumps(data, sort_keys=True))
    except (OSError, ValueError, TypeError, KeyError) as error:
        print(f"queue refused: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
