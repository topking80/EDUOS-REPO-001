# Master roadmap PR backlog

The [master roadmap](MASTER-ROADMAP.md) says *what* EduOS must do and how far each capability has got. This file says *how the remaining work lands*: one planned pull request per row, with its scope, dependencies and the acceptance test that would let the roadmap row move.

**Rules for every row** (from `AGENTS.md`, ENG-04 and ENG-05):

- **One permanent roadmap ID per PR.** Branch from `main`, merge with a merge commit after the required checks pass; never squash, rebase or force-push.
- **Preserve what exists.** Never edit an applied migration. New tables get forced RLS, a tenant policy, restrictive role policies and the chief-of-staff lockout. Grants go only in `db/runtime_grants.template.sql`.
- **A row isn't done because code merged.** The roadmap status moves only when the named acceptance test passes in CI on `main`. A capability is complete when its API, database, web and Flutter surfaces all work, with security and acceptance evidence.
- **Sensitive features** (health, discipline, eligibility, money, minors' media, location) start with an ENG-04 scope agreed with the owner.
- **Never built:** the blocked capabilities in `AGENTS.md`.

**The sequence numbers are not GitHub PR numbers.** Several rows need their own source audit before a branch is created; "Missing" in the roadmap means "not found", not "proven absent". Checked against `main` at `f1313ca8` (merge #990), 24 December 2026; #991, #992 and #994 and the [acceptance check](MASTER-ROADMAP-ACCEPTANCE.md) were added at `514cea54` on 25 December. Older dated snapshots, queues and merge logs are in [the roadmap history](MASTER-ROADMAP-HISTORY.md) and are not current.

## Production release acceptance

LIVE-01 registers the [production release candidate audit](LIVE-01-RELEASE-CANDIDATE.md). Its checkpoints reference existing backlog rows rather than duplicating implementation counts. This documentation slice is pending merge; no release gate changes. The first milestone remains private fictional-school web rehearsal only.

## How many PRs are left

Each piece of work has one row. Its last column, **PRs left**, says how many pull requests it still needs; `0` means nothing is left to build. A `0` row can still wait for rollout evidence, hardware or the check that moves its roadmap ID to Verified. The PR that merges part of a row lowers the number in the same change. The numbers are a floor: a scope can split into more PRs once it is written.

| Word | Meaning |
|---|---|
| `open` | A PR is open now |
| `ready` | The scope is agreed; it can be built after a check of current `main` |
| `audit` | The roadmap says more is needed but not what; one source audit comes first |
| `decision` | The owner must agree scope, privacy or a yes before any code |
| `gated` | Waits for another row or for a safety gate |
| `idea` | Shared for consideration; nobody has agreed to build it |

Run this from `eduos/docs` to count again:

```sh
awk -F'|' '
/^\|.*\| PRs left \|$/ {on=1; next}
!/^\|/ {on=0}
on {n=split($(NF-1),p,","); for(i=1;i<=n;i++){split(p[i],w," "); if(w[1]+0>0) s["Backlog: " w[2]]+=w[1]}}
/^\| MSW-[0-9]+ \|.*\| Planned \|$/ {s["Mascot Wars: planned"]++}
/^\| (COX|DIR)-[^|]*\|.*\| Planned \|$/ {s["COX and DIR: planned"]++}
/^\| (COX|DIR)-[^|]*\|.*\| Needs approval \|$/ {s["COX and DIR: needs approval"]++}
END {for(k in s){t+=s[k]; print s[k] "\t" k}; print t "\tTotal"}
' MASTER-ROADMAP-PR-BACKLOG.md COX-DIR-ROADMAP.md | sort -k2
```

**ENG-05 recount · 1 January 2027.** At [main `a77d074c`](https://github.com/topking80/EDUOS-REPO-001/commit/a77d074c494f220c00ea9ec1fed0804bb2ba1cb1), the command above gives **238 planning units** from [this backlog](https://github.com/topking80/EDUOS-REPO-001/blob/a77d074c494f220c00ea9ec1fed0804bb2ba1cb1/eduos/docs/MASTER-ROADMAP-PR-BACKLOG.md) and [COX/DIR](https://github.com/topking80/EDUOS-REPO-001/blob/a77d074c494f220c00ea9ec1fed0804bb2ba1cb1/eduos/docs/COX-DIR-ROADMAP.md). The backlog contributes 135 (13 ready, 18 audit, 56 decision, 38 gated, 10 idea), plus 69 planned Mascot Wars rows and 34 COX/DIR rows (12 planned, 22 needing approval). The dated 239 snapshots had 14 ready. No row was retired by this recount. [Assignment ranges](ENG-05-GITHUB-AI-WORKFORCE.md#assignment-reconciliation) overlap these units. Count neither as acceptance or as the owner's [12 milestones](LIVE-01-RELEASE-CANDIDATE.md).

On 27 December 2026, at `159743ba` (merge #1143), the unchanged command above counted the two source documents:

| Where it stands | Count |
|---|---|
| Ready to build | 28 |
| Source audit first | 19 |
| Owner decision first | 62 |
| Waiting for another row or a safety gate | 40 |
| Ideas nobody has agreed to | 10 |
| **This file** | **159** |
| COX and DIR, planned ([their roadmap](COX-DIR-ROADMAP.md)) | 12 |
| COX and DIR, needing the owner's approval | 22 |
| Mascot Wars, one PR per planned row below | 69 |
| **All** | **262** |

The previous snapshot was 273 on 26 December at `194bcf90` (merge #1068).

**AUD-02 reconciliation:** of GitHub PRs #991–#1147, none was closed unmerged. Open at the time of counting: #1139 (MSW-18), #1140 (MSW-19), #1141 (MSW-20), #1144 (LIVE-01), #1145 (APP-04), #1146 (per-account rate limits) and #1147 (SRV-03); the rest are merged into `main`. Three rows still called merged work open or in review and are corrected above: TRN-GPS field-trip buses (#1084), the TRN-ETA driver picker (#1016) and the district theme editor (#1079). A merge is not the owner's review, device proof or a Verified status.

**AUD-02 follow-up at `fc018569` through #1238.** All seven previously open PRs merged. Of #1148–#1227, 78 merged and two closed without merging (#1175 and #1192). #1228–#1230, #1232, #1235, #1236 and #1238 also merged. Across the 91 PRs, 85 merged, two closed without merging and four remained open (#1231, #1233, #1234 and #1237).

#1197 replaced #1175 after the owner decisions in #1196. #1192 depended on #1175. #1203 consolidated learner and family reads for LRN-09–12 in `db/414` and retired the readiness-only function. #1208 corrected the documentation. Mixed-version rollback compatibility remains unresolved. (Follow-up, 28 December: releases from #1203 (`765344ca`) on start and serve their list routes on the current schema, and CI now rehearses that on every change ([ROLLBACK.md](ROLLBACK.md)). Releases before it cannot be redeployed. Writes and by-id routes under an older release are still not rehearsed.) Independent review and acceptance gates still apply. Release remains on HOLD.

These three audit rows also have new merged reports; leave the conservative count intact until independent review and the scope of each corrective slice are settled:

- J46 / APP-13: [project-tracking audit #1063](APP-13-FACILITIES-PROJECT-TRACKING-AUDIT.md) proposes a school-scoped grouping of existing work orders, subject to ENG-04. The work-order lifecycle already passes; do not rebuild it.
- J47 / OPS-06: [inventory audit #1064](OPS-06-EQUIPMENT-INVENTORY-GAP-AUDIT.md) identifies capped listing and missing school identity; separate service-history authority remains undecided.
- J48 / OPS-01: [command-center audit #1067](OPS-01-COMMAND-CENTER-GAP-AUDIT.md) identifies bounded-list defects and a separate owner decision on master scope.

This is a count of the documented rows, including previously identified overlapping and still-gated rows, not the number of unmerged GitHub PRs or an exhaustive new source audit. No capability status or approval changes. Release HOLD.

**AUD-02 count snapshot, 29 December 2026 (`9519d8a`).** The documented counting command's equivalent on these two source documents returns 239 planning units: 14 ready, 18 audit, 56 decision, 38 gated, 10 ideas, 12 COX/DIR planned, 22 COX/DIR needing approval, and 69 Mascot Wars planned. This supersedes the historical count for planning only; the earlier table is preserved as a dated snapshot. The units include overlapping and optional work and are not launch blockers. APP-02 records #1274's merged read-only Flutter filters and member counts; its remaining scope and count are unchanged. Production remains on HOLD.

**AUD-02 reconciliation, 29 December 2026 (`707734a`).** Since #1284, #1285–#1287 (APP-02), #1288 and #1290 (ENG-06), #1289 and #1291 (APP-03), #1292 (INF-07), #1293 (INF-17) and #1294 (INF-05) merged into `main`. #1295 (SRV-02), #1296 (SAFE-06) and #1297–#1298 (APP-03) remain open. The recount returns 239 planning units (18 audit, 56 decision, 38 gated, 10 ideas, 14 ready, 22 COX/DIR needing approval, 12 COX/DIR planned and 69 Mascot Wars planned). These units are not launch blockers. No row count, status or approval changes. Production remains on HOLD.

## Rows that may be the same work

Both rows of each pair stay, and both are counted, until the owner says.

| Pair | Why they look alike |
|---|---|
| 1.5 and 1.6 with 2.10 | Discipline for principals, for vice principals, and the discipline records themselves |
| 5.3 and 5.4 with 5.9 | Visitor checks, pass and emergency roster, for guest speakers and for the front office |
| 1.9 with 8.7 | The learner's accommodations view, and the special education workflows it depends on |
| 1.8 with 8.8 and OPS-14 | Teacher intervention views; plans, referrals and measures are already built |
| P2 APP-03 (3D learning object) with P3 APP-03 (optional 3D lesson scene) | One optimized 3D object for a lesson |
| P3 INF-07 (local model feasibility) with P3 INF-07 / ENG-06 (private agent runtime) | Both start by measuring a local model on the owner's hardware |
| MW-01 to MW-03 with MSW-01 to MSW-70 | Two plans named Mascot Wars: a curriculum challenge game, and cartoon production with school competitions |



## Mascot Wars / student arts — owner-requested planning track (23 December 2026)

Rows remain planned except where a scoped implementation and evidence are recorded below. Leo owns arts education at every level; Anna coordinates displays, band and cheer; Plato supplies official mascot identity; David/Bia provide sports events, Juan/Rue assist. Original cartoon assets only. Rule 00: nobody ever dies, no permanent injury, blood or gore; complete recovery, comedy and embarrassment over harm. No administrator or agent override. Cartoon props are fictional, not realistic weapons. Preserve official scores. Teacher approval before public display; district policy, rights, privacy, tenant isolation, accessibility and emergency preemption are prerequisites to any applicable release, not deferred until later hardening rows. No public playback before MSW-51 and applicable safety gates pass. ENG-04 scope and source audit required before sensitive implementation. Existing execution queue unchanged.

### Foundation and governance

| ID | Scope | Status |
|---|---|---|
| MSW-01 | Cartoon constitution and Rule 00 | Partial: local structural validator merged in [#1041](https://github.com/topking80/EDUOS-REPO-001/pull/1041); all six named synthetic tests passed on main `98904ef` ([CI unit job](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51864462826/job/160346844869)). Validator verifies fictional fixture vocabulary, recovery beats and refusal of override fields only; no visual/audio/gameplay verification, school authorization or public playback. MSW-51 and all applicable safety gates remain required. |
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

## Video-derived capability queue — 22 December 2026

**Baseline:** [main at `1975a982`](https://github.com/topking80/EDUOS-REPO-001/commit/1975a98265b17de65b53b776d785590ef640f9a6), checked 01:01 Eastern. This is a planning update, not a release or an approval of external packages. The eight shared posts were checked through their captions and relevant panels; exhaustive slide-by-slide, package license, dependency, model and hardware audits are outstanding. Public project links below are capability references, not instructions to install them. Follow [the existing external-capability evaluation](EXTERNAL-OPEN-SOURCE-CAPABILITY-EVALUATION-2026-11-27.md), ENG-04 and ENG-05.

**Reconcile before branching.** WATCH-01 #823, COX-02 #815, COX-03A #827, DIR-06F5F3 #825 and DIR-06F5F4 #828 are merged. DIR-06F5F5 [#829](https://github.com/topking80/EDUOS-REPO-001/pull/829) and APP-03 [#830](https://github.com/topking80/EDUOS-REPO-001/pull/830) were open at this check and have since merged. Do not repeat those changes or edit active branches. The recording screens, publication gates, district-directory operator review and private one-school rehearsal still have their existing priority. No live Master Control/EDEN or school deployment was verified.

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

| Priority / family | Single proposed PR outcome | Depends on / status | Acceptance and boundaries | PRs left |
|---|---|---|---|---|
| P1 ENG-06 (verification and handoff) | Extend existing verification/parallel-work playbooks with a reusable evidence-and-file manifest for one browser journey, safe public research and dry-run asset intake. | Pieces merged (#832, #837, #861, #865); check them against this row first. Use `.agent/skills/verification/SKILL.md`, `.agent/skills/parallel-work/SKILL.md`, `skills/README.md`, existing browser harness. | One synthetic role journey proves real navigation, keyboard/axe, forbidden role and failure; one fixture manifest records source, hash, rights and rejected unsafe file. Pin revision, log actual result; no agent framework, external write, automatic deletion or prompt containing private records. | 1 audit |
| P1 ENG-06 (bounded measurement) | Apply merged #826 to one reproducible existing bottleneck, e.g. ISP simulator or one measured slow route. | Merged #1054: [route registration index experiment](EDUOS-SOFTWARE-INSPECTOR.md#eng-06-bounded-measurement--route-registration-index-25-december-2026), nine paired timings on 736 synthetic source files with identical findings; median 424.044 → 17.788 ms (95.805% reduction). Existing scorer: promising-for-review; not a production latency claim. | Fixed fixture, baseline/candidate revisions, raw timings, hashes and correctness comparison in the experiment. Local 12/12 inspector tests; new shared-path registration regression passed in [main unit job 160419024194](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51886860644/job/160419024194) at `2dc54de95e88366e1aadbaee571bb19dbb496ddf`. This one-measurement slice is complete; no general INF-18 capability or production performance is Verified. | 0 |
| P1 APP-03 (teacher review alternatives) | Add teacher-authored side-by-side explanations/practice drafts with explicit choice to copy into the current lesson. | Merged #833. Reused `public/app/lesson-studio.js`, `lesson-practice.js`. | Browser through Courses: compare two drafts, preserve objective and sources, choose one explicitly, cancel without change, teacher-only answers excluded from student export, no student data/provider/publication, 320px and axe. No implicit overwrite. | 0 |
| P1 APP-03 (storyboard) | Add an editable timeline of short scenes: visual cue, narration text, caption and duration, with preview and transcript. | Merged #838; build on #808/#810/#814. | Preview ordered scenes and captions, legal duration bounds, edit/delete/reorder, accessible pause/reduced-motion/static alternative, no uploads, automatic narration provider or publication. Teacher controls the script. | 0 |
| P2 APP-03 (offline motion export) | Produce one deterministic, rights-recorded animated lesson sample using the native offline media pipeline. | Merged #857; external renderer only if measured gap and separate dependency review. | Same fixture produces matching frame/timing manifest; captions/transcript, audio opt-out and 2D stills; file limits and media playback/accessibility tests, zero runtime network requests. No voice cloning or external APIs. | 0 |
| P2 APP-03 (optional creative practice labs) | Separate teacher-reviewed, independently resettable student browser practice labs: timeline, Rive state-machine concepts, Unity transform concepts and pixel effects. | Merged #1014 and #1018. [Scope and sequential build gates](CREATIVE-PRACTICE-LABS.md); main `487558520b80` [CI 51805648276](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51805648276) passed the named browser practice test and eight model/link tests. Native tools are optional, school-approved and separate; no Unity/Rive provisioning or grade/assignment. | Four distinct lab links, independent tabs, correct/incorrect exercises, reset, keyboard/reduced-motion/static paper alternative, local pixel exports, no API/vendor calls or student data. The browser-only slice is built; native starter packs, school-controlled assignments and pilot device/role tests remain separately gated by the scope document. No native playback or deployment verified. | 0 |
| P2 APP-03 (3D learning object) | One optimized offline 3D activity tied to a curriculum objective, with accurate labeled stills and text alternative. | Intake preflight #926 and authoring skills #944 merged; no activity built. After media sample; teacher/subject review and asset budget. [Local Meshy/Blender and artwork preflight](../scripts/lesson-media/README.md) also supports original static asset candidates for MSW-17/29–32. | Synthetic public-domain or original asset, provenance/rights record, opt-in bounded static GLB/PNG/JPEG preflight with a matching reviewed still; full glTF validation remains required, measured size and mobile rendering budget, keyboard/reduced-motion and fallback tests, no live generation or pupil imagery. | 1 gated |
| P2 LRN-01 (source manifest) | Validate a reviewed manifest of public/open education resources for one subject; show source/date/rights and link-only vs redistributable status. | Merged #886. Social studies proposals import as catalog drafts. District review and checksums remain outstanding. | Reject unsafe URL, unsupported license, duplicate ID and unknown source; preserve human review and provenance. Existing resource catalog/API integration and web/Flutter tests; no automated scraping, import of restricted content or upload of district records. | 0 |
| P2 LRN-04 (teacher handoff) | Save a reviewed lesson as an authorized curriculum draft using the existing curriculum-unit contract, not a parallel lesson store. | Merged #905, #907. APP-03 review; `src/curriculum-unit-routes.js` and existing course/unit authority; ENG-04 confirmation of draft ownership/revision and retention. | Teacher author and principal/district review workflow retained; no automatic publish, no answer keys in pupil output, stale revision and cross-school/district negatives through runtime role, web/Flutter parity in existing workflow.; same-session teacher updates reuse the reviewed structured handoff and require the prior revision (no stale overwrite). | 0 |
| P2 HD-01 (guided walkthrough preview) | Add **Preview steps** before explicit Start in the existing teacher accessibility-settings guide; use the same published steps, manual navigation, Cancel and Stop. | Merged #941. [#861](https://github.com/topking80/EDUOS-REPO-001/pull/861) merged as synthetic web prototype; [Help Desk preview slice](HELP-DESK-ROADMAP.md#hd-01-follow-up-preview-a-walkthrough-before-starting); [Freefall](https://github.com/walidboulanouar/freefall#safety) design reference only. | Desktop and 390px browser: matching preview and guide steps, cancel leaves state unchanged; stale role/school/district/version and live incidents deny Start; keyboard/axe, visible Stop/Escape, reduced-motion and missing-target fallback; no capture, provider, click simulation, background or desktop control, or writes. Preserve pupil safety Help. Flutter and production enablement separately gated. | 0 |
| P3 SPEECH-02 (offline benchmark) | Compare an approved local STT candidate on synthetic or appropriately licensed adult speech and retain accuracy, latency, memory and engine/model hashes. | The tool is merged (#298); no candidate has been measured. Existing `tools/speech-benchmark/` and [SPEECH evaluation](SPEECH-ENGINE-HARDWARE-EVALUATION-2026-11-29.md); hardware evidence owner-dependent. | Reproduce published benchmark contract, no real recordings, no egress, no microphone capture from EdOS; no language/engine approval by benchmark alone. OpenWhispr a reference; use existing whisper.cpp path where applicable. | 1 gated |
| P3 SPEECH-04 (staff dictation gates) | Assemble/reconcile approval and qualification packet for staff-only self-dictation. | Gated: [SPEECH-04 gates](SPEECH-STAFF-DICTATION-IMPLEMENTATION-GATES-2026-11-29.md) S04-A; consent, retention, hardware, language, destination and reviewer approvals required. | No capture or upload in this requirements PR; explicitly fail closed until gates pass. Later separate S04-B–F already documented. Never ambient/group recording, identifiable speaker inference, student/guardian speech or external fallback. | 1 gated |
| P3 OPS-16 (aggregate analysis) | Validate one existing authorized district aggregate report with a deterministic synthetic spreadsheet fixture and clear totals; propose new source only under existing owner scope. | Existing `operations-analytics-routes.js` and `test/integration/operations-analytics.test.js`; ENG-04 before any new source/threshold. | Reconcile totals and date ranges, existing minimum-count suppression, cross-district/school denial, no export of individual records or AI profiling, no new analytics platform. | 1 ready |
| P3 APP-13 (facilities project tracking) | GAP review of project/milestone tracking against existing work orders, inspections and maintenance schedules; register one concrete missing workflow only if found. | Existing APP-13/OPS-05/OPS-06, OpenProject workflow reference. | Document real gaps and owners, avoid replacing work-order records; future separate implementation needs role/tenant tests, audit and accessibility. No second project-management service. | 1 ready |
| P3 APP-13 / DEV-01–03 (local classroom and facilities equipment) | [Classroom equipment readiness, environmental monitoring and teacher-controlled setup proposals](APP-13-CLASSROOM-FACILITIES-LOCAL-EQUIPMENT.md): plan six separately reviewed slices; read-only first, school-owned local adapter only after security review. | Plan merged #910. Existing DEV-01 registry, DEV-03 paired teacher controls, SAFE-02 alert precedence, OPS-06 assets and APP-13 facilities queue. ENG-04 scope and actual caller audit first. No autonomous control, ambient recording, occupancy inference, broad device privileges or life-safety integration. | Synthetic fresh/stale/unknown readings; role, room, school and district denial; teacher review/cancel, approved capability and pairing expiry, active alert preemption/no stale replay, verified outcome, accessible web/Flutter and existing human work-order handoff. No hardware/cloud purchase or rollout. | 6 decision |
| P3 APP-02 (appointment planning) | Requirements and source audit written: [APP-02 appointments brief](APP-02-APPOINTMENTS-REQUIREMENTS.md). The server part (`db/434`), web screens and phone screens are built; a device check and the retention period are left. | ENG-04 brief; the owner approved the server slice on 31 December 2026. | Define allowed staff/guardian relationships, time zone/DST and double-booking negatives, authorized availability only, neutral messages and audit; no public roster, third-party calendar sync, payments or automatic booking during planning. | 0 |
| P3 INF-07 (local model feasibility) | Inventory candidate Dell/EDEN hardware and design a repeatable Linux inference benchmark with hard CPU/memory/disk bounds; [optional NVIDIA PAIR multi-node comparison](INF-07-PRIVATE-EDEN-MULTINODE-INFERENCE.md) only after a measured single-node baseline. | Multi-node plan merged #919. Gated by owner-approved hardware and private synthetic test environment; existing [pilot plan](MASTER-ROADMAP-HISTORY.md#current-priorities--21-december-2026-1004-pm-eastern). | Report real hardware/OS/model license/hash, time-to-first-token, steady-state throughput, resource limits and OOM behavior; no live student records, self-modifying OS, model egress or purchase. Benchmark design may precede hardware; execution requires the host. | 1 gated |

**Dependencies and stop rules.** #830, then the APP-03 alternatives → storyboard → offline media → optional 3D chain are sequential because they share the editor and browser fixtures. LRN-01 and LRN-04 use existing catalog/curriculum contracts; do not invent overlapping storage. HD-01 → HD-06B → HD-06E is independently gated. SPEECH-02 → S04-A eligibility is separate from lesson narration; offline synthetic teacher-approved narration is not staff capture. ENG-06 and requirements-only rows can proceed independently on disjoint files after checking open branches. Assignments to students, publication, external integrations, real records, paid hosting and production rollout are not authorized by this queue.

Before any external dependency proposal record exact repository/revision, maintenance/security, SBOM and license (including generated assets and model/data rights), data flow, role/tenant boundaries, required hardware and ongoing costs, no-egress/default-disabled behavior and rollback. Prefer original code and existing packages. No source, credentials or identifiable school information to external models/tools. No replacement SIS, marketplace, identity, authorization, emergency, or finance system. Release gates are unchanged.

### Saraev clips follow-up — 22 December 2026, 07:19 Eastern

Reviewed 30 loaded captions from [saraev.clips](https://www.tiktok.com/@saraev.clips),
not the entire account or full video transcripts. The following dispositions
refine the existing queue; they are not new permanent roadmap IDs or permission
to install third-party code. #831 is merged at `7bdc6623`; #832 (asset
manifest) and #833 (teacher alternatives) were open at this check. #834–#836
are other active slices, not work to duplicate.

| Existing family | Candidate / disposition | Next bounded outcome and proof | PRs left |
|---|---|---|---|
| ENG-06 / HD-01 | [NOCA](https://github.com/NVIDIA/NOCA) and [security design](https://research.nvidia.com/ai-security/five-controls-help-keep-computer-use-agents-within-scope). Adapt isolated targets, stale-observation checks, reconciliation and exact approval, independent evidence. | Apply updated [.agent verification playbook](../../.agent/skills/verification/SKILL.md) to one synthetic Help/settings journey. Prove changed role/revision is refused, uncertain write does not duplicate, missing postcondition is unverified. No production access, deployment or new agent framework. | 0 |
| LRN-01 / LRN-04 | [Microsoft MarkItDown](https://github.com/microsoft/markitdown/blob/main/README.md#security-considerations), local document-to-text extraction candidate. [Fixed synthetic benchmark and acceptance matrix](LRN-01-04-DOCUMENT-MARKDOWN-BENCHMARK.md). | Test design merged #920; not run. Compare a synthetic/public-domain PDF, DOCX or PPTX golden fixture with normalized text, retained original/provenance, headings, tables and explicit omissions. Restrict file paths, size/time/memory, parser permissions, no plugin discovery, network, archives or hosted image/audio processing. Teacher reviews before curriculum handoff; link-only if rights uncertain. Measure fidelity and token cost instead of repeating promotional numbers. Audit existing catalog and dependencies first. | 1 idea |
| APP-03 | [HyperFrames](https://github.com/heygen-com/hyperframes) frame-clock rendering reference; retain existing offline Manim/FFmpeg as default. | The native offline export is merged (#857). After #833 and storyboard, render one teacher-reviewed curriculum sample twice with matching frame/timing manifest, transcript/captions, still alternative, size budget and #832 provenance. No media copying, account access, telemetry, external services or unreviewed dependency. Evaluate renderer only after a measured gap. | 0 |
| ENG-06 / APP-03 | [Anthropic agent workflow guide](https://www.anthropic.com/research/building-effective-agents): bounded workers and evaluator feedback. | Reuse existing verification/arena skills and #826 scoring, not a second orchestration system. Record goal, pinned input and revision, allowed paths, actual check result, limitations and independent review; no worker may publish student materials. | 0 |
| LRN-01 | [AI-learning resources clip](https://www.tiktok.com/@saraev.clips/video/7718717731956133142): candidate high-school/CTE AI literacy sources. | Separately validate official course links, license, age/grade suitability, accessibility, no student account/data requirement; use teacher-curated resource links only. No imported lessons without rights. | 1 idea |
| STATE-01 / LRN-01 | [Knowledge consistency clip](https://www.tiktok.com/@saraev.clips/video/7716993880805133590): provenance and conflicting sources. | Extend existing source-review practice with jurisdiction, authority, checked date, source revision and conflict status. A newer source alone never overrides authoritative evidence; show unresolved conflicts. No private memory export or new knowledge store. | 1 idea |
| APP-03 | [Editable SVG clip](https://www.tiktok.com/@saraev.clips/video/7717290821896228118): defer generated vector assets until a real need. | Prefer existing deterministic vector work; if a gap is proved, test one teacher-owned diagram for labels, geometry, rights, active SVG/remote references and accessible text. No unreviewed model installation. | 0 |

Skip tools that weaken consent/safety, route private source or secrets to
unapproved providers, automate social publishing, clone identities, or read
unrestricted chat history. The first four rows have primary project or
research references; the last three are candidate directions, not validated
components. No external tool, license, accuracy, performance or commercial
use approval is asserted. The existing staging and security gates remain
unchanged.

### 27 December follow-up — owner-shared reference (caption only)

One post was shared: [@nicksaraev.extra](https://www.tiktok.com/@nicksaraev.extra/video/7712111681102417174).
Coverage is CAPTION_ONLY ([ENG-06 source policy](ENG-06-AGENT-SOURCE-READING-POLICY.md)): the creator's
caption was read, not the clip, and nothing in it was verified. It says OpenAI and Cisco released "Shirudo",
a free open-source Linux tool in which AI agents write a blocking shield on a live system when a new
exploit appears, to buy time to test the real patch.

| Existing family | Disposition | Limit | PRs left |
|---|---|---|---|
| ENG-06 / Castle (security defense) | Link-only watch item. If the tool is confirmed from a primary source, Castle may summarize its public advisory as evidence for an owner-reviewed exposure check. | No install, no run, no autonomous change to any live system: agents propose and people approve. Confirm existence, license, maintainers and scope from a primary source before any further step. | 0 |

### 22 December evening follow-up — owner-shared capability references

Planning snapshot against main `426156cf`; #867 lesson exports, #869 synthetic evaluation and #870 safe walkthrough roadmap are merged. #863 and #865 were reconciled with main `cb021ece` and remain under independent CI review; #872 end-of-day model, #873 district Morning Brief API and #874 risk-review skill are open drafts, not deployed. Re-check exact heads and open work before each implementation. These references are ideas for original EdOS slices, not permission to install tools, send outreach, buy hosting, ingest content or enable live agents.

| Existing roadmap family / priority | Proposed next PR and dependencies | Acceptance evidence / limits | PRs left |
|---|---|---|---|
| P1 LRN-01 / APP-03 | Teacher-curated source discovery expansion from the [Dominion resource-list panel](https://www.tiktok.com/@domwon2020/photo/7707109458865933599). The collections are merged (#867); none of the sources below is in the app yet. Reuse Lesson Studio's existing source collections (#867), eleven subject starters (#830) and catalog/source manifest work. Initial sources below; no scraper or new search provider. | One reviewed source per relevant subject, exact title/URL/edition or dataset revision, checked date, rights notice, accessibility and age appropriateness. Teacher chooses source and reviews original activity, answer key and student preview; print and offline alternatives. Link-only unless item rights and intended use are verified. Refuse unknown rights, unsafe links, unlicensed copies and private credentials. | 1 ready |
| P2 FIN-09 / FIN-11 | School community-resource funding opportunities inspired by [Sellbird](https://github.com/ethanplusai/sellbird). ENG-04 scope first: public grant, business or nonprofit partner opportunity, eligible school need, deadlines, source and draft review. Reuse existing grants and fundraising workflows; distinguish discovery from award, expenditure and accounting. | One synthetic school supply need and public opportunity, documented eligibility/source/date, review queue and district isolation. No harvested private contacts, student/family details, mass messaging, automatic sending, collection of payments, bid/award commitment or integration with external outreach tools. Independent authorized staff reviews any future correspondence. | 1 decision |
| P3 INF-07 / ENG-06 | Private EDEN agent-runtime evaluation from [Hermes Agent](https://github.com/NousResearch/hermes-agent) and the [Shiva Tech Bytes caption](https://www.tiktok.com/@shiva.bytes/video/7720041214510157069). First measure owner-approved Dell hardware, isolated Linux/Compose and local model feasibility; then test one non-consequential role-scoped scheduled workflow. Map verified closeout/reconciliation (#872), Morning Brief (#873), and evaluation gate (#869) into the existing service architecture. | Prove fixed resource bounds, restart recovery without duplicate action, stale/foreign scope refused, no provider fallback or outbound private data, no unbounded terminal/Telegram bridge. Gate by INF-03 private staging, approved identity, model/license and hardware/security review. Capture pinned model, memory, latency, recovery and direct costs; no hardware or free-service guarantee. | 1 gated |
| ENG-05 cost gate | [CentriX AI tools pyramid](https://www.tiktok.com/@centrix.ai/photo/7714543844582378804) suggests selecting tools by function rather than subscriptions. Reuse native EdOS provider gateway, workflows, knowledge, lesson media and existing UI design system; no second application builder, orchestrator or separate knowledge store without measured gap. | Before any dependency proposal compare existing native path, local candidate and external service using #869 where applicable; license, operating cost (including electricity/hardware/model usage), accessibility, CPU/RAM, data-flow, rollback and no-egress/default-off. No paid subscription, external source upload or blanket recommendation derived from the infographic. | 0 |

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

| Priority / proposed slice | Smallest next PR and dependencies | Acceptance evidence / stop rules | PRs left |
|---|---|---|---|
| P1 UI-03 / UI-EDOS-THEMES-01 — visual patterns | Borrow hierarchy from [Magic UI Bento Grid](https://magicui.design/docs/components/bento-grid), active tabs and cards from [Aceternity](https://ui.aceternity.com/components/tabs), restrained [Motion Primitives disclosure](https://motion-primitives.com/docs/disclosure) and [React Bits](https://reactbits.dev/) interactions. Inventory current web/Flutter views and owner-owned theme picker first; use `design-tokens/eduos-tokens.json`, generated theme tokens, existing semantic components, CSS and Flutter transitions. No React/Tailwind migration. | One real role workflow, before/after screenshots at 320, 390 and 1280 CSS px (and native Flutter equivalents), full keyboard/focus and 44px targets, axe, light/dark/high-contrast/forced-colors, large text/reading spacing and reduced motion. No hover-only information, layout shift, animated numbers hiding real data, or decorative motion in emergency/lockdown screens. Compare exact-head performance and bundle size. | 1 ready |
| P1 UI-02 — school mascot authoring foundation | Audit `public/eduos-branding.js`, `public/eduos-school-avatar-model.js`, `src/branding-images.js`, `db/011_school_branding.sql` and #537/#539. Finish missing static avatar integration before building an explicitly separate, versioned school-approved pose pack (idle, greeting, celebrate, help, explain). Preserve the existing published school identity, colors, role-scoped draft/publish/restore and safe fallback. Use #841's local Rive/SVG runtime and `mobile/flutter/assets/branding/eduos_mascot.rig.json` as references; arbitrary uploaded artwork is not assumed riggable. | Synthetic school A/B and district default: rights/source, size/type, safe fixed asset schema, school-scoped editing, preview then publish, rejected draft/foreign asset, asset revocation/restore, static/reduced-motion mode and web/Flutter parity. No active SVG, remote fetch, faces, student likenesses, automatic rigging or third-party upload. Review Rive asset rights and watermark independently; no paid account required for the fallback. | 1 ready |
| P2 APP-03 — character scene builder | Extend the existing teacher storyboard and #857 deterministic local media export with selected approved mascot poses, scene order, caption/narration text, duration, framing (wide/medium/close/overhead), timing/spacing, anticipation/easing, pause and printable stills. [Animation Mentor](https://www.animationmentor.com/resources/ebooks/), [Adobe animation principles](https://www.adobe.com/creativecloud/animation/discover/principles-of-animation.html), [Motion](https://motion.dev/docs), [Anime.js](https://animejs.com/documentation/), [Theatre.js](https://github.com/theatre-js/theatre) are workflow references; use existing native renderer first. | One teacher-reviewed original mascot lesson, deterministic frame/pose/asset/caption manifest, matching replay, content and age review, no answer-key leakage, accessible pause, transcript and printable alternative, no external runtime or automatic publishing. Compare at most one optional timeline library to the native implementation only if a measurable gap remains. No unlicensed book/media copies, voice cloning or classroom capture. | 1 gated |
| P3 APP-03 — optional 3D lesson scene | Use [Spline glTF/GLB export](https://docs.spline.design/exporting-your-scene/files/exporting-as-gtlf-glb) and [scene optimization](https://docs.spline.design/exporting-your-scene/how-to-optimize-your-scene) as authoring references; existing offline asset manifest and roadmap 3D slice remain controlling. [FreeMoCap](https://github.com/freemocap/freemocap) is deferred offline production research only. | One original/rights-cleared static/animated lesson object without remote URLs or scripts, fixed model/texture size and measured mobile frame/load budget, no student imagery, tracking, motion capture or hosted embed; identical teaching information in annotated still/print alternative. | 1 gated |
| P2 Mascot Wars — MW-01 (proposed feature identifier; requirements first) | Define optional school-controlled, age-appropriate mascot challenge mode for math, reading, science, trivia, creative projects and school-spirit events. First scope: one synthetic school, staff-selected challenge and age band, authored mascot preview, solo/team participation, deterministic scoring based only on challenge results, and teacher review. Mascot presentation is playful and non-injurious; no realistic violence, humiliation or chat. Existing school authorization and publication lifecycle govern the experience; no parallel identity store. | ENG-04 requirements and threat/data-flow review; specify age bands, staff moderation, opt-out, accommodations, fairness, scoring/ties/reset, anti-cheat, teacher approval and no financial incentives. Two identical synthetic runs have identical scores. No purchases, wagering, loot boxes, advertising, student names/photos/grades/attendance, hidden profiling, or points from real safety/discipline events. | 1 decision |
| P2 Mascot Wars — MW-02 (local prototype) | After MW-01 and approved pose pack: playable school-local browser challenge with two fictional or approved school mascots, curriculum prompts, visible rules, clear progress, cooperative and solo options; accessible static mode; native Flutter parity in a separate slice. Use only teacher-approved questions/assets and a bounded deterministic rules engine; allow staff to preview, start, pause, end and retire the challenge. | Replay tests for valid/invalid answers, ties, duplicate submissions, timeouts, role/tenant denial, no score from AI narration, reduce-motion and keyboard tests, 320px phone and desktop. No new live student identity store, public leaderboard, automated enrollment, external AI or real-time chat. Prefer synthetic fixture; operational rollout requires separate review. | 1 gated |
| P3 Mascot Wars — MW-03 (opt-in school rivalry) | Only after local accessibility, authorization and privacy evidence: consider school-v-school, teacher-moderated leagues and events with an explicit agreement by participating school/district authorities. Reuse the existing district federation governance; ENG-04 determines what aggregate challenge/team result can be released and whether federation is necessary. Not the Classroom Exchange, not a gradebook, not a real athletic official record. | Both schools opt in; withdraw/expire and deny unrelated school/district; server-authoritative scoring, replay/idempotence, approved mascot rights, safe display names, published challenge versions, minimum-cohort/suppression rules or fictional school-only totals; no individual results, identities, rosters or identifiable small groups leave the school. No public ranking by default. Pause on incident; staff-approved review and end-of-day evidence. No live inter-district exchange until separate approval. | 1 gated |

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

| Agent PR order above | Status | PRs left |
|---|---|---|
| Step 1: inventory each existing agent | [ENG-06 F source inventory](ENG-06-AGENT-INVENTORY.md): 16 roster identities, six staff use cases, existing tests and distinct planned lanes. Documentation only; independent review and post-merge CI required. No new authority or Verified claim. | 0 |
| Steps 2 to 4: evaluation gate per agent, one read-only adapter, per-agent closeout | The gate (#869) and the closeout model (#872) are merged as offline tools | 3 gated |
| Step 5: local runtime | Same work as P3 INF-07 above | 0 |

References: [Atlas Growth component panel](https://www.tiktok.com/@atlasgrowth.co/photo/7701444346159140129), [Jack Roberts motion/chart reference](https://www.tiktok.com/@jackroberts____/video/7706188024962420001), [camera framing reference](https://www.tiktok.com/@sferro21/video/7719601540780035350). Use references as design patterns rather than copied assets or third-party instructions. The above is a requirements queue only; source license and school approval are per item. No packages, live models, student data, shared game service or code execution are authorized by the roadmap itself.

### 23 December 2026 — EDEN voice assistance and private translation

Owner direction: learn from [OpenUltron](https://github.com/codeWithNitish01/OpenUltron) and [LibreTranslate](https://github.com/LibreTranslate/LibreTranslate); translation is enabled by an administrator during family or child setup. These are proposed build slices, not deployed capabilities. Reuse I18N-01 (#569, #572, #695), HD-01, SPEECH-02/04, INF-07 and ENG-06; do not introduce a second agent platform or bypass their existing approvals. The references have different licenses (Apache-2.0 and AGPL-3.0 respectively); review exact component/model licenses and obligations before integration.

| Ordered PR slice | Proposed scope | Acceptance / stop criteria | PRs left |
|---|---|---|---|
| P1 I18N-01 — administrator-controlled translation setup | Server part, web and phone screens built (db/435, `src/language-routes.js`, `public/app/app.js`, `mobile/flutter`); not tried on a device, and nothing is translated. [Translation setup brief](I18N-01-TRANSLATION-SETUP-REQUIREMENTS.md). Extend existing family/child onboarding and person-level language preference: authorized school/district admin explicitly enables or disables translation for each family or child and selects the preferred supported language; preserve independent guardian/child preferences and existing locale settings. Default off pending explicit enablement; no mass enablement. Family can request a correction. Document scope, precedence, revocation, audit and handling of siblings and shared guardians. | Synthetic web and Flutter journeys create/edit/read settings, denied role and cross-school/district, sibling isolation, stale setting and disablement, supported-language validation, access to original, keyboard/screen reader and RTL/fallback. Reuse existing onboarding authority, server authorization and RLS; no real family records or external provider. | 1 ready |
| P2 INF-07 / I18N-01 — isolated EDEN translation benchmark | Evaluate LibreTranslate/Argos as a separately isolated, optional local service. Start with synthetic English–Spanish notices and lesson text; record model/version/hash/license and compare human-reviewed meaning, names/placeholders, numbers, dates, negation, latency and CPU/RAM/disk on approved Dell hardware. Expand language pairs only after qualification. | No public endpoint, no unapproved egress, no source or school data sent out, no request/result text logging or caching, bounded input/queue/concurrency/time, unsupported pairs and unavailable service fail visibly; no silent cloud fallback. Verify offline restart, zero outbound requests, secure service identity, health and resource limits. Separate license/operations approval before service deployment; no new dependency in this roadmap PR. | 1 gated |
| P2 I18N-01 — governed translation surfaces | After setup and benchmark gates, introduce a role-scoped adapter in EDEN that respects the enabled person and current context; start with approved synthetic school notices, then teacher-owned lesson drafts, family communications, Help and transport/nutrition content in separate reviewed slices. Original always accessible, machine translations labeled; teacher/staff review before publishing consequential text. SafetyOS uses human-reviewed versioned emergency translations only, never a live translation dependency. | Verify same source/version and target-language selection; language preference does not broaden content authorization. Cross-tenant/role denial, revocation, incorrect or missing translation, stale source, placeholders, RTL/accessible web and Flutter views and no retained raw text. Never auto-send, auto-publish, interpret legal/medical/disciplinary decisions or delay an emergency notice. | 1 gated |
| P2 HD-01 / ENG-06 — EDEN voice-command preview | Adapt OpenUltron's and [Stardive's](https://github.com/DanielOu1208/stardive#features) voice interaction and interruptible assistance patterns to EdOS-native, allowlisted staff actions, initially using typed synthetic speech transcripts only. [Offline text-command rehearsal](ENG-06-AGENT-EVALUATION.md#eden-text-command-rehearsal-hd-01--eng-06) tests final-command readback, explicit Start, stop/expiry/replay and observed manual Help → Display postcondition; no app adapter or speech capability yet. Preview the proposed in-app manual walkthrough (or draft), require explicit Start/confirmation for any consequential action, keep text input and a visible Stop/Escape. Use existing role-scoped tool registry, review and closeout; Castle enforces scope and records redacted evidence. | Deny unknown intent, unauthorized role/school, stale session or guidance version and injection in transcript or tool results; cancellation/timeout, no partial-command action or timer-as-approval, keyboard and screen reader, original text editable, no hidden execution or writes. No OS-level input automation, remote desktop, screenshots, background microphone, biometric voice identity, external fallback or student audio. | 1 gated |
| P3 SPEECH-02 / SPEECH-04 — optional staff voice input | Only after existing speech qualification and staff dictation approval gates and the text-preview slice: compare local push-to-talk speech recognition and optional read-aloud on owner-approved synthetic/licensed adult material. Explicit microphone consent per session, visible capture indicator and immediate Stop; text-first alternative and staff review. EDEN local only and bounded to authorized EdOS context. | Prove synthetic recognition quality, latency, memory, narrow permissions, cancel/discard and no replay after restart, no ambient or group/student capture, no raw audio retention or third-party egress, no voice biometrics, no automatic command execution. Do not enable on family/student devices through translation accommodation. | 1 gated |

**Sequence:** administrator setup contract → synthetic private translation benchmark → one reviewed translation surface at a time. The synthetic voice-command preview may proceed independently after HD-01/ENG-06 checks; live microphone is separately gated by SPEECH-02/04. No purchase, app installation, provider registration, actual school data, or deployment is authorized by this roadmap. Reference: [LibreTranslate configuration](https://docs.libretranslate.com/guides/installation/), [OpenUltron security assessment](https://github.com/codeWithNitish01/OpenUltron/blob/main/SECURITY-ASSESSMENT.md) (maintainer-reported, not independent assurance).

### 23 December 2026 research intake follow-up — remaining proposed ideas

The owner's 23 December 2026 caption-based research report covers Saraev Archive clips and Cameo visual references and is pinned to `dd10ef7b`. The linked videos, repositories and licenses have not been verified. Outside tools are references to evaluate, not dependencies. Every idea below is proposed, not built. Only Adapt and Evaluate items are included. Reject and Defer items are omitted. The external skill intake safety check is tracked separately as ENG-06 skill intake. Existing priorities, gates and human-approval rules are unchanged. Nothing here authorizes installing packages, connecting providers, spending money or using school data.

| Existing roadmap item | Proposed idea (not built) | Evidence and limits | PRs left |
|---|---|---|---|
| P1 APP-03 (storyboard) | Let teachers comment on scenes, undo revisions and resume from revision history. Before export, give teachers a quality sheet to check scenes, captions, rights and version. | Clips 3, 52. ContentSkills and Scarlet are editor references only. Extend the existing storyboard and #867 exports. Reuse caption exports for transcripts and subtitles. Keep replay deterministic. No duplicate hosted platform, social publishing, remote asset fetching, voice cloning or pupil recordings. | 1 idea |
| P2 APP-03 (offline motion export) | Suggest excerpts and captions only from approved local recordings the teacher owns. The teacher chooses what to use. Follow one clear narrative arc with consistent original characters. | Clips 2, 5, 20, 25. Offer interactive scenes such as scroll stories only with an accessible static alternative. Respect reduced motion. No scraping, automated social publishing or copying third-party media. | 1 idea |
| P2 APP-03 (3D learning object) / MSW-11 CTE production | Later, offer optional teacher presets for lesson and mascot illustrations. Styles include exploded assemblies, cross sections, labeled anatomy, isometric and top-down views, six-view object references, scale comparisons, material close-ups, mascot turntables, paper or plush concepts and model-kit assembly steps. | Cameo visual references and clips 68, 70. Make first-party presets visible to teachers, with no hidden commands. These are illustration directions only, without validated geometry, engineering drawings or certifications. Preserve approved mascot identity and poses. Require clear labels, subject-matter review and diagrams that print well in monochrome. Use original artwork only. No copied prompt cards, artwork or brand assets, claimed product affiliations or pupil likenesses. | 1 idea |
| P2 LRN-01 (source manifest) | After the source catalog audit, evaluate Openverse as a reference for finding media by link and checking rights. | Clip 68. Record the original publisher URL, item-level license and attribution. Exclude personal data and items with uncertain rights. No automatic ingest or redistribution. | 1 idea |
| P3 HD-06B (citation retrieval) | Check answers to common school questions against approved, versioned Help articles using synthetic questions only. | Clip 6, OpenAEO question audit concept. No marketing or SEO audits or scraping. HD-06B gates remain unchanged. | 0 |
| P1 ENG-06 (verification and handoff) | Have people review plans and diffs before consequential work. Compare plan revisions, reject stale approvals and record explicit sign-off. Explain each change in plain language with supporting code evidence. | P1 candidate from clips 56, 71. Plannotator is a UI reference only. Keep PR review as the source of truth. Use a read-only trial with synthetic data. No hooks that read private sessions or send diffs to outside services. | 1 idea |
| P1 ENG-06 (bounded measurement) | Benchmark command-output compression by comparing raw logs with bounded summaries. Evaluate RTK as a reference. | Clip 9. Review the exact distribution's license before any use. Retain full raw output. Summaries must preserve exit status, assertions, stack traces, paths, line numbers and every failed test. No API proxy, telemetry, silent filtering or credential sharing. | 1 idea |
| ENG-06 agent memory / STATE-01 LRN-01 provenance | Limit agent reference notes to approved sources within scope. Record provenance, human review and expiry for each note. | Clip 16. No raw student conversations, broad shared memory or new knowledge store. | 1 idea |
| Privacy / Health Office boundaries | Keep health data out of agent training and retrieval. | Clips 59, 60. Their platform-policy claims are unverified. EduOS makes no compliance claims without documented evidence and review. | 0 |

### 25 December 2026 — owner-requested developer tool evaluation

Owner requested adding all three candidates from the [GitHub Now reference](https://www.tiktok.com/@githubnow/photo/7722932463189658913) to the build list. Public project READMEs were checked on 25 December against planning baseline `720930a88ff9`; implementations, pinned dependency versions, transitive licences, security and measured compatibility are not verified. This is three **planned PRs**, one per outcome below, not permission to install packages, send data to vendors, enable agents, change the existing gateway, spend money or deploy. Reconcile against current main/open work before branching and use existing roadmap families.

| Priority / existing family | Proposed next PR and scope | Acceptance evidence / limits | PRs left |
|---|---|---|---|
| P1 APP-03 / ENG-06 — isolated Python evaluation | Evaluate [Pydantic Monty](https://github.com/pydantic/monty) (MIT-labelled Rust interpreter for a Python subset) against the existing classroom coding/practice and EDEN tool boundaries. One offline, developer-only synthetic arithmetic/programming exercise and sandbox evaluation report; Plato is the potential instructional consumer and Castle provides independent negative-boundary review. Read current practice-lab and tool contracts first; ENG-04 owner scope and dependency/security approval before execution or classroom integration. | Pin candidate/version and licence; record supported syntax, correctness, latency and memory against current approach. Prove time, instruction/output and memory limits, clean cancellation, no ambient file/env/network access, host-call default denial, no credentials, student data, secrets or source exposure. A refused or incomplete candidate is a valid report outcome. No hosted sandbox, unrestricted Python, process spawning, cross-tenant mounts or student execution endpoint. | 1 decision |
| P2 ENG-06 / INF-07 — model gateway comparison | Evaluate [LiteLLM](https://github.com/BerriAI/litellm) as a possible adapter behind the existing `src/ai/gateway.js` and `src/ai/providers.js`, not a new authority or replacement. Compare deterministic local fallback and mocked Gemini, Claude and OpenAI routing with existing provider behavior; review [AI provider egress](AI-PROVIDER-EGRESS.md), current EDEN callers, provider costs, exact distribution/licence and dependencies. Owner/security approval before any integration or provider enablement. | Synthetic fake-provider tests for unavailable provider, timeout, retry/fallback and duplicate requests, existing role/use-case/budget/redaction and egress denials; verify no unapproved fallback, no bypass of usage reservation/settlement, no secret logging, no retention or real provider call. Report tradeoffs and cost exposure (provider calls are not necessarily free); keep existing deterministic local path and rollback. No key, network or account changes. | 1 decision |
| P3 ENG-06 / UI-03 — headless screen evidence | Adapt [Rune](https://github.com/anomalyco/rune)'s headless screenshot and element-tree verification approach, not its pre-release UI framework. Use existing web browser and Flutter testing tools on one synthetic teacher or learner journey; audit current screenshot/semantic coverage before selecting an uncovered journey. | Record exact revision, phone/desktop viewport, deterministic screenshot and semantic/accessibility tree, allowed role and negative role, keyboard/focus, large text, reduced motion and axe where applicable. Deliberately break a fixture assertion and verify failure rather than accept screenshot-only confidence; omit actual school records. No Flutter migration, new native engine, vendor download, weakened tests or changes to production UI. | 1 ready |

**Sequence and ownership:** Monty is the first candidate for separately approved offline evaluation; LiteLLM is independent at mock-only planning stage, but gateway integration remains owner-gated. Rune-style verification may proceed independently with existing test tools and disjoint fixtures. The repository owner is accountable for approval of any security-sensitive, provider or runtime changes; retain exact-head independent review and existing ENG-05 release gates. Each later PR must demonstrate its named acceptance evidence, not merely add a dependency. The three rows add a floor of three planned PRs (two decision-gated, one ready after current-main audit); the earlier dated count remains a historical snapshot.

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

| # | ID | PR scope | Depends on | Acceptance test | Who | Status | PRs left |
|---|---|---|---|---|---|---|---|
| 0.1 | TRN-02 | Driver reassignment API and DB guard | — | `transport-driver-assignment.test.js` | Agent | Merged #416 | 0 |
| 0.2 | OPS-10 | Slice 1: confidential meal-price category | OPS-09 slice 1 | `meal-eligibility.test.js` | Agent | Merged #417 | 0 |
| 0.3 | TRN-03 | Negative tests: who may not assign or revoke a rider, through the API and direct SQL | — | `transport-rider-authorization.test.js` | Agent | Merged #419 | 0 |
| 0.4 | TRN-07 | Vehicle inspections against real PostgreSQL as the runtime role | — | `transport-vehicle-inspections.test.js` | Agent | Merged #420 | 0 |
| 0.5 | TRN-02 | Driver schedules (which runs a driver covers on which days) | 0.1 | schedule integration test with conflicts and negatives | Agent | Merged #427 | 0 |
| 0.6 | TRN-02 | Web and Flutter assignment screens | 0.1, 0.5 | browser smoke + `operations_screens_test.dart` | Agent (owner review) | Merged #581: route driver, weekly plans and coverage screens on the Transport tab (web) and Manage bus drivers (Flutter); no API, database or permission change | 0 |
| 0.7 | TRN-GPS | Driver-controlled active-run sharing in the Flutter driver app, under TRN-GOV | TRN-GOV | Dart test: shares only during the driver's in-progress run | Owner (separate review) | API merged (#357, `db/215`); the assigned driver's Flutter phone now sends only during its own open run; no family reads the position. [Requirements](TRN-GPS-DRIVER-SHARING-REQUIREMENTS.md) answered by the owner (#990). Merged: ending the family read of the position (#992). Slice 2 phone sharing merged (#1005, `driver_route_screen.dart`, `lib/core/bus_location_sharing.dart`). The iOS build setting that drops the location plugin's "Always" request merged (#1010); server-side 3-hour cap merged (#1045). Field trip exception (owner, 26 December, "Link the trip"): a lead puts buses on a trip and, on the approved trip's date, its run shares until 1 hour after the planned return (`db/405`, merged #1084; not yet proved on a device). [Dated main acceptance](MASTER-ROADMAP-ACCEPTANCE.md#not-verified-and-why) records passing runtime-role, static and Flutter tests; real-device/store/operational and separate owner review gates remain. No remaining implementation PR counted for this slice | 0 |
| 0.8 | TRN-ETA | Guardian arrival-notice screens and preset control; #441 corrected an arrival exception note but did not deliver the screens | 0.7 | browser + Dart tests | Owner | API (#358, #441, #497) and the guardian on/off switch (#963, #965) merged. Families get only the notices, no map or position (owner, 24 December). Typed stop locations merged (#1015): a principal or the superintendent types a stop's latitude and longitude, or clears both, in the web and Flutter stop editors; only the managers' route list returns them. The driver's preset picker (arrival notices on the driver's open run, phone and web) merged #1016; only stop editors read stop coordinates (#1043). No real-device proof | 0 |
| 0.9 | TRN-08 | Dismissal and transport crew screens (web, Flutter) | `db/227` | browser smoke + `dismissal_crew_screen_test.dart` | Agent (owner review) | Merged #582: principal names and removes crew members and the superintendent views a school's crew (Transport tab, web and Flutter); SROs, counselors and secretaries get a Dismissal tab. #583: once reunification starts, a named crew member opens the pick-up line from the Safety screen. #589: school secretaries get Staffing, Dismissal and Messages in Flutter; gift accounts stay on the web | 0 |

## Wave 1: complete the role applications

| # | ID | PR scope | Depends on | Acceptance test | Who | Status | PRs left |
|---|---|---|---|---|---|---|---|
| 1.1 | APP-09 | Library integration tests on real PostgreSQL (catalog, circulation, school scope) | — | `library-circulation.test.js` (integration) | Agent | Merged #424 | 0 |
| 1.2 | APP-09 | Reservations, overdue notices, reading programs | 1.1 | integration test with family and cross-school negatives | Agent (owner review) | Merged: hold queue #425, family notices #426, reading log #428; screens #584 (holds and overdue notices), #585 (reading log) and #586 (librarian student search: their own school, name and grade only) | 0 |
| 1.3 | APP-13 | Facilities inspections and preventive-maintenance schedules | OPS-05 | integration test | Agent (owner review) | Merged: inspections #430 (schedules exist in `db/029`), web and Flutter screens #587 | 0 |
| 1.4 | APP-13 | Maintenance parts inventory and work-order assignment | 1.3 | integration test | Agent (owner review) | Merged: parts inventory #431, web and Flutter screens #588 | 0 |
| 1.5 | APP-04 | Principal discipline management | ENG-04, 2.10 | integration test | ENG-04 first | Not built. Requirements brief #442; owner, 7 December: document only, no build | 1 decision |
| 1.6 | APP-05 | Vice principal delegated discipline | 1.5 | integration test | ENG-04 first | Not built; same hold as 1.5 | 1 decision |
| 1.7 | APP-07 | Medication administration record and authorization | ENG-04 | integration test with read log | ENG-04 first | Not built. "Medication" is only a visit reason in the health office; same hold as 1.5 | 1 decision |
| 1.8 | APP-03 | Teacher intervention and reporting views | OPS-14 | integration test | Agent (API), Owner (screens) | Teacher referrals and plan measures exist (#362, #363, #621, #756). Lesson co-writing #1177 is separate. Owner to define reporting scope and acceptance before implementation | 1 audit |
| 1.9 | APP-01 | Learner-facing accommodations view | LRN-07 | integration test | ENG-04 first | A learner sees their extra quiz time and read-aloud setting on Grades and before a quiz; no fuller accommodations view | 1 decision |
| 1.10 | APP-02 | Multi-child family finance and Flutter activities parity | — | Dart test | Owner | Trips, programs and replies #964, enrollment #978 and tickets are on the phone. Clubs & Sports and event browsing #1178 is read-only; #1274 adds club/team filtering and member counts. For families, `upcoming=true` excludes finished events before the limit (#1285), and paging shows activities and events beyond 500 rows (#1286). The phone opens a payment's receipts as the web does, shows a guardian who looked at a child's history, and releases records waiting for a guardian. A parent opens their school apps from Children, as on the web (LTI tools still open on the web). An adult starts a homeschool or registers a private school from Account on the phone, as on the web; pupil accounts are not offered it on the phone. Review remaining activities parity and finance across children separately | 2 ready |
| 1.11 | APP-14 | IT access reviews (API) and Flutter device/integration screens | — | integration + Dart tests | Agent (API), Owner (screens) | Merged: access reviews API #429; Flutter Apps, Classroom devices and Data links #616; deciding schools' app requests on the phone #991; web access-review decision screens on Staffing #1090 (standings, review windows, proposals signed off). Phone access-review screens (Staffing › Staff access reviews) in #1091. Left: production rollout evidence | 0 |
| 1.12 | APP-15 | Substitute shift submission, lead confirmation and handoff PII screening | OPS-02 | integration test | Agent | Merged #443. Production rollout evidence remains | 0 |

## Wave 2: school and district operations

| # | ID | PR scope | Depends on | Acceptance test | Who | Status | PRs left |
|---|---|---|---|---|---|---|---|
| 2.1 | OPS-03 | Employee onboarding and offboarding checklist screens (access changes remain in access reviews) | — | `employee-checklists.test.js` + browser smoke + Flutter widget test | Agent (owner review) | Merged: API and database #458 (`db/262`), web and Flutter screens #555. The checklist does not grant or revoke access; operational acceptance remains | 0 |
| 2.2 | OPS-04 | Staff credentials and certification expiry tracking | 2.1 | `staff-credentials.test.js`, `credential-reminders.test.js`, browser smoke + `operations_screens_test.dart` | Agent (owner review) | Merged: credentials #459, reminders #462 (`db/263`, `db/264`), web and Flutter screens #556. Operational acceptance remains | 0 |
| 2.3 | OPS-06 | Equipment and asset inventory | — | `school-assets.test.js` + browser smoke + Flutter widget test | Agent (owner review) | Merged: API and database #434 (`db/245`), web and Flutter screens #558; school names on district rows and a Facilities tab for district leaders, principals and vice principals #1230. Pagination shipped in #1209. "Broader inventory workflows" are named in the roadmap but never listed | 1 audit |
| 2.4 | OPS-07 | Purchasing requests and approvals | FIN-13 | `purchase-requests.test.js` with distinct initiator/approver/reconciler, vendor selection, tenant negatives and direct-SQL immutability | Agent (API), Owner (screens) | Merged: requests, vendors, quotes and orders #563–#565, #568, #571, #576; web and Flutter screens #765; invoice payment steps #783. One end-to-end run with distinct actors and rollout evidence remain | 0 |
| 2.5 | OPS-08 | School supplies and resource requests | 2.3 | `school-supply-requests.test.js`, browser smoke "OPS-08" | Agent (API), Owner (screens) | Merged: requests #481 (`db/270`), delegation #523 (`db/275`), manual purchasing link #577, web #960, phone #962, requester names #981. Operational acceptance remains | 0 |
| 2.6 | OPS-09 | Web and Flutter meal registers and daily counts | `db/228` | browser + Dart tests | Owner | Merged: API #396, web #876, Flutter #885. Production rollout evidence remains | 0 |
| 2.7 | OPS-10 | Slice 2: meal prices per school and service, by category, set by the district | 0.2 | `meal-prices.test.js` | Agent (API), Owner (screens) | Merged #421; prices show on the meal screens (#918). District price editor on the web in #1104 and the phone in #1105 (Meal accounts). Left: nothing | 0 |
| 2.8 | OPS-10 | Slice 3: meal accounts (deposits by lunch staff and district; a charge per served meal; balance may go negative; neutral family notice) | 2.7 | `meal-accounts.test.js` | Agent | Merged: ledger, charges and deposits #422, family notice #423, web and Flutter #918. District sets a learner's category on the web in #1104 and the phone in #1105 (the learner's account; the principal reads it). Left: nothing | 0 |
| 2.9 | OPS-10 | Slice 4: claim counts by category, and how a category was determined | 2.8 | integration test | ENG-04 first | Merged: claim counts by category for each school #1235, counts only. Owner, 27 December: how a category was decided stays out, since it can reveal family income | 0 |
| 2.10 | OPS-13 | Discipline and behaviour records (never scoring or prediction) | ENG-04 | integration test | ENG-04 first | Not built. Requirements brief #442; owner, 7 December, kept on 27 December: document only, no build | 0 |
| 2.11 | OPS-11 | Before/after-school programs and field trips | — | integration tests for programs, trips, fees, roll, missing-child alerts, movements and volunteers | Agent | Merged: server #437, #439, #450–#453, #455–#457; web #950, #952, #956, #958, #961; phone #964, #967, #986; checked-adult mark and no volunteer pick-up #1238 (`db/426`). Owner, 27–28 December: fees stay records, not collected through checkout; the coordinator marks a volunteer as a checked adult after seeing ID, with no birth date stored; only guardians and adults the family named pick up. Left for the owner: whether the visitor desk and rosters should also need the mark | 1 decision |
| 2.12 | OPS-12 | School events and activities | — | integration test | Agent | Merged #435 (source audit: API, database, web and Flutter; two bugs fixed). Production rollout evidence remains | 0 |
| 2.13 | OPS-15 | District budgets and financial reporting | FIN-02 | `district-budget-report.test.js` | Agent (API), Owner (screens) | Merged: read-only district report #666, web #922, phone #925; budget against spending for each school #1236 (owner, 27 December). Trends and exports are later reports | 0 |
| 2.14 | OPS-16 | School operational analytics (aggregates only, no individual profiling) | — | `operations-analytics.test.js` | Agent | Merged: #483, #526, #535 and screens #624; library checkouts per school per week, hidden below 5, #1237 (owner, 27 December). The minimum is fixed at 5; a school-set minimum would need a migration | 0 |
| 2.15 | WATCH-01 | School event streams and recorded shows for viewers outside the district (grandparents, former students): viewer accounts, a public stream audience the school chooses, passes, playback, recordings | 2.12, FIN-08 | integration tests | Agent | ENG-04 brief: `docs/WATCH-01-COMMUNITY-STREAM-VIEWERS-REQUIREMENTS.md`. All nine slices merged: #734, #737, #744, #760, #775, #779, #782, #789, #791, #813, #817, #819, #822, #836, #843, #844, #849, #852. Refund helpers are on the phone too (principal and helpers; a superintendent uses the web). Owner, 27 December: viewer passkeys stay on the web. Real streams, purchases and devices are untested | 0 |

## Cross-cutting signing security: SIGN-01

SIGN-01 is now a permanent roadmap ID (added in the master roadmap Phase 2 table).

| Slice | Scope | Status | Remaining | PRs left |
|---|---|---|---|---|
| 1 | Fresh sign-in proof tied to exact signing terms; guardian permission-slip signatures | **#440 merged**; the phone returns to the app and signs there (#948, `db/395`) | — | 0 |
| 2 | Field-trip permission answers | **#444 merged**; web #950, phone #964 | — | 0 |
| 3 | Club, sport and classroom media consent approvals | **#445 merged** | A media approvals screen; no app has one, and TEACH-08 media delivery is off (5.5, 5.6) | 1 gated |
| 4 | Wellbeing, athlete-sharing and association consent approvals; eligibility attestations; retention of old proofs | **#446, #448, #449 merged**; attestations on the phone #977 | — | 0 |
| — | District sports slip (ATH-14 part C, `db/348`): a guardian's yes | **#862 merged** (`db/372`); signed on the phone since #948 | — | 0 |

The rule is asymmetric: granting/approving a consent requires fresh verification; denying or withdrawing consent never waits on it. See `docs/SIGN-01-SIGNING-VERIFICATION.md`. Each additional signing kind must be enforced by the database, not only by a client check.

## Cross-cutting UI: UI-EDOS-THEMES-01

| Slice | Scope | Status | Remaining | PRs left |
|---|---|---|---|---|
| 1 | Theme catalogue and generated tokens | **#545, #547 merged** | — | 0 |
| 2 | Governed preference API and persistence | **#551 merged** | — | 0 |
| 3 | Database enforcement of district theme policy (`db/283`) | **#553 merged** | — | 0 |
| 4 | District theme-policy editor API | **#554 merged** | — | 0 |
| 5 | Web and Flutter picker/rendering | Web picker (#1077) and Flutter picker (#1082) built; the web District themes editor for the superintendent and IT merged (#1079); device builds not checked | — | 0 |

## Cross-cutting Help Desk: HD

Scope and rules: [Help Desk roadmap](HELP-DESK-ROADMAP.md) and [HD-06 agent contract](HELP-DESK-AGENT.md).

| ID | PR scope | Depends on | Acceptance test | Who | Status | PRs left |
|---|---|---|---|---|---|---|
| HD-00 | Requirements and phased plan | — | Requirements, role boundaries and phased delivery accepted | Owner/reviewer | Merged #573 | 0 |
| HD-01 | Help home, approved article search and guided walkthrough player | HD-00 | Web + Flutter tests, role/content filtering, accessibility and preserve pupil safety Help | Owner | Synthetic web walkthrough #861, preview #941, teacher guide search #1176, Flutter manual preview #1210 and Flutter guide search #1322. Help home, approved article search, catalogue publication and enablement remain | 2 ready |
| HD-02 | Support requests: own create, list, read, reply, close (server only) | HD-00 | `test/integration/support-requests.test.js` | Agent API/DB | Merged #880 (`db/375`) | 0 |
| HD-03 | Requester screens on web and Flutter | HD-02 | End-to-end create/reply/status and offline/error states | Agent | Merged: web #928, phone #931. The screens say to call 911; whether that meets HD-00's "routed to the emergency process" needs a check | 1 audit |
| HD-04 | School and district support queue: triage, assign, reply, escalate, resolve | HD-02 | `test/integration/support-queue.test.js` | Agent | Merged: server #890 (`db/380`), web #934, phone #939 | 0 |
| HD-05 | Neutral support notices, queue counts, monitoring, retention and legal holds | HD-04 | Neutral notification tests, retention/hold tests, aggregate-only reporting, monitoring and runbook | Agent API/DB | Merged: notices and counts #893 (`db/381`), monitoring #946 (`db/394`). Left: retention and legal holds, which need the owner's retention period | 1 decision |
| HD-06A | Help Desk Agent data-flow, threat model, privacy/provider/retention decision | HD-00, #574 | Explicit approval before any model/provider data flow | Owner + security/privacy | Specification #574 and architecture #821 merged; not approved | 1 decision |
| HD-06B | Read-only knowledge retrieval and policy/tool gateway; first evaluate retrieval of approved, versioned Help articles with source links and a verified no-answer case | HD-00, HD-06A, HD-01 contracts | Role/tenant/version filters and withdrawn-source denial, prompt-injection tests, tool allow-list, no write tools or external student data; an index is not authority, a cited answer must link to the approved article. Compare native search before considering WeKnora. | Agent API/DB | Not built | 1 gated |
| HD-06C/D | Separate Help Desk Agent web and Flutter interfaces | HD-06B | Source attribution, safe fallback, explicit human escalation, responsive/accessibility tests | Owner | Not built | 2 gated |
| HD-06E | User-reviewed support-ticket draft and human escalation integration | HD-02 ticket contracts, HD-06B; no provider without separate scope | Explicit consent and submission, correct tenant/role routing, audit event, no transcript or personal/sensitive record by default; cancellation produces no ticket. Chatwoot a reference only. | Agent API/DB; Owner UI | Not built | 1 gated |
| HD-06F | Controlled rollout | HD-06A–E | Approved identity, tools, audit and rollback | Owner | Not built | 1 gated |

## Roadmap IDs that had no row

These IDs are on the roadmap with work left, and had no row here (or only one in an old dated section). Scope is what the roadmap and the linked requirements already say. APP-08, APP-11, APP-12, OPS-02, OPS-05, OPS-14, SAFE-07 and SEC-09 have nothing left outside the rows above and below.

| ID | PR scope | Depends on | Acceptance test | Who | Status | PRs left |
|---|---|---|---|---|---|---|
| APP-03 | Teacher phone parity: Clubs & Sports, shared materials and co-written drafts | — | Dart test | Agent (owner review) | Phone: Clubs & Sports tab #1114, shared materials copy, share and stop sharing #1115, co-written drafts #1122 (School day › Colleagues). co-write from a shared material #1122 and from a lesson #1177. Roster and schedule files and Ticketing & revenue stay on the web | 0 |
| APP-04 | Principal phone parity: apps, review of family memories, Clubs & Sports, Colleagues, rooms and devices | — | Dart test | Agent (owner review) | On the phone: family memory review (#1128), Rooms & devices (#1145), Clubs & Sports (#1149), Colleagues (#1152) and Apps (#1157). Second round: ticketing and revenue (#1182), conversation add, leave and lock (#1183), principal course setup (#1186), door QR posters (#1187) and Student history records, preservation and fund approvals (this PR). Left on the web: launching LTI tools (the launch is tied to a browser cookie; owner, 27 December: keep it on the web), printing a door poster, refunds, history transfers and receiving a transfer file | 0 |
| APP-06 | Superintendent phone parity: review of family memories and follow-ups | — | Dart test | Agent (owner review) | Apps and Data links merged #988; the phone reviews family memories, and adds and updates follow-ups | 0 |
| APP-10 | Coach team communication | — | integration test | ENG-04 first | Not built; physicals, eligibility and schedules are | 1 decision |
| OPS-01 | Master school-day command center | — | integration test | Agent | Server #1220, web #1226 and the Flutter work pages filter before paging. The definition of broader command-center scope remains open ([C19–C36 audit](ENG-05-C19-C36-AUDIT.md)) | 1 audit |
| TRN-07 | Vehicle maintenance records and work orders: read-only phone register | 0.4 | `transport-work-orders.test.js` + `operations_screens_test.dart` | Agent | Web work orders #994; native register [#1030](https://github.com/topking80/EDUOS-REPO-001/pull/1030) merged. Main `d8bde5a0` [CI 51897149918](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51897149918) passed Flutter and all three named work-order runtime-role integration tests. This register slice is complete; opening/closing stay on web, native write scope requires owner decision, real-device and operational evidence outstanding. TRN-07 stays Partial. | 0 |
| HSP-03 | Private-school group operator management experience (HSP-03b) | #566, #567 | Operator can administer only explicitly associated schools; cross-operator and cross-tenant negatives; web/Flutter parity | Agent API/DB; Owner UI | API and database merged #567 (`db/291`). On the web and the phone a private school's administrator sees their groups, starts one, and adds or removes their school. The owner invites, cancels and removes people on the web and phone, and links are accepted on the web (`db/428`; `test/integration/private-school-operator.test.js`). Not built: handing on or sharing ownership, a group screen for a member who administers no school, and the policy templates and wider reporting of the hub plan, which need their own scope | 0 |
| PHOTO-01 | Profile photos | — | `student-profile-photos.test.js`, `student-photo-missing-notices.test.js` | Agent | Merged for students: #549, #633, #635, #685, #690, #692. The web and phone have the district switch, the restrictions and a guardian's approve, withdraw and restore. Merged for staff, drivers and guardians: #1126 (server), and the web and phone screens to add (web), confirm and withdraw your own. Left: a photo of a listed pick-up adult who has no account, which needs its own consent step | 1 decision |
| I18N-01 | Multilingual guardian app beyond the engine and language preference | #569, #572 | Translated end-to-end guardian flows, fallback/RTL/accessibility and Flutter/web coverage | Agent; Owner (language reviewers) | Merged: engine #572, web language card #695. Left: guardian screens on the web and on the phone (the phone has the language picker). Spanish stays a hidden draft until a speaker reviews it | 2 ready |
| ATH-01 | National athletics governing body | — | integration test | Agent | Signed attestations (`db/159`); what else is needed is not written down | 1 audit |
| ATH-02 | Autonomous state athletic associations | — | integration test | Agent | Accounts, oversight and playoff officials merged under ATH-14 (#790, #792, #811); what else is needed is not written down | 1 audit |
| TC-02–TC-13 | Time Capsule: check its [own roadmap](../../docs/STUDENT-HISTORY-TIME-CAPSULE-PR-ROADMAP.md), last reconciled 26 November, against `main` | — | each row's own acceptance | Agent | 12 rows say Partial there; their remaining PRs are not counted here | 1 audit |
| SRV-01 | Coding server: a USB installer for the machine EduOS is coded on, made-up data only | — | `coding-server.test.js` | Agent, Owner (merge) | Merged #976: setup script (SRV-01a) and USB image (SRV-01b); [design](SRV-01-CODING-SERVER-DESIGN.md). Registered in [the master roadmap](MASTER-ROADMAP.md#cross-cutting-developer-infrastructure--edos-coding-server). Left: installing on the real server and recording the results (SRV-01c), which waits for the owner | 1 gated |

## Batch I: Offline coding server

Numbered assignments from the owner's 26 December 2026 queue, reconciled against main `7677f3c2` (through #1067). The I numbers are stable queue references, **not** new roadmap IDs or PR numbers; use the existing permanent SRV IDs and one independently testable scope per PR. A row with multiple remaining independently testable changes may be split under its registered ID, without reusing a queue number. Do not rebuild already merged work. The earlier SRV-01 owner-controlled online installer row remains above and is not counted again. [Scope and eight actual acceptance gates](SRV-02-OFFLINE-EDITION.md#acceptance). No SRV capability is Verified.

| Assignment | ID | PR scope | Depends on | Acceptance test | Who | Status | PRs left |
|---|---|---|---|---|---|---|---|
| I23 | SRV-ROADMAP | Register existing Offline Edition roadmap and stable assignment mapping | — | Exact source/PR reconciliation, unique queue numbers, existing evidence links and no false Verified | Agent | This documentation registration; no runtime change | 0 |
| I24 | SRV-02d | Collect pinned Ubuntu dependency closure | I23 | Pinned package manifest and isolated disconnected install of required packages | Agent / owner (target) | Manifest/preflight already built; actual apt closure unverified | 1 gated |
| I25 | SRV-02d | Pin and collect Node.js/npm cache | I24 | Pinned Node/npm distribution and actual complete lockfile install offline; missing cache rejects | Agent | Local npm rehearsal #1062 merged; full EdOS and native/optional package closure not verified | 1 gated |
| I26 | SRV-02e | Flutter SDK and pub cache | I24 | Pinned Linux SDK and lockfile resolution offline; missing dependency rejects | Agent | No verified collected cache/target acceptance | 1 gated |
| I27 | SRV-02e | Android SDK cache | I24, I26 | Pinned SDK/licensed artifacts, accepted license handling, offline Android build on suitable target | Agent / owner (licenses) | No verified cache or native build | 1 gated |
| I28 | SRV-02f | Docker image packaging | I24 | Digest-bound images import and start without pulls; reject bad/missing layer | Agent | No offline image closure or container acceptance | 1 gated |
| I29 | SRV-02f | Offline PostgreSQL environment | I28 | Real synthetic PG fixture, migrations, non-owner FORCE RLS integration run without pulling | Agent | Existing database/compose tests not disconnected proof | 1 gated |
| I30 | SRV-03 | Evaluate local inference runtime | I24 | Licensed pinned runtime/model, local-only benchmark and no fallback; record Dell CPU/RAM limits | Owner / Agent | Model and runtime approved by the owner on 27 December 2026, pinned and installable offline ([design](SRV-04-OFFLINE-AGENT-DESIGN.md)); Dell speed and memory receipt outstanding | 0; Dell receipt from owner |
| I31 | SRV-04 | Isolated coding-agent worker | I24, I30 | Unprivileged one-task sandbox; credentials, host root, Docker socket and unauthorized network inaccessible; time/RAM bound | Agent / owner (worker ceiling) | Owner approved the [worker design](SRV-04-OFFLINE-AGENT-DESIGN.md) on 27 December 2026. Built, and its isolation checked from inside on a 6 GB virtual machine; Dell receipt outstanding | 0; Dell receipt from owner |
| I32 | SRV-04 | Local roadmap task selection | I23 | Order approved IDs, exclude blocked/completed/active, refuse corrupt state, do not reserve or execute | Agent | Local selection #1066 merged; recheck actual main/PR eligibility; worker/queue integration in I36 and remote conflict prevention in I38 | 0 |
| I33 | SRV-04 | Local branch and commit automation | I31, I32 | Fresh isolated worktree from exact approved base, bounded change, record commit, no remote operations | Agent | Built with I31 in `offline-worker.py`: one commit on the approved base, only the named files, no remote operations | 0 |
| I34 | SRV-05 | Full offline EdOS test runner | I25–29, I33 | Execute applicable tests with exact commit and reports, preserve failures/skips, no network; no unsupported native iOS claim | Agent | #1048 synthetic journey, #1101 manual Node unit runner and #1107 optional Node test deadline merged. Audit remaining gaps and reuse existing test entry points for full offline coverage. | 1 gated |
| I35 | SRV-05 | Offline security scanner | I24, I28 | Pinned scanner/rules/db, freshness policy, known synthetic finding and failed offline case; never weaken checks | Agent / owner (policy) | Audit existing security tools and offline requirements before design | 1 audit |
| I36 | SRV-06 | Integrate coding-worker queue | I31–35 | Atomic claim/execution outcome, restart/retry, no duplicate work, immutable evidence and quarantine | Agent | Queue #1028, evidence recheck #1055 and unavailable check reporting #1096 merged. Worker integration and restart/recovery evidence remain. | 1 gated |
| I37 | SRV-07 | GitHub synchronization dry run | I36 | Local/isolated synthetic dry run prints intended push/PR, no token needed or writes; credentialed confirmation separately gated | Agent / owner (sync authority) | No authorized live synchronization or production credentials | 1 gated |
| I38 | SRV-07 | Duplicate PR and conflict prevention | I37 | Stable task identity, existing PR detection, exact head/base divergence stop, no force-push/merge | Agent / owner (sync authority) | No remote integration acceptance; isolate against test repository only after approval | 1 gated |
| I39 | SRV-08 | Independent review handoff | I36–38 | Exact local branch/base/commit/check-set/report digest; online independent review and current CI separately recorded | Agent / independent reviewer | Local evidence check #1065 merged; receipt pending review. Actual authorized online handoff and evidence remain | 1 gated |
| I40 | SRV-09 | Offline ISO assembly | I24–31, I34–36 | Separate signed/pinned manifest artifact; no WAN fetch, credentials or disk erasure without owner interaction | Agent / owner (artifact) | Existing SRV-01 online ISO unchanged; no Offline Edition artifact | 1 gated |
| I41 | SRV-09 | Disconnected virtual-machine installation | I40 | Fresh BIOS/UEFI VM offline install and first boot; actual offline coding/test/restart journey; owner Dell acceptance separate | Agent / owner (hardware) | No target VM or Dell evidence | 1 gated |

The counts above are a planning floor, not a claim of implementation. I32 names the merged local selection slice only. I25 and I39 keep remaining work distinct from the merged local helpers. The count above includes this Batch I table; use the existing count command for subsequent AUD-02 refreshes. The physical Dell, credentialed sync, deployment and release remain owner-controlled. No paid service or real school data.

## Wave 3: homeschool and private schools

HSP-00 and HSP-02–HSP-07 are **Verified** (#414) and are not rebuilt.

| # | ID | PR scope | Depends on | Acceptance test | Who | Status | PRs left |
|---|---|---|---|---|---|---|---|
| 3.1 | HSP-01 | Family document and media management (storage, scanning, consent) | ENG-04 | integration test | ENG-04 first | Not built | 1 decision |
| 3.2 | HSP-08 | Homeschool resource marketplace | ENG-04 | integration test | ENG-04 first | Not built | 1 decision |
| 3.3 | HSP-08 | Approved tutors (screening and authorization) | 3.2 | integration test | ENG-04 first | Not built | 1 decision |
| 3.4 | HSP-09 | Family storage quotas | 3.1 | integration test | Agent | Not built; waits for 3.1 | 1 gated |
| 3.5 | HSP-09 | Storage usage and billing visibility | 3.4 | integration test | Agent (API), Owner (screens) | Not built; waits for 3.4 | 1 gated |
| 3.6 | HSP-10 | Private-school employee credentials and contracts | 2.2 | integration test | Agent (API), Owner (screens) | Merged: server #696 (`db/329`), web #957, phone #959, expiry reminders in the app #989 (`db/397`). Left for the owner: document upload with its retention rule; district oversight of employee records | 2 decision |

## Wave 4: transportation and safety

| # | ID | PR scope | Depends on | Acceptance test | Who | Status | PRs left |
|---|---|---|---|---|---|---|---|
| 4.1 | TRN-01 | Route editing and retirement API (stops, times), with history | — | `transport-route-editing.test.js`, `transport-coverage-audit.test.js`, `transport-stop-editing.test.js` | Agent (owner review) | Merged: #464, #525, #557 (`db/265`, `db/277`, `db/285`), web and Flutter screens #764, change comments #776 (`db/352`; retiring a route needs a reason) | 0 |
| 4.2 | TRN-04 | Substitute driver handoff for a route and run: API, database, web and Flutter controls | 0.1, 0.5 | `transport-substitute-handoff.test.js` | Agent | Merged: API and database #758 (`db/344`), web and Flutter screens #871 | 0 |
| 4.3 | TRN-05 | Transportation incident reports and follow-up | — | `transport-incident-reports.test.js` | Agent | Merged: API and database #479 (`db/268`), web and Flutter screens #617. Left: notices, and student behaviour or injury reports (owner scope: neutral wording, health and discipline rules) | 1 decision |
| 4.4 | TRN-06 | Transportation eligibility and authorization | 0.3 | integration test | Agent | All five slices merged: #921, #937, #938, #951, #954 ([TRN-06 requirements](TRN-06-TRANSPORTATION-ELIGIBILITY-REQUIREMENTS.md)) | 0 |
| 4.5 | TRN-09 | Per-run rider accountability in an emergency | SAFE-01 | `transport-accountability.test.js` | Agent | Merged: counts-only API #478, web and Flutter card #623 (no names, stops, times or location). Left: rider names at reunification, which the owner wants scoped with TRN-GOV | 1 decision |
| 4.6 | TRN-10 | Accessible transportation accommodations | LRN-07 | integration test | ENG-04 first | Not built | 1 decision |
| 4.7 | SAFE-01–05 | Name the existing tests against each acceptance criterion | — | existing safety integration tests | Agent (docs + tests) | Merged #485 (`docs/SAFETY-ACCEPTANCE.md`) | 0 |
| 4.8 | SAFE-06 | District-wide and cross-school emergency communication | — | `district-safety-alerts.test.js`, `district-communication.test.js` | Agent | Merged: #532, #552 (`db/282`), #593 (`db/296`), #693 (`db/328`), #708 (`db/331`); screens #607, #632, #974, #979. School messages and school-to-school notices have web and phone screens. Left for the owner: push and SMS delivery and the private-school declaration | 1 decision |
| 4.9 | SAFE-08 | Emergency contact verification (who verified, when; family confirms) | — | `emergency-contact-checks.test.js`, `emergency-contact-check-lapse.test.js`, `emergency-contact-check-reminders.test.js` | Agent | Merged: #473, #524, #541, #559 (`db/267`, `db/276`, `db/279`, `db/286`), web and Flutter screens #618 (times only, never the contacts) | 0 |
| 4.10 | SAFE-09 | General incident documentation and follow-up | — | integration test | ENG-04 first | Not built; only emergency incidents have a record | 1 decision |
| 4.11 | SAFE-10 | Drill scheduling, compliance evidence, school plans | — | `safety-drill-schedule.test.js`, `safety-school-plans.test.js` | Agent | Merged: #470, #480, #519 (`db/266`, `db/269`, `db/274`), web and Flutter screens #619. The counts report is not compliance certification | 0 |

## Wave 5: teacher capabilities (proposed IDs, register first)

These IDs are proposals and must be added to the roadmap before work starts. Guest speakers need district **and** principal approval; state-required screening and registry exclusions can't be waived; visitor passes are visit-specific, revocable and time-limited; OBS recording stays teacher-controlled; nothing is published before scanning and sanitisation exist.

| # | Proposed ID | PR scope | Who | Status | PRs left |
|---|---|---|---|---|---|
| 5.1 | TEACH-GUEST | Guest-speaker request and dual approval | ENG-04 first | Requirements only (#374–#377) | 1 decision |
| 5.2 | TEACH-GUEST | District screening and waiver governance | ENG-04 first | Requirements only (#374–#377) | 1 decision |
| 5.3 | TEACH-GUEST | Two-step visitor verification and digital pass | ENG-04 first | Requirements only (#374–#377) | 1 decision |
| 5.4 | TEACH-VISITOR | Live emergency visitor roster | ENG-04 first | The roster is built with VISIT-01 slice 3 (`db/417`). A guest speaker's pass joining it waits for the passes (rows 5.1 to 5.3) | 1 decision |
| 5.5 | TEACH-MEDIA | Approved classroom media upload and scanning | ENG-04 first | Foundation merged (#368–#373): schema, roster and consent. Upload and scanning are off | 1 decision |
| 5.6 | TEACH-MEDIA | Authorized media delivery and publication | ENG-04 first | Not built | 1 decision |
| 5.7 | TEACH-OBS | Local OBS pairing and recording controls (issue #378) | ENG-04 first | Design and policy tests only (#379–#383) | 1 decision |
| 5.8 | TEACH-OBS | Approved live-stream provider | ENG-04 first | Not built | 1 decision |
| 5.9 | VISIT-01 | Front-office visitor sign-in and sign-out, with the visitor roster during an emergency (shared with 5.3 and 5.4) | ENG-04 first | Partial: slice 1 (sign in and out on the web, `db/415`, `test/integration/visitor-desk.test.js`) and slice 2 (each school's no-entry list and the office's decision, `db/416`, `test/integration/visitor-no-entry.test.js`) and slice 3 (the emergency roster and marks, `db/417`, `test/integration/visitor-roster.test.js`) and slice 4 (badges, volunteer and custody warnings, `db/418`, `test/integration/visitor-extras.test.js`) and slice 5 (ID images, `db/419`, `test/integration/visitor-id-images.test.js`) and slice 6 (the self sign-in tablet at `/visit/`, `db/420`, `test/integration/visitor-tablet.test.js`) and slice 7 (the phone, `mobile/flutter/test/visitor_desk_test.dart`) and the state offender list for Georgia (`db/422`, `test/integration/offender-lists.test.js`), with a button that opens the national search for every other state. Left: other states, one at a time as each is shown to allow an automatic copy (`docs/VISIT-01-FRONT-OFFICE-VISITORS-REQUIREMENTS.md`, section 11) | 1 decision |
| 5.10 | CAM-01 | Camera use by role: teachers assign it case by case in tasks and use it for classroom work and instruction with students' faces blurred; office staff use it for administrative tasks such as visitor ID images (owner decision, 11 Dec). Changes the app-wide no-camera rule in `AGENTS.md`, `DESIGN.md`, ENG-04, the PR template, two tests and the `Caddyfile` permissions policy; no facial recognition | ENG-04 first | Not built | 1 decision |

## Wave 6: education federation (issue #179)

Most FED rows are **completion and verification** PRs for code already on `main`.

| # | ID | PR scope | Who | Status | PRs left |
|---|---|---|---|---|---|
| 6.1 | FED-01 | Jurisdiction onboarding and registry verification | Agent | Merged #531 (`docs/FED-01-ACCEPTANCE.md`). The source review of the seed needs a person | 0 |
| 6.2 | FED-02 | Delegated authority and policy inheritance | Agent | Merged #530 (`docs/FED-02-ACCEPTANCE.md`) | 0 |
| 6.3 | FED-03 | Master Control acceptance tests | Agent | Merged #494, #500, #527 (`docs/FED-03-ACCEPTANCE.md`) | 0 |
| 6.4 | FED-04 | Identity federation acceptance tests | Agent | Merged #528 (`docs/FED-04-ACCEPTANCE.md`) | 0 |
| 6.5 | FED-05 | Signed policy distribution and rollback verification | Agent | Merged #486, #521 (`docs/FED-05-ACCEPTANCE.md`) | 0 |
| 6.6 | FED-06 | Interoperability gateway authorization and exchange tests | Agent | Merged #487 (`docs/FED-06-ACCEPTANCE.md`) | 0 |
| 6.7 | FED-07 | Jurisdiction and residency verification | Agent | Merged #529 (`docs/FED-07-ACCEPTANCE.md`) | 0 |
| 6.8 | FED-08 | Security operations and incident coordination | ENG-04 first | Key rotation, revocation, incidents and alerts exist (#204, #932); coordination across districts has no agreed scope | 1 decision |
| 6.9 | FED-09 | Service catalog, entitlements and cost allocation tests | Agent | Merged: API and database #605, Master Control console #622 | 0 |
| 6.10 | FED-10 | Disconnected operation and recovery | Owner | Backup, restore and integrity checks exist (#206); disconnected operation needs real hardware | 0 |

## Wave 7: athletics federation

National administration never takes over a state association's eligibility or sanctioning decisions.

| # | ID | PR scope | Who | Status | PRs left |
|---|---|---|---|---|---|
| 7.1 | ATH-03 | District and school association membership | Agent | Merged: API and database #595, web and Flutter screens #620 | 0 |
| 7.2 | ATH-04 | Conferences, leagues, regions, divisions | Agent | Merged: API and database #596, web and Flutter screens #691 | 0 |
| 7.3 | ATH-05 | Sport-specific rulebooks | Agent | Merged: API and database #598, web and Flutter screens #697 | 0 |
| 7.4 | ATH-06 | Eligibility and transfer verification completion | ENG-04 first | Slip and rule checks exist (`src/sports-eligibility-routes.js`); transfer verification is not built | 1 decision |
| 7.5 | ATH-07 | Physical and medical clearance | Agent | [ATH-07 requirements](ATH-07-PHYSICAL-CLEARANCE-REQUIREMENTS.md). All five slices merged: #842, #853, #864, #914, #915; the learner's own status #969; the notice 30 days before a physical expires #1006. Lifting a hold stays on the web | 0 |
| 7.6 | ATH-08 | Officials registration and assignment | Agent | Merged: API and database #597, web and Flutter screens #698. Linking an official to a staff account stays API-only | 0 |
| 7.7 | ATH-09 | Team registration completion | Agent | Merged: API and database #599, web and Flutter screens #706. Naming the head coach stays API-only | 0 |
| 7.8 | ATH-10 | Schedules and results completion | Agent | Merged: API and database #600, web and Flutter screens #713. Naming a registered opponent and championship games stay API-only | 0 |
| 7.9 | ATH-11 | State championships | Agent | Merged: API and database #601, web and Flutter screens #724. Scheduling championship games stays API-only | 0 |
| 7.10 | ATH-12 | National championships | Agent | Merged: API and database #603, web and Flutter screens #726 | 0 |
| 7.11 | ATH-13 | Sanctions and appeals | Agent | [ATH-13 requirements](ATH-13-SANCTIONS-APPEALS-REQUIREMENTS.md). Merged: sanctions #847, appeals #906. Left for the owner: slice 3 (the public page and any enforcement); student sanctions, held with 2.10 | 2 decision |
| 7.12 | ATH-14 | Athletic director dashboards | Agent | [ATH-14 requirements](ATH-14-ATHLETIC-DIRECTOR-DASHBOARD-REQUIREMENTS.md). Merged: part A #750; part B slices 1 and 3 #761; part C #762, #781; association accounts #790, #792, #811. Part B slice 2 (verified score message and the retention purge, `db/421`). Left for the owner: slice 4 (other deployments) with the state hub ([review](ATH-14-SHARED-TABLE-SECURITY-REVIEW.md)); playoff games an association creates; private-school links | 3 decision |
| 7.13 | ATH-15 | Participation and safety reporting (aggregates) | Agent | Merged: API #604, web and Flutter screens #728 (counts under 10 hidden) | 0 |

## Wave 8: learning and curriculum

AI assistants never make consequential decisions about learners.

| # | ID | PR scope | Who | Status | PRs left |
|---|---|---|---|---|---|
| 8.1 | LRN-01 | Resource catalog completion | Agent | Merged: standards alignment #608, screens #731, reviewed manifest #886 | 0 |
| 8.2 | LRN-02 | State standards mapping | Agent | Merged: #606, screens #729 | 0 |
| 8.3 | LRN-03 | Curriculum alignment | Agent | Merged: #609, screens #736 | 0 |
| 8.4 | LRN-04 | Curriculum authoring and publishing | Agent | Merged: #712, #717, #725, #727, #730, #735, #905, #907; browser acceptance #1022 passed on main, [acceptance check](MASTER-ROADMAP-ACCEPTANCE.md) | 0 |
| 8.5 | LRN-05 | Lesson and assessment libraries completion | Agent | Merged: #614, screens #738 | 0 |
| 8.6 | LRN-06 | Differentiated instruction | Agent | ENG-04 brief agreed with the owner (23 December 2026). Merged: server #866, web #877, Flutter #882, follow-ups #884, #891. A version's own quiz questions and new assignments stay on the web | 0 |
| 8.7 | LRN-07 | Special education and accommodations completion | ENG-04 first | Extra time and read-aloud exist (`db/014`); plans are not built | 1 decision |
| 8.8 | LRN-08 | Intervention tracking | Agent | Merged: #621, screens #756. Adding and retiring a measure stays on the web | 0 |
| 8.9 | LRN-09 | Reading proficiency programs | Agent | Merged: #637, screens #751, family reads (`db/414`). Left for the owner: improvement plans and notices | 1 decision |
| 8.10 | LRN-10 | Career and technical education | Agent | Merged: #625, #628, screens #759, the learner's own and family reads (`db/414`) | 0 |
| 8.11 | LRN-11 | College and career readiness | Agent | Merged: #638, screens #752, family reads (`db/414`) | 0 |
| 8.12 | LRN-12 | Workforce credentialing | Agent | Merged: #639, screens #755, the learner's own and family reads (`db/414`) | 0 |
| 8.13 | LRN-13 | Continuing education | Agent | Merged: #640, screens #740. Managers record completions on the web only | 0 |
| 8.14 | LRN-14 | District-approved AI teaching assistants | ENG-04 first | Not built | 1 decision |
| 8.15 | LRN-15 | Explainable learning analytics (no individual prediction) | ENG-04 first | Mastery evidence exists (`src/edal-routes.js`); no analytics view | 1 decision |
| 8.16 | LRN-16 | Project NOMAD offline library (architecture and licence review) | Owner | Not built; needs the architecture and licence review | 1 decision |

## Wave 9: finance and commerce

Every money movement keeps initiate, approve and reconcile with different people (FIN-13 first).

| # | ID | PR scope | Who | Status | PRs left |
|---|---|---|---|---|---|
| 9.1 | FIN-13 | Separation of duties | Agent | Merged: contract and district enforcement #560, #561 (`db/287`); FIN-13c private-school refunds #641 (`db/318`), aid and providers #644 (`db/319`). Left: "other finance workflows", never listed. Ticket and marketplace refunds take two people (db/436); gift refunds can still be made alone: [refund second person brief](FIN-13-REFUND-SECOND-PERSON-REQUIREMENTS.md) | 1 audit |
| 9.2 | FIN-01 | District financial administration completion | Agent | `src/commerce-routes.js`; what "completion" needs is not written down | 1 audit |
| 9.3 | FIN-02 | School budgets (web and Flutter screens) | Agent | Merged: API and database #648, web #678, Flutter #679 | 0 |
| 9.4 | FIN-03 | Vendor management completion | Agent | Vendor directory #564 and its use in purchasing #765; what "completion" needs is not written down | 1 audit |
| 9.5 | FIN-04 | Purchase orders and approvals: an approved budget line is required before a school purchase order | Agent | Merged: #655 (`db/321`), #661 (`db/323`), web and Flutter screens #765, #783. District-level requests stay exempt | 0 |
| 9.6 | FIN-05 | Accounts payable and receivable, with receipt matching | Agent | Merged: invoices #657, aging #672, Payables screens #673, private-school tuition aging #883, receipt matching #889 (`db/379`). Built after that: receiving screens, receivables screens and the hold on a payment until its goods are recorded (owner decision, 27 December 2026). District family aging would need a dated receivables ledger | 0 |
| 9.7 | FIN-06 | Tuition and payment processing completion | Owner (payment vendor) | Private-school tuition works in the sandbox (`src/private-school-finance-routes.js`); a live processor needs the owner | 0 |
| 9.8 | FIN-07 | School store completion | Agent | `src/marketplace-routes.js` sells vendor licenses to schools; no merchandise store was found. First slice: superintendent-only School store planning card in `public/app/app.js` (Ticketing & revenue) with candidate print-on-demand supplier links: Tapstitch, Printful, Printify, Gelato, Gooten. Move to dedicated store admin when built; review procurement, approved artwork, sample quality, shipping, returns and total cost before any integration. No accounts, order placement, payments or student data. Store itself remains unaudited. | 1 audit |
| 9.9 | FIN-08 | Event tickets | Agent | Built as part of OPS-12: priced tickets, checkout, receipts and refunds in the sandbox (#60, #189, #304, `db/156`, `test/integration/event-tickets-paid-streams.test.js`), web and Flutter `tickets_screen.dart` | 0 |
| 9.10 | FIN-09 | Fundraising accounting | Agent | Donation ledger, refunds and sign-off exist (#152, #153, #159); what else fundraising needs is not written down | 1 audit |
| 9.11 | FIN-10 | Athletics commerce | Agent | Tickets for games come with 9.9; nothing else was found | 1 audit |
| 9.12 | FIN-11 | Grants administration | Agent | Merged: API and database #699 (`db/330`), web and Flutter screens #754 | 0 |
| 9.13 | FIN-12 | Financial audit trails | Agent | Donation audit trail exists (`src/donation-accounting-routes.js`); what else is needed is not written down | 1 audit |
| 9.14 | FIN-14 | Reconciliation and exports | Agent | Private-school reconciliation and payables CSV exist; what else is needed is not written down | 1 audit |

## Wave 10: infrastructure and production readiness

| # | ID | PR scope | Who | Status | PRs left |
|---|---|---|---|---|---|
| 10.1 | INF-05 | Synthetic [restore rehearsal](MIGRATIONS.md#restore-rehearsal-inf-05); the real-environment drill is the owner's | Owner (environment and evidence) | Merged #888 | 0 |
| 10.2 | INF-16 | Deployment rollback procedure and test: script and `docs/ROLLBACK.md`; a rehearsal on the real environment remains | Agent (scripts), Owner (environment) | Merged #916 | 0 |
| 10.3 | INF-11 | Performance and load tests: load run (`npm run test:load`); district-size and target-hardware runs remain | Agent | Merged #917 | 0 |
| 10.4 | INF-17 | Monitoring and SLOs completion | Agent (owner approval for staging, CI workflow and routing) | [Completion evidence gates](SLOS.md#inf-17-completion-evidence-release-hold) documented; existing SLO/federation rule evaluation, queue syntax/lints and report regressions pass on main. CI runs the queue and API alert cases (`monitoring/eduos-alerts.test.yml`) and a scrape-loss fire-and-clear drill on the synthetic staging stack (`scripts/compose-alert-drill.sh`); that is CI evidence, not target-host evidence. Left: the rest of the isolated alert pipeline (notification sink, queue, latency and pool-wait faults) and human response drill, approved target scrape/report evidence and district routing decisions. No production readiness claim. | 1 decision |
| 10.5 | INF-04 | Disaster recovery verification | Owner | Recovery rehearsal on a separate cluster #602; a real drill remains | 0 |
| 10.6 | INF-01 | Multi-region deployment | Owner | No design on `main` | 1 decision |
| 10.7 | INF-02 | Automated district provisioning | Agent (owner scope) | The one-district bootstrap (`src/bootstrap-district.js`) was rehearsed with a school and a principal on 27 December; what else should be automated is the owner's call | 1 decision |
| 10.8 | INF-03 | National configuration management | Agent | A private single-host staging profile carries this ID (#863); national configuration is not built | 1 audit |
| 10.9 | INF-06 | Regional failover | Owner | No design on `main` | 1 decision |
| 10.10 | INF-07 | EDEN hardware validation | Owner (hardware) | Needs the hardware | 0 |
| 10.11 | INF-08 | Android production signing | Owner (keys) | Needs the keys | 0 |
| 10.12 | INF-09 | iOS production builds | Owner (Apple account) | Needs the account | 0 |
| 10.13 | INF-10 | Physical device testing | Owner (devices) | Needs the devices | 0 |
| 10.14 | INF-12 | Independent accessibility certification | Owner (auditor) | Needs the auditor | 0 |
| 10.15 | INF-13 | Independent penetration test | Owner (tester) | Needs the tester | 0 |
| 10.16 | INF-14 | Independent architecture review | Owner (reviewer) | Needs the reviewer | 0 |
| 10.17 | INF-15 | Incident-response exercises | Owner | Not run | 0 |
| 10.18 | INF-18 | Read-only source inspection tooling | Agent (owner decision for CI artifact) | Merged: slices A #898, B #902, C #908, D #912; E local walkthrough #1017, five focused cases passed on main `dd1c2e8b`. Left: decide optional CI artifact scope, privacy review and maintainer approval; no CI workflow change authorized. | 1 decision |

## Order

1. Wave 0, then Waves 1–4 in dependency order (agent rows first where they unblock owner rows).
2. Waves 5–9 after the school product is complete.
3. Wave 10 certifies production; its agent rows (10.1–10.4) can run alongside.

The release gate has not changed: one fictional school, web only, rehearsed privately (role sign-in, two-district separation, database upgrade and restore) when an isolated host and an operator are available. Passing CI alone launches nothing.

Owner decisions recorded so far: OPS-10 (6 December): the district sets a learner's meal category and the learner's principal reads it; lunch staff and the district record deposits; a meal is always served and a balance may go negative.
