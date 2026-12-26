import hashlib
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest
from test_verify_tiger_conversion import STEM, DISTRICTS, SQUARE, archive, export
from verify_tiger_completeness import SOURCE, verify_source_inventory


def sha(data):
    return hashlib.sha256(data).hexdigest()


def inventory(ids=("0100001", "0100002"), **extras):
    return json.dumps({"features": [{"attributes": {"STATE": geoid[:2], "GEOID": geoid}}
                                    for geoid in ids], **extras}).encode()


def count(n=2):
    return json.dumps({"count": n}).encode()


class SourceInventoryTests(unittest.TestCase):
    def check(self, data=None, converted=None, listing=None, tally=None, **overrides):
        data = archive() if data is None else data
        converted = export() if converted is None else converted
        listing = inventory() if listing is None else listing
        tally = count() if tally is None else tally
        args = dict(inventory=listing, inventory_sha256=sha(listing), count=tally,
                    count_sha256=sha(tally), source_url=SOURCE + "10/query")
        return verify_source_inventory(data, sha(data), STEM, converted, **(args | overrides))

    def test_exact_match_without_publication_authority(self):
        result = self.check(listing=inventory(("0100002", "0100001")))
        self.assertTrue(result["conversionVerified"])
        self.assertTrue(result["sourceInventoryMatchVerified"])
        self.assertEqual(result["inventoryFeatureCount"], 2)
        for flag in ("sourceCompletenessVerified", "sourceAuthenticityVerified", "productionAuthorized"):
            self.assertFalse(result[flag])

    def test_archive_and_export_can_agree_but_omit_a_district(self):
        with self.assertRaisesRegex(ValueError, "1 missing"):
            self.check(archive(DISTRICTS[:1]), export(DISTRICTS[:1]))

    def test_same_count_wrong_identity(self):
        rows = DISTRICTS[:1] + [("0100003", [SQUARE])]
        with self.assertRaisesRegex(ValueError, "1 missing .*1 unexpected"):
            self.check(archive(rows), export(rows))

    def test_rejects_duplicate_out_of_state_and_truncated_inventory(self):
        for listing in (inventory(("0100001", "0100001")), inventory(("0100001", "0200002")),
                        inventory(exceededTransferLimit=True), b'{"error":{"code":400}}',
                        b'{"features":[],"features":[]}'):
            with self.subTest(listing=listing), self.assertRaises(ValueError):
                self.check(listing=listing)

    def test_rejects_wrong_count_hash_and_layer(self):
        for args in (dict(tally=count(3)), dict(tally=count(True)),
                     dict(inventory_sha256="0" * 64), dict(count_sha256="0" * 64),
                     dict(source_url=SOURCE + "11/query")):
            with self.subTest(args=args), self.assertRaises(ValueError):
                self.check(**args)

    def test_rejects_wrong_export_even_if_inventory_matches(self):
        with self.assertRaises(ValueError):
            self.check(converted=export(DISTRICTS[:1]))

    def test_cli_no_success_output_on_failure(self):
        with tempfile.TemporaryDirectory() as root:
            files = []
            for name, data in (("archive", archive()), ("export", export()),
                               ("inventory", inventory()), ("count", count())):
                path = pathlib.Path(root, name)
                path.write_bytes(data)
                files.append(path)
            script = pathlib.Path(__file__).with_name("verify_tiger_completeness.py")
            cmd = [sys.executable, str(script), STEM, *map(str, files),
                   "--archive-sha256", sha(files[0].read_bytes()),
                   "--inventory-sha256", sha(files[2].read_bytes()),
                   "--count-sha256", sha(files[3].read_bytes()), "--source-url", SOURCE + "10/query"]
            good = subprocess.run(cmd, check=True, capture_output=True)
            self.assertTrue(json.loads(good.stdout)["sourceInventoryMatchVerified"])
            files[3].write_bytes(count(3))
            bad = subprocess.run(cmd, capture_output=True)
            self.assertEqual(bad.returncode, 1)
            self.assertEqual(bad.stdout, b"")


if __name__ == "__main__":
    unittest.main()
