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
| `superintendent` and `it_admin` on `#/integrations` and related opened states, desktop and 390 px, light theme | All 30 findings concerned the “Automatic import” `<summary>` (off, on, paused or waiting for approval) at [app.js:14098](../public/app/app.js#L14098) | `target-size` (WCAG 2.2, 2.5.8) | serious | found locally; CI status unconfirmed |

CI installs axe-core 4.14.1. The `unit` job on `main` for this commit succeeded (run `52722655970`), but its log was unavailable. Whether axe ran or was skipped is unknown.

## Not checked

- Manual screen reader and keyboard-only journeys, including announcements, focus order, traps and dialog focus return.
- Quality of text alternatives, headings and labels, contrast over images and in unscanned states, high contrast, 200% zoom and text spacing.
- Dragging alternatives, consistent help, redundant entry and accessible authentication.
- Flutter, physical devices, edge and kiosk screens, and district or family content including documents, images, videos and captions.

## Next steps and owner decisions

1. Engineering should confirm axe execution and results in CI with the pinned version.
2. Engineering should address the target size in a separate reviewed PR and rerun the affected checks.
3. The owner should engage a qualified independent auditor and confirm scope across all 19 roles and the manual review gaps above.
