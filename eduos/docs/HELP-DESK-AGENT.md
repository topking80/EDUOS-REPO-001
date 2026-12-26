# Dedicated Help Desk Agent — HD-06

**Status:** Proposed requirements and implementation plan  
**Target:** EduOS web and Flutter apps; school, district, homeschool and private-school contexts  
**Dependency:** HD-00 Help Desk requirements; runtime implementation follows the approved HD-01–HD-05 contracts

## Decision

EduOS will have a **separate, dedicated Help Desk Agent**. It is not an extension, renamed mode, or replacement for Christie AI. Christie remains the general EduOS intelligence interface. The Help Desk Agent is a support specialist whose purpose is to help users understand EduOS, complete safe troubleshooting, follow reviewed walkthroughs, and reach a human support person when needed.

The two agents must have distinct names, entry points, instructions, telemetry, permissions, and accountability. The Help Desk Agent may link a user to Christie for a general learning or productivity task, but must not silently hand a support conversation or its private context to Christie. Any handoff requires an explicit user action and a clear summary preview.

The [supervised assistance architecture](HD-06A-SUPERVISED-ASSISTANCE.md) specifies the proposed walkthrough interaction and the provider gate. It does not expand the agent's authority.

## User experience

- A clearly labelled **Help Desk Agent** entry appears inside the Help Desk, separate from the Christie AI entry point.
- The agent identifies its support role and the active school/organization context.
- Users can ask a question in plain language, select a suggested issue, or launch a reviewed walkthrough.
- Responses cite/link the reviewed EduOS help article or walkthrough used. If the approved knowledge base has no reliable answer, the agent says so rather than guessing.
- Troubleshooting is stepwise: explain one safe action, ask the user to confirm the result, then continue. Offer restart, back, stop, and human-support escalation.
- The agent can prepare a support request from the conversation, but the user reviews and submits it. Do not attach the raw transcript by default.
- The conversation shows when a response is AI-generated and provides a direct route to human support.

## Supported capabilities

1. Search and summarize published, version-compatible EduOS help articles and approved walkthroughs.
2. Explain navigation and ordinary, reversible settings using the user's role and active application context.
3. Diagnose common errors using user-provided descriptions and explicitly approved, minimized diagnostics.
4. Guide users through safe recovery steps; confirm outcomes rather than claiming success.
5. Draft a categorized support request with a concise issue summary and steps already tried; require user review and submission.
6. Escalate to authorized human support when confidence is low, the issue is unresolved, the user asks, or the issue is sensitive or consequential.
7. Resume a support session using a short, user-visible summary that excludes secrets and sensitive record contents.

## Hard boundaries

- The agent is advisory. It cannot impersonate the user or perform account, roster, enrollment, attendance, grade, discipline, health, custody, finance, purchasing, payment, approval, messaging, or permission changes.
- It cannot approve, initiate, reconcile, or release a financial transaction.
- It cannot bypass server authorization, infer permissions from a prompt, or reveal another user, family, school, district, or tenant's data.
- It cannot read student records to answer a generic help question. Context passed to it is limited to role, active tenant, app surface, locale/accessibility preferences, and a safe feature identifier.
- It cannot expose internal staff notes, security controls, secrets, tokens, credentials, or private support conversations.
- It cannot claim that an issue is fixed unless an authorized system check verifies the outcome; otherwise say the user reported success or that the result is unverified.
- It must not offer emergency response as a chatbot substitute. Immediate danger or safeguarding concerns route to the existing safety/emergency process and appropriate human contacts, not an ordinary AI troubleshooting flow.
- It does not provide legal, medical, disciplinary, or financial determinations.

## Identity, access and tenant isolation

- Agent identity is a distinct service principal, never a shared Christie identity.
- All knowledge retrieval and support-request operations are server-side authorized and tenant-scoped.
- Retrieval returns only published articles and walkthroughs allowed for the current audience, app version, and tenant.
- Tool access is allow-listed per operation. Initial agent tools are read-only knowledge search, safe diagnostic lookup, walkthrough launch, and draft-ticket preparation. Ticket submission is performed only after explicit user confirmation through the normal Help Desk API.
- No direct database access, arbitrary SQL, unrestricted repository access, arbitrary URL fetch, shell execution, or general-purpose write tool.
- Platform support escalation transfers only approved diagnostic metadata and the user-approved issue summary.
- Every retrieval, tool call, escalation, and ticket submission is auditable without logging full prompts or sensitive record contents.

## Privacy, safety and retention

- Do not send conversation text, student data, family data, or attachments to a model/provider until the data-flow, contractual, residency, retention, and security review is approved.
- Minimize and redact credentials, access tokens, payment data, health details, student identifiers, and unrelated personal information before model processing or telemetry.
- No training on EduOS user conversations by default.
- Provide clear session deletion/retention behavior aligned with the approved Help Desk retention schedule and legal holds.
- Do not store hidden long-term memory about pupils or infer behavioral, academic, health, or risk profiles.
- Pupil experiences remain age-appropriate and must preserve the existing pupil Help screen's safety guidance and approved resource boundaries. The pupil-facing agent must not collect open-ended sensitive disclosures; safety-related disclosures follow the established safeguarding route.

## Reliability and fallback

- Ground answers in retrieved, published EduOS content and show the source.
- Detect stale or version-mismatched articles and avoid presenting them as current instructions.
- If retrieval fails, the model is unavailable, the request is ambiguous, or the agent cannot establish a safe next step, say so and offer the human support route.
- Rate-limit requests, defend against prompt injection in user text and knowledge articles, and treat retrieved content as untrusted data rather than instructions.
- Never let knowledge-base text grant new tools, permissions, or authority.
- Provide graceful non-AI Help Desk search and ticket workflows when the agent is disabled or unavailable.

## Acceptance criteria

- The Help Desk Agent has a distinct product identity and UI entry from Christie AI.
- Automated tests prove it cannot access Christie-only tools or any write/approval tool.
- Retrieval tests prove role, tenant, publication-status, and app-version filtering, including cross-tenant negative cases.
- Prompt-injection tests in user messages and articles cannot expand tool access or override policy.
- Sensitive-data tests verify redaction and prohibit student-record retrieval for generic support questions.
- Ticket creation requires explicit user review and confirmation; transcript is not attached by default.
- Human escalation preserves a minimal, user-approved summary and the correct tenant routing.
- Agent responses cite their approved help source or explicitly state that no grounded answer was found.
- No success claim is emitted without a verifying system result.
- Web and Flutter flows meet repository accessibility and responsive-design requirements.
- Non-AI Help Desk functionality remains usable when the agent is unavailable.

## Delivery sequence

| Item | Scope | Exit evidence |
|---|---|---|
| HD-06A | Agent requirements, data-flow and threat model | Product/security/privacy review; approved provider and retention decisions |
| HD-06B | Read-only knowledge retrieval and policy/tool gateway | Unit/integration tests for grounding, role/tenant filtering, injection resistance and tool allow-list |
| HD-06C | Web Help Desk Agent interface | Accessibility, responsive, source attribution, escalation and failure-state tests |
| HD-06D | Flutter Agent interface | Android/iOS/Windows parity and accessibility tests |
| HD-06E | Draft-ticket and human escalation integration | Explicit-consent, tenant-routing, audit and no-transcript-by-default tests |
| HD-06F | Controlled rollout and operations | Feature flag, monitoring, rate limits, red-team review, rollback and support runbook |

HD-06 is not permission to begin model-provider integration before the data-flow and security reviews are approved. Build the non-AI Help Desk and knowledge catalogue independently so core support remains available without an AI provider.
