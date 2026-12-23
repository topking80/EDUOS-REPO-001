# Route test gaps (2026-12-07)

Found by matching every `app.<verb>("/path")` in `src/` (1,098 paths) against the paths the tests call. A path listed here has no test that requests it. The match is by path text (the Master Control tests add the `/mc/api` prefix in a helper, so its paths are matched without it, and that match is looser: a path also counts as tested if the same text appears in any test), so a route reached only through a variable path (`${path}`) is skipped, and a test that builds the URL in an unusual way could be missed. Recheck before trusting a line.

Covered on this date by `test/integration/server-controls.test.js` (eight `src/server.js` paths: roster removal, access-grant revoke, guardian-invitation revoke, case update and notes, family message read, family contacts, node tier) and by `test/integration/pickup-safety-controls.test.js`: pick-up adult revoke, early-dismissal cancel, restriction lift, release refusal, accountability board, incident cancel, reunification manifest.

75 paths remain.

**Update, 23 December 2026.** The list below is the 7 December snapshot; many paths have been tested since (the private-school ones among them). Re-match before picking one. `POST /api/emergency-access/:id/close`, `GET /api/classroom-media/courses/:courseId/roster` and `GET`/`PUT /api/admin/sro-policy` are now covered in `history-privacy`, `classroom-media-consent` and `server-controls` tests; no fault was found in them.

**Closed, 23 December 2026.** A re-match found 43 of the paths below still untested. All 43 now have integration tests (most in `test/integration/route-gaps.test.js`, the rest beside their domain's fixtures), so the list is history.

The tests found faults, fixed in the same change: notification preferences and phone verification failed on every request; text messages could not be turned on; due-work notices could not be sent to anyone but the sender; a library policy with 0 overdue grace days (the default) was refused; an enrollment inquiry naming another district's school answered 500, as did malformed ids and dates on several routes; a staff handoff could be acknowledged again, moving its time.

## By file

### `src/master-control/app.js` (6)

- `GET /mc/api/exchange/datasets`
- `GET /mc/healthz`
- `POST /mc/api/assignments/:id/revoke`
- `POST /mc/api/nodes/:id/close`
- `POST /mc/api/operators/:id/sign-out`
- `POST /mc/auth/logout`

### `src/private-school-routes.js` (6)

- `GET /api/private-school/audit`
- `PATCH /api/private-school/campuses/:id`
- `POST /api/private-school/calendar/:id/cancel`
- `POST /api/private-school/guardian-links/:id/revoke`
- `POST /api/private-school/invitations/:id/revoke`
- `POST /api/private-school/learners/:id/guardians`

### `src/clubs-sports-routes.js` (5)

- `GET /api/activities/:id/media`
- `GET /api/activities/:id/results`
- `GET /api/events/:id/media`
- `PATCH /api/media/:id/moderation`
- `POST /api/events/:id/result`

### `src/eden/hub.js` (4)

- `GET /api/eden/admin/aggregates`
- `POST /api/eden/admin/bundles/import`
- `POST /api/eden/admin/failovers/:id/end`
- `POST /api/eden/admin/nodes/:id/revoke`

### `src/eden/node.js` (4)

- `GET /api/node/bundles/:kind`
- `GET /api/node/hosting`
- `GET /api/node/outbox/:id`
- `POST /api/node/consent-exceptions/:id/approve`

### `src/homeschool-routes.js` (4)

- `PATCH /api/homeschool/family`
- `POST /api/homeschool/invitations/:id/revoke`
- `POST /api/homeschool/learners/:id/relationships`
- `POST /api/homeschool/relationships/:id/revoke`

### `src/arrival-exception-routes.js` (3)

- `GET /api/arrival/exceptions/:handoffId/history`
- `POST /api/arrival/exceptions/:handoffId/:kind/acknowledge`
- `POST /api/arrival/exceptions/:handoffId/:kind/assign`

### `src/library-circulation-routes.js` (3)

- `GET /api/library/policy`
- `POST /api/library/borrower-cards/lookup`
- `PUT /api/library/policy`

### `src/mesh-routes.js` (3)

- `GET /api/apps-usage`
- `GET /api/schools/directory`
- `PATCH /api/apps/:appId/licenses/:licenseId`

### `src/staff-daily-workspace-routes.js` (3)

- `POST /api/staff-workspace/announcements`
- `POST /api/staff-workspace/handoffs`
- `POST /api/staff-workspace/handoffs/:id/acknowledge`

### `src/admin-routes.js` (2)

- `GET /api/admin/sro-policy`
- `PUT /api/admin/sro-policy`

### `src/enrollment-routes.js` (2)

- `POST /api/enrollment/documents/:id/review`
- `POST /api/enrollment/inquiries`

### `src/learning-resource-routes.js` (2)

- `DELETE /api/resource-collections/:id/items/:resourceId`
- `POST /api/resource-collections/:id/retire`

### `src/learning-routes.js` (2)

- `GET /api/learning/approvals`
- `GET /api/learning/standards`

### `src/library-intelligence-routes.js` (2)

- `GET /api/library/intelligence/overview`
- `GET /api/library/intelligence/recommendations`

### `src/notify-routes.js` (2)

- `GET /api/me/notification-preferences`
- `PUT /api/me/notification-preferences`

### `src/portfolio-routes.js` (2)

- `POST /api/portfolio/claims/:id/withdraw`
- `POST /api/portfolio/library/:id/archive`

### `src/school-operations-automation-routes.js` (2)

- `POST /api/school-operations/schedules/:id/active`
- `POST /api/school-operations/schedules/run-due`

### `src/activity-operations-routes.js` (1)

- `GET /api/my/club-approvals`

### `src/arrival-routes.js` (1)

- `GET /api/arrival/reconciliation`

### `src/branding-routes.js` (1)

- `GET /api/branding/scopes`

### `src/christie-routes.js` (1)

- `POST /api/christie/sessions/:id/end`

### `src/classroom-media-routes.js` (1)

- `GET /api/classroom-media/courses/:courseId/roster`

### `src/classroom-ops-routes.js` (1)

- `POST /api/schools/bell-schedules/:id/archive`

### `src/coaching-routes.js` (1)

- `POST /api/coaching/plans/:id/archive`

### `src/commerce-routes.js` (1)

- `POST /api/commerce/providers/:processor/webhook-endpoint/rotate`

### `src/comms-routes.js` (1)

- `POST /api/comms/announcements/:id/remove`

### `src/day-planner-routes.js` (1)

- `POST /api/course-meeting-changes/:id/withdraw`

### `src/history-privacy-routes.js` (1)

- `POST /api/emergency-access/:id/close`

### `src/homeschool-reading-routes.js` (1)

- `PATCH /api/homeschool/reading/:id`

### `src/library-routes.js` (1)

- `POST /api/library/requests/:id/status`

### `src/marketplace-routes.js` (1)

- `POST /api/marketplace/listings/:id/status`

### `src/private-school-academics-routes.js` (1)

- `POST /api/private-school/classes/:id/roster/:learnerId/remove`

### `src/school-operations-notification-routes.js` (1)

- `POST /api/school-operations/notifications/dispatch-due`

### `src/sports-sharing-routes.js` (1)

- `POST /api/activities/:id/links/:service/remove`

### `src/unified-school-operations-routes.js` (1)

- `POST /api/school-operations/:domain/:id/assign`
