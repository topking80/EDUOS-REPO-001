# Interoperability gateway: acceptance tests (FED-06)

Criteria are from `docs/architecture/federation/fed-06-exchange-gateway.md`: only de-identified, thresholded aggregates pass. Master Control tests start the real server on PostgreSQL (`test/integration/master-control.test.js`); the district report builder runs as the runtime role (`test/integration/exchange.test.js`); minimizing, signing and checking run without a database (`test/exchange.test.js`).

| Criterion | Test |
|---|---|
| Only a district produces; the platform operator can't ask for a district's data | master-control: "an aggregate exchange needs both sides' approval…" (producer at the state is 422; the operator is 403) |
| Minimum cell size is never below 5; fields outside the dataset are refused (no student field can be agreed) | same test (`at least 5`; `fields outside`) |
| Both sides approve; the district supplies its EduOS key; active only after both | same test (422 without a key; `active` after the recipient approves) |
| Counts below the minimum are hidden, and the next-smallest too when one alone would show | `exchange.test.js` "minimizing keeps only agreed fields and hides small cells…"; `integration/exchange.test.js` "builds a signed report with only school-level counts, small cells hidden" |
| A report uses exactly the agreement's fields, purpose and minimum | `integration/exchange.test.js` "uses exactly the agreement's fields, purpose and minimum, never all of them"; master-control "signed terms carry exactly the agreed fields…" (`wrong_fields`) |
| Terms are signed by Master Control, usable only by the producing district inside the dates | `exchange.test.js` "agreement terms are signed…"; `integration/exchange.test.js` "refuses terms that are unsigned, altered, someone else's, or outside their dates"; master-control "signed terms…" (recipient and vice principal get 403; no terms before both approve) |
| Only the superintendent builds a report; small minimums and unknown fields are refused; each report is audited | `integration/exchange.test.js` "refuses small minimums, unknown fields and anyone but the superintendent; audits each report" |
| Delivery checks: unminimized data refused (`not_minimized`); a report is a one-day snapshot (`not_a_snapshot`); only the district's sharer delivers | master-control "an aggregate exchange needs both sides' approval…" |
| The same file twice is refused; a correction for the same period is a new version | same test (`already_delivered`; version 2) |
| A report can't be dated in the future | master-control "an agreement past its end date takes no deliveries…" (`dated_in_the_future`) |
| Before the start date nothing is delivered, read or issued | master-control "an agreement that hasn't started can't take deliveries, be read, or issue terms" |
| After the end date nothing is delivered or issued | master-control "an agreement past its end date…" (`agreement_expired` on delivery and terms) |
| Only the two parties read deliveries, while in force; the platform operator and other district roles can't; every read is audited; revoking stops reads and deliveries; deliveries are append-only | master-control "only the parties read deliveries, while the agreement is in force; every read is audited; revoking stops it" |

## Not covered by a test

- One person can't approve both sides of an agreement (`src/master-control/app.js`, the `other` check in the approve route). Testing it needs a principal who holds the district and the recipient capabilities at once.
- Each `wrong_*` refusal other than `wrong_fields` (producer, dataset, purpose, minimum), and `bad_signature`; the signature check itself is covered by `exchange.test.js` "anything not agreed, not minimized, altered or from another key is refused".
- The recipient reading a delivery after the end date (only the not-started case is tested for reads).
