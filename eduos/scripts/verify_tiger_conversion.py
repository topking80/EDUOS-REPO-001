"""Offline check that a reviewed WGS84 GeoJSON export matches its TIGER shapefile. No network or extraction."""
import hashlib
import io
import json
import math
import struct
import zipfile
from verify_tiger_archive import verify_archive

MAX_EXPORT = 1024 * 1024 * 1024
TOLERANCE = 1e-6  # degrees (~0.1 m): accepts precision rounding, rejects a datum shift or simplification
CODE_FIELD = {"elsd": "ELSDLEA", "scsd": "SCSDLEA", "unsd": "UNSDLEA"}

def _fail(message):
    raise ValueError(message)

def _header(data, name):
    if len(data) < 100:
        _fail("Truncated " + name)
    code, = struct.unpack(">i", data[0:4])
    words, = struct.unpack(">i", data[24:28])
    version, shape = struct.unpack("<ii", data[28:36])
    if code != 9994 or words * 2 != len(data) or version != 1000 or shape != 5:
        _fail("Unexpected " + name + " header")

def _polygons(shp, shx):
    _header(shp, ".shp")
    _header(shx, ".shx")
    count = (len(shx) - 100) // 8
    if (len(shx) - 100) % 8 or count < 1:
        _fail("Unexpected .shx index")
    records, pos = [], 100
    for n in range(count):
        offset, words = struct.unpack(">ii", shx[100 + 8 * n:108 + 8 * n])
        if offset * 2 != pos or pos + 8 > len(shp):
            _fail("Shapefile index does not match records")
        number, length = struct.unpack(">ii", shp[pos:pos + 8])
        end = pos + 8 + length * 2
        if number != n + 1 or length != words or length * 2 < 44 or end > len(shp):
            _fail("Unexpected shapefile record")
        body = shp[pos + 8:end]
        shape, xmin, ymin, xmax, ymax, parts, points = struct.unpack("<i4d2i", body[:44])
        if shape != 5 or parts < 1 or points < 4 * parts or len(body) != 44 + 4 * parts + 16 * points:
            _fail("Unexpected shapefile polygon")
        starts = list(struct.unpack("<%di" % parts, body[44:44 + 4 * parts])) + [points]
        flat = struct.unpack("<%dd" % (2 * points), body[44 + 4 * parts:])
        coords = list(zip(flat[0::2], flat[1::2]))
        rings = []
        for a, b in zip(starts, starts[1:]):
            ring = coords[a:b]
            if len(ring) < 4 or ring[0] != ring[-1]:
                _fail("Unclosed or short shapefile ring")
            rings.append(ring)
        if starts[0] != 0 or any(not all(map(math.isfinite, p)) or not (xmin <= p[0] <= xmax and ymin <= p[1] <= ymax
                                                                         and -180 <= p[0] <= 180 and -90 <= p[1] <= 90) for p in coords):
            _fail("Shapefile coordinates outside bounds")
        records.append(rings)
        pos = end
    if pos != len(shp):
        _fail("Trailing shapefile bytes")
    return records

def _attributes(dbf, count, encoding):
    if len(dbf) < 33 or dbf[0] != 0x03:
        _fail("Unexpected .dbf header")
    records, head, size = struct.unpack("<IHH", dbf[4:12])
    if (records != count or head < 33 or (head - 33) % 32 or len(dbf) < head + records * size
            or dbf[head - 1] != 0x0D or dbf[head + records * size:] not in (b"", b"\x1a")):
        _fail(".dbf does not match shapefile records")
    fields, offset = {}, 1
    for at in range(32, head - 1, 32):
        name = dbf[at:at + 11].split(b"\0", 1)[0].decode("ascii")
        width = dbf[at + 16]
        if name in fields:
            _fail("Duplicate .dbf field")
        fields[name] = (offset, width)
        offset += width
    if offset != size:
        _fail("Unexpected .dbf record size")
    rows = []
    for n in range(records):
        row = dbf[head + n * size:head + (n + 1) * size]
        if row[0:1] != b" ":
            _fail("Deleted or invalid .dbf record")
        rows.append({k: row[o:o + w].decode(encoding).strip() for k, (o, w) in fields.items()})
    return rows

def _export_rings(geometry):
    kind = geometry.get("type") if isinstance(geometry, dict) else None
    polygons = [geometry.get("coordinates")] if kind == "Polygon" else geometry.get("coordinates") if kind == "MultiPolygon" else None
    if not isinstance(polygons, list):
        _fail("Expected Polygon or MultiPolygon export geometry")
    rings = []
    for polygon in polygons:
        if not isinstance(polygon, list) or not polygon:
            _fail("Invalid export polygon")
        for ring in polygon:
            if (not isinstance(ring, list) or len(ring) < 4 or any(not isinstance(p, list) or len(p) != 2
                    or not all(isinstance(c, (int, float)) and not isinstance(c, bool) and math.isfinite(c) for c in p) for p in ring)):
                _fail("Invalid export ring")
            rings.append(ring)
    return rings

def _same(a, b):
    return all(abs(p[0] - q[0]) <= TOLERANCE and abs(p[1] - q[1]) <= TOLERANCE for p, q in zip(a, b))

# shortcut: RFC 7946 output splits rings that cross the antimeridian (Aleutian districts), so those fail closed here; add split-ring matching before importing Alaska.
def _match(source, exported):
    # Every source ring must equal one unused export ring, in either orientation (RFC 7946 may reverse it).
    if len(source) != len(exported):
        _fail("Ring count differs from shapefile")
    unused = list(exported)
    for ring in source:
        for i, other in enumerate(unused):
            if len(other) == len(ring) and (_same(ring, other) or _same(ring[::-1], other)):
                del unused[i]
                break
        else:
            _fail("Export geometry differs from shapefile")

def verify_conversion(archive: bytes, expected_sha256: str, stem: str, export: bytes) -> dict:
    integrity = verify_archive(archive, expected_sha256, stem)
    if not 0 < len(export) <= MAX_EXPORT:
        _fail("Export size outside limits")
    with zipfile.ZipFile(io.BytesIO(archive)) as zipped:
        read = lambda suffix: zipped.read(stem + suffix)
        prj = read(".prj").decode("ascii").strip()
        if not prj.startswith('GEOGCS["GCS_North_American_1983",DATUM["D_North_American_1983"'):
            _fail("Shapefile is not NAD83 geographic")
        encoding = read(".cpg").decode("ascii").strip().lower().replace("utf8", "utf-8") if ".cpg" in integrity["members"] else "ascii"
        if encoding not in ("utf-8", "ascii"):
            _fail("Unsupported .dbf encoding")
        shapes = _polygons(read(".shp"), read(".shx"))
        rows = _attributes(read(".dbf"), len(shapes), encoding)
    collection = json.loads(export.decode("utf-8"))
    if not isinstance(collection, dict) or collection.get("type") != "FeatureCollection" or "crs" in collection:
        _fail("Expected WGS84 FeatureCollection")
    features = collection.get("features")
    if not isinstance(features, list):
        _fail("Expected WGS84 FeatureCollection")
    code_field = CODE_FIELD[stem[-4:]]
    by_geoid = {}
    for feature in features:
        props = feature.get("properties") if isinstance(feature, dict) else None
        geoid = props.get("GEOID") if isinstance(props, dict) else None
        if not isinstance(geoid, str) or feature.get("type") != "Feature" or geoid in by_geoid:
            _fail("Invalid or duplicate export feature")
        by_geoid[geoid] = feature
    if len(by_geoid) != len(rows):
        _fail("Export feature count differs from shapefile")
    for row, rings in zip(rows, shapes):
        feature = by_geoid.get(row.get("GEOID"))
        if feature is None:
            _fail("Shapefile feature missing from export")
        props = feature["properties"]
        if any(props.get(k) != row.get(k) for k in ("GEOID", "STATEFP", code_field)):
            _fail("Export attributes differ from shapefile")
        _match(rings, _export_rings(feature.get("geometry")))
    return {**integrity, "exportSha256": hashlib.sha256(export).hexdigest(), "featureCount": len(rows),
            "toleranceDegrees": TOLERANCE, "conversionVerified": True,
            "sourceCompletenessVerified": False, "sourceAuthenticityVerified": False, "productionAuthorized": False}
