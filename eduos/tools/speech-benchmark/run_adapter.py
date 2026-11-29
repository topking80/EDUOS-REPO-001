#!/usr/bin/env python3
"""Run a local, persistent SPEECH-02 JSONL engine adapter against a WAV corpus.

This runner never invokes a shell or provides network isolation. Run it only
inside the separately approved, no-egress benchmark sandbox.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import platform
import re
import selectors
import subprocess
import sys
import time
from pathlib import Path
from typing import Any


CLIP_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
MAX_LINE_BYTES = 4 * 1024 * 1024


def read_json(path: Path) -> dict[str, Any]:
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise ValueError(f"{path}: expected a JSON object")
    return value


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


class JsonLineProcess:
    def __init__(self, process: subprocess.Popen[bytes], timeout: float):
        self.process = process
        self.timeout = timeout
        self.selector = selectors.DefaultSelector()
        if process.stdout is None:
            raise RuntimeError("adapter stdout pipe unavailable")
        self.selector.register(process.stdout, selectors.EVENT_READ)
        self.buffer = bytearray()

    def read_message(self, timeout: float | None = None) -> dict[str, Any]:
        deadline = time.monotonic() + (self.timeout if timeout is None else timeout)
        while True:
            newline = self.buffer.find(b"\n")
            if newline >= 0:
                raw = bytes(self.buffer[:newline])
                del self.buffer[:newline + 1]
                if len(raw) > MAX_LINE_BYTES:
                    raise ValueError("adapter protocol line exceeds 4 MiB")
                try:
                    value = json.loads(raw.decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                    raise ValueError(f"adapter emitted invalid JSONL: {exc}") from exc
                if not isinstance(value, dict):
                    raise ValueError("adapter protocol message must be a JSON object")
                return value
            if len(self.buffer) > MAX_LINE_BYTES:
                raise ValueError("adapter protocol line exceeds 4 MiB")
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("timed out waiting for adapter response")
            ready = self.selector.select(remaining)
            if not ready:
                raise TimeoutError("timed out waiting for adapter response")
            assert self.process.stdout is not None
            chunk = os.read(self.process.stdout.fileno(), 65536)
            if not chunk:
                code = self.process.poll()
                raise RuntimeError(f"adapter closed stdout unexpectedly (exit={code})")
            self.buffer.extend(chunk)

    def send(self, message: dict[str, Any]) -> None:
        if self.process.stdin is None:
            raise RuntimeError("adapter stdin pipe unavailable")
        encoded = (json.dumps(message, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
        self.process.stdin.write(encoded)
        self.process.stdin.flush()

    def close(self) -> None:
        self.selector.close()


def nonnegative_number(value: Any, field: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"adapter {field} must be a number")
    result = float(value)
    if not math.isfinite(result) or result < 0:
        raise ValueError(f"adapter {field} must be finite and >= 0")
    return result


def validate_ready(message: dict[str, Any]) -> dict[str, Any]:
    if message.get("type") != "ready":
        raise ValueError("first adapter message must have type=ready")
    required = ("engine", "model", "runtime_version", "model_sha256")
    ready = {}
    for field in required:
        value = message.get(field)
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"adapter ready message requires non-empty {field}")
        ready[field] = value
    if not re.fullmatch(r"[0-9a-fA-F]{64}", ready["model_sha256"]):
        raise ValueError("adapter model_sha256 must be a 64-character hexadecimal digest")
    ready["model_load_seconds"] = nonnegative_number(message.get("model_load_seconds"), "model_load_seconds")
    return ready


def run(args: argparse.Namespace) -> int:
    manifest = read_json(args.manifest)
    if manifest.get("schema_version") != 1:
        raise ValueError("manifest schema_version must be 1")
    corpus_id = manifest.get("corpus_id")
    clips = manifest.get("clips")
    if not isinstance(corpus_id, str) or not corpus_id.strip():
        raise ValueError("manifest corpus_id must be a non-empty string")
    if not isinstance(clips, list) or not clips:
        raise ValueError("manifest clips must be a non-empty array")

    audio_dir = args.audio_dir.resolve(strict=True)
    if not audio_dir.is_dir():
        raise ValueError("--audio-dir must be a directory")
    seen: set[str] = set()
    normalized_clips = []
    for index, clip in enumerate(clips):
        if not isinstance(clip, dict):
            raise ValueError(f"manifest clips[{index}] must be an object")
        clip_id = clip.get("clip_id")
        if not isinstance(clip_id, str) or not CLIP_ID.fullmatch(clip_id) or clip_id in seen:
            raise ValueError(f"manifest clips[{index}] has invalid or duplicate clip_id")
        seen.add(clip_id)
        language = clip.get("language")
        if not isinstance(language, str) or not language.strip():
            raise ValueError(f"manifest clips[{index}] language is required")
        audio_path = audio_dir / f"{clip_id}.wav"
        if audio_path.is_symlink() or not audio_path.is_file():
            raise ValueError(f"{clip_id}: expected a regular, non-symlink WAV file")
        expected_hash = clip.get("audio_sha256")
        if not isinstance(expected_hash, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", expected_hash):
            raise ValueError(f"{clip_id}: manifest audio_sha256 is required")
        if sha256_file(audio_path) != expected_hash.lower():
            raise ValueError(f"{clip_id}: WAV SHA-256 does not match manifest")
        normalized_clips.append((clip, audio_path))

    if args.output_dir.exists() and any(args.output_dir.iterdir()):
        raise ValueError("--output-dir must be empty or not yet exist")
    args.output_dir.mkdir(parents=True, exist_ok=True)
    hypotheses_path = args.output_dir / "hypotheses.jsonl"
    metadata_path = args.output_dir / "run-metadata.json"
    evidence_path = args.output_dir / "run-evidence.json"

    # Do not inherit arbitrary credentials or cloud configuration into the engine.
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"),
           "HOME": str(args.output_dir.resolve()),
           "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
    command = [str(args.adapter.resolve(strict=True)), *args.adapter_arg]
    if not Path(command[0]).is_file():
        raise ValueError("--adapter must be an existing executable file")

    started = time.monotonic()
    process = subprocess.Popen(
        command, cwd=str(audio_dir), env=env, stdin=subprocess.PIPE,
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, shell=False,
        close_fds=True, bufsize=0,
    )
    protocol = JsonLineProcess(process, args.timeout_seconds)
    hypotheses = []
    try:
        ready = validate_ready(protocol.read_message(args.startup_timeout_seconds))
        ready_at = time.monotonic()
        startup_seconds = ready_at - started
        for clip, audio_path in normalized_clips:
            clip_id = clip["clip_id"]
            request_started = time.monotonic()
            protocol.send({
                "type": "transcribe",
                "clip_id": clip_id,
                "audio_path": str(audio_path.resolve()),
                "language": clip["language"],
                "condition": clip.get("condition", "unspecified"),
            })
            response = protocol.read_message()
            wall_seconds = time.monotonic() - request_started
            if response.get("type") != "result" or response.get("clip_id") != clip_id:
                raise ValueError(f"{clip_id}: adapter response type/clip_id mismatch")
            text = response.get("hypothesis_text")
            if not isinstance(text, str):
                raise ValueError(f"{clip_id}: adapter hypothesis_text must be a string")
            inference_seconds = nonnegative_number(response.get("inference_seconds"), "inference_seconds")
            rss = response.get("peak_rss_bytes")
            if rss is not None and (isinstance(rss, bool) or not isinstance(rss, int) or rss < 0):
                raise ValueError(f"{clip_id}: peak_rss_bytes must be a non-negative integer")
            hypotheses.append({
                "clip_id": clip_id,
                "hypothesis_text": text,
                "inference_seconds": inference_seconds,
                **({"peak_rss_bytes": rss} if rss is not None else {}),
            })
            # Keep only aggregate timing in evidence; no transcript text.
            if wall_seconds > args.timeout_seconds:
                raise TimeoutError(f"{clip_id}: request exceeded timeout")
        protocol.send({"type": "shutdown"})
        process.stdin.close()
        try:
            exit_code = process.wait(timeout=args.shutdown_timeout_seconds)
        except subprocess.TimeoutExpired:
            process.terminate()
            try:
                exit_code = process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                process.kill()
                exit_code = process.wait()
            raise TimeoutError("adapter did not shut down cleanly")
        if exit_code != 0:
            raise RuntimeError(f"adapter exited with status {exit_code}")
    except Exception:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
        raise
    finally:
        protocol.close()

    with hypotheses_path.open("x", encoding="utf-8") as handle:
        for row in hypotheses:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")
    metadata = {
        "run_id": args.run_id,
        "engine": ready["engine"],
        "model": ready["model"],
        "runtime_version": ready["runtime_version"],
        "model_sha256": ready["model_sha256"],
        "hardware_profile": args.hardware_profile,
        "os": f"{platform.system()} {platform.release()} {platform.machine()}",
        "corpus_id": corpus_id,
        "no_egress_verified": args.no_egress_attested,
    }
    metadata_path.write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    evidence = {
        "schema_version": 1,
        "run_id": args.run_id,
        "adapter_startup_seconds": round(startup_seconds, 6),
        "adapter_reported_model_load_seconds": ready["model_load_seconds"],
        "clips_completed": len(hypotheses),
        "total_audio_seconds": round(sum(float(clip["duration_seconds"]) for clip, _ in normalized_clips), 6),
        "total_adapter_inference_seconds": round(sum(row["inference_seconds"] for row in hypotheses), 6),
        "adapter_protocol": "speech-benchmark-jsonl-v1",
        "resource_measurement_note": "peak RSS is adapter-reported per clip; runner does not independently measure or enforce process/container resource limits",
        "network_isolation_note": "no_egress_verified is an operator attestation; this runner does not enforce or verify network isolation",
    }
    evidence_path.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
    print(f"Completed {len(hypotheses)} clips. Score with score.py using {args.output_dir}.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--audio-dir", type=Path, required=True)
    parser.add_argument("--adapter", type=Path, required=True)
    parser.add_argument("--adapter-arg", action="append", default=[])
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--hardware-profile", required=True)
    parser.add_argument("--timeout-seconds", type=float, default=300)
    parser.add_argument("--startup-timeout-seconds", type=float, default=600)
    parser.add_argument("--shutdown-timeout-seconds", type=float, default=15)
    parser.add_argument("--no-egress-attested", action="store_true")
    args = parser.parse_args()
    for name in ("run_id", "hardware_profile"):
        if not getattr(args, name).strip():
            parser.error(f"--{name.replace('_', '-')} must not be empty")
    for name in ("timeout_seconds", "startup_timeout_seconds", "shutdown_timeout_seconds"):
        value = getattr(args, name)
        if not math.isfinite(value) or value <= 0:
            parser.error(f"--{name.replace('_', '-')} must be > 0")
    try:
        return run(args)
    except (OSError, ValueError, RuntimeError, TimeoutError, json.JSONDecodeError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
