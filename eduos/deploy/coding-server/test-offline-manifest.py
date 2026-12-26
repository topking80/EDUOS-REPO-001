import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("offline-manifest.py")

class ManifestTests(unittest.TestCase):
    def test_payload(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            def run(mode):
                return subprocess.run([sys.executable, str(SCRIPT), mode, str(root)],
                                      capture_output=True).returncode
            self.assertNotEqual(run("build"), 0)
            (root / "repository.bundle").write_bytes(b"fixture")
            for category in ("apt", "npm", "flutter", "containers"):
                (root / category).mkdir()
                (root / category / "fixture").write_bytes(b"fixture")
            self.assertEqual(run("build"), 0)
            self.assertEqual(run("verify"), 0)
            (root / "npm" / "fixture").write_bytes(b"corrupt")
            self.assertNotEqual(run("verify"), 0)
            (root / "npm" / "fixture").write_bytes(b"fixture")
            (root / "extra").symlink_to(root / "repository.bundle")
            self.assertNotEqual(run("verify"), 0)

if __name__ == "__main__":
    unittest.main()
