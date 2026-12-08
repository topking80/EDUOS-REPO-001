# Delegated authority and policy inheritance: acceptance tests (FED-02)

Criteria are from `docs/architecture/federation/fed-02-delegated-authority.md` (at the repository root). The engine tests are in `test/federation-authority.test.js`; the engine in use is exercised through Master Control in `test/integration/master-control.test.js` (see `docs/FED-03-ACCEPTANCE.md`).

| Criterion | Test |
|---|---|
| The seed is a valid model that conforms to the schema, and seeds no real people or districts | "the seed is a valid model and conforms to the schema; nothing about real people or districts is seeded" |
| The hierarchy is platform, state authority, district, school; athletics associations aren't nodes | "the education hierarchy is platform, state authority, district, school; associations aren't nodes" |
| Rule 1: identifiable student data is held only at a district or school and never reaches past the tenant | "the catalog keeps student records in the district: identifiable, held only at district/school, never reaching past the tenant" |
| Rule 1: no platform or state role reaches student records; a district reaches only its own | "no platform or state role reaches identifiable student records; districts reach only their own" |
| Rule 2: a state sees aggregates but can't administer a district unless the district delegates it | "state oversight sees aggregates and health below it but can't administer a district unless the district delegates it" |
| Rule 2: tenant role assignment and student data can't be delegated out of the district | "student data and tenant role assignment can't be delegated out of the district; delegations never enlarge authority" |
| Rule 3: a delegation can't carry more than the delegator holds; a delegation needs an end date | same test (`the delegator doesn't hold school.operations.manage over d1`; `a delegation needs an end date`) |
| Rule 3: redelegation needs `may_redelegate`, and the chain is traced to its assignment | "revoking a link stops everything delegated through it from that date, without rewriting earlier dates" (`dl-c2` may not redelegate; the basis chain is `dl-c2`, `dl-c1`) |
| Rule 4: revoking a link stops everything delegated through it from that date; an earlier date keeps its earlier answer | same test (allowed on 19 December, denied from 20 December) |
| Rule 4: `proposed` records never count; effective dates, suspended assignments and closed nodes deny | "effective dates, suspended assignments and closed nodes deny" |
| Rule 5: a request's purpose must match the delegation's purpose | "state oversight sees aggregates and health below it…" (`purpose_mismatch`) |
| Rule 6: deny by default with a reason: `unknown_capability`, `unknown_node` | "effective dates, suspended assignments and closed nodes deny" |
| Rule 6: `no_principal` and `invalid_date` | "a request with no principal or a bad date is denied with its reason…" (added with this document) |
| Policies inherit: a state lock holds, restrict-only can't be loosened, the district keeps its own reserved policy, versions supersede, an earlier date sees what was in force then | "policies inherit down the hierarchy: locks hold, restrict-only can't be loosened, district-reserved stays with the district" |
| A boolean restrict-only setting can be turned off below but not turned back on | "a request with no principal or a bad date is denied…" (a school can't re-enable photo uploads its district turned off; added with this document) |
| Nobody above the district sets a district-reserved policy; a setting needs `policy.set` at that node; a value must fit its policy | "nobody above the district sets district-reserved policy, and settings need policy.set at that node" (`not_settable_here`, `value doesn't fit the policy`) |
| The engine is what Master Control decides with, and every decision is audited | `docs/FED-03-ACCEPTANCE.md` (the Master Control integration tests) |

## Not covered by a test

- Integer policies that tighten downward (`stricter: "lower"`): the catalog has no such policy, so only `higher` and the boolean directions are tested.
- Each deny reason is not asserted separately: `student_data_outside_tenant_or_role` and `node_inactive` appear only inside the broader cases above.
- Mapping the app's existing district roles (superintendent, principal, vice principal, IT admin and others) onto these roles: not built, so EduOS keeps its current in-district authority and Master Control's assignments do not yet drive it.
- Whether the seed's policy definitions match any state's law: they are product examples, not legal requirements.
