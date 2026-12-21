# FIN-13 — Shared financial separation-of-duties control

Status: FIN-13a design contract; FIN-13b database/API implementation is in progress on `feat/fin-13b-financial-controls`.

## Outcome

Every controlled financial action records three independently authenticated people:

1. **Initiator** creates and submits the action.
2. **Approver** independently authorizes or rejects it.
3. **Reconciler** independently verifies the resulting payment, settlement, posting, or other completed transaction.

The three user IDs must be pairwise distinct. A role label, UI state, client-supplied user ID, or audit-log entry alone is not authorization. The API derives the acting user and tenant from the authenticated session; the database independently rejects invalid transitions and actor combinations.

This is a reusable control contract for school and district finance, including OPS-07 purchasing. FIN-13b exposes purchasing as the first district adopter; other action types remain unavailable through the API until their domain-specific permissions and integrations are added. It must not replace existing domain authorization, tenant scoping, accounting rules, or payment-provider confirmation.

## Scope and non-goals

**In scope**

- Shared action lifecycle and immutable actor attribution.
- API authorization and database enforcement.
- Tenant/school scope binding on every action.
- Approval and reconciliation evidence with timestamps and outcomes.
- Idempotent submission and replay-safe state transitions.
- Append-only history for approval, rejection, execution, reconciliation, reversal, and correction.
- Runtime-role direct-SQL negative tests.
- Compatibility adapters for existing financial domains where they already have workflows.

**Non-goals**

- Replacing the commerce/payment provider integration.
- Storing card or bank credentials.
- Making every financial read require three actors.
- Treating invoice issuance, ordinary budget viewing, or non-financial administrative changes as controlled transactions unless their domain policy explicitly classifies them as such.
- Allowing an emergency or administrator override to bypass separation of duties. Any future exception requires a separately approved governance design and an independently recorded override path.

## Shared control contract

A controlled action has a stable ID, tenant scope, domain/type, domain object reference, amount/currency where applicable, idempotency key, and lifecycle state. Actor IDs are sourced from the authenticated session and persisted by the database-backed transition—not accepted as authoritative request fields.

| State | Permitted transition | Required actor | Invariants |
|---|---|---|---|
| draft | submit | Initiator | Initiator is authenticated and authorized for the exact tenant/object; submission is idempotent |
| submitted | approve or reject | Approver | Approver differs from initiator; authorization is checked against current tenant and action scope |
| approved | execute / record outcome | Authorized executor or trusted provider callback | Execution is tied to the approved immutable action/version; duplicate callbacks cannot create duplicate outcomes |
| executed | reconcile | Reconciler | Reconciler differs from initiator and approver; reconciliation references verifiable transaction evidence |
| submitted | cancel | Initiator or separately authorized cancel role | No execution has occurred; cancellation is recorded, not deleted |
| rejected / cancelled | terminal | — | Cannot be approved or executed later |
| executed / reconciled | correction or reversal | New controlled action | Original history is immutable; correction/reversal links to the original and repeats all three duties |

The core database invariant is pairwise distinct actor identity:
- `initiator_user_id <> approver_user_id`
- `initiator_user_id <> reconciler_user_id`
- `approver_user_id <> reconciler_user_id`

The database must also enforce valid state transitions, required actor/timestamp pairs, immutable tenant/object identity and approved terms, and append-only event history. A check constraint alone is insufficient for transitions that depend on prior rows; use a narrowly scoped trigger or database function with a fixed `search_path`, explicit revokes, and only the required runtime execute grants.

## API contract

- Submit: authenticated initiator; server assigns actor and tenant; strict schema validation; CSRF and actor-keyed rate limit after session authentication.
- Approve/reject: authenticated approver; server derives actor; reject self-approval with a stable 403/409 domain error; approval records the exact action version and terms.
- Execute: only an approved action; use an idempotency key and provider/event identity; never trust a client assertion that funds moved.
- Reconcile: authenticated reconciler; require an executed outcome and evidence reference; reject either prior actor; immutable reconciliation record.
- Read: only domain-authorized users in the matching tenant; never expose another school/district's action or evidence.

Request bodies must not be able to set or override `initiatorUserId`, `approverUserId`, `reconcilerUserId`, tenant IDs, approval timestamps, execution state, or reconciliation outcome.

## Database and security requirements

- New financial-control tables use ENABLE + FORCE ROW LEVEL SECURITY, tenant-isolation policies, restrictive role policies and the chief-of-staff lockout where the standard helper applies.
- Runtime grants are added only to `db/runtime_grants.template.sql`; no broad table grants, DELETE, or TRUNCATE.
- Prefer narrow transition functions over direct runtime UPDATE of actor, state, or immutable action fields.
- SECURITY DEFINER functions use `SET search_path = public, pg_temp`, revoke PUBLIC, and grant EXECUTE only to the runtime role where required.
- All tenant and object references are checked together; a valid action ID from another school or district must reveal nothing and cannot be mutated.
- Audit events contain IDs, action type, outcome and changed field names only; no bank details, payment secrets, or unnecessary personal data.
- Do not weaken existing HSP-05 controls. Its private-school finance workflow is a compatibility reference: provider/aid/refund approvals already separate proposer/requester from approver, and reconciliation separates preparer from sign-off. FIN-13 adds the shared three-person invariant for controlled actions.

## Acceptance test contract

The primary integration suite is `test/integration/financial-separation-of-duties.test.js`, using real PostgreSQL as the runtime role. Tests must exercise both the public API and direct SQL; unit tests alone do not satisfy FIN-13.

### Positive cases

1. An authorized initiator submits an action in their own school/district; the server records their authenticated user ID.
2. A different authorized approver approves the unchanged submitted action.
3. An approved action executes once; a duplicate idempotency key/provider callback returns the existing outcome without a second posting.
4. A third authorized person reconciles the executed action with transaction evidence.
5. A valid rejection and a valid pre-execution cancellation are recorded and remain terminal.
6. A correction/reversal creates a linked new action and preserves the original event history.
7. Two schools in the same district and two distinct districts can act only within their authorized scopes.

### Mandatory negative cases

1. Initiator attempts to approve their own action: denied by API and direct SQL.
2. Initiator or approver attempts to reconcile: denied by API and direct SQL.
3. Same person occupies any two or all three actor positions: database rejects the row/transition.
4. Caller submits forged actor IDs, tenant IDs, timestamps, state, approval, execution or reconciliation fields: rejected or ignored; persisted identity always comes from the session/database.
5. Approver lacks the required financial permission or is inactive/revoked: denied.
6. Initiator, approver or reconciler belongs to another school/district: denied without cross-tenant disclosure.
7. Action/object tenant mismatch or forged object reference: denied.
8. Approve before submit, execute before approval, reconcile before execution, second approval, second reconciliation, or mutation after terminal state: denied.
9. Approved amount/currency/payee/vendor/object/version changes after approval: denied; a changed request must be resubmitted and reapproved.
10. Replayed submission, execution callback, reconciliation request, or reversal cannot duplicate ledger effects.
11. Runtime role cannot directly rewrite actor IDs, state, tenant/object identity, approval evidence, execution evidence, or reconciliation evidence; cannot DELETE/TRUNCATE control history.
12. A table owner / job path is tested separately and does not accidentally become a runtime bypass through SECURITY DEFINER owner semantics.

### Mutation checks

Remove or weaken each actor-distinctness rule, tenant predicate, transition guard, immutable-field guard, replay guard, or append-only grant restriction one at a time. The matching focused test must fail. Keep each test tied to the exact rule it protects.

## Delivery sequence

1. **FIN-13a — this PR:** shared control contract, lifecycle, threat boundaries and acceptance test specification.
2. **FIN-13b:** additive district database foundation (`db/287`), guarded transition functions/triggers, forced tenant RLS, runtime grants, authenticated API routes and the real-PostgreSQL acceptance suite. Private-school tenant adaptation remains FIN-13c.
3. **FIN-13c:** adapt existing financial workflows where the shared control applies; prove HSP-05 compatibility and avoid duplicate ledgers.
4. **OPS-07:** purchasing request/approval workflow, dependent on FIN-13b being merged and its acceptance suite passing. Add web and Flutter surfaces in their own bounded slice.

FIN-13c slice 1 adds payout confirmation to existing HSP-05 refund rows (db/318). A third active finance member or school administrator records a short provider or cheque reference. Bank and card details are excluded. The decision and confirmation routes lock the acting membership before the refund and use database transaction time for the evidence. Families can see whether a payout was confirmed. Only school finance and administration can read the confirmer and payout reference. Existing approvals retain their status and receive no invented actors. Period totals and reconciliation sign-off retain their existing semantics. Other finance workflows remain.

FIN-13c slice 2 adds verification to existing HSP-05 aid and discount lines and payment providers (db/319). A third active finance member or school administrator records a non-secret document or ticket reference before invoice issue or provider payment. The accepted forms are `DOC-` or `TKT-` followed by 3 to 12 digits. Invoice issue, void and payment recording check membership and school scope before locking the invoice. Issue and payment allocate their numbers inside the guarded write. The invoice trigger requires an actor for issue and void and a reason for void. It stamps both times in the database. The payment write checks the receipt date against today's date in the school's time zone before locking the invoice, then checks the balance under that lock.

Runtime billing writes use one operation per transaction, as the HTTP routes do. A draft can be created with its initial lines in the same transaction. Line inserts can target only one invoice per transaction. Line approval, verification, and removal check membership before locking the invoice and then the line. Learner purge locks and rechecks the active school administrator or registrar membership before locking affected invoices in ID order. Purge uses the billing lifecycle transaction guard and must run in its own transaction. Run draft edits, refund operations, and lifecycle operations in separate transactions, and let each operation acquire its own locks. The database rejects a second line approval or verification, provider transition, invoice issue or void, or payment insert in the same transaction. It also rejects mixing any of those operations with draft line inserts or deletes. Both checks run before the next operation locks its target. This prevents a transaction holding the school counter from waiting on another invoice held by a writer waiting for that counter. Draft line writes advance the scoped invoice row version, so an issuer with a stale repeatable-read snapshot must retry. A school administrator may disable a provider they proposed. Line and provider approval and verification check actor independence before locking the target and recheck it under lock. Runtime provider reads expose verification status and exclude the verifier identity and evidence reference.

Existing approvals and issued invoices retain their evidence. When a draft line approval has a missing or nonfinite timestamp, void the draft with a reason and create a new draft for approval and verification. When an approved provider has a missing or nonfinite approval timestamp, propose a replacement, have it approved and verified by independent staff, then disable the old provider. Both recovery paths preserve the prior approval record.

The private-school web billing workspace supports these writes for finance and school administrators according to their roles. Guardians retain their issued-invoice views. District records officers' learner exports exclude private-school billing evidence. Flutter has no caller for these billing routes.

OPS-07 / FIN-04 slice 2 (screens) adds the web Purchasing tab (`VIEWS.purchasing`) and Flutter `purchasing_screen.dart` for principals, vice principals and the superintendent, the roles the purchasing routes allow. They submit a request, decide it through `/api/finance/controls/:id/decision`, cancel one's own, add the vendor's quote, link the school budget line, issue the purchase order and record vendor invoices. Separation of duties stays visible: the requester sees no approve or reject control on their own request, the screen says another leader must decide it, and a refusal from the server (for example a self-approval, or 409 `purchase_order_requires_budget_line`) shows in plain words. Execution and reconciliation have no controls on these screens, and nothing on them moves money or calls a payment provider. No server, database or grant changed.

The follow-up adds the invoice payment controls on the same routes: another leader approves or rejects the `vendor_payment` (the recorder sees no approve), anyone in scope marks an approved payment paid with a cheque or finance-system reference through `/execution`, and a third leader reconciles it with a statement or ledger reference through `/reconciliation` (the recorder and approver see no reconcile). The invoice read now carries `approvedBy` and `executedBy` so the screens can hide those controls; the database still refuses them. The screens say that these only record decisions and that the vendor is paid through the district's finance system. The request read also carries its linked budget line.

Each implementation PR must name exact callers, routes, tables, migrations, grants and client surfaces. Do not mark FIN-13 Verified until the required tests pass in CI on main. Do not start OPS-07 merely because FIN-13a is merged.

## Rollout and containment

The foundation is additive. Existing financial workflows remain unchanged until explicitly adapted and tested. No existing payment, invoice, purchase, or reconciliation record is silently backfilled with invented actors. If legacy records cannot prove all three actors, preserve their existing status and mark them outside the new control until a reviewed migration/transition plan exists. Disable new controlled-action writes rather than permit a partial or self-approved workflow if a required dependency is unavailable.
