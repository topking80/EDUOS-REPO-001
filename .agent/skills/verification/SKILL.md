---
name: verification
description: Build and maintain repeatable EduOS verification routines and regression checks.
---

# Verification playbook

1. Start from the acceptance criteria and known regression history; choose the narrowest checks that prove the behavior.
2. Reuse existing scripts, test helpers, fixtures, and CI workflows. Avoid introducing a new framework for a small test.
3. For each critical invariant, define an executable check and a clear failure signal.
4. Include negative tests for denied roles, cross-school/district access, invalid input, CSRF, limiter ordering, and sensitive offline writes where relevant.
5. Keep test data synthetic; never place real student or family data in fixtures, logs, snapshots, or examples.
6. Make checks deterministic and safe to run repeatedly. Do not depend on production systems.
7. Run the checks and record exact commands, environment prerequisites, and outcomes.
8. If a check is too expensive or requires unavailable infrastructure, document it as not run; do not imply coverage.

Prefer persistent regression tests over manual assurances. Verification routines must evolve when a confirmed regression exposes a gap.
