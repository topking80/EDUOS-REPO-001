# Route test gaps (2026-12-07)

Found by matching every `app.<verb>("/path")` in `src/` (1,098 paths) against the paths the tests call. A path listed here has no test that requests it. The match is by path text, so a route reached only through a variable path (`${path}`) is skipped, and a test that builds the URL in an unusual way could be missed. Recheck before trusting a line.

Covered on this date by `test/integration/pickup-safety-controls.test.js`: pick-up adult revoke, early-dismissal cancel, restriction lift, release refusal, accountability board, incident cancel, reunification manifest.

126 paths remain.

## By file

### `src/master-control/app.js` (49)

- `GET /mc/api/audit`
- `GET /mc/api/audit/verify`
- `GET /mc/api/catalog`
- `GET /mc/api/check`
- `GET /mc/api/districts/:id/policy-bundles`
- `GET /mc/api/exchange-agreements`
- `GET /mc/api/exchange-agreements/:id/deliveries`
- `GET /mc/api/exchange-agreements/:id/terms`
- `GET /mc/api/exchange-deliveries/:id`
- `GET /mc/api/exchange/datasets`
- `GET /mc/api/identity-providers`
- `GET /mc/api/incidents`
- `GET /mc/api/invitations`
- `GET /mc/api/nodes`
- `GET /mc/api/nodes/:id`
- `GET /mc/api/operators/review`
- `GET /mc/api/policies/:id/resolve`
- `GET /mc/api/policy-releases`
- `GET /mc/api/policy-signing-key`
- `GET /mc/api/security/alerts`
- `GET /mc/api/signing-keys`
- `GET /mc/healthz`
- `POST /mc/api/assignments`
- `POST /mc/api/assignments/:id/revoke`
- `POST /mc/api/delegations`
- `POST /mc/api/delegations/:id/revoke`
- `POST /mc/api/exchange-agreements`
- `POST /mc/api/exchange-agreements/:id/approve`
- `POST /mc/api/exchange-agreements/:id/deliveries`
- `POST /mc/api/exchange-agreements/:id/revoke`
- `POST /mc/api/exchange-agreements/:id/rotate-key`
- `POST /mc/api/identity-providers`
- `POST /mc/api/identity-providers/:id/status`
- `POST /mc/api/incidents`
- `POST /mc/api/incidents/:id/close`
- `POST /mc/api/invitations`
- `POST /mc/api/invitations/:id/revoke`
- `POST /mc/api/nodes`
- `POST /mc/api/nodes/:id/close`
- `POST /mc/api/operators/:id/disable`
- `POST /mc/api/operators/:id/enable`
- `POST /mc/api/operators/:id/sign-out`
- `POST /mc/api/policy-bundles/:id/acknowledge`
- `POST /mc/api/policy-releases`
- `POST /mc/api/policy-releases/:id/promote`
- `POST /mc/api/policy-releases/:id/rollback`
- `POST /mc/api/policy-settings`
- `POST /mc/api/signing-keys/:fp/revoke`
- `POST /mc/auth/logout`

### `src/server.js` (8)

- `DELETE /api/rosters/:teacherUserId/:studentId`
- `GET /api/eden/tier`
- `GET /api/family/contacts`
- `PATCH /api/cases/:caseId`
- `POST /api/access-requests/:requestId/revoke`
- `POST /api/cases/:caseId/notes`
- `POST /api/family/messages/:messageId/read`
- `POST /api/guardian-invitations/:invitationId/revoke`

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
