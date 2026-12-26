#!/usr/bin/env python3
"""SRV-05: run from a clean repository root in a trusted, network-disabled
disposable environment with Git, Node 24 and the locked dependencies prepared.

python3 eduos/deploy/coding-server/offline-unit.py > ../unit.json 2> ../unit.tap

Optionally add --timeout-seconds N to bound the Node test phase on Linux.
The default has no deadline. A timeout stops the test process group and
reports failure (exit 1). Setup and checkout checks are outside this budget.

Keep both outputs outside the checkout. Exit 0 pass, 1 failure, 2 skipped or
todo, 3 unavailable or unreliable evidence. Only top-level Node unit tests
are in scope. This command does not isolate the machine or install anything.
"""
import argparse
from collections import deque
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import tempfile
import time

PROJECT = Path("eduos")
ENV = {"PATH": os.environ.get("PATH", os.defpath), "npm_config_offline": "true",
       "PYTHONDONTWRITEBYTECODE": "1", "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull}


def git(*args):
    return subprocess.check_output(["git", *args], env=ENV, text=True).strip()


def clean_head():
    if git("status", "--porcelain", "--untracked-files=all"):
        raise ValueError("checkout is dirty")
    return git("rev-parse", "--verify", "HEAD")


def run(report):
    report["commit"] = clean_head()
    files = sorted(str(p.relative_to(PROJECT)) for p in (PROJECT / "test").glob("*.test.js"))
    tracked = git("ls-tree", "-r", "--name-only", "HEAD", "--", "eduos/test").splitlines()
    expected = sorted(path.removeprefix("eduos/") for path in tracked
                      if re.fullmatch(r"eduos/test/[^/]+\.test\.js", path))
    if not files or files != expected:
        raise ValueError("unit tests missing or different from HEAD")
    report["files"] = files
    # Resolve without loading package code or invoking a package manager.
    preflight = """
      if (process.versions.node.split('.')[0] !== '24' || +process.versions.node.split('.')[1] < 7)
        throw Error('requires Node 24.7 or newer in the 24 series');
      for (const name of Object.keys(require('./package.json').dependencies ?? {}))
        require.resolve(name);
    """
    if subprocess.run(["node", "-e", preflight], env=ENV, cwd=PROJECT).returncode:
        raise ValueError("Node version or project dependency unavailable (see stderr)")
    command = ["node", "--test", "--test-reporter=tap", *files]
    # Stream the log and retain only Node 24's final TAP summary.
    tail = deque(maxlen=9)
    timeout = report.get("timeout_seconds")

    def deadline_elapsed(signum, frame):
        raise subprocess.TimeoutExpired(command, timeout)

    with tempfile.TemporaryDirectory() as home, subprocess.Popen(
            command, cwd=PROJECT, env={**ENV, "HOME": home}, stdout=subprocess.PIPE,
            start_new_session=timeout is not None) as result:
        # A wait timeout alone cannot interrupt a blocked read from a silent test.
        if timeout:
            signal.signal(signal.SIGALRM, deadline_elapsed)
            deadline = time.monotonic() + timeout
            signal.alarm(timeout)
        try:
            for line in result.stdout:
                sys.stderr.buffer.write(line)
                tail.append(line)
            if timeout:
                signal.alarm(0)
            report["exit_code"] = result.wait(timeout=max(0, deadline - time.monotonic()) if timeout else None)
        except subprocess.TimeoutExpired:
            report["timed_out"] = True
            if result.returncode is None:
                os.killpg(result.pid, signal.SIGKILL)
            report["exit_code"] = result.wait()
            return "fail"
        finally:
            if timeout:
                signal.alarm(0)
    counts = {key.decode(): int(value) for key, value in re.findall(
        rb"^# (tests|pass|fail|cancelled|skipped|todo) ([0-9]+)$", b"".join(tail), re.M)}
    report["counts"] = counts
    if result.returncode or counts.get("fail") or counts.get("cancelled"):
        return "fail"
    if len(counts) != 6 or not counts["tests"]:
        raise ValueError("missing or empty Node test summary")
    if clean_head() != report["commit"]:
        raise ValueError("HEAD changed during tests")
    if counts["skipped"] or counts["todo"]:
        return "skip"
    if counts["pass"] != counts["tests"]:
        raise ValueError("inconsistent Node test summary")
    return "pass"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--timeout-seconds", type=int, help="positive whole seconds for the Node test phase")
    args = parser.parse_args()
    if args.timeout_seconds is not None and not 0 < args.timeout_seconds <= 2**31 - 1:
        parser.error("--timeout-seconds must be a positive signed 32-bit integer")
    started = time.monotonic_ns()
    report = {"scope": "eduos/test/*.test.js", "commit": None, "exit_code": None}
    if args.timeout_seconds is not None:
        report.update(timeout_seconds=args.timeout_seconds, timed_out=False)
    try:
        report["outcome"] = run(report)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        report.update(outcome="unavailable", reason=str(exc))
    report["elapsed_ms"] = (time.monotonic_ns() - started) // 1_000_000
    print(json.dumps(report, sort_keys=True))
    return {"pass": 0, "fail": 1, "skip": 2, "unavailable": 3}[report["outcome"]]


if __name__ == "__main__":
    sys.exit(main())
