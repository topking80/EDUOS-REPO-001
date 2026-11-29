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


## Candidate engine review

The first controlled evaluation candidate is pinned in [the whisper.cpp candidate review](../../docs/SPEECH-WHISPER-CPP-CANDIDATE-REVIEW-2026-11-29.md). This is an evaluation-only pin; no engine or model has been selected for production.

## Native whisper.cpp adapter

A first native C++ adapter implementation is provided under
\`whisper_adapter/\`. It links directly to the pinned upstream C API, loads one
model for the life of the process, computes the model SHA-256 locally, and
speaks the benchmark runner's JSONL protocol. It is intentionally CPU-only for
the first comparable baseline.

Build it only after staging and verifying the exact upstream source checkout
from commit
\`96ec4d9823e9d0211944172da35f9f29134af990\` (release v1.9.6), with its
pinned submodules and complete dependency inventory:

\`\`\`sh
cmake -S eduos/tools/speech-benchmark/whisper_adapter \\
  -B build/speech-whisper-adapter \\
  -DWHISPER_CPP_SOURCE_DIR=/restricted/src/whisper.cpp \\
  -DWHISPER_BUILD_IS_DEV=OFF
cmake --build build/speech-whisper-adapter --parallel 2
\`\`\`

Stage a verified PCM16 mono 16 kHz model/audio corpus in the restricted
benchmark workspace. Then invoke the generic runner:

\`\`\`sh
python3 eduos/tools/speech-benchmark/run_adapter.py \\
  --manifest /restricted/benchmark/manifest.json \\
  --audio-dir /restricted/benchmark/audio \\
  --adapter /restricted/build/eduos-whisper-adapter \\
  --adapter-arg /restricted/models/ggml-base.bin \\
  --adapter-arg base-multilingual \\
  --adapter-arg /restricted/benchmark/audio \\
  --output-dir /restricted/benchmark/whisper-base-run-001 \\
  --run-id whisper-base-cpu-run-001 \\
  --hardware-profile district-cpu-host-01
\`\`\`

The native adapter rejects unsupported WAV formats and paths outside the
approved corpus root. It accepts only PCM16, mono, 16 kHz WAV; no resampling,
microphone capture, translation, diarization, HTTP server or network access is
implemented. It reports process peak RSS from the operating system; this is a
high-water mark for the adapter process, not an isolated per-clip measurement.
The runner and adapter do not enforce sandbox/network/resource limits. Apply
those controls externally before execution.

CI checks that this adapter compiles against the pinned upstream source. That
build is not an audio accuracy benchmark, does not validate the model license,
and does not qualify district or EDEN hardware. The actual target-hardware
benchmark remains outstanding.

## Persistent engine adapter runner

`run_adapter.py` runs one locally installed adapter process for a complete
corpus, so model initialization is measured once rather than once per clip. The
adapter uses a newline-delimited JSON protocol over stdin/stdout and must flush
each response. Adapter stderr is discarded by the runner to avoid accidental
transcript logging.

### Adapter protocol v1

1. Runner starts the adapter executable directly (no shell) and waits for one
   `ready` JSON object:
   ```json
   {
     "type": "ready",
     "engine": "engine-name",
     "model": "model-name",
     "runtime_version": "pinned-runtime-version",
     "model_sha256": "64-character-model-artifact-digest",
     "model_load_seconds": 1.23
   }
   ```
2. For each manifest clip, runner sends one `transcribe` object containing
   the clip ID, absolute local WAV path, language and condition.
3. Adapter returns one `result` object with the same clip ID, draft
   `hypothesis_text`, `inference_seconds`, and optional integer
   `peak_rss_bytes`.
4. Runner sends `shutdown` after the final clip. Adapter exits with status 0.

The runner verifies each audio file against the manifest SHA-256 before starting
the adapter, rejects path-like clip IDs and duplicate IDs, applies startup and
per-response timeouts, caps each protocol line at 4 MiB, and writes the
`hypotheses.jsonl` and `run-metadata.json` files expected by the scorer.
It also writes `run-evidence.json` with adapter startup/model-load and aggregate
timing. The adapter is responsible for truthful per-clip inference and RSS
measurements.

Example (replace the executable and args with a reviewed local adapter wrapper):

```sh
python3 eduos/tools/speech-benchmark/run_adapter.py \\
  --manifest /restricted/benchmark/manifest.json \\
  --audio-dir /restricted/benchmark/audio \\
  --adapter /restricted/approved/bin/eduos-speech-adapter \\
  --output-dir /restricted/benchmark/run-001 \\
  --run-id district-cpu-engine-model-run-001 \\
  --hardware-profile district-server-cpu-01 \\
  --startup-timeout-seconds 600 \\
  --timeout-seconds 300
```

Then score the generated run:

```sh
python3 eduos/tools/speech-benchmark/score.py score \\
  --manifest /restricted/benchmark/manifest.json \\
  --hypotheses /restricted/benchmark/run-001/hypotheses.jsonl \\
  --metadata /restricted/benchmark/run-001/run-metadata.json \\
  --output /restricted/benchmark/run-001/aggregate-report.json
```

**Important isolation limitation:** this runner does not create a sandbox,
block network access, enforce CPU/RAM/disk quotas, independently measure RSS,
or verify operator attestations. Run it only inside the separately approved
disposable no-egress environment with OS/container resource limits already
applied. The optional `--no-egress-attested` switch records an operator
attestation only; it is not a network test. Never use production credentials.

## Validation status

This tool is an initial reproducible scoring component, not an engine benchmark.
No engine/model is installed or selected, no corpus is bundled, and no hardware
benchmark or no-egress test is claimed by this change. Results remain pending
until operators run the protocol on named target hardware and attach evidence.
