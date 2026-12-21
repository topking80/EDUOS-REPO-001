import copy
import json
import unittest
from convert_tiger_archive import validate_export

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

if __name__ == "__main__":
    unittest.main()
