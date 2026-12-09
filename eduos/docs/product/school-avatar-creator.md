# School Avatar Creator

## Purpose

Extend the existing 32.3.0 School branding system with a first-class avatar creator. A school must be able to build a recognizable illustrated school identity from editable visual elements, preview it in context, and publish it through the existing draft/publish workflow.

This is an extension of existing branding, not a replacement for mascot uploads, school colors, tile themes, or district defaults.

## Product behavior

### Avatar creation
- Provide a guided, static avatar editor in the School branding tab.
- Support a curated library of school-safe base forms (for example: shield, crest, circular badge, mascot bust, and school mark).
- Support selectable visual elements such as mascot/character, school initials, school name treatment, and optional decorative elements.
- Allow the school to select and save a coherent palette using its existing primary, secondary, and accent colors.
- Support an uploaded school mascot/logo as an optional source asset alongside the built-in editor.
- Keep the result static. Do not add animated SVG, GIF, video, motion effects, or excessive glow.
- Offer a generated fallback when no avatar has been created; never show a broken image or an unrelated school's avatar.

The initial implementation should use a deliberately bounded set of composable choices rather than an unrestricted drawing canvas. This keeps output consistent, accessible, testable, and safe to render across clients.

### Preview and publishing
- Preview the avatar at small, medium, and large sizes and in light/dark or high-contrast contexts.
- Preview the avatar in the school switcher, school directory, app header, home banner, launcher, family portal, and school-facing notifications.
- Save edits as a private draft. Only published avatar versions are visible to ordinary school users and public branding endpoints.
- Publish, restore a prior published version into a draft, and reset to the district/EduOS fallback using the existing branding lifecycle.
- Preserve the currently published identity until a new version is explicitly published.

### Identity and tenancy
- A district school has its own avatar, independent of sibling schools.
- A district may define a default avatar treatment, but a school-specific published avatar takes precedence.
- A private school remains its own tenant and may not inherit or read a district school's identity.
- A person who belongs to multiple schools sees the avatar for the currently selected school.
- Never infer school identity from a user-uploaded filename, browser state, or an untrusted request field.

### Authorization
- Principals may edit and publish only their own school's avatar.
- Superintendents and IT administrators may manage school avatars within their existing district scope and manage the district default.
- Teachers, students, guardians, and other non-editors may read only the published avatar for their selected school.
- Preserve API authorization and PostgreSQL FORCE RLS enforcement. UI hiding is not an authorization boundary.

### Asset handling
- Reuse the existing branding asset pipeline where possible: supported raster re-encoding, SVG sanitization, size limits, generated variants, and published-only public asset delivery.
- Reject malformed, oversized, unsupported, or active-content assets.
- Strip metadata from raster uploads and disallow scripts, external references, event handlers, and unsafe SVG constructs.
- Do not introduce a new third-party asset host or external image request.
- Provide deterministic output variants suitable for web, PWA, and native clients.

### Accessibility and presentation
- Keep the avatar static and legible at 32px, 48px, 96px, 192px, and 512px.
- Do not rely on color alone to distinguish the school identity.
- Provide meaningful alternative text based on the published school name and avatar label.
- Respect forced-colors and high-contrast preferences; ensure the avatar does not obscure school-name text.
- Honor reduced-motion preferences (the avatar itself has no animation).
- Avoid using a school avatar as a substitute for a student's, guardian's, or staff member's personal profile image.

## Proposed implementation boundaries
1. Extend the existing branding profile and shared model with a validated, versioned avatar configuration.
2. Add editor controls and live previews to the existing School branding tab.
3. Render the published school avatar through one shared school-identity component rather than duplicating markup in each app.
4. Integrate the component into the school switcher, directory, header/home surfaces, launcher, family portal, and school notifications where a school identity is displayed.
5. Reuse the existing branding API, draft/publish/restore lifecycle, audit events, asset sanitizer, and public published-only delivery wherever possible.
6. Update Flutter/native consumers only through an explicitly versioned, supported avatar representation; do not make native clients parse arbitrary browser HTML or CSS.

## Acceptance criteria
- [ ] A principal can create, save, preview, publish, and restore an avatar for their own school.
- [ ] A principal cannot read or modify another school's draft or published configuration.
- [ ] A superintendent and IT administrator can manage school avatars only within their district scope.
- [ ] Non-editors cannot see drafts through API, public endpoints, or UI.
- [ ] A school-specific avatar overrides the district default; clearing it restores inheritance.
- [ ] Schools with no custom avatar receive a deterministic EduOS fallback.
- [ ] Switching between schools updates the displayed avatar to the selected school's published identity.
- [ ] Private-school tenants cannot read district-school avatar data, and vice versa.
- [ ] Unsafe uploads and invalid avatar configurations are rejected server-side.
- [ ] All avatar output is static and works at the required icon sizes.
- [ ] Accessibility checks cover alt text, contrast contexts, forced colors, and small-size legibility.
- [ ] Audit records capture draft changes, publish, restore, and reset without logging image bytes or sensitive user data.
- [ ] Tests cover API authorization, FORCE RLS isolation under the non-owner runtime role, asset validation, publishing, inheritance, school switching, and all supported render surfaces.
- [ ] Existing 32.3.0 branding, mascot upload, color, tile, and high-contrast behavior remains backward compatible.

## Required verification before merge
- Unit tests for avatar schema validation, deterministic rendering, fallback resolution, and escaping.
- Integration tests against real PostgreSQL as the non-owner runtime role, including cross-school and cross-tenant negative cases.
- Browser smoke tests for create/edit/preview/publish/restore/reset and school switching.
- Accessibility scans for the editor and each supported avatar presentation size.
- Flutter analysis/tests if native avatar rendering changes.
- Dependency and source/container security checks required by the repository.

## Non-goals
- Animated mascots, GIFs, video, or motion-based avatars.
- Generative-AI image creation or external image-provider calls.
- Student/staff personal avatars or face recognition.
- Public social profiles, rankings, or cross-school identity discovery.
- Replacing the existing school branding system or its approval controls.

## Relationship to existing work
This feature builds on EduOS 32.3.0 School branding (db/011_school_branding.sql, src/branding-routes.js, and public/eduos-branding.js). The existing mascot upload and school-color designer remain supported. The avatar creator adds a structured, editable school identity and consistent rendering across surfaces.