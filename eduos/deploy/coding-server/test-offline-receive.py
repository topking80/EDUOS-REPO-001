import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

HERE = Path(__file__).resolve().parent


class ReceiveTests(unittest.TestCase):
    """Throwaway keys and a synthetic payload, all inside a temporary directory."""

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
        self.revision = self.git("rev-parse", "HEAD").strip()
        subprocess.run(["bash", str(HERE / "offline-repository.sh"), "pack",
                        str(self.repo), str(self.payload)], check=True, capture_output=True)
        for category in ("apt", "npm", "flutter", "containers"):
            (self.payload / category).mkdir()
            (self.payload / category / "fixture").write_bytes(b"fixture")
        subprocess.run([sys.executable, str(HERE / "offline-manifest.py"), "build",
                        str(self.payload)], check=True, capture_output=True)
        self.key, self.public = self.keypair("publisher")
        self.signature = self.sign(self.key)
        self.count = 0

    def git(self, *args, cwd=None):
        return subprocess.run(["git", *args], cwd=cwd or self.repo, check=True,
                              text=True, capture_output=True).stdout

    def openssl(self, *args):
        subprocess.run(["openssl", *args], check=True, capture_output=True)

    def keypair(self, name):
        key, public = self.root / f"{name}.key", self.root / f"{name}.pub"
        self.openssl("genpkey", "-algorithm", "ed25519", "-out", str(key))
        self.openssl("pkey", "-in", str(key), "-pubout", "-out", str(public))
        return key, public

    def sign(self, key):
        signature = self.root / f"{key.stem}.sig"
        self.openssl("pkeyutl", "-sign", "-inkey", str(key), "-rawin",
                     "-in", str(self.payload / "manifest.json"), "-out", str(signature))
        return signature

    def receive(self, **changes):
        self.count += 1
        self.quarantine = self.root / f"quarantine-{self.count}"
        options = {"public-key": self.public, "signature": self.signature,
                   "revision": self.revision, "max-bytes": 10_000_000, **changes}
        command = [sys.executable, str(HERE / "offline-receive.py"), str(self.payload), str(self.quarantine)]
        for name, value in options.items():
            command += [f"--{name}", str(value)]
        return subprocess.run(command, capture_output=True, text=True)

    def rejected(self, reason, **changes):
        result = self.receive(**changes)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn(reason, result.stdout + result.stderr)
        self.assertNotIn("received:", result.stdout)

    def test_a_signed_payload_for_the_expected_revision_is_received(self):
        result = self.receive()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Nothing was imported", result.stdout)
        self.assertEqual((self.quarantine / "apt" / "fixture").read_bytes(), b"fixture")

    def test_another_publisher_or_a_changed_manifest_is_refused(self):
        other_key, other_public = self.keypair("other")
        self.rejected("signature does not match", **{"public-key": other_public})
        self.rejected("signature does not match", signature=self.sign(other_key))
        with (self.payload / "manifest.json").open("a") as stream:
            stream.write(" ")
        self.rejected("signature does not match")

    def test_a_changed_file_and_an_old_release_are_refused(self):
        self.rejected("another revision", revision="0" * 40)
        (self.payload / "apt" / "fixture").write_bytes(b"altered")
        self.rejected("preflight failed")

    def test_a_key_from_the_payload_or_of_another_kind_is_refused(self):
        carried = self.payload / "publisher.pub"
        carried.write_bytes(self.public.read_bytes())
        self.rejected("can't come from the payload", **{"public-key": carried})
        self.assertFalse(self.quarantine.exists())
        carried.unlink()
        key, public = self.root / "rsa.key", self.root / "rsa.pub"
        self.openssl("genpkey", "-algorithm", "rsa", "-out", str(key))
        self.openssl("pkey", "-in", str(key), "-pubout", "-out", str(public))
        self.rejected("Ed25519 public key", **{"public-key": public})
        self.rejected("Ed25519 public key", **{"public-key": self.root / "missing.pub"})
        self.rejected("signature file", signature=self.root / "missing.sig")

    def test_empty_files_count_against_the_size_limit(self):
        for number in range(100):
            (self.payload / "apt" / f"empty-{number}").touch()
        self.rejected("larger than --max-bytes", **{"max-bytes": 200_000})

    def test_a_folder_swapped_for_a_link_during_the_copy_reads_nothing_outside(self):
        spec = importlib.util.spec_from_file_location("offline_receive", HERE / "offline-receive.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        private = self.root / "private"
        private.mkdir()
        (private / "fixture").write_bytes(b"host secret")
        copy = module.copy

        def swap_first(folder_fd, source, target, room):
            if source.parent == self.payload / "apt" and not source.parent.is_symlink():
                source.parent.rename(self.root / "apt-moved")
                os.symlink(private, source.parent)
            return copy(folder_fd, source, target, room)

        module.copy = swap_first
        quarantine = self.root / "quarantine-swap"
        module.receive(self.payload, quarantine, self.public, self.signature, self.revision, 10_000_000)
        self.assertTrue((self.payload / "apt").is_symlink())
        self.assertEqual((quarantine / "apt" / "fixture").read_bytes(), b"fixture")

    def test_a_link_above_the_payload_is_refused_and_a_later_swap_reads_nothing_outside(self):
        spec = importlib.util.spec_from_file_location("offline_receive", HERE / "offline-receive.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        private = self.root / "private"
        (private / "payload").mkdir(parents=True)
        (private / "payload" / "secret.txt").write_bytes(b"host secret")
        staging = self.root / "staging"
        staging.mkdir()
        self.payload = self.payload.rename(staging / "payload")
        os.symlink(staging, self.root / "linked-staging")
        self.payload, real = self.root / "linked-staging" / "payload", self.payload
        self.rejected("without following a link")
        # Cleaned up as text, this path would skip the link the safety checks follow.
        self.payload = self.root / "linked-staging" / ".." / "staging" / "payload"
        self.rejected("without '..'")
        self.payload = real

        run = subprocess.run

        def swap_parent(command, *args, **kwargs):
            if "pkey" in command:  # the last step before the walk
                staging.rename(self.root / "staging-moved")
                os.symlink(private, staging)
            return run(command, *args, **kwargs)

        quarantine = self.root / "quarantine-parent"
        with mock.patch.object(module.subprocess, "run", swap_parent):
            module.receive(real, quarantine, self.public, self.signature, self.revision, 10_000_000)
        self.assertTrue(staging.is_symlink())
        self.assertFalse((quarantine / "secret.txt").exists())
        self.assertEqual((quarantine / "apt" / "fixture").read_bytes(), b"fixture")

    def test_links_oversize_payloads_and_a_used_quarantine_are_refused(self):
        inside = subprocess.run([sys.executable, str(HERE / "offline-receive.py"), str(self.payload),
                                 str(self.payload / "quarantine"), "--public-key", str(self.public),
                                 "--signature", str(self.signature), "--revision", self.revision,
                                 "--max-bytes", "10000000"], capture_output=True, text=True)
        self.assertIn("inside the payload", inside.stderr)
        self.assertFalse((self.payload / "quarantine").exists())
        self.rejected("larger than --max-bytes", **{"max-bytes": 10})
        os.symlink("/etc/hostname", self.payload / "apt" / "link")
        self.rejected("rejected:")
        (self.payload / "apt" / "link").unlink()
        os.symlink("/tmp", self.payload / "linked")
        self.rejected("symlink refused")
        (self.payload / "linked").unlink()
        self.assertEqual(self.receive().returncode, 0)
        self.count -= 1
        self.rejected("File exists")


if __name__ == "__main__":
    unittest.main()
