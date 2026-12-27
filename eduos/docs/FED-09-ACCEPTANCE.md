# Service catalog, entitlements and cost allocation (FED-09)

Slice 1 adds a Master Control API and migration `db/master-control/008_service_catalog.sql`. Slice 2 adds the console screen: a "Services and cost allocation" card on the platform node for operators who hold `platform.config.manage`. The records contain service and district identifiers, operator identifiers, accounting cents and optional district-level student counts.

| Criterion | Test |
|---|---|
| Only platform operators can read or write. Writes require CSRF and the limiter keys on the signed-in operator. | `test/service-catalog.test.js` and the FED-09 authorization and limiter cases in `test/integration/master-control.test.js`. |
| Retirement preserves the service and blocks new entitlements. Entitlements must name a district and cannot overlap for the same district and service. Revocation preserves past coverage. | FED-09 lifecycle cases in the Master Control suite, including runtime-role SQL. |
| Only closed periods and positive integer USD cents are accepted. Student weights must cover exactly the entitled districts and include at least one positive weight. | FED-09 allocation cases in the Master Control suite and input validation in `test/service-catalog.test.js`. |
| The database snapshots overlapping districts, breaks rounding ties by district ID, and verifies the line sum. | FED-09 equal and weighted allocations in the Master Control suite, including bigint cents. |
| A different platform operator approves a draft. Voiding preserves the allocation, its lines and any approval. Approval cannot be edited and a void is terminal. | FED-09 approval, void and runtime-role SQL cases in the Master Control suite. |
| The console shows the screen only to platform operators and never offers an operator approval of an allocation they recorded. | `test/master-control-console.test.js`. |
| Audit records include identifiers and decision codes. | FED-09 audit assertions in the Master Control suite. |

## API conventions

All paths are under `/mc/api`. Writes use the session's CSRF token. The API allows 60 requests per minute per operator across these routes, subject to the existing IP ceiling.

| Method and path | JSON input |
|---|---|
| POST `/service-catalog` | `key`, `name`, `description`, `billingUnit` (`flat` or `per_student`) |
| POST `/service-catalog/:key/retire` | `reason` |
| POST `/districts/:districtId/service-entitlements` | `serviceKey`, `effectiveFrom`, optional `effectiveTo` |
| GET `/districts/:districtId/service-entitlements` | Lists the district's entitlement history |
| POST `/service-entitlements/:id/revoke` | `reason` |
| POST `/cost-allocations` | `serviceKey`, `periodStart`, `periodEnd`, `totalCents`, `basis` (`equal` or `per_student`), optional `currency` (USD), and `studentCounts` for `per_student` |
| POST `/cost-allocations/:id/approve` | Empty body or empty object |
| POST `/cost-allocations/:id/void` | `reason` |
| GET `/cost-allocations/:id` | Allocation with its district lines |
| GET `/cost-allocations` | Up to 200 allocations in descending ID order. Pass the last ID as `before` to continue. |

Dates are inclusive UTC calendar dates. Revocation ends coverage before the UTC revocation date, preserves any earlier scheduled end, and gives a future grant an empty period. Retirement blocks new grants and preserves existing periods for accounting. Allocations use the entitlement snapshot at recording time. Each district gets one line even when multiple entitlements overlap the allocation period. One draft or approved allocation can exist per service and exact date range. Voiding permits a replacement and retains the original.

`studentCounts` maps district node IDs to aggregate counts. Use a JSON safe integer or a decimal string for counts and cents. Bigint fields in responses use decimal strings. The basis is chosen per allocation independently of the catalog billing unit. The database validates operator scope using the transaction-local principal supplied by the Master Control server, together with the operator's active platform role and identity provider.
