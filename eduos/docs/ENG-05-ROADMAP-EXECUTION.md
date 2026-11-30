# ENG-05 — Dependency-aware roadmap execution

Use this standard when a roadmap item requires multiple pull requests, teams, applications, services, or staged releases. Its purpose is to make the order of work explicit, expose blockers early, and keep every change independently reviewable.

ENG-05 does not authorize broad refactoring, parallel changes to shared files, or merging around required checks. ENG-01 through ENG-03 remain authoritative for implementation, audits, and reviews. Use the ENG-04 requirements brief when it is present and applicable.

## 1. Define the outcome and boundary

For each initiative, record:
- **Outcome:** the user-visible or operational capability that will exist when complete.
- **Scope:** the applications, services, roles, data stores, integrations, and environments affected.
- **Non-goals:** adjacent work deliberately excluded.
- **Completion evidence:** observable behavior, tests, operational evidence, and release state required to call the initiative complete.
- **Owner:** the person accountable for resolving cross-workstream decisions and accepting the integrated result.

Do not define completion as a number of merged PRs. Define it as a working, verified capability.

## 2. Decompose into vertical slices

Break the initiative into the smallest independently reviewable slices that deliver useful, testable progress.

Each slice must state:
- one outcome and one roadmap item;
- its owning branch and intended target (main);
- the exact files, services, clients, and roles likely affected;
- acceptance criteria and verification evidence;
- migration, grant, configuration, data-backfill, and rollout implications;
- dependencies and the condition that makes each dependency satisfied;
- rollback or containment plan when the change can affect live data or availability.

Prefer end-to-end vertical slices over layers of unfinished infrastructure. Keep one roadmap item per PR.

## 3. Build the dependency graph

For every pair of slices, classify the relationship:
- **Blocks:** the downstream slice cannot safely start or merge until the prerequisite is complete.
- **Enables:** the upstream slice makes downstream work possible but does not require immediate follow-up.
- **Independent:** work can proceed separately without shared mutable files, incompatible assumptions, or ordering constraints.

Record the reason for each dependency. A dependency is not satisfied merely because a PR exists; state whether it requires review, merge, migration, deployment, configuration, or measured evidence.

Use a simple ordered list for a short sequence. Use a dependency graph for initiatives with parallel workstreams or multiple integration points. Avoid adding a planning tool or dependency merely to represent a small task.

## 4. Plan safe parallel work

Parallelize only slices with clear boundaries.

Before parallel work starts:
- assign separate branches from the current main;
- identify shared files, API contracts, schemas, generated artifacts, and ownership boundaries;
- agree on interface contracts and compatibility expectations;
- designate one integration owner;
- define how conflicts and changed assumptions will be reconciled.

Do not have parallel workstreams independently edit the same migration sequence, authorization policy, shared route, or contract without an agreed owner and integration plan. Do not merge dependent work out of order.

## 5. Establish integration gates

A slice is ready to integrate only when:
- its acceptance criteria are met;
- required unit, integration, E2E, client, and security checks pass or documented exceptions are approved;
- authorization and negative tests prove the intended boundaries;
- migrations and runtime grants are consistent;
- affected callers and clients are accounted for;
- documentation, operations, and rollback requirements are addressed;
- the PR is based on and targets main, with current required checks.

After merging a prerequisite, re-evaluate dependent branches against the new main. Rebase is not permitted by the repository working rules; create a fresh branch or use the repository-approved merge workflow.

## 6. Track status honestly

Use these states consistently:
- **Planned:** scope and expected outcome identified.
- **Ready:** dependencies and acceptance criteria are clear.
- **In progress:** implementation is underway.
- **Blocked:** a named dependency or decision prevents progress.
- **In review:** PR is open and awaiting review or checks.
- **Merged:** code is on main; this is not automatically complete.
- **Verified:** required post-merge tests, migrations, deployment, or operational evidence are confirmed.
- **Complete:** the intended capability is verified in its target environment and all required follow-up is closed.

For every blocked item, record the blocker, its owner, and the event that will unblock it. Do not mark work complete based only on a merged PR or green unit tests.

## 7. Release and operational sequencing

Where an initiative affects production:
- distinguish code merge from migration, configuration, deployment, client release, and enablement;
- identify backward-compatible transition steps and supported version combinations;
- stage risky changes behind approved controls where appropriate;
- specify monitoring, rollback, and data-recovery expectations;
- require explicit human authorization for consequential actions;
- record evidence from the target environment before declaring the capability operational.

Never infer production readiness from CI success alone. Hardware, external providers, mobile signing, backups, restore drills, and pilot acceptance require their own evidence when applicable.

## 8. Initiative plan template

Copy this compact template into the roadmap issue or initiative document:

```text
Initiative:
Outcome:
Owner:
Scope:
Non-goals:
Completion evidence:

Slices:
1. [Roadmap ID] Outcome — branch/PR — acceptance evidence
2. [Roadmap ID] Outcome — branch/PR — acceptance evidence

Dependencies:
- A blocks B because …
- C is independent of A because …

Shared contracts / integration owner:
Migration and rollout order:
Security and governance gates:
Rollback / containment:
Current blockers and owners:
Target-environment verification:
```

## 9. Completion rule

An initiative is complete only when every required slice is merged, all dependencies and migrations are resolved, the integrated workflow passes its acceptance criteria, and target-environment evidence is recorded. List deferred items explicitly; do not hide them inside a complete status.

**Rule:** plan dependencies before parallelizing, integrate in dependency order, and measure completion by verified capability—not PR count.