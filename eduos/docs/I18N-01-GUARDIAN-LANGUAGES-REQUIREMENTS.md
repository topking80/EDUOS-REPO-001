# I18N-01: multilingual guardian app (ENG-04 brief)

Status: **proposal, 9 December 2026.** No code has been written. Prepared from the owner's request to make the guardian (parent) app multilingual, after reading how LanguageTool organises language support. The owner is away; choices marked **assumed** are defaults for review, not decisions.

## 1. Problem

- **Problem:** a guardian who does not read English well cannot use the guardian app for attendance, pick-up, permissions, notices or emergency messages.
- **Users and context:** guardians in district schools first. Homeschool and private-school families follow later by the same mechanism.
- **Current behavior (read from the repo):** the web app (`public/app/index.html`, `lang="en"`) and the Flutter app have no string catalogue and no stored language preference. Strings are written inline. Server text for safety and notices is English in `src/safety-model.js` and `src/district-alert-model.js`. The only language field today is a resource's own language (`db/171`).
- **Desired outcome:** a guardian picks a language once; the app, the pick-up pass and the safety and notice text they receive appear in it, with English as the fallback.

## 2. What LanguageTool teaches (it does not translate)

LanguageTool checks grammar; it is not a translation or localisation tool, so it cannot supply this feature. Its structure is worth copying:

- **Language codes:** BCP-47 tags (`es`, `es-MX`, `pt-BR`), with a variant falling back to its base language.
- **One module per language:** each language is a self-contained set of files, not a switch in shared code. Here: one catalogue file per language.
- **Per-language maturity:** it states how complete each language is. Here: each language carries a status (`complete`, `partial`, `machine-draft`), shown to the owner and never presented to guardians as official when it is a draft.
- **Self-hosted, no cloud call:** no student or family text leaves EduOS for translation at run time.
- **Human-reviewed rules:** a language ships only after a speaker has reviewed it.

## 3. Scope (proposed)

- **In scope:** a catalogue of the guardian app's strings; a per-user language preference; the web and Flutter guardian screens; server-side text sent to a guardian (safety, district alerts, notices, pick-up) chosen by the guardian's language; right-to-left layout when a language needs it.
- **Out of scope:** translating free text that people write (messages, notes, grades comments); live machine translation of user content; teacher and staff screens (a later slice); any call to an outside translation service.
- **Dependencies:** SAFE-06 alert text; the notification rules for safety text; accessibility rules in `DESIGN.md`.
- **Authority:** each guardian sets their own language. A school or district may set a default for a school. The district approves which languages are offered (assumed).

## 4. Acceptance criteria (proposed, testable)

- **Happy path:** a guardian chooses Spanish; the guardian screens, the district alert text and the pick-up instructions appear in Spanish; any missing string appears in English, never blank.
- **Authorization:** a guardian changes only their own language; no staff or other family can read or set it.
- **Negative cases:** an unknown or malformed language code is refused with 400; a language marked `machine-draft` is not offered for safety text; a string that is missing never hides an emergency message.
- **Failure and recovery:** if a catalogue fails to load the app falls back to English and keeps working.
- **Safety text:** emergency and safety wording is translated by a person and kept generic. No sensitive words appear in a notification in any language.
- **Data lifecycle:** one preference per user; no new record of what the guardian read. No text leaves EduOS.
- **User experience:** language picker reachable by keyboard and screen reader; the page `lang` attribute matches the chosen language; text may be longer than English, so 44px targets and layouts hold; right-to-left works where offered.
- **Operations:** an audit event when a language is changed; a test that every catalogue has the same keys as English.

## 5. Safety and governance

- No new blocked capability. No outside service receives family text. No tracking of what a guardian reads.
- The language preference is personal data: guardian-controlled, deleted with the account.
- No compliance or "certified translation" claim without documented review.

## 6. Proposed first slice (assumed)

1. A language preference per user (`db` column or small table, RLS as the user's own row) and `GET/PUT /api/me/language`.
2. A string catalogue for the guardian web app with English and Spanish, plus the catalogue-parity test.
3. Spanish text for SAFE-06 district alerts and the existing school safety messages, reviewed by a Spanish speaker before it is marked `complete`.
4. Flutter guardian app in a following slice.

## 7. Verification

| Requirement | Evidence |
|---|---|
| Own-language only | integration test as the runtime role, with negatives for another guardian and for staff |
| Fallback and parity | unit test: every key in English exists in each language, and a missing key falls back to English |
| Safety text generic | the existing safety word check, run for every language |
| Accessibility | browser smoke with axe in Spanish; the page `lang` attribute |

## 8. What was not verified

- LanguageTool's current code and docs were not read; its structure is described from background knowledge.
- The web app's and Flutter's string handling was not traced beyond the check that no catalogue exists.
- Which languages the district's guardians actually need is unknown.

## 9. Questions for the owner (answer when back; defaults assumed meanwhile)

1. Which languages first? (assumed: Spanish)
2. Who reviews each language before it is marked complete?
3. May a school set a default language for its guardians, or only each guardian?
4. Do staff screens need languages too, and when?
5. Should pick-up pass wording and printed forms follow the guardian's language?
