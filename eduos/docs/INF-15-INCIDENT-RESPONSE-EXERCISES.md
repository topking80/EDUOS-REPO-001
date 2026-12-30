# INF-15 — Synthetic incident-response exercises

No exercise has been run. Production remains on **HOLD** under [LIVE-01](LIVE-01-RELEASE-CANDIDATE.md).

## Scope and method

Rehearse who takes charge, what they decide and how they verify recovery for the [incident playbooks](APP-PRODUCTION-PLAN-2026-11-27.md). Use an isolated tabletop with fictional districts, accounts and events. No production access, real school data, secrets, live providers or outbound messages.

A facilitator presents the trigger, then supplies mock reports or [alert signals](OPERATIONS-QUEUE-ALERTS.md) as participants request evidence. Participants describe actions and draft updates only. The facilitator records decisions and asks what would justify closure.

## Proposed human ownership

| Role | Responsibility | Named person |
| --- | --- | --- |
| Incident commander | Declare severity, coordinate responders and close after containment and end-to-end recovery checks. | unassigned |
| On-call operator | Triage signals, propose containment and recovery, and verify the affected workflow. | unassigned |
| Privacy lead | Assess exposure scope and notification obligations, and review draft communications. | unassigned |
| Communications lead | Draft audience-specific updates with impact, workaround and next update point. | unassigned |
| Owner | Decide rollback or forward fix, lead the post-incident review and assign follow-ups. | unassigned |
| Facilitator | Present synthetic evidence, track handoffs and record gaps. | unassigned |

## Proposed severity and response targets

| Level | Impact | Expected response |
| --- | --- | --- |
| SEV1 | Suspected exposure, active compromise or widespread outage | Declare immediately, involve the owner and privacy lead, and prioritize containment. |
| SEV2 | Critical workflow blocked with a safe fallback | Acknowledge during the current shift, coordinate the fallback and escalate if it fails. |
| SEV3 | Limited degradation with no safety or privacy impact | Assign at the next operational review and track through verification. |

## Tabletop scenarios

| Scenario and trigger | Expected detection | Expected human actions | Evidence to keep | Status |
| --- | --- | --- | --- | --- |
| Data exposure — a report shows another district’s row | Mock recipient report and district mismatch | Commander suspends sharing. Privacy lead scopes recipients and requests a repeat isolation check. | Scope counts and cross-district denial result | Not run |
| Account compromise — staff member disputes a sign-in | Mock staff report and session history | Operator revokes sessions and checks that old sessions fail. Privacy lead reviews affected access. | Revocation decision and access summary | Not run |
| Outage — API stops responding | Failed scrape and mock sign-in failure | Operator checks dependencies and recent changes. Owner weighs rollback. Commander requires successful sign-in before closure. | Scrape trend, decision and sign-in check | Not run |
| Failed migration — upgrade stops mid-release | Mock migration error and schema version mismatch | Operator pauses rollout and checks recovery point and compatibility. Owner chooses rollback or forward fix. | Version pair, rationale and reconciliation checks | Not run |
| Notification failure — delivery stalls | Oldest ready notification exceeds 120 seconds for 10 minutes | Operator checks worker health and proposes duplicate-safe replay. Verify falling queue age and one delivery per test recipient. | Queue trend and delivery counts | Not run |
| Lost device — staff phone missing with an open session | Mock loss report and active session list | Operator revokes access and verifies denial. Privacy lead assesses cached data separately. | Denial check and unresolved offline exposure | Not run |

## Prerequisites and owner decisions

Before scheduling, the owner must name participants and backups, approve severity targets, escalation routes and rollback authority, and choose restricted evidence storage and retention. Confirm isolation and stop if real data or a live connection appears.

## Exercise record template

- Date, scenario, participants and roles —
- Timeline of trigger, detection, declaration, handoffs, decisions and draft updates —
- Recovery checks, evidence references and closure decision —
- Gaps against targets and unresolved risks —
- Review date, follow-ups, responsible people, due dates and retest criteria —
