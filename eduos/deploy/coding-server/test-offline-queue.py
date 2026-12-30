import concurrent.futures
from contextlib import redirect_stderr, redirect_stdout
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).with_name("offline-queue.py")
BASE, FIRST, SECOND, THIRD = ("1" * 40, "2" * 40, "3" * 40, "4" * 40)


class QueueTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.queue = self.root / "queue"
        self.queue.mkdir()
        self.report = self.root / "check.txt"
        self.report.write_text("synthetic test results\n")

    def run_cli(self, *args):
        return subprocess.run([sys.executable, str(SCRIPT), str(self.queue), *args],
                              capture_output=True, text=True)

    def ok(self, *args):
        result = self.run_cli(*args)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)["tasks"]

    def refuse(self, *args):
        before = (self.queue / "queue.json").read_bytes() if (self.queue / "queue.json").is_file() else None
        result = self.run_cli(*args)
        self.assertNotEqual(result.returncode, 0, result.stdout)
        after = (self.queue / "queue.json").read_bytes() if (self.queue / "queue.json").is_file() else None
        self.assertEqual(before, after)

    def enqueue(self, task="SRV-06", branch="offline/srv06"):
        return self.ok("enqueue", task, BASE, branch)

    def record(self, commit, *checks):
        args = [arg for check in checks for arg in ("--check", check)]
        return ("record", "SRV-06", commit, *args, "--evidence", str(self.report))

    def test_restart_retry_and_passed_record(self):
        self.assertEqual(self.enqueue()["SRV-06"]["state"], "queued")
        self.assertEqual(self.ok("list")["SRV-06"]["base"], BASE)
        first = self.ok(*self.record(FIRST, "unit=fail"))["SRV-06"]
        self.assertEqual(first["state"], "failed")
        second = self.ok(*self.record(SECOND, "unit=pass", "browser=skip"))["SRV-06"]
        self.assertEqual(second["state"], "incomplete")
        third = self.ok(*self.record(THIRD, "unit=pass", "browser=pass"))["SRV-06"]
        self.assertEqual(third["state"], "passed")
        self.assertEqual([a["commit"] for a in third["attempts"]], [FIRST, SECOND, THIRD])
        self.assertEqual(third["attempts"][-1]["evidence_sha256"], hashlib.sha256(self.report.read_bytes()).hexdigest())
        self.assertEqual(self.ok("list")["SRV-06"], third)
        self.assertNotIn("synthetic test results", (self.queue / "queue.json").read_text())

    def test_idempotent_enqueue_and_record(self):
        self.enqueue()
        self.enqueue()
        self.ok(*self.record(FIRST, "unit=pass"))
        before = (self.queue / "queue.json").read_bytes()
        self.ok(*self.record(FIRST, "unit=pass"))
        self.ok("enqueue", "SRV-06", BASE, "offline/srv06")
        self.assertEqual(before, (self.queue / "queue.json").read_bytes())
        self.refuse(*self.record(SECOND, "unit=pass"))
        self.report.write_text("different evidence\n")
        self.refuse(*self.record(FIRST, "unit=pass"))

    def test_same_commit_with_changed_checks_or_evidence_adds_attempts(self):
        self.enqueue()
        self.ok(*self.record(FIRST, "unit=fail"))
        self.ok(*self.record(FIRST, "unit=skip"))
        self.report.write_text("new report\n")
        attempts = self.ok(*self.record(FIRST, "unit=skip"))["SRV-06"]["attempts"]
        self.assertEqual([a["checks"]["unit"] for a in attempts], ["fail", "skip", "skip"])
        self.assertNotEqual(attempts[1]["evidence_sha256"], attempts[2]["evidence_sha256"])

    def test_sync_dry_run(self):
        script = SCRIPT.with_name("offline-sync-dry-run.py")
        self.assertNotRegex(script.read_text(), r"(?i)subprocess\.run|os\.environ|getenv|http|token|ls-remote")
        repo = self.root / "repo"
        repo.mkdir()
        env = {"PATH": os.defpath, "GIT_CONFIG_NOSYSTEM": "1",
               "GIT_CONFIG_GLOBAL": os.devnull, "GIT_ALLOW_PROTOCOL": ""}

        def git(*args):
            return subprocess.check_output(["git", *args], cwd=repo, env=env, text=True).strip()

        git("init", "-q", "-b", "main")
        git("config", "user.name", "Fixture")
        git("config", "user.email", "fixture@example.invalid")
        git("commit", "--allow-empty", "-qm", "base")
        base = git("rev-parse", "HEAD")
        branch = "offline/demo"
        git("switch", "-qc", branch)
        git("commit", "--allow-empty", "-qm", "tested")
        commit = git("rev-parse", "HEAD")
        self.ok("enqueue", "SRV-06", base, branch)

        wrapper = self.root / "git"
        wrapper.write_text("""#!/bin/sh
set -eu
test "$GIT_ALLOW_PROTOCOL" = ""
case "$4" in
  rev-parse|cat-file|merge-base|check-ref-format) ;;
  *) echo "$4" > "$0.unexpected"; exit 1 ;;
esac
PATH=/usr/bin:/bin exec git "$@"
""")
        wrapper.chmod(0o700)

        def snapshot():
            return git("show-ref"), {p.name: p.read_bytes() for p in self.queue.iterdir()}

        def preview(success=False, head=branch, target="main", check="unit", expected=base):
            before = snapshot()
            result = subprocess.run(
                [sys.executable, str(script), str(repo), str(self.queue), "SRV-06",
                 expected, head, commit, "--required-check", check, "--evidence", str(self.report),
                 "--base-branch", target], env={"PATH": str(self.root)}, capture_output=True, text=True)
            self.assertEqual(snapshot(), before)
            self.assertFalse((self.root / "git.unexpected").exists())
            if success:
                self.assertEqual(result.returncode, 0, result.stderr)
                return json.loads(result.stdout)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, "")

        preview()  # queued
        self.ok(*self.record(commit, "unit=pass"))
        (self.queue / ".lock").unlink()
        plan = preview(success=True)
        self.assertIs(plan["dry_run"], True)
        self.assertIn("separate owner authorization", plan["authorization"])
        self.assertEqual(plan["push"], {"refspec": f"{commit}:refs/heads/{branch}", "force": False})
        self.assertEqual(plan["pr"], {"draft": True, "head": branch, "base": "main", "title": "SRV-06"})
        preview(head="main")
        preview(target="bad..name")
        preview(expected="HEAD")
        preview(check="browser")
        git("commit", "--allow-empty", "-qm", "drift")
        preview()
        git("switch", "-q", "main")
        git("branch", "-f", branch, commit)
        queue_file = self.queue / "queue.json"
        original = queue_file.read_bytes()
        unrelated = git("commit-tree", "HEAD^{tree}", "-m", "other root")
        queue_file.write_bytes(original.replace(base.encode(), unrelated.encode()))
        preview(expected=unrelated)
        queue_file.write_bytes(original)
        preview(success=True)
        self.report.write_text("changed")
        preview()
        self.report.unlink()
        preview()
        self.report.write_text("synthetic test results\n")
        queue_file.write_bytes(b"{")
        preview()

    def test_real_local_commit_and_test_evidence_survives_restart(self):
        # Exercise the existing bundle, preflight, restore and queue as one
        # local-only journey. This is not the disconnected hardware drill.
        import os
        here = SCRIPT.resolve().parent
        source = self.root / "source"
        payload = self.root / "payload"
        restored = self.root / "restored"
        home = self.root / "git-home"
        home.mkdir()
        env = {"PATH": os.environ.get("PATH", os.defpath), "HOME": str(home),
               "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull,
               "GIT_ALLOW_PROTOCOL": "file", "GIT_TERMINAL_PROMPT": "0"}

        def run(*args, cwd=None):
            return subprocess.run(args, env=env, cwd=cwd or self.root,
                                  check=True, capture_output=True, text=True).stdout.strip()

        run("git", "init", "-q", "-b", "main", str(source))
        run("git", "config", "user.name", "Synthetic fixture", cwd=source)
        run("git", "config", "user.email", "fixture@example.invalid", cwd=source)
        (source / "value.py").write_text("value = 1\n")
        (source / "test_value.py").write_text(
            "import unittest\nfrom value import value\n"
            "class ValueTest(unittest.TestCase):\n"
            "    def test_value(self):\n        self.assertEqual(value, 1)\n")
        run("git", "add", "value.py", "test_value.py", cwd=source)
        run("git", "commit", "-qm", "synthetic base", cwd=source)
        base = run("git", "rev-parse", "HEAD", cwd=source)
        run("bash", str(here / "offline-repository.sh"), "pack", str(source), str(payload))
        for category in ("apt", "npm", "flutter", "containers"):
            (payload / category).mkdir()
            (payload / category / "fixture").write_bytes(b"synthetic cache marker")
        run(sys.executable, str(here / "offline-manifest.py"), "build", str(payload))
        run(sys.executable, str(here / "offline-preflight.py"), str(payload))
        run("bash", str(here / "offline-repository.sh"), "restore", str(payload), str(restored))
        self.assertEqual(run("git", "rev-parse", "HEAD", cwd=restored), base)
        self.assertEqual(run("git", "remote", cwd=restored), "")
        run("git", "config", "user.name", "Synthetic fixture", cwd=restored)
        run("git", "config", "user.email", "fixture@example.invalid", cwd=restored)
        run("git", "switch", "-qc", "offline/srv05", cwd=restored)
        self.ok("enqueue", "SRV-05", base, "offline/srv05")

        commits = []
        digests = []
        for value, expected_exit, status in ((2, 1, "fail"), (1, 0, "pass")):
            (restored / "value.py").write_text(f"value = {value}\n")
            run("git", "commit", "-qam", f"fixture value {value}", cwd=restored)
            commit = run("git", "rev-parse", "HEAD", cwd=restored)
            run("git", "merge-base", "--is-ancestor", base, commit, cwd=restored)
            result = subprocess.run([sys.executable, "-B", "-m", "unittest", "discover"],
                                    cwd=restored, env=env, capture_output=True, text=True)
            self.assertEqual(result.returncode, expected_exit, result.stdout + result.stderr)
            self.assertIn("Ran 1 test", result.stderr)
            report = self.root / f"{commit}.txt"
            report.write_text(f"commit={commit}\nexit={result.returncode}\n"
                                   + result.stdout + result.stderr)
            args = ("record", "SRV-05", commit, "--check", f"unit={status}",
                    "--evidence", str(report))
            state = self.ok(*args)["SRV-05"]
            commits.append(commit)
            digests.append(hashlib.sha256(report.read_bytes()).hexdigest())
            self.assertEqual(state["state"], "failed" if expected_exit else "passed")
            # A new process reads the same persisted record; exact retry is a no-op.
            self.assertEqual(self.ok("list")["SRV-05"], state)
            before = (self.queue / "queue.json").read_bytes()
            self.ok(*args)
            self.assertEqual((self.queue / "queue.json").read_bytes(), before)
            recheck = self.run_cli("verify-evidence", "SRV-05", commit,
                                   "--required-check", "unit", "--evidence", str(report))
            self.assertEqual(recheck.returncode, expected_exit, recheck.stderr)
            if status == "pass":
                self.assertEqual(json.loads(recheck.stdout)["evidence_sha256"], digests[-1])
            self.assertEqual((self.queue / "queue.json").read_bytes(), before)

        self.assertEqual([a["commit"] for a in state["attempts"]], commits)
        self.assertEqual([a["evidence_sha256"] for a in state["attempts"]], digests)
        for commit, digest in zip(commits, digests):
            self.assertEqual(hashlib.sha256((self.root / f"{commit}.txt").read_bytes()).hexdigest(), digest)
        self.assertEqual(run("git", "rev-parse", "refs/heads/main", cwd=restored), base)
        self.assertEqual(run("git", "remote", cwd=restored), "")
        self.assertEqual(run("git", "status", "--porcelain", cwd=restored), "")

        # SRV-08: a reviewer checks the local branch and independently supplied
        # queue identity, commit, full required checks and actual report.
        handoff = here / "offline-review-handoff.py"
        def review(task="SRV-05", expected_base=base, branch="offline/srv05",
                   tested=commits[-1], required=("unit",), evidence=report, repository=restored):
            checks = [arg for name in required for arg in ("--required-check", name)]
            before = (self.queue / "queue.json").read_bytes()
            refs = run("git", "show-ref", cwd=restored)
            result = subprocess.run(
                [sys.executable, str(handoff), str(repository), str(self.queue),
                 task, expected_base, branch, tested, *checks,
                 "--evidence", str(evidence)], env=env, capture_output=True, text=True)
            self.assertEqual((self.queue / "queue.json").read_bytes(), before)
            self.assertEqual(run("git", "show-ref", cwd=restored), refs)
            return result

        result = review()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), {
            "task": "SRV-05", "base": base, "branch": "offline/srv05",
            "commit": commits[-1], "checks": ["unit"],
            "evidence_sha256": digests[-1], "state": "review_inputs_match",
            "review": "pending",
        })
        def refuse_review(**values):
            refused = review(**values)
            self.assertEqual(refused.returncode, 1, refused.stdout + refused.stderr)
            self.assertEqual(refused.stdout, "")
            return refused.stderr

        subdir = restored / "subdir"
        subdir.mkdir()
        linked_report = self.root / "linked-report.txt"
        linked_report.symlink_to(report)
        changed_report = self.root / "changed-report.txt"
        changed_report.write_text("not the recorded report")
        for values in (
            {"task": "SRV-07"},
            {"expected_base": commits[0]},
            {"branch": "offline/other"},
            {"tested": commits[0]},
            {"required": ("browser",)},
            {"required": ("unit", "unit")},
            {"repository": subdir},
            {"evidence": linked_report},
            {"evidence": self.root / "missing.txt"},
            {"evidence": changed_report},
        ):
            with self.subTest(values=values):
                refuse_review(**values)

        queue_file = self.queue / "queue.json"
        saved = queue_file.read_bytes()
        queue_file.write_bytes(b"{")
        refuse_review()
        queue_file.write_bytes(saved)

        run("git", "branch", "-m", "offline/renamed", cwd=restored)
        refuse_review()
        run("git", "branch", "-m", "offline/srv05", cwd=restored)

        # A further commit advances the branch but not its immutable evidence.
        run("git", "commit", "--allow-empty", "-qm", "untested branch advance", cwd=restored)
        self.assertIn("no longer points", refuse_review())

        # Even matching branch and evidence are insufficient if the expected
        # base is not an ancestor. This fixture creates only a local commit.
        tree = run("git", "rev-parse", "HEAD^{tree}", cwd=restored)
        unrelated = run("git", "commit-tree", tree, "-m", "unrelated synthetic root", cwd=restored)
        run("git", "branch", "offline/unrelated", unrelated, cwd=restored)
        self.ok("enqueue", "SRV-08", base, "offline/unrelated")
        self.ok("record", "SRV-08", unrelated, "--check", "unit=pass", "--evidence", str(report))
        refuse_review(task="SRV-08", branch="offline/unrelated", tested=unrelated)

        run("git", "branch", "offline/tree", commits[-1], cwd=restored)
        self.ok("enqueue", "SRV-07", tree, "offline/tree")
        self.ok("record", "SRV-07", commits[-1], "--check", "unit=pass", "--evidence", str(report))
        self.assertIn("expected base is not a commit",
                      refuse_review(task="SRV-07", expected_base=tree, branch="offline/tree"))
        self.assertEqual(run("git", "remote", cwd=restored), "")
        self.assertEqual(run("git", "status", "--porcelain", cwd=restored), "")

    def verify_args(self, commit=FIRST, required=("unit", "browser")):
        args = [arg for check in required for arg in ("--required-check", check)]
        return ("verify-evidence", "SRV-06", commit, *args, "--evidence", str(self.report))

    def refuse_verify(self, reason, *args):
        before = (self.queue / "queue.json").read_bytes()
        result = self.run_cli(*args)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn(reason, result.stderr)
        self.assertEqual(result.stdout, "")
        self.assertEqual(before, (self.queue / "queue.json").read_bytes())

    def test_unavailable_blocks_verification_and_handoff_until_passing_retry(self):
        self.enqueue()
        self.report.write_text("unit passed, browser binary unavailable")
        self.ok(*self.record(FIRST, "unit=pass", "browser=unavailable"))
        task = self.ok("list")["SRV-06"]
        self.assertEqual(task["state"], "incomplete")
        self.assertEqual(task["attempts"][0]["checks"]["browser"], "unavailable")
        self.refuse_verify("no passing attempt", *self.verify_args())
        handoff = subprocess.run(
            [sys.executable, str(SCRIPT.with_name("offline-review-handoff.py")),
             str(self.root), str(self.queue), "SRV-06", BASE, "offline/srv06", FIRST,
             "--required-check", "unit", "--required-check", "browser",
             "--evidence", str(self.report)], capture_output=True, text=True)
        self.assertEqual(handoff.returncode, 1)
        self.assertIn("verify-evidence", handoff.stderr)
        self.assertEqual(handoff.stdout, "")

        self.report.write_text("unit failed, browser binary unavailable")
        failed = self.ok(*self.record(SECOND, "unit=fail", "browser=unavailable"))["SRV-06"]
        self.assertEqual(failed["state"], "failed")
        self.refuse_verify("no passing attempt", *self.verify_args(SECOND))

        self.report.write_text("unit and browser passed")
        passed = self.ok(*self.record(THIRD, "unit=pass", "browser=pass"))["SRV-06"]
        self.assertEqual(passed["attempts"][:-1], failed["attempts"])
        self.assertEqual(passed["attempts"][0], task["attempts"][0])
        receipt = self.run_cli(*self.verify_args(THIRD))
        self.assertEqual(receipt.returncode, 0, receipt.stderr)
        self.assertEqual(json.loads(receipt.stdout)["state"], "matches_recorded_evidence")
        self.refuse(*self.record(THIRD, "unit=pass", "browser=unavailable"))

    def test_evidence_recheck_matches_pinned_commit_checks_and_report(self):
        self.enqueue()
        self.ok(*self.record(FIRST, "unit=pass", "browser=pass"))
        before = (self.queue / "queue.json").read_bytes()
        result = self.run_cli(*self.verify_args())
        self.assertEqual(result.returncode, 0, result.stderr)
        receipt = json.loads(result.stdout)
        self.assertEqual(receipt, {
            "task": "SRV-06", "commit": FIRST, "checks": ["browser", "unit"],
            "evidence_sha256": hashlib.sha256(self.report.read_bytes()).hexdigest(),
            "state": "matches_recorded_evidence",
        })
        self.assertEqual(before, (self.queue / "queue.json").read_bytes())
        self.assertNotIn("synthetic test results", result.stdout)

    def test_evidence_recheck_refuses_incomplete_or_wrong_expected_scope(self):
        self.enqueue()
        self.refuse_verify("no passing attempt", *self.verify_args())
        self.ok(*self.record(FIRST, "unit=pass", "browser=skip"))
        self.refuse_verify("no passing attempt", *self.verify_args())
        self.ok(*self.record(SECOND, "unit=pass", "browser=pass"))
        self.refuse_verify("expected commit", *self.verify_args())  # stale commit
        self.refuse_verify("expected checks", *self.verify_args(SECOND, ("unit",)))
        self.refuse_verify("expected checks", *self.verify_args(SECOND, ("unit", "browser", "integration")))
        self.refuse_verify("unique valid names", *self.verify_args(SECOND, ("unit", "unit")))
        self.refuse_verify("unique valid names", *self.verify_args(SECOND, ("unit", "bad check")))

    def test_evidence_recheck_refuses_altered_missing_or_symlinked_report(self):
        self.enqueue()
        self.ok(*self.record(FIRST, "unit=pass", "browser=pass"))
        self.report.write_text("different synthetic test results")
        self.assertEqual(self.ok("list")["SRV-06"]["state"], "passed")
        self.refuse_verify("report digest", *self.verify_args())
        self.report.unlink()
        self.refuse_verify("queue refused:", *self.verify_args())
        other = self.root / "original.txt"
        other.write_text("synthetic test results\n")
        self.report.symlink_to(other)
        self.refuse_verify("queue refused:", *self.verify_args())

    def test_conflicting_task_or_branch_refused(self):
        self.enqueue()
        self.refuse("enqueue", "SRV-06", SECOND, "offline/srv06")
        self.refuse("enqueue", "SRV-06", BASE, "offline/other")
        self.refuse("enqueue", "SRV-07", BASE, "offline/srv06")

    def test_invalid_input_and_checks_refused(self):
        self.refuse("enqueue", "../task", BASE, "offline/foo")
        self.refuse("enqueue", "SRV-06", "main", "offline/foo")
        self.refuse("enqueue", "SRV-06", BASE, "main")
        self.refuse("enqueue", "SRV-06", BASE, "offline/foo..bar")
        self.refuse(*self.record(FIRST, "unit=pass"))
        self.enqueue()
        self.refuse(*self.record(BASE, "unit=pass"))
        self.refuse(*self.record(FIRST, "unit=unknown"))
        self.refuse(*self.record(FIRST, "unit=pass", "unit=fail"))
        self.refuse(*self.record(FIRST, "sensitive value=pass"))

    def test_evidence_missing_empty_or_symlink_refused(self):
        self.enqueue()
        self.report.unlink()
        self.refuse(*self.record(FIRST, "unit=pass"))
        self.report.touch()
        self.refuse(*self.record(FIRST, "unit=pass"))
        self.report.unlink()
        self.report.symlink_to(self.queue / "queue.json")
        self.refuse(*self.record(FIRST, "unit=pass"))

    def test_corrupt_queue_never_overwritten(self):
        self.enqueue()
        path = self.queue / "queue.json"
        path.write_text('{"version":1,"tasks":')
        self.refuse("list")
        self.refuse("enqueue", "SRV-07", BASE, "offline/srv07")

    def test_duplicate_json_keys_refused(self):
        self.enqueue()
        path = self.queue / "queue.json"
        path.write_text('{"version":1,"tasks":{},"tasks":{}}')
        self.refuse("list")
        self.refuse("enqueue", "SRV-07", BASE, "offline/srv07")

    def test_interrupted_replace_preserves_previous_queue(self):
        self.enqueue()
        spec = importlib.util.spec_from_file_location("queue_under_test", SCRIPT)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        before = (self.queue / "queue.json").read_bytes()
        data = module.read_queue(self.queue)
        data["tasks"]["SRV-07"] = {"base": BASE, "branch": "offline/srv07", "state": "queued", "attempts": []}
        with patch.object(module.os, "replace", side_effect=OSError("interrupted before rename")):
            with self.assertRaises(OSError):
                module.save_queue(self.queue, data)
        self.assertEqual(before, (self.queue / "queue.json").read_bytes())
        (self.queue / ".queue-orphan").write_text("incomplete earlier process")
        self.assertEqual(list(self.ok("list")), ["SRV-06"])

    def retry_after_directory_sync_failure(self, args):
        # Use the real queue entry point and actual file replacement. Inject
        # only directory fsync failure, which can occur after rename succeeds.
        spec = importlib.util.spec_from_file_location("queue_under_test", SCRIPT)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        original_sync = os.fsync

        def invoke(fail_directory):
            calls, out, err = [], io.StringIO(), io.StringIO()

            def sync(fd):
                directory = stat.S_ISDIR(os.fstat(fd).st_mode)
                calls.append("directory" if directory else "file")
                if directory and fail_directory:
                    raise OSError("synthetic directory fsync failure")
                return original_sync(fd)

            with patch.object(sys, "argv", [str(SCRIPT), str(self.queue), *args]), \
                    patch.object(module.os, "fsync", side_effect=sync), \
                    redirect_stdout(out), redirect_stderr(err):
                status = module.main()
            return status, out.getvalue(), err.getvalue(), calls

        status, out, err, calls = invoke(True)
        self.assertEqual((status, out, calls), (1, "", ["file", "directory"]))
        self.assertIn("synthetic directory fsync failure", err)
        # The rename is visible, but the first operation was not acknowledged.
        path = self.queue / "queue.json"
        before = path.read_bytes()
        status, out, err, calls = invoke(True)
        self.assertEqual((status, out, calls), (1, "", ["directory"]))
        self.assertIn("synthetic directory fsync failure", err)
        self.assertEqual(path.read_bytes(), before)
        status, out, err, calls = invoke(False)
        self.assertEqual((status, calls), (0, ["directory"]), err)
        self.assertEqual(path.read_bytes(), before)
        self.assertEqual(json.loads(out), json.loads(before))
        return json.loads(before)["tasks"]

    def test_enqueue_retry_requires_directory_sync_before_acknowledging(self):
        tasks = self.retry_after_directory_sync_failure(
            ("enqueue", "SRV-06", BASE, "offline/srv06"))
        self.assertEqual(list(tasks), ["SRV-06"])
        self.assertEqual(tasks["SRV-06"]["attempts"], [])

    def test_record_retry_requires_directory_sync_before_acknowledging(self):
        self.enqueue()
        tasks = self.retry_after_directory_sync_failure(self.record(FIRST, "unit=pass"))
        self.assertEqual(tasks["SRV-06"]["state"], "passed")
        self.assertEqual(len(tasks["SRV-06"]["attempts"]), 1)
        self.assertEqual(tasks["SRV-06"]["attempts"][0]["commit"], FIRST)

    def test_concurrent_enqueues_do_not_lose_work(self):
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as workers:
            results = list(workers.map(lambda n: self.run_cli("enqueue", f"SRV-{n}", BASE, f"offline/task-{n}"), range(10, 18)))
        for result in results:
            self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(set(self.ok("list")), {f"SRV-{n}" for n in range(10, 18)})

    def test_stale_attempt_replay_refused(self):
        self.enqueue()
        self.ok(*self.record(FIRST, "unit=fail"))
        self.ok(*self.record(SECOND, "unit=skip"))
        self.refuse(*self.record(FIRST, "unit=fail"))

    def test_symlinked_queue_refused(self):
        self.enqueue()
        path = self.queue / "queue.json"
        existing = path.read_bytes()
        path.unlink()
        outside = self.root / "outside.json"
        outside.write_bytes(existing)
        path.symlink_to(outside)
        self.refuse("enqueue", "SRV-07", BASE, "offline/srv07")
        self.assertEqual(outside.read_bytes(), existing)


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        from types import SimpleNamespace
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        self.script = SCRIPT.with_name("offline-worker.py")
        spec = importlib.util.spec_from_file_location("worker", self.script)
        self.worker = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.worker)
        self.args = SimpleNamespace(repository=root / "repo", queue=root / "queue",
                                    spool=root / "spool", state=root / "state")
        for path in vars(self.args).values():
            path.mkdir()
        repo = self.args.repository
        self.git = lambda *a: self.worker.git(repo, *a).strip()
        self.git("init", "-q", "-b", "main")
        self.source = "eduos/src/tries.js"
        job = {"task": "SRV-06", "files": [self.source], "instruction": "Change the constant",
               "test": "eduos/test/tries.test.js"}
        self.path = root / "job.json"
        self.path.write_text(json.dumps(job))
        for name in [self.source, job["test"]]:
            (repo / name).parent.mkdir(parents=True)
            (repo / name).write_text("const tries = 3;\n")
        self.git("add", ".")
        self.git("commit", "-qm", "base")
        self.base = self.git("rev-parse", "HEAD")
        self.branch = "offline/demo"
        queue_cli = self.worker.queue
        self.queue = lambda *cmd: queue_cli(self.args, *cmd)
        self.queue("enqueue", "SRV-06", self.base, self.branch)
        (repo / "eduos/node_modules").mkdir()
        self.job = self.worker.prepare(self.args, job)
        self.out = self.args.state / "out"
        self.out.mkdir()
        self.git("checkout", "-qb", self.branch)
        (repo / self.source).write_text("const tries = 5;\n")
        self.git("commit", "-qam", "candidate")
        self.commit = self.git("rev-parse", "HEAD")
        self.git("bundle", "create", str(self.out / "change.bundle"), self.branch, "^" + self.base)
        self.git("checkout", "-q", "main")
        self.git("branch", "-D", self.branch)
        (self.out / "report.tap").write_bytes(b"synthetic fixture report\n")

    def collect(self, fault=None, unit="pass"):
        result = dict(id=self.job["id"], outcome="ready_for_review", commit=self.commit,
                      checks={"proof": "pass", "unit": unit})
        (self.out / "result.json").write_text(json.dumps(result))

        def interrupt(args, *command):
            if command[0] != "record" or not fault:
                return self.queue(*command)
            if fault == "lost":
                self.queue(*command)
            raise OSError("injected record interruption")

        with patch.object(self.worker, "queue", interrupt):
            receipt = self.worker.collect(self.args, self.job)
        self.assertEqual(receipt["outcome"], "unavailable" if fault else "ready_for_review")
        self.assertEqual(self.git("rev-parse", self.branch), self.commit)
        self.report = Path(receipt["report"])
        if fault == "before":
            self.assertEqual(self.record()["state"], "queued")
            with self.assertRaises(self.worker.Refused):
                self.worker.prepare(self.args, json.loads(self.path.read_text()))
        self.pin = receipt["recovery"]
        self.ticket = self.report.parent / (self.pin + ".json")

    def retry(self, ok=True):
        a = self.args
        queue = a.queue / "queue.json"
        before = queue.read_bytes()
        result = subprocess.run([sys.executable, str(self.script), "recover", str(self.path),
                                 "--repository", str(a.repository), "--queue", str(a.queue),
                                 "--spool", str(a.spool), "--receipt", self.pin],
                                capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 0 if ok else 2, result.stderr)
        if ok:
            self.assertEqual(json.loads(result.stdout)["commit"], self.commit)
        else:
            self.assertEqual(queue.read_bytes(), before)
            return result.stderr

    def record(self):
        return self.queue("list")["tasks"]["SRV-06"]

    def test_before_record_then_duplicate(self):
        self.collect("before")
        self.retry()
        self.retry()
        self.assertEqual(len(self.record()["attempts"]), 1)
        self.assertEqual(self.record()["state"], "passed")

    def test_lost_ack_preserves_incomplete(self):
        self.collect("lost", "unavailable")
        prior = self.record()
        self.retry()
        self.assertEqual(self.record(), prior)
        self.assertEqual(prior["state"], "incomplete")

    def test_normal_skip_and_busy_lock(self):
        import fcntl
        self.collect(unit="skip")
        with (self.args.spool / ".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            self.retry(False)
        self.retry()
        self.assertEqual(self.record()["state"], "incomplete")

    def test_symlink_cannot_bypass_held_spool_lock(self):
        import fcntl
        self.collect("before")
        path = self.args.spool / ".lock"
        with path.open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            original = path.rename(path.with_suffix(".saved"))
            path.symlink_to(self.report)
            self.assertIn("cannot safely open spool/.lock", self.retry(False))
            original.replace(path)
            self.assertIn("another job is running", self.retry(False))
        self.retry()

    def test_ref_report_job_and_receipt_must_match(self):
        self.collect("before")
        self.git("update-ref", "refs/heads/" + self.branch, self.base)
        self.retry(False)
        self.git("update-ref", "refs/heads/" + self.branch, self.commit)
        for path in (self.path, self.ticket, self.report):
            raw = path.read_bytes()
            path.write_bytes(b"{}")
            self.retry(False)
            path.unlink()
            self.retry(False)
            path.write_bytes(raw)
        original = self.ticket.read_bytes()
        for key, value in (("base", FIRST), ("commit", SECOND), ("id", "a"*32),
                           ("checks", {"unit": "pass"}), ("branch", "offline/other")):
            self.ticket.write_text(json.dumps({**json.loads(original), key: value}))
            self.retry(False)
        self.ticket.write_bytes(original)
        self.assertEqual(self.record()["state"], "queued")
        self.retry()

    def test_malformed_recovery_digest_refused(self):
        self.collect("before")
        for self.pin in ("a" * 63, "A" * 64, "g" * 64):
            self.assertIn("expected the original recovery digest", self.retry(False))

    def test_symlinked_receipt_or_report_refused(self):
        self.collect("before")
        for path in (self.ticket, self.report):
            original = path.rename(path.with_suffix(".saved"))
            path.symlink_to(original)
            self.retry(False)
            original.replace(path)
        self.retry()

    def test_changed_or_missing_queue_scope_refused(self):
        self.collect("before")
        path = self.args.queue / "queue.json"
        original = path.read_bytes()
        for change in ({"base": FIRST}, {"branch": "offline/other"}, None):
            data = json.loads(original)
            if change:
                data["tasks"]["SRV-06"].update(change)
            else:
                del data["tasks"]["SRV-06"]
            path.write_text(json.dumps(data))
            self.assertIn("queue scope changed", self.retry(False))

    def test_intervening_record_is_not_overwritten(self):
        self.collect("before")
        self.queue("record", "SRV-06", self.commit, "--check", "unit=fail", "--evidence", str(self.report))
        self.retry(False)
        self.assertEqual(self.record()["state"], "failed")

    def test_queue_unchanged_when_recovery_cannot_write(self):
        self.collect("before")
        # A conflicting queue lock file is refused, never followed.
        lock = self.args.queue / ".lock"
        lock.rename(self.args.queue / "original.lock")
        lock.symlink_to(self.report)
        self.retry(False)
        lock.unlink()
        self.assertEqual(self.record()["state"], "queued")
        self.retry()

    def test_failed_storage_never_creates_ref(self):
        (self.out / "result.json").write_text(json.dumps(dict(id=self.job["id"], outcome="ready_for_review",
            commit=self.commit, checks={"proof": "pass", "unit": "pass"})))
        with patch("os.fsync", side_effect=OSError("storage failure")):
            result = self.worker.collect(self.args, self.job)
        self.assertEqual(result["outcome"], "unavailable")
        self.assertFalse(self.git("for-each-ref", "refs/heads/" + self.branch))
        self.assertEqual(self.record()["state"], "queued")


if __name__ == "__main__":
    unittest.main()
