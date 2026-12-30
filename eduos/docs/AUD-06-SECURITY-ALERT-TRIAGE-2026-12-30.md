# AUD-06 security alert triage — 30 December 2026

Static review of the three reported high-severity CodeQL alerts on `4234a2bf7`. Paths are relative to `eduos/`. No alerts were dismissed.

| Alert | Classification and evidence | Corrective slice and owner action |
| --- | --- | --- |
| #269 DOM XSS | **False positive for the four reported inputs.** In `public/legacy-app.js:312`, the form saves the profile and refreshes the summary and blueprint. Storage round-trips through lines 43, 34 and 274. Before the HTML sink at 1707, line 281 escapes the quoted name attribute, including both quotes and HTML delimiters (45). Lines 282, 286 and 288 compare state, grade and device mix to fixed options and emit only `selected` or an empty string. Lines 296 and 309 escape all four displayed values. | Keep the renderer unchanged. Security owner should review the separate storage case below before deciding disposition. |
| #259 sensitive logging | **False positive for credential contents.** In `edge-platform/eduos/scripts/eduos-edge-config.py:150–151,184`, the only caller supplies the path from `EDUOS_EDGE_SECRETS` or the default `secrets/edge-credentials.env`. The warning prints that path at 109 before reading any values at 110. A secret would appear only if included in the path itself. | Keep the warning. Operators should keep credentials out of filenames and directories. Security owner decides dismissal. |
| #16 certificate validation | **Real, dev-only.** At `dev/seed-large.mjs:19` the URL prefix check disabled validation process-wide, including for the sign-in request to another origin at 41. Line 15 refuses production. | Removed the override and documented startup trust via `make trust-ca` and `NODE_EXTRA_CA_CERTS`, following `scripts/smoke.sh:22`. Maintainer should verify local seeding and confirm closure on rescan. |

## Planner cross-check

Blueprint, infrastructure, cost and budget downloads serialize JSON (`public/legacy-app.js:315,392–394,449`). The HTML proposal escapes name and state at 450 before title and body insertion (450,465). The same protections appear in the four `demo/` copies listed in `test/legacy-xss-numeric-fields.test.js:8–13`. Form through blueprint and proposal start lines are respectively 260–288 and 391 (phase25), 268–296 and 399 (31.1), 362–390 and 493 (32.0.14), and 387–415 and 518 (32.0.15).

**Separate owner review.** Lines 284–285 interpolate school and student counts directly into quoted attributes in all five versions. Line 312 converts those inputs to numbers, but line 274 accepts strings from modified local storage. A stored quote could terminate an attribute. No path from the four reported inputs to these counts was found. The existing test checks formatted counts and a copied escape helper, missing these attributes. With owner approval, wrap both attribute values in `esc()` across all five files and test quoted stored values against the actual templates.

The [INF-13 security test plan](INF-13-SECURITY-TEST-PLAN.md) tracks the two pending dismissal decisions and the separate planner issue.
