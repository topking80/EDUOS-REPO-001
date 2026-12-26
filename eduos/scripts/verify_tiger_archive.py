"""Offline TIGER ZIP integrity gate. No extraction or network access."""
import hashlib
import io
import re
import zipfile

MAX_ARCHIVE = 256 * 1024 * 1024
MAX_EXPANDED = 1024 * 1024 * 1024
REQUIRED = {".shp", ".shx", ".dbf", ".prj"}
OPTIONAL = {".cpg", ".shp.xml", ".xml"}

def verify_archive(data: bytes, expected_sha256: str, stem: str) -> dict:
    if not re.fullmatch(r"tl_2025_[0-9]{2}_(elsd|scsd|unsd)", stem):
        raise ValueError("Invalid TIGER layer stem")
    if not 0 < len(data) <= MAX_ARCHIVE:
        raise ValueError("Archive size outside limits")
    digest = hashlib.sha256(data).hexdigest()
    if digest != expected_sha256:
        raise ValueError("Archive SHA-256 mismatch")
    members = {}
    total = 0
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        if not 4 <= len(entries) <= 7:
            raise ValueError("Unexpected member count")
        for entry in entries:
            name = entry.filename
            suffix = name[len(stem):] if name.startswith(stem) else ""
            mode = (entry.external_attr >> 16) & 0o170000
            if (suffix not in REQUIRED | OPTIONAL or suffix in members
                    or entry.orig_filename != name or entry.is_dir()
                    or mode not in (0, 0o100000) or entry.flag_bits & 1
                    or entry.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)):
                raise ValueError("Unexpected or unsafe archive member")
            total += entry.file_size
            if entry.file_size <= 0 or total > MAX_EXPANDED:
                raise ValueError("Expanded archive size outside limits")
            members[suffix] = entry
        if not REQUIRED <= members.keys():
            raise ValueError("Missing shapefile components")
        evidence = {}
        for suffix, entry in sorted(members.items()):
            member_hash = hashlib.sha256()
            actual = 0
            with archive.open(entry) as stream:
                while chunk := stream.read(1024 * 1024):
                    actual += len(chunk)
                    if actual > entry.file_size:
                        raise ValueError("Member size mismatch")
                    member_hash.update(chunk)
            if actual != entry.file_size:
                raise ValueError("Member size mismatch")
            evidence[suffix] = {"bytes": actual, "sha256": member_hash.hexdigest()}
    return {"archiveSha256": digest, "layer": stem, "members": evidence,
            "archiveIntegrityVerified": True, "conversionVerified": False,
            "sourceAuthenticityVerified": False, "productionAuthorized": False}
