# ATH-13 — Sanctions and appeals (requirements, ENG-04)

Status: requirements agreed, 22 December 2026. The owner chose every suggested
default in section 10 ("Yes, use all 12", covering this brief and ATH-07).
Slices 1 (db/367) and 2 (db/370) are built; slice 3 is not.

A state athletic association sanctions a member school, a team or an adult
(a coach). The district or school can appeal. The appeal gets a hearing date,
a decision and a history that nobody can rewrite.

## 1. Problem

- **Problem:** EduOS has state association accounts (ATH-14, db/355, db/357,
  db/359) but no way for an association to record a sanction, and no way for
  a district to see one or appeal it. Today a warning, a fine, probation, a
  forfeit, a postseason ban or a coach's suspension lives in letters and
  emails outside EduOS. The athletic director and superintendent can't see
  what is in force, when an appeal is due, or when the hearing is.
- **Who is involved:** the association's staff (signed in as viewer
  accounts); the district's superintendent; the sanctioned school's principal
  and athletic director; the sanctioned coach. Only district schools in
  slice 1. Homeschool and private-school records are not touched; a private
  school in a district competition (ATH-14 owner decision, 19 December 2026)
  is a later item.
- **Desired outcome:** an association records each sanction once, with its
  terms and dates. The sanctioned district receives it as a signed message and
  keeps its own copy. The district files an appeal in EduOS. The association
  sets the hearing date and records the decision. Every step is kept in an
  append-only history on both sides. A forfeit changes a game result only
  through the school's own ATH-10 result record and its audit trail.

## 2. Current behaviour (read on `main` at `29f9616c`)

| Area | Where | What it does today |
|---|---|---|
| Association accounts | `db/355_ath14_state_associations.sql`, `src/state-association-routes.js` | Owner-only tables outside every district tenant, reached only through definers. Status is `pending` or `active` (three district vouches or the operator). Staff are viewer accounts; each title maps to one group: `admin`, `athletics`, `officials`, `eligibility`, `staff`. An append-only audit table. No student data. |
| District links and oversight | `db/357_ath14_association_oversight.sql` | The superintendent links the district to an active association. For a cross-district game, the host athletic director marks it overseen. The association's copy of the game (`state_association_games`) is purged the day after the game. |
| Association officials | `db/359_ath14_association_officials.sql` | The association assigns officials to playoff games it oversees. Each change is a signed `association_official` message written into each district's own table (`athletic_association_officials_received`), which cascades away when the association's row goes. |
| School membership | `db/297_ath03_association_memberships.sql` | A school's membership names the association by a free-text slug (`association_ref`), not by the db/355 account. |
| Team registrations | `db/301_ath09_team_registrations.sql` | A season team (sport, level, dates) under a membership, with an optional `head_coach_id`. |
| Contests and results | `db/302_ath10_contest_results.sql`, `src/athletic-contest-routes.js` | Results are versioned. `outcome` already allows `forfeit_by_host` and `forfeit_by_opponent`. A correction is a new result row that supersedes the old one with a `correction_reason`; the superintendent verifies it, and the reporter can't verify their own. On a cross-district game each district has its own contest row (`athletic_cross_district_games.contest_id`). |
| Eligibility attestations | `db/159_athletic_association_attestations.sql`, `src/association-attestation-routes.js` | SPORT-05: a district agreement with an association named by `association_ref`, read with a bearer token. A separate, older way to name an association. |
| Eligibility | `src/sports-eligibility.js` | Computed on each read from grades and attendance under district rules. Nothing is stored, so nothing from a sanction feeds it. |
| Discipline | `docs/ENG-04-DISCIPLINE-MEDICATION-REQUIREMENTS.md` | Student discipline (OPS-13) is owner-gated and not built. |

Nothing named "sanction" exists. Note: ATH-10's "sanctioned contest" means an
approved, scheduled game. It is not a penalty. ATH-13 code and screens say
"sanction" only for a penalty, and "notice" in notifications.

## 3. Scope

### In scope (slice 1 and 2)

- **Targets:** a member school; a team (school, sport, level, season); a named
  adult coach at a member school.
- **Kinds:** warning; fine (recorded only: amount, due date, and paid or
  waived as the association marks it; no money moves, no payment link);
  probation (start and end dates); forfeit of one named game; postseason ban
  (sport, level, season); coach suspension (start and end dates, or a number
  of games).
- **Reason:** one code from a short fixed list (`ineligible_participant`,
  `conduct`, `rule_violation`, `administrative`, `other`) and a plain summary
  of at most 500 characters. No student field anywhere.
- **Life of a sanction:** issued, amended (each amendment is a new version),
  rescinded, closed. Each change is a signed message to the target's district.
- **Appeals:** the district files one appeal per sanction version before the
  deadline the association set, with grounds (at most 2,000 characters). The
  association sets or moves a hearing date, then records a decision: upheld,
  changed (a new version with new terms), or overturned. The district may
  withdraw its appeal. Each step is a signed message both ways.
- **Forfeits:** the sanction names the game (date, sport, level, the two
  schools; and the `game_ref` when the association oversaw it). The school
  that owns the ATH-10 record files a correction with the forfeit outcome
  and the sanction's reference as its reason. The superintendent verifies it.
  On a cross-district game each district corrects its own record. If the
  appeal overturns the forfeit, a second correction restores the score.
- **Clients:** the association's side on the web page `/association/`. The
  district side on the web (a State association notices card on Clubs &
  Sports and the superintendent's Data links) and read-only on the phone.

### Out of scope

- **Student sanctions and ejections.** Not in slice 1. They are close to
  student discipline, which is owner-gated (OPS-13). A sanction must never
  become a student discipline record. Needs the owner (section 10, question 2).
- Any change to eligibility computation, rosters, ATH-11/ATH-12 entries or a
  coach's EduOS access because of a sanction (recorded only; section 10,
  question 4).
- Payments, invoices, card or bank details.
- Anything on the association's public page (section 10, question 1).
- National administration deciding or overriding a sanction. The backlog rule
  holds: national administration never takes over a state association's
  eligibility or sanctioning decisions. No platform-operator action decides,
  amends or deletes a sanction.
- Schools outside EduOS, other deployments (ATH-14 slice 4), private schools.

### Dependencies

1. **ATH-14 state association accounts**, slices 1 to 3 (merged or in review).
2. **The member list.** The association can't read district tables, so it
   can't see which schools and teams it may sanction. Proposed: when the
   superintendent links the district, they also say which ATH-03
   `association_ref` this account is. The district's definer then sends a
   signed `association_members` message: each member school (a reference and
   its name), its sports in scope, and its approved ATH-09 teams (sport,
   level, season dates). No coach names, no students. It is resent when a
   membership or registration changes. This also fills the public page's
   "member schools", which ATH-14 slice 1 left for later.
3. **ATH-10 corrections** as they are (`POST .../results/:id/correct`,
   superintendent verification). One small addition: a correction can carry
   the sanction's reference.
4. **Retention and legal holds.** District copies follow the district's
   retention run and legal hold (`src/retention.js`). The association side has
   no retention run or legal hold today (see section 7).

## 4. Authority

"Yes" means the role can do it, only at the scope given. Everything not listed
is "No".

| Action | Association admin | Association athletics | Officials, eligibility, staff groups | Superintendent | Principal (target school) | Athletic director (target school) | Coach | Public page |
|---|---|---|---|---|---|---|---|---|
| Issue, amend, rescind, close a sanction | Yes | Yes | No | No | No | No | No | No |
| Mark a fine paid or waived | Yes | Yes | No | No | No | No | No | No |
| Read the association's full record and history | Yes | Yes | No | No | No | No | No | No |
| Set or move a hearing date | Yes | Yes | No | No | No | No | No | No |
| Record an appeal decision | Yes, not the person who issued that version | No | No | No | No | No | No | No |
| Read the district's copy | — | — | — | Every sanction in the district | Sanctions on their school, its teams and its coaches | Same as principal | Only a suspension that names them | No (default) |
| File or withdraw an appeal | — | — | — | Yes | Yes, for their school (default) | No | No (default; district files for them) | — |
| File a forfeit correction in ATH-10 | — | — | — | No | Yes, own school's record | Yes, own school's record | No | — |
| Verify that correction | — | — | — | Yes (not the reporter) | No | No | No | — |

Never: teachers, parents, pupils, volunteers, athletic trainers, district IT,
the chief of staff, any other district, any other association, AI features and
vendors. District IT vouches for associations (ATH-14) but reads no sanction.
A sanction is the association's decision: no district role can change its
terms, and no association role can change a district's ATH-10 record.

## 5. Acceptance criteria

### Happy path

1. Given an active association that district A links to, when an athletics
   group member issues a probation against a member school of district A
   (from the member list), then district A's superintendent, that school's
   principal and its athletic director see it with its dates, reason code,
   summary and appeal deadline; the association's history shows "issued".
2. Given a coach suspension naming a coach, when it reaches the district, then
   the coach sees their own suspension and nobody else's.
3. Given a forfeit of a game, when the host school's athletic director files
   the ATH-10 correction citing the sanction and the superintendent verifies
   it, then the game's current result is the forfeit, the old result stays as
   superseded, and the district copy shows "result corrected".
4. Given an issued sanction, when the superintendent files an appeal before the
   deadline, the association sets a hearing date and an admin who didn't
   issue it records "overturned", then both sides show the full history in
   order, and the district is told to restore any forfeited result through
   ATH-10.

### Authorization and negative cases (each a test as the runtime role)

- An association can sanction only a school, team or coach in a district that
  links to it, and only one on the member list it received. A target in an
  unlinked district, another state's association, or a pending association:
  refused.
- Officials, eligibility and staff group users can't issue, read, set a
  hearing or decide. A removed staff member, or a viewer whose account is
  suspended, can do nothing.
- The staff member who issued a version can't record the decision on its
  appeal.
- District B's leaders can't read district A's copies or file an appeal on
  them. A principal or athletic director of another school in district A
  can't read a sanction on a school, team or coach that isn't theirs.
- A coach can't read a school or team sanction, or another coach's
  suspension. A teacher, parent, pupil, district IT and the chief of staff
  read nothing, in the API and the database.
- An appeal after the deadline, a second open appeal on the same version, or
  an appeal on a rescinded or closed sanction: refused.
- No association function reads a district table. The forfeit never writes to
  ATH-10 from the association side; a correction without a host writer and a
  different verifying superintendent is refused as today.
- A message whose keys, kind, association, district, sanction or signature
  don't match is refused (`message_mismatch`), as db/357 and db/359 do.
- No field anywhere holds a student. The member list has no coach names and no
  athletes. A test checks the stored shapes key by key.

### Failure and recovery

- Delivery is in the same transaction as the association's write: either both
  sides have the change or neither does. A repeat of the same request gets
  `already_*` and changes nothing.
- When a district unlinks, new sanctions and changes stop reaching it. The
  association's record stays (the state keeps its own data). The district's
  copy stays under its own retention. An open appeal shows "district unlinked"
  to the association, which records the outcome there.
- An amendment while an appeal is open closes that appeal as "superseded by
  amendment"; the district can appeal the new version.

### Data lifecycle

| Data | Created by | Kept where | Kept how long (default) |
|---|---|---|---|
| Sanction, its versions and events | Association | Owner-only table outside the tenants | Not purged in slice 1 (no association retention run exists yet) |
| District copy of each signed message | Delivery into the district's own table | District tenant, forced RLS | The district's retention setting, bounded by the state rule (ATH-14 answer 8); a legal hold stops the purge. Never cascades from the association's rows. |
| Appeal and its grounds | District | Both sides | Same as the sanction on each side |
| Member list | District | Association side | Replaced on each send; removed when the district unlinks |
| ATH-10 forfeit correction | District | District tenant | ATH-10's existing rules; nothing deleted |

Exports: none in slice 1. Deletes: none by any user. Consent: none needed (no
student data); a coach's suspension is a work matter handled in confidence
and is read only as section 4 says.

### User experience

- Web: plain words, `reasonForm` for every reason and appeal, keyboard and
  focus order, 44px targets, axe clean, dates in the school's time.
- Phone: the superintendent, principal, athletic director and coach read; no
  writes in slice 1 and nothing in the offline queue.
- Every screen says what a fine is: "Recorded only. Pay the association
  directly."

### Operations

- Every association action goes in `state_association_audit_events` with ids
  and codes, never the summary or grounds. Every district action and every
  received message goes in the district audit.
- Notifications name no reason or person: "Your state association sent a
  notice for [school]. Open EduOS to read it." The coach's says "for you".
- New public routes: none. Association routes are viewer routes after
  `requireSession`, with CSRF and the per-account limiter after it.

## 6. Safety and governance check

- Forced RLS on every new table; association tables owner-only like db/355;
  district copies with `tenant_isolation`, a `definers_only` restrictive
  policy and `eduos_close_to_chief_of_staff`. Grants only in
  `runtime_grants.template.sql`.
- Definers use `SET search_path = public, pg_temp` and check roles with
  `eduos_ctx_role()`, never `eduos_is_table_owner()`.
- No student data crosses. No vendor access. No unapproved sharing: only the
  linked association and the target's district hold a sanction.
- No automatic effect on a student, a roster, eligibility, a championship
  entry or a coach's account. No automatic transfer. No grade change.
- No scoring, ranking or profiling of schools, coaches or minors from
  sanction history. No blocked capability.
- National administration and the platform operator can't decide, amend or
  delete a sanction.

## 7. Verification evidence

| Requirement | Evidence |
|---|---|
| Issue, amend, rescind, deliver, read | `test/integration/state-association-sanctions.test.js`: two districts, two associations, runtime role, viewer accounts |
| Every negative in section 5 | Same file, one test each, including the stored-shape check |
| Appeals, hearing, decision, issuer can't decide | `test/integration/state-association-appeals.test.js` |
| Forfeit through ATH-10 | Correction and verification in `test/integration/athletic-contests.test.js`, plus a cross-district case |
| RLS, grants, routes, limiter | `rls-coverage.test.js`, `migration-grants.test.js`, `route-inventory.test.js`, `limiter-order.test.js` |
| Web | Browser smoke with axe: association issues and decides; superintendent appeals; principal, athletic director and coach read; a teacher and district IT see nothing |
| Phone | Flutter test for the read-only notices screen and the coach's own view |
| Retention and legal hold | District copy purged per setting; kept under a hold; never cascades |

Report locally run tests separately from CI.

Gaps found while reading, for the build to settle:

- Three ways name an association today: the db/355 account id, the db/297
  `association_ref` slug and the db/159 agreement's slug. ATH-13 targets use
  the db/355 id with the mapping in dependency 2.
- `state_association_games` is purged the day after the game, and db/359's
  district copies cascade from the association's rows. A sanction must keep
  its own copy of the game's facts and must not cascade.
- Retention runs per district (`app.district_id`), so association-side tables
  have no purge and no legal hold. The audit table grows without limit.
- An association has no "suspended" status: only `pending` and `active`.
  There is no way to stop a compromised association from issuing sanctions
  short of removing its staff.

## 8. Ready-to-implement check

- [x] Problem and outcome stated.
- [x] Users, contexts, roles and authority stated (defaults pending the owner).
- [x] Scope, non-goals and dependencies stated.
- [x] Testable criteria with negative cases.
- [x] Data lifecycle and governance addressed.
- [x] Verification evidence named.
- [ ] Owner's answers to section 10.

## 9. Slice plan

1. **Slice 1: member list and sanctions.** The `association_members` message;
   issue, amend, rescind, close and fine marks; delivery to the district's
   copy; district reading on web and phone; the forfeit through ATH-10 with
   the sanction's reference. One migration, server and web, then Flutter.
   Slice 1 line (built, `367_ath13_association_sanctions.sql`): the superintendent sends the
   member list from the link (`POST /api/district/association-links/:associationId/members`,
   with the ATH-03 `association_ref`; resent by hand, not yet on each membership change); the
   athletics and admin groups issue, amend, rescind and close sanctions and mark fines on
   `/association/` (`/api/viewer/associations/:id/sanctions`); the district reads them
   (`GET /api/athletics/association-notices`) on Data links, Clubs & Sports, My teams and the
   phone; an ATH-10 correction carries `sanctionRef`. Shortcuts: a coach is matched by name on
   the team's coaching staff, and only when exactly one coach there has that name (two with the
   same name both see nothing; the superintendent still does); notices are in-app only. Integration test:
   `test/integration/athletic-sanctions.test.js`.
2. **Slice 2: appeals.** Filing and withdrawing, hearing date, decision with
   the issuer rule, amendment closing an open appeal, both histories.
   Slice 2 line (built, `370_ath13_sanction_appeals.sql`): the superintendent, or the sanctioned school's principal, files
   one appeal per sanction version with its grounds (3 to 2,000 characters, one line) by the version's appeal date in the
   school's time zone (`POST /api/athletics/association-notices/:sanctionRef/appeal`) and withdraws it with a reason
   (`.../appeal/withdraw`), while the district still links to the association; a vice principal, the athletic director
   and the coach read it only. The association's athletics and admin groups set or move the hearing date
   (`POST /api/viewer/associations/:id/appeals/:appealId/hearing`); only the admin group decides (`.../decide`: upheld,
   reduced with new terms, or overturned), never the staff member who issued that version. Reduced amends and overturned
   rescinds the sanction through slice 1's definers, each with its own signed `association_sanction` message; upheld
   changes nothing. An amendment closes an open appeal as superseded. Every step travels as a signed
   `association_appeal` (district to association) or `association_appeal_update` (back) message, kept in the district's
   `athletic_sanction_appeals` and append-only `athletic_sanction_appeal_messages` and in the association's owner-only
   `state_association_sanction_appeals` and append-only events. After the district unlinks, the association still records
   the outcome (shown as no longer reaching the district), and the district can't file or withdraw. Notices are in-app only
   with the school's name. Web: the notices card (file and withdraw, read for the rest) and `/association/` (hearing
   and decision); phone: the same read with file and withdraw. Shortcuts: one appeal per version whatever became of it
   (a withdrawn appeal can't be refiled on that version); rescinding or closing a sanction leaves its open appeal open for
   the association to decide (only "upheld" then applies); no notice to association staff when a district files.
   Integration test: `test/integration/athletic-sanction-appeals.test.js`.
3. **Slice 3 (after the owner):** what the public page shows, and any
   enforcement the owner wants (a postseason ban warning or block on ATH-11
   entries; a coach suspension shown on the team's staff list).
4. **Held:** student sanctions and ejections, until the owner answers and
   OPS-13's discipline decisions are settled.

## Owner's answers (22 December 2026)

The owner answered "Yes, use all 12": every suggested default in the open questions below is decided as written. The questions stay below as the record of what was asked.

## 10. Open questions for the owner

1. **Public page:** should a sanction show on the association's public page?
   Suggested: no for coaches ever; for schools and teams, only after it is
   final (appeal decided or deadline passed), showing school, kind and dates,
   never the summary.
2. **Students:** should ATH-13 ever record sanctions or ejections of
   students? Suggested: not until OPS-13 is decided; if built, only an
   ejection fact (game, date, number of games out), never a discipline record
   and never fed into eligibility.
3. **Who appeals:** may the sanctioned school's principal file an appeal, and
   may a coach appeal their own suspension? Suggested: the superintendent or
   that school's principal files; the coach can't file in EduOS, reads their
   own suspension, and the district files for them.
4. **Enforcement:** should EduOS enforce a postseason ban or coach suspension,
   or only record it? Suggested: record only in slices 1 and 2; later, a
   warning when the superintendent confirms an ATH-11 entry under a ban.
5. **Which association staff:** who issues and who decides appeals?
   Suggested: the athletics and admin groups issue; only the admin group
   decides, and never the person who issued it.
6. **Retention on the association side:** how long does the association keep
   a closed sanction in EduOS? Suggested: no automatic deletion in slices 1
   and 2; a period set by each association later, bounded by state law.
