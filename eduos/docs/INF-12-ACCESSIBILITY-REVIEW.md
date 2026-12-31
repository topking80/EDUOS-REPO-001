# INF-12 automated accessibility findings

The build coordinator ran an automated web smoke test. Independent review and certification remain outstanding.

## Scope and method

The [accessibility checks](ACCESSIBILITY.md) use headless Chrome and a mock API to exercise role tabs and selected opened states. They include axe-core WCAG 2.0–2.2 A/AA rules at desktop width and 390 px, focus visibility and obstruction, reflow at 320 CSS px and bottom-tab reachability. The separate full-stack axe scan was outside this run.

The coordinator ran this on `main` at `c2dd96ac` on 30 December 2026 around 04:45 EST with Chrome 157 and axe-core 4.14.0.

```sh
cd eduos && EDUOS_AXE_PATH=/home/box/tools/pw/node_modules/axe-core/axe.min.js EDUOS_REQUIRE_BROWSER=1 EDUOS_REQUIRE_AXE=1 node --test test/browser/app-smoke.test.js
```

Of 51 tests, 50 passed and 1 failed. “web app boots and every role's tabs render” reported “accessibility violations (WCAG 2.2 A/AA, axe-core)”. Local log: `/workspace/pr-status/gb16-axe-local.log`.

## Roles covered

The task says “15 role apps”. The smoke test reads `ROLE_TABS` in [app.js](../public/app/app.js#L204), which lists **19 roles** at this commit.

`volunteer`, `pupil`, `teacher`, `parent`, `librarian`, `vice_principal`, `counselor`, `nurse`, `maintenance`, `lunch_staff`, `school_secretary`, `principal`, `superintendent`, `driver`, `sro`, `coach`, `athletic_trainer`, `chief_of_staff`, `it_admin`.

## Findings

| Screens | Control and source | Rule | Severity | Status |
| --- | --- | --- | --- | --- |
| `superintendent` and `it_admin` on `#/integrations` and related opened states, desktop and 390 px, light theme | All 30 findings concerned the “Automatic import” `<summary>` (off, on, paused or waiting for approval) at [app.js:14098](../public/app/app.js#L14098) | `target-size` (WCAG 2.2, 2.5.8) | serious | reproduced locally, scan passed in CI; target size fixed, see below |

The smoke test selects axe rules by WCAG tags, including `wcag22aa`, which covers `target-size`. It scans the superintendent integrations preview and role `#/integrations` screens, including at 390 px. In CI run `52724455270` for PR #1336, the `unit` job set `EDUOS_REQUIRE_AXE=1` and installed axe-core 4.14.1. “web app boots and every role's tabs render” passed, including the axe scan.

A local rerun at about 05:35 EST on 30 December 2026 at `c2dd96ac` with Google Chrome 157 and axe-core 4.14.0 reproduced all 30 serious `target-size` findings. The difference between local and CI results remains unexplained. The CI pass does not disprove the local finding.

## Follow-up: summary target size

A smoke-test check added for this finding measured the “Automatic import” summary at 23.1875 px in all four of its states, on the GitHub runner ([unit job 163767329898](https://github.com/topking80/EDUOS-REPO-001/actions/runs/52898509021/job/163767329898), commit `24aef48`). That is under [DESIGN.md](../../DESIGN.md)'s 44 px minimum. `app.css` now gives every `summary` at least 44 px, so the size no longer depends on the `tap` class. axe was not rerun on the machine that reported the findings.

## Not checked

- Manual screen reader and keyboard-only journeys, including announcements, focus order, traps and dialog focus return.
- Quality of text alternatives, headings and labels, contrast over images and in unscanned states, high contrast, 200% zoom and text spacing.
- Dragging alternatives, consistent help, redundant entry and accessible authentication.
- Flutter, physical devices, edge and kiosk screens, and district or family content including documents, images, videos and captions.

## Next steps and owner decisions

1. Why axe reported these findings locally and passed in CI is still unexplained. The size fix above follows DESIGN.md and does not depend on the answer.
2. The owner should engage a qualified independent auditor and confirm scope across all 19 roles and the manual review gaps above.
