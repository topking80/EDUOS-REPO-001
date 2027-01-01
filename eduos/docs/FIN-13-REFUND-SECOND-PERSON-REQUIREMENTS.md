# FIN-13: a second person on refunds (ENG-04 brief)

Status: **ticket and marketplace refunds built (db/436, with web screens); phone screen for confirming built; gift refunds and naming delegates on the phone not built.** Written 31 December 2026 from source at main `0e926b37`; the owner approved building the first slice the same day. The owner also decided that **office officials can be delegated** to be the second person (section 8). Choices marked **assumed** are defaults for the owner to change.

## 1. Problem

- **Problem:** one person can refund money with nobody else agreeing. Wave 9 of the roadmap and [FIN-13](FIN-13-SEPARATION-OF-DUTIES.md) say money movements keep different people on initiating, approving and reconciling.
- **Users and context:** district schools and the district office. Private-school refunds already need a second person (`db/164`, `db/318`).
- **Behavior today (source audit):**

| Refund | Who can do it alone | Record |
|---|---|---|
| `POST /api/commerce/payments/:id/refund`, ticket or viewer pass | The superintendent; a principal for their own school | `refundPayment` in `src/commerce/service.js`; the web report's Refund button |
| Same route, marketplace purchase | The superintendent | The same |
| `POST /api/donations/:id/refund`, a gift (sandbox only) | The superintendent or a named finance reviewer, never on their own gift | `eduos_history_donation_refund` (`db/136`) |

- A viewer-pass refund **asked for by a helper** already needs a leader to confirm it (`db/368`). A principal or the superintendent can skip that by using the direct route.
- The runtime role may update `commerce_payments` directly, so nothing in the database asks for a second person.
- **Desired outcome:** every refund in the table above is asked for by one person and confirmed by a different person, and the database refuses anything else.

## 2. Scope

- **In scope (when built):** the three refunds above; web screens to name delegates, ask, confirm, decline and withdraw; phone screens for the person who confirms; audit events; database enforcement.
- **Out of scope:** partial refunds; program fee waivers; meal deposits and corrections; private-school billing; refunds made in a payment company's own dashboard, which EduOS cannot stop; recording an external refund on a late capture (`commerce_webhook_refund_cases`); a live donation processor.
- **Dependencies:** the helper flow (`db/368`), the donation finance reviewers (`db/136`, `db/140`), `refundPayment` and its retry job. Both `refundPayment` and the ledger function `eduos_commerce_record` (`db/065`) still allow only a principal or the superintendent.

| Refund | May ask | May confirm (a different person) |
|---|---|---|
| School ticket or viewer pass | That school's principal, the superintendent; a named helper for viewer passes, as today | That school's principal, the superintendent, or an office official delegated for that school |
| Marketplace purchase | The superintendent who made it | Another superintendent, or an office official delegated for the district |
| Gift | The superintendent or a named finance reviewer | The superintendent, another reviewer or a district delegate; never the donor (**assumed**) |

When a principal or the superintendent confirms a ticket refund, it runs as them. A district purchase runs as the superintendent who bought it, because the database lets nobody else record its refund (`db/065`). When a delegate confirms, it runs as the leader who asked (**assumed** while building): that leader makes the refund, the delegate is the second person, and no payment, ledger or ticket rule had to widen to office staff. A delegate therefore cannot confirm what a helper asked for, and the direct route stays closed to them.

### Delegated office officials

- The owner decided that office officials can be delegated. The rest of this list is **assumed**.
- An office official is a school secretary, the office role district schools have today.
- Vice principals act with the principal's authority (`db/121`), so they may ask and confirm at their school. Naming a delegate assigns authority, which they cannot do.
- A principal names a delegate for their own school. The superintendent names a delegate for any school or for district refunds. Nobody names themselves.
- A delegation lasts at most 90 days and can be removed at any time, like a refund helper's (`db/368`). Naming, renewing and removing are audited and kept.
- A delegation gives the power to confirm or decline refunds in its scope, and to see the waiting ones. It gives nothing else.
- Someone who is both a helper and a delegate never confirms their own request.

## 3. Rules

- A request names one payment or gift. It refunds the full stored amount; the asker cannot choose a figure.
- One waiting request per payment or gift.
- The second person is always different from the person who asked. There is no emergency or administrator override.
- The asker must still hold a role that may ask when the request is confirmed (**assumed**).
- A waiting request can be declined by someone who may confirm, or withdrawn by the asker. It does not expire (**assumed**).
- One confirmation allows one refund attempt. If the payment returns to `succeeded`, it needs a new request.
- The retry job may finish a refund already confirmed. It never starts one.
- A principal or superintendent who asked can withdraw; nobody else can.
- If there is nobody else who may confirm, the refund cannot be made in EduOS. The screen says who is needed.
- Refunds made before this change keep their records. No second person is invented for them.
- **Assumed:** reuse `viewer_refund_requests` and the "helper asks, principal confirms" flow the owner chose on 22 December 2026 for ticket and marketplace payments, with delegates added to who may confirm, instead of a second workflow. Gifts are a different record, so they need their own request rows.

## 4. Acceptance criteria

- **Happy path:** a principal asks to refund a ticket sale; nothing changes at the processor and the tickets still work; the superintendent confirms; the refund runs once and both names are on record.
- **Delegation:** a named delegate confirms a principal's request and the refund runs once; a removed or expired delegation, another school's delegate, a delegate confirming their own request and a delegate using the direct route are all refused; a vice principal, teacher or delegate cannot name a delegate.
- **Authorization:** the asker cannot confirm; another school's principal, a helper or school secretary with no delegation, a teacher, a parent, the payer, another district and the chief-of-staff role cannot confirm; a reviewer who has been removed cannot ask, and cannot confirm unless separately delegated.
- **Database:** as the runtime role, moving a payment out of `succeeded` towards a refund without a confirmed request from another person fails, and so does refunding a gift.
- **Negative cases:** two people confirming at once give one refund and one refusal; a repeated ask makes no second request; a ticket checked in between asking and confirming is refused and the request stays waiting; a declined or withdrawn request cannot be confirmed.
- **Failure and recovery:** an unknown processor outcome stays `refund_pending`, as today, and is finished by the retry job without a new request; a lost reply can be retried safely.
- **Data lifecycle:** new data is the requests (who, when, decision) and the delegations (who named whom, for where, until when). Kept with the payment records. Learner and account deletion must keep working with these rows in place.
- **User experience:** waiting refunds are listed for those who can confirm them; keyboard, screen reader, 44px targets, larger text and high contrast as in [`DESIGN.md`](../../DESIGN.md).
- **Operations:** audit events for name, remove, ask, confirm, decline, withdraw and refund, holding ids only.

## 5. Safety and governance

Forced row-level security; no direct runtime grant on request tables; CSRF and a per-account limit on every write. No new dependency, no outside sharing, no change to what a processor is sent. Existing tests that refund with one person change to two; none is removed or skipped. LIVE-01 stays **HOLD**.

This brief covers two of FIN-13's three duties. A third person checking the completed refund (reconciling) is not included (see section 8).

## 6. Verification

| Requirement | Evidence |
|---|---|
| Who can name, ask and confirm | Integration tests as the runtime role, positive and negative, two schools and two districts |
| The database rule | Direct SQL tests as the runtime role; removing the rule makes them fail |
| Races, repeats and retry | Integration tests with concurrent requests and a processor that answers "pending" |
| Migration and grants | `migration-grants`, `rls-coverage` and upgrade-path tests |
| Screens | Browser smoke with axe; Flutter widget tests; device check left to the owner |

## 7. Slices, one PR each

1. **Built.** Ticket and marketplace refunds with delegation: migration, API, grants, integration tests and the web screens.
2. Gift refunds: migration, API, tests and web screen.
3. Flutter screens for the person who confirms.

## 8. Owner decisions and questions

Decided on 31 December 2026: office officials can be delegated to be the second person.

Still open:

1. Must a third person check each completed refund, as FIN-13 describes, or are two enough?
2. Which office officials may be delegated: school secretaries only (**assumed**), or others too?
3. Who grants a delegation: the principal for their school and the superintendent for the district (**assumed**), or only the superintendent?
4. May a delegate confirm a request made by the person who named them (**assumed** yes)?
5. How long does a delegation last, and is there an amount above which only a principal or the superintendent may confirm (**assumed**: 90 days at most, no amount limit)?
6. Is it right that a delegate's confirmation runs the refund as the leader who asked?
7. Should helpers also ask for refunds of other school tickets, not just viewer passes?
8. Should program fee waivers and meal account corrections need a second person next?
