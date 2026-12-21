# ATH-14 shared table: security review

Date: 20 December 2026. Asked for by the owner (Mathew), who said "do it" to the
review that [ATH-14 requirements](ATH-14-ATHLETIC-DIRECTOR-DASHBOARD-REQUIREMENTS.md)
section 7a holds the shared table for. Reviewed against `main` at `0b0116a8`.

This is a review only. Nothing here is built, and nothing here enables anything.
`athletic_exchange_settings` still refuses `enabled` with `state_model =
'shared_table'` (db/345), and `PUT /api/district/athletic-exchange` still answers
`shared_table_not_built`. Keep both until a build passes the conditions in
section 8 and an ENG-07 release review.

## 1. Verdict

**No-go** for the shared table as section 4 option 2 describes it: a table that
several districts read and write directly, in the district database, or any
shared store that holds athletes. It can't be built without a read policy that
isn't pinned to the signed-in district, which is the weakening of the tenant
boundary and forced RLS that AGENTS.md's Never cut list forbids. Putting minors'
names on it also breaks FED-02's first hard rule (identifiable student data is
held only at a district or school).

**Go with conditions** for one narrower design, and only if a state actually
requires it: a **per-state hub outside the district database** (placement C,
section 4) that holds challenge facts and game agreements and **no athletes**,
fed by the same signed messages the exchange sends today. It leaves EduOS's
tenant boundary and forced RLS exactly as they are. It waits on decisions only
the owner can make (section 9), first of all who owns it, because EduOS has no
state-association account yet.

The roster (`name`, `eligible`) and the medical action cards stay on the signed
exchange, district to district, whatever a state's model is.

## 2. How the boundary works today

- Every district table has `ENABLE` and `FORCE ROW LEVEL SECURITY` and a
  `tenant_isolation` policy: `eduos_is_table_owner() OR district_id =
  eduos_ctx_district()`. The runtime role (`eduos_app`) is not the owner, so it
  sees only the signed-in district. Role policies (`AS RESTRICTIVE`) narrow it
  further, and `eduos_close_to_chief_of_staff()` shuts out the chief of staff,
  the volunteer and the athletic trainer.
- `runtime_grants.template.sql` starts by revoking everything in schema
  `public` from PUBLIC and the runtime role, then grants table by table and
  function by function.
- `test/integration/rls-coverage.test.js` (B6) fails CI when a `public` table
  with a `district_id` column doesn't force row security, or has a read policy
  that doesn't check `district_id = eduos_ctx_district()`, unless it's on a
  reviewed list (`NOT_FORCED`, `NOT_PINNED`) with a reason.
- ATH-14 part B crosses districts **without** a shared table. Each district
  keeps its own rows. The only crossings are owner-run definers that check the
  caller first:
  - `eduos_athletic_challenge_board()` returns 15 public fields of other opted-in
    districts' open challenges, to an athletic director in an opted-in district;
  - `eduos_athletic_challenge_deliver()` writes the other district's copy of a
    game change, only for the caller's own game row, only while both districts
    are opted in, and audits it in the other district;
  - `eduos_athletic_roster_deliver()` writes the latest `{name, eligible}` roster
    into the receiving district's own table, which only that school's athletic
    director can read.
- A game is **two rows**, one in each district. Each side changes only its own
  row; the other side's confirmation and approval arrive only by delivery. No row
  is written by two districts.

## 3. What a shared table would hold, and who would use it

Only what the signed exchange already sends, and in practice less:

| Kind (`federation/challenge.js`) | Fields | Student data |
|---|---|---|
| `challenge` | district and school name, sport, level, association, gender division, grouping, date window, home or away, note, the athletic director's chosen work email or phone, posted time | none |
| `acceptance`, `decision`, `district_approval` | the game's references, the two schools, start time, who hosts, confirm or decline with a reason code, approval | none |
| `eligibility_roster` | each athlete as exactly `{name, eligible}` | **names of minors** and a yes/no that reveals academic and attendance standing |
| `medical_card` | one athlete's name and the HO-02 action card's four fields | **health** |

The medical card is never a candidate: Part C sends it only to the host's
athletic director and assigned trainer, deleted the day after the game. This
review treats the roster as a candidate only to show why it fails (section 5,
cases 3 and 4).

Readers and writers it would have:

- **Write:** each member school's athletic director (post, withdraw, accept,
  confirm, decline) and each member district's superintendent (approve).
- **Read:** athletic directors in every member district; principals and
  superintendents of the districts in a game; for a state-overseen game, the
  state association, which has no account in EduOS today (7a, "still open").
- **Membership:** who is a member is the first new decision. Section 7c says
  games may cross state lines, so "member" can't simply mean "same state".

## 4. Where it could live

| Placement | What it is | Tenant boundary |
|---|---|---|
| A. A new table in the district database's `public` schema | One row per challenge or game, a `district_id` for the owner, and a read policy "a member of the same association" | **Weakened.** The read policy can't be `district_id = eduos_ctx_district()`, so B6 fails until the table goes on `NOT_PINNED`, the list for exceptions to the tenant boundary. |
| B. A separate schema in the same database (for example `athletic_hub`), reached only through definers | The runtime role gets no direct grant; definers read and write it | **Weakened, and less visible.** The grants template only revokes in `public`, and every RLS coverage check reads only `public`, so this schema starts outside both. Each definer becomes a cross-district read path, owner-run, where `eduos_is_table_owner()` is true. |
| C. A per-state hub outside the district database (a schema in Master Control's database or its own, with its own login) | Districts send it the same signed messages they send each other; it keeps a copy of the non-student kinds | **Unchanged in EduOS.** Data leaves a district only as a message that district chose to send, as today and as FED-06 deliveries to Master Control do. The hub has its own tenancy (association membership), under its own forced RLS. |

## 5. Threats, cases and controls

Each case is concrete. "Today" is the merged signed exchange.

**1. A district reads another district's rows.**
Case (A): District X's athletic director runs the shared table's read with
`app.district_id = X` and gets District Y's withdrawn challenges, declined games
and contact details, because the policy lets any member read every member's
rows. Today X sees only Y's *open* challenges' 15 board fields, and only games X
is in. Case (B): a later definer on the hub schema forgets the "both opted in"
check that `eduos_athletic_exchange_on()` does today; X keeps reading Y after Y
turns the exchange off.
Controls: reads only by definer, filtered to open challenges and the caller's
own games, plus both-opted-in at the moment of the read; a B6-style test that
covers the new schema; negative tests for a non-member, an opted-out district and
a departed district. (A) still needs a `NOT_PINNED` entry: **fails** Never cut.
(B) can keep the filters but adds a schema no check covers: **fails** until the
coverage and grant checks reach it, and then gives nothing the board doesn't
already give. (C) holds no tenant rows in EduOS: **passes**, if the hub's own RLS
is tested the same way.

**2. A forged write.**
Case: a shared game row both districts update. X's athletic director confirms,
and the same UPDATE also moves `proposed_starts_at` on Y's side, or sets
`other_approved_at` as if Y's superintendent had approved. Today that can't
happen: each side's row has a guard (`eduos_athletic_cross_district_game_guard`)
that lets each role change only its own fields, and Y's fields arrive only
through `eduos_athletic_challenge_deliver()`, which checks the envelope matches
the caller's own row.
A second case: on one deployment, every district signs with the same
deployment key (`EXCHANGE_SIGNING_SECRET`), so a signature proves "this server
built it", not "District X sent it". A shared store that trusted signatures alone
would accept any district's claim from that server. (Section 5 of the
requirements lists "a revoked district key stops new acceptances"; with one key
per deployment, revoking it stops every district there. I found no test for it
in `athletic-challenges.test.js`.)
Controls: keep two rows per game, never one row two districts write; every write
through a definer that checks the caller owns the half it writes; for a hub, a
per-district (or per-deployment, with the district claim checked by the sending
server) key registered with the hub, with FED-08 rotation and revocation. (A) and
(B) would have to rebuild the two-row model inside one table, which is the
signed exchange again. (C) **passes** with these.

**3. The roster leaks beyond `name` and `eligible`.**
Case: on a shared table the roster column is one `jsonb`. Today four layers hold
it to two keys: `validAthlete` in `challenge.js`, the envelope key check in
`eduos_athletic_roster_deliver()`, the `roster_two_fields` constraint, and the
GET route rebuilding each athlete from the two keys. On a shared table, a later
"add grade level for seeding" change to one district's sender reaches every
member district's readers at once. A quieter leak: the table keeps every
roster for every game, so over a season it becomes a list of named minors with a
running yes/no for eligibility, readable statewide. Repeated "not eligible"
tells another district a named child's academic or attendance standing.
Controls: the same four layers, and the latest roster only, readable by the
receiving athletic director only. Those exist today, in the receiving
district's own table. No shared placement adds a control; each removes the
"receiving district owns it" one. **Fails** for every placement: rosters stay
district to district.

**4. Minors' names on a table no district owns.**
Case: District Y's superintendent turns "Share eligibility" on, meaning "with the
schools we play" (7b, "District decides"). On a shared table the names also sit
where a state association operator, or any member district, can reach them, and
no district's retention, legal hold or deletion request reaches the row.
FED-02 hard rule 1: identifiable student data is held only at a district or
school and reaches only inside that district's tenant; no platform or state role
ever reaches it. The federation registry's invariant 9 says the same for
athletics. SPORT-05 is the one path where names reach a state association, and
it needs each athlete's parent or guardian to agree, per association.
Controls: none that keep a name on a non-district store within those rules.
**Fails** for every placement. If a state needs names, SPORT-05 attestations are
the route.

**5. Retention when a district leaves.**
Case: District Y closes its EduOS account mid-season. Today Y's own rows stay in
Y's tenant under Y's retention and legal holds, `eduos_athletic_exchange_on()`
turns false so nothing more is delivered, and X's copies are X's records under
X's rules. On a shared store there is no owner: who deletes Y's challenges and
contact details, on whose retention period, and who honours a legal hold Y set?
Found today, not caused by the shared table: the retention purge is slice 2 and
isn't built, so closed and expired challenges are never deleted
(`closed_retention_days` is stored but not used), and a roster Y sent stays in
X's table, hidden by `eduos_athletic_eligibility_shared()` once Y isn't active,
but not deleted.
Controls: per-row owning district on every hub row; delete a district's rows
when it opts out or leaves, unless its own legal hold says keep; the purge job,
bounded by the state rule (7a row 8); a test with a departed district. (C)
**passes** with these; slice 2's purge should land first either way.

**6. Audit.**
Case: X reads Y's rows on a shared table. Y's `audit_events` shows nothing,
because the read never ran in Y's tenant. Today the reads that matter are
narrow (the board's 15 fields, no student data) and every change that reaches Y
is audited in Y by `eduos_athletic_challenge_audit()`.
Controls: every hub write audited in the sending district (as now) and in the
hub; hub reads logged, as SPORT-05's `association_reads` and Master Control's
hash-chained log do; the hub audit readable by each district for its own rows.
(A) and (B) can only audit through definers that switch `app.district_id`, as
today, and can't log a direct SELECT. (C) **passes** with these.

**7. A compromised district account.**
Case: a stolen athletic director session in District X. Today it can post and
withdraw X's own school's challenges, accept others', read rosters only for its
own agreed games, and nothing in other schools. On (A) or (B) with an
association-wide read, the same session reads every member district's games and
contacts, and with rosters there, every member district's athletes. The blast
radius grows from "this school's games" to "the whole association". A stolen
superintendent session could approve games for its own district only, today and
on any placement, if approvals stay on the owning half.
Controls: the narrow reads in case 1; the existing per-account rate limit after
`requireSession` (30 a minute, `ach:` key); for a hub, refusing district
identities it can't check. **Passes** only where reads stay narrow, so only (C)
holding no athletes.

## 6. The Never cut list, per placement

| Never cut item | A. table in `public` | B. separate schema | C. per-state hub, no athletes |
|---|---|---|---|
| Forced RLS on every table with district data; runtime role isn't the owner; nothing widens a policy without a test | Fails: needs a policy not pinned to one district, and a `NOT_PINNED` entry | Fails until the grant template and RLS checks reach the schema; then every definer is a widening | Passes in EduOS (unchanged); the hub needs its own forced RLS and the same tests |
| Validation at trust boundaries, CSRF, limiter after `requireSession` | Possible | Possible | Possible, plus the hub checks every signature and shape |
| Error handling, audit events, read logs | Reads of a direct SELECT can't be logged | Through definers only | Hub log of reads and writes |
| Consent, retention, legal holds | No owner for retention or holds | No owner | Per-row owning district, deleted on leave, holds honoured |
| Governance: no weakening of RLS or school boundaries; no unapproved third-party sharing | Fails | Fails | Passes only with a written agreement for whoever runs the hub (section 9, Q2) |
| No profiling of minors | Fails with rosters (a season-long eligibility list of named minors) | Same | Passes: no athletes |

## 7. Does any design pass, and what does it cost

Only C, holding no athletes, passes without weakening forced RLS or the tenant
boundary. It is not a table the districts share; it is a copy, kept by a separate
system, of what each district already chose to publish. What it costs:

1. A state-association (or hub operator) account and who may act for it, the item
   7a already lists as open. FED-02 keeps athletics associations out of the
   education graph, so this is new.
2. The hub store: its own schema and login, refusing to start with any grant on
   `public` (the Master Control pattern), forced RLS keyed on association
   membership, membership managed by the hub's owner.
3. District identity: today one key per deployment. The hub needs to know which
   district sent a message, by a key per district or by trusting the sending
   deployment's claim, with FED-08 rotation and revocation.
4. Retention: slice 2's purge first; the hub deletes a district's rows when it
   opts out or leaves, honours its legal holds, and follows the state rule.
5. Audit: the hub's own hash-chained log of reads and writes, readable by each
   district for its rows.
6. Tests: two deployments, a non-member, an opted-out and a departed district,
   a revoked key, a message carrying a roster refused by the hub, the runtime
   role of both EduOS and the hub.
7. An ENG-07 release review before the `shared_table` check is lifted.

That is roughly the size of slice 4 (districts on other deployments) plus a
Master-Control-sized account model: five to seven pull requests. Slice 4 needs a
relay between deployments anyway, so a hub, if wanted, belongs in slice 4's
design rather than beside it.

What it buys over today: a state can see one schedule of challenges and games
across its member districts, and districts on different deployments can find
each other. What it doesn't buy: anything for rosters or medical cards, which
stay district to district.

## 8. Recommendation

1. Don't build placement A or B. Record in the requirements that the shared table
   means, at most, a facts-only hub (C).
2. Keep the database check and the route refusal that stop `shared_table` being
   turned on. A district whose state's model is the shared table can still record
   that answer and use the signed exchange.
3. Build slice 2 (score message and the retention purge) before any hub, and
   include the stored-but-hidden rosters of a departed district in the purge.
4. Decide the hub with slice 4 and with the state-association account, once the
   owner answers section 9. Conditions for a go:
   - holds only `challenge`, `acceptance`, `decision` and `district_approval`
     content; refuses `eligibility_roster` and `medical_card` by shape and by a
     database constraint;
   - outside the district database, with its own login and forced RLS;
   - every row owned by one district, deleted when that district leaves unless it
     holds it;
   - every write signed and checked against a district identity the hub can
     verify; revocation tested;
   - reads and writes logged; each district reads its own trail;
   - negative tests for every reader who must not get in;
   - a written agreement for whoever runs it;
   - an ENG-07 review before any district enables it.
5. Separately, add the missing test for "a revoked key stops new acceptances", or
   reword that acceptance criterion to say the key is per deployment.

## 9. Open questions for the owner

1. **Does any state actually require a shared table?** Which state, and what
   does its guideline ask for? If it asks for athletes' names on a shared
   record, the answer stays no; SPORT-05 attestations, with each family's
   agreement, are how names reach a state association.
2. **Who would own and run a state hub:** the state association (which needs an
   account in EduOS, the item still open in 7a), the EduOS platform operator, or
   a host district? Whoever it is holds district data no district controls and
   needs a written agreement for it.
3. **Build it now or with slice 4?** Recommended: with slice 4, which needs a
   relay between deployments anyway.
4. **When a district leaves mid-season:** delete its rows from the hub at once
   (recommended), or keep the games other districts already played until the
   season ends?
5. **May the state association read the hub** for state-overseen games? That
   is a new reader of the athletic directors' work contacts and every member
   school's schedule.

## 9a. Owner's answers (20 December 2026)

1. No state is known to require a shared table; the question was to cover the
   bases. The shared table stays off.
2. A hub, if built, belongs to the state associations, which already have
   offices and would adopt EduOS.
3. Build the hub later, with slice 4 (connecting deployments).
4. A district that leaves comes off the hub at once, since the state keeps its
   own records, unless the state's policy says otherwise.
5. The state association may read the hub for the games it oversees.

## 10. What was read

AGENTS.md; `ATH-14-ATHLETIC-DIRECTOR-DASHBOARD-REQUIREMENTS.md` (sections 3 to
7e); `db/345_ath14b_cross_district_challenges.sql`;
`db/346_ath14b_cross_district_rosters.sql`; `src/federation/challenge.js`,
`exchange.js`, `key-ring.js`; `src/athletic-challenge-routes.js`; the ATH-14
grants in `db/runtime_grants.template.sql` and its opening revokes;
`eduos_is_table_owner()` (db/010), `eduos_ctx_district()` (db/012),
`eduos_is_athletic_director()` (db/060), `eduos_close_to_chief_of_staff()`
(db/347); `test/integration/rls-coverage.test.js` and
`test/integration/athletic-challenges.test.js`; ENG-04; ENG-07; and in
`docs/architecture/federation/`, FED-02, FED-03, FED-06, FED-08, SPORT-05 and the
jurisdiction and association registry.

Not run: no integration, browser or Flutter test. This review changes no code.
