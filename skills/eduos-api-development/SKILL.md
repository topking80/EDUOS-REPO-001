---
name: eduos-api-development
description: Design and implement EDUOS backend APIs with consistent authorization, validation, tenant scoping, and tests.
---

# EDUOS API development

1. Read `AGENTS.md`, API conventions, and applicable requirements before implementation.
2. Reuse existing route, service, validation, error, and database patterns.
3. Enforce authentication, role authorization, and tenant/school scope on the server for every operation.
4. Validate and normalize inputs; use parameterized database access and preserve forced RLS.
5. Apply data minimization, consent, retention, audit, and safe error/logging rules to sensitive data.
6. Define stable request/response behavior and handle pagination, idempotency, and failure cases where relevant.
7. Add regression tests for success, invalid input, unauthorized access, cross-tenant access, and relevant edge cases using synthetic fixtures.
