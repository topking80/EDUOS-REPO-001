# ENG-05 — Claude queue C19–C36: family parity, school operations and Master Control audit

**Status:** source audit at main `0e926b37`, 1 January 2027. Nothing is built, approved or released by this document. Release remains **HOLD** ([LIVE-01](LIVE-01-RELEASE-CANDIDATE.md)).

**Test evidence:** the last main run read for this audit is on `a77d074c`, before the translation server merged: 2,112 PostgreSQL integration tests passed with none failed or skipped, and the unit, browser and Flutter jobs passed (iOS skipped). Nothing was run on real school data, staging, a Dell or a physical phone.

This fills the gaps the [assignment reconciliation](ENG-05-GITHUB-AI-WORKFORCE.md#assignment-reconciliation) leaves open: the C25–C30 audits and the C31–C36 ID mapping. It adds no new permanent IDs.

## C19–C24 family applications (APP-02, I18N-01)

- **Appointments:** server, web and phone are merged (#1385 to #1390). A device check and a record retention period remain.
- **Translation setup:** the server is merged (#1393). The web and phone screens are in #1395. No external translation provider is used and nothing is translated.
- **Parent features on the web and not yet on the phone:** who looked at a history and releasing records (#1398), team pages and game film (#1399). After those two: history copy download, wallet credentials, photo and document uploads with sports physicals (needs a file picker, a new dependency for the owner to approve), school apps, preservation fund gifts, and starting a homeschool or registering a private school.
- **Main website only:** accepting a guardian invitation and support plans.
- **Phone only:** a parent Schedule tab.
- Finance screens exist on both; finance across several children was not retested.

## C25–C30 school operations

| ID | Finding | What is left |
| --- | --- | --- |
| OPS-01 | The listing defect in the [gap audit](OPS-01-COMMAND-CENTER-GAP-AUDIT.md) is closed on the server (#1220), web (#1226) and phone (`mobile/flutter/lib/ui/screens/work_page.dart`, `work_page_test.dart`). | Owner decision on the broader scope: (a) the four-queue center with links to the existing school-day views, or (b) a role-scoped school-day summary. (a) is recommended as the smaller one. |
| OPS-06 | Both findings in the [gap audit](OPS-06-EQUIPMENT-INVENTORY-GAP-AUDIT.md) are closed: paging on web and phone (#1209), school names on district rows (#1230). | Owner decision on asset service history. It needs a migration. |
| APP-13 | Work orders, inspections, schedules and parts are built. The [project-tracking audit](APP-13-FACILITIES-PROJECT-TRACKING-AUDIT.md) found one candidate: grouping existing work orders into a project. | Owner decides who may create and close a group before any schema work. |
| OPS-16 | Main tests cover queue counts, the supply minimum of five (a school may raise it), library weeks under five hidden, no titles or borrowers, role and district refusals, and totals against a synthetic fixture. | A staging check. A school-set library minimum would need a migration. |
| FIN-13 | See below. | Owner decision on single-person money actions. |
| HD-01 | Assigned to Codex. Not audited here. | — |

### FIN-13: who has to be involved

Read from routes and migrations; the list covers the money actions named here and is not exhaustive (payment provider setup, donations and ticket sales were not reviewed).

| Action | People required |
| --- | --- |
| District purchasing and vendor invoice payment (`db/287`, `db/288`, `db/322`) | Three different people: initiate, approve, reconcile |
| Private-school refunds, aid and provider verification (`db/164`, `db/318`, `db/319`) | A second or third person |
| School budgets (`db/320`), grant awards (`db/330`) | Approver differs from the preparer or creator |
| Preservation fund disbursement (`db/137`) | Payer differs from the requester |
| Viewer pass refund asked for by a helper (`db/368`) | A leader who is not the requester confirms |
| Direct commerce refund, `POST /api/commerce/payments/:id/refund` | **One** principal or superintendent |
| Program fee waiver, grant or end | **One** school lead |
| Meal account deposit or correction | **One** person (lunch staff may deposit; only district roles correct) |

The owner decides which of the last three need a second person. Direct refunds are the suggested first, because money leaves the school. Each needs a migration, so approval comes before any work.

## C31–C36 Master Control and EDEN

The assignment names five topics for six numbers, so one number stays unmapped.

| Topic | Existing ID | Where it stands |
| --- | --- | --- |
| Separate service acceptance | FED-03, FED-09 | Acceptance tests merged (#494, #500, #527, #605, #622). FED-08 cross-district coordination has no agreed scope. |
| Existing agent contracts | ENG-05 (GAI-001–003), HD-06 | Register merged. GAI-004 onward is proposed and not claimed here. |
| Task recovery | SRV-06 (I36) | Queue and evidence checks merged (#1028, #1055, #1096). Worker integration and Dell proof remain. |
| Approved provider monitoring | ENG-06 | Closest existing row; no separate provider monitoring row was found. No provider call, account or spend without owner approval. |
| Local inference feasibility | INF-07 | **BLOCKED:** needs measurements on approved hardware. |

**Dell:** nothing was run on it. Its Claude session was unavailable at the last check, so work that depends on it is **BLOCKED**.

## Coordination

Help Desk (HD-01) stays with Codex. Mascot work (UI-02) stays with Dot. Neither is claimed here.

## Next eligible

1. Owner decisions: OPS-01 scope, FIN-13 second person, OPS-06 service history, APP-13 project grouping.
2. Without a decision or a new dependency: the next parent phone parity item (APP-02).
