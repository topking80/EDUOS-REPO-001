# I18N-01: administrator-controlled translation setup (ENG-04 brief)

Status: **slice 1 (server) built on 31 December 2026 as `db/435` and `src/language-routes.js`; slice 2 (web screens) in `public/app/app.js`; slice 3 (phone screens) in `mobile/flutter/lib/ui/screens/`; nothing is translated yet.** It covers the "administrator-controlled translation setup" slice of the [roadmap](MASTER-ROADMAP-PR-BACKLOG.md) (owner direction, 23 December 2026) and builds on the [guardian languages brief](I18N-01-GUARDIAN-LANGUAGES-REQUIREMENTS.md). Source read at main `3a1e4371`. Choices marked **assumed** are defaults for the owner to change.

## 1. Problem

- **Problem:** nothing lets a school say that a particular family or child should get translation, or in which language. The owner wants an administrator to turn it on while the family or child is set up.
- **Users and context:** district-school principals, vice principals and superintendents; linked guardians; pupils with their own account.
- **Current behavior (source audit):**
  - Each person chooses their own app language (`db/293`, `GET`/`PUT /api/me/language`, `src/language-routes.js`). Only reviewed catalogues are offered; Spanish is still a draft, so nothing is offered today.
  - There is no translation engine, no translation switch for a school, family or child, and no staff screen for a family's language. The school-wide translator in section 11 of the guardian languages brief is not built.
  - District schools have no "family" record. A family is the set of active links between accounts and students (`student_user_links`), added by invitation (`/api/guardian-invitations`) and ended or restored by school leaders (`src/guardian-link-routes.js`). Web and phone show those links under a student's records and privacy.
- **Desired outcome:** for one linked person and one child at a time, an authorized administrator records whether translation is on and in which language; the person can see it and turn it off.

## 2. Scope

- **In scope:** one setting per active link (guardian, parent or pupil account, with one student); the administrator's screen beside the existing family links; the person's own view; web and Flutter; audit.
- **Out of scope:** translating anything (the engine benchmark and each translated surface are later, separately approved slices); safety and emergency text; changing anyone's own app language; a school-wide or district-wide "turn on for everyone"; homeschool and private schools.
- **Dependencies:** `student_user_links`; the guardian language preference (`db/293`); audit. A new table is needed, so building starts only after the owner approves the migration.

| Action | Who |
|---|---|
| Turn on, turn off, choose the language | The principal or vice principal of the child's school; the superintendent (the same people who invite guardians) |
| See the setting | Those administrators; the person it is about |
| Turn it off for themselves | The person it is about (**assumed**: less processing never needs permission) |
| Ask for a change | The person, through the existing message to the school |
| Teachers, nurses, other staff, other families | No access (**assumed**) |

## 3. Rules

- Off unless an administrator turned it on. A new link, a restored link and an invitation start off.
- One setting per person and child. Siblings are set one by one. Two guardians of one child are set separately, and neither sees the other's.
- No mass change: one request changes one person for one child.
- **Precedence:** the person's own app language (`db/293`) keeps deciding the app's fixed wording. This setting is only for translated content, and never overwrites that choice. When the two languages differ, translated content uses this setting.
- The language is one of a fixed server list. **Assumed:** `es`, `zh-Hans`, `tl`, `vi` (wave 1 of the guardian languages brief).
- The setting grants no access. It has no effect for an ended link, and a custody restriction still decides what that person may see.
- Turning it off takes effect at once.
- **Until a translation surface ships, the setting changes nothing that anyone reads.** Every screen that shows it says so: "Translation isn't available yet."
- Safety and emergency text is never machine translated.
- **Assumed:** this setting is how translation gets turned on, in place of section 11's school-wide principal switch. The district's ability to turn translation off for a school arrives with the first translation surface.

## 4. Acceptance criteria

- **Happy path:** a principal turns translation on in Spanish for one guardian of one child; the guardian sees it; the principal turns it off; the guardian sees it is off.
- **Authorization:** staff at another school, another district, a teacher, a nurse, a pupil (for anyone else) and the child's other guardian can neither read nor change it. A guardian can turn their own off and cannot turn it on.
- **Negative cases:** an unsupported language is refused with 400; a link that is missing or ended is refused with 404; two administrators saving at once leave one result and the second is told to reload; a repeated save changes nothing.
- **Failure and recovery:** a lost reply can be retried safely; a failed load never reads as "off".
- **Data lifecycle:** one row per person and child: on or off, language, who set it and when. Deleted with the child's records or the account; history stays in the audit log. No message or other content is stored or sent anywhere.
- **User experience:** web and Flutter; keyboard, screen reader, 44px targets, larger text and high contrast as in [`DESIGN.md`](../../DESIGN.md).
- **Operations:** an audit event for every change, holding ids, on or off and the language. No notification in the first version.

## 5. Safety and governance

Forced row-level security with no table grants wider than the rules above; CSRF and a per-account limit on writes. No outside service, new dependency or student text is involved. LIVE-01 stays **HOLD**.

## 6. Verification

| Requirement | Evidence |
|---|---|
| Who can read and change | Integration tests as the runtime role, positive and negative, two schools and two districts, two guardians of one child |
| Off by default, ended link, custody | Integration tests |
| Concurrent saves and repeats | Integration tests |
| Migration and grants | `migration-grants`, `rls-coverage` and upgrade-path tests |
| Screens | Browser smoke with axe; Flutter widget tests; device check left to the owner |

## 7. Slices, one PR each

1. Migration, API, grants and integration tests.
2. Web screens for the administrator and the person.
3. Flutter screens for the administrator and the person.

## 8. Questions for the owner

Slice 1 was built on the **assumed** answers above, on the owner's instruction to build it. Changing one later needs a new migration or route change.

1. Is one setting per person and child right, or one per child for everyone linked?
2. May a guardian or pupil turn their own off?
3. Which languages may an administrator choose?
4. Does this replace the school-wide translator switch, or sit under it?
