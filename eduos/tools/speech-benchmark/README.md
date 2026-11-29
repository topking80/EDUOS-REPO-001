# SPEECH-02 benchmark scorer

This is a dependency-free, offline scoring utility for the SPEECH-02 engine bake-off.
It scores hypotheses produced by a separately staged local engine. It does **not**
record audio, invoke an engine, download models, or make network requests.

## Safety boundary

- Use only a corpus approved under the SPEECH-02 plan: synthetic or appropriately
  licensed public-domain/openly licensed audio.
- Do not use student, staff, family, classroom, clinical, or production recordings.
- Keep audio, reference transcripts, hypotheses, and scratch files in a restricted,
  encrypted test workspace. Do not commit corpus/audio/transcript files to Git.
- Run inference with outbound network blocked at the host/container boundary.
  The `no_egress_verified` metadata field is an operator attestation, not an
  automated network test or proof.
- This scorer writes aggregate metrics only. It does not write transcript text
  into its report. Protect and delete input files according to the approved test
  protocol after the run.
- Do not run this against a production database, school node, or learner device.

## Requirements

Python 3.11+; standard library only.

## Corpus manifest

Create a UTF-8 JSON file with this shape:

```json
{
  "schema_version": 1,
  "corpus_id": "synthetic-en-us-v1",
  "clips": [
    {
      "clip_id": "clip-0001",
      "language": "en",
      "condition": "clean",
      "duration_seconds": 12.4,
      "reference_text": "Please review the science lesson plan.",
      "source_license": "Synthetic; generated locally",
      "source_id": "tts-recipe-sha256:..."
    }
  ]
}
```

The manifest must contain a unique clip ID, language, condition, positive audio
duration, reference text, source license, and source/generation identifier for
each clip. Do not include names, personal data, or real participant identifiers.

Validate it before a run:

```sh
python3 eduos/tools/speech-benchmark/score.py validate \
  --manifest /restricted/benchmark/manifest.json
```


## Prepare a local corpus manifest

`prepare_corpus.py` packages already-staged, approved PCM WAV files and their
UTF-8 reference transcripts into a deterministic manifest. It does **not** generate
speech, record audio, download TTS models, or make network requests.

Use matching basenames in separate directories (for example,
`audio/clip-0001.wav` and `transcripts/clip-0001.txt`). Keep both directories
outside Git in the restricted benchmark workspace. Generate the WAV files only
with an approved, locally staged TTS system or use audio with documented rights
and provenance.

```sh
python3 eduos/tools/speech-benchmark/prepare_corpus.py \\
  --audio-dir /restricted/benchmark/audio \\
  --transcript-dir /restricted/benchmark/transcripts \\
  --corpus-id synthetic-en-v1 \\
  --corpus-version 1.0.0 \\
  --language en \\
  --condition clean \\
  --split smoke \\
  --source-license "Synthetic; generated locally under approved TTS" \\
  --source-id-prefix "tts-recipe-sha256:RECIPE_DIGEST" \\
  --output /restricted/benchmark/manifest.json
```

The packager reads WAV headers to record actual duration, sample rate, channels,
and sample width; computes SHA-256 digests for each audio file and reference
transcript; and rejects missing/mismatched pairs, empty references, compressed
WAV, invalid dimensions, and symlinked inputs. It does not validate that the
license or source identifier is truthful, review transcript correctness, detect
personal information, or certify that the TTS engine is safe. Those remain
operator/reviewer gates. Use separate invocations or independently prepared
input directories for each language and acoustic condition.

## Engine output

The engine adapter/operator exports one UTF-8 JSON object per line (JSONL):

```json
{"clip_id":"clip-0001","hypothesis_text":"Please review the science lesson plan.","inference_seconds":2.1,"peak_rss_bytes":734003200}
```

- Every manifest clip must have exactly one hypothesis row.
- `inference_seconds` is engine inference wall time for that clip, excluding
  upload/dispatch. Cold model-load time is outside this scorer and must be captured in the companion run evidence.
- `peak_rss_bytes` is optional; when supplied, it must be a non-negative number.
- Keep JSONL files in restricted scratch storage; they contain transcript text.

## Run metadata

Provide a UTF-8 JSON object with the immutable run identity and environment:

```json
{
  "run_id": "district-cpu-whispercpp-small-q5-run-01",
  "engine": "whisper.cpp",
  "model": "small-q5",
  "runtime_version": "PINNED_VERSION",
  "model_sha256": "64-character-artifact-digest",
  "hardware_profile": "district-server-cpu-01",
  "os": "OS_AND_KERNEL",
  "corpus_id": "synthetic-en-us-v1",
  "no_egress_verified": true
}
```

The metadata is supplied by the operator. This tool validates required fields and
matches the corpus ID; it does not verify artifact hashes, hardware identity,
licenses, SBOMs, network isolation, or operator attestations. Attach those
evidence artifacts to the benchmark decision packet separately.

## Score

```sh
python3 eduos/tools/speech-benchmark/score.py score \
  --manifest /restricted/benchmark/manifest.json \
  --hypotheses /restricted/benchmark/hypotheses.jsonl \
  --metadata /restricted/benchmark/run.json \
  --output /restricted/benchmark/aggregate-report.json
```

The report contains overall and per-language/per-condition WER, CER, RTF,
inference-time percentiles, and maximum supplied per-clip peak RSS. It does not
include reference or hypothesis text.

### Metric definitions and limitations

- WER uses whitespace-delimited tokens after Unicode NFKC, case-folding,
  punctuation-to-space replacement, and whitespace collapse.
- CER uses Unicode code points excluding whitespace after the same normalization.
- RTF is inference seconds divided by source audio seconds; below 1.0 is faster
  than real time.
- Percentiles use nearest-rank calculation. The report includes p50 and p95.
- This baseline tokenizer is not appropriate for every writing system. WER must
  not be used for language acceptance until a language-specific tokenization and
  normalization policy is approved. CER remains a complementary metric, not a
  substitute for human review.
- Synthetic voices do not establish accent, dialect, demographic, or real-world
  speaker performance. Do not make those claims from this tool's output.
- The scorer does not measure cold start, service queue latency, CPU utilization,
  GPU/VRAM, throughput under concurrency, stability/soak, storage cleanup, or
  impact on core EduOS services. Collect these separately as specified in the
  SPEECH-02 evaluation plan.

## Validation status

This tool is an initial reproducible scoring component, not an engine benchmark.
No engine/model is installed or selected, no corpus is bundled, and no hardware
benchmark or no-egress test is claimed by this change. Results remain pending
until operators run the protocol on named target hardware and attach evidence.
