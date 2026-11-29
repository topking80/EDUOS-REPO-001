#!/usr/bin/env python3
"""Dependency-free scorer for the EduOS SPEECH-02 offline benchmark.

This tool scores already-produced hypotheses. It does not record audio, invoke
an ASR engine, download models, or perform network operations.
"""
from __future__ import annotations

import argparse
import json
import math
import re
import statistics
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path
from typing import Any


def read_json(path: Path) -> dict[str, Any]:
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise ValueError(f"{path}: expected a JSON object")
    return value


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for line_no, raw in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not raw.strip():
            continue
        try:
            value = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ValueError(f"{path}:{line_no}: invalid JSON: {exc}") from exc
        if not isinstance(value, dict):
            raise ValueError(f"{path}:{line_no}: expected a JSON object")
        rows.append(value)
    return rows


def require_string(obj: dict[str, Any], key: str, where: str) -> str:
    value = obj.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{where}: {key} must be a non-empty string")
    return value


def require_number(obj: dict[str, Any], key: str, where: str) -> float:
    value = obj.get(key)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{where}: {key} must be a number")
    value = float(value)
    if not math.isfinite(value) or value < 0:
        raise ValueError(f"{where}: {key} must be finite and >= 0")
    return value


def require_sha256(value: str, where: str) -> str:
    if not re.fullmatch(r"[0-9a-fA-F]{64}", value):
        raise ValueError(f"{where}: model_sha256 must be a 64-character hexadecimal SHA-256 digest")
    return value


def require_nonnegative_integer(obj: dict[str, Any], key: str, where: str) -> int:
    value = obj.get(key)
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ValueError(f"{where}: {key} must be a non-negative integer")
    return value


def validate_manifest(manifest: dict[str, Any]) -> dict[str, dict[str, Any]]:
    if manifest.get("schema_version") != 1:
        raise ValueError("manifest schema_version must be 1")
    require_string(manifest, "corpus_id", "manifest")
    clips = manifest.get("clips")
    if not isinstance(clips, list) or not clips:
        raise ValueError("manifest clips must be a non-empty array")
    indexed: dict[str, dict[str, Any]] = {}
    for index, clip in enumerate(clips):
        where = f"manifest clips[{index}]"
        if not isinstance(clip, dict):
            raise ValueError(f"{where}: expected an object")
        clip_id = require_string(clip, "clip_id", where)
        if clip_id in indexed:
            raise ValueError(f"{where}: duplicate clip_id {clip_id!r}")
        require_string(clip, "language", where)
        require_string(clip, "condition", where)
        require_string(clip, "reference_text", where)
        require_string(clip, "source_license", where)
        require_string(clip, "source_id", where)
        require_number(clip, "duration_seconds", where)
        if clip["duration_seconds"] <= 0:
            raise ValueError(f"{where}: duration_seconds must be > 0")
        indexed[clip_id] = clip
    return indexed


def normalize(text: str) -> str:
    text = unicodedata.normalize("NFKC", text).casefold()
    chars = []
    for char in text:
        category = unicodedata.category(char)
        chars.append(" " if category.startswith("P") else char)
    return re.sub(r"\s+", " ", "".join(chars)).strip()


def edit_distance(left: list[str], right: list[str]) -> int:
    # O(min(n,m)) memory; works for both word and character sequences.
    if len(left) < len(right):
        left, right = right, left
    previous = list(range(len(right) + 1))
    for i, a in enumerate(left, 1):
        current = [i]
        for j, b in enumerate(right, 1):
            current.append(min(
                current[-1] + 1,
                previous[j] + 1,
                previous[j - 1] + (a != b),
            ))
        previous = current
    return previous[-1]


def error_counts(reference: str, hypothesis: str) -> tuple[int, int, int, int]:
    ref_norm = normalize(reference)
    hyp_norm = normalize(hypothesis)
    ref_words = ref_norm.split() if ref_norm else []
    hyp_words = hyp_norm.split() if hyp_norm else []
    ref_chars = [c for c in ref_norm if not c.isspace()]
    hyp_chars = [c for c in hyp_norm if not c.isspace()]
    return (
        edit_distance(ref_words, hyp_words),
        len(ref_words),
        edit_distance(ref_chars, hyp_chars),
        len(ref_chars),
    )


def percentile(values: list[float], p: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    # Nearest-rank percentile, deterministic for small sample sizes.
    return ordered[max(0, math.ceil(p * len(ordered)) - 1)]


def summarize(rows: list[dict[str, Any]]) -> dict[str, Any]:
    word_errors = word_total = char_errors = char_total = 0
    durations: list[float] = []
    inference: list[float] = []
    rtfs: list[float] = []
    rss: list[float] = []
    for row in rows:
        we, wt, ce, ct = error_counts(row["reference_text"], row["hypothesis_text"])
        word_errors += we
        word_total += wt
        char_errors += ce
        char_total += ct
        durations.append(row["duration_seconds"])
        inference.append(row["inference_seconds"])
        rtfs.append(row["inference_seconds"] / row["duration_seconds"])
        if row.get("peak_rss_bytes") is not None:
            rss.append(float(row["peak_rss_bytes"]))
    return {
        "clips": len(rows),
        "reference_words": word_total,
        "word_errors": word_errors,
        "wer": (word_errors / word_total) if word_total else None,
        "reference_characters": char_total,
        "character_errors": char_errors,
        "cer": (char_errors / char_total) if char_total else None,
        "audio_seconds": round(sum(durations), 6),
        "inference_seconds_total": round(sum(inference), 6),
        "rtf_median": statistics.median(rtfs) if rtfs else None,
        "rtf_p95": percentile(rtfs, 0.95),
        "inference_seconds_p50": percentile(inference, 0.50),
        "inference_seconds_p95": percentile(inference, 0.95),
        "peak_rss_bytes_max": max(rss) if rss else None,
    }


def score(args: argparse.Namespace) -> int:
    manifest = read_json(args.manifest)
    clips = validate_manifest(manifest)
    metadata = read_json(args.metadata)
    required_meta = (
        "run_id", "engine", "model", "runtime_version", "model_sha256",
        "hardware_profile", "os", "corpus_id",
    )
    for key in required_meta:
        require_string(metadata, key, "metadata")
    require_sha256(metadata["model_sha256"], "metadata")
    if metadata["corpus_id"] != manifest["corpus_id"]:
        raise ValueError("metadata corpus_id does not match manifest")
    if not isinstance(metadata.get("no_egress_verified"), bool):
        raise ValueError("metadata no_egress_verified must be boolean")
    # Only emit the documented run fields; ignore arbitrary operator-supplied
    # metadata keys so transcript or personal data cannot leak into reports.
    metadata = {key: metadata[key] for key in (*required_meta, "no_egress_verified")}

    hypotheses = read_jsonl(args.hypotheses)
    by_id: dict[str, dict[str, Any]] = {}
    for index, hypothesis in enumerate(hypotheses):
        where = f"hypotheses line {index + 1}"
        if not isinstance(hypothesis, dict):
            raise ValueError(f"{where}: expected an object")
        clip_id = require_string(hypothesis, "clip_id", where)
        if clip_id in by_id:
            raise ValueError(f"{where}: duplicate clip_id {clip_id!r}")
        if clip_id not in clips:
            raise ValueError(f"{where}: clip_id {clip_id!r} not in manifest")
        text = hypothesis.get("hypothesis_text")
        if not isinstance(text, str):
            raise ValueError(f"{where}: hypothesis_text must be a string")
        inference_seconds = require_number(hypothesis, "inference_seconds", where)
        row = dict(clips[clip_id])
        row["hypothesis_text"] = text
        row["inference_seconds"] = inference_seconds
        if hypothesis.get("peak_rss_bytes") is not None:
            rss = require_nonnegative_integer(hypothesis, "peak_rss_bytes", where)
            row["peak_rss_bytes"] = rss
        by_id[clip_id] = row

    missing = sorted(set(clips) - set(by_id))
    if missing:
        raise ValueError(f"missing hypotheses for {len(missing)} manifest clips")
    rows = list(by_id.values())
    groups: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        groups[(row["language"], row["condition"])].append(row)

    report = {
        "report_schema_version": 1,
        "run_metadata": metadata,
        "evaluation": {
            "normalization": "Unicode NFKC + casefold; Unicode punctuation replaced with spaces; whitespace collapsed",
            "wer_tokenization": "whitespace-delimited words (not a language-specific tokenizer)",
            "cer_tokenization": "Unicode code points excluding whitespace after normalization",
            "warning": "WER is not directly comparable across scripts/languages without an approved language-specific tokenization policy. Synthetic voices do not establish accent or demographic accuracy.",
            "no_egress_status": "ATTESTED_BY_OPERATOR" if metadata["no_egress_verified"] else "NOT_VERIFIED",
        },
        "overall": summarize(rows),
        "by_language_condition": [
            {"language": language, "condition": condition, **summarize(group)}
            for (language, condition), group in sorted(groups.items())
        ],
    }
    output = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(output, encoding="utf-8")
    print(f"Wrote aggregate report: {args.output}")
    print(f"Clips scored: {len(rows)}; no-egress: {report['evaluation']['no_egress_status']}")
    return 0


def validate(args: argparse.Namespace) -> int:
    manifest = read_json(args.manifest)
    clips = validate_manifest(manifest)
    print(f"Valid manifest: {manifest['corpus_id']} ({len(clips)} clips)")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    validate_parser = commands.add_parser("validate", help="validate a corpus manifest")
    validate_parser.add_argument("--manifest", type=Path, required=True)
    validate_parser.set_defaults(func=validate)
    score_parser = commands.add_parser("score", help="score engine hypotheses and write aggregate metrics")
    score_parser.add_argument("--manifest", type=Path, required=True)
    score_parser.add_argument("--hypotheses", type=Path, required=True)
    score_parser.add_argument("--metadata", type=Path, required=True)
    score_parser.add_argument("--output", type=Path, required=True)
    score_parser.set_defaults(func=score)
    args = parser.parse_args()
    try:
        return args.func(args)
    except (OSError, json.JSONDecodeError, ValueError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
