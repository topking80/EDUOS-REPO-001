#!/usr/bin/env python3
"""Check a local task handoff against independently supplied review inputs."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys

QUEUE = Path(__file__).with_name("offline-queue.py")


def queue(args, *command):
    result = subprocess.run(
        [sys.executable, str(QUEUE), str(args.queue), *command],
        check=True, capture_output=True, text=True,
    )
    return json.loads(result.stdout)


def handoff(args):
    record = queue(args, "list")["tasks"].get(args.task)
    if not record or record["base"] != args.base or record["branch"] != args.branch:
        raise ValueError("task, base or branch does not match the expected handoff")
    checks = [arg for name in args.required_check for arg in ("--required-check", name)]
    receipt = queue(args, "verify-evidence", args.task, args.commit, *checks,
                    "--evidence", str(args.evidence))

    verify_repository(args)
    return {**receipt, "base": args.base, "branch": args.branch,
            "state": "review_inputs_match", "review": "pending"}


def verify_repository(args, base_branch=None):
    # Use the explicit local repository, not an inherited Git environment.
    env = {"PATH": os.environ.get("PATH", os.defpath), "GIT_CONFIG_NOSYSTEM": "1",
           "GIT_CONFIG_GLOBAL": os.devnull, "GIT_OPTIONAL_LOCKS": "0",
           "GIT_TERMINAL_PROMPT": "0", "GIT_ALLOW_PROTOCOL": ""}

    def git(*command):
        return subprocess.run(
            ["git", "--no-replace-objects", "-C", str(args.repository), *command],
            env=env, check=True, capture_output=True, text=True,
        ).stdout.strip()

    if Path(git("rev-parse", "--show-toplevel")).resolve() != args.repository.resolve():
        raise ValueError("repository must be the worktree root")
    if base_branch is not None:
        if base_branch == args.branch or base_branch.startswith("-") or base_branch == "HEAD":
            raise ValueError("invalid draft base branch")
        git("check-ref-format", "refs/heads/" + base_branch)
    ref = "refs/heads/" + args.branch
    if git("rev-parse", "--verify", ref) != args.commit:
        raise ValueError("local task branch no longer points to the tested commit")
    if git("cat-file", "-t", args.base) != "commit":
        raise ValueError("expected base is not a commit")
    git("merge-base", "--is-ancestor", args.base, args.commit)
    if git("rev-parse", "--verify", ref) != args.commit:
        raise ValueError("local task branch changed while checking the handoff")


def argument_parser(description):
    parser = argparse.ArgumentParser(description=description)
    parser.add_argument("repository", type=Path)
    parser.add_argument("queue", type=Path)
    parser.add_argument("task")
    parser.add_argument("base")
    parser.add_argument("branch")
    parser.add_argument("commit")
    parser.add_argument("--required-check", action="append", required=True)
    parser.add_argument("--evidence", type=Path, required=True)
    return parser


def main():
    args = argument_parser(__doc__).parse_args()
    try:
        print(json.dumps(handoff(args), sort_keys=True))
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        print(f"review handoff refused: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
