import copy
import hashlib
import json
import shutil
import unittest
from convert_tiger_archive import convert_archive, validate_export
from test_verify_tiger_conversion import STEM as SYNTHETIC, archive

STEM = "tl_2025_01_unsd"
FEATURE = {"type": "Feature", "properties": {"GEOID": "0100001", "STATEFP": "01", "UNSDLEA": "00001"},
           "geometry": {"type": "Polygon", "coordinates": [[[0,0],[1,0],[1,1],[0,0]]]}}

def validate(features):
    return validate_export(json.dumps({"type": "FeatureCollection", "features": features}), STEM)

class ConversionTests(unittest.TestCase):
    def test_valid(self):
        self.assertEqual(validate([FEATURE]), 1)

    def test_duplicate(self):
        with self.assertRaises(ValueError):
            validate([FEATURE, FEATURE])

    def test_wrong_state(self):
        feature = copy.deepcopy(FEATURE)
        feature["properties"]["STATEFP"] = "02"
        with self.assertRaises(ValueError):
            validate([feature])

    def test_invalid_coordinate(self):
        feature = copy.deepcopy(FEATURE)
        feature["geometry"]["coordinates"][0][1][0] = 181
        with self.assertRaises(ValueError):
            validate([feature])

    def test_open_ring(self):
        feature = copy.deepcopy(FEATURE)
        feature["geometry"]["coordinates"][0][-1] = [2,2]
        with self.assertRaises(ValueError):
            validate([feature])

    def test_empty(self):
        with self.assertRaises(ValueError):
            validate([])

    @unittest.skipUnless(shutil.which("ogr2ogr"), "GDAL not installed")
    def test_gdal_output_matches_shapefile(self):
        data = archive()
        converted, evidence = convert_archive(data, hashlib.sha256(data).hexdigest(), SYNTHETIC,
                                              executable=shutil.which("ogr2ogr"))
        self.assertTrue(evidence["conversionVerified"])
        self.assertEqual(evidence["featureCount"], 2)
        self.assertEqual(evidence["exportSha256"], hashlib.sha256(converted).hexdigest())
        self.assertFalse(evidence["productionAuthorized"])

if __name__ == "__main__":
    unittest.main()
