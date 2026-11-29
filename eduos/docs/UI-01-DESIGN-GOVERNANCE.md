# EduOS Design System Governance (UI-01)

**Date:** 2026-11-29  
**Target branch:** `main`  
**Status:** Proposed engineering standard; token-value decisions remain subject to visual review  
**Applies to:** District web, PWA, Flutter apps, homeschool family hub, private-school hub, and shared platform surfaces

## 1. Purpose

Establish one EduOS-owned visual and interaction language without replacing working applications or weakening their role, tenant, accessibility, or security boundaries. This document defines how components and tokens are authored, reviewed, and changed. It does not certify WCAG conformance or authorize a visual redesign.

## 2. Existing architecture and source of truth

- `design-tokens/eduos-tokens.json` is the sole source for shared design tokens.
- `scripts/build-tokens.mjs` generates web CSS and Flutter token constants. Generated files must never be edited by hand.
- The production web/PWA uses plain JavaScript and its existing element/rendering helpers. Do not add React, Vue, or another UI runtime for component styling.
- Native clients remain Flutter. Do not introduce React Native as a parallel mobile stack.
- `public/eduos-brand-model.js` owns the shared branding model; `public/eduos-branding.js` applies published school branding in the browser. The API remains authoritative for validation and publishing.
- External design systems, including Astryx, Cedar, and Hallmark, are references for patterns only unless a separate architecture and license decision explicitly approves code.

## 3. Token taxonomy and semantics

New tokens must describe their role, not a particular page or component.

| Token family | Intended meaning | Examples |
|---|---|---|
| Brand | EduOS identity and artwork palette | ocean, blue, teal, amber, paper |
| Surface | Background and container hierarchy | bg, surface, surface-2, line |
| Content | Foreground text and icon emphasis | text, muted, ink |
| Status | Meaningful operational states | ok, warn, danger, waiting |
| Interaction | Focus, selection, hover, disabled states | focus ring, selected surface |
| Typography | Font family, scale, weight, line height | body, label, heading |
| Layout | Spacing, radius, density, breakpoints | space scale, radius, touch target |
| Motion | Duration and easing with reduced-motion behavior | short transition, entrance |
| Platform | Documented platform-specific mappings | web and Flutter equivalents |

Rules:
1. Prefer semantic roles such as `text`, `muted`, `surface`, `danger`, and `focus` over raw color names in components.
2. Keep brand identity tokens separate from tenant-selected school colors.
3. A token's meaning and allowed use must be documented; do not reuse a status color as decoration.
4. Do not encode state using color alone. Include text, iconography, or another perceivable signal.
5. Platform-specific differences must be explicit and temporary, with an owner and review condition. No unexplained duplicate values.

## 4. Tenant and branding precedence

The UI must not infer authority from a visual theme. Theme resolution follows this order:

1. Platform security and accessibility constraints (immutable).
2. District-locked branding and policy tokens.
3. School-published choices permitted by district policy.
4. User accessibility preferences and device settings where policy permits.
5. EduOS system defaults.

Homeschool-family and private-school themes are scoped to their own context and must never bleed into district or other family/school sessions. Switching context must reload the effective theme from trusted state; browser storage is not an authorization source.

School branding remains a constrained presentation layer. It cannot change permissions, data visibility, safety behavior, workflow availability, or role identity. Draft previews are not published state. The server-side contrast and publish checks cannot be bypassed by client changes.

## 5. Color and contrast rules

- Normal text: WCAG AA contrast ratio of at least 4.5:1.
- Large text: at least 3:1.
- Meaningful non-text controls and graphical indicators: at least 3:1 against adjacent colors.
- Focus indicators must be visible and not clipped; selected, disabled, error, and warning states need distinguishable non-color cues.
- Validate foreground/background pairs in light, dark, high-contrast, and tenant-branded contexts.
- Do not treat an accent color as a text color unless the measured pair passes the applicable threshold.
- Theme publishing must continue to use the shared contrast implementation and server-side gate. Any threshold or exception change requires security/accessibility review.

### Open palette reconciliation

The token source currently records two web/Flutter differences:
- Primary: web `#245b72`, Flutter `#173b63`.
- Accent: web `#f1b15b`, Flutter `#f2b544`.

These values must not be silently overwritten. UI-01 implementation should select canonical shared values only after reviewing representative screens, artwork, button and navigation states, light/dark modes, and contrast pairs on both platforms. Until then, keep `knownDifferences` accurate and require parity tests to fail if an unrecorded difference appears.

## 6. Component conventions

Every reusable component should document:

- Purpose and intended roles/contexts.
- Inputs, outputs, events, validation, and loading/empty/error states.
- Keyboard behavior, focus entry/exit, and screen-reader name/role/state.
- Responsive behavior and minimum touch target.
- Token dependencies and supported theme modes.
- Data sensitivity and authorization assumptions (the component never grants access).
- Unit, accessibility, and relevant browser/Flutter regression tests.

Prefer composition and existing framework primitives. Avoid one-off component frameworks, duplicate state stores, hidden global CSS overrides, and page-specific token forks. Components must not fetch privileged data or infer a user's tenant/role from client-controlled values.

## 7. Typography, spacing, density, and content hierarchy

- Use the approved font stack and a consistent type scale; preserve user text scaling and readable line lengths.
- Use a documented spacing scale and consistent alignment. Do not add arbitrary values when a semantic token exists.
- Support comfortable and compact density only where the task benefits; density must not reduce required touch targets or hide critical information.
- Use headings that describe the task, clear labels, concise helper text, and explicit units/dates.
- Tables and dashboards must preserve readable hierarchy at narrow widths; do not rely on tiny text or horizontal scrolling as the only way to reach essential actions.

## 8. Motion and interaction

- Respect `prefers-reduced-motion` and the in-app reduced-motion preference.
- Motion is optional feedback, never required to understand a state or complete a task.
- Avoid flashing, parallax, auto-advancing content, and decorative animation that competes with operational alerts.
- Provide visible focus, predictable keyboard order, clear disabled states, and confirmation for consequential actions.
- Preserve existing route, control, form, validation, handler, and permission behavior during visual redesigns.

## 9. Responsive and platform parity

- Web/PWA layouts must be tested at the existing eight viewport widths in the UI-03 browser gate, including 320px reflow and navigation reachability.
- Flutter must support text scaling, screen readers, platform navigation conventions, touch targets, and phone/tablet/desktop adaptivity.
- Parity means equivalent meaning, status, workflow, and accessibility—not pixel-identical layouts.
- Generated shared tokens must remain in parity; platform exceptions require explicit documentation and tests.
- Offline and EDEN surfaces must remain usable without remote font, icon, or stylesheet dependencies that are not cached or locally bundled.

## 10. Change and review gates

Every design-system PR must state:
1. Tokens/components changed and generated outputs updated.
2. Apps, roles, tenant contexts, and workflows affected.
3. Contrast pairs and appearance modes checked.
4. Keyboard, screen-reader, reduced-motion, text-scale, and responsive checks run.
5. Existing controls/routes/validation/authorization preserved.
6. Tests actually run, results, and any unverified platform/device coverage.
7. Migration, cache/service-worker, rollback, and release implications where applicable.

A redesign is report-only until a human approves it. No automated agent may remove or replace a workflow based solely on visual inspection.

## 11. Implementation sequence

1. Reconcile canonical primary/accent values using representative web and Flutter screenshots and contrast measurements.
2. Expand token taxonomy only for demonstrated gaps; update JSON source, generator, generated CSS/Dart, and parity tests together.
3. Document the core EduOS component set and add component-level accessibility tests.
4. Extend the existing school/district theme generator using approved semantic tokens and strict tenant precedence.
5. Re-run UI-03 responsive/accessibility gates and role-app visual review.

**Out of scope:** React migration, Astryx runtime adoption, new client framework, changes to authorization or data models, and claims of legal or accessibility certification.
