import hashlib
import io
import json
import struct
import unittest
import zipfile
from verify_tiger_conversion import verify_conversion

STEM = "tl_2025_01_unsd"
PRJ = b'GEOGCS["GCS_North_American_1983",DATUM["D_North_American_1983",SPHEROID["GRS_1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["Degree",0.017453292519943295]]'
SQUARE = [(-86.0, 32.0), (-86.0, 32.1), (-85.9, 32.1), (-85.9, 32.0), (-86.0, 32.0)]
ISLAND = [(-85.5, 31.0), (-85.5, 31.1), (-85.4, 31.1), (-85.5, 31.0)]
DISTRICTS = [("0100001", [SQUARE]), ("0100002", [ISLAND, [(x + 0.2, y) for x, y in ISLAND]])]
FIELDS = [("STATEFP", 2), ("UNSDLEA", 5), ("GEOID", 7)]

def shapefile(districts):
    records, index, pos = b"", b"", 100
    for n, (_, rings) in enumerate(districts, 1):
        points = [p for ring in rings for p in ring]
        xs, ys = [p[0] for p in points], [p[1] for p in points]
        starts = [0]
        for ring in rings[:-1]:
            starts.append(starts[-1] + len(ring))
        body = struct.pack("<i4d2i", 5, min(xs), min(ys), max(xs), max(ys), len(rings), len(points))
        body += struct.pack("<%di" % len(starts), *starts) + b"".join(struct.pack("<2d", *p) for p in points)
        index += struct.pack(">ii", pos // 2, len(body) // 2)
        records += struct.pack(">ii", n, len(body) // 2) + body
        pos += 8 + len(body)
    def header(length):
        return struct.pack(">i20xi", 9994, length // 2) + struct.pack("<ii4d4d", 1000, 5, *([0.0] * 8))
    shx = header(100 + len(index)) + index
    return header(pos) + records, shx

def dbase(rows):
    size = 1 + sum(w for _, w in FIELDS)
    head = 32 + 32 * len(FIELDS) + 1
    out = struct.pack("<B3xIHH20x", 3, len(rows), head, size)
    for name, width in FIELDS:
        out += name.encode().ljust(11, b"\0") + b"C" + b"\0" * 4 + bytes([width, 0]) + b"\0" * 14
    out += b"\x0d"
    for row in rows:
        out += b" " + b"".join(v.encode().ljust(w) for v, (_, w) in zip(row, FIELDS))
    return out + b"\x1a"

def archive(districts=DISTRICTS, rows=None, prj=PRJ, dbf=None):
    shp, shx = shapefile(districts)
    rows = rows or [("01", g[2:], g) for g, _ in districts]
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for suffix, data in ((".shp", shp), (".shx", shx), (".dbf", dbf or dbase(rows)), (".prj", prj), (".cpg", b"UTF-8")):
            z.writestr(STEM + suffix, data)
    return buf.getvalue()

def export(districts=DISTRICTS, transform=lambda geoid, rings: rings):
    features = []
    for geoid, rings in districts:
        rings = transform(geoid, [[list(p) for p in ring] for ring in rings])
        geometry = {"type": "Polygon", "coordinates": rings} if len(rings) == 1 else \
            {"type": "MultiPolygon", "coordinates": [[ring] for ring in rings]}
        features.append({"type": "Feature", "properties": {"STATEFP": "01", "UNSDLEA": geoid[2:], "GEOID": geoid}, "geometry": geometry})
    return json.dumps({"type": "FeatureCollection", "features": features}).encode()

def verify(data, exported):
    return verify_conversion(data, hashlib.sha256(data).hexdigest(), STEM, exported)

class ConversionTests(unittest.TestCase):
    def test_matching_export(self):
        result = verify(archive(), export())
        self.assertTrue(result["conversionVerified"])
        self.assertEqual(result["featureCount"], 2)
        self.assertFalse(result["sourceCompletenessVerified"])
        self.assertFalse(result["productionAuthorized"])

    def test_reversed_rings_reordered_parts_and_rounding(self):
        def change(geoid, rings):
            rings = [[[round(x, 7) + 4e-8, y] for x, y in ring[::-1]] for ring in rings]
            return rings[::-1]
        self.assertTrue(verify(archive(), export(transform=change))["conversionVerified"])

    def test_rejects_missing_or_extra_feature(self):
        with self.assertRaises(ValueError):
            verify(archive(), export(DISTRICTS[:1]))
        with self.assertRaises(ValueError):
            verify(archive(), export(DISTRICTS + [("0100003", [SQUARE])]))

    def test_rejects_attribute_mismatch(self):
        data = json.loads(export())
        data["features"][0]["properties"]["UNSDLEA"] = "99999"
        with self.assertRaises(ValueError):
            verify(archive(), json.dumps(data).encode())

    def test_rejects_shifted_or_simplified_geometry(self):
        with self.assertRaises(ValueError):
            verify(archive(), export(transform=lambda g, r: [[[x + 1e-5, y] for x, y in ring] for ring in r]))
        with self.assertRaises(ValueError):
            verify(archive(), export(transform=lambda g, r: [ring[:2] + ring[3:] if len(ring) == 5 else ring for ring in r]))
        with self.assertRaises(ValueError):
            verify(archive(), export(transform=lambda g, r: r[:1]))

    def test_rejects_other_datum(self):
        with self.assertRaises(ValueError):
            verify(archive(prj=b'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984"]]'), export())

    def test_rejects_dbf_shapefile_mismatch(self):
        with self.assertRaises(ValueError):
            verify(archive(dbf=dbase([("01", "00001", "0100001")])), export())
        deleted = bytearray(dbase([("01", g[2:], g) for g, _ in DISTRICTS]))
        deleted[32 + 32 * len(FIELDS) + 1] = ord("*")
        with self.assertRaises(ValueError):
            verify(archive(dbf=bytes(deleted)), export())

    def test_rejects_invalid_export_json(self):
        for bad in (b"[]", b'{"type":"FeatureCollection","crs":{},"features":[]}', b"\xff"):
            with self.assertRaises(ValueError):
                verify(archive(), bad)

if __name__ == "__main__":
    unittest.main()
