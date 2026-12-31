import contextlib
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import local_checks as checks


class LocalChecks(unittest.TestCase):
    def test_cpu_and_memory_headroom(self):
        for cpus, ram, load, workers in [(4, 4096, 1, 2), (4, 4096, 2, 1),
                                         (2, 8192, 0, 1), (4, 3000, 0, 1)]:
            self.assertEqual(checks.budget("web", ram, 8192, cpus, load), workers)

    def test_refuse_before_launch(self):
        for stage, ram, free in [("web", 1023, 8192), ("web", 4096, 2047),
                                 ("flutter", 2047, 8192), ("android", 3071, 8192),
                                 ("android", 4096, 8191)]:
            with self.assertRaises(RuntimeError):
                checks.budget(stage, ram, free, 4, 0)

    def test_quick_and_isolated_use_same_files(self):
        quick = checks.command("quick", 1, [])
        web = checks.command("web", 1, [])
        self.assertIn("--test-isolation=none", quick)
        self.assertIn("--test-concurrency=1", web)
        self.assertEqual(quick[3:], web[3:])
        self.assertIn("web", checks.PLANS["prepr"])
        self.assertNotIn("quick", checks.PLANS["prepr"])

    def test_flutter_scope(self):
        self.assertIn("--concurrency=1", checks.command("flutter", 1, []))
        for plan, name in [("flutter", "test/../../bad_test.dart"), ("prepr", "test/app_test.dart")]:
            with patch("sys.argv", ["runner", plan, name]), contextlib.redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit):
                    checks.main()

    def test_failure_stops_and_retry_rechecks(self):
        with tempfile.TemporaryDirectory() as folder, patch("sys.argv", ["runner", "flutter"]), \
                patch("subprocess.check_output", return_value=folder), patch.object(checks, "run") as run:
            run.side_effect = [RuntimeError("failed"), None, None]
            with self.assertRaises(RuntimeError):
                checks.main()
            checks.main()
            self.assertEqual([call.args[0] for call in run.call_args_list], ["pub", "pub", "flutter"])
            with (Path(folder) / "local-checks/lock").open() as lock:
                checks.fcntl.flock(lock, checks.fcntl.LOCK_EX)
                with self.assertRaisesRegex(RuntimeError, "Another"):
                    checks.main()

    def test_prepr_restarts_from_diff_after_interruption(self):
        with tempfile.TemporaryDirectory() as folder, patch("sys.argv", ["runner", "prepr"]), \
                patch("subprocess.check_output", return_value=folder), patch.object(checks, "run") as run:
            run.side_effect = [None, KeyboardInterrupt()]
            with self.assertRaises(KeyboardInterrupt):
                checks.main()
            run.reset_mock(side_effect=True)
            checks.main()
            self.assertEqual([call.args[0] for call in run.call_args_list],
                             ["diff", "runner", "web", "pub", "analyze", "flutter", "diff"])

    def test_build_settings_are_child_only(self):
        with patch.object(checks, "resources", return_value=1), patch("subprocess.run") as launch, \
                contextlib.redirect_stdout(io.StringIO()):
            launch.return_value.returncode = 1
            with self.assertRaisesRegex(RuntimeError, "android failed"):
                checks.run("android", [], Path("."))
            opts = launch.call_args.kwargs["env"]["GRADLE_OPTS"]
            self.assertIn("-Dorg.gradle.workers.max=1", opts)
            self.assertIn("-Xmx1536m", opts)
            self.assertIn("-Dorg.gradle.caching=true", opts)


if __name__ == "__main__":
    unittest.main()
