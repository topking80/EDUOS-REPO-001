# COX-01 Classroom Exchange: physical lots pilot

Classroom Exchange helps two participating schools in one district transfer a whole lot of free books, classroom supplies or furniture. It is separate from the app-vendor Marketplace, purchasing, enrollment and inventory.

## First release

- Off everywhere until a district superintendent enables specific schools in **Classroom Exchange → School participation**. This is an in-app setting; applying the migration enables no schools. Turning a school off hides its listings/requests from both sides and prevents new lifecycle actions involving it. Records are retained. The first cohort needs at least two enabled schools in the same district.
- A teacher or principal with an active school membership saves a draft, declares teacher or school ownership and attests that the listed item is safe and can be released. A different active principal at the listing school must publish or return it. A draft or returned listing can be edited, returning to draft review. An available lot cannot be materially edited. A principal may withdraw it once it has no live reservation.
- A teacher or principal at another enabled school asks for the whole lot. A principal at the offering school reserves it. Reservation holds an unconfirmed lot for 48 hours. Either the claimant or an offering principal can cancel an unconfirmed request/reservation; an expired unconfirmed reservation releases the lot. After the first school confirms physical pickup, the app holds the lot until the other school confirms. Escalate a disputed or stalled pickup to the district before changing the record. One person cannot confirm both sides.
- Browser only in this slice. Use the signed-in app's **Classroom Exchange** tab (under **More** on a phone). The Browse, My listings, Requests and Review views are role-specific.
- No money, seller fees, payments, swaps, digital files, photos, shipping, personal messaging or third-party services. Pupils, families, vendors, unverified roles and other districts cannot participate. Cross-district, private school and homeschool exchange are not included.

## Data and authorization

`358_classroom_exchange.sql` adds participation, lot, claim and append-only event tables with forced RLS. The runtime role has no raw access to them. The existing transaction context and live membership checks authorize the three definer entry points; the read projection does not disclose staff IDs or private contacts. Enablement is district-specific; lot/claim references are tenant-bound. State-changing routes require session, CSRF and per-account limits. The database serializes lot mutations and accepts a command key once per actor; clients must reuse the same key when deliberately retrying the same command. A key is not a credential or a grant.

There is no description or media field. The item title accepts plain text with restrictive syntax and blocks basic contact/link and prohibited-item indicators. That check is not a content classifier. Before publishing, the approver verifies the actual item is safe, eligible and free of private information. Never list a recalled or unsafe item, weapon, chemical, medicine, food, student record or data-bearing/controlled device. Do not use the title or audit trail as a contact directory. Use the offering school's existing staff channels for pickup.

## Pilot check

From `eduos/`, run `EDUOS_TEST_PG_URL=… node --test test/integration/classroom-exchange.test.js` against a disposable PostgreSQL superuser connection. The harness creates isolated databases and signed-in synthetic users. It exercises opt-in, draft/review and safe projection, competing reservations, confirmation and expiry/cancellation, permission changes, direct runtime-role denial, and (when Chrome is available) the signed-in web workflow at phone width. Before enabling a real school, review scope and data retention, nominate a district support owner, and exercise the school's normal asset-release process. Disable the schools to stop access without destroying evidence; do not drop the new tables to roll back a pilot.

Follow-ups needing separate approval: physical swaps and wanted posts; licensable digital lessons; controlled institutional purchasing / eligible teacher sales; and an opt-in network across districts.
