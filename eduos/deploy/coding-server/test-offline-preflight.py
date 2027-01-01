import hashlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parent


class PreflightTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.repo = self.root / "source"
        self.payload = self.root / "payload"
        self.git("init", "-q", "-b", "main", str(self.repo), cwd=self.root)
        self.git("config", "user.name", "Fixture")
        self.git("config", "user.email", "fixture@example.invalid")
        (self.repo / "file").write_text("initial")
        self.git("add", "file")
        self.git("commit", "-qm", "initial")
        self.first = self.git("rev-parse", "HEAD").strip()
        (self.repo / "file").write_text("second")
        self.git("commit", "-qam", "second")
        subprocess.run(["bash", str(HERE / "offline-repository.sh"), "pack",
                        str(self.repo), str(self.payload)], check=True, capture_output=True)
        for category in ("apt", "npm", "flutter", "containers"):
            (self.payload / category).mkdir()
            (self.payload / category / "fixture").write_bytes(b"fixture")
        self.manifest()

    def git(self, *args, cwd=None):
        return subprocess.run(["git", *args], cwd=cwd or self.repo, check=True,
                              text=True, capture_output=True).stdout

    def manifest(self):
        (self.payload / "manifest.json").unlink(missing_ok=True)
        subprocess.run([sys.executable, str(HERE / "offline-manifest.py"), "build",
                        str(self.payload)], check=True, capture_output=True)

    def run_check(self, env=None):
        return subprocess.run([sys.executable, str(HERE / "offline-preflight.py"),
                               str(self.payload)], env=env, capture_output=True, text=True)

    def snapshot(self):
        return {p.relative_to(self.payload): hashlib.sha256(p.read_bytes()).digest()
                for p in self.payload.rglob("*") if p.is_file()}

    def test_valid_payload_is_unchanged(self):
        before = self.snapshot()
        # The caller's Git-specific environment must not redirect preflight.
        env = {**os.environ, "GIT_DIR": str(self.root / "wrong"),
               "GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "protocol.file.allow",
               "GIT_CONFIG_VALUE_0": "never"}
        result = self.run_check(env)
        self.assert_integrity_only(result)
        self.assertEqual(before, self.snapshot())

    def test_scanner_files_do_not_establish_security_qualification(self):
        scanner = self.payload / "scanner"
        scanner.mkdir()
        (scanner / "advisories.json").write_text("{}")
        self.manifest()
        before = self.snapshot()
        self.assert_integrity_only(self.run_check())
        self.assertEqual(before, self.snapshot())

    def assert_integrity_only(self, result):
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("complete Git bundle verified", result.stdout)
        self.assertIn("offline installation are not verified", result.stdout)
        self.assertIn("Offline security qualification: unavailable (not assessed by preflight). "
                      "Advisory freshness is unverified.", result.stdout.splitlines())

    def test_tampered_cache_refused(self):
        (self.payload / "npm" / "fixture").write_bytes(b"tampered")
        self.assertNotEqual(self.run_check().returncode, 0)

    def test_missing_category_refused(self):
        (self.payload / "apt" / "fixture").unlink()
        self.assertNotEqual(self.run_check().returncode, 0)

    def test_symlink_refused(self):
        (self.payload / "extra").symlink_to(self.repo / "file")
        self.assertNotEqual(self.run_check().returncode, 0)

    def test_missing_pin_even_with_matching_manifest_refused(self):
        (self.payload / "repository.commit").unlink()
        self.manifest()
        self.assertNotEqual(self.run_check().returncode, 0)

    def test_mismatched_pin_even_with_matching_manifest_refused(self):
        (self.payload / "repository.commit").write_text(self.first + "\n")
        self.manifest()
        self.assertNotEqual(self.run_check().returncode, 0)

    def test_invalid_pin_refused(self):
        (self.payload / "repository.commit").write_text("not a hash")
        self.manifest()
        self.assertNotEqual(self.run_check().returncode, 0)

    def test_incremental_bundle_refused(self):
        bundle = self.payload / "repository.bundle"
        bundle.unlink()
        self.git("bundle", "create", str(bundle), "refs/heads/main", "^" + self.first)
        self.manifest()
        self.assertNotEqual(self.run_check().returncode, 0)

    def test_corrupt_pack_even_with_matching_manifest_refused(self):
        bundle = self.payload / "repository.bundle"
        bundle.write_bytes(bundle.read_bytes()[:-20])
        self.manifest()
        self.assertNotEqual(self.run_check().returncode, 0)

    def test_extra_ref_refused(self):
        self.git("branch", "other")
        bundle = self.payload / "repository.bundle"
        bundle.unlink()
        self.git("bundle", "create", str(bundle), "refs/heads/main", "refs/heads/other")
        self.manifest()
        self.assertNotEqual(self.run_check().returncode, 0)


if __name__ == "__main__":
    unittest.main()
