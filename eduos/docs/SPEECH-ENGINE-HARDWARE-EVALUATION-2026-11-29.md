# SPEECH-02 — Local speech engine and hardware evaluation plan

**Work package:** BP-06.3 / SPEECH-02  
**Status:** Evaluation plan — no engine selected; no benchmark executed  
**Date:** 2026-11-29  
**Depends on:** SPEECH-01 architecture (merged PR #286), SPEECH-08 consent/retention design (merged PR #287)  
**Next:** SPEECH-10 language/accent accuracy and thresholds

> This document defines a reproducible, privacy-preserving evaluation. It is not authorization to record, deploy, or enable speech features. No engine, model, package, model weight, audio file, runtime service, migration, or application route is installed or selected by this work package.

## 1. Decision summary

Evaluate a small, replaceable set of local inference engines behind the district-hosted Speech Service:

1. **whisper.cpp** — primary CPU/edge candidate for the first measured comparison.
2. **faster-whisper (CTranslate2)** — primary server CPU/GPU candidate.
3. **OpenAI Whisper (PyTorch)** — reference implementation and model-quality baseline, not the assumed production runtime.
4. **Vosk** — non-Whisper streaming/low-resource comparison; evaluate only for languages and models with a documented quality case.
5. **sherpa-onnx** — optional second non-Whisper candidate if its exact model, model license, runtime license, and offline packaging can be verified before the test freeze.

These are candidates, not approved dependencies. Do not select by upstream benchmark claims alone. The evaluation must produce EduOS measurements on named hardware, using the same audio corpus, decoding settings, language labels and scoring procedure.

**No winner is declared in this document.** The current school-node profile is explicitly not proven on ARM64 hardware. EDEN feasibility therefore remains unproven until measured on a representative physical node.

## 2. Scope and hard boundaries

### In scope

- Offline batch transcription of bounded audio files for a future staff self-dictation pilot.
- CPU-first server and edge measurements; optional GPU measurements where district hardware actually exists.
- Model/runtime packaging, provenance, licenses, resource limits, no-egress behavior, restart and failure behavior.
- Word error rate (WER), character error rate (CER), latency, real-time factor, peak memory, throughput and operational stability.
- A future adapter contract that keeps EduOS independent of a specific engine.

### Explicitly out of scope

- Recording, microphone capture, browser/mobile audio UX, speech routes, schema, queues, workers or production integration.
- Student, learner, family, classroom, meeting, clinical or Health Office audio.
- EDEN production deployment or a claim of Raspberry Pi support.
- Speaker identification, speaker diarization for identity, voiceprints, emotion/personality/age/engagement inference or voice identity verification.
- Automatic attendance, grading, discipline, eligibility, placement, safety or other consequential decisions.
- Translation, live interpretation, continuous streaming capture, model training or fine-tuning.
- Sending audio, transcripts, prompts or metadata to public APIs, consumer accounts, hosted model providers or external telemetry.

A human must review and correct any future transcript before it becomes a record, caption or shared content. The engine is an untrusted draft generator only.

## 3. Candidate comparison

| Candidate | Runtime / model family | Potential fit | Main trade-offs to measure |
|---|---|---|---|
| whisper.cpp | C/C++ inference for Whisper; quantized model formats; CPU and several accelerator backends | First edge/CPU candidate; smaller runtime footprint and broad hardware paths | Quality/latency by quantization; ARM64 build; thread scaling; model memory; packaging and accelerator-specific complexity |
| faster-whisper | CTranslate2 implementation of Whisper; CPU INT8 and GPU paths | District server candidate; batching and quantization may improve throughput | Python/CTranslate2/native dependency footprint; CPU memory; concurrency; CUDA/runtime compatibility; exact wheel and model provenance |
| OpenAI Whisper | Original Python/PyTorch implementation and weights | Reference baseline and quality comparison | Heavier runtime; CPU resource cost; dependency surface; startup and model-load time |
| Vosk | Offline Kaldi-based toolkit with separate language models and streaming APIs | Low-resource/streaming comparison for a language-specific use case | Model-specific quality; language coverage varies by model; vocabulary adaptation; avoid/disable speaker-identification capabilities |
| sherpa-onnx (conditional) | ONNX Runtime-based speech toolkit with model-specific packages | Possible low-footprint CPU/edge alternative | Model/runtime/license compatibility; model availability and quality; native platform support; package provenance |

### 3.1 Licensing and supply-chain gate

Before a candidate enters the frozen benchmark:

- Record the exact repository URL, release/tag, commit SHA, package version, model name/version, model checksum and download source.
- Capture runtime, model-weight, tokenizer, vocabulary, codec and transitive dependency licenses separately. A permissive runtime license does not prove model weights or bundled assets have the same license.
- Generate an SBOM for the exact build and model bundle; scan dependencies and container layers for known vulnerabilities.
- Verify redistribution, internal hosting, modification and attribution obligations with the district's normal review process.
- Pin artifacts by immutable digest. Do not download a moving `main` or `latest` artifact at deployment time.
- Keep model files in an approved internal artifact store; record their origin and hash. Do not fetch models dynamically from a public hub at runtime.
- Reject any candidate whose provenance, license, required runtime, or model source cannot be verified.

Initial upstream references (revalidate at freeze; these are not an endorsement or a complete license audit):

- OpenAI Whisper: https://github.com/openai/whisper
- whisper.cpp: https://github.com/ggml-org/whisper.cpp
- faster-whisper: https://github.com/SYSTRAN/faster-whisper
- Vosk: https://github.com/alphacep/vosk-api
- sherpa-onnx: https://github.com/k2-fsa/sherpa-onnx

## 4. Hardware targets and constraints

### 4.1 District server profile

Use at least one representative district server, selected and documented by IT before running tests:

- x86_64 CPU model and microcode; physical cores, logical threads and NUMA topology.
- RAM capacity and available memory at test start.
- OS/kernel, container runtime, CPU governor and power profile.
- GPU model/VRAM/driver/CUDA or other accelerator runtime, if present.
- Storage medium and model-cache location.
- Existing EduOS baseline CPU/RAM consumption while idle and under representative API load.

Test CPU-only first. GPU results are a separate profile and must not be used to imply CPU or EDEN feasibility. Do not use an arbitrary cloud benchmark host as a proxy for district hardware.

### 4.2 EDEN school-node profile

The current repository's school-node compose profile documents:

- One-school node; small-box target, with Raspberry Pi 5 8 GB/NVMe as an example.
- Memory caps of approximately 640 MB across the existing services: database 384 MB, app 192 MB, edge 64 MB.
- The repository explicitly says Raspberry Pi 5 / ARM64 is not tested on real hardware; the current build/test evidence is x86_64 simulation only.

Consequences:

1. The existing 640 MB service budget is not a speech-engine budget. Do not place an inference process inside the existing app container or silently raise its memory limit.
2. A speech worker would require a separately budgeted service/container, explicit CPU/RAM/storage quotas and an operator-visible enablement decision.
3. The full school-node workload must remain healthy with speech stopped, queued or unavailable. Speech must not starve attendance, bus check-ins, SafetyOS, pick-up verification or gradebook reads.
4. Measure on actual candidate hardware. Until that occurs, label all EDEN figures as estimates or upstream results, never EduOS measurements.
5. Include a low-memory ARM64 target only if a physical device, reproducible OS image and safe test environment are available. Do not claim Raspberry Pi compatibility from multi-architecture base images alone.

### 4.3 Test profiles

| Profile | Target | Required mode | Decision supported |
|---|---|---|---|
| S1 | District x86_64 server, CPU only | Single job and bounded concurrency | District-hosted staff dictation feasibility |
| S2 | Same server with approved GPU, if available | GPU; CPU fallback separately | Optional acceleration, not a deployment requirement |
| E1 | Physical EDEN candidate (ARM64 or other actual school-node hardware) | CPU only; speech isolated from core services | Whether a separate edge worker is feasible |
| E0 | Current x86_64 EDEN simulation | Functional/resource smoke only | Integration and isolation checks, not real edge performance |

Do not invent a hardware profile when no physical device is available. Record `NOT RUN — HARDWARE UNAVAILABLE` and leave the decision open.

## 5. Corpus and privacy controls

### 5.1 Permitted corpus

- First choice: synthetic speech generated from scripted text with a locally run, approved text-to-speech system, or public-domain audio whose license and provenance are documented.
- A small, openly licensed speech corpus may be used only after confirming its license, permitted use, speaker-consent provenance and redistribution constraints.
- Use scripts designed to exercise punctuation, numerals, dates, names, homophones, classroom vocabulary and realistic pauses without using real student/staff identities.
- Build a fixed reference transcript for every test clip. Have a second reviewer verify the reference text before scoring.
- Use separate development and held-out evaluation splits. Do not tune decoding/model settings on the held-out split.

No real staff or student recordings are required or permitted for this initial comparison. Any later use of consented human audio requires a separately approved protocol, consent/retention rules, access control and legal review under SPEECH-08.

### 5.2 Synthetic corpus coverage

Create a reproducible, versioned corpus manifest with:

- At least 30 utterances per supported evaluation language for an initial smoke comparison, and a larger held-out set sized by the SPEECH-10 study.
- Short utterances (5–15 seconds), medium dictation (15–60 seconds), and longer bounded dictation (1–5 minutes).
- Clean speech, quiet-room noise, moderate background noise, different speaking rates, pauses, punctuation cues and numbers/dates.
- Scripted terminology relevant to staff notes (for example, course names, subject vocabulary and fictional names).
- Multiple synthetic voice profiles where the TTS license permits; never infer demographic or identity characteristics from voice.
- A manifest of clip ID, language, duration, sample rate, channels, corpus version, reference transcript hash, source/license and generation recipe. Keep audio and transcripts out of source control unless the corpus is explicitly approved for repository storage.

Do not claim accent coverage from a synthetic voice. Accent and demographic performance requires a separate, consented and appropriately governed study under SPEECH-10; do not use this engine bake-off to declare language readiness.

### 5.3 Corpus isolation

- Generate and score data in a disposable, access-controlled environment.
- Use no production database, production object store, school node, learner device or real EduOS credentials.
- Block outbound network at the host/container boundary during inference. Stage all packages and models before the offline run.
- No telemetry, auto-update, model-hub access, external API fallback or remote error reporting.
- Keep temporary audio and transcript data in an encrypted, restricted scratch volume; clean it after the run and record cleanup outcome.
- Logs and metrics contain only clip IDs, run IDs, timings, resource counters and bounded error categories—not audio, transcript text, file paths with personal data or secrets.

## 6. Benchmark protocol

### 6.1 Freeze the environment

For each engine/model combination, publish a run manifest containing:

- Source commit, runtime version, model artifact digest and complete dependency/SBOM references.
- Hardware profile, OS/kernel, container image digest and runtime settings.
- Model size/variant, quantization/precision, language/task mode, beam size or decoding parameters, thread count and batch size.
- Corpus version, split, clip count, total audio duration and scoring tool/version.
- CPU governor, warm/cold cache condition, number of repetitions and background load.
- Network isolation evidence and package/model provenance.

A result without this manifest is exploratory, not a release decision.

### 6.2 Run sequence

1. Verify all licenses, hashes, SBOMs and model artifacts before installation.
2. Build immutable offline images from the staged wheelhouse/packages and model bundle.
3. Run a no-audio startup test, health check, resource-limit test and network-denial test.
4. Run one clip per model to validate audio format and output schema; inspect failures.
5. Run a cold-start measurement including model load time.
6. Run the fixed corpus single-threaded/one-job baseline, then the configured CPU thread matrix.
7. Repeat each run at least three times; report median and p95, not only the fastest result.
8. Run bounded concurrency (1, 2, 4 jobs, subject to the target's CPU/RAM budget); monitor queueing, memory peaks, throughput and tail latency.
9. Repeat with warm model cache and cold process start. Do not mix these results.
10. Run a sustained soak test only after safe limits are established; monitor memory growth, crashes, file cleanup and core EduOS service health.
11. Score transcripts against reference text using one pinned normalization policy and report both WER and CER.
12. Repeat the selected configuration from a clean offline rebuild to establish reproducibility.

### 6.3 Metrics

| Metric | Definition / reporting |
|---|---|
| WER | Substitutions + deletions + insertions divided by reference words; report per language and corpus condition |
| CER | Character edit distance divided by reference characters; report per language |
| Real-time factor (RTF) | Inference wall time / audio duration; below 1.0 means faster than real time |
| End-to-end latency | Upload/dispatch excluded from engine-only timing; separately measure service queue + processing + result persistence in a later integration phase |
| Cold start | Process start plus model load to readiness; report separately |
| Peak RSS | Maximum resident memory per process and aggregate worker/container memory |
| CPU | Average and peak utilization, thread count, CPU time and throttling |
| GPU | VRAM peak, utilization and driver/runtime versions, if applicable |
| Throughput | Audio minutes processed per wall-clock minute at each concurrency level |
| Stability | Crashes, timeouts, OOM kills, corrupt outputs, retries and memory growth |
| Storage | Model bundle size, image size, temporary disk peak and cleanup |
| Offline behavior | Successful operation with outbound network blocked; no attempted external fallback |
| Isolation | No impact on EduOS database/API/edge services; speech resource limits enforced |
| Reproducibility | Variation across repeated runs and clean rebuilds |

Always publish model and engine versions beside quality and speed results. A lower RTF does not compensate for unacceptable transcription errors.

### 6.4 Scoring rules

- Use a pinned normalization script; document treatment of case, punctuation, whitespace, contractions, numbers and abbreviations.
- Publish raw WER and normalized WER separately where normalization materially changes results.
- Never remove difficult clips from the denominator without documenting the exclusion and reason.
- Report per-language, per-condition and per-clip distributions; aggregate averages alone can hide severe failures.
- Include exact-reference examples only from synthetic/public-domain clips and only when the example helps explain a measured error.
- Do not rank accents or demographic groups from synthetic audio.
- No single global accuracy threshold is set here. SPEECH-10 must define language-specific acceptance bars and review requirements.

## 7. Proposed initial model matrix

Keep the matrix intentionally small to avoid a combinatorial benchmark:

| Engine | Initial model candidates | Precision | Purpose |
|---|---|---|---|
| OpenAI Whisper | tiny/base/small; multilingual variants where needed | FP32 CPU; FP16 only on supported GPU | Reference baseline; determine quality/resource curve |
| faster-whisper | tiny/base/small; multilingual variants where needed | CPU INT8 and FP32; GPU FP16/INT8 only if available | Server CPU/GPU throughput comparison |
| whisper.cpp | tiny/base/small; multilingual variants where needed | Q5/Q8 or upstream-supported quantizations plus F16/F32 where practical | Edge/CPU memory and latency comparison |
| Vosk | One current, licensed model per selected test language | Upstream-supported model precision | Non-Whisper lightweight/streaming comparison |
| sherpa-onnx (conditional) | One current, licensed offline ASR model if fully verified | Upstream-supported quantization | Alternative CPU/edge candidate |

The matrix is not a promise that every model is appropriate for every language. The actual model list must be frozen only after artifact availability, license, hardware support and language coverage are verified. Do not compare an English-only model against a multilingual task and call the results equivalent.

## 8. Adapter contract implications

SPEECH-01 requires a replaceable engine adapter. SPEECH-02 should recommend only a minimal engine-neutral result contract:

- Input: one authorized local audio object reference plus a validated language/task configuration and hard resource limits.
- Output: draft text, optional time segments where supported, engine/model/version/digest, language detection as an untrusted claim, processing duration and bounded status/error code.
- No speaker identity, voiceprint, emotion, age, personality, engagement or demographic fields.
- No engine-specific objects exposed to EduOS clients or persisted as public API contracts.
- Engine receives only the bytes and parameters for one authorized job; no database credentials, session tokens, broad storage credentials or tenant-wide access.
- Engine has no outbound network route, shell access to the host, writable application source, Docker socket or ability to choose arbitrary output object keys.
- Treat output as untrusted. Validate size, encoding, segment offsets, language fields and schema before storing a draft.
- Human review and approval remain separate EduOS workflows; the engine can never publish or alter an official record.

The benchmark may reveal engine-specific limitations, but it must not cause EduOS to adopt an engine-specific data model.

## 9. Security, operations and deployment gates

A candidate fails regardless of speed or accuracy if any of these are not met:

- Offline inference works after installation with outbound network blocked.
- Runtime does not silently download weights, call hosted services, emit telemetry or fall back to an external provider.
- Package/model hashes, licenses, SBOM and vulnerability disposition are complete.
- Runtime is non-root, read-only except for bounded scratch/model mounts, drops unnecessary capabilities and uses no-new-privileges.
- CPU, memory, wall-clock, file-size, duration, concurrency and temporary-disk limits are enforced.
- Audio and transcripts do not appear in logs, traces, metrics, crash reports or support bundles.
- No worker has database owner privileges or RLS bypass; the engine itself has no database access.
- Cancellation, timeout, OOM and restart leave no publishable partial transcript and clean temporary files.
- Speech failure does not block or degrade core school-node workflows.
- Operators can disable the speech worker without taking down EduOS.
- Model updates are signed/verified, pinned and rollback-capable; no runtime auto-update.

No speech worker may be added to the current school-node compose profile by this evaluation PR.

## 10. Acceptance gates and decision record

SPEECH-02 is complete only when:

1. Candidate source/runtime/model artifacts are frozen with version, digest, license and SBOM evidence.
2. A privacy-approved synthetic/public-domain corpus and reference transcripts are reproducible.
3. The exact benchmark environment and scripts are documented.
4. At least one district server CPU profile is measured, or explicitly marked blocked by hardware availability.
5. EDEN hardware is measured on a physical target, or explicitly marked not run; simulation is not substituted for physical evidence.
6. Results include WER/CER, RTF, latency, peak memory, CPU/GPU, throughput, stability and offline/network-isolation evidence.
7. Results are broken down by language and test condition; no unsupported accent or demographic claim is made.
8. Supply-chain, license, security and no-egress gates pass for the proposed candidate.
9. The recommendation explains quality/resource trade-offs and names any hardware class for which the candidate is not suitable.
10. No engine is selected for production until SPEECH-10 thresholds, SPEECH-09 human review, SPEECH-08 district approvals and the SPEECH-01 security design are satisfied.

### Decision record

- **Recommended server candidate:** PENDING — benchmark not run.
- **Recommended EDEN candidate:** PENDING — physical hardware benchmark not run.
- **Approved model(s):** NONE.
- **Approved languages:** NONE.
- **District server hardware tested:** NOT RUN — exact target not supplied/available in this work package.
- **Physical EDEN hardware tested:** NOT RUN — current repository documentation says ARM64/Raspberry Pi 5 is untested.
- **No-egress verification:** NOT RUN — no candidate installed or executed.
- **Security/SBOM/license gate:** PENDING per exact frozen artifacts.
- **Approvers / role / date:**  
- **Exceptions, owner and expiry:**  

## 11. Follow-on work

- **SPEECH-10:** use the benchmark corpus and a separately governed human-audio study, where approved, to establish language/accent accuracy and minimum offer thresholds.
- **SPEECH-09:** define human correction, draft provenance, review permissions and approval UX before any transcript can become a record.
- **SPEECH-04:** staff self-dictation pilot only after district policy and operational gates are approved.
- **SPEECH-03:** EDEN offline inference only after physical hardware results and separate node resource architecture.
- **SPEECH-05/06/07:** learner accommodation, lesson captions and translation remain separate approvals and are not enabled by this evaluation.

## References

- EduOS: `eduos/docs/SPEECH-SERVICE-ARCHITECTURE-2026-11-29.md`
- EduOS: `eduos/docs/SPEECH-CONSENT-RETENTION-POLICY-2026-11-29.md`
- EduOS: `eduos/deploy/school-node/README.md`
- EduOS: `eduos/deploy/school-node/compose.yml`
- EduOS: `eduos/docs/EDEN-32.7.0.md`
- EduOS: `eduos/docs/BEST-PRACTICES-IMPLEMENTATION-ROADMAP-2026-11-29.md`
- OpenAI Whisper: https://github.com/openai/whisper
- whisper.cpp: https://github.com/ggml-org/whisper.cpp
- faster-whisper: https://github.com/SYSTRAN/faster-whisper
- Vosk: https://github.com/alphacep/vosk-api
- sherpa-onnx: https://github.com/k2-fsa/sherpa-onnx
