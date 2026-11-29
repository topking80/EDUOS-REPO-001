import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("build_snapshot.py")
PINNED_FILES = [f"src/file_{i:02d}.txt" for i in range(23)]


def canonical(value):
    return (json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False) + "\n").encode()


class SnapshotBuilderTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.source = self.root / "source"
        self.source.mkdir()
        subprocess.run(["git", "init", "-q", str(self.source)], check=True)
        subprocess.run(["git", "-C", str(self.source), "config", "user.email", "snapshot-test@example.invalid"], check=True)
        subprocess.run(["git", "-C", str(self.source), "config", "user.name", "Snapshot Test"], check=True)
        (self.source / "src").mkdir()
        for i, relative in enumerate(PINNED_FILES):
            (self.source / relative).write_text(f"safe fixture {i}\n", encoding="utf-8")
        subprocess.run(["git", "-C", str(self.source), "add", "."], check=True)
        subprocess.run(["git", "-C", str(self.source), "commit", "-qm", "fixture"], check=True)
        self.commit = subprocess.check_output(["git", "-C", str(self.source), "rev-parse", "HEAD"], text=True).strip()
        self.allowlist = self.root / "allowlist.json"
        self.write_allowlist()
        self.snapshot = self.root / "snapshot"
        self.inventory = self.root / "snapshot.manifest.json"

    def tearDown(self):
        self.temp.cleanup()

    def write_allowlist(self):
        self.allowlist.write_text(json.dumps({
            "schema_version": 1,
            "source_repository": "topking80/EDUOS-REPO-001",
            "source_commit": self.commit,
            "files": PINNED_FILES,
        }), encoding="utf-8")

    def run_tool(self, *args):
        return subprocess.run([sys.executable, str(SCRIPT), *map(str, args)], text=True, capture_output=True)

    def prepare_args(self):
        return ("prepare", "--source-root", self.source, "--allowlist", self.allowlist,
                "--destination", self.snapshot, "--manifest-output", self.inventory)

    def make_valid_fixture(self):
        # Test-only manifest pin is substituted by patching the expected constant in an isolated copy.
        source_text = SCRIPT.read_text(encoding="utf-8")
        test_script = self.root / "build_snapshot_test.py"
        test_script.write_text(source_text.replace(
            'EXPECTED_SOURCE_COMMIT = "73b24b42432e63fa18897403496f73605b514412"',
            f'EXPECTED_SOURCE_COMMIT = "{self.commit}"'
        ).replace(
            'EXPECTED_ALLOWLIST_SHA256 = "b1036bf42451005f399626a00dc80f73b27fa088e05f0f8d3229b179aa8085dc"',
            f'EXPECTED_ALLOWLIST_SHA256 = "{hashlib.sha256(self.allowlist.read_bytes()).hexdigest()}"'
        ), encoding="utf-8")
        return test_script

    def run_test_tool(self, script, *args):
        return subprocess.run([sys.executable, str(script), *map(str, args)], text=True, capture_output=True)

    def test_prepare_copies_exact_files_and_writes_inventory(self):
        script = self.make_valid_fixture()
        result = self.run_test_tool(script, *self.prepare_args())
        self.assertEqual(result.returncode, 0, result.stderr)
        inventory = json.loads(self.inventory.read_text(encoding="utf-8"))
        self.assertEqual(inventory["file_count"], 23)
        self.assertEqual(len(list(self.snapshot.rglob("*.*"))), 23)
        self.assertEqual(len(inventory["snapshot_sha256"]), 64)

    def test_dirty_checkout_is_rejected(self):
        script = self.make_valid_fixture()
        (self.source / "src/file_00.txt").write_text("modified\n", encoding="utf-8")
        result = self.run_test_tool(script, *self.prepare_args())
        self.assertEqual(result.returncode, 2)
        self.assertIn("not clean", result.stderr)
        self.assertFalse(self.snapshot.exists())

    def test_untracked_file_is_rejected(self):
        script = self.make_valid_fixture()
        (self.source / "unexpected.txt").write_text("not allowlisted\n", encoding="utf-8")
        result = self.run_test_tool(script, *self.prepare_args())
        self.assertEqual(result.returncode, 2)
        self.assertIn("not clean", result.stderr)

    def test_symlink_allowlist_entry_is_rejected(self):
        script = self.make_valid_fixture()
        target = self.source / "src/file_00.txt"
        target.unlink()
        target.symlink_to(self.source / "src/file_01.txt")
        subprocess.run(["git", "-C", str(self.source), "add", "-A"], check=True)
        subprocess.run(["git", "-C", str(self.source), "commit", "-qm", "symlink fixture"], check=True)
        self.commit = subprocess.check_output(["git", "-C", str(self.source), "rev-parse", "HEAD"], text=True).strip()
        self.write_allowlist()
        script = self.make_valid_fixture()
        result = self.run_test_tool(script, *self.prepare_args())
        self.assertEqual(result.returncode, 2)
        self.assertIn("Symlink", result.stderr)

    def test_destination_must_be_new(self):
        script = self.make_valid_fixture()
        self.snapshot.mkdir()
        result = self.run_test_tool(script, *self.prepare_args())
        self.assertEqual(result.returncode, 2)
        self.assertIn("must not exist", result.stderr)

    def test_verify_rejects_unapproved_extra_file(self):
        script = self.make_valid_fixture()
        prepared = self.run_test_tool(script, *self.prepare_args())
        self.assertEqual(prepared.returncode, 0, prepared.stderr)
        (self.snapshot / "extra.txt").write_text("unexpected", encoding="utf-8")
        scan, approval = self.write_evidence()
        result = self.run_test_tool(script, "verify", "--snapshot", self.snapshot, "--allowlist", self.allowlist, "--inventory", self.inventory,
                                    "--scan-report", scan, "--approval", approval, "--attestation", self.root / "ready.json")
        self.assertEqual(result.returncode, 2)
        self.assertIn("file set mismatch", result.stderr)

    def test_verify_rejects_unapproved_empty_directory(self):
        script = self.make_valid_fixture()
        prepared = self.run_test_tool(script, *self.prepare_args())
        self.assertEqual(prepared.returncode, 0, prepared.stderr)
        (self.snapshot / "empty-extra").mkdir()
        scan, approval = self.write_evidence()
        result = self.run_test_tool(script, "verify", "--snapshot", self.snapshot, "--allowlist", self.allowlist,
                                    "--inventory", self.inventory, "--scan-report", scan, "--approval", approval,
                                    "--attestation", self.root / "ready.json")
        self.assertEqual(result.returncode, 2)
        self.assertIn("directory set mismatch", result.stderr)

    def test_verify_rejects_boolean_scan_count(self):
        script = self.make_valid_fixture()
        prepared = self.run_test_tool(script, *self.prepare_args())
        self.assertEqual(prepared.returncode, 0, prepared.stderr)
        scan, approval = self.write_evidence()
        data = json.loads(scan.read_text())
        data["findings"] = False
        scan.write_text(json.dumps(data), encoding="utf-8")
        result = self.run_test_tool(script, "verify", "--snapshot", self.snapshot, "--allowlist", self.allowlist,
                                    "--inventory", self.inventory, "--scan-report", scan, "--approval", approval,
                                    "--attestation", self.root / "ready.json")
        self.assertEqual(result.returncode, 2)
        self.assertIn("integer zero", result.stderr)

    def write_evidence(self):
        inventory = json.loads(self.inventory.read_text(encoding="utf-8"))
        scan = self.root / "scan.json"
        approval = self.root / "approval.json"
        scan.write_text(json.dumps({
            "schema_version": 1, "status": "passed",
            "scanner": {"name": "test-scanner", "version": "1.0"},
            "source_commit": self.commit, "snapshot_sha256": inventory["snapshot_sha256"],
            "findings": 0, "suppressed_errors": 0, "scanned_at_utc": "2026-11-29T00:00:00Z",
        }), encoding="utf-8")
        approval.write_text(json.dumps({
            "schema_version": 1, "approved": True, "reviewer": "Independent Reviewer",
            "reviewer_role": "independent", "source_commit": self.commit,
            "snapshot_sha256": inventory["snapshot_sha256"], "reviewed_at_utc": "2026-11-29T00:00:00Z",
        }), encoding="utf-8")
        return scan, approval

    def test_verify_emits_attestation_only_for_matching_evidence(self):
        script = self.make_valid_fixture()
        prepared = self.run_test_tool(script, *self.prepare_args())
        self.assertEqual(prepared.returncode, 0, prepared.stderr)
        scan, approval = self.write_evidence()
        attestation = self.root / "ready.json"
        result = self.run_test_tool(script, "verify", "--snapshot", self.snapshot, "--allowlist", self.allowlist, "--inventory", self.inventory,
                                    "--scan-report", scan, "--approval", approval, "--attestation", attestation)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(attestation.read_text())["status"], "ready_for_separate_environment_gate_only")

    def test_verify_rejects_nonzero_scan_findings(self):
        script = self.make_valid_fixture()
        prepared = self.run_test_tool(script, *self.prepare_args())
        self.assertEqual(prepared.returncode, 0, prepared.stderr)
        scan, approval = self.write_evidence()
        data = json.loads(scan.read_text())
        data["findings"] = 1
        scan.write_text(json.dumps(data), encoding="utf-8")
        result = self.run_test_tool(script, "verify", "--snapshot", self.snapshot, "--allowlist", self.allowlist, "--inventory", self.inventory,
                                    "--scan-report", scan, "--approval", approval, "--attestation", self.root / "ready.json")
        self.assertEqual(result.returncode, 2)
        self.assertIn("zero findings", result.stderr)

    def test_verify_rejects_mismatched_approval_digest(self):
        script = self.make_valid_fixture()
        prepared = self.run_test_tool(script, *self.prepare_args())
        self.assertEqual(prepared.returncode, 0, prepared.stderr)
        scan, approval = self.write_evidence()
        data = json.loads(approval.read_text())
        data["snapshot_sha256"] = "0" * 64
        approval.write_text(json.dumps(data), encoding="utf-8")
        result = self.run_test_tool(script, "verify", "--snapshot", self.snapshot, "--allowlist", self.allowlist, "--inventory", self.inventory,
                                    "--scan-report", scan, "--approval", approval, "--attestation", self.root / "ready.json")
        self.assertEqual(result.returncode, 2)
        self.assertIn("does not match", result.stderr)


if __name__ == "__main__":
    unittest.main()
