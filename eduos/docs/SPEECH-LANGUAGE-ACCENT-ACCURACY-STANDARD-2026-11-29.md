# SPEECH-10 — Language, accent and transcription-accuracy standard

**Work package:** BP-06.3 / SPEECH-10  
**Status:** Proposed evaluation and release gate — no language approved  
**Date:** 2026-11-29  
**Depends on:** SPEECH-01 architecture (PR #286), SPEECH-08 consent/retention policy (PR #287), SPEECH-02 engine/hardware evaluation plan (PR #288), SPEECH-03 EDEN offline readiness architecture (PR #289)  
**Coordinates with:** SPEECH-09 human review/correction workflow

> This document defines how EduOS evaluates language and accent performance before enabling speech capabilities. It is not a declaration that any language, accent, engine, model or hardware profile has passed. No real participant audio may be collected under this document alone. SPEECH-08 approvals and a separately approved human-audio study protocol are prerequisites.

## 1. Decision summary

Language readiness is a measured, versioned release decision—not a model marketing claim or a single aggregate accuracy score.

This standard establishes:
- A common evaluation method for every proposed language and model version.
- Separate reporting for clean speech, realistic operating conditions, scripted vocabulary, numerals and critical named entities.
- Provisional minimum accuracy thresholds for a narrowly scoped staff self-dictation pilot.
- A distinct, consent-governed protocol for accent and speaker-cohort evaluation.
- A no-go rule when evidence is missing, underpowered, stale or below threshold.
- Mandatory human review before any transcript becomes a record, caption or shared content.
- Requalification whenever the model, runtime, decoding configuration, language pack, preprocessing or target hardware materially changes.

**No language is approved by this document.** Each language requires its own complete evaluation packet and technical, policy, privacy and operational sign-offs.

## 2. Scope and prohibited uses

### 2.1 Initial scope

The initial candidate purpose remains explicitly initiated staff self-dictation, consistent with SPEECH-01 and SPEECH-03. A staff member dictates their own draft, reviews and corrects the result, and deliberately submits it to an authorized destination.

Permitted evaluation sources:
- Synthetic speech generated from scripted text with a locally run, approved generator.
- Public-domain or openly licensed speech after provenance, consent and license review.
- Human speech only under a separately approved protocol satisfying SPEECH-08, district counsel review, participant notice and affirmative consent, approved retention, access controls and withdrawal handling.

### 2.2 Out of scope

This standard does not approve:
- Learner, student, guardian, classroom, group, meeting, clinical or Health Office recording.
- Live interpretation, translation, continuous or ambient capture.
- Speaker identification, speaker recognition, identity verification, voiceprints or identity-oriented diarization.
- Emotion, age, personality, disability, engagement, intent or demographic inference from voice.
- Automatic attendance, grading, discipline, eligibility, placement, safety or other consequential decisions.
- Automated publication or creation of an official record without human review.
- External speech APIs, telemetry, model training or provider fallback.

A model's ability to process a language does not authorize EduOS to capture that language or use it for a particular purpose.

## 3. Evaluation principles

1. **Language-specific evidence:** Never infer that a language passes because a related language, dialect, script or model family passes.
2. **Accent is not a proxy for identity:** Evaluate only prespecified, voluntarily self-described speech-language/accent cohorts where justified. Do not infer ethnicity, nationality, race, disability or identity from audio.
3. **Measure failure modes:** Report substitutions, deletions, insertions, critical-token errors, latency and reviewer correction burden—not WER alone.
4. **Held-out speakers:** Keep speakers, scripts and recordings used for final evaluation separate from tuning and development.
5. **No silent exclusions:** Publish exclusions, missing audio, unintelligible references and scoring exceptions with reasons.
6. **No universal average:** Per-language and per-cohort results determine readiness. A strong overall mean cannot conceal a weak subgroup.
7. **Human review remains mandatory:** Thresholds establish draft usefulness, not truth or autonomous fitness for publication.
8. **Fail closed:** Unknown language, unsupported language, out-of-profile audio, unavailable policy or missing model qualification returns a safe unsupported/unavailable state.
9. **Reproducible artifacts:** Bind every result to immutable model, runtime, decoding, corpus and hardware identifiers.
10. **No overclaiming:** Synthetic voices test pipeline behavior and scripted language coverage; they do not establish real-world accent robustness or community-level performance.

## 4. Language readiness tiers

| Tier | Meaning | Permitted claim |
|---|---|---|
| L0 — Unassessed | No complete evidence packet | Unsupported / not evaluated |
| L1 — Synthetic smoke | Synthetic/public-domain corpus only; pipeline and basic language handling tested | Technical smoke-tested only; no real-world accuracy claim |
| L2 — Controlled human evaluation | Separately approved human study completed; thresholds and cohort gates met | Evaluated for the named purpose, model and conditions; not yet enabled |
| L3 — Approved pilot | All technical, privacy, policy, accessibility, operations and human-review gates signed | Available only to named pilot population and purpose |
| L4 — Production-qualified | Pilot monitoring, incident handling, support, requalification and district approval complete | Available within the exact approved district configuration |

No language may skip a tier. L1 is not evidence for L2 or L3. A language may remain L0/L1 indefinitely.

## 5. Provisional accuracy thresholds

The following are **proposed initial staff-dictation gates**, not measured EduOS results or universal speech-recognition standards. District owners may require stricter thresholds. They may not weaken a threshold without a documented risk review, affected-user testing and explicit approval.

### 5.1 Core metrics and proposed gates

| Measure | Proposed pass threshold | Required reporting |
|---|---:|---|
| WER — clean speech | ≤ 10% | Per language, per held-out speaker cohort; median, mean and 95% confidence interval |
| WER — realistic moderate noise / ordinary room acoustics | ≤ 15% | Per language and condition; never merge with clean results |
| CER — clean speech | ≤ 5% | Per language and script; include normalization policy |
| Critical-token accuracy | ≥ 98% | Names, dates, times, numerals, quantities, negations and scripted domain terms scored separately |
| Critical negation/meaning reversal errors | 0 unresolved in release test set | Count and examples; any such error blocks approval pending review |
| Reference-utterance completion | ≥ 98% | Missing, truncated and empty outputs count as failures |
| Severe output failures | 0 unresolved | Wrong-language output, corrupted text, fabricated long spans, crash, data leakage or cross-job contamination |
| Human correction burden | Median correction time and edit distance reported; no fixed pass bar until SPEECH-09 establishes baseline | By language, task and reviewer cohort |
| End-to-end reliability | 100% of test jobs terminate in a defined safe state | Success, rejected, cancelled, timed out or failed; no silent loss or duplicate publication |

WER and CER must use a pinned scoring tool and be published before and after any documented normalization. Normalization must not erase meaningful distinctions in the language or script. For languages without reliable word segmentation, CER and an approved language-specific token metric take precedence; the packet must explain the choice.

### 5.2 Confidence intervals and sample sufficiency

- Report 95% confidence intervals using a documented resampling method at the speaker level, not by treating every utterance from one speaker as an independent speaker.
- The upper 95% confidence bound must also meet the applicable WER/CER threshold for the proposed release claim. Otherwise classify the result as inconclusive or fail.
- A minimum of 300 held-out utterances per language is the proposed controlled-evaluation floor, distributed across at least 30 consenting adult speakers, with no one speaker contributing more than 5% of scored utterances.
- The corpus must include at least 30 minutes of held-out speech per language, with short, medium and longer bounded dictation.
- Increase the sample where confidence intervals are wide, error rates unstable, or the proposed user population more diverse than the tested sample.
- These floors are operational minimums, not a guarantee of statistical power or representativeness. The study plan must include a power/precision rationale before collection.

If these floors cannot be met, the language remains L1 or the result is explicitly exploratory. Do not present a small sample as proof of broad language readiness.

## 6. Accent and speaker-cohort evaluation

### 6.1 Separate gate

A language-level pass does not establish equal performance across accents or speaking communities. Accent evaluation is a separate evidence gate and must not be inferred from a language aggregate.

For any L3 pilot claim that includes accent robustness:
- Prespecify relevant speech-language/accent cohorts with district accessibility and community input.
- Use voluntary self-description only where collection is necessary, proportionate and approved. Do not infer cohort labels from the waveform.
- Include at least 30 consenting adult speakers per prespecified cohort and a minimum of 20 held-out utterances per speaker as an initial floor; document the power/precision rationale and increase the sample where needed.
- Keep speakers used for tuning out of the held-out cohort.
- Report WER, CER, critical-token accuracy, failure rates and confidence intervals separately for each cohort.
- Apply the same proposed thresholds in §5 to each cohort. A cohort below threshold blocks a broad claim that includes that cohort.
- If the study is too small to make a defensible cohort-level statement, explicitly state that performance is unknown; do not merge the cohort into an aggregate to make the overall result pass.

These are minimum study design controls, not a claim that 30 speakers represent an accent or community. A qualified research/statistical reviewer must approve the sampling plan and limitations.

### 6.2 Privacy and fairness restrictions

- No demographic, ethnic, national-origin, disability or identity labels may be inferred from speech.
- Do not collect sensitive demographic attributes merely to make a dashboard. Any additional attribute requires separate necessity, privacy and legal review.
- Keep raw audio in the approved restricted study environment; separate identifiers from scoring data.
- Use pseudonymous speaker IDs and minimize access to the linkage key.
- Publish only aggregate results with small-cell suppression where re-identification risk exists.
- No speaker-level scores may be used for employment evaluation, student assessment, discipline or eligibility.
- Participant withdrawal under the approved study protocol must trigger the applicable job, dataset, derived-output and retention workflow.

### 6.3 Accent coverage statement

Every approved language profile must publish a plain-language coverage statement listing:
- Conditions and cohorts evaluated.
- Conditions/cohorts not evaluated.
- Sample sizes and confidence limitations.
- Known error patterns and unsupported vocabulary.
- Exact model/runtime/configuration and evaluation date.

Never use claims such as “all accents supported,” “native-level,” “human-level” or “unbiased.”

## 7. Corpus design

### 7.1 Required dimensions

Each language corpus must include, as applicable:
- Common conversational and staff-dictation vocabulary.
- Language-specific morphology, inflection, agreement and word order.
- Relevant scripts, diacritics, punctuation and Unicode normalization.
- Code-switching only if the product explicitly intends to support it; otherwise score and document it as out-of-profile.
- Dates, times, currencies, measurements, addresses and quantities using fictional data.
- Proper names and uncommon words using invented names or approved public-domain material.
- Negation, corrections, lists, acronyms and homophones.
- Short (5–15 second), medium (15–60 second) and longer bounded (1–5 minute) utterances.
- Clean and moderate acoustic conditions, varied speaking rates, pauses and microphone distances.
- Language-specific reference transcription conventions reviewed by qualified fluent annotators.

Do not use real student, staff or family information as test vocabulary.

### 7.2 Reference transcript quality

- At least two qualified fluent annotators independently verify reference transcripts for the held-out set.
- Disagreements are adjudicated and documented before scoring.
- Define conventions for punctuation, casing, contractions, number formatting, diacritics, code-switching and unintelligible spans before running models.
- Keep the reference transcript and scoring key inaccessible to the model runner where practical.
- Record annotator qualifications and adjudication method without exposing unnecessary personal details.

### 7.3 Synthetic data limits

Synthetic TTS is suitable for repeatable pipeline smoke tests and controlled text coverage. It cannot substantiate natural accent variation, speech impairment or disability accommodation performance, age-related speech differences, real-world spontaneous speech variation or community-level fairness/representativeness.

Do not use synthetic results to assign L2 or higher status.

## 8. Scoring protocol

1. Freeze corpus version, model digest, runtime version, tokenizer, decoding settings and preprocessing.
2. Verify license, provenance, SBOM and offline artifact hashes under SPEECH-02.
3. Freeze development and held-out speaker/script splits before tuning.
4. Run a deterministic smoke test and validate the output schema.
5. Run all held-out clips at least three times where decoding/runtime nondeterminism is possible.
6. Score WER, CER, critical-token accuracy, completion and severe failures per language and condition.
7. Calculate speaker-clustered confidence intervals and report per-cohort distributions.
8. Have fluent reviewers inspect a blinded sample of outputs, including high-scoring and low-scoring clips.
9. Categorize errors: substitution, deletion, insertion, segmentation, script/diacritic, numeral, negation, named entity, language detection, truncation and hallucinated span.
10. Repeat from a clean offline build and reconcile material variation.
11. Publish the signed evaluation packet and record an explicit pass, fail or inconclusive decision.

Any change to model weights, quantization, decoding, language pack, VAD, denoising or normalization requires targeted regression; material changes require full requalification.

## 9. Human review and correction requirements

A passing score never removes human review.

The product workflow must:
- Clearly label output as a machine-generated draft.
- Show the selected language and allow an authorized user to correct it where supported.
- Preserve original draft and reviewer edits with provenance under the approved records policy.
- Make it easy to compare and correct names, dates, times, numbers, negations and domain vocabulary.
- Require explicit human action before saving to an official destination, publishing captions or sharing.
- Prevent automatic submission when language is unknown, quality checks fail or output is incomplete.
- Provide an accessible keyboard and screen-reader review path; language-specific input and rendering must be tested.
- Avoid treating a model confidence score as calibrated probability unless calibration has been measured for that exact language and configuration.

SPEECH-09 must define reviewer permissions, correction history, approval, destination authorization, accessibility and audit evidence before implementation.

## 10. Runtime and operational qualification

Accuracy qualification is bound to the operational profile.

For each approved language/model profile:
- Record engine, model, tokenizer and language-pack digests.
- Record decoding parameters, CPU/GPU, operating system, container image and memory limits.
- Demonstrate no-egress operation and no external fallback.
- Measure cold start, latency, RTF, peak memory, throughput and failure rate under SPEECH-02.
- On EDEN, test only on physical representative hardware before making an edge-performance claim. Simulation is not physical qualification.
- Demonstrate that speech failure, queue backlog or resource exhaustion does not degrade core school workflows.
- Define a kill switch, rollback version and operator-visible disabled state.
- Keep language profile changes versioned and auditable.

A language may pass quality but remain unavailable on a hardware profile that cannot safely run it.

## 11. Language profile registry

The eventual implementation should use a versioned, district-governed registry. This document does not create schema or authorize runtime changes.

Each profile should contain:
- Stable language identifier and display name.
- Script and locale conventions.
- Approved purpose(s) and participant scope.
- Engine/model/tokenizer/language-pack immutable digests.
- Evaluation corpus version, date, metrics, confidence intervals and cohort coverage.
- Supported acoustic conditions and known limitations.
- Qualified hardware profiles.
- Reviewer workflow version and destination restrictions.
- Approvers, effective date, review date and expiry/requalification trigger.
- Status: unassessed, synthetic_smoke, evaluated, pilot_approved, production_qualified, suspended or retired.

A missing, expired, revoked or mismatched profile must fail closed. Do not default to a related language or silently auto-detect and process unsupported speech.

## 12. Go / no-go decision matrix

| Condition | Decision |
|---|---|
| Synthetic smoke only | L1 maximum; no real-world accuracy claim |
| No approved SPEECH-08 policy/consent/retention | No capture or human-audio study |
| Any core threshold fails | No-go for that language/profile |
| Critical negation/meaning reversal remains unresolved | No-go |
| Accent cohort included in claim but missing/underpowered | Narrow the claim or no-go |
| Any prespecified cohort fails threshold | No-go for broad profile; investigate and retest |
| Confidence interval crosses threshold | Inconclusive; collect more approved evidence |
| Unknown language or out-of-profile condition | Reject safely; no external fallback |
| Model/runtime digest differs from qualified profile | Suspend until requalified |
| Human review/approval workflow absent | No publication or official-record destination |
| Privacy, legal, accessibility or operations sign-off absent | No pilot/production enablement |
| Physical EDEN qualification absent | No EDEN performance or deployment claim |

## 13. Monitoring, suspension and requalification

Before an approved pilot begins, district owners must define privacy-preserving monitoring. Monitoring should focus on service health, safe failure states, correction burden and voluntarily reported quality issues—not covert collection of user audio.

Immediately suspend the affected profile when:
- A model or artifact is tampered with or provenance is invalid.
- Unauthorized egress, disclosure or cross-tenant access is detected.
- Critical meaning-reversal or systematic cohort errors are reported.
- The service processes an unapproved language or purpose.
- The qualified model/configuration changes without approval.
- Required policy, consent, retention or reviewer authority becomes stale.
- Resource exhaustion threatens core EduOS services.

Requalification is required after model/runtime upgrades, quantization changes, material preprocessing/decoding changes, language-pack updates, new hardware classes, material corpus changes or evidence of drift. Preserve prior evaluation packets according to the approved records schedule.

## 14. Required evidence packet

A language cannot move to L2/L3 without:
1. Language profile and exact intended purpose.
2. District counsel/privacy/policy authorization for any human audio.
3. Corpus manifest, license/provenance and reference-transcript adjudication.
4. Sampling plan, held-out split and statistical rationale.
5. Engine/model/runtime versions and immutable hashes.
6. SBOM, dependency/license review and vulnerability disposition.
7. Hardware and offline/no-egress evidence.
8. Per-language and per-condition WER/CER distributions.
9. Critical-token, negation, completion and severe-failure results.
10. Speaker-clustered confidence intervals and accent-cohort coverage statement.
11. Blinded fluent-review findings and known limitations.
12. Human correction burden and SPEECH-09 workflow evidence.
13. Accessibility test results for language-specific input/rendering.
14. Failure, suspension, rollback and incident runbooks.
15. Named approvers, decision, scope, effective date and requalification date.

Missing evidence means the profile remains at its current lower tier.

## 15. Acceptance checklist

- [ ] No language is marked approved without a complete evidence packet.
- [ ] Synthetic results are labeled L1 and never presented as accent validation.
- [ ] Held-out data is speaker-separated and language-specific.
- [ ] Proposed WER/CER and critical-token gates are scored consistently.
- [ ] Confidence intervals and sample limitations are reported.
- [ ] Accent cohorts are self-described only under a separately approved protocol.
- [ ] No demographic or identity inference is performed.
- [ ] No real participant audio is collected without SPEECH-08 and study approvals.
- [ ] Human review is mandatory before publication or official-record use.
- [ ] Unknown/unsupported language fails closed without external fallback.
- [ ] Model/configuration/hardware changes trigger requalification.
- [ ] No-egress, resource isolation and rollback are demonstrated.
- [ ] Accessibility, privacy, legal, district policy and operational owners sign off.

## 16. Governance decisions

| Decision | Required owner | Current status |
|---|---|---|
| Approve intended staff self-dictation purpose and participant scope | District policy/privacy owner | PENDING |
| Approve human-audio evaluation protocol and consent | Counsel, privacy and records owners | PENDING |
| Approve language-specific reference and annotator qualifications | Language/accessibility owner | PENDING |
| Approve statistical plan and cohort definitions | Qualified research/statistical reviewer | PENDING |
| Approve accuracy thresholds or stricter district thresholds | Product, accessibility and district policy owners | PROPOSED |
| Approve reviewer workflow and destinations | SPEECH-09 owners | PENDING |
| Approve retention, withdrawal and deletion | District records/privacy owners | PENDING |
| Approve model/runtime and hardware profile | Security/platform/IT owners | PENDING |
| Approve pilot population, monitoring and suspension owner | District executive/policy owner | PENDING |

**Current decision:** NO LANGUAGE APPROVED. No benchmark has been run under SPEECH-10. No human-audio study is authorized. No engine or model is selected by this document.

## 17. Relationship to speech roadmap

- **SPEECH-01:** district-hosted architecture and threat model — merged PR #286.
- **SPEECH-08:** consent, retention, withdrawal and jurisdiction policy design — merged PR #287; district approvals remain outstanding.
- **SPEECH-02:** engine/hardware evaluation plan — merged PR #288; no benchmark run and no engine selected.
- **SPEECH-03:** EDEN offline readiness architecture — merged PR #289; no physical hardware qualification or implementation.
- **SPEECH-10:** this language/accent accuracy standard — proposed thresholds and evidence gates; no language approved.
- **SPEECH-09:** human review/correction/approval workflow — pending.
- **SPEECH-04/06:** staff dictation and teacher lesson captions — blocked on required approvals and downstream workflows.
- **SPEECH-05:** learner accessibility/accommodation — separate deferred approval and study.
- **SPEECH-07:** translation — separate future scope; not authorized by transcription readiness.

No application code, schema, migration, route, capture UX, worker, model, language pack or deployment is added by SPEECH-10.

## References

- eduos/docs/SPEECH-SERVICE-ARCHITECTURE-2026-11-29.md
- eduos/docs/SPEECH-CONSENT-RETENTION-POLICY-2026-11-29.md
- eduos/docs/SPEECH-ENGINE-HARDWARE-EVALUATION-2026-11-29.md
- eduos/docs/SPEECH-EDEN-OFFLINE-TRANSCRIPTION-2026-11-29.md
