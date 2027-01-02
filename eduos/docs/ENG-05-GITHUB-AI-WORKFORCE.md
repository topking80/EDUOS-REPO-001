# ENG-05 — GitHub AI workforce coordination register

**Original baseline:** GAI-001–003 documentation proposal, 31 December 2026. Source baseline `c99981e54027e5b6f8b72f3ec66cabc49a9f27d7`. This register establishes a shared development coordination convention on merge, not an orchestrator, a new identity or a grant of permissions. Production [LIVE-01](LIVE-01-RELEASE-CANDIDATE.md) remains **HOLD**.

## Assignment reconciliation

## Current Dot/Codex production handoff — 2 January 2027

**Purpose and authority.** This is the current work-packet plan for Dot coordinating Codex. It does not create a second capability roadmap, add permanent capability IDs, change permissions, accept a feature, or authorize a merge, deployment, purchase, provider connection or production release. The canonical sources remain the [master roadmap](MASTER-ROADMAP.md), [PR backlog](MASTER-ROADMAP-PR-BACKLOG.md), [acceptance check](MASTER-ROADMAP-ACCEPTANCE.md), and [LIVE-01 release register](LIVE-01-RELEASE-CANDIDATE.md). The older dated snapshots below are retained as history; this section is the current coordination snapshot where facts have been refreshed.

**Audit baseline:** `main` at [`8013c5c5c3a4ba8fe3848da6f66b1f2860220a6a`](https://github.com/topking80/EDUOS-REPO-001/commit/8013c5c5c3a4ba8fe3848da6f66b1f2860220a6a), which merges #1419. The main push workflow run [53219914550](https://github.com/topking80/EDUOS-REPO-001/actions/runs/53219914550) completed with 18 successful jobs and the iOS simulator job skipped. Before this ENG-05 update PR was opened, the repository open-PR query returned one open implementation PR, #1420. Refresh main, PRs, checks and ownership again before each dispatch; this snapshot is not a live lock.

### Current audit findings

**Follow-up snapshot, 2 January 2027, 07:40 ET:** current `main` remains at the audit baseline above. The open inventory includes #1420, this documentation PR #1421, and #1422 (the separately scoped native classwork project). The #1420 entries below describe the original audit, not a later correction.

| Area | Verified repository state | Consequence for Dot and Codex |
| --- | --- | --- |
| Current open work | [#1420](https://github.com/topking80/EDUOS-REPO-001/pull/1420), `APP-03` P2 offline 3D learning object, was the only open implementation PR found before this ENG-05 documentation PR was opened. It is a draft against `main`, head `5b0a3fba13d875791c216a90c7b1f9e247f948dd`, with three changed files and 187 additions. | Reconcile and review this existing candidate. Do not open a duplicate 3D-object or volume PR. |
| #1420 checks and review | Workflow run [53251789820](https://github.com/topking80/EDUOS-REPO-001/actions/runs/53251789820) completed: 18 jobs succeeded and `ios-simulator` was skipped. No submitted PR review was present at this audit. | Green CI is not independent visual, geometry, rights, teacher, device or release acceptance. Keep the PR draft until the applicable independent review and owner decision are recorded. |
| #1420 changed files | `eduos/scripts/lesson-media/README.md`, `eduos/scripts/lesson-media/volume.py`, and `eduos/scripts/lesson-media/check-volume.py`. The PR describes a Blender 4.3.2 draft render and geometry receipt; the generated GLB/PNG are not among the three changed repository files. | Treat render and geometry details in the PR body/README as author-supplied receipts until independently reproduced or reviewed. Require full GLB validation, independent decode/render, still/print comparison, rights and teacher/subject review, measured mobile budget, keyboard/reduced-motion and fallback evidence before acceptance. |
| Native classwork project (DNP-013 / DNP-042; APP-03) | [#1422](https://github.com/topking80/EDUOS-REPO-001/pull/1422), Codex implementation, corrected head `cbb51a01ac70515363b63cfb393a6db2fbd4df52`, base `8013c5c5c3a4ba8fe3848da6f66b1f2860220a6a`; two files, `eduos/mobile/flutter/lib/ui/screens/courses_screen.dart` and `eduos/mobile/flutter/test/course_groups_test.dart`. Owner-approved scope: teacher publication, pupil first text hand-in and existing teacher grading/review, using existing APIs and permissions. Open, marked ready for review with owner approval; not merged. [Exact-head CI 53267126925](https://github.com/topking80/EDUOS-REPO-001/actions/runs/53267126925) completed with 18 successful jobs and conditional iOS skip. [Flutter job 164959200095](https://github.com/topking80/EDUOS-REPO-001/actions/runs/53267126925/job/164959200095) logs report clean analysis, 1,094 suite tests passed and Android debug APK built. | Do not dispatch a duplicate project. Dot's initial independent source review found uncertain-write recovery hazards; Codex corrected them on this head. Corrected-head independent review remains required before integration. No API, storage, migration or permission change. Simultaneous submission/withdrawal and actual device, keyboard/screen-reader and full native journey evidence remain unverified; existing server upsert semantics are unchanged. No production or feature acceptance. |
| Existing creative work | [#1382](https://github.com/topking80/EDUOS-REPO-001/pull/1382) merged the APP-03 Animation Studio scene planner/JSON export. [#1411](https://github.com/topking80/EDUOS-REPO-001/pull/1411) merged 16 UI-03 Release 7 roster assets; [#1414](https://github.com/topking80/EDUOS-REPO-001/pull/1414) merged the native Rive playback CI gate. | Reuse these systems and assets. Do not rebuild the scene planner, duplicate roster art, or treat CI playback as physical-device acceptance. |
| Existing Codex/Help Desk receipts | [#1404](https://github.com/topking80/EDUOS-REPO-001/pull/1404) (CDX-002) and [#1410](https://github.com/topking80/EDUOS-REPO-001/pull/1410) (CDX-004) merged. [#1416](https://github.com/topking80/EDUOS-REPO-001/pull/1416) merged compact developer handoffs. #1413, #1415 and #1419 also merged APP-02 work. | Update DNP-003/004 receipts from actual PR heads and checks. Do not infer unassigned CDX work from branch names or invent missing assignment numbers. |
| Capability and release state | APP-03 remains **Partial** in the master roadmap. The P2 3D learning-object backlog row remains gated pending its full acceptance. LIVE-01 remains **HOLD**; DNP-050's last recorded snapshot was 0/12 owner milestones accepted, and this audit adds no milestone evidence. | Do not mark APP-03 Verified, count artwork as a production gate, or advance any of the owner's 12 release milestones. |

The `codex/` prefix on #1420 is not proof of which agent or session authored it; use the actual PR disclosure and evidence. The PR description reports additional cloud-render and local Node test results, but this audit independently confirmed GitHub workflow status only. No local Windows Blender workstation was accessed, and no local render or hardware test was run.

### Dot's responsibility — coordinator and Codex dispatcher

Dot / Eddy remains the coordinator, read-only by default, under GAI-001–003. For each work cycle Dot must:

1. Fetch the exact current `main` commit, all open PRs, recently merged PRs, exact-head workflow results, review threads, and the applicable canonical roadmap/backlog rows.
2. Reconcile existing DNP/CDX/GAI references and owners before assigning anything. GitHub PR/issue state and exact-head evidence outrank old chat lists and local notes.
3. Select one existing permanent roadmap ID and one bounded outcome. Record owner, reviewer, verifier, exact base, allowed paths, exclusions, dependencies, stop condition and acceptance evidence in the authoritative issue/PR or reviewed register.
4. Use Codex as the implementation lane when the connected/authorized Codex workspace is available. Send one scoped packet; do not ask Codex to implement unrelated work or to approve its own output.
5. Require a different reviewer/verifier. Claude, Gemini or another authorized independent reviewer may be asked when available; if no independent reviewer is available, leave review pending.
6. Check the actual branch, changed files, CI, review and post-merge evidence. A merged PR is not acceptance. Never report an action as delegated or completed without a returned branch/PR and evidence.
7. Stop for owner decisions, uncertain remote state, shared-file conflicts, unavailable tools, missing rights/teacher review, hardware-dependent checks, or any request to merge, deploy, spend, enable a provider or change permissions.

Dot may prepare bounded assignments and scoped documentation changes when explicitly authorized. This handoff does not grant self-approval, merge or deployment authority.

### Codex's responsibility — one repository-grounded implementation slice

Before changing files, Codex must read and follow:

- [Root engineering rules](../../AGENTS.md) and, for visual/UI work, [DESIGN.md](../../DESIGN.md).
- [Skills catalog and authority rules](../../skills/README.md) and [prompt playbook](../../skills/PROMPT-PLAYBOOK.md).
- [ENG-05 roadmap execution](ENG-05-ROADMAP-EXECUTION.md), [master roadmap](MASTER-ROADMAP.md), [PR backlog](MASTER-ROADMAP-PR-BACKLOG.md), and [acceptance check](MASTER-ROADMAP-ACCEPTANCE.md).
- [3D authoring](../../skills/eduos-3d-authoring/SKILL.md) and [3D verification](../../skills/eduos-3d-verification/SKILL.md) for static 3D assets.
- [Animation production](../../skills/eduos-animation-production/SKILL.md) and [animation verification](../../skills/eduos-animation-verification/SKILL.md) for animation work.
- [Lesson media pipeline](../scripts/lesson-media/README.md), [creative practice labs](CREATIVE-PRACTICE-LABS.md), and [Rive authoring checklist](RIVE-AUTHORING-CHECKLIST.md) when those systems are touched.
- [Agent inventory](ENG-06-AGENT-INVENTORY.md), [agent review handoff](ENG-06-AGENT-REVIEW-HANDOFF.md), and [ENG-07 release evidence standard](ENG-07-RELEASE-EVIDENCE-REVIEW.md) when agent authority or release evidence is involved.
- Any more specific nested `AGENTS.md` and skill references discovered in the files being changed.

Skills are opt-in and must be read; they supplement and never override root `AGENTS.md`. Use the existing roadmap IDs and existing implementation contracts. One roadmap item per PR, branch from current `main`, preserve original assets, report only checks actually run, and never weaken a validator to make an asset pass.

### Ordered production work for Dot to dispatch to Codex

| Order | Existing tracking / roadmap reference | Dot's next action | Codex deliverable and boundary |
| --- | --- | --- | --- |
| 1 | P2 APP-03 3D learning object; current [#1420](https://github.com/topking80/EDUOS-REPO-001/pull/1420) | Obtain independent review of the existing draft and reconcile every review/check against its exact head. | No duplicate implementation. If concrete findings arrive, fix only those findings in the existing scoped branch/PR when authorized. Keep GLB validation, independent rendering, print, rights, teacher/subject, mobile-budget and accessibility gates visible. |
| 2 | DNP-003 / DNP-004; GAI-002 | Reconcile #1382, #1404, #1410–1416 and #1419 against current main, PR heads, workflow runs and review receipts; update the Codex assignment ledger only from evidence. | Produce a compact receipt table with permanent ID, PR, merged/current head, exact checks, independent review and remaining acceptance. No new CDX numbering without the owner's original assignment map. |
| 3 | DNP-007 / APP-03 | After #1420 ownership and file overlap are reconciled, run a source-only audit of Lesson Studio authoring parity between web and Flutter. Inspect current routes, screens, API contracts, tests and codebase map. | Deliver a gap matrix with exact paths and existing behavior. Audit only; no second lesson store, duplicate editor, or speculative feature. Any implementation must map to an existing APP-03 slice and pass the normal scope check. |
| 4 | DNP-013 / DNP-042 / APP-03 | Owner-approved native classwork slice is implemented in #1422; reconcile exact-head independent review, CI and current PR state before assigning any follow-up. | Scope and evidence above. Do not duplicate the existing branch. Remaining provider, storage, submission concurrency, retention and permissions changes require separate owner approval; no new project store or identity system. |
| 5 | DNP-031 / DNP-032 / DNP-033; UI-03 / UI-02 / APP-03 | Reconcile the existing Rive roster, UI-03 playback gate, ART roadmap and agent inventory. Select one genuine missing visual deliverable only after checking existing assets and rights. | One original, teacher/school-reviewed visual asset or bounded authoring improvement. Character artwork does not grant agent permissions; preserve static/reduced-motion alternatives and existing school branding. |
| 6 | DNP-049 / ENG-07; DNP-050 / LIVE-01 | Prepare evidence inventory and identify owner-controlled blockers for the fictional-school acceptance packet and 12 milestones. | Evidence matrix only. No live records, real-school rehearsal, staging, pilot, deployment or milestone acceptance without the owner's separate approval and actual environment evidence. |

**Dispatch checkpoint:** orders 2 and 3 were read-only audits; order 4's owner-approved native classwork implementation is already in #1422 and awaits corrected-head independent review. Check current evidence and ownership before any further packet; do not repeat completed audits or overlap #1420 or #1422. No scope expansion or implied production approval.

### Disconnected Blender workstation mode

The owner's local Blender workstation is currently unavailable. Until an authorized host is actually reachable:

- Codex may inspect repository assets, improve scripts, write deterministic scene/geometry contracts, prepare storyboards, manifests, captions, tests and execution instructions, and run available static/repository checks.
- Do not claim a local Blender render, visual inspection, device performance result or hardware measurement that did not occur.
- No remote/cloud render path is authorized by this handoff. Use only the repository's existing approved local pipeline. A different host requires explicit owner approval; the #1420 cloud-render claim remains author-supplied until independently verified. Do not install a new service, send private assets to an external provider, purchase credits or silently use paid APIs.
- When the local workstation reconnects, run the existing approved pipeline from a fresh private staging directory and record Blender/tool versions, exact commands, output hashes and independent verification.

The chat-proposed labels BLD-011–020 are not registered permanent roadmap IDs. Treat them as descriptive ideas only; map each eligible item to the existing APP-03, UI-02, UI-03, DNP or ART scope after checking current main. Do not put unregistered BLD IDs in PR titles, backlog counts or acceptance reports.

### Dispatch packet template

Dot's Codex handoff must contain: exact base SHA; one existing roadmap ID; outcome and non-goals; allowed paths; required repository instruction/skill paths; existing PR/issue owner and overlap check; dependencies; acceptance tests and evidence; stop conditions; and required handoff fields (branch, PR, head SHA, changed files, commands actually run, CI links, known gaps). Codex returns a draft/PR and evidence; Dot reconciles it; an independent reviewer reviews it; the owner retains protected-scope, merge and release decisions.

### Audit boundary and release posture

This was a targeted GitHub audit of current main instructions/roadmaps, the open-PR inventory, relevant merged PR metadata, #1420 changed files, review state and hosted workflow results. It was not a full source/security audit, local test run, Blender workstation inspection, independent GLB decode, physical-device test, private staging rehearsal or production acceptance. LIVE-01 remains **HOLD**. No capability status, release milestone, permission, runtime behavior or deployment state changes in this coordination update.


**1 January 2027, 01:22 UTC.** [Main `a77d074c494f220c00ea9ec1fed0804bb2ba1cb1`](https://github.com/topking80/EDUOS-REPO-001/commit/a77d074c494f220c00ea9ec1fed0804bb2ba1cb1) passed [CI](https://github.com/topking80/EDUOS-REPO-001/actions/runs/53060899738) with 18 successful jobs and iOS skipped. This snapshot supersedes the earlier queue dispositions below. Recheck heads before assigning work. [Production remains on HOLD](LIVE-01-RELEASE-CANDIDATE.md). iOS is deferred.

The [two-file recount](MASTER-ROADMAP-PR-BACKLOG.md#how-many-prs-are-left) gives **238 planning units**. Separately, [the roadmap](https://github.com/topking80/EDUOS-REPO-001/blob/a77d074c494f220c00ea9ec1fed0804bb2ba1cb1/eduos/docs/MASTER-ROADMAP.md) has **59 distinct ID rows** whose third cell starts with Verified after removing bold markup (58 bold and TRN-03 plain). That counts labels, without revalidating tests. The five tracking ranges total 225 references (20 + 60 + 100 + 30 + 15), with overlapping scopes. None changes the [12 owner milestones or nine engineering checkpoints](LIVE-01-RELEASE-CANDIDATE.md). No new acceptance is recorded.

### Merged scope and ownership

Of #1373–1392, 18 are merged PRs. The other two are the [handshake](https://github.com/topking80/EDUOS-REPO-001/issues/1383#issuecomment-8263010460) and [HDP ledger](https://github.com/topking80/EDUOS-REPO-001/issues/1389). Links below identify scope. Claude attribution follows the PR disclosures. Branch prefixes and a shared GitHub account alone cannot establish the implementing agent. Wave matches indicate overlap only unless explicitly assigned.

| Tracking scope | Merged evidence | Remaining boundary |
| --- | --- | --- |
| GAI-001–003 and C07–12 | [#1378](https://github.com/topking80/EDUOS-REPO-001/pull/1378) registered roles, intake and review boundaries. [#1380](https://github.com/topking80/EDUOS-REPO-001/pull/1380) registered the Claude waves. | Documentation only. GAI-004–008 remain proposed handoff work. Verify the existing checker before assigning 004. |
| C01–06 and C49–54 | [#1373](https://github.com/topking80/EDUOS-REPO-001/pull/1373) INF-05 synthetic restore reports, [#1376](https://github.com/topking80/EDUOS-REPO-001/pull/1376) ENG-06 playbook and Claude’s [#1379](https://github.com/topking80/EDUOS-REPO-001/pull/1379) ATH-08 timing fix. | The wave records review activity. Restore and infrastructure acceptance remain open. Grok Build was a reference for the playbook. |
| C13–18 and GAI-009–020 | No provider implementation established by this window. | 009–014 are proposed mock work, 015–017 need resource and provider decisions, 018–019 need controlled sync and review evidence. This update does not close 020. |
| C19–24 | Claude’s APP-02 [#1381](https://github.com/topking80/EDUOS-REPO-001/pull/1381) receipt, [#1385](https://github.com/topking80/EDUOS-REPO-001/pull/1385) appointment requirements, [#1386](https://github.com/topking80/EDUOS-REPO-001/pull/1386) API, [#1388](https://github.com/topking80/EDUOS-REPO-001/pull/1388) web and [#1390](https://github.com/topking80/EDUOS-REPO-001/pull/1390) phone screens. [#1391](https://github.com/topking80/EDUOS-REPO-001/pull/1391) records I18N-01 requirements. | Translation setup remains open below. No translation service or whole-wave acceptance. |
| Adjacent APP-03 | Claude’s [#1374](https://github.com/topking80/EDUOS-REPO-001/pull/1374) teacher problem reports and [#1375](https://github.com/topking80/EDUOS-REPO-001/pull/1375) class report. | No verified numbered assignment. C25–30 operations gaps still need audit and the HD-01 owner check. C31–36 lack a confirmed ID mapping. |
| C37–42 and DEL-071–080 | [#1377](https://github.com/topking80/EDUOS-REPO-001/pull/1377) UI-02 mascot fallback and [#1382](https://github.com/topking80/EDUOS-REPO-001/pull/1382) APP-03 scene editing and JSON export. | Codex-prefixed branches. Individual authorship and queue credit unverified. Asset approvals remain separate. |
| C43–48 and HDP-003/007/009 | [#1384](https://github.com/topking80/EDUOS-REPO-001/pull/1384) SRV-06 manual intake and [#1387](https://github.com/topking80/EDUOS-REPO-001/pull/1387) HIVE-05B resource-aware checks. | No proof of a completed Dell pilot or independent HDP-012 review. |
| BIOS-001–015 | [#1392](https://github.com/topking80/EDUOS-REPO-001/pull/1392) SRV-01 read-only tooling and procedure. [Operator receipt](https://github.com/topking80/EDUOS-REPO-001/issues/1389#issuecomment-8268945503) records 1.3.5 and proposed 2.9.0 V134X. | Individual step mapping unverified. No verified bytes, signature or supported upgrade path. Require physical identity, health, protected configuration, backup, recovery and an approved attended window. Firmware paused. |
| C55–60 | No release acceptance in this window. | LIVE-01 requires owner evidence beginning with a private fictional-school rehearsal. |

### Active work at the cutoff

| PR and exact head | Scope and checks | Review and blocker |
| --- | --- | --- |
| [#1393](https://github.com/topking80/EDUOS-REPO-001/pull/1393) `d10fd9b28109f111016f928f818f92e3e1644554` | Claude, I18N-01 server settings. [CI](https://github.com/topking80/EDUOS-REPO-001/actions/runs/53062737864) passed, 18 successful and iOS skipped. | [Codex reviewed 7cb3da79e7](https://github.com/topking80/EDUOS-REPO-001/pull/1393#issuecomment-8268668230), an older head. Resolve the [audit record](https://github.com/topking80/EDUOS-REPO-001/pull/1393#discussion_r5113809869) and [concurrency test](https://github.com/topking80/EDUOS-REPO-001/pull/1393#discussion_r5113809874) threads and obtain current-head review. |
| [#1394](https://github.com/topking80/EDUOS-REPO-001/pull/1394) `29e8f2a0e51919b206da076c0b2f5160eeb93215` | Codex draft, DEL-031–040 / SRV-05 I35. [CI](https://github.com/topking80/EDUOS-REPO-001/actions/runs/53063894376) passed, 18 successful and iOS skipped. | [Dot’s independent off-Dell run](https://github.com/topking80/EDUOS-REPO-001/issues/1389#issuecomment-8269330583) recorded 2 expected assertion failures against baseline, then 11/11 preflight and 1/1 manifest passes. Independent code review remains unverified. Reporting only. No scanner or hardware qualification. |
| [#1395](https://github.com/topking80/EDUOS-REPO-001/pull/1395) `63727ec06210271c3ef9be0c41c89d3d209cf974` | Claude web setup draft stacked on #1393. [CI](https://github.com/topking80/EDUOS-REPO-001/actions/runs/53066676128) in progress, 16 successful, integration shard 4 running and iOS skipped. | [Exact-head Codex summary](https://github.com/topking80/EDUOS-REPO-001/pull/1395#issuecomment-8269723212) and [receipt](https://github.com/topking80/EDUOS-REPO-001/pull/1395#issuecomment-8269753145) report no major issues. No approval recorded. Wait for #1393 and recheck the resulting diff, checks and review. |

### Assignment receipts and gaps

- **Dot / Eddy and Codex.** [DEL queue](https://github.com/topking80/EDUOS-REPO-001/issues/1389#issuecomment-8266954868) records DEL-001–020 inventory only. DEL-021–030 readiness lacks a completed receipt. The only evidenced DEL-031–040 development slice here is #1394. The remaining ranges are proposals for tests (041–050), inference (051–060), apps (061–070), creative work (071–080), recovery (081–090) and acceptance (091–100). No per-number delivery inferred. Exact-head Codex review summaries also exist for [#1376](https://github.com/topking80/EDUOS-REPO-001/pull/1376#issuecomment-8259650198), [#1379](https://github.com/topking80/EDUOS-REPO-001/pull/1379#issuecomment-8259985397), [#1381](https://github.com/topking80/EDUOS-REPO-001/pull/1381#issuecomment-8260029414), [#1385](https://github.com/topking80/EDUOS-REPO-001/pull/1385#issuecomment-8263430704), [#1388](https://github.com/topking80/EDUOS-REPO-001/pull/1388#issuecomment-8264594088), [#1391](https://github.com/topking80/EDUOS-REPO-001/pull/1391#issuecomment-8267972710). No blanket independent approval follows.
- **Grok, Gemini and Claude.** The [Grok ledger](https://github.com/topking80/EDUOS-REPO-001/blob/a77d074c494f220c00ea9ec1fed0804bb2ba1cb1/eduos/docs/ENG-07-EVIDENCE-LEDGER.md) records merged #1299 and #1323–1325 with author review only. Grok CLI availability does not establish authenticated QA. [Operator authentication](https://github.com/topking80/EDUOS-REPO-001/issues/1389#issuecomment-8264709048) covered Codex and Claude. Claude is unavailable until 2 January at 1 PM ET (owner scheduling guidance, [public receipt](https://github.com/topking80/EDUOS-REPO-001/issues/1389#issuecomment-8266858052) confirms the date only). [HDP-012](https://github.com/topking80/EDUOS-REPO-001/issues/1389#issuecomment-8266068290) had an [approved Gemini substitution](https://github.com/topking80/EDUOS-REPO-001/issues/1389#issuecomment-8266838264), but free-tier access was unverified and no model ran. No Gemini findings. No separate ChatGPT implementation, external provider assignment or complete historical DOT/CX mapping verified.
- **[HDP-001–030](https://github.com/topking80/EDUOS-REPO-001/issues/1389).** HDP-001–010 have source, role and intake records plus the [006 host sample](https://github.com/topking80/EDUOS-REPO-001/issues/1389#issuecomment-8264807830). Duplicate prevention, recovery and monitoring acceptance remain unverified. HDP-011–015 have the review block above and a [014 clean worktree receipt](https://github.com/topking80/EDUOS-REPO-001/issues/1389#issuecomment-8265866354) at an older commit. HIVE-05A stopped at [first admission](https://github.com/topking80/EDUOS-REPO-001/issues/1389#issuecomment-8265928877) and [the only retry](https://github.com/topking80/EDUOS-REPO-001/issues/1389#issuecomment-8266037276). Neither ran tests. No further retry. HDP-016–019 lack complete assigned regression and application evidence. HDP-020–025 have partial reconciliation only. HDP-026–030 still need the authorized intake-to-review journey and end-to-end evidence. Preserve the original dirty checkout.

**Next bounded step.** Independently review the two files at #1394’s exact head against the linked test receipt. Record findings before any merge decision. [I24/I28 and policy decisions](SRV-05-OFFLINE-SECURITY-AUDIT.md) still gate scanner qualification. No new assignment, provider access or deployment is authorized.

## GAI-001: existing roles and authority

Use root [AGENTS.md](../../AGENTS.md), [ENG-05](ENG-05-ROADMAP-EXECUTION.md), the [skills catalog](../../skills/README.md), [ENG-06 review handoff](ENG-06-AGENT-REVIEW-HANDOFF.md) and [ENG-07 evidence standard](ENG-07-RELEASE-EVIDENCE-REVIEW.md). These development lanes are assignments, not GitHub accounts, token privileges, school roles or proof that any named service is connected.

| Lane | Responsibility | Authority boundary |
| --- | --- | --- |
| Mathew (owner) | Resolve policy, protected scopes, provider connections, release decisions; designate accountable humans | Only actual authorized approval at the applicable boundary changes scope. |
| Dot / Eddy | Coordinate queue, verify source and CI evidence, reconcile blockers, prepare bounded assignments | Read-only by default; scoped repository edits and merges only when explicitly authorized. No self-approval. |
| Codex | Implement, debug and test one approved slice | Isolated scoped worktree/branch; no unrelated changes, merge or deployment authority. |
| Claude | Complex architecture and application integration | Same scoped author limits; separate review on its own changes. |
| Grok | Quality, reliability, edge-case review and coding when assigned | Suggestions or scoped work only; independent of author when reviewing. |
| Gemini | Audit existing code, identify bugs and challenge evidence | Read-only reviewer by default, not automatically required on every PR. |
| ChatGPT | Product and architecture coordination, requirements and acceptance framing | Advice/drafts; no separate production identity or approval authority. |
| Dell coding worker | Bounded local coding fixtures and checks | Existing offline single-worker restrictions, no remote credentials or network, no production data. |
| External inference candidate | Return a non-executable suggestion against a synthetic fixture | No repository write credentials, direct tool use, command execution, publishing or decision authority. |

Reviewer is not the author or a second label for the same session. A verifier checks actual GitHub evidence rather than self-reported verdicts. Human protected-scope, merge and release decisions remain separate. The existing optional checker has fixed lead/reviewer/verifier labels; do not relabel agents to satisfy it.

## GAI-002: authoritative assignment record on GitHub

The canonical capability IDs and statuses remain [master roadmap](MASTER-ROADMAP.md), [backlog](MASTER-ROADMAP-PR-BACKLOG.md) and [acceptance](MASTER-ROADMAP-ACCEPTANCE.md). This register tracks work packets, not additional roadmap capabilities or a second backlog total.

GitHub is the shared coordination source: this queue identifies planned scope; a linked existing issue or PR records each active assignment; its latest head, required checks, reviewer evidence and recorded owner decisions determine actual status. Do not create support tickets or duplicate PRs simply to fill this register. Local notes and the [offline queue](../deploy/coding-server/README.md#offline-task-queue-srv-06) are scratch/transport evidence, not independent approval or a remote claim. The [ENG-07 evidence ledger](ENG-07-EVIDENCE-LEDGER.md) remains the release evidence record, not the mutable assignment queue.

One designated coordinator serializes scope claims. Before allocating work, refresh main, active/open and recently merged PRs, applicable roadmap rows and existing ownership. Record the claim in the linked issue/PR or a reviewed register revision before a second builder starts. If a claim, base, ownership or file overlap is uncertain, pause that slice and reconcile; do not assume a Markdown table or label is a lock. Parallelize only disjoint slices under [parallel-work](../../.agent/skills/parallel-work/SKILL.md). Do not create automatic dispatch, a GitHub App, a bot, a new runner or a background process in this foundation.

Required fields (metadata only; no raw logs, prompts, source fragments, credentials or personal records):

| Field | Meaning |
| --- | --- |
| Assignment and existing roadmap ID | Stable tracking reference and one permanent ID per implementation PR |
| Owner, reviewer and verifier lanes | One author lane and distinct independent review; actual person/service identity verified separately |
| Exact base, allowed paths, exclusions and time/cost limit | Bounded assignment, current main, non-overlap, stop condition |
| Dependencies and approval | Prior PR/evidence, approved scope, decision reference; absence is not approval |
| Issue/PR, branch, exact head | Link to authoritative work and latest commit; pre-PR claim may have no head |
| State, verification and blocker | Proposed, claimed, in progress, blocked, review pending, merged, or accepted; actual check IDs, review at head, unresolved scope and next eligible action |

A merged PR is not accepted merely because it merged. New head invalidates prior review and check receipts for merge acceptance; skipped, unavailable, failed or stale checks are not successes. Reconcile on restart, before a new assignment and before any authorized merge. Record source-backed blocking reasons, never have a model authorize its own action, and count verified outcomes rather than PRs.

### Initial observed workload (31 December, source baseline above)

| Existing work | State at inspection | Overlap disposition |
| --- | --- | --- |
| [#1373](https://github.com/topking80/EDUOS-REPO-001/pull/1373), INF-05 | Restore report evidence, failed unit check | Await authorized diagnosis/correction; no duplicate restore or unrelated test changes. |
| [#1376](https://github.com/topking80/EDUOS-REPO-001/pull/1376), ENG-06 | Agent prompt playbook, CI green, review pending | Reuse EP-01–04; this register does not edit the playbook. |
| [#1377](https://github.com/topking80/EDUOS-REPO-001/pull/1377), UI-02 | Draft school mascot fallback, checks pending | Do not implement another mascot slice until current work is reconciled. |

This is not a live status feed. Always retrieve the current PR/head and required checks from GitHub. DOT/CX/Claude/Grok and other historical queue names may already reference these capabilities; map them to existing permanent IDs and actual PRs rather than inventing missing numbered mappings.

## GAI-003: review, workspace and inference boundaries

Existing `.github/workflows/ci.yml` runs pull-request and main-push validation with default contents read permission; it is not a deployment or agent dispatcher. `.github/workflows/coding-server-iso.yml` is manually requested and produces an installer, not a runner registration or physical host proof. Retain all required checks, separate CodeQL evidence, branch protection and conditional iOS disposition. No workflow, token, runner, installation or configuration changes.

[SRV-04](SRV-04-OFFLINE-AGENT-DESIGN.md), [SRV-09](SRV-09-OFFLINE-ACCEPTANCE.md) and the [coding-server README](../deploy/coding-server/README.md) already describe limited local work and receipts. The existing SRV-07 sync dry run and SRV-08 review handoff remain local, with exact commit/check-set/digest verification and no remote mutation or approval. Reuse them; do not create a parallel synchronization or evidence path. A later authorized credential-bearing operator sync is distinct from the offline worker. Unknown or conflicting remote state stops the handoff; never force-push, coerce checks or silently overwrite refs.

Developer inference stays isolated from school runtime, school data, EDEN and Master Control. The [staff provider egress policy](AI-PROVIDER-EGRESS.md) and [source inventory](ENG-06-AGENT-INVENTORY.md) document existing role-scoped staff and Christie provider paths, not developer authority. [INF-07](INF-07-PRIVATE-EDEN-MULTINODE-INFERENCE.md) concerns separately gated private inference/hardware feasibility. Evaluate candidate developer contracts using mock adapters and fixed synthetic input/output only. Existing approved boundary patterns (default off, pinned destination/model, bounded request/result, fail-closed budget and no redirect or silent fallback) are requirements for later separately authorized integration, not a reason to route developer prompts through a school API.

| Research candidate | Official evidence to verify again before any connection | Proposed use in controlled evaluation |
| --- | --- | --- |
| [Groq](https://console.groq.com/docs/your-data) | Actual account/model limits, safety retention exceptions, terms and privacy | Compare small synthetic suggestion quality and latency. |
| [OpenRouter](https://openrouter.ai/docs/faq) | Free-model availability/limits, each provider's policy and paid fallback risk | Compare pinned model suggestions; no automatic model or provider rotation. |
| [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) | Model free allocation, permitted plan and limits, data handling | Compare bounded suggestions within explicit approved zero-spend constraints. |

No pricing guarantee: free tiers and models change. Owner must separately approve provider identity, terms/retention, allowed data, model, region, credentials, maximum budget and stop semantics; no accounts, tokens or external calls in this PR. No private repository content, real school records, generated command execution or direct writes by external models. The reviewer assesses suggestions as untrusted data; authorized human/builder independently verifies any resulting change.

## Proposed GAI-001–020 queue

The owner supplied the tracking range and first three foundation tasks, not a pre-existing numbered mapping for the remaining steps. GAI-004–020 below are **proposed** mappings, not approvals, new permanent IDs or increments to the documented backlog. Reconcile with the existing roadmap before each assignment. Dependencies require reviewed evidence, not just PR creation.

| Tracking ID | Existing roadmap ID | Scope / measurable acceptance | Dependency / state |
| --- | --- | --- | --- |
| GAI-001 | ENG-05 | Role register and authority boundaries; no permission changes | Included in this proposal |
| GAI-002 | ENG-05 | One authoritative assignment record, non-overlap and restart handoff | Included in this proposal |
| GAI-003 | ENG-05 | Review, isolated workspace and provider boundaries; register remaining queue | Included in this proposal |
| GAI-004 | ENG-06 | Audit existing handoff checker and add only missing mock assignment metadata validation; duplicate/conflicting/stale claims refused, valid bounded record accepted; no execution | 001–003 reviewed/merged; first eligible source check |
| GAI-005 | ENG-05 | Dry-run queue reconciliation on synthetic issue/PR snapshots; no writes, unknown ownership remains blocked | 004 |
| GAI-006 | ENG-06 | Exact-head review and required-job evidence validation; missing/skipped/wrong-head refused using existing checker where applicable | 004; reuse current handoff |
| GAI-007 | SRV-08 | Offline receipt mapping to existing metadata; mismatched base/head/check-set/digest refused | 006; reuse local verifier |
| GAI-008 | SRV-07 | Reconcile existing sync dry run against synthetic remote branch/PR metadata; duplicate or diverged state stops | 005, 007; reuse existing code |
| GAI-009 | ENG-06 | Evaluate mock suggestion result contract with bounded output; malformed/unknown result refused, nothing executed | 004; developer-only fixture |
| GAI-010 | ENG-06 | Fixed synthetic suggestion quality baseline with independent expected outcomes and recorded failed attempts | 009 |
| GAI-011 | ENG-06 | Groq mock candidate, pinned contract/usage/error fixtures; no credential or call | 010 |
| GAI-012 | ENG-06 | OpenRouter mock candidate, pinned contract/usage/error fixtures; no fallback or call | 010 |
| GAI-013 | ENG-06 | Cloudflare mock candidate, pinned contract/usage/error fixtures; no credential or call | 010 |
| GAI-014 | ENG-06 | Compare same fixtures across approved mock candidates; unknown cost not zero, no recommendation based solely on vendor claims | 011–013 |
| GAI-015 | INF-07 | Separate local hardware/resource feasibility comparison, no installation or school runtime change | 014; physical host and owner decision required |
| GAI-016 | ENG-06 | Provider privacy/license/budget/connection decision packet; fail closed absent explicit owner approval | 014; owner review |
| GAI-017 | ENG-06 | One approved developer-only provider evaluation on synthetic inputs; verify measured cost/quality and denied out-of-scope calls | 016; **BLOCKED** until connection approval |
| GAI-018 | SRV-07 | Separately reviewed operator-controlled sync proposal; no credentials in worker, no direct model writes, no automatic merge | 008; owner authorization required |
| GAI-019 | SRV-08 | Independent end-to-end synthetic handoff review, actual GitHub CI and non-author verification | 007, 018; no runner enablement |
| GAI-020 | ENG-05 | Reconcile register and backlog; record remaining blockers, owner evidence and acceptance decision | Prior applicable evidence; no production release status change |

**Original implementation candidate:** GAI-004, after foundation review, confirm a gap against `scripts/check-agent-handoff.js`, its tests and existing offline receipt tooling. If the exact behavior already exists, record its evidence and skip to the next eligible proposed assignment. Only one focused PR at a time, no new credentials/services/permissions. GAI-011–013 are mock evaluation candidates, not approved provider integrations. GAI-015, 017–019 remain gated as noted.

## Claude queue (C01–C60), registered 31 December 2026

The owner's "EdOS Production Engineering" assignment gives Claude ten waves. These rows record planned scope only: they are not approvals, new permanent IDs or a second backlog. Each item is still checked against current main, open PRs and this register before work starts, and one permanent roadmap ID goes in each PR. Status below was read from main `c99981e54027e5b6f8b72f3ec66cabc49a9f27d7`; dependencies and owner gates in the [backlog](MASTER-ROADMAP-PR-BACKLOG.md) still apply.

| Claude items | Roadmap IDs | Where it stands | Disposition |
| --- | --- | --- | --- |
| C01–C06 repository stability | ENG-05, ATH-08 | #1373, #1376, #1377 and #1378 reviewed; #1379 fixes a browser-test timing failure | Claimed |
| C07–C12 GitHub AI workforce | ENG-05, SRV-04 | GAI-001–003 above propose the ledger, registry, permission and review handoffs; Dell worker proof is the owner's | Covered by GAI-001–003 and GAI-004 onward; not claimed |
| C13–C18 free AI providers | ENG-06, INF-07 | No Groq, OpenRouter or Cloudflare adapter in `src/`, `scripts/` or `test/` | Overlaps proposed GAI-009–014; not claimed until one owner is recorded. No external call, account or spend without owner approval |
| C19–C24 family applications | APP-02, I18N-01 | APP-02 activities and finance parity partly built; appointment requirements and translation setup not started | Next eligible for Claude |
| C25–C30 school operations | OPS-01, OPS-06, APP-13, OPS-16, HD-01, FIN-13 | Each partly or wholly built; OPS-01, OPS-06, APP-13 and FIN-13 need a gap audit first. HD-01 was assigned to Codex | Eligible after an audit, except HD-01 |
| C31–C36 Master Control and EDEN | not yet mapped | The assignment names no roadmap IDs | Map to existing IDs before any claim |
| C37–C42 mascots and animation | UI-02 | #1377 (draft) is the current UI-02 slice; pose packs need school approval | Wait for #1377 |
| C43–C48 Dell infrastructure | SRV-02–SRV-09 | Partial; SRV-07 missing; Dell receipts are the owner's | Offline payload work eligible; hardware proof blocked |
| C49–C54 production infrastructure | INF-03, INF-05, INF-11, INF-12, INF-16, INF-17 | #1373 covers INF-05 reporting; real environment, auditor and staging approval are the owner's | Partly blocked |
| C55–C60 production acceptance | LIVE-01, ENG-07 | Release HOLD; the rehearsal on real machines is the owner's | Blocked on owner evidence |

**Verification of this document:** source and workflow inventory only; review links, one-ID slices, unique proposed labels and dependency order. No deployed coordination service, live model call, physical Dell or school acceptance is established. All LIVE-01 gates remain in effect.

## DNP-001–050 — native-first educational and professional capability inventory (1 January 2027)

**Source cutoff:** [main `0791141713d5f0cc951675647870849d8ecfb61d`](https://github.com/topking80/EDUOS-REPO-001/commit/0791141713d5f0cc951675647870849d8ecfb61d), 17:17–17:19 ET, based on the owner's [native-first direction](https://github.com/topking80/EDUOS-REPO-001/issues/1389#issuecomment-8291813949) and Production Plan 02. This is an ENG-05 source inventory and proposed tracking crosswalk, not a capability rollout, runtime test or new roadmap. "Native-first" means a first-party EdOS workflow without mandatory outside accounts; distinguish first-party browser features from Flutter device parity. Review scope and original permissions before coding. Read the current [roadmap](MASTER-ROADMAP.md), [backlog](MASTER-ROADMAP-PR-BACKLOG.md), [acceptance inventory](MASTER-ROADMAP-ACCEPTANCE.md), [evidence ledger](ENG-07-EVIDENCE-LEDGER.md), and [LIVE-01](LIVE-01-RELEASE-CANDIDATE.md).

### Batch A: exact observed status

| PR | Scope and delivery | Check / review |
|---|---|---|
| [#1413](https://github.com/topking80/EDUOS-REPO-001/pull/1413) | APP-02 open, ready, head `6274855dc2bc8f6b1d11eaf88bcd46a951ec4d77`; #1415 incorporated into this branch, not main | [53205135301](https://github.com/topking80/EDUOS-REPO-001/actions/runs/53205135301): 18 successful, iOS skipped; no submitted independent review; retain owner correction scope |
| [#1416](https://github.com/topking80/EDUOS-REPO-001/pull/1416) | ENG-06 open, ready, head `eddd9f7687d8851f91e21a12fc9981ae9b37b25a`; compact handoffs | [53205579058](https://github.com/topking80/EDUOS-REPO-001/actions/runs/53205579058): 18 successful, iOS skipped; no submitted independent review |
| [#1414](https://github.com/topking80/EDUOS-REPO-001/pull/1414) | UI-03 merged at baseline above; #1411 roster art previously merged | [53205102589](https://github.com/topking80/EDUOS-REPO-001/actions/runs/53205102589): 18 successful, iOS skipped; no independent device acceptance |
| [#1382](https://github.com/topking80/EDUOS-REPO-001/pull/1382), [#1404](https://github.com/topking80/EDUOS-REPO-001/pull/1404), [#1410](https://github.com/topking80/EDUOS-REPO-001/pull/1410) | APP-03 scene planner and HD-01/CDX-002, CDX-004 already merged | Do not duplicate; broader app parity and accepted release remain open |

No new code tests were run for this inventory. Hosted job status was retrieved, not inferred. The compact saved handoffs were verified unchanged in schedule after the owner-approved reduction; no measured model cost or latency benefit is established. Retain the last 238 planning units / 59 historical Verified labels from #1396; DNP references overlap existing work, not 50 additional deliverable units.

### First-party capability evidence and gaps

| Area | Current source evidence | Gap / next boundary |
|---|---|---|
| Lesson authoring and documents | [Lesson Studio](../public/app/lesson-studio.js) supports teacher sources, editable text, practice, comparison, storyboard and text/RTF export; [lesson handoff](../src/lesson-handoff.js) makes curriculum drafts. [Curriculum tests](../test/integration/curriculum-units.test.js) and [browser tests](../test/browser/app-smoke.test.js) cover review/answer separation. | Structured curriculum and handouts are not a standalone word processor; confirm native mobile lesson authoring parity. Preserve principal/district approval and teacher-only answer keys. |
| Spreadsheet | The reviewed roadmap identifies aggregate OPS-16 reporting and synthetic spreadsheet fixtures; not a general workbook editor. | Audit bounded classroom table, formulas and export in APP-03 before proposing a spreadsheet feature. No macros, external formula execution, PII or analytics expansion. |
| Presentation | Lesson Studio has ordered scenes/captions and printable previews; [model](../public/app/creative-practice-model.js) supplies timeline/frame semantics. | Slide decks, editable presentation file export and arbitrary movie render are not evidenced by these paths. |
| Graphic design | [Creative labs](CREATIVE-PRACTICE-LABS.md) include four-frame pixel effects, PNG/JSON output, fixed shape/transform exercise and paper alternative. | Not full SVG/CAD editor, not Rive/Unity editor, no import of active assets. |
| Audio/video | [Offline authoring](../scripts/lesson-media/README.md) and existing deterministic sample, [shot planning](../scripts/plan-lesson-shots.js), animation studio #1382. | Three scene JSON only; cannot reopen or render a movie in the lab. No arbitrary audio record/edit, native full video editor, upload or publication proved. |
| Project workspace | [lab UI](../public/app/creative-practice-lab.js) is local-only, reset, no API or student state; [six unit cases](../test/creative-practice-lab.test.js) and [browser suite](../test/browser/creative-practice-lab.test.js) exercise timeline, independence, keyboard and reset. | No teacher-assigned persistent creative project flow from lab to assignment and review; do not create a separate identity/store. |
| Software academy | [#1011](https://github.com/topking80/EDUOS-REPO-001/pull/1011) and Lesson Studio Python/JS original starters, visual graph and transforms above. | No comprehensive coding academy or unrestricted code runner established. Teach non-executing trace/test exercises first, isolate any separately approved execution; no school system or git credentials. |
| Classwork & review | [web newAssignmentCard](../public/app/app.js#L11082-L11109), [course assignment API](../src/learning-routes.js#L387-L471), [text submission contract](../src/server.js#L1457-L1498), [teacher grading](../src/learning-routes.js#L474-L519). [Flutter CourseScreen](../mobile/flutter/lib/ui/screens/courses_screen.dart#L73-L143) lists assignments; [AssignmentScreen](../mobile/flutter/lib/ui/screens/courses_screen.dart#L278-L398) shows a nonquiz result, not an editor; [StaffSubmissions/Grading](../mobile/flutter/lib/ui/screens/teacher_screens.dart) reads submissions and reviews. | Confirm all entry points before implementation; the inspected Flutter course path lacks classwork creation and direct text hand-in. Existing APIs/permissions and grading remain authoritative. |
| Collaboration, catalogue & import | [marketplace routes](../src/marketplace-routes.js) provide authorized browse/review/request/decide; [portfolio routes](../src/portfolio-routes.js) provide teacher packages, reviewed imports/licenses; [COX-01](COX-01-CLASSROOM-EXCHANGE.md) limits exchange. Native curriculum screens and teacher co-writing exist per [codebase map](CODEBASE-MAP.md). | Neither student public collaboration nor a professional course partnership is established. No automatic provisioning, outside student messaging, purchase or cloud credential connection. Safe link-first, age/rights/data approval and native fallback. |
| Role assistants | [Agent inventory](ENG-06-AGENT-INVENTORY.md) distinguishes Christie tutoring and Leo drafts from Plato mascot, Anna, David, Bia, Juan and Rue planned visual roles. [Release 7 source](../artwork/rive-roster/release-7/README.md) and [native test](../mobile/flutter/test/eduos_roster_character_test.dart) cover 16 assets and fallback; #1414 hosted testing added. | Rive asset acceptance is not permissions, physical devices or agent runtime acceptance. Reuse visual identity; school-reviewed motion, reduced-motion fallback and contextual permission checks. |
| Career/portfolio and operations | LRN-10–13 source roadmap already contains CTE, college/career, workforce credentials and continuing education; APP-01/02, APP-04/06, FED-03, INF-07 and HD-01 retain existing gates. | No invented certifications or AI-only grading. Teacher review, guardian/custody scope, explicit principal/district authority, MC and EDEN separate acceptance. |

Scope of negative claims: absence in the inspected source paths and roadmap does not establish repository-wide nonexistence; recheck source/search and active work before any candidate. No external course licensing or age eligibility verified. No partnership established.

### Proposed DNP crosswalk (tracking references only)

The owner supplied ranges rather than individual numbered task definitions. The following ordering is a proposed interpretation, not additional permanent IDs, assignment authority or completion credit. Each row gives one primary existing ID; cross-cutting dependencies above remain applicable. Reconcile existing active owner per scope before dispatching.

| Tracking ref | Existing roadmap ID | Proposed slice | Disposition / next evidence |
|---|---|---|---|
| DNP-001 | ENG-06 | Finish compact handoffs | Delivered scheduling change; #1416 PR green; review pending |
| DNP-002 | APP-02 | Collector and family history | Active #1413; #1415 merged into its branch, not main; no duplicate |
| DNP-003 | ENG-05 | Completed PR receipts | Reconcile #1382, #1404, #1410–1415; delivery is not acceptance |
| DNP-004 | ENG-05 | Codex assignment ledger | CDX-002/#1404 and CDX-004/#1410 merged; exact unassigned slices unknown |
| DNP-005 | ENG-06 | Bounded build directions | Apply EP-01–04 and actual CI; no repeat transcript or automatic merge |
| DNP-006 | APP-03 | Native educational tool inventory | This evidence snapshot; do not count as application delivery |
| DNP-007 | APP-03 | Lesson Studio | Built web authoring; native Flutter authoring parity audit |
| DNP-008 | APP-03 | Document editing | Existing lesson text/RTF export; propose limited student text project, not full office suite |
| DNP-009 | APP-03 | Spreadsheet practice | No general spreadsheet editor established; propose small bounded table/math lesson after project path |
| DNP-010 | APP-03 | Presentation practice | Storyboard/print/RTF partial; slide editing and presentation export not established |
| DNP-011 | APP-03 | Graphic design | Pixel effects and simple original shapes present; general vector editor unverified |
| DNP-012 | APP-03 | Audio/video practice | Storyboard + offline sample; arbitrary native movie/audio editing unverified |
| DNP-013 | APP-03 | Student project workspace | Local concept labs lack reopen/submit/teacher review integration; recommended first project |
| DNP-014 | APP-03 | Visual programming | Local state graph/transforms; extend fixed exercises before executable code |
| DNP-015 | APP-03 | HTML/CSS/JS | JS starters exist; bounded non-executing code exercise/preview requirements first |
| DNP-016 | APP-03 | Python | Existing Python starters; isolated execution gated; no unrestricted interpreter |
| DNP-017 | LRN-10 | Version control | Propose synthetic revision lesson; no credentials or live repo writes |
| DNP-018 | LRN-10 | Testing | Teach input/expected-output cases within fixed synthetic practice |
| DNP-019 | LRN-10 | Debugging | Teacher-authored trace and fix exercise; no production access |
| DNP-020 | TEACH-03 | Team projects | Existing co-written staff drafts; student collaboration separate scope |
| DNP-021 | LRN-01 | Responsible AI | Teacher-curated source/rights and literacy; model use not required |
| DNP-022 | LRN-10 | Supervised capstones | Use classwork and teacher review; credential claims not automatic |
| DNP-023 | FIN-07 | Approved utility catalogue | Existing district marketplace review/request; no procurement or vendor account |
| DNP-024 | LRN-01 | Approved course catalogue | Use existing resource catalog; Skillshare candidate only |
| DNP-025 | APP-03 | Native fallback | First-party practice and printable alternatives; no required vendor license |
| DNP-026 | FIN-07 | License and access review | School/IT approval, age and rights evidence before connection |
| DNP-027 | FED-06 | Approved cloud access | Design only; provider egress, permissions and owner approval required |
| DNP-028 | LRN-04 | Safe import/export | Existing teacher handoff and RTF; file parser workflow separately gated |
| DNP-029 | COX-01 | Supervised collaboration | Existing opt-in teacher resources only; no student/public cross-school sharing |
| DNP-030 | LRN-12 | Competency portfolio | Existing credential catalog and student history; teacher verification, no new credentials by AI |
| DNP-031 | UI-03 | Release 7 roster art | 16 assets merged #1411; native playback CI #1414; device acceptance open |
| DNP-032 | UI-02 | Plato school teaching/admin appearance | School mascot identity; no administrative tool permissions granted by art |
| DNP-033 | APP-03 | Leo creative tools | Existing local lesson drafts; require teacher review for extensions |
| DNP-034 | MSW-02 | Anna performing arts | Visual/planned role; no independent runtime approval |
| DNP-035 | MSW-40 | David athletics | Existing roster visual/planned event role; no official scoring authority |
| DNP-036 | MSW-41 | Juan athletics assistance | Visual/planned; human-controlled assistance only |
| DNP-037 | MSW-40 | Bia athletics | Visual/planned; no official scoring/eligibility authority |
| DNP-038 | MSW-41 | Rue athletics assistance | Visual/planned; no expanded access |
| DNP-039 | LRN-14 | Christie assistance | Existing limited tutor distinct from planned broad AI teaching assistant |
| DNP-040 | MSW-64 | School mascot, accessibility and contextual guidance | UI-02 identity and UI-03 fallbacks are dependencies; static/reduced-motion evidence |
| DNP-041 | HD-01 | Help Desk | CDX-002/#1404 and CDX-004/#1410 delivered; approved search/catalogue gaps remain |
| DNP-042 | APP-03 | Teacher projects | Recommend first small classwork creation/review journey |
| DNP-043 | APP-01 | Student portfolios | Existing history/grades; project artifact and consent scope separate |
| DNP-044 | APP-02 | Guardian visibility | Only existing approved linked/custody-scoped views; no new sharing |
| DNP-045 | APP-04 | Principal approval | Existing LRN-04 approval contract; no self approval |
| DNP-046 | APP-06 | District governance | Reuse district curriculum/catalogue authorization; no expanded role |
| DNP-047 | FED-03 | Master Control evidence | Separately validate existing server/database and required governance |
| DNP-048 | INF-07 | EDEN evidence | Existing offline school node; host/model acceptance not established |
| DNP-049 | ENG-07 | Fictional-school acceptance packet | Synthetic roles, negative and fault tests; no production release |
| DNP-050 | LIVE-01 | Launch milestone reconciliation | 0/12 accepted as last ledger; private web rehearsal separate written approval |

**Earlier PRO/PWR proposals:** issue #1389 records PRO-01–20 and PWR proposals but does not enumerate them. Searches of accessible Dot messages, saved conversations, the current roadmap/backlog and that ledger did not recover a reliable numbered mapping. Preserve those tracking references as **unverified**, not completed or new IDs. Map the confirmed themes only: native authoring → APP-03/LRN-04; software education → APP-03/LRN-10; catalogue and licensed tools → LRN-01/FIN-07; approved collaboration → TEACH-03/COX-01/FED-06; competency and career → APP-01/LRN-12; workforce/evidence → ENG-05/06/07. Recover exact original proposal before assigning specific PRO/PWR numbers. No scope expansion or new roadmap rows.

### Recommended first small project: Three-frame story reflection (APP-03)

One teacher creates ordinary classwork (title, instructions, due date, points, draft/publish); one enrolled synthetic learner writes a short original three-beat storyboard explanation in a first-party text field; one authorized teacher reads the hand-in and returns feedback/score through existing review. Native here means first-party EdOS, with Flutter course create and hand-in as the candidate parity gap. The existing browser animation lab is optional practice and paper equivalent; no import/upload or rendering prerequisite. Before coding inspect all current entry points and existing course management and pupil-link state. Use the existing classwork API and review, do not add storage, file formats, new permissions, or a second workspace engine. If existing contracts cannot enforce the intended learner/course and school isolation, stop and obtain a separate approved fix; do not widen authorization. Scope approval required for changes to submission behavior. Suggested lane Codex implements, nonauthor Claude/Gemini or another verified independent reviewer reviews when available. Do not dispatch until authorized and #1413/#1416/other claims checked.

Acceptance matrix (proposed; not run):

| Class | Required evidence |
|---|---|
| Positive | Teacher opens authorized course, creates draft, explicitly publishes; enrolled student sees only published instructions and submits plain-text storyboard, teacher reads that exact response and returns reviewed feedback; student sees returned result. Existing web path remains intact. |
| Denial | Learner/guardian cannot create or grade; teacher outside course cannot manage; non-enrolled/other school/district cannot access/submit/review; revoked pupil link denied; draft stays invisible; existing runtime PostgreSQL role/policy verification. |
| Fault | Failed or unavailable publish/submit does not show success or discard unsaved text; retry only after reconciliation of uncertain outcome; prevent duplicate tap and stale context; no offline queued consequential writes. |
| Accessibility | Labelled fields, keyboard and screen-reader focus, large text and 44px targets, error/status clarity; no required motion or external account; verify browser axe and Flutter widget tests, actual target Android evidence where available, iOS deferred. |
| Evidence | Exact base/head, changed files, positive/negative Node/PostgreSQL integration fixtures, Flutter widget creation/hand-in/review and existing browser/E2E tests; full required hosted CI and independent nonauthor review. Record failures and unknowns. |

Do not conflate implementation evidence with teacher/school adoption, device acceptance or the private rehearsal. LIVE-01 remains HOLD, no live data, external service, purchase, automatic merge or deployment. Dell remains one lightweight approved job, HIVE-05A retry blocked, heavy tests hosted CI. No milestone acceptance advanced by this document.
