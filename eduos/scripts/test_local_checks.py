import contextlib
import io
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import local_checks as checks


class LocalChecks(unittest.TestCase):
    def test_cpu_and_memory_headroom(self):
        for cpus, ram, load, workers in [(4, 4096, 1, 1), (4, 4096, 2, 1),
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
        with tempfile.TemporaryDirectory() as folder, patch("sys.argv", ["runner", "flutter", "--quiet-host"]), \
                patch("subprocess.check_output", return_value=folder), patch.object(checks, "run") as run, \
                patch.object(checks, "resources", return_value=0), patch("time.sleep"), \
                patch("time.monotonic", side_effect=[0, 60, 65, 125]):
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
        with tempfile.TemporaryDirectory() as folder, patch("sys.argv", ["runner", "prepr", "--quiet-host"]), \
                patch("subprocess.check_output", return_value=folder), patch.object(checks, "run") as run, \
                patch.object(checks, "resources", return_value=0), patch("time.sleep"), \
                patch("time.monotonic", side_effect=[0, 60, 65, 125]):
            run.side_effect = [None, KeyboardInterrupt()]
            with self.assertRaises(KeyboardInterrupt):
                checks.main()
            run.reset_mock(side_effect=True)
            checks.main()
            self.assertEqual([call.args[0] for call in run.call_args_list],
                             ["diff", "runner", "web", "pub", "analyze", "flutter", "diff"])

    def test_build_settings_are_child_only(self):
        with patch("subprocess.run") as launch, \
                contextlib.redirect_stdout(io.StringIO()):
            launch.return_value.returncode = 1
            with self.assertRaisesRegex(RuntimeError, "android failed"):
                checks.run("android", [], Path("."))
            opts = launch.call_args.kwargs["env"]["GRADLE_OPTS"]
            self.assertIn("-Dorg.gradle.workers.max=1", opts)
            self.assertIn("-Xmx1536m", opts)
            self.assertIn("-Dorg.gradle.caching=true", opts)


class Admission(unittest.TestCase):
    def setUp(self):
        self.memory = "MemAvailable: 3145728 kB\nSwapTotal: 4194304 kB\nSwapFree: 2097152 kB"
        self.disk = SimpleNamespace(f_bavail=8192, f_blocks=10000, f_frsize=checks.MIB,
                                    f_favail=100000, f_files=2000000)
        self.psi = {"memory": "full avg10=0.10 avg60=0.10", "io": "full avg10=0.50 avg60=0.50",
                    "cpu": "some avg10=10.00 avg60=10.00"}
        self.load = 3.99
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        stack.enter_context(patch.object(Path, "read_text", autospec=True, side_effect=self.read))
        stack.enter_context(patch("os.statvfs", return_value=self.disk))
        stack.enter_context(patch("os.getloadavg", side_effect=lambda: (self.load, 0, 0)))
        stack.enter_context(patch("os.sched_getaffinity", return_value=set(range(4))))
        self.output = stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
        self.launch = stack.enter_context(patch("subprocess.run"))
        self.launch.return_value.returncode = 0
        stack.enter_context(patch("shutil.disk_usage", return_value=SimpleNamespace(free=8192 * checks.MIB)))

    def read(self, path):
        if path.name == "meminfo":
            return self.memory
        return self.psi[path.name]

    def plan(self, elapsed=60):
        with tempfile.TemporaryDirectory() as folder, patch("sys.argv", ["runner", "android", "--quiet-host"]), \
                patch("subprocess.check_output", return_value=folder), patch("time.sleep") as sleep, \
                patch("time.monotonic", side_effect=[0, elapsed, 61, 62, 63, 64]):
            checks.main()
            sleep.assert_called_once_with(60)

    def test_quiet_boundaries(self):
        self.plan()
        self.assertEqual(self.launch.call_count, 2)
        self.assertEqual(self.output.getvalue().count("PSI avg10/avg60"), 4)
        self.assertIn("inodes=100000/2000000", self.output.getvalue())
        for stage, minimum in [("web", 1536), ("flutter", 2048), ("analyze", 2048), ("android", 3072)]:
            self.assertEqual(checks.budget(stage, minimum, 8192, 4, 3.99), 1)
            with self.assertRaises(RuntimeError):
                checks.budget(stage, minimum - 1, 8192, 4, 0)

    def test_f01_pressure_blocks_before_any_worker(self):
        over = {"memory": "0.11", "io": "0.51", "cpu": "10.01"}
        for name, row in self.psi.copy().items():
            for field in ("avg10", "avg60"):
                key = field + "="
                self.psi[name] = row.replace(key + row.split(key)[1].split()[0], key + over[name])
                with self.assertRaisesRegex(RuntimeError, name + " pressure"):
                    self.plan()
                self.psi[name] = row
        self.psi.update(memory="full avg10=1.09 avg60=0.11", io="full avg10=1.50 avg60=0.51")
        with self.assertRaisesRegex(RuntimeError, "memory pressure"):
            self.plan()
        self.launch.assert_not_called()

    def test_missing_and_invalid(self):
        for name, row in self.psi.copy().items():
            for bad in ("", "full avg10=0", "some avg60=0", "full avg10=nan avg60=0",
                        row + " avg10=0", row.replace("avg60=", "avg60=inf")):
                self.psi[name] = bad
                with self.assertRaises(RuntimeError):
                    self.plan()
            self.psi[name] = row
        for load in (4, 5, -1, float("inf"), float("nan")):
            self.load = load
            with self.assertRaises(RuntimeError):
                self.plan()
        self.load = 0
        for field, value in [("f_favail", 99999), ("f_files", 2000001), ("f_bavail", 8191), ("f_files", 0),
                             ("f_blocks", float("inf")), ("f_favail", float("nan"))]:
            with patch.object(self.disk, field, value), self.assertRaises(RuntimeError):
                self.plan()
        for bad in ("", self.memory.replace("kB", "bytes"), self.memory.replace("4194304", "1")):
            with patch.object(self, "memory", bad), self.assertRaises(RuntimeError):
                self.plan()
        with patch.object(Path, "read_text", side_effect=OSError), self.assertRaises(RuntimeError):
            self.plan()
        self.launch.assert_not_called()

    def test_confirmation_and_interval(self):
        with patch("sys.argv", ["runner", "web"]), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            checks.main()
        with self.assertRaises(RuntimeError):
            self.plan(59)
        self.launch.assert_not_called()

    def test_pressure_returns_after_pub(self):
        rows = iter([self.psi["io"]] * 3 + ["full avg10=0.51 avg60=0.50"])

        def read(path):
            return next(rows) if path.name == "io" else self.read(path)

        with patch.object(Path, "read_text", new=read), self.assertRaisesRegex(RuntimeError, "android: refused, io pressure"):
            self.plan()
        self.launch.assert_called_once()
        self.assertEqual(self.launch.call_args.args[0], checks.command("pub", 1, []))

    def test_swap_and_fresh_stage_refusal(self):
        for samples in ([5, 6], [5, 4, 5]):
            values = iter(samples)

            def read(path):
                if path.name == "meminfo":
                    return self.memory.replace("2097152", str(4194304 - next(values)))
                return self.psi[path.name]

            with patch.object(Path, "read_text", new=read), self.assertRaisesRegex(RuntimeError, "rising swap"):
                self.plan()
        self.launch.assert_not_called()


if __name__ == "__main__":
    unittest.main()
