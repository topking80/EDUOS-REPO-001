# Signed policy distribution: acceptance tests (FED-05)

Criteria are from `docs/architecture/federation/fed-05-policy-distribution.md`. Master Control tests start the real Master Control server on PostgreSQL (`test/integration/master-control.test.js`); the district side runs as the runtime role (`test/integration/policy-bundles.test.js`); signing and checking run without a database (`test/policy-bundle.test.js`).

| Criterion | Test |
|---|---|
| Only someone holding `policy.distribute` at the node releases; a district never does | master-control: "a state releases signed policies through a pilot district…" (superintendent gets 403); "a release can't start in the past; promotion past an unanswered pilot…" (district promote gets 403) |
| Each district gets its own bundle, with the state's locks and the district's own values | master-control: same test (MFA lock travels, state retention value, district's own quota) |
| A pilot must leave districts for the general release | master-control: same test (pilot of every district is 422) |
| Promotion needs every pilot to have accepted; an objection or no answer blocks it | master-control: same test (409 `no_response`, then `objected`, then accepted and published) |
| Override only with a written note, audited with the pilots that had not accepted | master-control: "a release can't start in the past; promotion past an unanswered pilot…" (force alone and note alone are 409; the audit entry lists the pilot and the note) |
| Releases can't start in the past | master-control: same test (400 `cannot_release_in_the_past`) |
| Only the district answers for itself; an objection needs a note | master-control: "a state releases signed policies…" (403 for the state, 400 without a note) |
| Bundles are Ed25519-signed, addressed to the district, versions only go up, each points at the previous | master-control: "bundles are signed for their district, versions only go up…"; `policy-bundle.test.js` |
| Rollback re-issues the earlier content under a higher version and can't be done twice | master-control: "bundles are signed for their district…" (409 on the second rollback; version 3 carries version 1's content) |
| Bundles are append-only and audited | master-control (UPDATE refused; audit entries); `policy-bundles.test.js` "kept as received and append-only; nothing else changes" |
| The district's EduOS refuses altered, foreign-key, other-district and older bundles; only the superintendent uploads; the same file again is the same record; a version gap is flagged | `policy-bundles.test.js` (all three tests) |

## Not covered by a test

- Releases are refused until the signing key is set (`policy_signing_not_configured`, 503). It is one guard in `src/master-control/app.js`; testing it needs a second Master Control process without the key.
- "Not applied": the district's settings staying unchanged after an upload is shown only by the append-only test, not by a before-and-after check of every setting.
