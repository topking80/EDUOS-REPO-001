#!/usr/bin/env python3
"""Build a reproducible SPEECH-02 manifest from locally staged WAV/text pairs.

This packages already-approved audio; it does not synthesize, record, or fetch audio.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
import wave
from pathlib import Path
from typing import Any


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_reference(path: Path) -> str:
    text = path.read_text(encoding="utf-8").strip()
    if not text:
        raise ValueError(f"{path.name}: reference transcript is empty")
    return text


def inspect_wav(path: Path) -> dict[str, Any]:
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"{path.name}: audio must be a regular, non-symlink file")
    try:
        with wave.open(str(path), "rb") as audio:
            channels = audio.getnchannels()
            sample_rate = audio.getframerate()
            frames = audio.getnframes()
            sample_width = audio.getsampwidth()
            compression = audio.getcomptype()
    except (wave.Error, EOFError) as exc:
        raise ValueError(f"{path.name}: expected a readable PCM WAV file: {exc}") from exc
    if compression != "NONE":
        raise ValueError(f"{path.name}: compressed WAV is not supported")
    if channels < 1 or sample_rate < 1 or frames < 1 or sample_width < 1:
        raise ValueError(f"{path.name}: invalid WAV audio dimensions")
    duration = frames / sample_rate
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError(f"{path.name}: invalid audio duration")
    return {
        "duration_seconds": round(duration, 6),
        "sample_rate_hz": sample_rate,
        "channels": channels,
        "sample_width_bytes": sample_width,
        "audio_sha256": sha256_file(path),
    }


def build_manifest(args: argparse.Namespace) -> dict[str, Any]:
    audio_dir = args.audio_dir.resolve(strict=True)
    transcript_dir = args.transcript_dir.resolve(strict=True)
    if not audio_dir.is_dir() or not transcript_dir.is_dir():
        raise ValueError("audio and transcript inputs must be directories")
    audio_files = sorted(audio_dir.glob("*.wav"), key=lambda item: item.name)
    if not audio_files:
        raise ValueError("audio directory contains no .wav files")
    if any(item.is_symlink() for item in audio_files):
        raise ValueError("audio directory must not contain symlinked WAV files")

    expected = {item.stem for item in audio_files}
    transcript_files = sorted(transcript_dir.glob("*.txt"), key=lambda item: item.name)
    actual = {item.stem for item in transcript_files}
    if expected != actual:
        missing = sorted(expected - actual)
        extra = sorted(actual - expected)
        raise ValueError(f"audio/transcript basename mismatch; missing={missing}, extra={extra}")

    clips = []
    for audio_path in audio_files:
        transcript_path = transcript_dir / f"{audio_path.stem}.txt"
        if transcript_path.is_symlink() or not transcript_path.is_file():
            raise ValueError(f"{transcript_path.name}: transcript must be a regular, non-symlink file")
        clip_id = audio_path.stem
        text = read_reference(transcript_path)
        audio_info = inspect_wav(audio_path)
        clips.append({
            "clip_id": clip_id,
            "language": args.language,
            "condition": args.condition,
            "split": args.split,
            "reference_text": text,
            "reference_text_sha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
            "source_license": args.source_license,
            "source_id": f"{args.source_id_prefix}:{clip_id}",
            **audio_info,
        })
    return {
        "schema_version": 1,
        "corpus_id": args.corpus_id,
        "corpus_version": args.corpus_version,
        "clips": clips,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--audio-dir", type=Path, required=True)
    parser.add_argument("--transcript-dir", type=Path, required=True)
    parser.add_argument("--corpus-id", required=True)
    parser.add_argument("--corpus-version", required=True)
    parser.add_argument("--language", required=True)
    parser.add_argument("--condition", required=True)
    parser.add_argument("--split", choices=("development", "held-out", "smoke"), required=True)
    parser.add_argument("--source-license", required=True)
    parser.add_argument("--source-id-prefix", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    for key in ("corpus_id", "corpus_version", "language", "condition", "source_license", "source_id_prefix"):
        if not getattr(args, key).strip():
            parser.error(f"--{key.replace('_', '-')} must not be empty")
    try:
        manifest = build_manifest(args)
        output = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(output, encoding="utf-8")
        print(f"Wrote manifest for {len(manifest['clips'])} WAV clips: {args.output}")
        print("Audio and reference text remain in the supplied local directories.")
        return 0
    except (OSError, ValueError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
