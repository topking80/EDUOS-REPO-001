# UI-EDOS-THEMES-01 — Cross-platform theme system requirements

## Status
Requirements baseline for implementation. This document does not claim that theme selection or platform support has shipped.

## Problem
EduOS already generates shared CSS and Flutter design tokens from `design-tokens/eduos-tokens.json`, but its current palette is not a selectable multi-theme system and the web and Flutter primary/accent values differ. Users need a consistent visual system across supported clients while schools and districts retain control over approved branding.

## Users and contexts
- Students, families, educators, and school administrators using EduOS.
- District and school branding administrators who publish or restrict visual choices.
- Users of browser, mobile, tablet, and desktop clients.

## Desired outcome
EduOS has a shared, versioned theme catalogue with **EdOS Gold as the default**. Users may select an available theme only when permitted by their school or district. School custom branding remains distinct from the built-in theme choice and must continue to obey district-locked branding fields.

## Scope
### In scope
- Built-in themes: **EdOS Gold** (default), **EdOS Classic**, **EdOS Midnight**, and **EdOS Slate**.
- **School Custom** as an institution-controlled branding option, not an unrestricted user-created theme.
- Shared semantic design roles and generated platform tokens from the existing JSON source.
- Web client and Flutter clients, with platform verification for Windows, macOS, iOS, iPadOS, and Android.
- Theme preference persistence, precedence, accessibility, migration compatibility, and tests.
- Documentation of platform support and any platform-specific gaps.

### Out of scope
- Replacing the existing application navigation or component architecture.
- Allowing users to bypass school/district branding locks.
- Arbitrary user-supplied CSS, scripts, fonts, or remote theme assets.
- Reworking unrelated branding-editor workflows or the public marketing site beyond required token compatibility.

## Theme and preference rules
1. EdOS Gold is the system default for new installations and users without a saved preference.
2. A saved user theme preference applies only when the tenant policy allows that theme.
3. A district policy may restrict the allowed built-in themes or force an institution-approved theme.
4. School Custom uses the existing governed school/district branding model; it must not bypass `lockedFields`.
5. Device light/dark appearance remains a separate setting from the selected theme. A theme may provide light and dark palettes where appropriate.
6. High contrast, text scaling, reading spacing, reduced motion, and focus visibility remain independent accessibility preferences and take precedence over decorative theme styling.
7. Existing stored preferences and existing branding records must remain readable during migration. No destructive reset of user or tenant settings.

## Platform requirements
- Web: generated CSS variables and existing appearance/contrast behavior.
- Flutter: generated Dart tokens and native Material theme mapping.
- Windows, macOS, iOS, iPadOS, and Android: validate actual build targets and runtime behavior before claiming support. A shared Flutter codebase alone is not proof that every platform target is release-ready.
- All clients must use semantic roles (for example: background, surface, text, muted text, border, primary action, accent, danger, success, warning) rather than hard-coded theme-specific colors in feature components.

## Governance and security
- Theme preferences are presentation settings, not authorization controls.
- Tenant isolation, forced row-level security, least-privilege database access, and existing branding publication/lock rules must remain unchanged.
- Do not add third-party sharing of student or school data.
- Do not accept executable theme content or arbitrary remote assets.
- Validate theme identifiers against a server-owned allowlist; never trust a client-supplied tenant policy.

## Acceptance criteria
1. A fresh user with no preference receives EdOS Gold on Web and Flutter.
2. Each built-in theme renders its documented semantic palette on both clients.
3. Web and Flutter generated tokens come from the same source file; no hand-maintained duplicate token values are introduced.
4. A user can select and persist an allowed theme; the preference survives sign-out/sign-in and app restart.
5. A user cannot select a theme disallowed by district/school policy, including by directly calling an API.
6. District-locked branding fields remain effective when School Custom is selected.
7. Light/dark appearance, high contrast, text scaling, reading spacing, reduced motion, keyboard focus, and touch target behavior continue to work.
8. Invalid, unknown, or stale theme identifiers fail safely to the policy-approved default without exposing tenant data.
9. Existing branding and user preference records remain compatible; migrations are reversible or have a documented safe rollback.
10. CI verifies token generation parity, theme schema validity, preference authorization, and relevant Web/Flutter behavior.
11. Windows, macOS, iOS, iPadOS, and Android are each reported as verified, not verified, or blocked based on actual build/test evidence.

## Verification plan
- Node unit tests for theme schema, token generation, defaulting, and invalid identifiers.
- API integration tests for allowed/disallowed preferences and tenant isolation using realistic tenant contexts and the runtime database role.
- Migration checks against an existing populated database; confirm forced RLS and grants are unchanged.
- Browser tests for theme switching, persistence, appearance modes, and accessibility preferences.
- Flutter widget tests for semantic color mapping, persistence, contrast, and accessibility behavior.
- Platform build checks for Windows, macOS, iOS, iPadOS, and Android on appropriate runners. Record unavailable signing or host dependencies as blocked rather than passed.

## Delivery strategy
Deliver one reviewable vertical slice per pull request:
1. Theme catalogue and shared token generation, with Gold as the generated default.
2. Governed preference API and persistence.
3. Web theme selection and rendering.
4. Flutter theme selection and rendering.
5. Platform-specific build verification and release readiness.

Each pull request must report only tests actually run and must not claim production readiness based on merge or CI alone.
