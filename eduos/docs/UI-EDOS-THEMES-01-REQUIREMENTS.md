# UI-EDOS-THEMES-01 — Cross-platform theme system requirements

## Status
Requirements baseline for implementation. This document does not claim that theme selection or platform support has shipped.

### Delivery progress (2026-12-09)
- Slice 1 (catalogue and generated tokens): merged in PR #547; Gold is the generated default and the four built-in palettes are available in the shared source.
- Slice 2 (governed preference API and persistence): implemented in PR #551. This adds a separate persisted built-in theme identifier, server-owned district allowlists/forced-theme policy, and API-side enforcement. It does not yet include a district policy editor or client theme picker.
- Slice 3 (database enforcement): implemented in PR #553. A trigger (`db/283`) mirrors the API policy on direct writes to a saved theme, so the runtime role cannot store a disallowed or non-forced theme.
- Slice 4 (district policy editor API): implemented in PR #554. Superintendent and IT admin can read and update their own district's allowlist and optional forced theme; database authorization checks active membership, and the runtime role has no direct `districts` update grant.
- Web selection and rendering (delivery strategy item 3): implemented; its PR number is added when the PR is opened. `public/app/app.js` sets `html[data-theme]` from the effective theme (forced, else the saved theme if allowed, else Gold, or the district's first allowed theme when Gold isn't allowed, as `resolveThemeSelection` does), adds a Theme choice to the display settings (read-only when the district forces one), and gives the superintendent and IT admin a district theme editor on Account. Theme ids and names reach the web app as generated CSS custom properties (`--eduos-theme-ids`, `--eduos-theme-label-<id>`). The public site (`public/eduos-branding.js`) has no built-in theme palettes and is unchanged; its high-contrast toggle still sets `data-eduos-theme`. Browser smoke tests were added but not run where Chrome was unavailable.
- Flutter selection/rendering and platform-specific release verification remain future slices.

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


## Shared School Theme Library

### Purpose
Allow schools to contribute institution-created themes to a shared, opt-in library so other schools can discover and adapt themes that fit similar mascots, school identities, colors, or visual styles.

### Contribution and discovery
- Authorized school branding administrators may submit a theme package for review and publication.
- A contribution may include a theme name, description, mascot name/type, mascot category, sport or activity, school colors, keywords, preview images, and the semantic color/font/shape tokens needed to reproduce the design.
- Similar-mascot discovery may use searchable metadata and curated tags (for example: eagle, tiger, bulldog, wildcat, falcon, bear, cardinal, panther), not facial recognition or automated identification of people.
- Search results should explain why a theme matched (mascot tag, color family, sport, or visual style); similarity is a discovery aid, not proof of affiliation or permission to reuse a protected mark.
- Schools may browse public/shared contributions and preview them before adopting. Sharing is opt-in and a school may keep a theme private to its own tenant.

### Adaptation and ownership
- A recipient school must create its own editable copy ("fork") before modifying a shared theme; edits never change the contributor's published original.
- Recipients can adjust colors, typography, supported shapes, layout tokens, and replace mascot artwork with their own authorized assets.
- The fork records its source theme and version, attribution preference, adaptation history, and the recipient school's owner/tenant.
- The recipient's adapted theme is private by default. Publishing it back to the shared library requires a separate explicit action and review.
- The source school retains ownership of its contributed artwork and identity. Uploaders must confirm they have authority to share the assets and choose a clear license/permission scope (for example: view/preview only, adapt within EduOS, or adapt and redistribute). Do not assume that a mascot name, logo, or artwork is free to reuse.
- The library must support takedown, unpublish, and license revocation workflows. Existing forks must retain an audit record of their source and the permission terms under which they were created; whether a revoked license requires disabling future use or removing an asset must follow the selected license and policy.

### Safety, moderation, and technical constraints
- Theme uploads accept only a documented allowlist of image formats and bounded file sizes/dimensions. Reject SVG, HTML, JavaScript, CSS, archives, executable files, and other active content unless a future isolated sanitizer and threat model explicitly approves them.
- Uploaded images must be decoded and re-encoded by a trusted image pipeline, stripped of unnecessary metadata, scanned, and stored outside executable application paths.
- Validate every theme against the shared semantic token schema; do not permit arbitrary CSS, scripts, remote fonts, tracking pixels, or external network references.
- Review contributions for ownership/permission declarations, inappropriate content, impersonation, and confusingly similar institutional identity. Provide reporting and takedown controls.
- Never expose student records, user profiles, private school data, or tenant-only branding metadata through library search, previews, analytics, or attribution.
- Theme library access is not a cross-tenant data-sharing permission. Enforce tenant isolation for private drafts, private themes, adoption records, and school administration actions.
- District policies may disable external theme discovery, restrict contributions, require approval, or restrict which themes may be adopted. A recipient school must be able to customize any adopted theme only within its district's allowed branding rules.
- The shared library is optional. Schools that do not opt in must not have their private themes indexed or discoverable.

### Additional acceptance criteria
12. A school branding administrator can save a private theme draft without making it discoverable to other tenants.
13. A school can explicitly submit a theme for shared-library review and publication.
14. A different school can search and preview only themes whose sharing permissions allow discovery.
15. Mascot and style tags support useful similarity discovery without claiming trademark clearance or affiliation.
16. A recipient can fork an eligible theme; changes to the fork do not alter the source theme or other schools' copies.
17. A recipient can replace source mascot artwork and adjust supported design tokens to suit its own school identity.
18. Attribution and license/permission terms remain visible and attached to the fork and any permitted redistribution.
19. Unauthorized, disallowed, unlicensed, malformed, oversized, or active-content uploads are rejected or held for review.
20. District-level restrictions and tenant isolation are enforced by server-side authorization, not merely hidden UI controls.
21. Contributors can unpublish or request takedown; the system records the action and applies the relevant license/policy to existing forks.
22. Private theme drafts, private school branding, and adoption activity are never exposed to other tenants.

### Additional verification
- Cross-tenant tests prove school A cannot read or modify school B's private drafts, unpublished themes, or adoption records.
- Upload tests cover file type spoofing, oversized images, malformed image payloads, metadata handling, and rejection of active content.
- Permission tests cover opt-in, license scopes, attribution, forking, redistribution, unpublish, and takedown.
- Similarity search tests verify tag-based discovery and ensure no student/person recognition or private tenant metadata is used.
- District-policy tests cover disabled library access, contribution approval, adoption restrictions, and theme customization locks.
