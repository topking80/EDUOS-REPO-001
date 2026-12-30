# INF-13 — Independent security test plan

No penetration test has been performed under this plan. The plan grants no authorization.

## Purpose and prerequisites

Assess whether EduOS protects records across roles, schools and districts. Use only an isolated environment with synthetic accounts, data and credentials. Exclude production, real school data and external services.

Before testing, the owner must select an independent tester and authorize written rules of engagement covering the build, targets, permitted activities, exclusions, time window, load limits and escalation contacts. Agree on evidence access, retention and cleanup. Confirm isolation and a reset procedure. Stop and notify the owner if real data appears, scope is uncertain or service degrades.

## Existing automated controls

- [CI](../../.github/workflows/ci.yml) audits production and development dependencies, runs Gitleaks secret scanning and [Semgrep gates](../semgrep/eduos-gates.yml), and scans edge enrollment and health container images with Trivy.
- [CodeQL](../../.github/workflows/codeql.yml) analyzes JavaScript/TypeScript and Python.

## Planned coverage

Record the build, date, synthetic role and scope, expected and observed results, and sanitized evidence for each case. Exclude credentials, tokens and record contents.

| Area | Expected safe behaviour | Evidence to keep |
| --- | --- | --- |
| Authentication and sessions | Invalid credentials and expired or revoked sessions grant no access. | Sign-in and session outcomes before and after logout or expiry |
| Authorization and isolation | Role and school permissions hold across reads and writes. Forced RLS confines the runtime role to its district. | Role, school and district matrix with API outcomes and runtime-role row counts |
| Input handling | Invalid values are rejected and stored text renders as data. | Validation outcomes and redacted rendering snapshots |
| CSRF | State changes without valid required CSRF proof fail without changing records. | Response status and unchanged state |
| Rate limits | Account limits apply after session validation and leave unrelated accounts unaffected. | Per-account outcomes against configured limits |
| Uploads and media | Unapproved files stay inaccessible. Access respects scope, consent, retention and legal holds. | File validation, scan, access and retention decisions |
| API exposure | Only approved routes are public. Responses and errors disclose only permitted fields. | Route inventory and response field lists by role |
| Dependencies and configuration | Dependencies meet audit policy and configuration preserves secure defaults and secret isolation. | Audit reports, configuration checklist and approved exceptions |
| Logging | Required audit and read events exist without secrets or unnecessary personal details. | Redacted event samples and event counts |

## Findings register

Carried forward from [AUD-06](AUD-06-SECURITY-ALERT-TRIAGE-2026-12-30.md). Paths are relative to `eduos/`.

| Finding | Prior assessment | Status |
| --- | --- | --- |
| CodeQL #269 · High · `js/xss-through-dom` · `public/legacy-app.js:1707` | Likely false positive. Reported displayed values pass through `esc()`. | Owner dismissal decision pending |
| CodeQL #259 · High · `py/clear-text-logging` · `edge-platform/eduos/scripts/eduos-edge-config.py:109` | False positive. The warning logs only the path, without credential contents. | Owner dismissal decision pending |
| Separate planner issue · `public/legacy-app.js:284–285` | Stored school and student counts enter quoted attributes unescaped. | Owner triage and severity pending |

## Remediation and closure

1. Triage each finding with the security owner. Record affected scope, impact, likelihood, severity, assignee and due date. Document the owner's rationale for any dismissal.
2. Fix each confirmed issue in a separate reviewed PR with regression coverage.
3. Have the tester retest the original case and adjacent permission boundaries on the corrected isolated build. Record results and reopen failures.
4. Obtain dated owner sign-off on the evidence and any residual risk before closure.
