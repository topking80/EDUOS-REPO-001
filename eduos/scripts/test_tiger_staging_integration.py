"""Exercise the real Node entrypoint with synthetic archived geography."""
import hashlib
import json
import pathlib
import subprocess
import tempfile
import unittest
from test_verify_tiger_conversion import STEM, SQUARE, archive, export
from test_verify_tiger_completeness import inventory, count
from verify_tiger_completeness import SOURCE

SCRIPT = pathlib.Path(__file__).with_name("prepare-tiger-boundary-stage.js")
ROWS = [("0100001", [SQUARE]), ("0100002", [[(x + .3, y) for x, y in SQUARE]])]
FEDERAL = b"LEAID,LEA_NAME,ST,ST_LEAID,SCHOOL_YEAR\n0100001,First,AL,001,2024-2025\n0100002,Second,AL,002,2024-2025\n0200001,Other,AK,001,2024-2025"
CROSSWALK = b"geoid,nces_lea_id\n0100001,0100001\n0100002,0100002"


class TigerStagingTests(unittest.TestCase):
    def run_stage(self, *, inputs=None, edit=None, tamper_export=False):
        values = {"federal": FEDERAL, "archive": archive(ROWS), "export": export(ROWS),
                  "crosswalk": CROSSWALK, "inventory": inventory(), "count": count()}
        values.update(inputs or {})
        with tempfile.TemporaryDirectory() as folder:
            root = pathlib.Path(folder)
            paths = {key: root / key for key in values}
            for key, data in values.items():
                paths[key].write_bytes(data)
            manifest = {"jurisdiction": "AL", "kind": "unified",
                        "sourceUrl": "https://www2.census.gov/geo/tiger/TIGER2025/UNSD/" + STEM + ".zip",
                        "inventorySourceUrl": SOURCE + "10/query", "reportingYear": "2024-2025",
                        "reviewReference": "synthetic", "hashes": {key: hashlib.sha256(data).hexdigest()
                                                                   for key, data in values.items()}}
            if edit:
                manifest.update(edit)
            if tamper_export:
                paths["export"].write_bytes(export(ROWS) + b" ")
            manifest_path = root / "manifest.json"
            manifest_path.write_text(json.dumps(manifest))
            command = ["node", str(SCRIPT), str(manifest_path), *map(str, paths.values())]
            return subprocess.run(command, capture_output=True, text=True, timeout=20)

    def test_staging_binds_verified_geography_to_the_existing_crosswalk(self):
        run = self.run_stage()
        self.assertEqual(run.returncode, 0, run.stderr)
        value = json.loads(run.stdout)
        self.assertTrue(value["archiveIntegrityVerified"])
        self.assertTrue(value["conversionVerified"])
        self.assertTrue(value["sourceInventoryMatchVerified"])
        self.assertEqual(value["mappedCount"], 2)
        self.assertEqual([f["properties"]["ncesLeaId"] for f in value["staged"]["features"]],
                         ["0100001", "0100002"])
        self.assertEqual(value["inventoryEvidence"]["exportSha256"], value["inputSha256"]["export"])
        for flag in ("sourceCompletenessVerified", "sourceAuthenticityVerified", "productionAuthorized"):
            self.assertFalse(value[flag])
        self.assertFalse(value["staged"]["productionAuthorized"])

    def assert_refused(self, run):
        self.assertNotEqual(run.returncode, 0)
        self.assertEqual(run.stdout, "")
        self.assertIn("Offline boundary staging refused", run.stderr)

    def test_zip_magic_without_archive_cannot_stage(self):
        self.assert_refused(self.run_stage(inputs={"archive": b"PK\x03\x04fake"}))

    def test_matching_conversion_that_omits_a_district_cannot_stage(self):
        self.assert_refused(self.run_stage(inputs={"archive": archive(ROWS[:1]), "export": export(ROWS[:1])}))

    def test_tampered_export_or_forged_flags_cannot_stage(self):
        self.assert_refused(self.run_stage(tamper_export=True))
        self.assert_refused(self.run_stage(inputs={"count": count(1)},
                                           edit={"conversionVerified": True, "sourceCompletenessVerified": True}))

    def test_wrong_scope_and_crosswalk_are_refused(self):
        self.assert_refused(self.run_stage(edit={"inventorySourceUrl": SOURCE + "11/query"}))
        self.assert_refused(self.run_stage(inputs={"crosswalk": b"geoid,nces_lea_id\n0100001,0200001"}))


if __name__ == "__main__":
    unittest.main()
