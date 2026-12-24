# Master roadmap PR backlog

The [master roadmap](MASTER-ROADMAP.md) says *what* EduOS must do and how far each capability has got. This file says *how the remaining work lands*: one planned pull request per row, with its scope, dependencies and the acceptance test that would let the roadmap row move.

**Rules for every row** (from `AGENTS.md`, ENG-04 and ENG-05):

- **One permanent roadmap ID per PR.** Branch from `main`, merge with a merge commit after the required checks pass; never squash, rebase or force-push.
- **Preserve what exists.** Never edit an applied migration. New tables get forced RLS, a tenant policy, restrictive role policies and the chief-of-staff lockout. Grants go only in `db/runtime_grants.template.sql`.
- **A row isn't done because code merged.** The roadmap status moves only when the named acceptance test passes in CI on `main`. A capability is complete when its API, database, web and Flutter surfaces all work, with security and acceptance evidence.
- **Sensitive features** (health, discipline, eligibility, money, minors' media, location) start with an ENG-04 scope agreed with the owner.
- **Never built:** the blocked capabilities in `AGENTS.md`.

**The sequence numbers are not GitHub PR numbers.** Several rows need their own source audit before a branch is created; "Missing" in the roadmap means "not found", not "proven absent". Historical baseline: `main` at `34f148fc` (merge #480), 7 December 2026 at 07:14 Eastern. Current-main marker: `origin/main` at `a1f8b313` (merge #562), 10 December 2026; reconciled through #562.


## Mascot Wars / student arts — owner-requested planning track (23 December 2026)

All rows planned; no implementation or CI evidence claimed. Leo owns arts education at every level; Anna coordinates displays, band and cheer; Plato supplies official mascot identity; David/Bia provide sports events, Juan/Rue assist. Original cartoon assets only. Rule 00: nobody ever dies, no permanent injury, blood or gore; complete recovery, comedy and embarrassment over harm. No administrator or agent override. Cartoon props are fictional, not realistic weapons. Preserve official scores. Teacher approval before public display; district policy, rights, privacy, tenant isolation, accessibility and emergency preemption are prerequisites to any applicable release, not deferred until later hardening rows. No public playback before MSW-51 and applicable safety gates pass. ENG-04 scope and source audit required before sensitive implementation. Existing execution queue unchanged.

### Foundation and governance

| ID | Scope | Status |
|---|---|---|
| MSW-01 | Cartoon constitution and Rule 00 | Planned |
| MSW-02 | Leo and Anna responsibilities | Planned |
| MSW-03 | Plato mascot identity | Planned |
| MSW-04 | Character personalities and abilities | Planned |
| MSW-05 | District policy and approval | Planned |
| MSW-06 | Artwork rights and attribution | Planned |

### Arts education

| ID | Scope | Status |
|---|---|---|
| MSW-07 | Pre-K and kindergarten art | Planned |
| MSW-08 | Elementary drawing and props | Planned |
| MSW-09 | Middle school storyboard and 2D animation | Planned |
| MSW-10 | High school 3D modeling and rigging | Planned |
| MSW-11 | CTE production | Planned |
| MSW-12 | College advanced animation | Planned |
| MSW-13 | Teacher lessons and rubrics | Planned |
| MSW-14 | Student portfolios and revisions | Planned |
| MSW-15 | Collaborative projects | Planned |
| MSW-16 | Teacher review and exhibition approval | Planned |

### Animation engine

| ID | Scope | Status |
|---|---|---|
| MSW-17 | 2D and 3D runtime | Planned |
| MSW-18 | Toon physics and delayed gravity | Planned |
| MSW-19 | Squash and stretch | Planned |
| MSW-20 | Original fictional manufacturer | Planned |
| MSW-21 | Cartoon prop library | Planned |
| MSW-22 | Malfunction and backfire | Planned |
| MSW-23 | Impossible portals | Planned |
| MSW-24 | Immortality and recovery | Planned |
| MSW-25 | Fourth-wall interaction | Planned |
| MSW-26 | Procedural comedy | Planned |
| MSW-27 | Signature moves | Planned |
| MSW-28 | Mandatory scene validator | Planned |

### Production studio

| ID | Scope | Status |
|---|---|---|
| MSW-29 | Character editor | Planned |
| MSW-30 | Equipment designer | Planned |
| MSW-31 | Scene builder | Planned |
| MSW-32 | Timeline and keyframes | Planned |
| MSW-33 | Sound and music | Planned |
| MSW-34 | Virtual cameras | Planned |
| MSW-35 | Leo-assisted storyboards | Planned |
| MSW-36 | School asset library | Planned |
| MSW-37 | Approved interschool sharing | Planned |
| MSW-38 | School branding | Planned |

### Live events

| ID | Scope | Status |
|---|---|---|
| MSW-39 | Cross-school sessions | Planned |
| MSW-40 | David and Bia event integration | Planned |
| MSW-41 | Juan and Rue coordination | Planned |
| MSW-42 | Anna event dashboard | Planned |
| MSW-43 | Band and cheer synchronization | Planned |
| MSW-44 | Scoreboard renderer | Planned |
| MSW-45 | Billboard renderer | Planned |
| MSW-46 | Classroom displays | Planned |
| MSW-47 | Multi-display synchronization | Planned |
| MSW-48 | Pregame halftime postgame | Planned |
| MSW-49 | Score-triggered sequences | Planned |
| MSW-50 | Manual director controls | Planned |
| MSW-51 | Emergency override | Planned |
| MSW-52 | Offline recovery | Planned |

### Exhibitions

| ID | Scope | Status |
|---|---|---|
| MSW-53 | School competitions | Planned |
| MSW-54 | District competitions | Planned |
| MSW-55 | Regional competitions | Planned |
| MSW-56 | State competitions | Planned |
| MSW-57 | National competitions | Planned |
| MSW-58 | Educational divisions | Planned |
| MSW-59 | Independent judging | Planned |
| MSW-60 | Exhibitions and festivals | Planned |
| MSW-61 | Awards and credits | Planned |
| MSW-62 | Interschool productions | Planned |

### Production readiness

| ID | Scope | Status |
|---|---|---|
| MSW-63 | Student privacy | Planned |
| MSW-64 | Accessibility and reduced motion | Planned |
| MSW-65 | Upload security and moderation | Planned |
| MSW-66 | Tenant isolation | Planned |
| MSW-67 | Web Flutter display clients | Planned |
| MSW-68 | Rendering performance | Planned |
| MSW-69 | Agent evaluation | Planned |
| MSW-70 | End-to-end acceptance and reconciliation | Planned |

Each row requires a separate scoped PR, dependency audit and named positive/negative acceptance tests before implementation; no status advancement without main CI evidence. MSW-01 is the first implementation prerequisite. Later safety rows consolidate verification, not permission to defer safeguards.

## Next execution queue — 22 December 2026

Status of the 21 December queue, checked against `main` at `f88b44eb` (merge #848); scope and evidence are in [Current priorities](MASTER-ROADMAP.md#current-priorities--22-december-2026). The order below keeps the 21 December queue's rows. A longer 30-item order proposed in the owner's 22 December audit is not adopted here, since it hasn't been approved.

| Order | Row | Done since 21 December | Next reviewable outcome |
|---|---|---|---|
| 1 | WATCH-01 | [#823](https://github.com/topking80/EDUOS-REPO-001/pull/823), [#836](https://github.com/topking80/EDUOS-REPO-001/pull/836), [#843](https://github.com/topking80/EDUOS-REPO-001/pull/843), [#844](https://github.com/topking80/EDUOS-REPO-001/pull/844), [#845](https://github.com/topking80/EDUOS-REPO-001/pull/845) merged. | Provider, consent, purchase and device acceptance with real streams. |
| 2 | COX-02 / COX-03 | COX-02 [#815](https://github.com/topking80/EDUOS-REPO-001/pull/815), COX-03A [#827](https://github.com/topking80/EDUOS-REPO-001/pull/827), COX-03B [#834](https://github.com/topking80/EDUOS-REPO-001/pull/834) merged. | Resolution itself, after COX-03C1 [#846](https://github.com/topking80/EDUOS-REPO-001/pull/846) merged. |
| 3 | DIR-06F5F3 to DIR-06F5G | [#825](https://github.com/topking80/EDUOS-REPO-001/pull/825), [#828](https://github.com/topking80/EDUOS-REPO-001/pull/828), [#829](https://github.com/topking80/EDUOS-REPO-001/pull/829), [#835](https://github.com/topking80/EDUOS-REPO-001/pull/835) merged. | G2 [#848](https://github.com/topking80/EDUOS-REPO-001/pull/848) and G3 [#856](https://github.com/topking80/EDUOS-REPO-001/pull/856) merged. This PR adds G4 tampering, replay and rollback tests. No real boundary release has been published. |
| 4 | APP-03 / Lesson Studio | [#830](https://github.com/topking80/EDUOS-REPO-001/pull/830), [#832](https://github.com/topking80/EDUOS-REPO-001/pull/832), [#833](https://github.com/topking80/EDUOS-REPO-001/pull/833), [#838](https://github.com/topking80/EDUOS-REPO-001/pull/838) merged. | Rights-labeled source collections; assignment stays out until separately scoped. |
| 5 | HD-01 | Nothing merged. | One synthetic web walkthrough from [#821](https://github.com/topking80/EDUOS-REPO-001/pull/821) before any provider work. |
| Release gate | Phase 9 | Nothing merged. | One-school, web-only private rehearsal when a host and operator are available. |

## Next execution queue — 21 December 2026

Scope and evidence are pinned in [Current priorities](MASTER-ROADMAP.md#current-priorities--21-december-2026-1004-pm-eastern). This small queue supersedes stale status labels in older checkpoints below; it does not rename any roadmap ID.

| Order | Row | Next reviewable outcome | Evidence before calling it done |
|---|---|---|---|
| 1 | WATCH-01 | Finish web playback-stop regression [#823](https://github.com/topking80/EDUOS-REPO-001/pull/823); then build recorded-show screens on [#822](https://github.com/topking80/EDUOS-REPO-001/pull/822). | Browser covers sign-out and unavailable playback. Recordings: publish, view with a valid pass, and refuse when consent/masking or pass requirements are not met, or access is withdrawn/expired. Flutter coverage separately. |
| 2 | COX-02 | Resolve the duplicate `360` prefix in [#815](https://github.com/topking80/EDUOS-REPO-001/pull/815), update documented migration inventory, then review oversight. | Migration collision and upgrade-guide checks; synthetic sign-in verifies one school's counts, superintendent-only access, no listing titles and another district denied. |
| 3 | DIR-06F5F3 | Verify source completeness after [#812](https://github.com/topking80/EDUOS-REPO-001/pull/812). | Match expected state and district identity to retained source evidence; reject omissions and keep publication closed. |
| 4 | APP-03 / Lesson Studio | Plan rights-labeled source collections; keep publishing and assignment out of this slice. | Published source/rights label validation, blocked unsafe links, and student materials omit teacher-only answers. |
| 5 | HD-01 | Exercise one synthetic web walkthrough from [#821](https://github.com/topking80/EDUOS-REPO-001/pull/821) before any provider work. | Keyboard, visible Stop, stale callback/role-change negatives, no media capture or external calls. |
| Release gate | Phase 9 | Run a one-school, web-only private rehearsal when an isolated host and operator are available. | Verify role sign-in, two-district separation, database upgrade and restore. No launch on CI evidence alone. |

## Video-derived capability queue — 22 December 2026

**Baseline:** [main at `1975a982`](https://github.com/topking80/EDUOS-REPO-001/commit/1975a98265b17de65b53b776d785590ef640f9a6), checked 01:01 Eastern. This is a planning update, not a release or an approval of external packages. The eight shared posts were checked through their captions and relevant panels; exhaustive slide-by-slide, package license, dependency, model and hardware audits are outstanding. Public project links below are capability references, not instructions to install them. Follow [the existing external-capability evaluation](EXTERNAL-OPEN-SOURCE-CAPABILITY-EVALUATION-2026-11-27.md), ENG-04 and ENG-05.

**Reconcile before branching.** WATCH-01 #823, COX-02 #815, COX-03A #827, DIR-06F5F3 #825 and DIR-06F5F4 #828 are merged. DIR-06F5F5 [#829](https://github.com/topking80/EDUOS-REPO-001/pull/829) and APP-03 [#830](https://github.com/topking80/EDUOS-REPO-001/pull/830) were open at this check. Do not repeat those changes or edit active branches. The recording screens, publication gates, district-directory operator review and private one-school rehearsal still have their existing priority. No live Master Control/EDEN or school deployment was verified.

### Disposition of the eight references

| Shared source and candidate references | Decision for EduOS |
|---|---|
| [PromptiFex: agent crews](https://www.tiktok.com/@promptifexappofficial/photo/7715479799833038093) ([Superpowers](https://github.com/obra/superpowers), version-specific documentation, test and review skills) | Adapt narrowly into existing first-party playbooks. No mandatory external agent framework or agent access to school records. |
| [Bare-metal model](https://www.tiktok.com/@2thepointclips/video/7713391857316793631) ([llm.asm](https://github.com/alesha-pro/llm.asm/blob/main/02-baremetal-os/README.md)) | Take the measurement idea only. Benchmark on Linux with isolated synthetic inputs; no replacement OS, kernel modification, privileged inference or claimed speedup. |
| [Five 3D tools](https://www.tiktok.com/@nicksaraevdaily/video/7711412864153701665) ([Blender MCP](https://github.com/ahujasid/mcp-for-blender), Blender skills, AutoRemesher, xatlas, [meshoptimizer](https://github.com/zeux/meshoptimizer)) | Author one science/CTE learning object offline; optimize and include a 2D alternative. No generic 3D engine, student avatar cloning or executable asset uploads. |
| [Iterative agents](https://www.tiktok.com/@saraevuploads/video/7719087486563061014) ([autoresearch](https://github.com/karpathy/autoresearch); the caption also names autoresearch-mlx, OpenEvolve, Reflexio and EverOS) | Already adapted: [#826](https://github.com/topking80/EDUOS-REPO-001/pull/826) bounded experiment scoring and `.agent/skills/arena/SKILL.md` on main. Next measure one real synthetic bottleneck; no automatic rule rewriting, model training, cross-tool memory or privileged self-modification. |
| [Chase AI workflow](https://www.tiktok.com/@chase_ai_/photo/7721226691770731790) | Lesson Studio: source research, alternative explanations/practice, teacher choice and revision. Do not copy social engagement scoring, analytics-driven student profiling, automated posting or growth hacks. |
| [Nine open-source substitutes](https://www.tiktok.com/@ai.kithub/video/7715404677667458324) ([WeKnora](https://github.com/Tencent/WeKnora), [OpenWhispr](https://github.com/OpenWhispr/openwhispr), [VoiceStudio](https://github.com/debpalash/VoiceStudio), [Cal.com](https://github.com/calcom), [Chatwoot](https://github.com/chatwoot/chatwoot), [Cap](https://github.com/CapSoftware/Cap), [OpenProject](https://github.com/opf/openproject), Open Higgsfield, OpenSEO) | Adapt source-cited retrieval, staff self-dictation research, approved lesson narration, booking, support and facilities workflows. Offline media tools may be evaluated only after a concrete gap; no recording of students in this slice, no voice cloning or duplicate system of record. OpenSEO deferred (not a school operating priority); no vendor subscriptions or API keys assumed. |
| [Animation tools](https://www.tiktok.com/@nicksaraevextra/video/7715377672657915139) ([Anything2Explainer](https://github.com/Vincentwei1021/anything2explainer), [Huashu Motion](https://github.com/alchaincyf/huashu-motion), [Lemo-Opuscar](https://github.com/lemomo-ai/lemo-opuscar), Blender, [Hallmark](https://github.com/Nutlope/hallmark)) | Adapt a reproducible storyboard, timing, graphic and caption review workflow. Use existing native/offline media first; verify separate code, template, font, music, voice and asset rights before any import. No claim that all 16 tools were assessed. |
| [Roman Knox automation skills](https://www.tiktok.com/@theromanknox/photo/7699856021791034657) (orchestration, browser, files, data, research) | Use catalogued, developer-only reproducible routines, synthetic role tests, dry-run file manifests and read-only aggregate checks. Caption's unnamed prompt-rewriting repository is unverified; no installation or unrestricted automation. |

### Proposed next PRs (one reviewable outcome per row)

The slice labels in parentheses are descriptive, not new permanent IDs. Reuse the listed roadmap family; where a cross-family or new capability needs approval, register its permanent ID and agree the ENG-04 scope first. **Ready** means eligible for a scoped PR after checking current main and open work, not approved for merge or deployment. **Gated** means do not implement beyond the specified research/requirements evidence until prerequisites pass.

| Priority / family | Single proposed PR outcome | Depends on / status | Acceptance and boundaries |
|---|---|---|---|
| P1 ENG-06 (verification and handoff) | Extend existing verification/parallel-work playbooks with a reusable evidence-and-file manifest for one browser journey, safe public research and dry-run asset intake. | Ready; use `.agent/skills/verification/SKILL.md`, `.agent/skills/parallel-work/SKILL.md`, `skills/README.md`, existing browser harness. | One synthetic role journey proves real navigation, keyboard/axe, forbidden role and failure; one fixture manifest records source, hash, rights and rejected unsafe file. Pin revision, log actual result; no agent framework, external write, automatic deletion or prompt containing private records. |
| P1 ENG-06 (bounded measurement) | Apply merged #826 to one reproducible existing bottleneck, e.g. ISP simulator or one measured slow route. | Ready after reproduction; not a claimed optimization. | Same fixed input, baseline and candidate revision, seven or more paired timings under existing scorer, immutable correctness/security checks, no-candidate outcome allowed. Publish actual numbers and failed attempts. |
| P1 APP-03 (teacher review alternatives) | Add teacher-authored side-by-side explanations/practice drafts with explicit choice to copy into the current lesson. | After #830 merges or is otherwise reconciled; reuse `public/app/lesson-studio.js`, `lesson-practice.js`. | Browser through Courses: compare two drafts, preserve objective and sources, choose one explicitly, cancel without change, teacher-only answers excluded from student export, no student data/provider/publication, 320px and axe. No implicit overwrite. |
| P1 APP-03 (storyboard) | Add an editable timeline of short scenes: visual cue, narration text, caption and duration, with preview and transcript. | After teacher review slice; build on #808/#810/#814. | Preview ordered scenes and captions, legal duration bounds, edit/delete/reorder, accessible pause/reduced-motion/static alternative, no uploads, automatic narration provider or publication. Teacher controls the script. |
| P2 APP-03 (offline motion export) | Produce one deterministic, rights-recorded animated lesson sample using the native offline media pipeline. | After storyboard; external renderer only if measured gap and separate dependency review. | Same fixture produces matching frame/timing manifest; captions/transcript, audio opt-out and 2D stills; file limits and media playback/accessibility tests, zero runtime network requests. No voice cloning or external APIs. |
| P2 APP-03 (3D learning object) | One optimized offline 3D activity tied to a curriculum objective, with accurate labeled stills and text alternative. | After media sample; teacher/subject review and asset budget. [Local Meshy/Blender and artwork preflight](../scripts/lesson-media/README.md) also supports original static asset candidates for MSW-17/29–32. | Synthetic public-domain or original asset, provenance/rights record, opt-in bounded static GLB/PNG/JPEG preflight with a matching reviewed still; full glTF validation remains required, measured size and mobile rendering budget, keyboard/reduced-motion and fallback tests, no live generation or pupil imagery. |
| P2 LRN-01 (source manifest) | Validate a reviewed manifest of public/open education resources for one subject; show source/date/rights and link-only vs redistributable status. | Social studies proposals import as catalog drafts. District review and checksums remain outstanding. | Reject unsafe URL, unsupported license, duplicate ID and unknown source; preserve human review and provenance. Existing resource catalog/API integration and web/Flutter tests; no automated scraping, import of restricted content or upload of district records. |
| P2 LRN-04 (teacher handoff) | Save a reviewed lesson as an authorized curriculum draft using the existing curriculum-unit contract, not a parallel lesson store. | APP-03 review; `src/curriculum-unit-routes.js` and existing course/unit authority; ENG-04 confirmation of draft ownership/revision and retention. | Teacher author and principal/district review workflow retained; no automatic publish, no answer keys in pupil output, stale revision and cross-school/district negatives through runtime role, web/Flutter parity in existing workflow.; same-session teacher updates reuse the reviewed structured handoff and require the prior revision (no stale overwrite). |
| P2 HD-01 (guided walkthrough preview) | Add **Preview steps** before explicit Start in the existing teacher accessibility-settings guide; use the same published steps, manual navigation, Cancel and Stop. | [#861](https://github.com/topking80/EDUOS-REPO-001/pull/861) merged as synthetic web prototype; [Help Desk preview slice](HELP-DESK-ROADMAP.md#hd-01-follow-up-preview-a-walkthrough-before-starting); [Freefall](https://github.com/walidboulanouar/freefall#safety) design reference only. | Desktop and 390px browser: matching preview and guide steps, cancel leaves state unchanged; stale role/school/district/version and live incidents deny Start; keyboard/axe, visible Stop/Escape, reduced-motion and missing-target fallback; no capture, provider, click simulation, background or desktop control, or writes. Preserve pupil safety Help. Flutter and production enablement separately gated. |
| P3 HD-06B (citation retrieval) | Evaluate read-only retrieval of approved, versioned Help articles with source links and a verified no-answer case. | Gated by HD-01 and explicit HD-06A security/privacy approval before any provider flow; use HD-06B contract. | Tenant/role/version and withdrawn-source denial, prompt-injection fixture, no write/tool execution or external student data; an index is not authority, cited answer must link to approved article. Compare native search before considering WeKnora. |
| P3 HD-06E (support draft) | Teacher/staff reviews a minimized support-ticket draft inside existing Help Desk. | Gated by HD-02 ticket contract and HD-06B; no provider without separate scope. | Explicit submission, correct tenant/role routing, audit event, no transcript or personal/sensitive record by default; cancellation produces no ticket. Chatwoot a reference only. |
| P3 SPEECH-02 (offline benchmark) | Compare an approved local STT candidate on synthetic or appropriately licensed adult speech and retain accuracy, latency, memory and engine/model hashes. | Existing `tools/speech-benchmark/` and [SPEECH evaluation](SPEECH-ENGINE-HARDWARE-EVALUATION-2026-11-29.md); hardware evidence owner-dependent. | Reproduce published benchmark contract, no real recordings, no egress, no microphone capture from EdOS; no language/engine approval by benchmark alone. OpenWhispr a reference; use existing whisper.cpp path where applicable. |
| P3 SPEECH-04 (staff dictation gates) | Assemble/reconcile approval and qualification packet for staff-only self-dictation. | Gated: [SPEECH-04 gates](SPEECH-STAFF-DICTATION-IMPLEMENTATION-GATES-2026-11-29.md) S04-A; consent, retention, hardware, language, destination and reviewer approvals required. | No capture or upload in this requirements PR; explicitly fail closed until gates pass. Later separate S04-B–F already documented. Never ambient/group recording, identifiable speaker inference, student/guardian speech or external fallback. |
| P3 OPS-16 (aggregate analysis) | Validate one existing authorized district aggregate report with a deterministic synthetic spreadsheet fixture and clear totals; propose new source only under existing owner scope. | Existing `operations-analytics-routes.js` and `test/integration/operations-analytics.test.js`; ENG-04 before any new source/threshold. | Reconcile totals and date ranges, existing minimum-count suppression, cross-district/school denial, no export of individual records or AI profiling, no new analytics platform. |
| P3 APP-13 (facilities project tracking) | GAP review of project/milestone tracking against existing work orders, inspections and maintenance schedules; register one concrete missing workflow only if found. | Existing APP-13/OPS-05/OPS-06, OpenProject workflow reference. | Document real gaps and owners, avoid replacing work-order records; future separate implementation needs role/tenant tests, audit and accessibility. No second project-management service. |
| P3 APP-13 / DEV-01–03 (local classroom and facilities equipment) | [Classroom equipment readiness, environmental monitoring and teacher-controlled setup proposals](APP-13-CLASSROOM-FACILITIES-LOCAL-EQUIPMENT.md): plan six separately reviewed slices; read-only first, school-owned local adapter only after security review. | Existing DEV-01 registry, DEV-03 paired teacher controls, SAFE-02 alert precedence, OPS-06 assets and APP-13 facilities queue. ENG-04 scope and actual caller audit first. No autonomous control, ambient recording, occupancy inference, broad device privileges or life-safety integration. | Synthetic fresh/stale/unknown readings; role, room, school and district denial; teacher review/cancel, approved capability and pairing expiry, active alert preemption/no stale replay, verified outcome, accessible web/Flutter and existing human work-order handoff. No hardware/cloud purchase or rollout. |
| P3 APP-02 (appointment planning) | Requirements and source-audit PR for parent–teacher appointment slots, confirmation and cancellation in the existing family/calendar experience. | ENG-04 first; Cal.com reference; confirm no overlapping capability before new ID/code. | Define allowed staff/guardian relationships, time zone/DST and double-booking negatives, authorized availability only, neutral messages and audit; no public roster, third-party calendar sync, payments or automatic booking during planning. |
| P3 INF-07 (local model feasibility) | Inventory candidate Dell/EDEN hardware and design a repeatable Linux inference benchmark with hard CPU/memory/disk bounds; [optional NVIDIA PAIR multi-node comparison](INF-07-PRIVATE-EDEN-MULTINODE-INFERENCE.md) only after a measured single-node baseline. | Gated by owner-approved hardware and private synthetic test environment; existing [pilot plan](MASTER-ROADMAP.md#current-priorities--21-december-2026-1004-pm-eastern). | Report real hardware/OS/model license/hash, time-to-first-token, steady-state throughput, resource limits and OOM behavior; no live student records, self-modifying OS, model egress or purchase. Benchmark design may precede hardware; execution requires the host. |

**Dependencies and stop rules.** #830, then the APP-03 alternatives → storyboard → offline media → optional 3D chain are sequential because they share the editor and browser fixtures. LRN-01 and LRN-04 use existing catalog/curriculum contracts; do not invent overlapping storage. HD-01 → HD-06B → HD-06E is independently gated. SPEECH-02 → S04-A eligibility is separate from lesson narration; offline synthetic teacher-approved narration is not staff capture. ENG-06 and requirements-only rows can proceed independently on disjoint files after checking open branches. Assignments to students, publication, external integrations, real records, paid hosting and production rollout are not authorized by this queue.

Before any external dependency proposal record exact repository/revision, maintenance/security, SBOM and license (including generated assets and model/data rights), data flow, role/tenant boundaries, required hardware and ongoing costs, no-egress/default-disabled behavior and rollback. Prefer original code and existing packages. No source, credentials or identifiable school information to external models/tools. No replacement SIS, marketplace, identity, authorization, emergency, or finance system. Release gates are unchanged.

### Saraev clips follow-up — 22 December 2026, 07:19 Eastern

Reviewed 30 loaded captions from [saraev.clips](https://www.tiktok.com/@saraev.clips),
not the entire account or full video transcripts. The following dispositions
refine the existing queue; they are not new permanent roadmap IDs or permission
to install third-party code. #831 is merged at `7bdc6623`; #832 (asset
manifest) and #833 (teacher alternatives) were open at this check. #834–#836
are other active slices, not work to duplicate.

| Existing family | Candidate / disposition | Next bounded outcome and proof |
|---|---|---|
| ENG-06 / HD-01 | [NOCA](https://github.com/NVIDIA/NOCA) and [security design](https://research.nvidia.com/ai-security/five-controls-help-keep-computer-use-agents-within-scope). Adapt isolated targets, stale-observation checks, reconciliation and exact approval, independent evidence. | Apply updated [.agent verification playbook](../../.agent/skills/verification/SKILL.md) to one synthetic Help/settings journey. Prove changed role/revision is refused, uncertain write does not duplicate, missing postcondition is unverified. No production access, deployment or new agent framework. |
| LRN-01 / LRN-04 | [Microsoft MarkItDown](https://github.com/microsoft/markitdown/blob/main/README.md#security-considerations), local document-to-text extraction candidate. [Fixed synthetic benchmark and acceptance matrix](LRN-01-04-DOCUMENT-MARKDOWN-BENCHMARK.md). | Compare a synthetic/public-domain PDF, DOCX or PPTX golden fixture with normalized text, retained original/provenance, headings, tables and explicit omissions. Restrict file paths, size/time/memory, parser permissions, no plugin discovery, network, archives or hosted image/audio processing. Teacher reviews before curriculum handoff; link-only if rights uncertain. Measure fidelity and token cost instead of repeating promotional numbers. Audit existing catalog and dependencies first. |
| APP-03 | [HyperFrames](https://github.com/heygen-com/hyperframes) frame-clock rendering reference; retain existing offline Manim/FFmpeg as default. | After #833 and storyboard, render one teacher-reviewed curriculum sample twice with matching frame/timing manifest, transcript/captions, still alternative, size budget and #832 provenance. No media copying, account access, telemetry, external services or unreviewed dependency. Evaluate renderer only after a measured gap. |
| ENG-06 / APP-03 | [Anthropic agent workflow guide](https://www.anthropic.com/research/building-effective-agents): bounded workers and evaluator feedback. | Reuse existing verification/arena skills and #826 scoring, not a second orchestration system. Record goal, pinned input and revision, allowed paths, actual check result, limitations and independent review; no worker may publish student materials. |
| LRN-01 | [AI-learning resources clip](https://www.tiktok.com/@saraev.clips/video/7718717731956133142): candidate high-school/CTE AI literacy sources. | Separately validate official course links, license, age/grade suitability, accessibility, no student account/data requirement; use teacher-curated resource links only. No imported lessons without rights. |
| STATE-01 / LRN-01 | [Knowledge consistency clip](https://www.tiktok.com/@saraev.clips/video/7716993880805133590): provenance and conflicting sources. | Extend existing source-review practice with jurisdiction, authority, checked date, source revision and conflict status. A newer source alone never overrides authoritative evidence; show unresolved conflicts. No private memory export or new knowledge store. |
| APP-03 | [Editable SVG clip](https://www.tiktok.com/@saraev.clips/video/7717290821896228118): defer generated vector assets until a real need. | Prefer existing deterministic vector work; if a gap is proved, test one teacher-owned diagram for labels, geometry, rights, active SVG/remote references and accessible text. No unreviewed model installation. |

Skip tools that weaken consent/safety, route private source or secrets to
unapproved providers, automate social publishing, clone identities, or read
unrestricted chat history. The first four rows have primary project or
research references; the last three are candidate directions, not validated
components. No external tool, license, accuracy, performance or commercial
use approval is asserted. The existing staging and security gates remain
unchanged.

### 22 December evening follow-up — owner-shared capability references

Planning snapshot against main `426156cf`; #867 lesson exports, #869 synthetic evaluation and #870 safe walkthrough roadmap are merged. #863 and #865 were reconciled with main `cb021ece` and remain under independent CI review; #872 end-of-day model, #873 district Morning Brief API and #874 risk-review skill are open drafts, not deployed. Re-check exact heads and open work before each implementation. These references are ideas for original EdOS slices, not permission to install tools, send outreach, buy hosting, ingest content or enable live agents.

| Existing roadmap family / priority | Proposed next PR and dependencies | Acceptance evidence / limits |
|---|---|---|
| P1 LRN-01 / APP-03 | Teacher-curated source discovery expansion from the [Dominion resource-list panel](https://www.tiktok.com/@domwon2020/photo/7707109458865933599). Reuse Lesson Studio's existing source collections (#867), eleven subject starters (#830) and catalog/source manifest work. Initial sources below; no scraper or new search provider. | One reviewed source per relevant subject, exact title/URL/edition or dataset revision, checked date, rights notice, accessibility and age appropriateness. Teacher chooses source and reviews original activity, answer key and student preview; print and offline alternatives. Link-only unless item rights and intended use are verified. Refuse unknown rights, unsafe links, unlicensed copies and private credentials. |
| P2 FIN-09 / FIN-11 | School community-resource funding opportunities inspired by [Sellbird](https://github.com/ethanplusai/sellbird). ENG-04 scope first: public grant, business or nonprofit partner opportunity, eligible school need, deadlines, source and draft review. Reuse existing grants and fundraising workflows; distinguish discovery from award, expenditure and accounting. | One synthetic school supply need and public opportunity, documented eligibility/source/date, review queue and district isolation. No harvested private contacts, student/family details, mass messaging, automatic sending, collection of payments, bid/award commitment or integration with external outreach tools. Independent authorized staff reviews any future correspondence. |
| P3 INF-07 / ENG-06 | Private EDEN agent-runtime evaluation from [Hermes Agent](https://github.com/NousResearch/hermes-agent) and the [Shiva Tech Bytes caption](https://www.tiktok.com/@shiva.bytes/video/7720041214510157069). First measure owner-approved Dell hardware, isolated Linux/Compose and local model feasibility; then test one non-consequential role-scoped scheduled workflow. Map verified closeout/reconciliation (#872), Morning Brief (#873), and evaluation gate (#869) into the existing service architecture. | Prove fixed resource bounds, restart recovery without duplicate action, stale/foreign scope refused, no provider fallback or outbound private data, no unbounded terminal/Telegram bridge. Gate by INF-03 private staging, approved identity, model/license and hardware/security review. Capture pinned model, memory, latency, recovery and direct costs; no hardware or free-service guarantee. |
| ENG-05 cost gate | [CentriX AI tools pyramid](https://www.tiktok.com/@centrix.ai/photo/7714543844582378804) suggests selecting tools by function rather than subscriptions. Reuse native EdOS provider gateway, workflows, knowledge, lesson media and existing UI design system; no second application builder, orchestrator or separate knowledge store without measured gap. | Before any dependency proposal compare existing native path, local candidate and external service using #869 where applicable; license, operating cost (including electricity/hardware/model usage), accessibility, CPU/RAM, data-flow, rollback and no-egress/default-off. No paid subscription, external source upload or blanket recommendation derived from the infographic. |

#### Architecture and free-tool selection (additional owner references)

The [p0kkung modern AI stack caption](https://www.tiktok.com/@anbu6512/photo/7713758748707228948) distinguishes model, agent framework, retrieval, embeddings, MCP, security, observability, memory, agent, workflow automation and vector storage. Do not adopt a package for every layer. The first ENG-06 follow-up is an exact-head inventory and gap matrix: existing `src/ai/gateway.js` governs role/use-case/budget and records usage; `src/ai/providers.js` implements default local template responses (not a verified local LLM) and gated external routing; `docs/AI-PROVIDER-EGRESS.md` documents the staff gateway's distinct egress boundary. Inventory Christie, EDEN, source retrieval, metrics, scoped persistence and tool contracts separately. Mark embeddings/vector store/MCP or durable orchestration as unverified until actual callers and tests establish a need. Preserve local deterministic answers, tenant authorization, budget/egress, redaction, independent evaluation and human approvals; do not expose a broad tool gateway or persist learner conversations for retrieval. An architecture diagram is not proof that a layer operates.

The [AI-assist free-tools panel](https://www.tiktok.com/@aiassist8/photo/7707388750183075094) is a cost-saving candidate list, not a licensing or security audit. Prefer local tools with already-approved inputs: LibreOffice for independent RTF/DOCX readback and classroom accessibility checks; Audacity for teacher-owned offline audio preparation; Inkscape and Blender/FreeCAD for original diagrams and lightweight technical/CTE assets; OBS remains a separate consent-controlled existing recording workflow. LibriVox and freeCodeCamp are candidate teacher-selected links only after exact resource, rights and suitability review. Evaluate one narrow, synthetic fixture at a time; reject unapproved cloud converters, credential forwarding, private school records in creative tools, ambient recording, and automatic uploads. No installed tool, free commercial-use grant or savings verified.

#### Source shortlist (link-first; individual items still require review)

| Source and official terms | Subject application | Rights / review |
|---|---|---|
| [OpenStax](https://openstax.org/) · [terms](https://openstax.org/tos) | Mathematics, science, economics, computing and health | Determine licensing on the specific book/edition and asset. Current publisher guidance describes many books as noncommercial/share-alike; others differ. Do not assume unrestricted redistribution, marketplace sales, or AI training. |
| [MIT OpenCourseWare](https://ocw.mit.edu/) · [terms](https://ocw.mit.edu/pages/privacy-and-terms-of-use/) | Advanced science, math, engineering, computing and career-technical preparation | Noncommercial/share-alike conditions and third-party exceptions; link first; select age-appropriate segments and original instructor-created activities. |
| [Europeana](https://www.europeana.eu/) · [rights statements](https://pro.europeana.eu/index.php/page/available-rights-statements) | History, visual arts, music and literature | Per-object rights statement and provider record control reuse; public-domain/CC0/CC-BY candidates only after verification. |
| [DOAJ](https://doaj.org/) · [terms](https://doaj.org/terms/) | Teacher research and advanced scientific literacy | Index metadata is separate from article license. Teacher selects and checks original publisher article, review status and license. |
| [PubMed](https://pubmed.ncbi.nlm.nih.gov/) · [disclaimer](https://pubmed.ncbi.nlm.nih.gov/disclaimer/) | Health and science information literacy | Citation discovery, not a blanket full-text or abstract reuse license. Teacher reviews evidence quality, age fit and specific rights; no clinical advice. |
| [World Bank Open Data](https://data.worldbank.org/) · [dataset usage terms](https://data.worldbank.org/summary-terms-of-use) | Statistics, geography, social studies and economics | Check each indicator's metadata, data provider, license and revision. Original graph/activity can use approved public aggregate data with attribution. No identifiable data or school-level student analytics. |

Existing Gutenberg, Smithsonian, National Archives, Khan Academy and TED-Ed remain in Lesson Studio. Search indexes and paywalled pages are researcher discovery only; stock media requires per-asset review and a real educational use. Do not add unauthorized ebook repositories or bypass paywalls. The infographic's complete list was not individually vetted, and no source is cleared for content copying simply because it is labeled free. The existing pilot and release gates are unchanged.

### 22 December late-evening follow-up — visual craft, Mascot Wars and role-specific agent tools

Planning snapshot against main `cc4a3a37`. #537 (static School Avatar Creator specification), #539 (deterministic static avatar model), #841 (authored local Rive assets), #857 (offline lesson motion export), #867 (editable lesson/source exports), #869 (agent evaluation gate), #872 (closeout model), #873 (Morning Brief API), #874 (risk review skill) and #875 (evening roadmap) are merged. None of these establishes a deployed game, a live agent with new tools or a school-approved character rig. #878 is a separate dashboard PR; recheck its status and overlapping files before implementation. The owner's proposed **Mascot Wars** is scoped below as friendly school-spirit and curriculum challenge competition (working assumption; rules and eligibility need ENG-04 review). It is not a combat simulator or a requirement to share student records.

#### Design and school character delivery queue

| Priority / proposed slice | Smallest next PR and dependencies | Acceptance evidence / stop rules |
|---|---|---|
| P1 UI-03 / UI-EDOS-THEMES-01 — visual patterns | Borrow hierarchy from [Magic UI Bento Grid](https://magicui.design/docs/components/bento-grid), active tabs and cards from [Aceternity](https://ui.aceternity.com/components/tabs), restrained [Motion Primitives disclosure](https://motion-primitives.com/docs/disclosure) and [React Bits](https://reactbits.dev/) interactions. Inventory current web/Flutter views and owner-owned theme picker first; use `design-tokens/eduos-tokens.json`, generated theme tokens, existing semantic components, CSS and Flutter transitions. No React/Tailwind migration. | One real role workflow, before/after screenshots at 320, 390 and 1280 CSS px (and native Flutter equivalents), full keyboard/focus and 44px targets, axe, light/dark/high-contrast/forced-colors, large text/reading spacing and reduced motion. No hover-only information, layout shift, animated numbers hiding real data, or decorative motion in emergency/lockdown screens. Compare exact-head performance and bundle size. |
| P1 UI-02 — school mascot authoring foundation | Audit `public/eduos-branding.js`, `public/eduos-school-avatar-model.js`, `src/branding-images.js`, `db/011_school_branding.sql` and #537/#539. Finish missing static avatar integration before building an explicitly separate, versioned school-approved pose pack (idle, greeting, celebrate, help, explain). Preserve the existing published school identity, colors, role-scoped draft/publish/restore and safe fallback. Use #841's local Rive/SVG runtime and `mobile/flutter/assets/branding/eduos_mascot.rig.json` as references; arbitrary uploaded artwork is not assumed riggable. | Synthetic school A/B and district default: rights/source, size/type, safe fixed asset schema, school-scoped editing, preview then publish, rejected draft/foreign asset, asset revocation/restore, static/reduced-motion mode and web/Flutter parity. No active SVG, remote fetch, faces, student likenesses, automatic rigging or third-party upload. Review Rive asset rights and watermark independently; no paid account required for the fallback. |
| P2 APP-03 — character scene builder | Extend the existing teacher storyboard and #857 deterministic local media export with selected approved mascot poses, scene order, caption/narration text, duration, framing (wide/medium/close/overhead), timing/spacing, anticipation/easing, pause and printable stills. [Animation Mentor](https://www.animationmentor.com/resources/ebooks/), [Adobe animation principles](https://www.adobe.com/creativecloud/animation/discover/principles-of-animation.html), [Motion](https://motion.dev/docs), [Anime.js](https://animejs.com/documentation/), [Theatre.js](https://github.com/theatre-js/theatre) are workflow references; use existing native renderer first. | One teacher-reviewed original mascot lesson, deterministic frame/pose/asset/caption manifest, matching replay, content and age review, no answer-key leakage, accessible pause, transcript and printable alternative, no external runtime or automatic publishing. Compare at most one optional timeline library to the native implementation only if a measurable gap remains. No unlicensed book/media copies, voice cloning or classroom capture. |
| P3 APP-03 — optional 3D lesson scene | Use [Spline glTF/GLB export](https://docs.spline.design/exporting-your-scene/files/exporting-as-gtlf-glb) and [scene optimization](https://docs.spline.design/exporting-your-scene/how-to-optimize-your-scene) as authoring references; existing offline asset manifest and roadmap 3D slice remain controlling. [FreeMoCap](https://github.com/freemocap/freemocap) is deferred offline production research only. | One original/rights-cleared static/animated lesson object without remote URLs or scripts, fixed model/texture size and measured mobile frame/load budget, no student imagery, tracking, motion capture or hosted embed; identical teaching information in annotated still/print alternative. |
| P2 Mascot Wars — MW-01 (proposed feature identifier; requirements first) | Define optional school-controlled, age-appropriate mascot challenge mode for math, reading, science, trivia, creative projects and school-spirit events. First scope: one synthetic school, staff-selected challenge and age band, authored mascot preview, solo/team participation, deterministic scoring based only on challenge results, and teacher review. Mascot presentation is playful and non-injurious; no realistic violence, humiliation or chat. Existing school authorization and publication lifecycle govern the experience; no parallel identity store. | ENG-04 requirements and threat/data-flow review; specify age bands, staff moderation, opt-out, accommodations, fairness, scoring/ties/reset, anti-cheat, teacher approval and no financial incentives. Two identical synthetic runs have identical scores. No purchases, wagering, loot boxes, advertising, student names/photos/grades/attendance, hidden profiling, or points from real safety/discipline events. |
| P2 Mascot Wars — MW-02 (local prototype) | After MW-01 and approved pose pack: playable school-local browser challenge with two fictional or approved school mascots, curriculum prompts, visible rules, clear progress, cooperative and solo options; accessible static mode; native Flutter parity in a separate slice. Use only teacher-approved questions/assets and a bounded deterministic rules engine; allow staff to preview, start, pause, end and retire the challenge. | Replay tests for valid/invalid answers, ties, duplicate submissions, timeouts, role/tenant denial, no score from AI narration, reduce-motion and keyboard tests, 320px phone and desktop. No new live student identity store, public leaderboard, automated enrollment, external AI or real-time chat. Prefer synthetic fixture; operational rollout requires separate review. |
| P3 Mascot Wars — MW-03 (opt-in school rivalry) | Only after local accessibility, authorization and privacy evidence: consider school-v-school, teacher-moderated leagues and events with an explicit agreement by participating school/district authorities. Reuse the existing district federation governance; ENG-04 determines what aggregate challenge/team result can be released and whether federation is necessary. Not the Classroom Exchange, not a gradebook, not a real athletic official record. | Both schools opt in; withdraw/expire and deny unrelated school/district; server-authoritative scoring, replay/idempotence, approved mascot rights, safe display names, published challenge versions, minimum-cohort/suppression rules or fictional school-only totals; no individual results, identities, rosters or identifiable small groups leave the school. No public ranking by default. Pause on incident; staff-approved review and end-of-day evidence. No live inter-district exchange until separate approval. |

#### ENG-06 / INF-07 — tools for all existing EdOS agents

Do not confuse visual identity, a simulated routing event, a deterministic local answer and a deployed agent with tool authority. `src/agent-events.js` routes Christie/Aurora/Helios/Vulcan categories; `src/ai/gateway.js` gates the separate staff use cases; `src/ai/providers.js` names Elizabeth, Leo and Edison. `docs/ENG-06-AGENT-SUPERVISION.md` and `docs/HELP-DESK-AGENT.md` define stricter per-agent boundaries. Extend ENG-06's existing capability registry, independent verification and closeout adapters, not a second tool gateway or shared unrestricted memory. All rows below are proposed, not current permissions.

| Agent / existing lane | Candidate tool workflow (ordered after inventory) | Evidence and explicit limits |
|---|---|---|
| Christie — universal intelligence / approved-content tutor | Approved curriculum and resource search, cited explanation/lesson-reference lookup, age-appropriate study practice and teacher review; route district questions only to authorized specialist context. | Separate pupil tutoring and staff role gates; cite approved source and refuse unavailable/foreign content, no learner profile, grade changes, answer-key exposure or raw transcript sharing. |
| Leo — lesson design | Reuse `src/ai/leo.js` and `leo-template.js`, Lesson Studio's reviewed source collection, draft comparison, storyboard, offline render/export and mascot scene proposals. | Local deterministic draft first; provenance, existing school-leader approval and teacher review remain mandatory. No automatic assignment/publication or learner-specific predictions. |
| Elizabeth — language analysis/writing feedback | Existing `writing_feedback` staff gateway; add rubric-aligned revision/draft comparison and accessible printable review through approved input. | De-identify writing, teacher verifies rubric and suggested edit; no auto-grading, authorship detector or student-record access. |
| Edison — operations analysis | Existing `ops_brief` / `ops_trends`, `docs/LEO-EDISON.md`; read-only chart and exception summary from authorized aggregate snapshots; use Morning Brief references where allowed. | Preserve suppressed/null values, distinguish zero/unavailable, date and scope; no fabricated totals or individual inferences, no operational writes. |
| Aurora — school operations | Authorized aggregate attendance/coverage and checklist review, exception queue and next-day school-local proposals using closeout model. | No automatic attendance edit, staff assignment, student names or incident status change; synthetic interrupted-run and cross-school negatives. |
| Helios — infrastructure | Existing approved EDEN health/status and capacity evidence, software-inspector inventory, local diagnostic references and ticket draft. | Read-only allowlist, no remote desktop, network scan, credential disclosure, device/access/configuration change or live remediation. |
| Vulcan — platform operations | Authorized work-order and release-evidence review, exact-build health/checklists, reconciliation and proposed follow-ups. | Independent outcome references, no automatic purchase, deployment, service change or privileged shell. |
| Dedicated Help Desk Agent (HD-06) | Published knowledge search, allowed diagnostic lookup, preview/Start/Stop guidance, draft ticket and explicit human escalation. | Separate identity from Christie; preserve reviewed article links, exact role/context, manual interaction and explicit submit. No screen capture/control or unapproved conversation transfer. |
| EDEN / local runtime (INF-07) | Candidate local provider bench on owner-approved Linux Dell: [Ollama](https://docs.ollama.com/faq), [Qwen3](https://github.com/QwenLM/Qwen3) 0.6B then 1.7B; inspect exact [model cards](https://huggingface.co/docs/hub/model-cards), license and checksum. Reuse existing local template fallbacks, tenant-isolated storage and governed network boundary. | Synthetic fixtures only; test memory, cold start, CPU latency, throughput, quality, stop/restart/egress and budget. Reject oversized/unapproved models, silent provider fallback, private data/model training, unbounded agent tools. No hardware/hosting or cost claim. |

**Agent PR order:** (1) ENG-06 F: inventory each existing agent, exact entry points, permitted role/use case, input projection/output, applicable source and current tests. (2) Extend the existing pure evaluation gate (#869, `scripts/score-agent-evaluation.js`) to cover additional verified named staff agents only with an explicit scope and synthetic baseline/candidate fixtures; compare correctness, provenance, latency/cost and unchanged safety invariants. (3) One typed, read-only tool adapter at a time, deny unknown/foreign/stale scopes, recheck permissions and independently verify outcomes. (4) Per-agent bounded closeout (#872), human-reviewed next-day proposals and accessible role-scoped review surfaces; no stop of active safety response or ordinary pupil tutoring. (5) Only then evaluate a local optional model/runtime on private synthetic staging; separate permission, data-flow, retention, provider/license and rollout review. Existing funding, transport, safety, health and other role lanes use this same inventory process; do not invent a named agent or give an agent access simply because a feature exists.

References: [Atlas Growth component panel](https://www.tiktok.com/@atlasgrowth.co/photo/7701444346159140129), [Jack Roberts motion/chart reference](https://www.tiktok.com/@jackroberts____/video/7706188024962420001), [camera framing reference](https://www.tiktok.com/@sferro21/video/7719601540780035350). Use references as design patterns rather than copied assets or third-party instructions. The above is a requirements queue only; source license and school approval are per item. No packages, live models, student data, shared game service or code execution are authorized by the roadmap itself.

### 23 December 2026 — EDEN voice assistance and private translation

Owner direction: learn from [OpenUltron](https://github.com/codeWithNitish01/OpenUltron) and [LibreTranslate](https://github.com/LibreTranslate/LibreTranslate); translation is enabled by an administrator during family or child setup. These are proposed build slices, not deployed capabilities. Reuse I18N-01 (#569, #572, #695), HD-01, SPEECH-02/04, INF-07 and ENG-06; do not introduce a second agent platform or bypass their existing approvals. The references have different licenses (Apache-2.0 and AGPL-3.0 respectively); review exact component/model licenses and obligations before integration.

| Ordered PR slice | Proposed scope | Acceptance / stop criteria |
|---|---|---|
| P1 I18N-01 — administrator-controlled translation setup | Extend existing family/child onboarding and person-level language preference: authorized school/district admin explicitly enables or disables translation for each family or child and selects the preferred supported language; preserve independent guardian/child preferences and existing locale settings. Default off pending explicit enablement; no mass enablement. Family can request a correction. Document scope, precedence, revocation, audit and handling of siblings and shared guardians. | Synthetic web and Flutter journeys create/edit/read settings, denied role and cross-school/district, sibling isolation, stale setting and disablement, supported-language validation, access to original, keyboard/screen reader and RTL/fallback. Reuse existing onboarding authority, server authorization and RLS; no real family records or external provider. |
| P2 INF-07 / I18N-01 — isolated EDEN translation benchmark | Evaluate LibreTranslate/Argos as a separately isolated, optional local service. Start with synthetic English–Spanish notices and lesson text; record model/version/hash/license and compare human-reviewed meaning, names/placeholders, numbers, dates, negation, latency and CPU/RAM/disk on approved Dell hardware. Expand language pairs only after qualification. | No public endpoint, no unapproved egress, no source or school data sent out, no request/result text logging or caching, bounded input/queue/concurrency/time, unsupported pairs and unavailable service fail visibly; no silent cloud fallback. Verify offline restart, zero outbound requests, secure service identity, health and resource limits. Separate license/operations approval before service deployment; no new dependency in this roadmap PR. |
| P2 I18N-01 — governed translation surfaces | After setup and benchmark gates, introduce a role-scoped adapter in EDEN that respects the enabled person and current context; start with approved synthetic school notices, then teacher-owned lesson drafts, family communications, Help and transport/nutrition content in separate reviewed slices. Original always accessible, machine translations labeled; teacher/staff review before publishing consequential text. SafetyOS uses human-reviewed versioned emergency translations only, never a live translation dependency. | Verify same source/version and target-language selection; language preference does not broaden content authorization. Cross-tenant/role denial, revocation, incorrect or missing translation, stale source, placeholders, RTL/accessible web and Flutter views and no retained raw text. Never auto-send, auto-publish, interpret legal/medical/disciplinary decisions or delay an emergency notice. |
| P2 HD-01 / ENG-06 — EDEN voice-command preview | Adapt OpenUltron's voice interaction and interruptible assistance patterns to EdOS-native, allowlisted staff actions, initially using typed synthetic speech transcripts only. Preview the proposed in-app manual walkthrough (or draft), require explicit Start/confirmation for any consequential action, keep text input and a visible Stop/Escape. Use existing role-scoped tool registry, review and closeout; Castle enforces scope and records redacted evidence. | Deny unknown intent, unauthorized role/school, stale session or guidance version and injection in transcript or tool results; cancellation/timeout, keyboard and screen reader, original text editable, no hidden execution or writes. No OS-level input automation, remote desktop, screenshots, background microphone, biometric voice identity, external fallback or student audio. |
| P3 SPEECH-02 / SPEECH-04 — optional staff voice input | Only after existing speech qualification and staff dictation approval gates and the text-preview slice: compare local push-to-talk speech recognition and optional read-aloud on owner-approved synthetic/licensed adult material. Explicit microphone consent per session, visible capture indicator and immediate Stop; text-first alternative and staff review. EDEN local only and bounded to authorized EdOS context. | Prove synthetic recognition quality, latency, memory, narrow permissions, cancel/discard and no replay after restart, no ambient or group/student capture, no raw audio retention or third-party egress, no voice biometrics, no automatic command execution. Do not enable on family/student devices through translation accommodation. |

**Sequence:** administrator setup contract → synthetic private translation benchmark → one reviewed translation surface at a time. The synthetic voice-command preview may proceed independently after HD-01/ENG-06 checks; live microphone is separately gated by SPEECH-02/04. No purchase, app installation, provider registration, actual school data, or deployment is authorized by this roadmap. Reference: [LibreTranslate configuration](https://docs.libretranslate.com/guides/installation/), [OpenUltron security assessment](https://github.com/codeWithNitish01/OpenUltron/blob/main/SECURITY-ASSESSMENT.md) (maintainer-reported, not independent assurance).

### 23 December 2026 research intake follow-up — remaining proposed ideas

The owner's 23 December 2026 caption-based research report covers Saraev Archive clips and Cameo visual references and is pinned to `dd10ef7b`. The linked videos, repositories and licenses have not been verified. Outside tools are references to evaluate, not dependencies. Every idea below is proposed, not built. Only Adapt and Evaluate items are included. Reject and Defer items are omitted. The external skill intake safety check is tracked separately as ENG-06 skill intake. Existing priorities, gates and human-approval rules are unchanged. Nothing here authorizes installing packages, connecting providers, spending money or using school data.

| Existing roadmap item | Proposed idea (not built) | Evidence and limits |
|---|---|---|
| P1 APP-03 (storyboard) | Let teachers comment on scenes, undo revisions and resume from revision history. Before export, give teachers a quality sheet to check scenes, captions, rights and version. | Clips 3, 52. ContentSkills and Scarlet are editor references only. Extend the existing storyboard and #867 exports. Reuse caption exports for transcripts and subtitles. Keep replay deterministic. No duplicate hosted platform, social publishing, remote asset fetching, voice cloning or pupil recordings. |
| P2 APP-03 (offline motion export) | Suggest excerpts and captions only from approved local recordings the teacher owns. The teacher chooses what to use. Follow one clear narrative arc with consistent original characters. | Clips 2, 5, 20, 25. Offer interactive scenes such as scroll stories only with an accessible static alternative. Respect reduced motion. No scraping, automated social publishing or copying third-party media. |
| P2 APP-03 (3D learning object) / MSW-11 CTE production | Later, offer optional teacher presets for lesson and mascot illustrations. Styles include exploded assemblies, cross sections, labeled anatomy, isometric and top-down views, six-view object references, scale comparisons, material close-ups, mascot turntables, paper or plush concepts and model-kit assembly steps. | Cameo visual references and clips 68, 70. Make first-party presets visible to teachers, with no hidden commands. These are illustration directions only, without validated geometry, engineering drawings or certifications. Preserve approved mascot identity and poses. Require clear labels, subject-matter review and diagrams that print well in monochrome. Use original artwork only. No copied prompt cards, artwork or brand assets, claimed product affiliations or pupil likenesses. |
| P2 LRN-01 (source manifest) | After the source catalog audit, evaluate Openverse as a reference for finding media by link and checking rights. | Clip 68. Record the original publisher URL, item-level license and attribution. Exclude personal data and items with uncertain rights. No automatic ingest or redistribution. |
| P3 HD-06B (citation retrieval) | Check answers to common school questions against approved, versioned Help articles using synthetic questions only. | Clip 6, OpenAEO question audit concept. No marketing or SEO audits or scraping. HD-06B gates remain unchanged. |
| P1 ENG-06 (verification and handoff) | Have people review plans and diffs before consequential work. Compare plan revisions, reject stale approvals and record explicit sign-off. Explain each change in plain language with supporting code evidence. | P1 candidate from clips 56, 71. Plannotator is a UI reference only. Keep PR review as the source of truth. Use a read-only trial with synthetic data. No hooks that read private sessions or send diffs to outside services. |
| P1 ENG-06 (bounded measurement) | Benchmark command-output compression by comparing raw logs with bounded summaries. Evaluate RTK as a reference. | Clip 9. Review the exact distribution's license before any use. Retain full raw output. Summaries must preserve exit status, assertions, stack traces, paths, line numbers and every failed test. No API proxy, telemetry, silent filtering or credential sharing. |
| ENG-06 agent memory / STATE-01 LRN-01 provenance | Limit agent reference notes to approved sources within scope. Record provenance, human review and expiry for each note. | Clip 16. No raw student conversations, broad shared memory or new knowledge store. |
| Privacy / Health Office boundaries | Keep health data out of agent training and retrieval. | Clips 59, 60. Their platform-policy claims are unverified. EduOS makes no compliance claims without documented evidence and review. |

## What every PR must carry

| Area | Evidence |
|---|---|
| Database | New migration only; compatibility with existing rows; migration order in the PR |
| Security | Forced RLS, least-privilege grants (column-level UPDATE, no DELETE unless reviewed), fixed `search_path` and `REVOKE … FROM PUBLIC` on functions |
| Authorization | Positive tests and **negative** tests: other roles, other schools, other districts, other families; direct SQL as the runtime role |
| API | Strict input validation (400, never 500), CSRF on writes, limiter after `requireSession`, IDs-only audit events |
| Web | Functional test and the axe smoke test; `DESIGN.md` checklist |
| Flutter | Matching native screen and Dart tests (`phase7_reliability_test.dart`) |
| Privacy | Cross-school and cross-family denial; no sensitive words in notifications |
| Operations | Failure behaviour, logging without PII |
| Release | Migration order, rollout and rollback notes; upgrade guide and CHANGELOG |

## Who can take a row

- **Agent:** backend, database, tests, and (owner decision, 11 December 2026) web and Flutter screens. A screen PR still follows `DESIGN.md`, adds a browser smoke check and a Dart test, and is reviewed by the owner before merge. Rows below marked "Owner (screens)" were written before that change and may now be taken by an agent.
- **Owner:** repository settings, signing keys, hardware, vendors or independent reviewers, and the final review of every screen PR.
- **ENG-04 first:** scope and privacy review with the owner before any code.

## Wave 0: finish work already under way

| # | ID | PR scope | Depends on | Acceptance test | Who | Status |
|---|---|---|---|---|---|---|
| 0.1 | TRN-02 | Driver reassignment API and DB guard | — | `transport-driver-assignment.test.js` | Agent | **#416** |
| 0.2 | OPS-10 | Slice 1: confidential meal-price category | OPS-09 slice 1 | `meal-eligibility.test.js` | Agent | **#417** |
| 0.3 | TRN-03 | Negative tests: who may not assign or revoke a rider, through the API and direct SQL | — | `transport-rider-authorization.test.js` | Agent | **#419** |
| 0.4 | TRN-07 | Vehicle inspections against real PostgreSQL as the runtime role | — | `transport-vehicle-inspections.test.js` | Agent | **#420** |
| 0.5 | TRN-02 | Driver schedules (which runs a driver covers on which days) | 0.1 | schedule integration test with conflicts and negatives | Agent (API), Owner (screens) | **#427** |
| 0.6 | TRN-02 | Web and Flutter assignment screens | 0.1, 0.5 | browser smoke + `operations_screens_test.dart` | Agent (owner review) | **#581** (merged): route driver, weekly plans and coverage screens on the Transport tab (web) and Manage bus drivers (Flutter); no API, database or permission change |
| 0.7 | TRN-GPS | Driver-controlled active-run sharing in the Flutter driver app, under TRN-GOV | TRN-GOV | Dart test: shares only during the driver's in-progress run | Owner (separate review) | Planned; phone sharing plan in review (`docs/TRN-GPS-DRIVER-SHARING-REQUIREMENTS.md`) |
| 0.8 | TRN-ETA | Guardian arrival-notice screens and preset control; #441 corrected an arrival exception note but did not deliver the screens | 0.7 | browser + Dart tests | Owner | Planned; phone sharing plan in review (`docs/TRN-GPS-DRIVER-SHARING-REQUIREMENTS.md`) |
| 0.9 | TRN-08 | Dismissal and transport crew screens (web, Flutter) | `db/227` | browser smoke + `dismissal_crew_screen_test.dart` | Agent (owner review) | **#582** (merged): principal names and removes crew members and the superintendent views a school's crew (Transport tab, web and Flutter); SROs, counselors and secretaries get a Dismissal tab with student lookup and the crew's screens; no API, database or permission change. **#583** (merged): once reunification starts, a named crew member opens the pick-up line from the Safety screen, as a teacher does. **#589 (merged):** the Flutter app had no tabs for school secretaries, so they now get Staffing, Dismissal and Messages there, and the pick-up line when named to the crew; gift accounts stay on the web |

## Wave 1: complete the role applications

| # | ID | PR scope | Depends on | Acceptance test | Who |
|---|---|---|---|---|---|
| 1.1 | APP-09 | Library integration tests on real PostgreSQL (catalog, circulation, school scope) | — | `library-circulation.test.js` (integration) | Agent (**#424**) |
| 1.2 | APP-09 | Reservations, overdue notices, reading programs | 1.1 | integration test with family and cross-school negatives | Agent (API: 1.2a hold queue **#425**; 1.2b family notices **#426**; 1.2c reading log **#428**); screens: holds and overdue notices on the library desk (web and Flutter) **#584**; reading log (web and Flutter: the learner's own, each family's read-only view, the principal's and superintendent's student search, book grade levels for library managers) **#585**; librarian student search for the reading log (owner decision, 11 December: their own school, name and grade only) **#586** |
| 1.3 | APP-13 | Facilities inspections and preventive-maintenance schedules | OPS-05 | integration test | Agent (API: schedules exist in `db/029`; 1.3a inspections **#430**); screens (web and Flutter: principals and maintenance record inspections, needs work opens a work order; principals keep facilities schedules and create due work orders after a question; district roles read both) merged in **#587** |
| 1.4 | APP-13 | Maintenance parts inventory and work-order assignment | 1.3 | integration test | Agent (API: assignment exists; parts inventory **#431**); screens (web and Flutter: principals and maintenance keep parts as received, used on a work order or counted; principals assign open facilities work to maintenance at their school; district roles read both) merged in **#588** |
| 1.5 | APP-04 | Principal discipline management | ENG-04, 2.10 | integration test | ENG-04 first |
| 1.6 | APP-05 | Vice principal delegated discipline | 1.5 | integration test | ENG-04 first |
| 1.7 | APP-07 | Medication administration record and authorization | ENG-04 | integration test with read log | ENG-04 first |
| 1.8 | APP-03 | Teacher intervention and reporting views | OPS-14 | integration test | Agent (API), Owner (screens) |
| 1.9 | APP-01 | Learner-facing accommodations view | LRN-07 | integration test | ENG-04 first |
| 1.10 | APP-02 | Multi-child family finance and Flutter activities parity | — | Dart test | Owner |
| 1.11 | APP-14 | IT access reviews (API) **#429** and Flutter device/integration screens | — | integration + Dart tests | Agent (API), Owner (screens). **#616 (merged):** Flutter Apps, Classroom devices and Data links tabs for district IT (`it_admin_screens.dart`, `it_admin_screens_test.dart`); approvals and turning a data link off on the phone, setup on the web |
| 1.12 | APP-15 | Substitute shift submission, lead confirmation and handoff PII screening | OPS-02 | integration test | **#443 merged**; production rollout evidence remains |

## Wave 2: school and district operations

| # | ID | PR scope | Depends on | Acceptance test | Who |
|---|---|---|---|---|---|
| 2.1 | OPS-03 | Employee onboarding and offboarding checklist screens (access changes remain in access reviews) | — | `employee-checklists.test.js` + browser smoke + Flutter widget test | **#458 API/DB and #555 web/Flutter screens merged** (`db/262`); checklist does not itself grant/revoke access; operational acceptance remains |
| 2.2 | OPS-04 | Staff credentials and certification expiry tracking | 2.1 | `staff-credentials.test.js`, `credential-reminders.test.js`, browser smoke + `operations_screens_test.dart` | **#459 credentials, #462 reminders and #556 web/Flutter screens merged** (`db/263`–`db/264`); broader operational acceptance remains |
| 2.3 | OPS-06 | Equipment and asset inventory | — | `school-assets.test.js` + browser smoke + Flutter widget test | **#434 API/DB and #558 web/Flutter screens merged** (`db/245`); broader inventory workflows and operational acceptance remain |
| 2.4 | OPS-07 | Purchasing requests and approvals | FIN-13 | `purchase-requests.test.js` with distinct initiator/approver/reconciler, vendor selection, tenant negatives and direct-SQL immutability | Agent (API/DB), Owner (screens) | **#563–#565, #568, #571 and #576 merged; slice 2 screens in review (web `VIEWS.purchasing`, Flutter `purchasing_screen.dart`)** |
| 2.5 | OPS-08 | School supplies and resource requests | 2.3 | `school-supply-requests.test.js`, browser smoke "OPS-08" | Agent (API: request, decide, fulfil, cancel built, `db/270`; active vice-principal delegation `db/275`, **#523**; manual purchasing link **#577**; web screens **#960**; phone screens in review) |
| 2.6 | OPS-09 | Web and Flutter meal registers and daily counts implemented. Production rollout evidence remains | #228 | browser + Dart tests | Owner |
| 2.7 | OPS-10 | Slice 2: meal prices per school and service, by category, set by the district | 0.2 | `meal-prices.test.js` | Agent (**#421**) |
| 2.8 | OPS-10 | Slice 3: meal accounts (deposits by lunch staff and district; a charge per served meal; balance may go negative; neutral family notice) | 2.7 | `meal-accounts.test.js` | Agent (3a: ledger, charges and deposits, **#422**; 3b: family notice, **#423**). Web and Flutter account interfaces implemented. |
| 2.9 | OPS-10 | Slice 4: claim counts by category, and how a category was determined | 2.8 | integration test | ENG-04 first |
| 2.10 | OPS-13 | Discipline and behaviour records (never scoring or prediction) | ENG-04 | integration test | **#442 requirements brief merged**; open questions remain; no implementation. Resolve ENG-04 scope before code |
| 2.11 | OPS-11 | Before/after-school programs and field trips | — | integration tests for programs, trips, fees, roll, missing-child alerts, movements and volunteers | **#437, #439, #450–#453, #455–#457 merged:** enrollment, trips/permission, fees/waivers (records only), daily roll, missing-child escalation, drop-off/pick-up, volunteer role/roster/roll/drop-offs. Remaining: fee collection via commerce, volunteer eligibility from grades/age, volunteer pickup, club-only movement controls and web/Flutter screens |
| 2.12 | OPS-12 | School events and activities | — | integration test | **#435 merged**: API, DB, web and Flutter audit; two event-route bugs fixed. Production rollout evidence remains |
| 2.13 | OPS-15 | District budgets and financial reporting | FIN-02 | `district-budget-report.test.js` | Agent (API: slice 1 — read-only district budget report for one fiscal year, district-wide superintendent only; web and Flutter cards on Budgets built), Owner (screens) |
| 2.14 | OPS-16 | School operational analytics (aggregates only, no individual profiling) | — | `operations-analytics.test.js` | Agent (API: facilities and meal-service counts **#483**, supply-request counts **#526**, school-set minimum **#535**; web and Flutter screens for principals, vice principals and the superintendent merged in **#624**; more queues and sources next) |
| 2.15 | WATCH-01 | School event streams and recorded shows for viewers outside the district (grandparents, former students): viewer accounts, a public stream audience the school chooses, passes, playback, recordings | 2.12, FIN-08 | integration tests | ENG-04 brief: `docs/WATCH-01-COMMUNITY-STREAM-VIEWERS-REQUIREMENTS.md` (owner asked and answered 19 Dec 2026). Slices 1, 1b and 2 merged (#734, #737, #744); slice 3 (viewer purchase, `db/350`, #760) merged; slice 4 (access check for viewers, `db/351`, #775) merged; slice 5 web screens (#779) merged; phone sign-in for viewers (`db/354`, #782) merged; Flutter viewer screens (#789) merged; slice 6 signed playback (`db/356`, #791) merged; web video player (#813) merged; phone video player (#817) merged; slice 7 crew blur flag (`db/360`, [#819](https://github.com/topking80/EDUOS-REPO-001/pull/819)) merged; recorded shows server/API (`db/361`, [#822](https://github.com/topking80/EDUOS-REPO-001/pull/822)) merged; recording screens remain |

## Cross-cutting signing security: SIGN-01

SIGN-01 is now a permanent roadmap ID (added in the master roadmap Phase 2 table).

| Slice | Scope | Status | Remaining |
|---|---|---|---|
| 1 | Fresh sign-in proof tied to exact signing terms; guardian permission-slip signatures | **#440 merged** | Native-app return |
| 2 | Field-trip permission answers | **#444 merged** | Remaining OPS-11 trip screens must use verification |
| 3 | Club, sport and classroom media consent approvals | **#445 merged** | Remaining signing routes and UI migration |
| 4 | Wellbeing, athlete-sharing and association consent approvals | **#446 merged** | Native-app return |
| — | District sports slip (ATH-14 part C, `db/348`): a guardian's yes | `db/372`, this branch | Native-app return (the phone declines only until then) |

The rule is asymmetric: granting/approving a consent requires fresh verification; denying or withdrawing consent never waits on it. See `docs/SIGN-01-SIGNING-VERIFICATION.md`. Each additional signing kind must be enforced by the database, not only by a client check.

## Cross-cutting UI: UI-EDOS-THEMES-01

| Slice | Scope | Status | Remaining |
|---|---|---|---|
| 1 | Theme catalogue and generated tokens | **#545, #547 merged** | — |
| 2 | Governed preference API and persistence | **#551 merged** | — |
| 3 | Database enforcement of district theme policy (`db/283`) | **#553 merged** | — |
| 4 | District theme-policy editor API | **#554 merged** | — |
| 5 | Web and Flutter picker/rendering | Planned | Owner |

## Wave 3: homeschool and private schools

HSP-00 and HSP-02–HSP-07 are **Verified** (#414) and are not rebuilt.

| # | ID | PR scope | Depends on | Acceptance test | Who |
|---|---|---|---|---|---|
| 3.1 | HSP-01 | Family document and media management (storage, scanning, consent) | ENG-04 | integration test | ENG-04 first |
| 3.2 | HSP-08 | Homeschool resource marketplace | ENG-04 | integration test | ENG-04 first |
| 3.3 | HSP-08 | Approved tutors (screening and authorization) | 3.2 | integration test | ENG-04 first |
| 3.4 | HSP-09 | Family storage quotas | 3.1 | integration test | Agent (API) |
| 3.5 | HSP-09 | Storage usage and billing visibility | 3.4 | integration test | Agent (API), Owner (screens) |
| 3.6 | HSP-10 | Private-school employee credentials and contracts | 2.2 | integration test | Agent (API), Owner (screens) Slice 1 API/DB merged in **#696** (`db/329`): credentials, contracts, onboarding/offboarding checklist. Slice 2 web screens in review (Staff records and My record, browser smoke `app-smoke.test.js`). Slice 3 Flutter screens in review (`private_school_employees_screen.dart`, `test/private_school_employees_test.dart`). |

## Wave 4: transportation and safety

| # | ID | PR scope | Depends on | Acceptance test | Who |
|---|---|---|---|---|---|
| 4.1 | TRN-01 | Route editing and retirement API (stops, times), with history | — | `transport-route-editing.test.js`, `transport-coverage-audit.test.js`, `transport-stop-editing.test.js` | **#464, #525 and #557 API/DB merged** (`db/265`, `db/277`, `db/285`): route/stop edits and history; coverage audit and outline guard; stop add, retirement and reorder. Slice 2 screens merged (#764): route create, rename and retire, stop add, edit, reorder and retire, and route history on the web Transport tab and in Flutter `route_stops_screen.dart`, with no rider named. Comments in review (`db/352`): an optional staff comment on each route and stop change, kept in the history and shown on web and phone; retiring a route needs a reason |
| 4.2 | TRN-04 | Substitute driver handoff for a route and run. Slice 1 covers API and DB (344). Web and Flutter controls remain. | 0.1, 0.5 | `transport-substitute-handoff.test.js` | Agent (API) |
| 4.3 | TRN-05 | Transportation incident reports and follow-up | — | `transport-incident-reports.test.js` | **#479 API/DB merged** (`db/268`): operational incident report, follow-up and close. **#617 (merged):** web and Flutter screens (drivers report from Route; principals and superintendents follow up and close from Transport). Neutral notices remain; student behaviour/injury reporting requires separate owner scope |
| 4.4 | TRN-06 | Transportation eligibility and authorization | 0.3 | integration test | Slice 1 built (rules and decisions, db/386, `transport-eligibility.test.js`); slice 2 built (closed home address, db/388, `transport-home-address.test.js`); slice 3 built (guardian requests and the second look, db/389, `transport-requests.test.js`); slice 4 built (web screens in review, browser smoke `app-smoke.test.js`); slice 5 built (Flutter screens in review, `mobile/flutter/test/bus_eligibility_test.dart`): all five slices built ([TRN-06 requirements](TRN-06-TRANSPORTATION-ELIGIBILITY-REQUIREMENTS.md)) |
| 4.5 | TRN-09 | Per-run rider accountability in an emergency | SAFE-01 | `transport-accountability.test.js` | **#478 API merged:** counts-only per-run view during live/reunification incidents; no names, stops, times or location. **Screens merged (#623):** web and Flutter "Bus runs in progress" card on the safety-lead incident screen (counts only). Owner decision on reunification names remains |
| 4.6 | TRN-10 | Accessible transportation accommodations | LRN-07 | integration test | ENG-04 first |
| 4.7 | SAFE-01–05 | Name the existing tests against each acceptance criterion | — | existing safety integration tests | Agent (docs + tests) (`docs/SAFETY-ACCEPTANCE.md`) |
| 4.8 | SAFE-06 | District-wide and cross-school emergency communication | — | `district-safety-alerts.test.js`, `district-communication.test.js` | **#532 requirements brief and #552 slice 1 merged** (`db/282`); slice 2 (school messages, weather expiry, school-to-school notices, snow-day/in-service notices, db/296) **#593**. Slice 3 (neutral notices to staff and linked guardians when a district alert starts, db/328) **#693**; school notice screens **#607**, district alert screens **#632**. |
| 4.9 | SAFE-08 | Emergency contact verification (who verified, when; family confirms) | — | `emergency-contact-checks.test.js`, `emergency-contact-check-lapse.test.js`, `emergency-contact-check-reminders.test.js` | **#473 API/DB, #524/#541 school-date lapse handling, and #559 reminders merged** (`db/267`, `db/276`, `db/279`, `db/286`); one neutral in-app reminder per lapsed staff verification to active school leaders; **web and Flutter screens merged (#618)**: leaders find a student and record a verification (web Student history, Flutter Pick-up > Approvals), families confirm on each child's card, both see what has lapsed; times only, never the contacts |
| 4.10 | SAFE-09 | General incident documentation and follow-up | — | integration test | ENG-04 first |
| 4.11 | SAFE-10 | Drill scheduling, compliance evidence, school plans | — | `safety-drill-schedule.test.js`, `safety-school-plans.test.js` | **#470, #480 and #519 API/DB merged** (`db/266`, `db/269`, `db/274`): drill scheduling/completion, versioned plans and independent leader approval; **web and Flutter screens merged (#619)** (drill schedule, complete/cancel, counts report; school plans with publish and second-leader approval); counts report is not compliance certification |

## Wave 5: teacher capabilities (proposed IDs, register first)

These IDs are proposals and must be added to the roadmap before work starts. Guest speakers need district **and** principal approval; state-required screening and registry exclusions can't be waived; visitor passes are visit-specific, revocable and time-limited; OBS recording stays teacher-controlled; nothing is published before scanning and sanitisation exist.

| # | Proposed ID | PR scope | Who |
|---|---|---|---|
| 5.1 | TEACH-GUEST | Guest-speaker request and dual approval | ENG-04 first |
| 5.2 | TEACH-GUEST | District screening and waiver governance | ENG-04 first |
| 5.3 | TEACH-GUEST | Two-step visitor verification and digital pass | ENG-04 first |
| 5.4 | TEACH-VISITOR | Live emergency visitor roster | ENG-04 first |
| 5.5 | TEACH-MEDIA | Approved classroom media upload and scanning | ENG-04 first |
| 5.6 | TEACH-MEDIA | Authorized media delivery and publication | ENG-04 first |
| 5.7 | TEACH-OBS | Local OBS pairing and recording controls (issue #378) | ENG-04 first |
| 5.8 | TEACH-OBS | Approved live-stream provider | ENG-04 first |
| 5.9 | VISIT-01 | Front-office visitor sign-in and sign-out, with the visitor roster during an emergency (shared with 5.3 and 5.4) | ENG-04 first: `docs/VISIT-01-FRONT-OFFICE-VISITORS-REQUIREMENTS.md` (owner answered 11 and 12 Dec; how the state offender list gets in is open, section 11) |
| 5.10 | CAM-01 | Camera use by role: teachers assign it case by case in tasks and use it for classroom work and instruction with students' faces blurred; office staff use it for administrative tasks such as visitor ID images (owner decision, 11 Dec). Changes the app-wide no-camera rule in `AGENTS.md`, `DESIGN.md`, ENG-04, the PR template, two tests and the `Caddyfile` permissions policy; no facial recognition | ENG-04 first |

## Wave 6: education federation (issue #179)

Most FED rows are **completion and verification** PRs for code already on `main`.

| # | ID | PR scope | Who |
|---|---|---|---|
| 6.1 | FED-01 | Jurisdiction onboarding and registry verification | Agent (`docs/FED-01-ACCEPTANCE.md`; source review of the seed needs a human) |
| 6.2 | FED-02 | Delegated authority and policy inheritance | Agent (`docs/FED-02-ACCEPTANCE.md`) |
| 6.3 | FED-03 | Master Control acceptance tests | Agent (`docs/FED-03-ACCEPTANCE.md`) |
| 6.4 | FED-04 | Identity federation acceptance tests | Agent (`docs/FED-04-ACCEPTANCE.md`) |
| 6.5 | FED-05 | Signed policy distribution and rollback verification | Agent (`docs/FED-05-ACCEPTANCE.md`) |
| 6.6 | FED-06 | Interoperability gateway authorization and exchange tests | Agent (`docs/FED-06-ACCEPTANCE.md`) |
| 6.7 | FED-07 | Jurisdiction and residency verification | Agent (`docs/FED-07-ACCEPTANCE.md`) |
| 6.8 | FED-08 | Security operations and incident coordination | ENG-04 first |
| 6.9 | FED-09 | Service catalog, entitlements and cost allocation tests | Agent. API/DB slice 1 merged (#605); Master Control console screen (platform node card) merged (#622). |
| 6.10 | FED-10 | Disconnected operation and recovery | Owner |

## Wave 7: athletics federation

National administration never takes over a state association's eligibility or sanctioning decisions.

| # | ID | PR scope | Who |
|---|---|---|---|
| 7.1 | ATH-03 | District and school association membership | Agent. API/DB slice 1 merged (**#595**); web and Flutter screens merged (#620) (request, approve, withdraw, read by role). |
| 7.2 | ATH-04 | Conferences, leagues, regions, divisions | Agent. API/DB slice 1 in PR **#596**; web and Flutter screens merged (#691) (superintendent records and retires groupings and approves placements; the athletic director places a team and withdraws one; principals read). |
| 7.3 | ATH-05 | Sport-specific rulebooks | Agent. API/DB slice 1 merged; web and Flutter screens merged (#697) (superintendent records and retires editions and approves local changes; the athletic director proposes and withdraws changes; principals read). |
| 7.4 | ATH-06 | Eligibility and transfer verification completion | ENG-04 first |
| 7.5 | ATH-07 | Physical and medical clearance | Agreed [ATH-07 requirements](ATH-07-PHYSICAL-CLEARANCE-REQUIREMENTS.md) (physical form on file, read only by the nurse and athletic trainer and logged; coaches and directors see cleared, not cleared or expires on; clearance feeds eligibility; return-to-play holds lifted only with a clinician's note). Owner answered all six on 22 Dec 2026 (every suggested default). Slice 1 built: physical counts in eligibility (db/364). Slice 2 built (db/370), nurse and trainer recording and annual expiry. Slice 3 built (db/373), physical form uploads and retention. Slice 4 built (db/384), return-to-play holds, concussion steps and clearance notes (web). Slice 5 built (Flutter): coach Not cleared and Removed from play, nurse and trainer holds and steps, guardian status and step list; lifting stays on the web. Left: the learner's own phone status, which needs a route that gives the learner their own record. |
| 7.6 | ATH-08 | Officials registration and assignment | Agent. API/DB slice 1 merged; web and Flutter screens merged (#698) (superintendent records and retires officials and approves game assignments; the athletic director asks for and withdraws an official; principals read). Linking an official to a staff account stays API-only. |
| 7.7 | ATH-09 | Team registration completion | Agent. API/DB slice 1 merged; web and Flutter screens in review (the principal or athletic director registers and withdraws; the superintendent approves with evidence). Naming the head coach stays API-only. |
| 7.8 | ATH-10 | Schedules and results completion | Agent. API/DB slice 1 merged; web and Flutter screens in review (the principal or athletic director schedules games, reports and corrects scores; the superintendent verifies and cancels). Naming a registered opponent and championship games stay API-only. |
| 7.9 | ATH-11 | State championships | Agent. API/DB slice 1 merged; web and Flutter screens merged (the superintendent records, cancels, confirms entries and records placings; the principal or athletic director enters and withdraws teams). Scheduling championship games stays API-only. |
| 7.10 | ATH-12 | National championships | Agent. API/DB slice 1 merged; web and Flutter screens merged (the superintendent records, cancels, confirms entries and records placings; the principal or athletic director enters a state finisher). |
| 7.11 | ATH-13 | Sanctions and appeals | Requirements agreed in [ATH-13 sanctions and appeals requirements](ATH-13-SANCTIONS-APPEALS-REQUIREMENTS.md) (owner chose every default, 22 December 2026). Slice 1 built (db/369: member list and sanctions, record only). Slice 2 built (db/383: appeals filed and withdrawn by the superintendent or the school's principal, hearing date, decision by an admin who didn't issue the version, applied through slice 1's amend or rescind, closed by an amendment). Next: slice 3, the public page. Student sanctions held for the owner. |
| 7.12 | ATH-14 | Athletic director dashboards | Agent. Requirements in [ATH-14 requirements](ATH-14-ATHLETIC-DIRECTOR-DASHBOARD-REQUIREMENTS.md): part A (dashboard from merged APIs) merged. Part B in review: slice 1 (open challenges and games between districts on one deployment as a signed exchange, superintendent setup and approval, web and Flutter) and slice 3 (name-and-eligible roster for agreed games; the district decides, off by default; only the receiving school's athletic director reads it). Left: slice 2 (score message, retention purge), part C in review (the athletic_trainer role, the superintendent's season district sports slip signed by a guardian per child, and medical action cards for traveling teams: the HO-02 card's four plain fields only, sent by the home nurse or trainer for an agreed game, read by the host athletic director and the trainer they assign, kept the day after the game unless treated, then until the home nurse marks the log updated; cross-state allowed; a trainer also reads its own school's athletes' shared cards, db/353), slice 4 (other deployments), the shared table (security review in [ATH-14 shared table security review](ATH-14-SHARED-TABLE-SECURITY-REVIEW.md): no-go as a table districts share; at most a facts-only state hub with slice 4, waiting on the owner's answers), state-association accounts ([ATH-14 state association accounts](ATH-14-STATE-ASSOCIATION-ACCOUNTS-REQUIREMENTS.md): slice 1 merged, db/355; slice 2 merged, state-overseen games and the association roster of name, school, grade and eligible for slip-granted athletes, db/357; slice 3 in review, the playoff mark and the association's officials for the playoff games it oversees, signed to both districts, with the host's ATH-08 assignment refused there, db/359; association-created playoff games later), private-school links. |
| 7.13 | ATH-15 | Participation and safety reporting (aggregates) | Agent. API slice 1 merged; web and Flutter screens in review (counts by school and district for a school year, hidden under 10). |

## Wave 8: learning and curriculum

AI assistants never make consequential decisions about learners.

| # | ID | PR scope | Who |
|---|---|---|---|
| 8.1 | LRN-01 | Resource catalog completion | Agent. API/DB slice 1 (standards alignment) merged; slice 2 in review: standards on each catalog resource for district managers on the web (propose, approve, retire), and a find-by-state-standard view for staff on the web Library and Courses tabs and on the phone. |
| 8.2 | LRN-02 | State standards mapping | Agent. API/DB slice 1 merged; slice 2 in review: a read-only mappings list for a set, the web Curriculum tab for district leaders and the Flutter crosswalk screen (load and publish sets, propose, approve and retire mappings). |
| 8.3 | LRN-03 | Curriculum alignment | Agent. API/DB slice 1 (course alignment and coverage) merged; slice 2 in review: a State standards card on the web course page (coverage for course staff; the superintendent proposes, approves and retires sets) and read-only coverage on the phone course screen. |
| 8.4 | LRN-04 | Curriculum authoring and publishing | Agent. API/DB (#712), principal review with district publishing (#717), web and Flutter screens (#725), state standards tags (#727) and the tag picker on web and Flutter in this PR. Complete. |
| 8.5 | LRN-05 | Lesson and assessment libraries completion | Agent. API/DB slice 1 (assessment item bank) merged; slice 2 in review: the web question bank (teachers write, the superintendent approves and retires, teachers add approved questions to a quiz from its course page) and a Flutter bank screen to read, approve and retire. |
| 8.6 | LRN-06 | Differentiated instruction | Agent. ENG-04 brief agreed with the owner (23 December 2026). Slice 1 (server) built: db/374 course groups placed by hand by the course's teacher, per-group assignment versions (instructions, due date, quiz questions), and every learner and family read path filtered to the learner's own version. Slice 2 (web) built: Groups and New assignment cards on the course page, a Publish button for drafts, and a Versions card on the assignment page; learner and family screens show only their own version. Slice 3 (Flutter) built: Groups card on the course screen and Versions card (instructions and due date) on the assignment screen for staff; learner and family screens show only their own version. A version's own quiz questions and new assignments stay on the web. Follow-ups: the legacy assignments list shows a family each child's own version; the records export gives each piece of work its own version; the gradebook reads each learner's version due dates in one query (db/376). |
| 8.7 | LRN-07 | Special education and accommodations completion | ENG-04 first |
| 8.8 | LRN-08 | Intervention tracking | Agent. API/DB slice 1 (progress monitoring) merged; slice 2 screens in review: measures, dated values and retire with a reason inside each web Student support plan, and measures with record a value on the Flutter student support screen. |
| 8.9 | LRN-09 | Reading proficiency programs | Agent. API/DB slice 1 (programs, benchmark bands, screening results) merged; slice 2 screens in review: program and band management for the superintendent on the web Curriculum tab, results with record and void in web Student support, and programs, bands and results with void on the phone Staffing tab. |
| 8.10 | LRN-10 | Career and technical education | Agent. API/DB slices 1 (programs of study, #625) and 2 (student participation) done; slice 1 and 2 screens in review: the program catalog and course sequences on the web Curriculum tab for the superintendent, participation with completed-course and concentrator counts on the web Student support view for principals, counselors and the superintendent, and a read-only phone screen from Staffing. |
| 8.11 | LRN-11 | College and career readiness | Agent. API/DB slice 1 (readiness milestones and student completion records, no scoring or profiling) merged; slice 2 screens in review: the milestone catalog and completion records on the web Student support view, and a read screen with void on the phone. Family reads remain. |
| 8.12 | LRN-12 | Workforce credentialing | Agent. API/DB slice 1 (approved workforce credential catalog and staff-confirmed student attainments, fixed codes only, no scoring or profiling) merged; slice 2 screens in review: the catalog and each credential's records on the web Student support view (the superintendent adds, publishes and retires; principals, vice principals, counselors and the superintendent record, filter by school year and void), and a phone screen from Staffing that reads them and voids one. |
| 8.13 | LRN-13 | Continuing education | Agent. API/DB slice 1 (approved staff continuing-education catalog and manager-confirmed completion records with credit totals, fixed codes only, no scoring) merged; slice 2 in review: each staff member's own credits on the web and phone Staffing tabs, and the activity catalog with recorded and voided completions for the superintendent and district IT on the web. |
| 8.14 | LRN-14 | District-approved AI teaching assistants | ENG-04 first |
| 8.15 | LRN-15 | Explainable learning analytics (no individual prediction) | ENG-04 first |
| 8.16 | LRN-16 | Project NOMAD offline library (architecture and licence review) | Owner |

## Wave 9: finance and commerce

Every money movement keeps initiate, approve and reconcile with different people (FIN-13 first).

| # | ID | PR scope | Who |
|---|---|---|---|
| 9.1 | FIN-13 | Separation of duties | Agent |
| 9.2 | FIN-01 | District financial administration completion | Agent |
| 9.3 | FIN-02 | School budgets (web and Flutter screens) | Agent. API/DB slice 1 done; slice 2 added the web Budgets tab and slice 3 adds the native Flutter Budgets tab for principals, vice principals and the superintendent (list/detail, create, lines, submit, approve/return, first-5 line availability). |
| 9.4 | FIN-03 | Vendor management completion | Agent |
| 9.5 | FIN-04 | Purchase orders and approvals (API/DB slice 2: approved budget line required before a school purchase order) | Agent. Slice 2 in this PR: `db/323` and the API 409 make the budget-line link mandatory for school purchase orders; district-level requests stay exempt. Slice 2 screens in review: web and Flutter purchasing screens link the budget line and issue the order. |
| 9.6 | FIN-05 | Accounts payable and receivable (slices 1–4 and receipt matching) | Agent. Slice 1 records vendor invoices; slice 2 adds the open-invoice aging report and CSV export; slice 3 adds the web and Flutter Payables screens. Slice 4 adds private-school tuition receivables aging via API and CSV. Migration 379 adds server-side receipt matching (#22). Web and Flutter receivables and receiving screens remain. The owner must decide whether to block payment. District family aging depends on a dated receivables ledger. |
| 9.7 | FIN-06 | Tuition and payment processing completion | Owner (payment vendor) |
| 9.8 | FIN-07 | School store completion | Agent |
| 9.9 | FIN-08 | Event tickets | Agent |
| 9.10 | FIN-09 | Fundraising accounting | Agent |
| 9.11 | FIN-10 | Athletics commerce | Agent |
| 9.12 | FIN-11 | Grants administration | Agent. Slice 1 API/DB merged in **#699** (`db/330`): awards, independent approval, expenditures and closure. Slice 2 adds web and Flutter Grants tabs for filtering awards, reviewing details, creating drafts, activating and closing grants, and recording expenditures. |
| 9.13 | FIN-12 | Financial audit trails | Agent |
| 9.14 | FIN-14 | Reconciliation and exports | Agent |

## Wave 10: infrastructure and production readiness

| # | ID | PR scope | Who |
|---|---|---|---|
| 10.1 | INF-05 | Synthetic [restore rehearsal](MIGRATIONS.md#restore-rehearsal-inf-05) delivered, real-environment drill pending | Owner (environment and evidence) |
| 10.2 | INF-16 | Deployment rollback procedure and test: script and `docs/ROLLBACK.md` built; a rehearsal on the real environment remains | Agent (scripts), Owner (environment) |
| 10.3 | INF-11 | Performance and load tests: load run built (`npm run test:load`); district-size and target-hardware runs remain | Agent |
| 10.4 | INF-17 | Monitoring and SLOs completion | Agent |
| 10.5 | INF-04 | Disaster recovery verification | Owner |
| 10.6 | INF-01 | Multi-region deployment | Owner |
| 10.7 | INF-02 | Automated district provisioning | Agent |
| 10.8 | INF-03 | National configuration management | Agent |
| 10.9 | INF-06 | Regional failover | Owner |
| 10.10 | INF-07 | EDEN hardware validation | Owner (hardware) |
| 10.11 | INF-08 | Android production signing | Owner (keys) |
| 10.12 | INF-09 | iOS production builds | Owner (Apple account) |
| 10.13 | INF-10 | Physical device testing | Owner (devices) |
| 10.14 | INF-12 | Independent accessibility certification | Owner (auditor) |
| 10.15 | INF-13 | Independent penetration test | Owner (tester) |
| 10.16 | INF-14 | Independent architecture review | Owner (reviewer) |
| 10.17 | INF-15 | Incident-response exercises | Owner |
| 10.18 | INF-18 | Read-only source inspection tooling | Agent. Slices A (inventory), B (import map), C (routes and SQL) and D (feature report) built; E remains |

## Order

1. Wave 0, then Waves 1–4 in dependency order (agent rows first where they unblock owner rows).
2. Waves 5–9 after the school product is complete.
3. Wave 10 certifies production; its agent rows (10.1–10.4) can run alongside.

Owner decisions recorded so far: OPS-10 (6 December): the district sets a learner's meal category and the learner's principal reads it; lunch staff and the district record deposits; a meal is always served and a balance may go negative.


## Log

| PR | Rows | Note |
|---|---|---|
| #418 | all | Backlog created from the 6 December roadmap and the owner's wave plan |
| Reconciliation through #446 | all | Current-main status addendum and stale row corrections; documentation PR records the refreshed baseline |


## Current-main status addendum — 6 December 2026 (#446)

This backlog is reconciled to `main` at `fd76fb64` (merge #446). Sequence numbers remain planning labels, never GitHub PR numbers.

### Merged since backlog creation (#418)

| PR | Area | Result and remaining work |
|---|---|---|
| #416 | TRN-02 | Driver reassignment API/DB guard merged; screens remain. |
| #417, #421–#423 | OPS-10 | Meal category, prices, accounts/ledger and neutral low-balance notices merged; web and Flutter meal accounts are implemented. Slice 4 (claim counts and category determination), eligibility screens and price editing remain. |
| #419 | TRN-03 | Negative authorization tests merged. |
| #420 | TRN-07 | Real PostgreSQL vehicle inspection tests merged; maintenance work orders remain. |
| #424–#428 | APP-09 | Library integration, holds, reservations, notices and reading log merged; client parity remains. |
| #427 | TRN-02 | Weekly driver outline/scheduling rules merged; web/Flutter screens remain. |
| #429 | APP-14 | Access-review API merged; device/integration/access-review screens remain. |
| #430–#431 | APP-13 | Facilities inspections and parts inventory merged; screens and full acceptance remain. |
| #432–#433 | OPS queues | School/role queue scoping merged. |
| #434 | OPS-06 | Asset register API/DB merged; web and Flutter asset-register screens are in `feat/ops-06-asset-screens`; broader inventory workflows remain. |
| #435 | OPS-12 | Events source audit and two bug fixes merged; production rollout evidence remains. |
| #436–#437 | OPS-11 | Requirements and program/enrollment slice 1 merged. |
| #438 | APP-03 | OpenBoard evaluated through app catalog; this is not a runtime integration. |
| #439 | OPS-11 | Field-trip slice 2a and parent permission workflow merged. |
| #440, #444–#446 | SIGN-01 | Verification foundation and trip, media, and family-consent verification slices merged. |
| #441 | TRN-ETA | Arrival exception-note correction merged; user-facing ETA screens remain. |
| #442 | ENG-04 | Discipline/medication requirements brief merged; unresolved scope questions mean no feature implementation. |
| #443 | APP-15 | Substitute submit-to-lead-confirm workflow and API/database handoff-note screening merged. |

### Next work order

1. Complete Phase 2 per-ID audit (OPS), including OPS-11 and SIGN-01.
2. Complete TRN-02 assignment screens, TRN-GPS driver sharing, TRN-ETA guardian screens and TRN-08 crew screens.
3. Deliver APP-09, APP-13, APP-14 and OPS-06 web/Flutter parity and acceptance evidence.
4. Collect OPS-09 production rollout evidence and complete OPS-10 slice 4.
5. Resolve remaining ENG-04 discipline/medication questions before implementation.
6. Continue Phases 3–4 follow-through, then perform per-ID audits of Phases 5–9.

## Current-main status addendum — 7 December 2026 (#480)

This backlog is reconciled to `main` at `34f148fc` (merge #480, 7 December 2026 at 07:14 Eastern). Sequence numbers remain planning labels, never GitHub PR numbers. The last full repository inventory remains #406; no new inventory counts are claimed. PR #476 was an outdated refresh against #474 and is superseded by this #480-based refresh.

### Merged since #446

| PR | Area | Result and remaining work |
|---|---|---|
| #447 | AUD-01 / AUD-02 | Prior documentation refresh through #446; superseded here. |
| #448–#449 | SIGN-01 | Eligibility-attestation verification and signing-proof retention purge merged; native-app return remains. |
| #450–#453 | OPS-11 | Daily roll, drop-off/pick-up linked to school release checks, missing-child notices/replies/escalation, and fee/waiver records (no collection). |
| #454, #466 | Tests | Deterministic missing-child test harness fixes; no new product scope. |
| #455–#457 | OPS-11 | Volunteer role/certifications/assignments, restricted roster/access log, roll and drop-off API; eligibility and pickup remain. |
| #458 | OPS-03 | Onboarding/offboarding checklists merged; screens and actual access provisioning/removal remain separate. |
| #459, #462 | OPS-04 | Credential expiry tracking and neutral reminders merged; screens remain. |
| #460–#461, #463, #465, #467–#469, #471–#472, #475, #477 | Docs/tooling | Diagram design skill and diagrams; documentation only. |
| #464 | TRN-01 | Route/stop editing, retirement and history merged; stop add/remove/reorder and screens remain. |
| #470, #480 | SAFE-10 | Drill schedule/completion and versioned school emergency plans merged; plan approval and screens remain. No compliance certification. |
| #473 | SAFE-08 | Leader verification and family confirmation merged; contact-change invalidation, reminders and screens remain. |
| #474 | Dependencies | `jose` and `sharp` patch updates; no feature completion. |
| #478 | TRN-09 | Counts-only per-run emergency accountability API; screens and reunification-name scope remain. |
| #479 | TRN-05 | Operational incident reporting/follow-up/close API; notifications and screens remain; behaviour/injury scope needs separate owner decision. |

### Next work order

1. Finish OPS-11 volunteer eligibility, pickup and club-only movement controls; then web/Flutter screens.
2. Deliver OPS-03/04 screens and verify complete onboarding/offboarding and credential-reminder workflows.
3. Complete SAFE-08 contact-change invalidation/reminders/screens and SAFE-10 plan approval/screens.
4. Complete TRN-01 stop add/remove/reorder and screens; TRN-05 notices/screens; TRN-09 screens and owner decision on reunification names.
5. Continue TRN-02 assignment screens, TRN-GPS, TRN-ETA and TRN-08 client work; finish SIGN-01 native-app return and UI migration.
6. Perform full per-ID Phase 2 and Phase 4 acceptance audits, then continue Phases 3 and 5–9.

## Current-main status addendum — 8 December 2026 (#514)

This addendum supersedes the #480 snapshot above. Latest merged PR: #514, merge commit `218b27046ab54698a1e8bbd138d967f745ecf388`. PR #515 remains open and is not merged. Sequence numbers are planning labels, never GitHub PR numbers. The last full repository inventory remains #406; this is a targeted merge-history and PR-scope reconciliation, not a fresh exhaustive feature audit.

### Backlog rows completed or advanced since #480

| PR | Backlog ID / area | Status update |
|---|---|---|
| #481 | OPS-08 | **Partial:** school supply requests (request, decide, fulfil, cancel; `db/270`) merged. Screens and purchasing/cost integration through OPS-07 remain. |
| #483 | OPS-16 | **Partial:** first aggregate operations-analytics slice for facilities and meal-service queue counts merged. More sources and screens remain. |
| #484, #488, #491 | Security | Per-account rate limiting extended to safety, transport, pick-up, guardian invites, flow events and webhook administration; limiter tests merged. |
| #485 | SAFE-01–SAFE-05 | **Verified:** existing PostgreSQL integration tests mapped to each acceptance criterion in `docs/SAFETY-ACCEPTANCE.md`. |
| #486 | FED-05 | Acceptance tests added for release start date and promotion override; full FED-05 re-audit remains before promoting the whole ID. |
| #487 | FED-06 | Acceptance tests added for end date and future-dated reports; full FED-06 re-audit remains before promoting the whole ID. |
| #492–#493 | API authorization | Pick-up, SafetyOS and eight main-API controls gained route tests; supporting evidence, not full application completion. |
| #494 | FED-03 / Master Control | Route tests for revoke, close, sign-out, logout, datasets and health merged; broader federation acceptance remains. |
| #495 | ATH / HSP private-school controls | Route tests for sports results/media and private-school controls merged; not completion of athletics federation or the private-school ecosystem. |
| #497 | TRN-ETA | Arrival exception acknowledgement, assignment and history tests merged; screens remain. |
| #500 | FED-03 / Master Control | A second revoke of the same assignment is refused; focused lifecycle guard. |
| #502–#505, #514 | Cross-cutting UI | Contrast, 44px targets, Windows high-contrast/forced-colors, typography/form rendering and hover states merged. Independent accessibility certification remains. |
| #506 | HSP owner controls | Homeschool owner-control tests merged. |
| #507 | ENG-04 / HSP-04 | Requirements brief merged; requirements only, not implementation. |
| #508 | HSP-04 | Homeschool resources and syllabus API/database slice merged. |
| #509 | HSP-04 | School-approved outside-learning-sites API/database slice merged. |
| #510 | HSP-04 | Learner-screen outside-sites/syllabus card merged. |
| #512 | HSP-04 | Provider student-name screening and serialized syllabus edit/archive/grade operations merged; PostgreSQL integration and all other applicable CI checks passed. |
| #513 | HSP-04 | School-facing approved-outside-sites card merged. Together #506–#510 and #512–#513 complete the registered HSP-04 scope and acceptance evidence. |

### Reconciled Wave 0–4 status

- **Wave 0:** 0.1 TRN-02 driver reassignment (#416), 0.3 TRN-03 negative rider-authorization tests (#419), 0.4 TRN-07 real-PostgreSQL vehicle-inspection test (#420), and 0.5 TRN-02 weekly driver outlines/scheduling (#427) are merged. 0.6 assignment web/Flutter screens, 0.7 TRN-GPS Flutter sharing, 0.8 TRN-ETA guardian/driver screens, and 0.9 TRN-08 crew screens remain.
- **Wave 1:** APP-09 library integration, holds, reservations, notices and reading log (#424–#428) are merged; screens/client parity remain. APP-13 inspections and parts inventory (#430–#431) are backend slices; screens and full work-order acceptance remain. APP-14 access-review API (#429) is merged; screens remain. APP-15 substitute submit/lead-confirm and handoff-note screening (#443) is merged; operational rollout evidence remains. Discipline and medication remain blocked on unresolved ENG-04 decisions (#442 is a requirements brief only).
- **Wave 2:** OPS-03 onboarding/offboarding checklists (#458) and OPS-04 credential expiry/reminders (#459, #462) are merged at API/database/job level; screens and actual access provisioning/removal remain. OPS-06 asset register (#434) has API/DB and web/Flutter screens in `feat/ops-06-asset-screens`; CI and operational acceptance remain. OPS-08 supply requests (#481) are partial. OPS-09 web and Flutter screens are implemented. Production rollout evidence remains. OPS-10 eligibility, prices, accounts and neutral low-balance notices (#417, #421–#423) are merged; web and Flutter meal accounts are implemented. Slice 4 (claim counts and category determination), eligibility screens and price editing remain. OPS-11 merged slices #437, #439, #450–#457; fee collection, volunteer eligibility/pickup, club-only movement controls and screens remain. OPS-12 event source audit/bug fixes (#435) remains short of rollout evidence. OPS-16 first aggregate counts slice (#483) is partial.
- **Wave 3:** **HSP-04 is Verified** for its registered outside-learning-sites and syllabus scope (#506–#510, #512–#513). HSP-00 and HSP-02–HSP-07 remain verified per the prior #414 audit. HSP-01, HSP-08, HSP-09 and HSP-10 remain backlog work; do not rebuild the verified foundation.
- **Wave 4:** TRN-01 route editing/retirement/history (#464), TRN-05 incident reporting/follow-up/close (#479), TRN-09 counts-only live-run accountability (#478), SAFE-08 contact verification (#473) and SAFE-10 drill scheduling/versioned plans (#470, #480) remain partial as previously documented. SAFE-01–SAFE-05 are now Verified via #485. TRN-ETA arrival-exception tests advanced in #497; screens remain.

### Governance, test and accessibility work

- #489 records owner decisions; #490 records audit fixes and limiter tests.
- #492–#495 improve route-level acceptance coverage, but route tests alone do not prove end-to-end role workflows.
- #484 and #488–#491 move selected sensitive endpoints to per-account rate limits. Continue checking each new endpoint against the per-account policy.
- #502–#505 and #514 are shared UI quality improvements. They do not replace app-specific browser/axe tests, Flutter accessibility checks or independent certification.
- #498, #499, #501 and #511 closed without merge as superseded/abandoned attempts. They are not delivered work. #476 is also superseded.

### Open item

- **#515 — Fix blank pages when printing reports:** open, not merged. Keep it outside the completed count. Audit affected report paths and acceptance tests before assigning it to a permanent roadmap ID.

### Next execution order

1. Continue Wave 0 client work: TRN-02 assignment screens, TRN-GPS Flutter sharing, TRN-ETA guardian/driver screens and TRN-08 crew screens.
2. Complete Wave 1/2 parity and acceptance: APP-09, APP-13, APP-14, OPS-03/04, OPS-06, OPS-08, OPS-10, OPS-11 and OPS-16.
3. Finish SAFE-08/10 screens and remaining TRN-01/05/09 workflows; resolve owner decisions where scope is deliberately withheld.
4. Preserve HSP-04 as completed; proceed to HSP-01, HSP-08, HSP-09 and HSP-10 without rebuilding HSP-04.
5. Re-audit FED-03–FED-07 after #486–#500 and then perform full per-ID audits of Waves 5–10.
6. Keep #515 separate until its defect and test coverage are understood.

## Current-main status addendum — 9 December 2026 (#559)

This addendum supersedes the 8 December #514 snapshot above. `origin/main` is at
`57c72295` (merge #559). Merged PRs and relevant code in `eduos/db`, `eduos/src` and
`eduos/test` were reconciled through #559. The #406 inventory remains historical; this is not a
fresh exhaustive audit. Sequence numbers remain planning labels, never GitHub PR numbers.

### Merged since #514

| PR | Backlog ID / area | Status update |
|---|---|---|
| #515 | Reporting UI | Print-layout fix merged; the prior open-PR note is historical. |
| #516 | AUD-01 / AUD-02 | Prior docs reconciliation through #514; superseded by this current-main addendum. |
| #517–#518, #534, #538, #540, #542, #544, #546, #548 | Cross-cutting UI / tooling | Design and session-tooling updates, school workspace links, artwork and display polish merged; not application completion or independent accessibility certification. |
| #519 | SAFE-10 | Independent approval of the newest school emergency-plan version merged (`db/274`); screens remain. |
| #521, #527–#531 | FED-01–FED-07 | Focused acceptance docs and tests merged; full per-ID audit remains before broad status changes. |
| #523 | OPS-08 | Supply-decision delegation to an active vice principal merged (`db/275`); screens and cost/purchasing integration remain. |
| #524, #541 | SAFE-08 | Contact-check lapse handling merged and corrected to use the school's date/midnight (`db/276`, `db/279`). |
| #525, #557 | TRN-01 | Coverage audit/approval guard (`db/277`) and stop add, retirement and reorder (`db/285`) merged; screens remain. |
| #526, #535 | OPS-16 | Supply-request aggregate counts and a school-configurable minimum merged (`db/278`); more sources and screens remain. |
| #532, #552 | SAFE-06 | Requirements brief and district alerts to chosen schools or all schools merged (`db/282`); slice 2 (school messages, weather expiry, school-to-school notices, snow-day/in-service notices, db/296) **#593**. |
| #533 | HSP-10 | Private-school employee-record requirements brief merged; implementation remains. |
| #537, #539 | School branding | Avatar-creator brief and safe avatar model/SVG renderer merged; no new permanent roadmap ID is inferred. |
| #543, #549 | PHOTO-01 | Requirements and student profile-photo slice 1 merged (`db/280`); the wider all-person profile and display scope remains. |
| #545, #547, #551, #553–#554 | UI-EDOS-THEMES-01 | Theme requirements/catalogue, governed preference API/database, direct-write policy guard and district policy editor merged; web/Flutter picker and rendering remain. |
| #555–#556, #558 | OPS-03/04/06 | Web and Flutter checklist, credential and asset-register screens merged; broader operational acceptance remains. |
| #559 | SAFE-08 | One neutral reminder per lapsed staff verification to active school leaders merged (`db/286`); screens remain. |
| #562 | AUD-01 | Docs-only refresh of headers, statuses and remaining-work lists through #559. |

### Reconciled Wave 0–4 status and next work

- **Wave 0:** TRN-02 assignment screens, TRN-GPS Flutter sharing, TRN-ETA guardian/driver screens and TRN-08 crew screens remain.
- **Wave 1:** APP-09, APP-13, APP-14 and APP-15 retain their prior partial boundaries. OPS-03, OPS-04 and OPS-06 screens are merged (#555, #556, #558); broader acceptance remains. Discipline and medication remain blocked on ENG-04 decisions (#442).
- **Wave 2:** OPS-08 requests and delegated vice-principal decisions are merged (#481, #523); screens and OPS-07 cost/purchasing link remain. OPS-16 slices 1–3 are merged (#483, #526, #535); more sources and screens remain. OPS-10/11/12 boundaries remain as recorded above.
- **Wave 3:** HSP-04 remains Verified for its registered scope (#506–#510, #512–#513); HSP-01, HSP-08, HSP-09 and HSP-10 remain work, with HSP-10 implementation awaiting requirements follow-through (#533).
- **Wave 4:** TRN-01 coverage and stop editing are merged (#525, #557); screens remain. SAFE-06 has district alert slice 1 (#552), with broader scope open. SAFE-08 lapse handling and reminders are merged (#524, #541, #559); screens remain. SAFE-10 plan approval is merged (#519); screens remain. TRN-05/09 client work and owner decisions remain. SAFE-01–SAFE-05 remain Verified via #485.
- **UI-EDOS-THEMES-01:** slices 1–4 are merged (#545, #547, #551, #553–#554); picker/rendering is owner work.
- **FED-01–FED-07:** #521 and #527–#531 add focused acceptance evidence; complete a per-ID audit before promoting any broader roadmap status.
- **Other owner work:** photo workflows follow PHOTO-01 requirements (#543) and implementation slice #549; school avatar scope is in its product brief (#537) with model/rendering code in #539.

The prior #514 entry about #515 being open is retained as history; #515 is merged. The last full
repository inventory remains #406. No current migration, route, test-file or Flutter-test counts are
claimed, and no production rollout evidence is inferred from merges.


## Phase 8: finance and institutional controls

| Slice | Scope | Depends on | Acceptance evidence | Status |
|---|---|---|---|---|
| FIN-13a | Shared financial-control contract, three-actor lifecycle, threat boundaries and acceptance specification | — | `docs/FIN-13-SEPARATION-OF-DUTIES.md` | Included in PR #560; pending review and merge |
| FIN-13b | District database model (`db/287`), forced tenant RLS, immutable actor/state guards, authenticated transition API and runtime-role PostgreSQL tests | FIN-13a | `test/integration/financial-separation-of-duties.test.js`; API and direct-SQL positive/negative tests | Implemented on PR #560 branch; CI must pass on final head |
| FIN-13c | Adapt applicable existing finance workflows without weakening or duplicating domain controls | FIN-13b | HSP-05 compatibility tests plus domain-specific finance tests | Slice 1 (HSP-05 refunds payout confirmation, db/318) merged #641; slice 2 (aid/discount lines and payment providers third-person verification, db/319) in this PR; other finance workflows remain |
| OPS-07 | Purchasing requests and approvals; web and Flutter screens in bounded slices | FIN-13b merged and acceptance suite passing | Purchasing integration tests prove initiator, approver and reconciler are distinct; browser + Flutter tests | Blocked on FIN-13b merge and verification |

FIN-13 is not complete when its design document merges. OPS-07 must not start against a documentation-only FIN-13a contract. PR #560 contains FIN-13a and the district FIN-13b foundation together; it remains unmerged and unverified until the final-head CI and PostgreSQL acceptance suite pass.


## Current-main OPS-07 continuation (10 December 2026)

- **#563 / OPS-07a:** immutable purchase requests linked atomically to FIN-13.
- **#564 / OPS-07b:** district-scoped procurement vendor directory.
- **#565:** concurrent idempotency fix; all applicable CI jobs passed.
- **OPS-07c:** immutable active-vendor selection linked to the request and FIN-13 terms. Acceptance is in `test/integration/purchase-requests.test.js`.
- Next OPS-07 slices: quote/line-item capture, purchase-order issuance, then owner-built web and Flutter screens. OPS-08 cost/purchasing linkage follows these request/vendor foundations.


## OPS-07 continuation — 10 December 2026

- **#563–#565 / OPS-07a–b:** immutable FIN-13-backed purchase requests, district vendor directory and idempotency hardening merged.
- **#568 / OPS-07c:** immutable same-district active-vendor selection merged.
- **#567 / HSP-03b.1:** private-school operator registry and school associations merged; CI passed on the final head.
- **OPS-07d (this PR):** append-only quote and line-item capture. It requires a selected vendor, an existing request in submitted FIN-13 state, and line totals exactly equal to the immutable request amount and currency. Real-PostgreSQL integration tests cover API totals, duplicate capture, tenant hiding, forced RLS and direct-SQL immutability. Backend/database only; no web or Flutter files.
- Follow-on slices: purchase-order issuance, then owner-built web and Flutter screens. OPS-08 cost/purchasing linkage remains after these request/vendor foundations.


## Current-main PR roadmap refresh — 10 December 2026 (#572; open PRs through #574)

**Current main:** d0cfb3bffd8b90f546dfe29fe4a6531972e93b30 (merge #572). This snapshot supersedes the earlier #562 current-main marker for present-day execution. Historical addenda above remain as audit history; do not treat their open/blocked notes as current when this section updates them. The full inventory is still the #406 inventory; this refresh is a targeted PR and roadmap reconciliation, not a new exhaustive code or acceptance audit.

### Confirmed merged since the #559 snapshot

| PR | Roadmap area | Confirmed result | Remaining work / status rule |
|---|---|---|---|
| #560 | FIN-13a | Separation-of-duties contract and district enforcement foundation merged | Treat FIN-13 as implemented foundation, not fully verified until its complete acceptance evidence and applicable finance integrations pass. |
| #561 | FIN-13b | Three-person financial controls enforced in PostgreSQL/API | Verify final-main CI and real-PostgreSQL acceptance before closing FIN-13; preserve separate initiator, approver and reconciler. |
| #563 | OPS-07a | FIN-13-backed purchasing request foundation merged | Purchase workflow remains partial. |
| #564 | OPS-07b | District procurement vendor directory merged | Vendor selection/linkage remains a separate immutable step. |
| #565 | OPS-07a | Concurrent idempotent purchase submission fix merged | Keep concurrency regression test in acceptance suite. |
| #566 | HSP-03b | Private-school group operator administration requirements/authority slice merged | Verify group-to-school scope and operator lifecycle against the master HSP requirements. |
| #567 | HSP-03b.1 | Private-school operator registry and school associations merged | Multi-school operator foundation is on main; full admin UI and end-to-end acceptance are not implied. |
| #568 | OPS-07c | Active district vendor selection linked to purchase request merged | Quote capture, purchase orders and web/Flutter workflow remain. |
| #569 | I18N-01 | Multilingual guardian-app requirements brief merged | Requirements only; no complete translated app claim. |
| #571 | OPS-07d | Append-only purchase quote and line-item capture merged | Purchase-order issuance and owner-built web/Flutter screens remain; OPS-08 cost linkage follows. |
| #572 | I18N-01 | Language engine and per-person language choice slice 1 merged | Translation catalogue, coverage, app surfaces and acceptance remain; do not mark the full multilingual guardian app complete. |

### Open pull requests — checked against GitHub on 10 December 2026

| PR | Roadmap ID | Title / scope | Live status | Next action |
|---|---|---|---|---|
| [#570](https://github.com/topking80/EDUOS-REPO-001/pull/570) | OPS-07d (duplicate attempt) | Append-only purchase quote and line-item capture, earlier branch | Open; GitHub reports not mergeable. The same roadmap slice was subsequently merged as #571. | Do not merge duplicate work. Compare against #571, close as superseded if no unique commits remain, and preserve any unique fix as a follow-up PR. |
| [#573](https://github.com/topking80/EDUOS-REPO-001/pull/573) | HD-00 | Help Desk and guided walkthrough requirements/roadmap | Open; mergeable | Review and merge as documentation-only foundation. |
| [#574](https://github.com/topking80/EDUOS-REPO-001/pull/574) | HD-06 | Dedicated Help Desk Agent specification, explicitly separate from Christie AI | Open; mergeable | Review after HD-00; keep as plan-only. No model/provider integration is authorized by this PR. |

No other open PRs were returned by the repository's current open-PR listing at this refresh. Issues are not pull requests and remain tracked separately.

### Rebuilt execution order — next PRs

| Priority | Roadmap ID | Next bounded PR / work package | Depends on | Exit evidence | Owner |
|---|---|---|---|---|---|
| P0 | OPS-07 | Reconcile and close/supersede duplicate #570 against merged #571 | #571 | Diff comparison; no unique change lost; open-PR list clean | Agent |
| P0 | HD-00 | Merge Help Desk requirements foundation | — | PR #573 reviewed; requirements, role boundaries and phased delivery accepted | Owner/reviewer |
| P0 | HD-06A | Help Desk Agent data-flow, threat model, privacy/provider/retention decision | HD-00, #574 | Explicit approval before any model/provider data flow | Owner + security/privacy |
| P1 | OPS-07e | Purchase-order issuance with immutable source request/quote and FIN-13 separation | OPS-07a–d, FIN-13 | Real-PostgreSQL positive/negative tests, lifecycle immutability, idempotency and audit | Agent API/DB |
| P1 | OPS-07f | Purchasing web and Flutter requester/approver/reconciler screens | OPS-07e and approved APIs | Browser/axe + Flutter tests; distinct actors; no self-approval; school/district negatives | Owner |
| P1 | OPS-08 | Link supply requests to approved OPS-07 purchasing/cost flow | OPS-07e/f | school-supply-requests.test.js plus web/Flutter acceptance | Agent API/DB; Owner screens |
| P1 | HD-01 | Help home, approved article search and guided walkthrough player | HD-00 | Web + Flutter tests, role/content filtering, accessibility and preserve pupil safety Help | Owner |
| P1 | HD-02 | Support requests: own create, list, read, reply, close (server only) | HD-00 | **Built** (`db/375`, `test/integration/support-requests.test.js`). Screens are HD-03. | Agent API/DB |
| P1 | HD-04 | School and district support queue: triage, assign, reply, escalate, resolve (server only) | HD-02 | **Built** (`db/380`, `test/integration/support-queue.test.js`). No screens. | Agent API/DB |
| P2 | HD-05 (slice 1) | Neutral support notices and queue counts | HD-04 | **Built** (`db/381`). Retention, legal holds, monitoring and runbook remain. | Agent API/DB |
| P2 | HD-06B | Read-only knowledge retrieval and policy/tool gateway | HD-00, HD-06A, HD-01 contracts | Role/tenant/version filters, prompt-injection tests, tool allow-list, no write tools | Agent API/DB |
| P2 | HD-06C/D | Separate Help Desk Agent web and Flutter interfaces | HD-06B | Source attribution, safe fallback, explicit human escalation, responsive/accessibility tests | Owner |
| P2 | HD-06E | User-reviewed support-ticket draft and human escalation integration | HD-02 ticket contracts, HD-06B | Explicit consent, tenant routing, audit, transcript excluded by default | Agent API/DB; Owner UI |
| P1 | UI-EDOS-THEMES-01 | Web and Flutter theme picker/rendering | Slices 1–4 (#545, #547, #551, #553–#554) | Browser + Flutter parity/accessibility tests | Owner |
| P1 | TRN-01 / TRN-05 / TRN-09 | Remaining transport screens, notices and owner decisions | Existing API slices (#464/#525/#557, #479, #478) | Browser + Flutter tests; no expanded location/student data | Owner |
| P1 | SAFE-06 / SAFE-08 / SAFE-10 | Remaining district-alert, contact-check and drill-plan screens | Existing API slices (#552, #524/#541/#559, #470/#480/#519) | Role/tenant negative tests, browser + Flutter acceptance | Owner |
| P1 | OPS-03/04/06 | Complete operational acceptance for onboarding, credentials and assets | #555/#556/#558 | End-to-end lifecycle tests, operational runbooks and screen workflows | Owner |
| P2 | HSP-03b | Complete private-school group operator management experience | #566/#567 | Operator can administer only explicitly associated schools; cross-operator and cross-tenant negatives; web/Flutter parity | Agent API/DB; Owner UI |
| P2 | I18N-01 | Continue multilingual guardian app beyond engine and language preference | #569/#572 | Translated end-to-end guardian flows, fallback/RTL/accessibility and Flutter/web coverage | Owner |
| P2 | OPS-16 | Add remaining approved aggregate operational data sources and screens | #483/#526/#535 | Minimum-count privacy rules, no individual profiling, tenant negatives | Agent API/DB |

### Reconciled status corrections

- **FIN-13:** #560 and #561 are merged. Remove the obsolete statement that FIN-13b is still waiting on #560. Keep FIN-13 partial/implemented until the full acceptance suite and relevant downstream compatibility are evidenced on main.
- **OPS-07:** #563–#565, #568 and #571 are merged. The earlier statement that quote/line-item capture is still in PR #571 is historical; it is now merged. Purchase orders and web/Flutter screens remain. #570 is a duplicate open PR to reconcile, not the active source of OPS-07d.
- **HSP-03b:** #566 and #567 establish private-school group operator administration and operator-school association foundations. Do not claim full operator UI or full lifecycle verification without tests and client evidence.
- **I18N-01:** #569 and #572 deliver requirements plus language engine/person-level language choice slice 1. Remaining translation and guardian-app parity work is still planned.
- **Help Desk:** HD-00 (#573) and HD-06 (#574) are open, documentation-only PRs. HD-06 explicitly defines a dedicated support agent separate from Christie AI. The agent remains unbuilt and must not send user data to a model provider before HD-06A review.
- **PR state is not capability state:** a merged PR is delivery evidence for its slice only; the permanent roadmap ID moves to Verified only when its full named acceptance criteria pass on main.

### Operating rule for this refreshed list

Work the P0 items first, then the P1 rows in dependency order. Keep each implementation PR limited to one permanent roadmap ID and a testable slice. Before creating a branch, re-read current main, check the open PR list, inspect the target source and tests, and confirm that no merged PR already delivered the same slice.


## OPS-07e — Purchase-order issuance

| Scope | Depends on | Acceptance evidence | Owner |
|---|---|---|---|
| **#576 (open):** issue one immutable purchase order from a captured quote after the linked FIN-13 purchasing action is approved. Bind request, quote, vendor, amount and currency; generate a unique order number; support idempotent replay; expose read/issue API only. Do not add a second approval/execution/reconciliation state machine. | OPS-07a–d and FIN-13 (#563–#565, #568, #571) | Real-PostgreSQL integration tests: submitted/rejected/unquoted requests cannot issue; approved matching quote issues once; idempotent replay; duplicate/different-key rejection; cross-district hiding; forced RLS; runtime and owner mutation denied; FIN-13 remains independently executed/reconciled. | Agent API/DB |



## OPS-08 slice 3 — manual purchasing association

- **Scope:** an authorized purchaser explicitly associates an approved school supply request with an independently created, same-school FIN-13 purchasing request. This slice does not invent item pricing, vendor selection, or budget policy. The purchaser creates the financial request through OPS-07 with its own amount, currency and justification, then links it to the approved supply request.
- **Controls:** the database requires the supply request to be approved, both records to belong to the same district and school, the linked FIN-13 action to be a submitted purchasing action, and the purchasing request initiator to be the linking actor. One supply request maps to one purchasing request and vice versa. The link is immutable; FIN-13 remains the only approval, execution and reconciliation lifecycle.
- **Acceptance:** real-PostgreSQL API/direct-SQL tests for unapproved, missing, cross-school, cross-district, duplicate, spoofed-actor and mutation attempts; verify linking does not advance FIN-13. Web/Flutter screens remain owner work.


## Superseding current-main refresh — 10 December 2026 (#573, #574, #576, #577)

**Current main:** `cd1e708e2be421556d4f8d1aa832e125040065ec` (merge #577).
The GitHub open-PR listing was empty at this refresh. This section supersedes
older rows above that still describe #573, #574 or #576 as open, #570 as open,
or OPS-08 purchasing linkage as future work.

| PR | Roadmap ID | Live status | Delivered slice | Still outstanding |
|---|---|---|---|---|
| #570 | OPS-07d duplicate | Closed, unmerged | None; superseded by #571 | No further action unless a unique lost change is identified. |
| #571 | OPS-07d | Merged | Immutable quote and line-item capture | Purchasing UI and full workflow acceptance. |
| #573 | HD-00 | Merged | Help Desk requirements foundation | Owner-built help home, article search and walkthroughs. |
| #574 | HD-06 | Merged | Dedicated Help Desk Agent specification | HD-06A owner/security/privacy approval before any provider data flow. |
| #576 | OPS-07e | Merged | Immutable purchase-order issuance from approved FIN-13 request and captured quote | Owner-built web/Flutter purchasing workflows and role-level acceptance. |
| #577 | OPS-08 slice 3 | Merged | Immutable manual supply-to-FIN-13 purchasing association | Owner-built supply/purchasing UI and full OPS-08 acceptance. |
| #683 | ART-2 | Merged | Link territory/state artwork sheets 132-144 into web/Flutter: state/territory picker, shared territory home, shared Select a District screen | Owner to wire real district-by-state data/API when available; gaps listed in the PR description |

### Correct next-work sequence

1. **HD-06A — owner + security/privacy gate.** Agree data-flow diagram, model/provider boundary, permitted data, residency, retention, logging, threat model and explicit approval. No agent implementation can safely proceed until this decision exists.
2. **OPS-07f — owner.** Build requester, independent approver and reconciler purchasing workflows in web and Flutter against the merged APIs. Preserve FIN-13's three distinct actors and no self-approval.
3. **OPS-08 client completion — owner.** Add supply request approval, explicit purchasing-request creation/linking and status visibility to web and Flutter; do not infer price/vendor from supply quantities.
4. **HD-01 — owner.** Build role-aware help home, approved article search and walkthrough player after HD-00; preserve pupil safety guidance.
5. **OPS-16 API/DB continuation — pending owner scope.** The source audit found only facilities, meal-service and thresholded supply-request aggregates in `src/operations-analytics-routes.js`, with acceptance in `test/integration/operations-analytics.test.js`. Supply analytics are hidden below five requests (principal may raise the threshold to 50); health-office and counseling are intentionally excluded. No next source category or privacy threshold is authorized. Owner must select a non-sensitive aggregate source and approve its minimum-count rule before an agent opens an implementation PR.

There is no unblocked, clearly specified agent-owned implementation PR ahead of
the owner work above. Do not invent an additional financial or student-data
workflow just to create another PR. The next agent action, when authorized, is
a source-and-test audit for a narrowly scoped OPS-16 aggregate source; otherwise
the project is correctly waiting on the owner decisions and UI work listed here.

## Current-main refresh — 19 December 2026 (#700)

**Current main:** `144e6c30e471e7818e0ee6e7652340afcc13ffc0` (merge #700). This section supersedes older rows above that still describe merged screens as "in review", #560 as unmerged, or #515 as open. Open PR at this refresh: #701 (ATH-14 requirements, plan only; not merged).

| PR | Roadmap ID | Live status | Delivered slice | Still outstanding |
|---|---|---|---|---|
| #700 | Safety | Merged | Incident status changes serialized (concurrency fix). | No roadmap status change. |
| #699 | FIN-11 | Merged | Grants API/DB (`db/330`). | Web and Flutter screens. |
| #698 / #697 / #691 | ATH-08 / ATH-05 / ATH-04 | Merged | Web and Flutter screens. | — |
| #696 | HSP-10 | Merged | Private-school employee records (`db/329`). | Screens and HSP-10 requirements-brief items. |
| #695 | I18N-01 | Merged | Language card on Account page (web). | Translated end-to-end guardian flows. |
| #694 | SEC | Merged | CodeQL fixes across API, legacy web and tests. | — |
| #693 | SAFE-06 | Merged | Neutral notices when a district alert starts (`db/328`). | Broader owner-approved scope. |
| #692 / #690 / #685 / #635 / #633 | PHOTO-01 | Merged | Slices 6 / 5 / 4 / 3 / 2. | Wider all-person profile and display scope. |
| #689 / #686 / #683 / #680 | ART-2 | Merged | State and territory artwork sheets and linking. | — |
| #688 / #734 / #737 | WATCH-01 | Merged | Requirements, viewer accounts (`db/336`), passkeys (`db/337`); slice 2 (public streams and catalog, `db/340`, #744) merged; slice 3 (viewer purchase, `db/350`, #760) merged; slice 4 (access check for viewers, `db/351`, #775) merged; slice 5 web screens (#779) merged; phone sign-in for viewers (`db/354`, #782) merged; Flutter viewer screens (#789) merged; slice 6 signed playback (`db/356`, #791) merged; web video player (#813) merged; phone video player (#817) merged; slice 7 crew blur flag (`db/360`, #819) merged; slice 7 recorded shows (`db/361`, #822, screens #836) merged; slice 8 star ratings and the New and Popular lists (`db/365`, #843, screens #844) merged; slice 9 per-sale breakdown record (#849) and refund helpers (`db/368`, helper asks, principal confirms) in review. | Recorded shows, slices 8 and 9. |
| #641 / #644 / #560 | FIN-13c / FIN-13a/b | Merged | FIN-13c slices and FIN-13a/b foundation. | Earlier "not merged" statements obsolete. |
| #620, #616-#619, #622-#624, #587-#589 | ATH-03, APP-14, TRN-05, SAFE-08, SAFE-10, FED-09, TRN-09, OPS-16, APP-13, TRN-08 | Merged | Screens older rows called "in review". | — |
| #515 | Reporting UI | Merged | Print-layout fix. | Earlier "open" statements obsolete. |
