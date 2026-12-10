# SAFE-08 contact-check reminders — owner decisions

## Problem and scope

Notify appropriate school leaders when a previously recorded staff verification is no longer current after emergency-contact source data changes. API/job, database, tests and required release notes only. No web or Flutter implementation. No contact values are read or copied into reminders.

## Decisions for the owner

- **Recipients:** staff leaders only. Family confirmation is a separate check; #473 establishes no family reminder channel. Do not notify families.
- **Trigger:** lapsed staff verification, computed from existing contact-change marker/effective-change logic and school-local dates (`eduos_school_today`/existing function). A current verification produces no reminder.
- **Frequency:** at most one reminder per lapsed verification ID. A database key enforces dedupe; job retries are idempotent.
- **Delivery:** existing in-app `notification_outbox` via `enqueueNotifications`; no new channel. Send to active principal/vice-principal memberships at that school.
- **Text:** neutral fixed notice, e.g. “Please check EduOS” / “Open EduOS to review an item.” No student names, contact details, or alarming/blaming words (including “urgent”, “failed”, “overdue”, “warning”, “must”).
- **Data:** ledger stores check/district/school IDs and timestamp only. EDAL detail contains IDs/counts only. Outbox references the check ID and contains no child/contact data.
- **Lifecycle:** only staff verification checks that have lapsed are eligible; family-confirmation checks are not reminders. A later verification is a distinct check and may independently lapse/remind.
- **Execution:** reuse OPS-04 bounded sweep and server timer. No new API endpoint or configurable delivery channel.

## Acceptance

An eligible check is notified once to active school leaders; repeated runs and concurrent retries do not duplicate it. Current checks, family checks, inactive leaders, other schools/districts receive nothing. Direct SQL under the runtime role cannot access or forge ledger entries. School-local date boundary matches contact-check status. All writes are transactional with outbox delivery; errors do not stamp a reminder without a notice.
