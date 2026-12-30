#!/usr/bin/env python3
"""Preview a local offline task push and draft PR without synchronizing."""
import json
from pathlib import Path
import runpy
import subprocess
import sys

review = runpy.run_path(str(Path(__file__).with_name("offline-review-handoff.py")))
queue = runpy.run_path(str(review["QUEUE"]))


def plan(args):
    # The queue CLI can create a lock file. Read one atomically published snapshot.
    if args.queue.is_symlink() or not args.queue.is_dir():
        raise ValueError("expected a local queue directory")
    data = queue["read_queue"](args.queue)
    receipt = queue["verify_evidence"](args, data)
    record = data["tasks"][args.task]
    if record["base"] != args.base or record["branch"] != args.branch:
        raise ValueError("base or branch does not match the task")
    review["verify_repository"](args, args.base_branch)
    return {
        "dry_run": True,
        "authorization": "Credentials and actual synchronization require separate owner authorization.",
        "push": {"refspec": f'{receipt["commit"]}:refs/heads/{args.branch}', "force": False},
        "pr": {"draft": True, "head": args.branch, "base": args.base_branch, "title": args.task},
    }


if __name__ == "__main__":
    parser = review["argument_parser"](__doc__)
    parser.allow_abbrev = False
    parser.add_argument("--base-branch", required=True)
    try:
        print(json.dumps(plan(parser.parse_args()), sort_keys=True))
    except (OSError, ValueError, TypeError, KeyError, subprocess.CalledProcessError) as error:
        sys.exit(f"sync dry run refused: {error}")
