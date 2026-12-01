---
name: eduos-security-review
description: Review EDUOS changes for child privacy, authorization, tenant isolation, data minimization, and secure handling.
---

# EDUOS security review

1. Treat all student and family information as highly sensitive. Use synthetic data only.
2. Verify authentication and server-side authorization at every trust boundary; never rely on client-side hiding.
3. Verify school/district tenant scoping and forced row-level security for every relevant query and mutation.
4. Check consent, purpose limitation, retention/deletion, audit logging, input validation, output encoding, CSRF, and secrets handling as applicable.
5. Ensure logs, analytics, errors, fixtures, and prompts do not expose personal or sensitive records.
6. Follow `AGENTS.md` for the governing capability policy: facial recognition, real-time tracking of named minors, student GPS tracking, off-duty or background GPS tracking of bus drivers, behavioral threat-scoring, and individual predictive profiling of minors are prohibited. Active-run bus-level GPS from the driver's mobile device may support route progress and driver-configurable preset arrival forecasts, stored per bus and never per student.
7. Do not weaken an existing control to make a test pass. Add regression tests for identified risks and report unresolved risks explicitly.
