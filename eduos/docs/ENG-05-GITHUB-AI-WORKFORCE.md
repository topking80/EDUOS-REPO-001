# ENG-05 — GitHub AI workforce coordination register

**Status:** GAI-001–003 documentation proposal, 31 December 2026. Source baseline `c99981e54027e5b6f8b72f3ec66cabc49a9f27d7`. This register establishes a shared development coordination convention on merge, not an orchestrator, a new identity or a grant of permissions. Production [LIVE-01](LIVE-01-RELEASE-CANDIDATE.md) remains **HOLD**.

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

**Next implementation candidate:** GAI-004, after foundation review, confirm a gap against `scripts/check-agent-handoff.js`, its tests and existing offline receipt tooling. If the exact behavior already exists, record its evidence and skip to the next eligible proposed assignment. Only one focused PR at a time, no new credentials/services/permissions. GAI-011–013 are mock evaluation candidates, not approved provider integrations. GAI-015, 017–019 remain gated as noted.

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
