# External Open-Source Capability Evaluation

**Date:** 2026-11-27  
**Target:** EduOS `main`  
**Status:** Research baseline — no external code imported or deployed  
**Purpose:** Identify mature open-source projects whose capabilities can improve EduOS without creating duplicate systems of record or weakening district governance.

## Executive recommendation

Treat external projects as capability references and, where justified, separately deployed services behind governed EduOS integrations. Do not copy whole applications into the EduOS codebase by default.

Recommended evaluation order:

1. **Kolibri** — strongest immediate fit for offline-first learning content and the EDEN/school-node direction.
2. **BigBlueButton** — mature virtual-classroom capability that could fill synchronous instruction and tutoring gaps.
3. **Keycloak** — evaluate identity federation and standards compatibility, but do not replace EduOS sign-in without an architecture decision.
4. **Frappe Education and RosarioSIS** — compare workflows and data models; do not create a second SIS or duplicate student records.
5. **Koha** — assess a library integration only if native EduOS library workflows cannot meet district requirements.
6. **Snipe-IT** — assess asset inventory workflows; its AGPL license and IT-asset focus require careful review before code reuse.
7. **Jitsi Meet** — alternative video/meeting platform to compare against BigBlueButton; avoid implementing both without a clear use-case split.

## Existing EduOS capabilities and non-negotiable boundaries

The current EduOS documentation describes:

- Public district, homeschool-family, and independent private-school contexts with separate data boundaries.
- Role-specific applications for students, families, teachers, administrators, and school operations.
- SIS import and scheduled synchronization, LTI 1.3, Canvas integration, webhooks, and a district-approved app catalog.
- EDEN school nodes designed for local continuity during WAN outages.
- Master Control federation, delegated authority, signed policy bundles, and aggregate-only exchange by default.
- District-governed external AI egress, disabled unless allowed.

The district governance acceptance baseline requires server-derived actor/context, district and school isolation, forced PostgreSQL RLS, least-privilege runtime grants, explicit app approval and data scopes, consent-aware media delivery, auditability, and no unapproved third-party data sharing.

These requirements govern every integration in this evaluation. An external service must not become an alternate route around EduOS authorization.

## Repository evaluations

### 1. Kolibri — offline-first learning platform

- Repository: https://github.com/learningequality/kolibri
- Maintainer: Learning Equality
- Default branch observed: `develop`
- Repository is public and not archived at time of review.
- README describes an offline-first learning platform for teaching and learning without requiring internet connectivity.
- License file inspected: MIT.

**Potential EduOS value**
- Offline learning-resource delivery.
- Local content catalog and learner access patterns.
- Possible school-node content synchronization and resilience model.
- Potential complement to the planned native NOMAD capability extraction.

**Recommended disposition:** **Prioritize technical spike.**

**Integration shape:** Prefer a school-node/local service or a controlled content integration. EduOS remains authoritative for learner identity, school membership, permissions, course enrollment, and reporting. Define content identifiers, entitlement checks, sync ownership, and progress-event contracts before implementation.

**Risks / checks**
- Verify whether Kolibri's learner/course model maps cleanly to EduOS without creating a second roster.
- Define offline progress reconciliation, duplicate-event handling, retention, and audit behavior.
- Confirm media/content licensing independently of the software license.
- Review the complete dependency and security posture before deployment.

### 2. BigBlueButton — virtual classroom

- Repository: https://github.com/bigbluebutton/bigbluebutton
- Default branch observed: `v4.0.x-develop`
- Repository is public and not archived at time of review.
- README describes real-time audio/video, slides, whiteboard, chat, polls, breakout rooms, recordings, and learning analytics.
- Exact top-level license file was not confirmed in this pass; obtain and review the authoritative license and component notices before adoption.

**Potential EduOS value**
- Live classes and remote tutoring.
- Parent-teacher conferences and staff professional learning.
- Breakout collaboration, shared whiteboards, and moderated sessions.

**Recommended disposition:** **Prioritize architecture and deployment spike.**

**Integration shape:** EduOS creates a meeting only after role, school, course, and participant authorization. Use short-lived, scoped meeting credentials; avoid exposing raw service secrets to clients. Define recording consent, retention, deletion, access logs, and district-level enablement.

**Risks / checks**
- Media infrastructure capacity, bandwidth, recording storage, accessibility, moderation, and abuse handling.
- Meeting participation must not implicitly disclose student rosters to unauthorized participants.
- Confirm license obligations for the full server distribution and bundled components.

### 3. Keycloak — identity and access management

- Repository: https://github.com/keycloak/keycloak
- Default branch observed: `main`
- Repository is public and not archived at time of review.
- README describes user federation, strong authentication, user management, and fine-grained authorization.
- License file was not confirmed in the inspected path during this pass; verify the repository's current license and notices before use.

**Potential EduOS value**
- Standards-based identity federation.
- Enterprise SSO and MFA options.
- External identity-provider brokering.
- Potential support for district and partner identity integrations.

**Recommended disposition:** **Architecture comparison only; no replacement decision.**

**Integration shape:** Compare Keycloak's OIDC/SAML and federation capabilities with EduOS's current session, identity, and Master Control federation architecture. If used, it must authenticate identities—not decide EduOS district, school, student-record, or role permissions. EduOS remains the authorization and data-governance authority.

**Risks / checks**
- Avoid dual identity stores and conflicting role/tenant sources.
- Model account linking, deprovisioning, recovery, MFA policy, and emergency access.
- Test tenant/school context switching and session revocation.
- Do not migrate production identities until a formal architecture review and rollback plan exist.

### 4. Frappe Education — education management system

- Repository: https://github.com/frappe/education
- Default branch observed: `develop`
- Repository is public and not archived at time of review.
- README lists student/teacher management, admissions, attendance, fee management, course scheduling, exam planning, and a student portal.
- License file inspected: GNU GPL v3.

**Potential EduOS value**
- Admissions and enrollment workflow comparisons.
- Fee and billing process patterns.
- Scheduling and academic administration workflow references.

**Recommended disposition:** **Workflow and data-model reference; do not deploy as a second SIS.**

**Integration shape:** Map useful workflows to existing EduOS services and forms. If a district has an existing Frappe deployment, consider a governed connector with explicit field mappings and source-of-truth rules.

**Risks / checks**
- GPL v3 obligations require legal review before copying or creating derivative code.
- ERPNext/Frappe framework dependencies would add a separate application stack.
- Duplicate student, attendance, fee, and course records would create reconciliation risk.

### 5. RosarioSIS — student information system

- Repository: https://github.com/francoisjacquet/rosariosis
- Default branch observed: `mobile`
- Repository is public and not archived at time of review.
- README describes student information, employee records, gradebook, attendance, scheduling, courses, calendar, discipline, billing, and reporting.
- License file inspected: GNU GPL v2.

**Potential EduOS value**
- SIS workflow and data-model comparisons.
- Scheduling, attendance, gradebook, and transcript edge cases.
- Reporting and administrative usability patterns.

**Recommended disposition:** **Workflow reference and interoperability candidate only.**

**Integration shape:** Compare its workflows to EduOS's current SIS and gradebook implementation. If interoperability is required, use a controlled import/export adapter with field-level provenance and district approval. Do not sync grades or student records bidirectionally by default.

**Risks / checks**
- GPL v2 obligations require legal review before copying or creating derivative code.
- The repository's default branch is named `mobile`; review branch/release practices and maintenance activity before considering production dependency.
- Avoid competing gradebooks, attendance sources, or transcript authorities.

### 6. Koha — integrated library system

- Repository: https://github.com/Koha-Community/Koha
- Default branch observed: `main`
- Repository is public and not archived at time of review.
- README describes a free software integrated library system.
- License file inspected: GNU GPL v3.

**Potential EduOS value**
- Cataloging and bibliographic records.
- Circulation, holds, patron workflows, and library inventory.
- Interoperability patterns for districts with existing Koha installations.

**Recommended disposition:** **Conditional integration candidate.**

**Integration shape:** First compare Koha against EduOS's existing library circulation workflows. Where a district already operates Koha, prefer a district-approved connector and clear patron identity mapping over replacing it.

**Risks / checks**
- GPL v3 obligations require legal review before code reuse.
- Patron privacy, borrowing history, and student identity scopes must be explicitly minimized.
- Koha's README states that it does not accept pull requests from Git hosting sites; plan upstream contributions through its documented process.

### 7. Snipe-IT — asset management

- Repository: https://github.com/grokability/snipe-it
- Default branch observed: `master`
- Repository is public and not archived at time of review.
- README describes web-based IT asset management, including assignment and inventory tracking.
- License file inspected: GNU AGPL v3.

**Potential EduOS value**
- Device and equipment inventory.
- Asset assignment and lifecycle tracking.
- Useful workflows for school IT inventory.

**Recommended disposition:** **Use as a workflow reference first; separate service only after legal/security review.**

**Integration shape:** Evaluate an asset-register capability in EduOS Facilities/IT. If using Snipe-IT as an external service, use district-controlled deployment and a narrowly scoped integration. Keep asset records separate from student records unless a documented business need exists.

**Risks / checks**
- AGPL v3 has network-use source availability requirements that require legal review.
- Snipe-IT is oriented toward IT assets; it is not automatically a full facilities work-order, inspection, or preventive-maintenance system.
- Do not allow asset inventory permissions to imply student-record access.

### 8. Jitsi Meet — video and collaboration

- Repository: https://github.com/jitsi/jitsi-meet
- Default branch observed: `master`
- Repository is public and not archived at time of review.
- README describes open-source browser and mobile video conferencing, SDKs, content sharing, chat, polls, and self-hosting.
- License file inspected: Apache License 2.0.

**Potential EduOS value**
- Video calls and family conferences.
- Staff collaboration and remote meetings.
- SDK-based meeting embedding.

**Recommended disposition:** **Compare with BigBlueButton; do not implement both initially.**

**Integration shape:** Use EduOS-issued short-lived meeting tokens and scoped meeting metadata. Require district controls for recording, guest access, moderation, and retention.

**Risks / checks**
- Decide whether EduOS needs a teaching-first virtual classroom (BigBlueButton) or a lighter meeting layer (Jitsi), or both for distinct use cases.
- Confirm deployment, moderation, recording, accessibility, and data residency requirements.
- Validate all bundled component licenses, not only the top-level license.

## License and adoption posture

| Project | License evidence observed | Initial posture |
|---|---|---|
| Kolibri | MIT | Low-friction review; still audit dependencies and content rights |
| Frappe Education | GPL v3 | Legal review before code reuse |
| RosarioSIS | GPL v2 | Legal review before code reuse |
| Koha | GPL v3 | Legal review before code reuse |
| Snipe-IT | AGPL v3 | Elevated legal review, especially for hosted modifications |
| Jitsi Meet | Apache 2.0 | Review notices, dependencies, and bundled components |
| Keycloak | Not confirmed in inspected path | Verify before adoption |
| BigBlueButton | Not confirmed in inspected path | Verify before adoption |

This is an initial repository-level screen, not a legal opinion or a complete software bill of materials. Transitive dependencies, fonts, icons, media, plugins, container images, and bundled services can carry separate terms.

## Cross-cutting technical gates

Before any external capability is approved:

1. **Architecture:** document whether the candidate is a library, embedded client, API integration, or separately deployed service. Prefer API/service boundaries for large independent platforms.
2. **Authority:** name the authoritative owner for identity, student, guardian, enrollment, course, grade, attendance, library, asset, and meeting records.
3. **Authorization:** enforce EduOS district and school scope server-side. Never trust a client-provided role, school, district, or student identifier.
4. **Data minimization:** default to no student data. Approve only named fields, purposes, retention, and recipients.
5. **Consent and privacy:** apply consent and withdrawal at access/delivery time for media and recordings.
6. **Security:** threat model service credentials, webhooks, token lifetimes, secrets, network boundaries, logs, and incident response.
7. **Database:** preserve forced RLS, non-owner runtime roles, and least-privilege grants. External services must not connect directly to EduOS production databases.
8. **Offline:** define sync direction, idempotency keys, conflict handling, replay protection, retention, and recovery for EDEN.
9. **Operations:** establish SLOs, monitoring, backups, restore tests, upgrade policy, capacity, support ownership, and vendor/community dependency risk.
10. **Accessibility:** validate keyboard, screen-reader, captions, language, and assistive-technology workflows.
11. **Licensing:** complete legal review and generate an SBOM before code reuse or production deployment.
12. **Exit plan:** document export formats, data deletion, migration, and service replacement before onboarding a district.

## Proposed work packages

| ID | Work package | Priority | Exit evidence |
|---|---|---:|---|
| OSS-01 | Kolibri architecture spike against EDEN and NOMAD capability plan | P1 | Local content demo, sync contract, privacy/threat review |
| OSS-02 | BigBlueButton virtual classroom integration spike | P1 | Scoped meeting lifecycle, recording consent/retention design |
| OSS-03 | Keycloak identity/federation architecture comparison | P1 | Current-vs-proposed identity diagram, migration/rollback analysis |
| OSS-04 | Frappe Education and RosarioSIS workflow gap matrix | P2 | EduOS-native workflow backlog; no duplicate SIS |
| OSS-05 | Koha library interoperability assessment | P2 | Library capability gap and connector contract |
| OSS-06 | Snipe-IT vs native EduOS asset register assessment | P2 | License review and asset-domain boundary |
| OSS-07 | Jitsi vs BigBlueButton decision | P2 | Use-case split or documented single-platform selection |
| OSS-08 | License, SBOM, and dependency security review for selected candidates | P0 before adoption | Legal signoff, SBOM, vulnerability report |

## Recommended sequence

1. Complete OSS-08 for the candidates selected for hands-on evaluation.
2. Run OSS-01 and OSS-02 as isolated proof-of-concept environments with synthetic data only.
3. Complete OSS-03 before changing identity or federation architecture.
4. Use OSS-04 through OSS-07 to create a gap-driven backlog, not a parallel product stack.
5. Submit each approved integration as its own implementation PR with threat model, data-flow diagram, test evidence, rollback, and district controls.

## Explicit exclusions

- No external repository code is copied into EduOS by this research PR.
- No external service is enabled in production by this research PR.
- No external provider receives unrestricted student data.
- No external system becomes the source of truth for EduOS student identity, grades, attendance, school membership, or district authorization.
- No GPS or device-location tracking is introduced into bus-driver workflows.
- No clinical nurse/Health Office functionality is introduced by this research.
- No compliance certification or legal conclusion is asserted.

## Evidence and limitations

Repository names, default branches, public/non-archived status, README feature descriptions, and the license files noted above were checked through GitHub repository metadata and repository files on 2026-11-27. This pass did not clone/build the projects, run their tests, inspect all transitive dependencies, verify release cadence in depth, or perform a security audit. Items marked unconfirmed must be verified before any adoption decision.


### 9. text-to-cad — AI-assisted engineering, fabrication, and robotics

- Repository: https://github.com/earthtojake/text-to-cad
- Default branch observed: `main`; public and not archived at review time.
- Repository metadata reported approximately 27,675 stars and 2,649 forks at review time; these are popularity signals, not security or quality evidence.
- README describes an agent-oriented local engineering toolkit for mechanical CAD, PCB design, manufacturing checks, finite-element stress studies, engineering drawings, rendering, fabrication workflows, and robotics simulation.
- License metadata and repository badge identify MIT. The top-level README says the project is MIT-licensed.
- Main technologies and formats described include Python, build123d, OpenCASCADE, KiCad, CalculiX, Netgen, Blender, MuJoCo, URDF, SRDF, MJCF, STEP, STL, 3MF, GLB, and DXF.

**Potential EduOS value**
- A strong foundation for a supervised **STEM / CTE Engineering and Maker Lab** capability.
- Student projects in mechanical design, parametric modeling, assemblies, mechanisms, and 2D fabrication profiles.
- PCB schematic/board design, electronics prototyping, and fabrication preparation.
- Engineering drawing generation and introductory design-for-manufacturing workflows.
- Guided stress-analysis and robotics simulation activities.
- Exportable student project artifacts and portfolio evidence, subject to district ownership, retention, and consent policies.

**Recommended disposition:** **High-value candidate for a tightly isolated, supervised engineering-lab proof of concept. Do not deploy its local server as a shared multi-tenant EduOS service.**

**Integration shape**
- Begin with a district-managed engineering workstation or isolated lab runner using synthetic projects and no production student records.
- EduOS should own course enrollment, assignment instructions, user authorization, teacher review, project metadata, and portfolio publication approvals.
- Treat the CAD engine as an execution tool in a separately isolated environment. Exchange only explicitly approved project artifacts and status metadata through a narrow integration API or controlled file handoff.
- Keep project files private to the authorized learner/team and instructor. Require teacher approval before publishing artifacts to student portfolios, shared galleries, or external fabrication services.
- Use separate resource quotas, timeouts, storage limits, network egress policy, malware scanning, and retention/deletion controls for every project.
- Treat generated models, scripts, imported CAD/PCB files, meshes, and fabrication exports as untrusted content. Validate file type, size, parser behavior, and export contents before storage or sharing.
- Require human review before any physical fabrication, electrical energizing, robotics actuation, or use of a design in a safety-critical context.

**Security findings from the repository's own SECURITY.md**
- The project describes itself as a local development tool; its server, viewer, and model execution run with the local user's rights and files.
- The security document explicitly warns that a script's worker runs with the interpreter used to launch it, and dependencies declared by scripts may be installed with network access.
- An agent sandbox that can reach the CAD server's local communication endpoint can cause work to execute with the server's own rights, outside the agent sandbox. Therefore, the agent sandbox alone is not a sufficient isolation boundary.
- The viewer's token, session cookie, or signed link grants broad access to local CAD files and viewer actions. Links and credentials must never be shared across learners or embedded in broadly accessible EduOS records.
- The project documents a local HTTP viewer/MCP endpoint and credential controls, but those controls are designed for a user's own machine—not EduOS district tenancy, learner-level authorization, or hostile multi-tenant workloads.
- The README states that usage statistics and crash reports are sent by default with a random identifier and without files, paths, or prompts; review the privacy policy and provide an approved opt-out/configuration posture for school deployments.
- Imported CAD, PCB, and robot-description files are treated as untrusted input by the project and processed with bounds; EduOS must independently validate the exact pinned version and deployment configuration.

**Risks / checks**
- A local workstation's user boundary is not equivalent to per-student process, filesystem, network, and kernel isolation.
- Never run learner-supplied scripts under a shared service account that can read other learners' projects, teacher materials, district files, secrets, or host credentials.
- Do not expose the CAD viewer token, MCP capability, local server port, or raw project filesystem to browser clients or other tenants.
- Verify whether the intended lab workflow can operate with network egress disabled or tightly allowlisted; dependency installation and fabrication-service integrations need explicit controls.
- Review all transitive dependencies, container/base images, downloaded tools, model assets, and fabrication providers; MIT at the repository root does not establish the license of every dependency or user-supplied asset.
- Validate accessibility, Chromebook/browser compatibility, managed-device requirements, CPU/GPU/RAM needs, and support for district-approved operating systems.
- Treat FEA outputs as educational analysis, not professional engineering certification or proof of safety. PCB ERC/DRC and manufacturing checks are not guarantees that a design is electrically or mechanically safe.
- The PCB workflow documentation notes that its fetched KiCad CLI is a nightly 10.99 build; validate file compatibility before students edit projects intended for stable KiCad installations.
- Require teacher supervision and age-appropriate controls for fabrication tools, sharp/hot equipment, batteries, electrical circuits, and robotics.

## EduOS work package addition

| ID | Work package | Priority | Exit evidence |
|---|---|---:|---|
| OSS-09 | text-to-cad supervised STEM/CTE lab proof-of-concept and isolation assessment | P1 | Synthetic-data demo; threat model; per-learner isolation test; teacher approval workflow; artifact scanning and retention plan; human fabrication safety gate |
| — | Omni-HuB and its Video_Conferencing_App (§10) | — | Not adopted; video work stays under §8 (Jitsi Meet) and §2 (BigBlueButton) |
| OSS-11 | EduOS design tokens and component guide, informed by REI Cedar (§11): one semantic token source generating the web's CSS custom properties and the Flutter theme; documented accessible components; per-component accessibility tests | P2 | Token source and generator in the repo; web and Flutter read generated tokens with no hand-copied values; district, private school and homeschool themes as token sets; component guide with keyboard, focus and contrast notes; axe checks per shared component in CI; no Cedar code, REI marks or third-party brand icons imported |
| DD-01…07 | Diagram practice informed by diagram-design (§12): standard, Mermaid templates, shared tokens, SVG and offline-font checks, docs export | P1/P2 | See §12 |
| IMP-04, IMP-05 | Informed by Impeccable (§13): a Flutter native audit checklist; evaluation of its detector in CI only (pinned, offline, telemetry off, SARIF). IMP-01…09 otherwise map to UI-01…05, OSS-11 and ENG-03/04 | P1 | See §13 |
| SC-01, SC-06 | Storytold Craft apps (§14): licence/dependency/advisory audit before any pilot; AI-provider rule (no consumer accounts, no student data to outside models). WordCraft/PdfCraft/CADCraft watched until stable; ArtCraft not adopted | P0 | See §14 |
| SPEECH-01…10 | Whisper speech recognition (§15): district-hosted transcription service designed first (architecture, consent, retention; no voice biometrics; transcripts are reviewed drafts, never decision inputs), then engine and per-language accuracy evaluation, then teacher-voice pilots | P0/P1 | See §15 |

**Suggested pilot sequence**
1. Use a district-controlled, single-purpose lab workstation or disposable isolated runner; do not connect it to production EduOS databases.
2. Demonstrate a basic parametric part, an assembly, a dimensioned drawing, and a simple robotics simulation with synthetic project data.
3. Verify that two learner sessions cannot read, modify, enumerate, or export each other's files, credentials, viewer sessions, or outputs.
4. Test malicious or malformed imported CAD/PCB files, runaway scripts, dependency installation, resource exhaustion, and attempted network access.
5. Add EduOS assignment/project metadata and teacher review only after isolation is demonstrated.
6. Keep PCB fabrication, CNC/laser cutting, 3D printing, and physical robotics actuation disabled until separate district safety and supervision approvals are documented.


### 10. Omni-HuB — profile repository and its Jitsi video app

- Repositories: https://github.com/Omni-HuB/Omni-HuB (a GitHub profile README) and the app it links to, https://github.com/Omni-HuB/Video_Conferencing_App.
- The profile repository holds only a README that describes the developer's interests and links to the app. It contains no reusable code.
- The app was cloned and its source read on 2026-11-28:
  - **Platform.** A native Android (Kotlin) client. `app/build.gradle` depends on `org.jitsi.react:jitsi-meet-sdk:9.2.2`.
  - **Server.** It joins the public `https://meet.jit.si` server (`secondPage.kt`), with a code comment saying to replace it for JaaS. Room names are typed in by the user.
  - **Access control.** No district, school, class or participant authorization. No recording consent and no retention controls.
  - **Permissions.** The `AndroidManifest.xml` requests `ACCESS_COARSE_LOCATION` and `SYSTEM_ALERT_WINDOW` in addition to camera, microphone and network.
  - **Signing.** Release builds are signed with the debug key (`signingConfig signingConfigs.debug`).
  - **Licence.** No licence file, so there's no grant to reuse the code.
  - **Maintenance.** The last commit is 2024-05-23. There are no tests.

**Recommended disposition:** **Do not adopt either repository.** The profile repository has nothing to reuse. The app is a basic Jitsi SDK prototype pointed at a public server, without a licence, and it would compete with the Jitsi Meet and BigBlueButton evaluations above (§2, §8).

**What EduOS keeps from it:** only the confirmation that a native Jitsi client is straightforward with the official SDK. Any EduOS video work should follow §8, in the EduOS apps, against a district-controlled deployment:
- EduOS-issued short-lived meeting credentials, scoped by role, class enrollment and conference type (for example, guardian conferences);
- teacher moderation and waiting rooms;
- recording consent, retention and audit logs;
- no location or overlay permissions.

**Risks if adopted anyway**
- Classes would meet on a public third-party server, outside district control. That conflicts with "no unapproved third-party data sharing".
- Anyone who knows or guesses the room name could join.
- Without a licence, the code can't legally be reused.
- Releases signed with a debug key can't be trusted as updates.

### 11. REI Cedar — design system (components, tokens, icons)

The `rei` GitHub account is REI Co-op's, the outdoor retailer, not a single project. The relevant repositories form its design system, Cedar. All four were cloned shallowly and read on 2026-11-28.

| Repository | What it is | Licence (file) | Last commit | Disposition |
|---|---|---|---|---|
| https://github.com/rei/rei-cedar | Vue 3 + TypeScript component library (`@rei/cedar` 17.1.1-rc.0), about 52 components, Storybook docs, Playwright accessibility tests (`test/playwright/a11y.spec.ts`) | MIT | 2026-11-17 | Design and testing reference only |
| https://github.com/rei/rei-cedar-tokens | Design tokens (`@rei/cdr-tokens` 15.0.0) built with Style Dictionary; outputs CSS, SCSS, JS, JSON, types, Figma and iOS (Swift); semantic token schema | ISC | 2026-11-25 | Pattern to follow for EduOS tokens |
| https://github.com/rei/cedar-icons | SVG icon set (`@rei/cedar-icons` 2.6.1, 186 icons) and sprite build | MIT | 2025-10-28 | Reference only; don't copy brand icons |
| https://github.com/rei/rei-cedar-vue-2 | The old Vue 2 library (`@rei/cedar` 12.1.0) | MIT | 2022-09-28 | Not for new work |

**Fit with EduOS.** The EduOS web app is plain JavaScript (an `h()` element helper in `public/app/app.js`) styled with CSS custom properties (`public/app/eduos-visual-system.css`, `app.css`). The mobile and TV apps are Flutter (`mobile/flutter/lib/branding/eduos_brand_theme.dart`). EduOS has no React or Vue, so Cedar's components can't be used as they are, and bringing in Vue for them would add a second UI stack.

**Recommended disposition:** **Adopt practices, not code.** Cedar's useful ideas for EduOS:
- **One token source, many outputs.** Keep semantic tokens (colour roles, spacing, type scale, radii, breakpoints, focus rings, status colours) in one JSON source. Generate the web's CSS custom properties and the Flutter theme constants from it, so the web and the app can't drift apart. Cedar does this with Style Dictionary; EduOS can use a small script.
- **Semantic names over raw values.** For example `--eduos-surface-raised` or `status-danger`, never a hex value in a screen. This also makes the district, private school and homeschool themes, and the existing display preferences (contrast, reading spacing), a matter of swapping token values.
- **Documented components with their accessibility contract.** Cards, status chips, forms, tables and banners, each with keyboard behaviour, focus order, ARIA and colour-contrast notes.
- **Accessibility tests per component.** EduOS already runs axe in the browser smoke test in CI. Cedar's per-component Playwright checks are a pattern for extending that to every shared element.

**Keep EduOS's own identity.** Cedar's palette, type and retail presentation are REI's. Don't take REI marks or other brands' logos: `cedar-icons` includes `brand-rei-ice-axes.svg` and third-party brand icons (GitHub, LinkedIn, TikTok, Facebook, Twitter), which carry trademark terms beyond the MIT code licence.

**Risks / checks**
- If any icon or token file is ever copied, keep the MIT or ISC notice and check each asset's origin. Trademarked brand icons are excluded whatever the code licence says.
- Cedar is maintained for REI.com, so its versions and breaking changes follow REI's needs. EduOS shouldn't depend on it at runtime.
- Tokens alone don't make a UI accessible. Contrast, focus and motion rules need tests on EduOS's own themes.

### 12. diagram-design — agent skill for branded HTML/SVG diagrams

- Repository: https://github.com/cathrynlavery/diagram-design (shallow clone read on 2026-11-28; last commit 2026-11-26).
- Licence: MIT. `THIRD_PARTY_LICENSES.md` lists bundled Tabler icons (MIT) and Simple Icons (CC0). Simple Icons are other companies' logos: CC0 covers the files, not the trademarks.
- It's an agent skill: instructions, HTML templates and small local Python scripts. It produces standalone HTML with inline SVG, with SVG and PNG export.
  - **Diagram types.** There are 52 type references (`skills/diagram-design/references/type-*.md`), including trust boundaries, data flow and lifecycle states.
  - **Imports.** It redraws Mermaid, draw.io, Excalidraw and PlantUML diagrams.
  - **Checks.** It has local lint and render scripts (`lint-render.py`, `lint-skin.py`, `css_property_scan.py`).
- **Privacy, from `PRIVACY.md`.** It has no server, accounts, analytics or telemetry, and brand profiles are kept locally (`~/.diagram-design/profiles/`). But **generated diagrams and templates load Google Fonts** (`fonts.googleapis.com`, `fonts.gstatic.com`), so every viewer's browser contacts Google. PNG export makes the same request from wherever the agent runs, and SVG export keeps the font import. 268 files in the repository reference those hosts. Every font falls back to a system font when the link is removed.

**Fit with EduOS.** EduOS documentation is Markdown in `docs/`. Today it has one Mermaid diagram and no SVG, draw.io, Excalidraw or PlantUML sources, so there's little to import yet. The web app is plain JavaScript and the apps are Flutter. A generated HTML file is a documentation artifact, not an EduOS component. School themes (the branding editor) style each school's apps, not the platform's engineering docs. Diagrams use EduOS's own tokens (OSS-11).

**Recommended disposition:** **A reference for an EduOS-owned diagram practice. Don't install it as a dependency, and don't publish its output unchanged.** What to take from it:
- **Choose the diagram by meaning.** Use a trust-boundary map for a security design, a lifecycle diagram for states, and a data-flow diagram for privacy. This suits EduOS's architecture docs (row security, federation in `OPERATIONS-FEDERATION.md`, EDEN school nodes, the Health Office design in HO-00).
- **One set of tokens for every diagram** (from OSS-11), rather than per-diagram colours.
- **Automatic checks:** contrast, text alternatives, clipping and geometry for any SVG kept in the repo.

**Boundaries**
- **No third-party fonts or assets.** Diagrams kept in EduOS are self-contained: fonts are local or system fonts, and there are no remote `<link>`, `@import` or `<script>`. This applies to docs opened on school networks, and to EDEN nodes that may be offline.
- **Text-first diagrams stay the source.** Diagrams that change often stay as Mermaid in Markdown (easy to diff and review). A rendered SVG is an output, generated from that source, never hand-edited.
- **Imported or generated HTML/SVG is untrusted.** Strip scripts, event handlers and external references before committing, and use no brand logos.
- **No student data in diagrams.** Use synthetic names and ids only.

**Proposed work packages**

| ID | Work package | Priority | Exit evidence |
|---|---|---:|---|
| DD-01 | EduOS diagram standard: which diagram type for which question (trust boundary, data flow, lifecycle, sequence, topology), with worked examples | P1 | `docs/DIAGRAMS.md`; HO-00's data classes and break-glass drawn as the first worked examples |
| DD-02 | Templates for architecture, federation and EDEN node diagrams, as Mermaid sources | P1 | Mermaid templates in `docs/diagrams/`; the federation and EDEN docs each use one |
| DD-03 | Diagrams use the shared design tokens (OSS-11), not their own colours | P1 | A Mermaid theme generated from the token source; no hard-coded colours in committed diagrams |
| DD-04 | Import evaluation: only if non-Mermaid diagrams appear (none today); convert them to Mermaid sources | P2 | A decision note; conversions reviewed like code |
| DD-05 | SVG checks in CI for any committed SVG: text alternative (`<title>`/`aria-label`), contrast, no clipping, no `<script>`, `on*` handlers or external references | P1 | A unit test over `docs/**/*.svg` that fails on any of these. **Static checks delivered** (`test/svg-safety.test.js`, over every committed SVG): name, no script/handlers/`javascript:`/embedded HTML/entities, no external href or `url()`. Contrast and clipping need a renderer and are still open |
| DD-06 | Offline-safe font and asset policy for docs and diagrams: local or system fonts, no remote assets | P1 | Part of DD-05's check: no `fonts.googleapis.com`, `fonts.gstatic.com` or other remote URL in committed diagrams. **Delivered**, plus every `font-family` must end in a generic family (15 diagrams had bare `Arial`; fixed) |
| DD-07 | Docs export and publishing: render Mermaid to SVG at build time for the published docs site or PDF, offline | P2 | A build script and a CI artifact; the published output passes DD-05 |

### 13. Impeccable — agent design-review skill and detector

- Repository: https://github.com/pbakaus/impeccable (`impeccable` 4.12.0; shallow clone read on 2026-11-29; last commit 2026-11-28).
- Licence: **Apache-2.0** (not MIT), with a `NOTICE.md` to keep with any copied code.
- What it is: design commands for coding agents (critique, audit, polish, harden, adapt and others). Product and design conventions are recorded in `PRODUCT.md` and `DESIGN.md`. A Rust detector (`crates/detect`) has 62 deterministic rules, with CLI, JSON, GitHub annotations and SARIF output, plus a live in-browser mode. The native audit guidance (`skill/reference/audit.native.md`) reviews source for SwiftUI, UIKit, Compose, React Native and **Flutter**; the browser detector covers web pages only.

**Security and privacy, checked in the source**
- **Hooks.** Hook configs for Claude Code, Codex, Cursor and others (`plugin/hooks/hooks.json`, `.codex/hooks.json`, `.cursor/hooks.json` and more). They run in the developer's environment.
- **Live mode can launch an agent with every safeguard off.** If no chat session has polled in the last minute, **Apply** runs the `codex` CLI from `PATH` (or `claude`) with `--dangerously-bypass-approvals-and-sandbox` or `--permission-mode bypassPermissions`, inheriting the environment. The prompt carries the edited HTML, nearby text, the page URL and source paths (README, "Live mode"). `IMPECCABLE_LIVE_COPY_AGENT=chat` keeps Apply in the chat session. Applying edits also runs the repo's `impeccable:manual-edit-validate` script with the user's permissions.
- **Network.** The skill calls `api.impeccable.style`, and also has account features for critiques and uploads (`crates/account`).
  - Starting a new design **always fetches visual directions** from its catalog, even with telemetry off.
  - Telemetry (which directions were shown and picked) is off with `DO_NOT_TRACK=1`, `npx impeccable telemetry off` or `"telemetry": false` in `.impeccable/config.json`.
  - The README says project names, files, code and `PRODUCT.md` are never sent. That's the author's statement, not something verified here.

**Fit with EduOS.** This overlaps the work packages already recorded:
- UI-01 to UI-05 (from Hallmark), the design standards, presets, CI gate, safe redesign and token parity;
- OSS-11 (from Cedar), the token source;
- ENG-03 and ENG-04 (from Ponytail), the review standard and the hook review.

Its distinct value is a **written review vocabulary**, a **native (Flutter) audit checklist**, and a **detector that reports in SARIF**, which EduOS's CI already surfaces through code scanning. EduOS's web app is plain JavaScript with CSS custom properties, and its apps are Flutter.

**Recommended disposition: controlled adoption as a reference. Don't install the plugin or its hooks, and don't use live mode.** The IMP items below are an index onto the existing work packages, so the design work stays one initiative. Two are new.

| ID | Work package | Delivered by | Priority |
|---|---|---|---:|
| IMP-01 | EduOS UI/UX design governance | **UI-01** (design standards), with ENG-03 for review | P0 |
| IMP-02 | Document the existing design system and tokens (EduOS's own `PRODUCT.md`/`DESIGN.md` equivalent) | **OSS-11** token source plus the UI-01 document | P0 |
| IMP-03 | Audit the student, parent and teacher interfaces | **UI-01** worked audit, using the UI-03 gate's findings | P1 |
| IMP-04 | Audit the Flutter apps: semantics, text scaling, touch targets, platform conventions, adaptive layouts | **New: IMP-04** checklist adapted from `audit.native.md`, written into EduOS docs and run against each role's screens | P1 |
| IMP-05 | Automated design checks in CI | **UI-03**, plus **new: IMP-05**: evaluate running the detector in CI only (pinned version, no network, telemetry off, against synthetic pages), with SARIF to code scanning | P1 |
| IMP-06 | Accessibility and responsive behaviour | **UI-03** gate and CMP-02 | P1 |
| IMP-07 | Controlled design review in the PR workflow | **UI-04** checklist and ENG-03 headings | P1 |
| IMP-08 | School and district theme constraints | **UI-02** presets on the existing branding editor (AA gate, draft, publish and restore) | P1 |
| IMP-09 | Security review of hooks, CLI and live mode | **ENG-04**, with Impeccable's hooks, the live-mode bypass fallback and its network calls named explicitly | P0 |

**Boundaries**
- No Impeccable hooks, MCP server or live mode in EduOS development environments until ENG-04 approves them.
- Never on production containers, school nodes, or any machine with student data.
- If the detector is adopted (IMP-05), it runs in CI only, pinned to a version, with outbound network blocked, `DO_NOT_TRACK=1` and telemetry off, against pages rendered from synthetic data.
- No student records, district content or credentials go to `api.impeccable.style` or any other outside service.
- Copied rule text or code keeps the Apache-2.0 licence and the `NOTICE.md`.

### 14. Storytold — the "Craft" desktop applications (WordCraft, PdfCraft, CADCraft, ArtCraft)

Storytold publishes a family of open-source Rust applications: WordCraft, PdfCraft, CADCraft, ArtCraft, PhotoCraft, VectorCraft, DesignCraft, DeckCraft and others. The technical audit below covers the four the first-pass review ranked highest. Each repository was cloned shallowly on 2026-11-29. Dependency licences and security advisories still need `cargo deny` / `cargo audit` runs (not done here).

| | WordCraft | PdfCraft | CADCraft | ArtCraft |
|---|---|---|---|---|
| What | Word processor: DOCX, track changes, references | PDF viewing, editing, forms, annotations | 2D/3D CAD: DXF, DWG R13–2018, SVG/PNG export | AI image, video, audio and 3D creation |
| Licence (files) | MIT OR Apache-2.0, `NOTICE`, `ATTRIBUTION.md` | MIT OR Apache-2.0, `NOTICE`, `ATTRIBUTION.toml`, `LICENSES.toml` | MIT OR Apache-2.0, `NOTICE`, bundled `licenses/` | MIT OR Apache-2.0, `NOTICE` |
| Stated maturity | **alpha** (README) | **alpha**; about 57% of tracked features (README, Oct 2026) | **early development** (README badge) | not stated; actively developed |
| Size | 15 workspace crates; 894 crates in `Cargo.lock` | 34; 981 | 10; 738 | 8 Rust crates plus a TypeScript frontend; 1,114 |
| Tests | about 5,900 `#[test]` | about 9,600 | about 5,300 | about 5,300 |
| Releases | 23 tags | 26 tags | 25 tags | 30 tags |
| Last commit | 2026-11-29 | 2026-11-29 | 2026-11-29 | 2026-11-28 |
| Dependency policy | none in repo | `deny.toml` present | none in repo | none in repo |
| Network | no hosted service found | the UI says it works offline, with "no telemetry, no account, and no cloud processing unless you add a provider" | none found | **the product is outside AI providers** (below) |
| Agent interface | an `mcp` crate | none found | an `mcp` crate | none found |

**ArtCraft's provider clients** (`crates/api_clients`): fal, GMI Cloud, Grok, Midjourney, OpenAI Sora, World Labs, Kinovi, and ArtCraft's own service. Several are **consumer or web clients** (`grok_consumer_client`, `worldlabs_consumer_client`, `kinovi_web_client`), not only paid APIs. Using consumer accounts this way may breach those services' terms. It would also send students' prompts and media to companies the district has no agreement with.

**Fit with EduOS**
- These are desktop applications (Rust, egui, native file formats). They aren't EduOS components, and can't be embedded in the web app or the Flutter apps.
- The realistic integration is the one EduOS already uses for outside tools. Files move through EduOS assignments and media storage: uploaded, ClamAV-scanned and retained by district policy. EduOS stays the system of record for who may see what, and for teacher review and grades.
- The applications run on district-managed devices or in an isolated lab.

**Recommended disposition**
- **WordCraft, PdfCraft and CADCraft: watch, then pilot later.** All three call themselves alpha or early-stage, so they aren't ready for classrooms now. Revisit when a release says it's stable. Then run a supervised pilot on district-managed devices with synthetic files, after licence, dependency and advisory checks (`cargo deny`, `cargo audit`) and an accessibility review. CADCraft joins the STEM/CTE lab evaluation already recorded for text-to-cad (§9, OSS-09). DWG support needs a legal check: DWG is Autodesk's proprietary format and trademark.
- **ArtCraft: not adopted.** It's built around outside generative-AI providers, including consumer-account clients. For learners, that's unapproved third-party data sharing. It could only be reconsidered with a district-approved, contracted provider, and under the AI governance EduOS applies to Christie.
- **Craft Anything** (self-described early alpha) and the other Crafts: not reviewed in depth. They're for developer research only.
- **The names and logos** (ArtCraft, the "Craft" marks, the Storyteller app IDs) aren't licensed by the code licence. EduOS doesn't use them.

| ID | Work package | Priority | Exit evidence |
|---|---|---:|---|
| SC-01 | Licence, dependency and advisory audit of any Craft app before a pilot: `cargo deny` (licences, bans, sources) and `cargo audit` on the release being piloted; NOTICE and attribution kept | P0 (before any pilot) | Audit report per app; no copyleft or unknown licences in the shipped binary; advisories triaged |
| SC-02 | Pilot design: district-managed devices or an isolated lab; files only through EduOS assignments and media storage (ClamAV, retention); no MCP or agent access for learners | P1 (when a stable release exists) | Pilot plan approved by the district; MCP disabled on learner devices |
| SC-03 | WordCraft/PdfCraft classroom pilot (documents, PDF forms), with synthetic files first | P2 | Pilot findings, including accessibility (screen reader, keyboard) |
| SC-05 | CADCraft in the STEM/CTE lab evaluation (with OSS-09), including a legal check on DWG | P2 | Folded into the OSS-09 proof of concept |
| SC-06 | AI-provider governance for any creative tool: only district-contracted providers, no consumer accounts, no student data to outside models | P0 (policy) | Written rule in the AI governance docs; ArtCraft stays excluded until met |

The first-pass items SC-04 (PhotoCraft and VectorCraft) and SC-07 to SC-10 (offline EDEN deployment, assignment and grading integration, cross-platform testing) wait for SC-02's pilot design and a stable release. They aren't scheduled.

### 15. OpenAI Whisper — speech recognition model

- Repository: https://github.com/openai/whisper (shallow clone read on 2026-11-29; last commit 2026-08-31).
- **Licence:** MIT. The README says the "code and model weights are released under the MIT License".
- **What it does:** multilingual speech-to-text, translation of speech into English, language identification, and segment and word timestamps. It's a Python and PyTorch package.
- **Model sizes** (README): tiny 39 M parameters at about 1 GB of VRAM, up to large at 1.55 B and about 10 GB. **`turbo`** (809 M, about 6 GB) is the default. It's "not trained for translation tasks" and returns the original language even when asked to translate, so translation needs `medium` or `large`.

**The model card's own cautions**, which shape EduOS's design:
- **Hallucination.** The model can produce "texts that are not actually spoken in the audio input", and repeated text.
- **Uneven accuracy.** It performs unevenly across languages, with lower accuracy for low-resource languages, and disparate accuracy across accents and demographic groups.
- **Consent.** It cautions against transcribing "recordings of individuals taken without their consent".
- **Classification and decisions.** It warns against "any kind of subjective classification", and against "use in high-risk domains like decision-making contexts".

**Fit with EduOS.** EduOS has no speech features today; its "captions" are photo captions in Student History. It's a Node service, so Whisper would run as a **separate, district-hosted transcription service**: in district infrastructure or on an EDEN school node. EduOS calls it, and it never calls out. Running Python and PyTorch on school nodes is heavy. A C/C++ port such as whisper.cpp may suit CPU-only nodes better; that's to be evaluated in SPEECH-02, not assumed. Audio and transcripts reuse EduOS's media storage (ClamAV, retention and legal holds) and the existing consent patterns.

**Recommended disposition: a strong candidate. Design first (SPEECH-01 and SPEECH-08), then a controlled pilot.** Hard rules:
- **A transcript is a draft.** A person reviews and corrects it before it becomes a record, a caption or anything shared, and it's labelled as machine-made until then.
- **No speaker identification, voiceprints or voice-based inference** (identity, emotion, age, accent, "engagement"). That's the same line as the blocked capabilities: no biometric identification or profiling of minors. Voice recordings may count as biometric or sensitive data under some state laws, so that needs legal review. This is a caution, not a compliance claim.
- **Never an input to grades, discipline, attendance or any other consequential decision**, as the model card says.
- **Consent before recording**, under district policy. No ambient or always-on classroom listening. A person starts and stops every recording.
- **Audio stays on district-controlled infrastructure.** No outside transcription provider unless the district contracts it, and EduOS never sends audio to one by default.
- **Accuracy is measured per language** (SPEECH-10) before a language is offered. Low-accuracy languages are labelled, or not offered.

| ID | Work package | Priority | Exit evidence |
|---|---|---:|---|
| SPEECH-01 | Speech service architecture: a district-hosted transcription service behind EduOS (authentication, a job queue, no outbound calls), with a replaceable engine interface | P0 | Design doc with threat model, approved before code (like HO-00) |
| SPEECH-08 | Consent, retention and access: who may record whom, consent records, retention per type, legal holds, read logging; no voice biometrics | P0 | Part of the SPEECH-01 doc; RLS and definer design reviewed |
| SPEECH-02 | Engine evaluation: Whisper (PyTorch) against a CPU-friendly port on district hardware and EDEN nodes; model size per use | P1 | Benchmark report: speed, memory, accuracy on synthetic and consented test audio |
| SPEECH-10 | Accuracy per language and accent, with a minimum bar to offer a language | P1 | Word-error-rate report per language; the offered list follows from it |
| SPEECH-09 | Transcript review and correction: the draft label, an editor, who approved it | P1 | Correction UI; nothing is published unreviewed |
| SPEECH-04 | Teacher voice-to-text (notes, announcement drafts), the first pilot | P1 | Pilot with teachers' own voices only |
| SPEECH-06 | Captions for teacher-made lesson recordings, reviewed before publishing | P1 | Caption files (WebVTT) attached to media after review |
| SPEECH-05 | Learner speech-to-text as an accommodation, with family consent | P1 | Accommodation setting; on-device or district-node only |
| SPEECH-03 | Offline transcription on EDEN nodes | P2 | Follows SPEECH-02's engine choice |
| SPEECH-07 | Translation drafts (needs `medium`/`large`, not `turbo`), clearly labelled, reviewed before use with families | P2 | Follows SPEECH-10 |

The order is to design (01, 08), evaluate (02, 10), then pilot teachers' own voice first (04, 06, 09), before any learner audio (05) or translation (07).


### 16. Graphify — developer-only engineering knowledge graph

- Repository: https://github.com/Graphify-Labs/graphify
- Reviewed ref: `v8`, commit `5d962d2da8a9d8f50d632aaa8686d63dcf2450ff`, package `graphifyy 0.9.123` (2026-11-29).
- **License:** top-level Apache-2.0, with prior portions retained under MIT; `LICENSE`, `LICENSE-MIT`, and `NOTICE` must be reviewed together.
- **Dependency posture:** committed `uv.lock` with 204 package records; optional extras cover MCP/HTTP, graph databases, document/media formats, model providers, and additional parsers. No generated SBOM or complete third-party license report was found in the reviewed tree.
- **Security CI:** Python 3.11–3.14 test jobs passed on the reviewed commit. The security job's overall status was green because Bandit and pip-audit use `continue-on-error`; Bandit reported 5 high, 8 medium and 128 low findings. pip-audit failed before producing a complete dependency result because it could not find `graphifyy (0.9.123)` on PyPI. See [the upstream job log](https://github.com/Graphify-Labs/graphify/actions/runs/46187306547/job/141109977448).
- **Material risks:** semantic extraction can send source/document content to configured model providers; optional HTTP MCP can be exposed on wildcard interfaces without authentication if configured that way; installer/Git hooks modify local developer configuration and can trigger rebuilds; secret redaction is pattern-based, not a guarantee; untrusted XML parser findings require triage.
- **Positive controls:** code AST extraction is local and deterministic; explicit URL ingestion has SSRF/redirect/size protections; stdio is the default MCP transport; graph path validation constrains MCP graph access to `graphify-out/`.

**Recommended disposition: conditional developer-only evaluation; not approved for production, EDEN school nodes, learner devices, or student/family data.** The first pilot must use a sanitized local repository, AST-only extraction, no URL ingestion, no hooks, no HTTP/network MCP, and outbound network blocked. Do not send source or documentation to an external semantic provider.

| ID | Work package | Priority | Exit evidence |
|---|---|---:|---|
| GRAPH-01 | License, dependency/SBOM, security, and data-flow review | P0 before any adoption | Standalone review report; SBOM and license inventory; complete vulnerability scan; Bandit triage; approved data-flow boundary |
| GRAPH-02 | Sanitized repository-only knowledge-graph proof of concept | P0 | Disposable local run, AST-only, no egress, source-linked results and verified exclusions |
| GRAPH-03 | API, database, migration, and test relationship mapping | P0 | Manually verified traceability sample |
| GRAPH-04 | RLS and authorization dependency analysis | P0 | Review aid validated against source and runtime-role tests; never treated as proof of access control |
| GRAPH-05 | EDEN and Master Control architecture graph | P1 | Approved technical-only corpus and diagrams |
| GRAPH-06 | Internal engineering wiki and architecture reports | P1 | Source-linked, reviewed, stale-data-labelled outputs |
| GRAPH-07 | Developer-only local stdio MCP evaluation | P1 | ENG-04 review, explicit opt-in, no network listener |
| GRAPH-08 | Incremental refresh and stale-graph detection | P1 | Rebuild/update correctness and provenance tests |
| GRAPH-09 | CI change-impact summaries | P1 | Pinned, bounded, offline/synthetic CI experiment |
| GRAPH-10 | District-approved knowledge graph architecture | P2 | Separate privacy, security, legal, data-governance, and operations approval |

**GRAPH-01 status:** static review and upstream CI-log inspection are documented in `eduos/docs/GRAPHIFY-SECURITY-REVIEW-2026-11-29.md`. The work package remains **incomplete / adoption hold** until the executable SBOM, license, and vulnerability evidence is produced and all high/medium scanner findings are triaged. This review does not certify Graphify or authorize deployment.


### 8. Astryx — React design system

- Repository: https://github.com/meta/astryx
- Default branch observed: `main`; repository is public and not archived at time of review.
- License declared in the root `package.json`: MIT (retain required copyright and license notices for any reuse).
- README describes Astryx as **currently in beta**, built on React 19+ and StyleX.
- The project describes 150+ accessible React components, theme packages, a CLI, Storybook, and design patterns. The root build script covers core, themes, charts, rich text, native, and other packages; the README states that charts and Vega packages are published only under a canary dist-tag, not as stable releases.

**Current EduOS compatibility findings**

- EduOS's production web/PWA is plain JavaScript with a custom `h()` element helper and CSS custom properties; it is not a React application.
- EduOS also ships a separate Flutter application for phones, tablets, and desktop.
- EduOS already has a single JSON design-token source at `design-tokens/eduos-tokens.json`, with a generator for web CSS and Flutter theme output (`scripts/build-tokens.mjs`).
- The existing school branding model already supports scoped branding, published themes, typography, appearance, tile presets and overrides, live previews, and contrast validation. Its API-side publish gate must remain authoritative.
- The 2026-11-29 best-practices roadmap already defines UI-01 design governance, UI-02 the school/district theme generator, and UI-03 responsive/accessibility quality gates.

**Potential EduOS value**

- Reference material for component API consistency, accessible interaction patterns, composable primitives, theme organization, documentation, and design-system tooling.
- A source of test cases and design-review questions for EduOS-owned web and Flutter components.
- Inspiration for the theme generator's preview and token-authoring experience, provided district policy continues to control locked tokens and scope.

**Compatibility and operational risks**

- Astryx React components cannot be imported into the current plain-JavaScript frontend without introducing React and a second UI runtime.
- Its StyleX-based package build and React 19 peer dependency would add runtime, build, dependency, and maintenance surface that is not justified for a design-reference use case.
- Astryx's React Native package does not replace EduOS's Flutter application; adopting it would create a third client technology rather than improve web/Flutter parity.
- Beta status and canary-only chart packages are unsuitable grounds for a production-wide dependency decision.
- Astryx themes are not a substitute for EduOS's district-locked token precedence, tenant-scoped branding, server-side contrast gate, or generated web/Flutter token parity.

**Recommended disposition:** **Reference and selectively adopt practices; do not integrate Astryx runtime components or migrate EduOS to React as part of the school-theme-generator work.**

**Implementation direction**
1. Keep `design-tokens/eduos-tokens.json` as the sole source of truth and retain generated CSS/Flutter outputs.
2. Use Astryx as a review reference when defining EduOS-owned component conventions and accessibility acceptance criteria.
3. Extend the existing EduOS theme generator rather than replacing it: preserve district-locked tokens, school-level permitted choices, and separate homeschool/private-school scopes.
4. Keep all contrast validation and publish authorization on the server; client previews are advisory only.
5. If a future React rewrite is proposed independently, require a separate architecture decision covering migration scope, coexistence, bundle/performance impact, accessibility parity, Flutter parity, security review, rollback, and beta-to-stable dependency maturity.

**Decision:** No Astryx package installed, no external source copied, and no production code or deployment changed by this evaluation.

### 17. OpenBoard — interactive whiteboard for teachers

- Repository: https://github.com/OpenBoard-org/OpenBoard (shallow clone read on 2026-12-06; last commit 2026-12-04; `version.txt` 1.7.8 rc, latest stable 1.7.7).
- **Licence:** GPL-3.0 (`LICENSE`, `COPYRIGHT`).
- **What it does:** a desktop whiteboard for classrooms: pens, shapes, pages, PDF and image import, interactive web widgets, a built-in browser, and screen-plus-microphone recording ("podcasts"). The README lists installers for Windows 10+, macOS 12+ and Debian 12, in 35 languages.
- **Network use found in the source:** an update check against `http://www.openboard.ch/update.json`, the built-in browser (Qt WebEngine), and an optional "publish podcast to YouTube" setting (`PublishToYouTube`, off by default; it targets a retired Google login API).

**Fit with EduOS.** OpenBoard is a C++/Qt desktop application. It can't run inside the EduOS web app or the Flutter apps, and EduOS doesn't build, ship or modify it, so GPL-3.0 places no obligation on EduOS code. It holds no student records and needs no EduOS data. It runs on the teacher's computer.

**How it reaches the teacher toolbox.** EduOS already has the place for this: the district app catalog (`apps`, db/010), with each app shown to chosen roles through `app_assignments.roles`. No EduOS code change is needed. A district IT admin adds it to the catalog:

| Field | Value |
|---|---|
| Name / vendor | OpenBoard / OpenBoard (open-source community) |
| Category | Whiteboard |
| Launch URL | `https://github.com/OpenBoard-org/OpenBoard/wiki/Downloads` |
| Integration type | `link` (no sign-in, no roster, no LTI) |
| Data sharing scope | `none` |
| Assignment | district or school scope, roles `teacher` (add `principal` if wanted) |

District IT installs the pinned stable release on district-managed teacher computers rather than teachers installing it themselves.

**Recommended disposition: approved as a teacher tool, through the app catalog, with these device settings:**
- **Recording stays off by default** (screen and microphone). Recording a lesson that includes students follows the district's consent policy, and recordings that are kept go into EduOS media storage (ClamAV, retention), not to YouTube or personal accounts. Keep `PublishToYouTube` off.
- **The update check runs over plain HTTP.** IT pins versions and updates through device management instead.
- **The built-in browser** is an ordinary browser: the district's web filtering applies to it as to any other.
- **Accessibility** wasn't reviewed here (screen reader and keyboard use of the board). Check it before recommending OpenBoard as the only whiteboard option.

**Decision:** No OpenBoard code copied or installed, and no EduOS code or deployment changed by this evaluation. Adding the catalog entry is a per-district admin action.
