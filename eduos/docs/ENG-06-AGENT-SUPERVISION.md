# ENG-06 — Shared EdOS agent supervision patterns

Proposed architecture and delivery sequence, not runtime approval. Source: [DeskDive README](https://github.com/lymvista/DeskDive), [project site](https://lymvista.github.io/DeskDive/), reviewed 22 December 2026. DeskDive describes a single-writer daemon, separate speech/reasoning/decision/motor/verification roles, physical takeover, local confirmation and explicit stop. These are upstream claims, not independently verified EdOS capabilities. No dependency or desktop access is proposed.

## Adaptation
Apply to Christie and future role-specific agents, including the distinct Help Desk Agent, subject to each existing role's approved capabilities. Prefer structured, minimized EdOS application events and typed APIs over screenshots or simulated input. A model proposes; a deterministic policy layer authorizes; an existing scoped service executes; a separate verifier checks the actual result. Model routing never grants authority. Speech is optional and independently gated.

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
