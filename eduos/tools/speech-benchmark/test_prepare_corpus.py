import importlib.util
import tempfile
import unittest
import wave
from argparse import Namespace
from pathlib import Path

MODULE_PATH = Path(__file__).with_name("prepare_corpus.py")
SPEC = importlib.util.spec_from_file_location("speech_prepare_corpus", MODULE_PATH)
prepare = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(prepare)


class PrepareCorpusTests(unittest.TestCase):
    def make_wav(self, path: Path, frames: int = 16000, rate: int = 16000):
        with wave.open(str(path), "wb") as audio:
            audio.setnchannels(1)
            audio.setsampwidth(2)
            audio.setframerate(rate)
            audio.writeframes(b"\\x00\\x00" * frames)

    def args(self, root: Path):
        return Namespace(
            audio_dir=root / "audio",
            transcript_dir=root / "transcripts",
            corpus_id="synthetic-en-test",
            corpus_version="1.0.0",
            language="en",
            condition="clean",
            split="smoke",
            source_license="Synthetic; generated locally under approved TTS",
            source_id_prefix="tts-recipe-sha256:abc123",
            output=root / "out" / "manifest.json",
        )

    def test_builds_manifest_from_local_wav_and_text(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            args = self.args(root)
            args.audio_dir.mkdir()
            args.transcript_dir.mkdir()
            self.make_wav(args.audio_dir / "clip-001.wav", frames=32000)
            (args.transcript_dir / "clip-001.txt").write_text(
                "Review the fictional science lesson.", encoding="utf-8"
            )
            manifest = prepare.build_manifest(args)
            clip = manifest["clips"][0]
            self.assertEqual(clip["duration_seconds"], 2.0)
            self.assertEqual(clip["sample_rate_hz"], 16000)
            self.assertEqual(clip["channels"], 1)
            self.assertEqual(len(clip["audio_sha256"]), 64)
            self.assertEqual(len(clip["reference_text_sha256"]), 64)
            self.assertEqual(clip["split"], "smoke")
            self.assertEqual(clip["reference_text"], "Review the fictional science lesson.")

    def test_rejects_audio_transcript_mismatch(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            args = self.args(root)
            args.audio_dir.mkdir()
            args.transcript_dir.mkdir()
            self.make_wav(args.audio_dir / "clip-001.wav")
            with self.assertRaisesRegex(ValueError, "basename mismatch"):
                prepare.build_manifest(args)

    def test_rejects_empty_reference(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            args = self.args(root)
            args.audio_dir.mkdir()
            args.transcript_dir.mkdir()
            self.make_wav(args.audio_dir / "clip-001.wav")
            (args.transcript_dir / "clip-001.txt").write_text("  ", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "empty"):
                prepare.build_manifest(args)


if __name__ == "__main__":
    unittest.main()
