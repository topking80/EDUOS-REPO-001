"""Acquire pinned public NCES archives; inspect CSV headers without extracting files."""
import csv
import hashlib
import io
import json
import pathlib
import subprocess
import sys
import zipfile

BASE = "https://nces.ed.gov/ccd/Data/zip/"
FILES = {
    "districts": "ccd_lea_029_2425_w_1a_073025.zip",
    "schools": "ccd_sch_029_2425_w_1a_073025.zip",
    "membership": "ccd_lea_052_2425_l_1a_073025.zip",
    "staff": "ccd_lea_059_2425_l_1a_073025.zip",
}
LIMIT = 256 * 1024 * 1024
EXPANDED_LIMIT = 1024 * 1024 * 1024
JURISDICTIONS = set("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR VI GU AS MP".split())


def inspect(path):
    with path.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    result = {"sha256": digest, "bytes": path.stat().st_size, "members": []}
    with zipfile.ZipFile(path) as archive:
        infos = archive.infolist()
        if len(infos) > 100 or sum(i.file_size for i in infos) > EXPANDED_LIMIT:
            raise ValueError("Archive expansion limit exceeded")
        names = set()
        for info in infos:
            name = pathlib.PurePosixPath(info.filename)
            if name.is_absolute() or ".." in name.parts or "\\" in info.filename or info.filename in names or info.flag_bits & 1:
                raise ValueError("Unsafe or duplicate archive member")
            names.add(info.filename)
            item = {"name": info.filename, "bytes": info.file_size}
            if name.suffix.lower() == ".csv" and not info.is_dir():
                with archive.open(info) as raw:
                    with io.TextIOWrapper(raw, encoding="utf-8-sig", errors="strict", newline="") as stream:
                        reader = csv.reader(stream, strict=True)
                        header = next(reader, [])
                        if not header or len(set(header)) != len(header):
                            raise ValueError("Missing or duplicate CSV headers")
                        item["columns"] = header
                        count = 0
                        coverage = {}
                        index = header.index("ST") if "ST" in header else None
                        for row in reader:
                            if not row:
                                continue
                            if len(row) != len(header):
                                raise ValueError("Inconsistent CSV row width")
                            count += 1
                            if index is not None:
                                code = row[index].strip()
                                if code not in JURISDICTIONS:
                                    code = "other_or_unknown"
                                coverage[code] = coverage.get(code, 0) + 1
                        item["rows"] = count
                        if index is not None:
                            item["jurisdiction_row_counts"] = coverage
                            item["missing_jurisdictions"] = sorted(JURISDICTIONS - coverage.keys())
            result["members"].append(item)
        if not any("columns" in item for item in result["members"]):
            raise ValueError("No CSV members")
    return result


def main(output):
    output.mkdir(exist_ok=False)
    report = {"reporting_year": "2024-2025", "release": "1a", "production_ready": False, "datasets": {}}
    for key, filename in FILES.items():
        item = {"url": BASE + filename}
        report["datasets"][key] = item
        path = output / filename
        try:
            subprocess.run(["curl", "--fail", "--silent", "--show-error", "--proto", "=https",
                            "--connect-timeout", "20", "--max-time", "180",
                            "--max-filesize", str(LIMIT), "--output", str(path), item["url"]],
                           check=True, timeout=200)
            if path.stat().st_size > LIMIT:
                raise ValueError("Download exceeds byte limit")
            item.update(inspect(path))
            item["status"] = "inspected"
        except (OSError, ValueError, UnicodeError, csv.Error, zipfile.BadZipFile, subprocess.SubprocessError) as exc:
            item.update(status="failed", error=str(exc))
        finally:
            path.unlink(missing_ok=True)
        (output / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return 0 if all(x["status"] == "inspected" for x in report["datasets"].values()) else 1


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: inspect-nces-archives.py NEW_OUTPUT_DIRECTORY")
    raise SystemExit(main(pathlib.Path(sys.argv[1])))
