# ENG-06: Reproduction-first bug diagnosis

## Purpose

Diagnose defects from observable evidence before selecting a fix. Establish a safe, repeatable reproduction or a clearly documented diagnostic boundary; identify the root cause; then make the smallest complete correction with regression coverage.

This standard applies to bugs and production incidents. It does not require a heavyweight report for routine, self-evident changes.

## 1. Capture the report

Record enough information for another engineer to investigate:

- **Observed behavior:** exact result, error, or failure, including relevant timestamps and frequency.
- **Expected behavior:** the requirement or documented behavior that was violated.
- **Context:** application and version/commit, environment, device/browser where relevant, and the affected workflow.
- **Actor and boundary:** role, school/family/district context, and tenant boundary, using synthetic identifiers or redacted values.
- **Input and sequence:** minimal request, action sequence, relevant state, and whether retries or concurrent actions occurred.
- **Evidence:** sanitized error text, logs, trace/correlation IDs, and relevant metrics.

Do not copy student, family, health, counseling, safety, credentials, session tokens, or other sensitive data into issues, logs, test fixtures, or reports. Redact values while preserving the structure needed to diagnose the issue.

## 2. Reproduce safely

1. Start with the reported environment and version; distinguish a confirmed observation from an assumption.
2. Reproduce in the smallest deterministic environment that preserves the suspected behavior.
3. Prefer synthetic fixtures and the actual application runtime role. Do not use live student records or weaken access controls to make a reproduction easier.
4. Reduce the report to the smallest input and action sequence that still fails.
5. Where practical, add a failing automated test before changing implementation. If automation is not practical, write down the repeatable manual diagnostic steps and the reason.

For parallel browser or integration checks, give each test its own synthetic fixture identity, track the exact records it created, and clean up only those records inside the disposable environment. Never use a broad cleanup against shared or real school data; if isolation is unavailable, serialize the test or report the limitation.

If the issue cannot be reproduced, record the versions, inputs, environment, attempts, and evidence examined. State what remains unknown; do not invent a root cause or claim the issue is fixed.

## 3. Trace the complete path

Follow the failing value and authorization context through the relevant path:

- entry point, validation, normalization, and caller(s);
- authentication, session, role, and tenant context;
- service/helper calls and external dependencies;
- database query, transaction, runtime database role, RLS policies, and grants;
- returned data, UI rendering, notifications, audit events, and logs.

For shared functions, inspect all callers before changing behavior. Verify the effective runtime role rather than assuming the table owner or a test superuser represents production behavior.

Check relevant edge conditions, not just the happy path: missing/null/empty/zero values, limits and boundaries, retries and idempotency, concurrent updates and race conditions, time zones and daylight-saving transitions, stale sessions, and cross-tenant access.

## 4. State and test the root cause

Separate the user-visible symptom from the mechanism that caused it. A diagnosis should connect evidence to a concrete failure path:

- **Evidence:** what was observed or reproduced.
- **Mechanism:** the specific condition or code path that produces it.
- **Scope:** affected callers, roles, tenants, data, and adjacent workflows.
- **Regression test:** the assertion that fails before the fix and passes after it.

Do not turn an unverified theory into a code change. If multiple hypotheses remain, test the cheapest safe discriminator first.

## 5. Fix narrowly

- Correct the root cause once at the appropriate shared boundary.
- Avoid unrelated refactors, speculative hardening, and new features in a bug fix.
- Preserve validation, error handling, audit behavior, tenant isolation, consent, retention, and accessibility.
- For authorization changes, add negative tests proving who must remain denied, including cross-tenant cases where relevant.
- For data changes, verify transaction behavior, migration/grant requirements, and protection against loss or duplication.
- Do not bypass RLS, use privileged test roles as proof of runtime access, or broaden permissions to make a test pass.

## 6. Verify the correction

Run the regression test and the smallest relevant adjacent test set, then the required broader checks for the touched area. Verify both the reported failure and important neighboring behavior.

For a visible UI change, capture a local before/after comparison using the same synthetic role, data state, viewport and display preferences, with each capture's exact commit recorded. Check the changed screen and its keyboard/focus, accessibility, error/empty and reduced-motion states as applicable. A screenshot supplements rather than replaces behavior, authorization or axe tests. Do not retain private data in comparison artifacts.

These techniques draw on [Stably's Playwright data-isolation guidance](https://github.com/stablyai/agent-skills/tree/main/skills/playwright-test-data-isolation) and [Jstack's local UI comparison](https://github.com/stablyai/jstack). Use the existing local browser and test runners; no hosted runner, API key, plugin or new dependency is required.

Record separately:

- exact commands and checks run locally;
- results, including failures and skipped checks;
- CI checks and their actual status;
- environments or behaviors not verified.

Never describe an unrun test as passing, infer CI success from a commit or PR being created, or treat a test-only reproduction as proof of production deployment.

## 7. Close the diagnostic loop

The issue or PR should state the original symptom, reproduction status, evidence-based root cause (or unresolved unknown), scope, fix, regression coverage, verification results, and remaining risks. Link relevant logs or traces only when access-controlled and appropriately redacted.

A bug is not considered verified merely because the code change is merged. Where the failure depends on deployed configuration, external services, devices, or production-only behavior, record the required post-deployment validation separately.

## Compact bug-diagnosis record

Use this lightweight record when it helps another person reproduce or review the work:

- **Observed / expected:**
- **Environment and version:**
- **Role / tenant context (synthetic or redacted):**
- **Minimal reproduction and result:**
- **Evidence and trace IDs (sanitized):**
- **Root cause / confidence:**
- **Affected callers and adjacent risks:**
- **Regression test:**
- **Commands and verification actually run:**
- **Not reproduced / not verified / remaining risk:**

## Completion rule

A diagnosis is complete when the evidence supports the stated cause, the smallest appropriate fix has regression coverage, relevant checks have been reported honestly, and unresolved deployment or environmental verification is explicit. If no reproduction or cause is established, the work must say so rather than claiming resolution.
