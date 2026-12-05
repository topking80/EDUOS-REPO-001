# GRAPH-03 / GRAPH-04 — API, Data, and RLS Traceability Findings

**Review date:** 2026-12-05  
**Review baseline:** `main` as inspected for this report  
**Status:** Initial manually verified traceability sample; not a complete repository graph, penetration test, or RLS certification  
**Related prerequisites:** GRAPH-01/02 and the sanitized snapshot/evidence controls remain separate gates.

## Executive summary

This review traces representative SafetyOS, family pick-up, and reunification flows from Express routes through SQL tables, migrations, RLS policies, runtime grants, and existing tests. It establishes a repeatable review format and records concrete relationships. It does **not** claim exhaustive coverage of every API route, query, table, function, policy, or test.

The key architectural pattern is layered authorization:

1. Express routes apply session, CSRF, and role/permission checks.
2. `withTenantTransaction(req.actor, ...)` establishes the request's tenant context for database work.
3. SQL predicates and SECURITY DEFINER functions encode domain-specific relationships (for example, active parent links, custody restrictions, and school staff scope).
4. PostgreSQL RLS applies tenant isolation and restrictive per-operation policies.
5. `runtime_grants.template.sql` is the runtime role's privilege source; migrations do not grant directly to `eduos_app` after the clean-migration boundary.
6. Integration tests inspect forced RLS, student-level read narrowing, and Chief-of-Staff exclusions.

A graph is useful for impact analysis, but it cannot prove that a route is safe or that RLS is correct. Runtime-role tests and review of the actual SQL remain authoritative.

## Traceability samples

### GRAPH-03 — route/service/table/migration/test relationships

| Flow | API route and service behavior | Data objects | Migration / database logic | Test evidence |
|---|---|---|---|---|
| Family pick-up view | `GET /api/pickup/family` in `src/pickup-routes.js`; obtains active parent/guardian-linked children, excludes custody-blocked children, ensures guardian row, reads adults, passes, early dismissals, and released-event history | `students`, `schools`, `student_user_links`, `pickup_adults`, `pickup_tags`, `pickup_early_dismissals`, `pickup_events`, audit events | `db/013_safetyos_pickup.sql` creates pick-up tables and base RLS; `db/200_pickup_family_guards.sql` defines `eduos_pickup_family` and hardens family access | `test/integration/rls-coverage.test.js`; targeted pick-up route and migration tests should be linked in the expanded inventory |
| Daily pick-up accountability | `GET /api/pickup/accountability`; validates school against district, restricts principals to their own school, returns aggregate counts and bounded event rows, and audits the read | `schools`, `pickup_events`, `students`, `pickup_adults`, `users`, audit events | `db/013_safetyos_pickup.sql` creates `pickup_events` and school-scoped policies; runtime table grants are in `db/runtime_grants.template.sql` | RLS coverage integration test; route-level accountability test association remains to be exhaustively enumerated |
| Safety incident status/start | `GET /api/safety/status` and `POST /api/safety/incidents` in `src/safety-routes.js`; session + permission checks, actor-role scoping, tenant transaction, explicit school/district validation, incident state checks, event and audit writes | `safety_incidents`, `safety_events`, `schools`, `students`, `student_user_links`, `pickup_events`, weather alert objects | `db/013_safetyos_pickup.sql` creates core incident tables and RLS; `db/120_safety_vice_principals.sql` refines incident/event scopes; later safety migrations extend capabilities | RLS coverage integration test plus route-specific safety tests; exact test-to-route links need completion in the full graph |
| Reunification event and learner records | `src/reunification-handoff-routes.js`; `/api/reunification/events` and child routes use session, CSRF for writes, role allowlists, validation, tenant transactions, audit, and database error-to-HTTP mapping | `reunification_events`, `reunification_records`, `students`, `safety_incidents`, `pickup_adults`, `transport_runs`, `transport_handoffs`, `users` | `db/221_reunification_handoff.sql` defines the three core tables, composite tenant/school/student foreign keys, transition triggers, ENABLE + FORCE RLS, tenant isolation, and restrictive policies | RLS coverage integration test; the new table policies are structurally checked, while state-transition behavior is additionally enforced by SQL triggers; dedicated route/trigger tests require explicit mapping |

### GRAPH-04 — authorization and RLS dependency findings

#### Family pick-up dependency chain

```text
GET /api/pickup/family
  -> requireSession + requirePermission("pickup", "request")
  -> withTenantTransaction(actor)
  -> student_user_links (active parent/guardian link)
  -> eduos_custody_blocked(student, user)
  -> eduos_pickup_ensure_guardian(student)
  -> pickup_adults / pickup_tags / pickup_early_dismissals / pickup_events
  -> RLS policies from db/013 and family guard refinements in db/200
```

- The route includes explicit active-link and custody predicates rather than relying on RLS alone.
- `eduos_pickup_family(uuid)` is a SECURITY DEFINER helper that requires parent role, linked student, and no custody block.
- The migration revokes PUBLIC execution on the helper functions. Confirm the corresponding exact runtime EXECUTE grant in the current grants template whenever this chain changes.
- Risk to watch: a future route that reads pick-up tables directly but omits the family helper or tenant transaction could have a different effective authorization path. Route-level query review remains necessary.

#### Safety incident dependency chain

```text
POST /api/safety/incidents
  -> session + CSRF + safety.initiate permission
  -> canInitiate(actor) and role-derived school selection
  -> withTenantTransaction(actor)
  -> district/school existence check + active incident conflict check
  -> INSERT safety_incidents
  -> safety_events + audit event
  -> db/013 base RLS + db/120 role refinements + later policy migrations
```

- The API checks that a superintendent-selected school belongs to the actor's district before insert.
- The database policy independently scopes incident reads and writes by school/role; the migration history includes later policy refinement, so reviewing only the original table-creation migration is insufficient.
- The status endpoint deliberately mirrors role/parent-child scope in its SQL predicate while RLS remains an additional boundary.

#### Reunification dependency chain

```text
/api/reunification/events (+ child routes)
/api/safety/incidents/:id/reunification-manifest
  -> session / CSRF / role checks
  -> withTenantTransaction(actor)
  -> reunification_events
  -> reunification_records
  -> student + event + district/school composite foreign keys
  -> transition triggers and SECURITY DEFINER eligibility helpers
  -> tenant_isolation + restrictive operation-specific RLS
```

- The schema binds records to the same district, school, event, and student through composite foreign keys.
- Record insertion is limited to staff scope, the current actor as recorder, initial `accounted` state, an active event, and a non-deleted student in the same school/district.
- Verification and release require explicit identity-check evidence and an eligible pick-up adult. Trigger logic adds transition invariants beyond the RLS policy.
- Family reads are limited through `eduos_pickup_family(student_id)`; staff reads use the reunification staff helper.
- The map must keep trigger logic and SECURITY DEFINER helpers as first-class graph nodes; table-policy edges alone understate the authorization design.

## Cross-cutting controls observed

- `test/integration/rls-coverage.test.js` inspects runtime-readable student tables, requires RLS enabled and forced, checks per-student read narrowing or a documented exception, and checks the restrictive `no_chief_of_staff` policy.
- `test/migration-grants.test.js` asserts that post-boundary migrations do not grant directly to the runtime role and that the grants template revokes existing table, sequence, and function privileges before granting the required set.
- `db/runtime_grants.template.sql` starts from a least-privilege baseline and grants table/function access explicitly.
- `AGENTS.md` documents the repository convention: new tables require ENABLE + FORCE RLS, tenant isolation, and the Chief-of-Staff closure helper where applicable.

## Findings and follow-up

| ID | Finding | Impact | Required follow-up |
|---|---|---|---|
| G34-01 | Route-level authorization, SQL predicates, RLS, grants, and tests are distributed across separate files and migration history | Manual review can miss a dependency or a later policy replacement | Build an automated inventory of route registrations, SQL object references, migration DDL/policies, grants, and test references; retain source locations for every edge |
| G34-02 | RLS policy history is cumulative and sometimes replaced by later migrations (for example, safety policy refinements) | A graph based only on the table's first migration can report stale authorization | Resolve final policy state in migration order and preserve policy provenance/history |
| G34-03 | SECURITY DEFINER functions and triggers carry material authorization/state-transition logic | Table-only graph omits critical enforcement edges | Include function callers, EXECUTE grants, function body dependencies, trigger bindings, and PUBLIC revocations |
| G34-04 | Some API queries intentionally duplicate authorization predicates that RLS also enforces | Duplication is defense-in-depth but can drift | Flag predicate/RLS mismatches for human review; do not automatically simplify either layer |
| G34-05 | Existing RLS coverage is strong at database inventory level but is not a complete API-to-test traceability graph | A table passing the RLS suite does not prove every route uses the intended transaction and role checks | Map each sensitive route to route tests and runtime-role integration cases; identify untested route/table pairs |
| G34-06 | The current snapshot builder is a fail-closed staging tool, not a source graph generator | No exhaustive machine-generated GRAPH-03/04 graph or findings corpus has been certified | Keep the graph-generation/adoption gate separate; do not install or run Graphify until GRAPH-01/02 execution approvals are satisfied |

## Coverage limits

This pass manually verified the representative flows above. It did not enumerate every Express route, imported service, SQL query, view, table, migration replacement, policy, SECURITY DEFINER function, trigger, grant, or test. It did not execute the application, connect to a live database, inspect production state, run Graphify, or certify RLS behavior. No claim of complete graph coverage is made.

## Reproduction and next validation

1. Keep source-only extraction on the approved, sanitized snapshot described in `GRAPH-03-SNAPSHOT-BUILDER-2026-11-29.md`; do not widen the allowlist without a new review.
2. Extend the traceability inventory in deterministic passes: route registration → imported service → SQL object references → final migration state → grants/functions/triggers → unit/integration/E2E tests.
3. Validate representative edges against source locations and runtime-role tests. Every edge should carry its evidence path and line range; unresolved edges should be labelled unknown, not inferred.
4. Record false positives, false negatives, and untraced sensitive routes/tables. Require independent review before using the graph for change-impact or security decisions.
5. Treat GRAPH-04 as a review aid only. The graph never substitutes for forced-RLS checks, runtime-role integration tests, migration review, or authorization review.

## Source references inspected

- `eduos/src/pickup-routes.js` — `GET /api/pickup/family`, `GET /api/pickup/accountability`, queue and release workflows.
- `eduos/src/safety-routes.js` — safety status and incident start/confirmation flows.
- `eduos/src/reunification-handoff-routes.js` — reunification event and record APIs.
- `eduos/db/013_safetyos_pickup.sql` — core SafetyOS/pick-up tables and base RLS.
- `eduos/db/120_safety_vice_principals.sql` — safety policy refinement.
- `eduos/db/200_pickup_family_guards.sql` — family authorization helper and restrictive policies.
- `eduos/db/221_reunification_handoff.sql` — reunification/transport handoff schema, triggers, and RLS.
- `eduos/db/runtime_grants.template.sql` — runtime table and function privileges.
- `eduos/test/integration/rls-coverage.test.js` — forced-RLS and student-read-scope coverage.
- `eduos/test/migration-grants.test.js` — grants-source enforcement.
- `AGENTS.md` — repository security conventions.
