# Changelog

All notable changes after the 37.7.4 package baseline are recorded here. The
entries under **Unreleased** describe changes merged to `main`; they are not a
claim that a new package release has been published or deployed. The package
and Flutter app versions remain 37.7.4 and 37.7.4+370704 respectively.

## Unreleased

### Added
- Current attendance read model, grade-integrity protections, and assignment co-teachers.
- Health Office school-boundary enforcement, day-list read guards, and concurrent-edit protection.
- School-local date handling, district location/time-zone data, and push-device delivery support.
- Transportation foundations for active-run GPS, ETA alerts, substitute coverage, and reunification handoffs.
- Counselor intervention records and digest workflows.
- Teacher schedule collision prevention.
- Classroom-media metadata, explicit participant records, and guardian consent history. These are foundations only; upload, storage, scanning, delivery, and publication are not enabled by these migrations.
- Teacher guest-speaker screening, approval, visitor verification, visit-bound digital pass, and emergency visitor accountability requirements.
- OBS Studio integration architecture, local-recording design, synthetic policy-gate contract tests, and a district approval checklist. No OBS runtime recording, upload, streaming, playback, or publication integration is enabled.

### Changed
- Staff contact search and paging, substitute-coverage workflows, counselor workflows, and additional web/Flutter operating experiences.
- District operational coverage and notification digests.
- Roadmap and release-readiness evidence through the 5 December 2026 main-branch audit.

### Fixed
- Webhook delivery ceiling test coverage and guardian-release integration-test synchronization.
- Exchange gateway PII assertion now distinguishes the report payload from its opaque cryptographic signature (pending PR #385 CI and merge).

## 37.7.4

See [RELEASE-NOTES-37.7.4.md](RELEASE-NOTES-37.7.4.md) for the weather-warning Update/Cancel behavior, decision-race handling, and related tests.
