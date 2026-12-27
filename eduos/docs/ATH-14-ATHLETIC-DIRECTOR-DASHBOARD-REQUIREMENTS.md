# ATH-14 athletic director dashboard: requirements (ENG-04)

Status: Part B slices 1 and 3 are built and in review (sections 7b and 7c), and
so is Part C, medical action cards for traveling teams (sections 7d and 7e);
the rest is a plan. Part A can be built from merged APIs. Part B (open challenges and games
against other districts) has the owner's answers in section 7a; two items
there are still open. The shared table's security review is done
([ATH-14 shared table security review](ATH-14-SHARED-TABLE-SECURITY-REVIEW.md)):
no-go for a table districts share, and a conditional go only for a facts-only
state hub, which waits on the owner's answers there.

## 1. Problem

A school's athletic director has no single place to see and run the school's
athletics. Today the pieces are spread over Clubs & Sports cards: activities,
events, eligibility, officials (ATH-08), team registrations (ATH-09) and
contests (ATH-10). There is no way to post an open challenge ("we want a
varsity basketball game on these dates") or to schedule a game with a school
in another EduOS district.

The owner asked (19 December 2026) for: all sports, event dates, schedules,
athletes' eligibility status, the official or referee status for each event,
the ability to create events or contests, the ability to post open
challenges, and competitions across districts and states.

## 2. Scope

### Part A: the dashboard (merged APIs only)

| Panel | Source on `main` |
|---|---|
| All sports at the school | `GET /api/activities` (kind sport) |
| Event dates and schedule | `GET /api/events?kind=sport`; create with `POST /api/activities/:id/events` |
| Eligibility status per team | `GET /api/activities/:id/eligibility` (computed now from district rules, audited, not stored, not a score) |
| Officials status per event | `GET /api/athletics/official-assignments` (ATH-08) |
| Contests and results | `/api/athletics/contests` (ATH-10); opponents are a same-district registration or an outside school by name |

Who: the school's athletic director (`eduos_is_athletic_director`) and the
principal; the superintendent sees every school. A coach sees only their own
teams, as today. No new route, table, grant or policy. Eligibility shows each
athlete's status only where `eduos_can_see_eligibility` already allows it.

### Part B: open challenges and games between districts (new)

- An athletic director posts an open challenge: sport, level, gender division,
  a date window, home or away, and an optional note. No student data.
- Another school's athletic director sees it and accepts it, proposing a date.
- Once both schools agree, each school has the game on its own schedule as an
  ATH-10 contest, with the other school as its opponent.
- The same flow works for a school in another EduOS district, including one in
  another state.

### Out of scope

Ticketing and money, transport booking, live streams, officials' pay,
recruiting or rating athletes, any athlete ranking or profile, and schools that
don't use EduOS (they stay "outside school by name", as ATH-10 allows now).

## 3. Why Part B is new

Every EduOS table holds one district's data under forced row-level security,
and the runtime role reads only the signed-in district. An open challenge that
another district can read, or a game both districts write to, is the first
athletics record that crosses that boundary. EduOS already moves records
between districts in one way: signed packages that the receiving district
reviews and accepts (the learner history transfers, HSP-06). It has no shared
table that two districts both read.

## 4. Options for Part B

| Option | How it works | Trade-off |
|---|---|---|
| 1. Signed exchange (recommended) | Each district keeps its own challenges. A district that opts in publishes its open challenges to a directory signed with its district key; an accepting district sends a signed acceptance, and each side writes its own contest. | Keeps row-level security as it is. Needs a small directory service and key handling, like the history transfers. |
| 2. Shared regional table | A new table outside one district (for example per state association) that athletic directors in member districts read and write. | Simplest to build, but it is a new tenancy level and weakens the one-district rule. Reviewed: no-go; at most a per-state hub holding no athletes ([security review](ATH-14-SHARED-TABLE-SECURITY-REVIEW.md)). |
| 3. In-district only for now | Open challenges are visible only inside the district; other-district games stay "outside school by name". | No new boundary. Doesn't give cross-district or cross-state play. |

## 5. Acceptance criteria (Part B, once the questions are answered)

- An athletic director posts, edits and withdraws a challenge for their own
  school only. A coach, teacher, parent, pupil or volunteer can't post or see
  challenges.
- A challenge holds no student names, rosters, eligibility or results.
- A district that hasn't opted in publishes nothing and receives nothing.
- Accepting creates a proposed contest on each side; neither school's
  schedule changes until its own athletic director or principal confirms.
- Withdrawing or declining is recorded with a reason code and audited.
- Another district sees each athlete only as `name` and `eligible`; the
  response has no other field (tested in two districts).
- Negative tests: a second district can't read the first district's
  unpublished challenges; a revoked district key stops new acceptances;
  nothing crosses for a district without opt-in.

## 6. Governance check

No student data crosses districts beyond an athlete's name and a yes-or-no eligibility flag, which the owner allowed for other districts' athletic directors and districts. No vendor access. No automatic transfers.
Row-level security stays as it is under options 1 and 3; option 2 needs its
own review before it could be chosen. That review
([ATH-14 shared table security review](ATH-14-SHARED-TABLE-SECURITY-REVIEW.md))
found it can't be built without weakening forced RLS, and that athletes' names
can't sit on any store no district owns.

## 7. Open questions for the owner

1. Who can see an open challenge: only the same district, districts in the
   same state association, any EduOS district, or the public?
2. Does a district have to opt in before its schools can post or see
   challenges from other districts, and who turns it on (the superintendent)?
3. Who can post and accept: the athletic director alone, or does the principal
   approve first?
4. What contact detail is shared with the other school: the athletic
   director's work email, a phone number, or messages inside EduOS only?
5. For a game between districts, who verifies the result: each district's
   superintendent for its own record, or the host district only?
6. Who assigns officials for a game between districts: the host school, as
   ATH-08 does for home games?
7. Which option in section 4 should be built: the signed exchange (recommended),
   a shared regional table, or in-district only for now?
8. How long are closed or expired challenges kept before deletion?

## 7a. Owner's answers (Mathew, 19 December 2026)

| # | Answer | What it means for the build |
|---|---|---|
| 1 | The athletic director sets the schedule. Games and contests get both districts' approval when they aren't under state oversight. | A challenge is visible to the districts taking part. A game between districts needs approval from each district (its superintendent) unless the state association oversees it. |
| 2 | Districts set it up by answering setup questions. | A district setup step (the superintendent) turns cross-district play on and records the choices in rows 7 and 8. Nothing is on by default. |
| 3 | Posting and accepting is delegated to the athletic director. | The athletic director posts and accepts; the principal doesn't approve first. |
| 4 | All contact details that are available. | The athletic director chooses which of their work email, work phone and EduOS messages the other school sees. No personal contact detail is shared unless they choose it. |
| 5 | The host school confirms scores, with district oversight. | The host school reports and confirms the score; its district superintendent verifies it, as ATH-10 does today. The visiting district reads the confirmed score. |
| 6 | The host school handles officials, except playoffs, where the state association does. | ATH-08 host assignment stays. Playoff officials come from the state association's records (ATH-11 and ATH-12). |
| 7 | Signed exchange or a shared table, depending on state guidelines. | The district setup records which one the state uses. The signed exchange is built first. The shared table is a new boundary across districts and needs its own security review before it is built. |
| 8 | The state and the district set the retention holds. | Retention for closed and expired challenges is a district setup value, bounded by the state rule, and existing legal holds apply. No hard-coded period. |

Rule (Mathew, 19 December 2026): where a state has athletic conferences and
regions, they are built in by name, using the ATH-04 groupings (conference,
league, division and region names). When another district's athletic director
or district views an athlete, it sees only the athlete's name and whether they
are eligible (yes or no). It sees no grades, attendance, reasons for
ineligibility, grade level, jersey, identifiers or any other record. A
cross-district response carries exactly two fields per athlete, `name` and
`eligible`, and an integration test in two districts proves that the other
district receives those two fields and nothing else, and that the home
district's own view is unchanged.

Decided (Mathew, 19 December 2026): build the signed exchange first; the shared
table waits for its own security review.

Planned in [state association accounts](ATH-14-STATE-ASSOCIATION-ACCOUNTS-REQUIREMENTS.md) (owner's review): how a state association is represented in EduOS for playoff
officials and for state-overseen games (EduOS has no state-association account
today). The shared table's security review is done
([ATH-14 shared table security review](ATH-14-SHARED-TABLE-SECURITY-REVIEW.md),
20 December 2026): no-go for a table districts read and write, and for any shared
store holding athletes; a conditional go for a per-state hub outside the district
database that holds challenge facts and game agreements only. The hub waits on
the owner's answers in its section 9 and belongs with slice 4. The database and
the setup route still refuse turning the shared table on.

## 7b. Part B slice 1 (built)

Open challenges and games between districts on the same EduOS deployment, as a
signed exchange (`src/athletic-challenge-routes.js`, `src/federation/challenge.js`,
migration `345_ath14b_cross_district_challenges.sql`).

- **Setup.** The superintendent answers the setup questions on the web: on or
  off, the state's model (signed exchange or shared table), how many days to
  keep closed and expired challenges, and an optional state rule reference.
  Only the signed exchange can be turned on. Nothing is on by default.
- **Challenges.** The school's athletic director posts an open challenge for an
  approved team registration, withdraws it with a reason code, and accepts
  another district's challenge with a date and time. Accepting proposes a game
  on both sides; it schedules nothing.
- **Games.** Each athletic director confirms or declines (with a reason code)
  the game, and each district's superintendent approves it. Each side
  schedules its own ATH-10 game only after both confirmations and both
  approvals.
- **Contact.** The athletic director chooses what the other school sees: their
  work email, a typed work phone, or both. EduOS messages are not offered,
  because no messaging between districts exists.
- **Who sees what.** The board shows open challenges from every other district
  that has turned the exchange on. No student data crosses: a challenge and a
  game carry the school, sport, level, dates, hosting and the chosen contact.
  Every change that reaches the other district is a signed message, delivered
  only while both districts are opted in, and audited.
- **Where.** On the web, a Games with other districts card on Clubs & Sports
  and on the superintendent's Data links. On the phone, the athletic director
  withdraws, accepts, confirms, declines and schedules, and the principal
  reads; posting a challenge and the superintendent's setup and approval stay
  on the web.

Left for later slices:

- Slice 2 (built, `db/419`): the score message to the other district, and the
  retention purge of closed and expired challenges. The host school's athletic
  director sends the result once its district's superintendent has verified it
  (ATH-10); the visiting district's athletic director, principal and
  superintendent read two numbers and an outcome. The purge uses the district's
  own `closed_retention_days`, removes closed challenges and declined games, and
  leaves scheduled games alone; a legal hold stops it.
- Slice 3: the cross-district roster of `name` and `eligible` (decided below;
  built, section 7c).
- Slice 4: districts on other EduOS deployments.
- The shared table (reviewed: no-go as a shared table; at most a facts-only
  state hub with slice 4, see the
  [security review](ATH-14-SHARED-TABLE-SECURITY-REVIEW.md)), state-association
  accounts, and private-school links.

Decided (Mathew, 20 December 2026), on whether another district may see an
athlete's eligibility without a parent's consent: "District decides". The
district's superintendent turns eligibility sharing with other districts on or
off for the whole district in the setup step; it is off until they turn it on.
This is separate from the SPORT-05 attestations to a state association, which
keep their per-athlete parent agreement. Defaults taken for slice 3, which the
owner can change: only the other school's athletic director receives the
roster; an athlete whose status is pending (not enough records for a decision)
is left out rather than sent as not eligible.

## 7c. Part B slice 3 (built)

The other team's roster for an agreed game, as `name` and `eligible` only
(`src/athletic-challenge-routes.js`, `src/federation/challenge.js` kind
`eligibility_roster`, migration `346_ath14b_cross_district_rosters.sql`).

- **District decides.** The superintendent's setup has a "Share eligibility"
  choice, off by default. Leaving it out of a save turns it off. Turning it off
  removes every roster the district already sent.
- **Sending.** For a game both athletic directors confirmed and both
  superintendents approved, the school's athletic director presses "Share
  roster" on the web (`POST /api/athletics/cross-district-games/:id/roster`).
  The server computes each athlete's status from the district's own rules (the
  same inputs as the home eligibility view), leaves out pending athletes, sends
  eligible athletes as true and the rest as false, signs it and delivers it only
  while both districts are opted in and the sending district shares.
- **Receiving.** Only the other school's athletic director reads it
  (`GET .../roster`; `{shared:false}` when none or sharing is off), on the web
  and on the phone, as each name with "Eligible" or "Not eligible". The
  principal, the superintendent, coaches, families and the chief of staff of
  that district can't read it, in the API or the database. Each athlete is
  exactly `{name, eligible}`, checked when signed, when delivered and by a
  database constraint. Only the latest roster per game is kept, outside the
  message log (which the other district's leaders can read). Receipt is audited
  in the receiving district without names.
- **Unchanged.** The home district's own eligibility view, and SPORT-05
  attestations to a state association.

Rule (Mathew, 20 December 2026): "For some contest cross state will be
needed." Games between districts, the eligibility roster and the medical action
cards are never limited to districts in one state. The board shows every other
opted-in district, whatever its state; each district's own state model and
retention setting apply to its own records.

## 7d. Part C: medical notes for traveling teams (owner's answers; built in 7e)

Ask (Mathew, 20 December 2026): "For traveling teams that don't bring there own
trainer note for certain athletes can be passed so the potential medical
examiner is up to date."

Owner's answers (Mathew, 20 December 2026):

| # | Question | Answer | What it means for the build |
|---|---|---|---|
| 1 | What travels | "Yes just the action card" | Only the HO-02 action card (`ho_care_plans` H2: condition name, what to do, where the medicine is, who to call). Never the nurse's clinical text, visits or anything else in the Health Office. |
| 2 | Guardian approval | "When they signup to play that is policy that is stated" | The sports signup states the sharing policy. A card travels only for an athlete whose guardian completed a signup that showed it, and only while the card is active and shared under HO-02. |
| 3 | Who sends | "Nurse and/or physical trainer" | The home school's nurse or its athletic trainer picks the athletes for one agreed game between districts. |
| 4 | Who receives | "new trainer or medical examiner and the ad since they are responsible for the event management" | The host school's athletic director and a new athletic trainer (or medical examiner) account assigned to the game. Nobody else in the host district. |
| 5 | How long it's kept | "the day after unless treatment is needed then it is retained until the primary school updates the medical log" | Deleted the day after the game. If the host records that an athlete was treated, that athlete's card stays until the home school's nurse marks the Health Office log updated; then it is deleted. |

Build notes (defaults the owner can change):
- A new `athletic_trainer` school membership role. It sees action cards for its own school's athletes on the teams it covers and, at a host school, the cards sent for the games it is assigned to. It is never a Health Office reader for anything else. (Home side built in 7e, db/353: EduOS has no trainer-to-team assignment, so "the teams it covers" is every active sports roster at its school.)
- Every read of a sent card, at home and at the host, goes in the Health Office read log, as HO-02 reads do.
- "Treated" is a yes/no mark with a time, set by the host trainer or athletic director. The home nurse gets an in-app notice that names no condition and no health detail, only that an athlete from the game needs a log update.
- The signup statement is the district's own wording, shown to the guardian at signup and stored with the signup.
- The card crosses districts through the signed exchange, as the roster does, into a table only the host's assigned trainer and athletic director can read.
- Negative tests: the host principal, superintendent, coaches and any other trainer can't read a card; nothing is sent without the signup statement; a card is gone the day after the game unless treated; clinical text never appears in any response.

Step A (built, migration `347_ath14c_athletic_trainer_role.sql`): the
`athletic_trainer` school membership role. A school's principal, the
superintendent or district IT makes the account, at one school. It is closed by
default like the volunteer: every table with row security returns nothing to
it except its own account rows and notifications, and the Health Office
definers answer nothing for it. Its only tab is Alerts, on the web and the
phone. Part C later added its Traveling teams tab (section 7e).

There was no guardian sign-up for a sport in EduOS: a learner joins a sports
team themselves (`POST /api/activities/:id/join`), with no guardian step. The
owner's answer (Mathew, 20 December 2026): "District sports slip". The district
writes the statement once a season and a guardian signs it for each child
(section 7e, step B).

## 7e. Part C (built)

Routes in `src/district-sports-slip-routes.js` and
`src/athletic-medical-card-routes.js`; migrations
`347_ath14c_athletic_trainer_role.sql`, `348_ath14c_district_sports_slips.sql`
and `349_ath14c_traveling_medical_cards.sql`; signed message kind
`medical_card` in `src/federation/challenge.js`. Every check is in the
definers; the routes check the input first. Games may cross state lines.

What each role does:

- **Superintendent (district office).** Writes the season's district sports
  slip (season name, dates, the district's sharing statement, at most a year)
  and closes it, on the web (Data links). A new version for overlapping days
  closes the old one, and guardians answer again. Sees how many signed and
  declined, never who.
- **Guardian.** Reads the slip and signs or declines it for each child, typing
  their name and ticking that they are the parent or guardian, on the web
  (Clubs & Sports) and on the phone (Forms). The signature keeps the statement's
  hash, version, signer and time; only the latest answer on the current
  version counts. Never queued offline.
- **Home nurse or home athletic trainer** (the traveling school). For an agreed
  game in another district (both athletic directors confirmed, both
  superintendents approved), lists the team as names with "No signed sports
  slip", "No shared card" or the number of shared cards, ticks athletes and
  presses Send cards. Only athletes whose guardian signed the slip for the
  game's season and who have an active HO-02 action card shared with staff can
  be ticked or sent. Only the four plain fields go (the condition's name, what
  to do, where the medicine is, who to call), signed; never the clinical text.
  Web only (Health office for the nurse, Traveling teams for the trainer).
- **Host athletic director.** For an agreed game it hosts, picks the game's
  athletic trainer from the school's active trainers (or none), reads the
  visiting team's cards and marks an athlete treated, on the web (Clubs &
  Sports, Games with other districts).
- **Athletic trainer at its own school** (db/353; owner, Mathew, 20 December
  2026: "Fix their cards to see their home school also"). Reads the HO-02
  action cards of its own school's athletes under "Our athletes", on the web
  (Traveling teams) and the phone: the same four plain fields, never the
  clinical text, only active cards shared with staff, only for learners on an
  active roster of a published sport at that school, and only while the
  trainer holds an active athletic trainer membership there (a session that
  outlives the membership reads nothing). No signed sports slip is needed at
  home: the slip governs what leaves the district. Read only; each read is
  logged.
- **Host athletic trainer** (the one assigned to that game). Reads the cards
  and marks an athlete treated, on the web and the phone (Traveling teams).
  Any other trainer at the school reads nothing.
- **Home nurse, after treatment.** Gets an in-app notice that names the
  athlete's first name, the host school and the day, and no health detail;
  sees the follow-up in Health office and presses Log updated, which deletes
  the card on both sides. Web only.
- **Everyone else** (the host principal and superintendent, coaches, the
  chief of staff, families, learners): no cards, in the API or the database.

Kept: every untreated card is deleted the day after the game; a treated card
stays until the home nurse marks the log updated. Every read of a card or of
the team list goes in the Health Office read log.

Web only: writing and closing the slip, sending cards, assigning the trainer,
the host athletic director's reading, and the nurse's Log updated. The phone
has the guardian's signature and the host trainer's reading and Mark treated.

Built later (migration `353_ath14c_home_athlete_cards.sql`, route
`GET /api/athletics/medical-cards/home`): build note 1's home-side reading, as
above. Not built: any card change after it was sent (a new send replaces it).

Tests: `test/integration/athletic-trainer-role.test.js`,
`district-sports-slips.test.js` and `athletic-medical-cards.test.js` (two
districts in two states, as the runtime role; the home reading's negatives: a
trainer at another school or district, a trainer whose membership ended, a
coach, teacher, nurse, principal, parent or superintendent, a learner on no
roster, an inactive roster or a club only, and an unshared or draft card); the browser smoke test (nurse
send and log update, host athletic director assign, read and treated, trainer
read and treated, superintendent writes the slip, guardian signs, axe on each,
no clinical text, a host principal and a coach see and ask for no cards);
Flutter `test/travel_cards_test.dart`.

## 8. Verification plan

Part A: browser smoke with axe and Flutter tests for each panel, and a negative
test that a non-director teacher and a parent get no dashboard. Part B: runtime
role integration tests in two districts for every rule in section 5, plus the
migration grant and RLS coverage checks.

## Owner decision (19 December 2026): private schools in competitions

When a private school takes part in a competition with district schools, it acts like a school in that district for the competition (schedules, registration, results, eligibility flag), but it keeps control of its own records and decisions. The only limits on it are the rules its state sets (for example state athletic association rules). The district does not gain access to the private school's data or authority beyond what the competition needs.

What this means for a build (not built yet):
- A private school joins a district's competition by an explicit link, never by becoming part of the district. It has no district-only permissions and sees no other school's data.
- Across the link only what ATH-14 already allows is shared: an athlete's name and a yes-or-no eligibility flag, and the contest and its result.
- State rules (association membership and eligibility) apply to it as they apply to a district school; the district does not override them or the private school's own.
- Open: which state rule set a private school follows when its state differs from the district's, and who in the private school (administrator or athletic lead) accepts a challenge.
