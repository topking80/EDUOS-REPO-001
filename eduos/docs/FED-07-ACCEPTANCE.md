# Jurisdiction rules: acceptance tests (FED-07)

Criteria are from `docs/architecture/federation/fed-07-jurisdiction-rules.md` (at the repository root). Unit tests are in `test/jurisdiction-rules.test.js`; the district's EduOS runs against real PostgreSQL in `test/integration/jurisdiction-rules.test.js`; the Master Control side is the FED-07 case in `test/integration/master-control.test.js`.

| Criterion | Test |
|---|---|
| With no bundle in effect, every rule is at its default (no restriction) | integration "with no bundle in effect, every rule is at its default" |
| A value EduOS doesn't understand counts as the strictest reading | unit "rules default to the catalog and fall back to the strictest reading of a value EduOS doesn't understand" |
| Only the superintendent and IT administrator read the district's rules | integration "with no bundle in effect…" (a principal gets 403) |
| A bundle that starts in the future changes nothing until then | integration "retention minimums keep records longer than the server's setting; a future bundle isn't in effect yet" |
| A district keeps records longer than a state minimum, never shorter; a hold on above stays on below | unit "the highest retention minimum wins, and a legal hold on above stays on below" (added with this document) |
| A residency scope can be narrowed below, never widened; the state's value wins | unit "a restrict-only enum can only be narrowed below; the catalog validates"; Master Control "a district's consent and residency rules bind its exchange agreements" (`looser_than_inherited`) |
| Retention minimums only ever raise the configured days (years × 366) | unit "retention minimums only ever raise the configured days"; integration "retention minimums keep records longer…" (a 400-day-old audit row is kept, an 800-day-old one purged) |
| A legal hold stops the retention job from deleting district records | integration "a legal hold stops the retention job and record deletion; consent and residency bind exchange reports" (`legal_hold: true`; nothing purged) |
| Under a hold a superintendent can't delete a student's records; a hold on one student's history blocks that student's deletion | same test (409 `legal_hold`); integration "a student's history hold blocks deleting that student's records" |
| Where consent is required, an agreement can't be approved, issue terms, or build a report without a consent reference; the reference is kept on the agreement and its terms | Master Control "a district's consent and residency rules bind its exchange agreements" (422; `consent_reference_required`; the terms carry the reference); integration "a legal hold stops the retention job…" (`consent_reference_required` on a report) |
| With `in_state`, a recipient outside the state is refused when the agreement is proposed and when a report is built | Master Control (422 `residency`); integration (`recipient_outside_residency`) |
| Residency status compares the declared hosting location with the rule | unit "residency: declared hosting against the scope, and which recipients are allowed"; integration "retention minimums keep records longer…" (declared `US-VA` against `in_state` is `not_met`) |

## Not covered by a test

- That Master Control re-checks residency on delivery and when terms are issued (the tests cover proposal, approval's consent rule and report building).
- That a mixed set of the three other minimum-years rules (`closed_cases`, `safety`) each raises its own retention setting (the unit test covers audit, and safety as "not raised").
- That the retention job still clears technical leftovers (offline replay receipts, old device health reports) while a hold is on.
- That the Data links card shows the three residency messages.
- Moving data when a residency rule changes, per-record-class holds and legal review of a configured rule are not built (the document says so).
