# ATH-14 — State association accounts and page (requirements, ENG-04)

Status: owner answered 20 December 2026 (section 7). Slice 1 (accounts, vouching, page, roles, district chairs; no student data) is next. Athlete details for associations wait on one more answer.

## 1. Problem

- **Problem:** EduOS has no account for a state athletic association (for
  example UIL in Texas, FHSAA in Florida, WIAA in Wisconsin). Nobody can assign
  playoff officials (ATH-14 answer 6) or oversee state games between districts
  (answer 1). Today an association is only a text reference
  (`association_ref`) on a school's membership (db/297), team registrations,
  contests and championship records (ATH-03 to ATH-12).
- **Owner's ask (Dec 20, 2026):** "Create a state association page using roles
  that each state has predetermined on their website."
- **Desired outcome:** each association has one page in EduOS, its staff sign in
  with roles named the way the association names them on its own site, and
  each role does only the EduOS work that title is for.

## 2. Roles come from the association's own site

Associations publish their staff by title, and the titles differ by state.
Read on Dec 20, 2026:

| Association | Titles on its staff page |
|---|---|
| UIL (Texas), athletics contact page | Director of Athletics; Assistant Athletic Director. District chairs are listed per sport. |
| FHSAA (Florida), staff directory | Executive Director; Associate Executive Directors for Eligibility & Compliance, Athletic Services, Officials Services, Administrative Services and Financial Services; Administrators of Eligibility & Compliance, of Athletics and of Officials; Coordinator of Athletics. |
| WIAA (Wisconsin), staff page | Executive Director; Associate Director; Assistant Directors; Director of Communications; operations staff. |

So EduOS can't hard-code one list. Plan:

1. **Titles are the association's own.** When an association is set up, its
   titles are entered from its published staff page, with that page's address
   and the date it was read. EduOS shows those titles, not its own.
2. **Each title maps to one EduOS role group.** EduOS keeps a short fixed list
   of what association staff can do, and the association's executive maps each
   of its titles to one group:

| EduOS role group | What it can do in EduOS | Example titles |
|---|---|---|
| Association admin | Keep the page, its titles and its staff list; map titles to groups | Executive Director |
| Athletics | Mark a game between districts as state-overseen; publish state and national championship records (ATH-11/12) | Director of Athletics, Administrator of Athletics |
| Officials | Assign officials for playoff games and state-overseen games (ATH-08 records) | Administrator of Officials, Associate Executive Director of Officials Services |
| Eligibility | For a state-overseen game only, read the name-and-eligible roster that a district chose to share (the same two fields as ATH-14 slice 3) | Administrator of Eligibility & Compliance |
| Staff (listed only) | Appears on the page; no EduOS access | Communications, finance, marketing, operations titles |

3. **District-level roles** like UIL's district chairs are in slice 1 (owner,
   Dec 20): a title held by a district employee for one sport and one district
   grouping.

## 3. The page

- One page per association: its name, state, website, the sports it governs,
  its member schools in EduOS (from db/297 memberships), and its staff by title.
- The page shows each staff member's title. A name, work email and work phone
  show only if that person turns them on, as with the athletic director's
  contact choice in ATH-14 answer 4.
- Member districts' athletic directors and superintendents can read the page.
  No student appears on it.

## 4. Where associations live and who reaches what

- An association isn't a district, so its account sits outside the district
  tenants, as the shared table review recommends for anything statewide. It
  holds no student records.
- It reaches district data only through the existing signed exchange (db/345,
  db/346), for games the districts agreed to and the association oversees, and
  only what each district's own setup allows. Forced RLS and the one-district
  rule stay as they are.
- Every association action is audited. Retention for its records follows the
  state and district holds (ATH-14 answer 8).

## 5. Acceptance criteria (for the build)

- Happy path: an association admin enters its titles from its site, maps them,
  invites staff, and an Officials-group user assigns officials to a playoff game.
- Authorization (negative tests): a Staff-group user gets no EduOS action; an
  Athletics user can't assign officials; an Eligibility user reads a roster only
  for a state-overseen game whose district shares eligibility, and sees only
  name and eligible; another state's association sees nothing; no association
  user reads any district table directly.
- The page shows no personal contact unless the person turned it on.
- **Slice 1 (web):** the superintendent and district IT propose and vouch for associations in a State associations
  card on Data links; the association's page at `/association/` has the public side (active associations by
  state, one association's sports, staff titles, opted-in contacts and district chairs) and, for its staff signed
  in with a viewer account, invitations, the admin area (page, titles mapped to role groups, staff invites and
  removal with a reason, chairs) and each member's own contact choice. Member schools on the page wait for a later slice.
- **Slice 2 (web):** the superintendent links the district to an active association and unlinks it with a reason in
  the State associations card (district IT keeps the slice 1 view); on a scheduled game between districts the host
  athletic director marks the overseeing association and each side's athletic director sends its roster; on
  `/association/` the Eligibility and admin groups see each overseen game with its rosters as name, school, grade and
  Eligible or Not eligible, and nothing else.
- **Slice 3 (web):** when the host athletic director marks a game state-overseen, a "This is a playoff game" checkbox
  sends the playoff mark; on an overseen game each side's athletic director sees "Playoff" when it is one and the
  officials the association assigned (name and role), told plainly that on a playoff game the state association
  assigns the officials. On `/association/` the Officials and admin groups keep the officials list (name,
  registration number, sports, certified dates; retire with a reason) and, for each playoff game the association
  oversees, assign an active official with a role and remove one with a reason; other groups don't see these sections.

Slice 1 (server): `db/355_ath14_state_associations.sql`, `src/state-association-routes.js` and `scripts/activate-state-association.js` build the accounts, three-district vouching (or the operator's activation), the public page with opt-in contacts, title-to-group mapping, staff invites to a viewer's verified email, district chairs and the audit trail, tested in `test/integration/state-associations.test.js`; officials, oversight and eligibility reading are later slices.

Slice 2 (server): `db/357_ath14_association_oversight.sql`, `src/state-association-routes.js` and `src/athletic-challenge-routes.js` build the superintendent's links to associations, the host athletic director's oversight mark on a scheduled game both districts' associations share, each district's signed `association_roster` (name, school, grade, eligible; slip-granted athletes only, pending left out, never a reason), the Eligibility and admin groups' read, deletion on unlink and the day-after-game purge, tested in `test/integration/state-association-oversight.test.js`.

Slice 3 (server): `db/359_ath14_association_officials.sql`, `src/state-association-routes.js`, `src/athletic-challenge-routes.js` and `src/federation/challenge.js` build the playoff mark on the oversight (default false), the association's officials list (name, registration number, sports, certified dates; retire with a reason) kept by its Officials and admin groups, assignment of an active official certified on the game day to a playoff game it oversees (one per official per game; removal with a reason), each change signed as `association_official` (game, name, role, assigned or removed) to both districts and read by either side's athletic director, principal or superintendent, and the ATH-08 guard refusing the district's own assignment on such a game, tested in `test/integration/state-association-officials.test.js`.

- Slice 1 (phone): the superintendent and district IT list pending and active
  associations with their vouches, vouch for one and propose one in
  `state_associations_screen.dart`; association staff use the web page, and a
  teacher or principal gets no way in (`test/state_associations_test.dart`).

Slice 2 (phone): in `state_associations_screen.dart` the superintendent links the district to active associations and
unlinks one with a reason (the screen says unlinking deletes the association's copies of the district's rosters at once),
while district IT keeps the slice 1 view; in `cross_district_games_screen.dart` the host athletic director marks a
scheduled game as overseen by an association both districts link to, the other side never sees Mark, and on an overseen
game each side's athletic director sends its own roster (name, school, grade, eligible, only for athletes whose guardian
signed the district sports slip), never queued offline (`test/state_associations_test.dart`,
`test/cross_district_games_test.dart`).

Slice 3 (phone): in `cross_district_games_screen.dart` the host athletic director marks oversight with a "This is a playoff
game" switch (sends `playoff`), the other side never sees Mark or the switch, and on an overseen playoff game each side's
athletic director sees "Playoff", a line that the state association assigns the officials, and its officials as name and
role (`/association-officials`); association staff use the web page, and nothing is queued offline
(`test/cross_district_games_test.dart`).

## 7. Owner's answers (20 December 2026)

1. **Who confirms an account:** an EduOS platform admin, or admins from three
   different districts, vouch for it. Until then nobody on it can sign in.
2. **Two associations in one state:** one page each (UIL and TAPPS), since both
   run events.
3. **Eligibility group:** the owner said states can see district and student
   information, and then chose the fields (20 December 2026, "Name, school,
   grade, eligible"): each athlete's name, school, grade and whether they are
   eligible, and nothing else, only for athletes whose guardian signed the
   season's district sports slip. Never the reason an athlete is not eligible.
4. **Page:** a public side (name, state, website, sports, member schools, staff
   titles, opted-in contacts) and a private administration side for its staff.
5. **District chairs:** now, in slice 1.
6. **Onboarding:** associations already have offices; the work is getting them
   to adopt EduOS, so the setup has to be something their office can do.

## 7a. Slice 2 plan: state-overseen games and the eligibility roster

Defaults the build takes from the owner's answers (each can be changed):

1. **A district joins an association in setup.** The superintendent links the
   district to an active association (off by default; more than one allowed).
   Unlinking stops every send at once and deletes the association's copies of
   that district's rosters (ATH-14 answer 4).
2. **The host marks a game state-overseen.** For a scheduled game between two
   districts, the host school's athletic director marks it as overseen by an
   association that both districts are linked to. The association can't create
   games in this slice and can't see games nobody marked.
3. **The roster the association reads.** For an overseen game, each district
   sends its own team's roster as a signed exchange message: each athlete as
   exactly {name, school, grade, eligible}, only athletes whose guardian signed
   the open district sports slip, pending athletes left out. It is the district's
   own send, not the association reading district tables. Only the association's
   Eligibility and admin groups read it, and only for that game. It is deleted
   the day after the game, or when the district unlinks.
4. **Later slices:** the association's own officials list and assigning them to
   playoff games (answer 6); state oversight replacing the two superintendents'
   approvals (answer 1); association-created playoff games.

## 7b. Slice 3: officials for playoff games

Owner's answer 6: "the host school handles the officials unless it is a playoff match then the state association handles
it". When the host athletic director marks a game state-overseen, it also says whether it's a playoff game (default no).
On a playoff game the association's Officials and admin groups assign officials from its own list (adults: name,
registration number, sports and certified dates; no contact details): only an active official certified on the game day,
each with a role (referee, umpire, judge, line, other), at most once per game, and removed with a reason that stays with
the association. Each assignment and removal reaches both districts as a signed message holding only the game, the
official's name, the role and whether they were assigned or removed; either side's athletic director, its principal and
its superintendent read the current list. On that game the district's own ATH-08 assignment for its contest is refused;
every other game keeps ATH-08 as it is. The association's assignments, and the districts' copies, go with its game: when
a district unlinks, or the day after the game.

## 8. Original open questions

1. Who confirms that an association account really belongs to that
   association before its admin can sign in: the platform operator, with a
   signed agreement?
2. Some states have more than one association (Texas has UIL and, for private
   schools, TAPPS). One page each?
3. May the Eligibility group read rosters at all, or should officials and
   oversight work without any athlete names?
4. Should the page be public, or only for member districts' staff?
5. Build district chairs (UIL's per-sport district roles) now, or later?

Sources read for section 2: https://www.uiltexas.org/athletics/contact,
https://fhsaa.com/staff.aspx, https://wiaawi.org/About-WIAA/Staff
