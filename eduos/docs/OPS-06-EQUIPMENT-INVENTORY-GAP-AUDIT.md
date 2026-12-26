# OPS-06 — Equipment and asset inventory gap audit

**Status:** source audit at main `d8bde5a0b39151f0087c93fa8375cee735583879` (2026-12-26 UTC), Batch J47. OPS-06 remains **Partial**. No database, role, API or client implementation changes. Release HOLD.

## Existing scope and evidence

The school register supports equipment identity, unique case-insensitive tag per school, category, location, condition, in-service/in-repair/retired status and permanent retirement. Maintenance and school leadership maintain their school; district roles read the district. Assume a district owns more than 2,000 assets across multiple schools; retired records continue accumulating.

| Capability | Current source and evidence |
|---|---|
| Register, move, re-grade, retire | [Schema and retirement guard](../db/245_school_assets.sql#L8-L41), [API](../src/school-asset-routes.js#L24-L79), [integration](../test/integration/school-assets.test.js#L59-L81). |
| Role and school restrictions, retired records not deleted | [Forced RLS and restrictive policies](../db/245_school_assets.sql#L43-L65), [runtime grants](../db/runtime_grants.template.sql#L363-L368), [API/direct SQL negatives](../test/integration/school-assets.test.js#L84-L137). All three named OPS-06 tests passed on [main CI shard 1](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51897149918/job/160451866135). |
| Web and native Flutter | [Web register](../public/app/app.js#L12784-L12838), [native register](../mobile/flutter/lib/ui/screens/school_assets_screen.dart#L193-L270), [principal and VP widget tests](../mobile/flutter/test/operations_screens_test.dart#L190-L260). [Main Flutter CI](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51897149918/job/160451866156) passed 740 tests, two skips, including the named register widgets. The [browser smoke fixture](../test/browser/app-smoke.test.js#L815) supplies an empty asset list, not a large inventory journey. |

The [master roadmap](MASTER-ROADMAP.md#L360) and [backlog](MASTER-ROADMAP-PR-BACKLOG.md#L429) correctly identify existing #434 and #558 and leave broader inventory undefined. [The earlier maintenance audit](MAINTENANCE-BUS-DRIVER-SRO-APPS-AUDIT.md#L31-L41) mentioned asset service history; the current register now covers part, not all, of that historical gap.

## Findings and corrective slices

### 1. Must fix: the district register silently omits equipment after 2,000 rows

- **Concrete case:** SCH-A has 2,001 synthetic assets with sorted tags A-0000 to A-2000, with the last asset in repair and the first 2,000 in service. The superintendent's authorized request must not make the last asset disappear or report zero repairs as a complete count.
- **Root cause:** [GET handler, lines 24–37](../src/school-asset-routes.js#L24-L37) orders by school and lower(tag), then `LIMIT 2000`, returns only `{data}`, without a cursor/count/truncation indicator. [Web fetch](../public/app/app.js#L13029-L13031) and [Web counters](../public/app/app.js#L12833-L12837) use that single response as the whole register. [Flutter loader and counters](../mobile/flutter/lib/ui/screens/school_assets_screen.dart#L199-L215) do the same.
- **Observed synthetic reproduction:** executed the exact fetched GET handler with no import/provider/DB calls, injecting a row adapter that applies the captured SQL limit and district/school/status filters to the 2,001 in-memory fixture. Captured limit 2,000, response keys only `data`, returned 2,000, returned repair count 0 versus fixture repair count 1, recorded audit count 2,000. This is a handler exercise with **stubbed SQL**, not PostgreSQL/RLS runtime evidence. The SQL limit and both clients' counting logic independently establish the source-level failure.
- **Correction:** one bounded paginated listing slice, stable ordering by school and case-insensitive unique tag (or equivalent verified stable key), explicit continuation/loaded count or accurate aggregate counts, accessible next/load-more controls on both clients, preserving the same role/school/status filters on every request. Do not simply remove/increase the ceiling or display partial counts as full inventory. No change to writes or permissions.
- **Acceptance:** real PostgreSQL non-owner runtime suite with 2,001+ assets (including retired/in-repair beyond the first page), multiple schools sharing tags, school/status filters, invalid cursor/limits, another district and unauthorized roles. Verify no duplicates/omissions for unchanged data, explicit retry on page failure, no old-scope results on switch, and counts labelled accurately. Web browser/axe and Flutter tests exercise at least two pages and status visibility. Define concurrent inventory-change semantics without pretending pages are a snapshot. Existing retire/write/negative tests remain unchanged.

### 2. Should fix: a district row cannot identify its school from the displayed fields

The API includes `school_id` and the existing integration test explicitly permits the same tag in another school ([route column projection](../src/school-asset-routes.js#L18), [different-school tag fixture](../test/integration/school-assets.test.js#L60-L81)). Both [Web row](../public/app/app.js#L12827-L12836) and [native row](../mobile/flutter/lib/ui/screens/school_assets_screen.dart#L236-L255) display name/tag/category/location/condition/status, not school. District authorized users can therefore see two otherwise identical projector carts but cannot reliably identify which belongs to SCH-A or SCH-B from that row. Separate display slice: show authorized school name or explicit school scope using existing directory/context data, and test duplicate tags across schools; no cross-district lookup or expanded authority. May be coordinated with, but need not block, pagination.

### 3. Owner decision: asset-to-service-history workflow

The [asset record](../db/245_school_assets.sql#L8-L26) has no work-order link, while [work orders](../db/027_school_operations_consoles.sql#L10-L20) and [parts movement](../db/243_facility_parts.sql#L23-L55) are separate. Code search for `asset_id` together with `school_service_work` or `facility_part_movements` returned zero matches (supporting only, not an exhaustive whole-tree proof). The [existing device registry](../db/108_classroom_devices.sql#L29-L65) remains separate; do not transfer control of classroom devices into OPS-06 or treat parts stock as tagged assets.

Recommended smallest further workflow, **if approved**: authorized school maintenance can associate an existing facilities work order with an asset and view that asset's prior service work, without altering work-order status automatically. Owner/ENG-04 must resolve link/edit authority, handling retired assets, history preservation, whether multiple assets per work order are needed, and district view scope before database or permission changes. No warranties, purchases, barcode hardware, cost, vendor, IoT or life-safety actuation added by this audit; those are separate decisions, not assumed commitments. APP-13 project grouping is a different proposed workflow, not an inventory replacement.

## Verdict and limitations

Prioritize the silent 2,000-row undercount before service-history expansion. Register the above concrete corrective slices in the canonical backlog after independent review and main CI; the roadmap files currently have an active overlapping PR. Preserve existing register features. Do not mark OPS-06 Verified on this audit.

Only inspected the named source files, current-main test sources and named CI logs, plus one synthetic handler/SQL-stub reproduction. No fresh real PostgreSQL, full browser/Flutter, concurrency/load, hardware, or production tests. No actual repair or change in privileges, no real school data. Record actual acceptance for corrective implementation in its own PR.
