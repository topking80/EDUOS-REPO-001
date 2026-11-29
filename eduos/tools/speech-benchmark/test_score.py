import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from argparse import Namespace

MODULE_PATH = Path(__file__).with_name("score.py")
SPEC = importlib.util.spec_from_file_location("speech_score", MODULE_PATH)
score = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(score)


class ScorerTests(unittest.TestCase):
    def test_normalization(self):
        self.assertEqual(score.normalize("  Café—PLAN! "), "café plan")

    def test_word_and_character_errors(self):
        we, wt, ce, ct = score.error_counts("red blue", "red green")
        self.assertEqual((we, wt), (1, 2))
        self.assertEqual((ce, ct), (4, 7))

    def test_empty_hypothesis_is_scored_as_deletions(self):
        we, wt, ce, ct = score.error_counts("one two", "")
        self.assertEqual((we, wt), (2, 2))
        self.assertEqual((ce, ct), (6, 6))

    def test_edit_distance_empty_sequences(self):
        self.assertEqual(score.edit_distance([], []), 0)
        self.assertEqual(score.edit_distance(["a"], []), 1)

    def test_nearest_rank_percentile(self):
        self.assertEqual(score.percentile([4, 1, 3, 2], 0.50), 2)
        self.assertEqual(score.percentile([4, 1, 3, 2], 0.95), 4)
        self.assertIsNone(score.percentile([], 0.95))

    def test_manifest_rejects_duplicate_clip_ids(self):
        manifest = {
            "schema_version": 1,
            "corpus_id": "test",
            "clips": [
                {"clip_id": "x", "language": "en", "condition": "clean",
                 "duration_seconds": 1, "reference_text": "hello",
                 "source_license": "synthetic", "source_id": "recipe-1"},
                {"clip_id": "x", "language": "en", "condition": "clean",
                 "duration_seconds": 1, "reference_text": "hello",
                 "source_license": "synthetic", "source_id": "recipe-1"},
            ],
        }
        with self.assertRaisesRegex(ValueError, "duplicate clip_id"):
            score.validate_manifest(manifest)

    def test_metadata_digest_requires_sha256_hex(self):
        self.assertEqual(score.require_sha256("a" * 64, "test"), "a" * 64)
        self.assertEqual(score.require_sha256("A" * 64, "test"), "A" * 64)
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            score.require_sha256("not-a-digest", "test")

    def test_peak_rss_requires_integer_bytes(self):
        self.assertEqual(score.require_nonnegative_integer({"rss": 1024}, "rss", "test"), 1024)
        for invalid in (True, 1.5, -1, "1024"):
            with self.subTest(invalid=invalid):
                with self.assertRaises(ValueError):
                    score.require_nonnegative_integer({"rss": invalid}, "rss", "test")


    def test_score_writes_aggregate_only_report_and_filters_metadata(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest_path = root / "manifest.json"
            hypotheses_path = root / "hypotheses.jsonl"
            metadata_path = root / "metadata.json"
            output_path = root / "report.json"
            manifest_path.write_text(json.dumps({
                "schema_version": 1, "corpus_id": "synthetic-test",
                "clips": [{
                    "clip_id": "clip-1", "language": "en", "condition": "clean",
                    "duration_seconds": 10, "reference_text": "hello world",
                    "source_license": "synthetic", "source_id": "recipe-1"
                }]
            }), encoding="utf-8")
            hypotheses_path.write_text(json.dumps({
                "clip_id": "clip-1", "hypothesis_text": "hello world",
                "inference_seconds": 2, "peak_rss_bytes": 4096
            }) + "\\n", encoding="utf-8")
            metadata_path.write_text(json.dumps({
                "run_id": "test-run", "engine": "test", "model": "test-model",
                "runtime_version": "1.0", "model_sha256": "a" * 64,
                "hardware_profile": "test-host", "os": "test-os",
                "corpus_id": "synthetic-test", "no_egress_verified": False,
                "untrusted_extra": "must-not-appear"
            }), encoding="utf-8")
            args = Namespace(manifest=manifest_path, hypotheses=hypotheses_path,
                             metadata=metadata_path, output=output_path)
            self.assertEqual(score.score(args), 0)
            report_text = output_path.read_text(encoding="utf-8")
            report = json.loads(report_text)
            self.assertNotIn("must-not-appear", report_text)
            self.assertNotIn("hello world", report_text)
            self.assertEqual(report["overall"]["wer"], 0)
            self.assertEqual(report["overall"]["rtf_median"], 0.2)
            self.assertEqual(report["overall"]["peak_rss_bytes_max"], 4096)
            self.assertEqual(report["evaluation"]["no_egress_status"], "NOT_VERIFIED")

    def test_score_rejects_missing_hypothesis_rows(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = root / "manifest.json"
            hypotheses = root / "hypotheses.jsonl"
            metadata = root / "metadata.json"
            manifest.write_text(json.dumps({
                "schema_version": 1, "corpus_id": "c",
                "clips": [{
                    "clip_id": "clip-1", "language": "en", "condition": "clean",
                    "duration_seconds": 1, "reference_text": "hello",
                    "source_license": "synthetic", "source_id": "recipe"
                }]
            }), encoding="utf-8")
            hypotheses.write_text("", encoding="utf-8")
            metadata.write_text(json.dumps({
                "run_id": "r", "engine": "e", "model": "m", "runtime_version": "v",
                "model_sha256": "b" * 64, "hardware_profile": "h", "os": "o",
                "corpus_id": "c", "no_egress_verified": False
            }), encoding="utf-8")
            args = Namespace(manifest=manifest, hypotheses=hypotheses,
                             metadata=metadata, output=root / "report.json")
            with self.assertRaisesRegex(ValueError, "missing hypotheses"):
                score.score(args)

    def test_report_summary_does_not_include_transcript_text(self):
        rows = [{
            "reference_text": "secret reference",
            "hypothesis_text": "secret hypothesis",
            "duration_seconds": 10.0,
            "inference_seconds": 2.0,
        }]
        report = score.summarize(rows)
        serialized = json.dumps(report)
        self.assertNotIn("secret", serialized)
        self.assertEqual(report["wer"], 0.5)
        self.assertEqual(report["rtf_median"], 0.2)


if __name__ == "__main__":
    unittest.main()
