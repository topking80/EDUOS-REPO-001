# COX-03C1 and COX-03C2 — District pickup review and dispute resolution

A live superintendent of either participating district can record a fixed review decision for a partly acknowledged pickup, including after participation pauses. POST /api/classroom-exchange/pickup-reviews/:id accepts commandId and decision (contact_schools, disputed, awaiting_evidence). These are district-local audit events, not a shared conversation or adjudication. No free text, new table, attachments or actor identifiers are exposed. The command uses the existing idempotency namespace and lot lock; unrelated districts and non-superintendents are denied. An unconfirmed or completed pickup cannot receive a new review event.

A review decision leaves the reservation in place. Schools can still confirm pickup. The superintendent’s Pending pickup review card shows only their district’s latest decision and resolution. It offers **Release lot** and **Withdraw lot** when the latest decision is **Mark disputed**.

`POST /api/classroom-exchange/pickup-reviews/:id/resolve` accepts a UUID `commandId` and a `resolution` of `release_lot` or `withdraw_lot`. The district must have recorded a dispute at least once. Replaying the same command returns the claim ID. A successful response can mean a proposal is still pending.

Within one district, resolution cancels the reservation immediately. Across districts, each district must record a dispute and both latest choices must match. Until then the pickup stays reserved and a district that proposed a choice sees `awaitingOtherDistrict`. Either district can change its choice with a new command, even while participation is paused.

Release keeps the lot available for another reservation. Withdrawal removes it from the catalog. Both preserve the original acknowledgment. Resolution and school confirmation lock the same lot, so neither can override a completed transfer or cancellation. No production rollout is authorized by this slice.
