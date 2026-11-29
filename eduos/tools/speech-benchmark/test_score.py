import importlib.util
import json
import unittest
from pathlib import Path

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
