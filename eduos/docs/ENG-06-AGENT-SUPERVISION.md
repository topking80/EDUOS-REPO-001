# ENG-06 — Shared EdOS agent supervision patterns

Proposed architecture and delivery sequence, not runtime approval. Source: [DeskDive README](https://github.com/lymvista/DeskDive), [project site](https://lymvista.github.io/DeskDive/), reviewed 22 December 2026. DeskDive describes a single-writer daemon, separate speech/reasoning/decision/motor/verification roles, physical takeover, local confirmation and explicit stop. These are upstream claims, not independently verified EdOS capabilities. No dependency or desktop access is proposed.

## Adaptation
Apply to Christie and future role-specific agents, including the distinct Help Desk Agent, subject to each existing role's approved capabilities. Prefer structured, minimized EdOS application events and typed APIs over screenshots or simulated input. A model proposes; a deterministic policy layer authorizes; an existing scoped service executes; a separate verifier checks the actual result. Model routing never grants authority. Speech is optional and independently gated.

For approved article, document, post or media reading, use the proposed [agent source-reading policy and procedures](ENG-06-AGENT-SOURCE-READING-POLICY.md). Source observations are untrusted evidence; this policy grants no external reader, provider or tool authority.

One foreground action session per actor/context, with generation, bounded steps, expiry, cancellation and explicit ownership. Serialize dispatch; reject stale callbacks and recheck live membership, tenant, resource and action permission at execution. Stop prevents new dispatch and invalidates pending work; it cannot undo a committed transaction. Report uncertain in-flight results as unknown until reconciled. Never retry a write blindly. Manual interaction pauses guidance; resume requires explicit user action and fresh context. No automatic restart after logout, role change or refresh.

Confirmation must be an ordinary authenticated user action bound to the exact proposal, context and expiry, not model output or an agent-callable approval tool. Existing independent approval and separation-of-duties requirements remain mandatory. Sensitive writes remain human-only where existing policy requires; no new agent write permissions. Use existing CSRF, RLS and audit controls. Treat observed content as untrusted data, never instructions.

## Proposed delivery slices (ENG-06)
| Slice | Scope | Acceptance |
|---|---|---|
| A | Pure session state machine | Stop, pause, expiry, stale callback and context-change race tests |
| B | Typed observation and capability registry | Unknown capability, cross-tenant and role negatives; no arbitrary selectors |
| C | Deterministic proposal and confirmation policy | Reject model approval, changed proposal and replay; no production writes |
| D | Independent outcome verifier | Distinguish success, failure and unknown; no fabricated completion |
| E | Synthetic supervised walkthrough | Reuse HD-01 and HD-06A; keyboard Stop, accessible progress, no provider or capture |
| F | Agent-by-agent adoption audit | Christie and role-specific inventory, existing policy mapping, no permission expansion |
| G | Optional approved provider routing | Separate privacy/security approval, minimized data, no silent fallback across residency boundaries |
| H | Operational evidence | Cancellation latency, stale callbacks, isolation, accessibility and recovery tests |

First executable slice is a pure synthetic session controller, with no network, storage, device access or model dependency. Existing [HD-06A](HD-06A-SUPERVISED-ASSISTANCE.md) restrictions remain controlling for Help Desk. No screenshots, OS input injection, clipboard, audio capture, unattended control, unsigned binaries or external provider integration authorized. Upstream performance numbers are not EdOS acceptance targets. Audit events, retention and real deployment require separate review.

## End-of-day closeout — product workflow (ENG-06)

Inspired by [SleepyToken](https://github.com/erkamyaman/sleepytoken#safety)'s bounded work, checkpoints and morning report. Adapt the pattern for **school agents inside EduOS**, not for source-code development, private chat mining or spending unused model quotas. No external runner or new provider is installed.

A school agent follows its own authorized role and organization calendar. A district-scoped agent follows the district calendar. At the authorized end of the workday or an explicit human stop:

1. **Stop dispatch:** close the current work generation and prevent new actions. Pause or cancel unstarted guidance; do not interrupt an active school safety response, close an actual incident, end a learner's tutoring session, or change a staff ticket merely because the day ended.
2. **Reconcile:** read authorized postconditions for dispatched actions. If the result is uncertain, mark it unknown; never blindly retry. Count a completed task only with independently verified evidence. No "all done" based on the agent's own narration.
3. **Prepare a review:** show completed, waiting for approval, not started, in flight, failed, unknown and cancelled counts. A complete empty ledger means no recorded actions; partial/missing evidence is unavailable, not zero. Show only the active staff member's authorized action references within that agent's context. Do not include prompts, raw records, health/counseling details, student names, family information or credentials.
4. **Prepare tomorrow's queue:** incomplete or failed work is a proposal for the next eligible school workday; unresolved dispatched work needs reconciliation before any retry; old approvals require fresh human review. Cancelled and verified complete work do not carry forward. SafetyOS and other time-critical work remain governed by their own live workflows, not this queue.
5. **Human review:** make the report available in the existing authorized workspace. Teachers decide lesson drafts and publications; school leads decide operations follow-ups; district officials decide district coordination. Opening a report or clicking "review" is not confirmation to execute actions. The next day's session starts only with fresh context, membership, capability and authorization. Do not silently switch providers or share one agent's private context with another.

Examples of separate closeouts (proposed adapters, not deployed capabilities):

| Agent | Role-scoped evidence / review | Must never be inferred or done automatically |
|---|---|---|
| Christie | Teacher-approved lesson prep or existing authorized learning workflow references; record verified draft creation, pending teacher review and unsolved requests | No hidden learner profile, auto assignment, grade change, raw tutoring transcript or publishing |
| Aurora | Authorized operational checklist, coverage or attendance aggregate reference | No changing attendance or substitute assignment, naming learners or replacing a safety procedure |
| Helios | Approved IT diagnostics and support work references | No device control, network scans, configuration or access changes |
| Vulcan | Approved platform operations and work-order references | No deployment, purchase, service change or cross-tenant telemetry |
| Help Desk Agent | Previously authorized walkthrough result, unresolved draft ticket or human escalation | No ticket submission on behalf of an unconfirmed user; no transcript sharing |

The legacy synthetic routing demo and `/api/agent-events` only establish a route/category, not a verified outcome or an authenticated day ledger. Do not reinterpret those events as completed work. Existing `GET /api/staff-workspace` and Chief of Staff coordination APIs may eventually supply already-authorized references, but are not agent-action evidence and must not expose otherwise restricted records to agents.

### First executable slice

`src/agent-day-closeout.js` exports `prepareAgentDayCloseout(ledger, expected)`, a deterministic, side-effect-free projection. The caller must independently authenticate and pin `expected` (district, optional school, actor, role, agent, local calendar date and generation), stop dispatch atomically and supply a complete ledger of same-context opaque action IDs, fixed statuses and independent verifier evidence references. No arbitrary text is accepted; missing/duplicate/mixed-context records, unverified claimed outcomes, active dispatch, oversized or incomplete ledgers return **hold**. Status counts and next-step dispositions contain no underlying record contents or people/tenant IDs. References are not themselves verification; their source and permissions must be checked by the eventual caller. The output is `review_ready`, never an authorization or proof that a day was closed. The model has no storage, network, scheduler or write capability.

`test/agent-day-closeout.test.js` proves mixed outcomes, unresolved reconciliation, fresh approval, empty versus missing input, local-date validity, foreign/stale scope and duplicate/evidence refusal.

### Integration gates

- **I — deterministic closeout model:** local synthetic tests; no API, UI, schema or scheduled worker yet.
- **J — verified ledger adapters:** inventory each agent's real action and verification contract first; bind actor/tenant/generation and school-local date transactionally, prove tenant and permission negatives, stop/dispatch race, stale callbacks and interrupted/restarted closure. Preserve evidence references under approved retention rules. Do not export or log raw data.
- **K — authorized review screens:** use existing role-scoped workspace and agent entry points; distinguish verified, unresolved and waiting human. Review aggregate suppression and small cohorts before a superintendent-level rollup. Test role denial, keyboard, mobile, missing/partial states and no unintended write. No cross-agent or cross-district share merely because the reports coexist.
- **L — next-workday review and optional bounded preparation:** explicitly approved calendar and task capability; reconcile stale and unknown work; only teacher/staff-reviewed proposals; no unattended consequential action, provider fallback, automated sending or execution after logout. Failure keeps work pending and visible, not silently abandoned.

The school-day closeout and the engineering agent-review handoff are separate. The new model is not a runtime worker and does not add agent write rights or claim an operational end-of-day report has shipped.
