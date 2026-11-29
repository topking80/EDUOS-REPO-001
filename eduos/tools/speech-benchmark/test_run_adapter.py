import hashlib
import importlib.util
import json
import sys
import tempfile
import unittest
from argparse import Namespace
from pathlib import Path

MODULE_PATH = Path(__file__).with_name("run_adapter.py")
SPEC = importlib.util.spec_from_file_location("speech_run_adapter", MODULE_PATH)
runner = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runner)


FAKE_ADAPTER = """import json
import sys
print(json.dumps({
    "type": "ready", "engine": "fixture-engine", "model": "fixture-model",
    "runtime_version": "1.0", "model_sha256": "a" * 64,
    "model_load_seconds": 0.25
}), flush=True)
for line in sys.stdin:
    request = json.loads(line)
    if request.get("type") == "shutdown":
        break
    print(json.dumps({
        "type": "result", "clip_id": request["clip_id"],
        "hypothesis_text": "fixture transcript",
        "inference_seconds": 0.5, "peak_rss_bytes": 123456
    }), flush=True)
"""


class AdapterRunnerTests(unittest.TestCase):
    def test_persistent_adapter_run_writes_scorer_inputs_and_evidence(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            audio_dir = root / "audio"
            audio_dir.mkdir()
            audio = audio_dir / "clip-001.wav"
            audio.write_bytes(b"fixture-wav-bytes")
            digest = hashlib.sha256(audio.read_bytes()).hexdigest()
            manifest = root / "manifest.json"
            manifest.write_text(json.dumps({
                "schema_version": 1, "corpus_id": "synthetic-fixture-v1",
                "clips": [{
                    "clip_id": "clip-001", "language": "en", "condition": "clean",
                    "duration_seconds": 2.0, "audio_sha256": digest
                }]
            }), encoding="utf-8")
            adapter = root / "fake_adapter.py"
            adapter.write_text(FAKE_ADAPTER, encoding="utf-8")
            output = root / "run"
            args = Namespace(
                manifest=manifest, audio_dir=audio_dir, adapter=Path(sys.executable),
                adapter_arg=[str(adapter)], output_dir=output, run_id="fixture-run",
                hardware_profile="test-host", timeout_seconds=5,
                startup_timeout_seconds=5, shutdown_timeout_seconds=5,
                no_egress_attested=False
            )
            self.assertEqual(runner.run(args), 0)
            hypotheses = [json.loads(line) for line in
                          (output / "hypotheses.jsonl").read_text(encoding="utf-8").splitlines()]
            metadata = json.loads((output / "run-metadata.json").read_text(encoding="utf-8"))
            evidence = json.loads((output / "run-evidence.json").read_text(encoding="utf-8"))
            self.assertEqual(hypotheses[0]["clip_id"], "clip-001")
            self.assertEqual(hypotheses[0]["hypothesis_text"], "fixture transcript")
            self.assertEqual(metadata["model_sha256"], "a" * 64)
            self.assertFalse(metadata["no_egress_verified"])
            self.assertEqual(evidence["clips_completed"], 1)
            self.assertEqual(evidence["adapter_reported_model_load_seconds"], 0.25)
            self.assertIn("does not enforce", evidence["network_isolation_note"])

    def test_rejects_audio_hash_mismatch_before_launch(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            audio_dir = root / "audio"
            audio_dir.mkdir()
            (audio_dir / "clip-001.wav").write_bytes(b"not-matching")
            manifest = root / "manifest.json"
            manifest.write_text(json.dumps({
                "schema_version": 1, "corpus_id": "c",
                "clips": [{
                    "clip_id": "clip-001", "language": "en",
                    "audio_sha256": "0" * 64
                }]
            }), encoding="utf-8")
            args = Namespace(
                manifest=manifest, audio_dir=audio_dir, adapter=Path(sys.executable),
                adapter_arg=[], output_dir=root / "run", run_id="r",
                hardware_profile="h", timeout_seconds=5,
                startup_timeout_seconds=5, shutdown_timeout_seconds=5,
                no_egress_attested=False
            )
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                runner.run(args)


if __name__ == "__main__":
    unittest.main()
