import hashlib
import io
import unittest
import zipfile
from verify_tiger_archive import verify_archive

STEM = "tl_2025_01_unsd"
def fixture(extra=None, omit=None):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_STORED) as z:
        for suffix in (".shp", ".shx", ".dbf", ".prj"):
            if suffix != omit:
                z.writestr(STEM + suffix, b"fixture-data")
        if extra:
            z.writestr(extra, b"unexpected")
    return buf.getvalue()

def verify(data):
    return verify_archive(data, hashlib.sha256(data).hexdigest(), STEM)

class ArchiveTests(unittest.TestCase):
    def test_valid_container(self):
        result = verify(fixture())
        self.assertTrue(result["archiveIntegrityVerified"])
        self.assertFalse(result["conversionVerified"])
        self.assertFalse(result["productionAuthorized"])
        self.assertEqual(len(result["members"]), 4)

    def test_invalid_hash(self):
        with self.assertRaises(ValueError):
            verify_archive(fixture(), "0" * 64, STEM)

    def test_missing_component(self):
        with self.assertRaises(ValueError):
            verify(fixture(omit=".prj"))

    def test_traversal(self):
        with self.assertRaises(ValueError):
            verify(fixture(extra="../escape.shp"))

    def test_corrupted_payload(self):
        data = fixture().replace(b"fixture-data", b"broken--data", 1)
        with self.assertRaises(zipfile.BadZipFile):
            verify(data)

    def test_truncated_archive(self):
        with self.assertRaises(zipfile.BadZipFile):
            verify(fixture()[:-22])

if __name__ == "__main__":
    unittest.main()
