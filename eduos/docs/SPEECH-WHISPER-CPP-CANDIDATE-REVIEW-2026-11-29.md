# SPEECH-02 Candidate Review: whisper.cpp (2026-11-29)

## Decision

**Disposition: APPROVED FOR CONTROLLED EVALUATION ONLY. NOT SELECTED FOR PRODUCTION.**

Use upstream `ggml-org/whisper.cpp` release `v1.9.6` as the first candidate to exercise the SPEECH-02 adapter and hardware bake-off. This is an evaluation pin, not a production dependency approval, model choice, or performance conclusion.

## Exact upstream source pin

| Item | Value |
|---|---|
| Repository | https://github.com/ggml-org/whisper.cpp |
| Release tag | `v1.9.6` |
| Tag object | `00c1630c14fc8fc187aa4c5ae3975d81ac2e6517` |
| Peeled source commit | `96ec4d9823e9d0211944172da35f9f29134af990` |
| Commit verification | GitHub API reports signature `verified: true`, reason `valid` |
| Tag object verification | Tag object itself reports unsigned; verify the signed commit and independently pin the source tree |
| Release date | 2026-11-23 |
| Upstream license file | MIT, retain copyright and license text |
| Build system | CMake; C/C++ |
| Candidate deployment | CPU-only Linux first; optional acceleration evaluated separately |

Do not clone a moving branch or build from `master`. Fetch the exact commit above, record the resolved tree SHA, archive the source snapshot, and verify the commit signature in the isolated build process. Pin every submodule/dependency and generated artifact as well.

## Model candidates for the first bake-off

Use only synthetic or approved public-domain/openly licensed test audio. Keep the model and audio files outside Git and outside production/school nodes.

| Candidate | Upstream disk size | Upstream approximate memory | Purpose |
|---|---:|---:|---|
| multilingual `tiny` | 75 MiB | ~273 MB | low-resource baseline |
| multilingual `base` | 142 MiB | ~388 MB | quality/resource comparison |

These are evaluation candidates only. They are not selected for EDEN or production. The upstream approximate memory figures are not measured on EduOS hardware and do not include all process/container/runtime overhead.

The upstream model documentation lists 40-character SHA identifiers for model files. **Those are not SHA-256 digests.** Do not copy them into the benchmark runner's `model_sha256` field. After an approved offline artifact is staged, compute SHA-256 over the exact downloaded model file, record the source repository and immutable revision, and preserve the resulting digest in the run evidence.

The upstream `whisper.cpp` source is MIT-licensed. The original OpenAI Whisper source repository also declares MIT. Still perform a release-specific legal/provenance review of the exact model artifact and its source, including any conversion process, third-party notices, and redistribution terms. Do not infer that every community fine-tune or model hosted in the same repository has the same license.

## Source findings

- Upstream describes a C/C++ implementation with CPU-only inference and multiple optional accelerator backends.
- The upstream CLI currently documents 16-bit WAV input; the benchmark corpus packager emits PCM WAV and records format metadata. Confirm sample width, sample rate, channel count and any required resampling explicitly in the adapter; never silently transform audio.
- Upstream README gives approximate model memory figures: tiny ~273 MB, base ~388 MB, small ~852 MB, medium ~2.1 GB and large ~3.9 GB.
- Upstream documentation lists Raspberry Pi support, but this is not proof of compatibility, performance, or resource fit on the exact EDEN hardware. EduOS has no physical Pi 5/ARM64 qualification evidence.
- Upstream includes microphone/streaming examples and an HTTP server. They are out of scope. Do not use ambient/streaming capture, the upstream HTTP server, network downloads at runtime, speaker diarization, or speaker identification.
- The benchmark must invoke only the reviewed local library/adapter and staged local model. Network egress must be blocked by the external sandbox controls, not inferred from runner metadata.

## Adapter implementation requirements

Implement the adapter as a small, reviewed native wrapper around the pinned library API (preferred) or a carefully constrained persistent process. Avoid starting `whisper-cli` once per clip because that reloads the model and distorts throughput measurements.

The wrapper must:
1. Load exactly one model artifact at startup and report engine, model, runtime version, model SHA-256 and load duration.
2. Accept only the benchmark runner's JSONL protocol on stdin and emit protocol JSON only on stdout.
3. Accept only clip IDs from the validated manifest and local WAV paths from the runner; reject arbitrary paths and malformed requests.
4. Perform transcription synchronously, return one response per request, and expose inference duration and defensible peak-RSS measurement.
5. Never open a microphone, bind a socket, download models, spawn arbitrary commands, or emit transcript/audio content to logs.
6. Support clean shutdown and fail closed on malformed input, model mismatch, missing files or unsupported audio formats.
7. Have no access to EduOS credentials, databases, school services or production networks.
8. Run in a disposable no-egress sandbox with explicit CPU, RAM, disk, PID and wall-clock limits.

## Required bake-off matrix

Run identical corpus revisions and language/condition splits for each candidate and hardware profile. Include:
- x86_64 district CPU server, CPU-only;
- exact target EDEN hardware/ARM64 profile, only after the hardware is physically available and approved;
- cold process start, model load, warm inference, and sustained batch throughput;
- WER/CER per language and acoustic condition, with language-specific tokenization/normalization reviewed before scoring;
- real-time factor, p50/p95 latency, CPU utilization, peak RSS, disk use and concurrency;
- repeatability across at least three runs;
- crash/restart behavior, malformed request handling and no-egress validation;
- synthetic/public-domain audio only, with documented source and artifact hashes.

Do not compare a GPU-accelerated run against a CPU-only run as if they were equivalent. Record compiler, CMake options, compiler flags, CPU model, core count, RAM, kernel, container limits, backend, thread count, model quantization and every artifact digest.

## Hard gates before any production decision

- [ ] Exact source commit and all build dependencies pinned, SBOM and complete license inventory generated.
- [ ] Exact model artifact source/revision, SHA-256, license and redistribution review approved.
- [ ] Native adapter code reviewed and protocol/failure tests pass.
- [ ] Benchmark runner and scorer CI pass on the candidate branch.
- [ ] No-egress behavior independently verified by sandbox/network controls.
- [ ] Resource limits enforced externally and measurements independently collected.
- [ ] District target hardware physically tested; no inference from upstream support claims.
- [ ] Language/accent accuracy and accessibility gates met using approved evaluation corpora.
- [ ] District security, privacy, records and legal approvals complete.
- [ ] Human review, correction and approval workflow implemented before any transcript can become a record.
- [ ] District authorizes a limited staff self-dictation pilot.

## Explicit non-decisions

This review does not select `whisper.cpp` as the winning engine, select a model, authorize a pilot, authorize recording, set a retention schedule, establish a memory budget, approve a language, or permit student/classroom speech. SPEECH-01/03/04/08/09/10 gates remain in force.
