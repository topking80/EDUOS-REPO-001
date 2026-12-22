"""DIR-06F5F3: compare an archive/export with retained ACS2025 TIGERweb inventory.

Use a separately collected feature query (GEOID,STATE; no geometry) and count
query for the same state and layer. The caller must retain the exact requests
and obtain the hashes independently of the files being checked. Neither a
matching inventory nor a hash alone proves source authenticity or authorizes
publication. No network, extraction or database access.
"""
import argparse
import hashlib
import json
import re
from pathlib import Path
from verify_tiger_archive import MAX_ARCHIVE
from verify_tiger_conversion import MAX_EXPORT, CODE_FIELD, verify_conversion

MAX_INVENTORY = 16 * 1024 * 1024
SOURCE = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/School/MapServer/"
LAYERS = {"unsd": 10, "scsd": 11, "elsd": 12}


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON member")
        result[key] = value
    return result


def _response(data, expected_hash):
    if not 0 < len(data) <= MAX_INVENTORY or hashlib.sha256(data).hexdigest() != expected_hash:
        raise ValueError("Inventory response size or SHA-256 mismatch")
    value = json.loads(data, object_pairs_hook=_unique_object)
    if (not isinstance(value, dict) or "error" in value
            or value.get("exceededTransferLimit", False) is not False):
        raise ValueError("Incomplete or failed inventory query")
    return value


def _geoids(rows, state, *, inventory, kind):
    if not isinstance(rows, list) or not rows:
        raise ValueError("Expected nonempty geography inventory")
    seen = set()
    for row in rows:
        props = row.get("attributes" if inventory else "properties") if isinstance(row, dict) else None
        geoid = props.get("GEOID") if isinstance(props, dict) else None
        if (not isinstance(geoid, str) or re.fullmatch(state + r"[0-9]{5}", geoid) is None
                or props.get("STATE" if inventory else "STATEFP") != state
                or (not inventory and props.get(CODE_FIELD[kind]) != geoid[2:])
                or geoid in seen):
            raise ValueError("Invalid, duplicate or out-of-state GEOID")
        seen.add(geoid)
    return seen


def verify_source_inventory(archive, archive_sha256, stem, export, *,
                            inventory, inventory_sha256, count, count_sha256, source_url):
    if not re.fullmatch(r"tl_2025_[0-9]{2}_(elsd|scsd|unsd)", stem):
        raise ValueError("Invalid TIGER layer stem")
    _, _, state, kind = stem.split("_")
    if source_url != SOURCE + str(LAYERS[kind]) + "/query":
        raise ValueError("Expected matching ACS2025 school district layer")
    features = _response(inventory, inventory_sha256)
    counts = _response(count, count_sha256)
    expected = _geoids(features.get("features"), state, inventory=True, kind=kind)
    if type(counts.get("count")) is not int or counts["count"] != len(expected):
        raise ValueError("Independent count does not match inventory")
    # Re-run conversion proof from original bytes; do not trust a supplied success flag.
    evidence = verify_conversion(archive, archive_sha256, stem, export)
    actual = _geoids(json.loads(export, object_pairs_hook=_unique_object)["features"],
                     state, inventory=False, kind=kind)
    if actual != expected:
        missing, extra = sorted(expected - actual), sorted(actual - expected)
        raise ValueError(f"Inventory mismatch: {len(missing)} missing ({', '.join(missing[:10])}); "
                         f"{len(extra)} unexpected ({', '.join(extra[:10])})")
    return {**evidence, "inventorySourceUrl": source_url,
            "inventorySha256": inventory_sha256, "inventoryCountSha256": count_sha256,
            "inventoryFeatureCount": len(expected), "sourceInventoryMatchVerified": True,
            "sourceCompletenessVerified": False, "sourceAuthenticityVerified": False,
            "productionAuthorized": False}


def _read(path, limit):
    with Path(path).open("rb") as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError("Input size outside limits")
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stem")
    parser.add_argument("archive")
    parser.add_argument("export")
    parser.add_argument("inventory")
    parser.add_argument("count")
    parser.add_argument("--archive-sha256", required=True)
    parser.add_argument("--inventory-sha256", required=True)
    parser.add_argument("--count-sha256", required=True)
    parser.add_argument("--source-url", required=True)
    args = parser.parse_args()
    try:
        result = verify_source_inventory(
            _read(args.archive, MAX_ARCHIVE), args.archive_sha256, args.stem,
            _read(args.export, MAX_EXPORT), inventory=_read(args.inventory, MAX_INVENTORY),
            inventory_sha256=args.inventory_sha256, count=_read(args.count, MAX_INVENTORY),
            count_sha256=args.count_sha256, source_url=args.source_url)
    except (ValueError, OSError) as error:
        parser.exit(1, f"Verification failed: {error}\n")
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    main()
