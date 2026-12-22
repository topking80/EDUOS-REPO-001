"""Offline conversion using an operator-installed, reviewed GDAL executable."""
import hashlib
import json
import math
import pathlib
import re
import subprocess
import tempfile
import zipfile
import io
from verify_tiger_archive import verify_archive
from verify_tiger_conversion import verify_conversion

def validate_export(data, stem):
    obj = json.loads(data)
    state, kind = stem.split("_")[2:]
    field = {"elsd": "ELSDLEA", "scsd": "SCSDLEA", "unsd": "UNSDLEA"}[kind]
    if obj.get("type") != "FeatureCollection" or "crs" in obj or not obj.get("features"):
        raise ValueError("Expected nonempty RFC 7946 feature collection")
    seen = set()
    for feature in obj["features"]:
        p = feature["properties"]
        geoid = p.get("GEOID")
        if (feature.get("type") != "Feature" or not isinstance(geoid, str)
                or not re.fullmatch(state + r"[0-9]{5}", geoid)
                or p.get("STATEFP") != state or p.get(field) != geoid[2:] or geoid in seen):
            raise ValueError("Invalid geographic identity")
        seen.add(geoid)
        g = feature["geometry"]
        if g["type"] not in ("Polygon", "MultiPolygon"):
            raise ValueError("Expected polygon geography")
        polygons = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
        if not polygons:
            raise ValueError("Empty geometry")
        for polygon in polygons:
            if not polygon:
                raise ValueError("Empty polygon")
            for ring in polygon:
                if len(ring) < 4 or ring[0] != ring[-1]:
                    raise ValueError("Invalid ring")
                for point in ring:
                    if (len(point) != 2 or any(type(v) not in (int, float) or not math.isfinite(v) for v in point)
                            or not -180 <= point[0] <= 180 or not -90 <= point[1] <= 90):
                        raise ValueError("Invalid WGS84 coordinate")
    return len(seen)

def convert_archive(data, expected_sha256, stem, *, executable):
    evidence = verify_archive(data, expected_sha256, stem)
    exe = pathlib.Path(executable)
    if not exe.is_absolute() or not exe.is_file():
        raise ValueError("Explicit trusted GDAL executable required")
    with tempfile.TemporaryDirectory() as temp:
        root = pathlib.Path(temp)
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for suffix in evidence["members"]:
                if suffix not in {".shp", ".shx", ".dbf", ".prj", ".cpg"}:
                    continue
                name = stem + suffix
                with archive.open(name) as src, (root / name).open("xb") as dst:
                    while chunk := src.read(1024 * 1024):
                        dst.write(chunk)
        version = subprocess.run([str(exe), "--version"], check=True, capture_output=True, text=True, timeout=15).stdout.strip()
        output = root / "converted.geojson"
        subprocess.run([str(exe), "-f", "GeoJSON", "-t_srs", "EPSG:4326", "-dim", "XY",
                        "-lco", "RFC7946=YES", str(output), str(root / (stem + ".shp"))],
                       check=True, timeout=300, cwd=root)
        if output.stat().st_size > 1024 * 1024 * 1024:
            raise ValueError("Converted output exceeds limit")
        converted = output.read_bytes()
        count = validate_export(converted, stem)
    # Compare the output with the shapefile itself, not only its own shape.
    evidence = verify_conversion(data, expected_sha256, stem, converted)
    return converted, {**evidence, "converterVersion": version,
                       "exportSha256": hashlib.sha256(converted).hexdigest(),
                       "featureCount": count, "conversionExecuted": True,
                       "sourceCompletenessVerified": False}
