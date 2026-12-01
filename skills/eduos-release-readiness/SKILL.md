---
name: eduos-release-readiness
description: Assess EDUOS release and deployment readiness across quality, security, operations, and rollback planning.
---

# EDUOS release readiness

1. Read release policy, roadmap, and current deployment procedures; identify the exact target version and environment.
2. Verify the release commit, PR inclusion, required checks, migration compatibility, and artifact provenance.
3. Review security/privacy controls, configuration and secret requirements, observability, backup/restore, and operational ownership.
4. Require a documented rollout sequence, health criteria, rollback trigger, and rollback procedure.
5. Distinguish verified evidence from assumptions and outstanding work.
6. Do not deploy, promote, alter production configuration, or approve privileged actions without explicit human authorization.
7. Produce a concise go/no-go assessment with blockers, evidence, owners, and follow-up actions.
