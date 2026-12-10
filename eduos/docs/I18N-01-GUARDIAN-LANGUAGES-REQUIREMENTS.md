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

1. Which languages first? (owner direction 10 December: the five most spoken in the USA, and Native American languages; see section 10)
2. Who reviews each language before it is marked complete?
3. May a school set a default language for its guardians, or only each guardian?
4. Do staff screens need languages too, and when?
5. Should pick-up pass wording and printed forms follow the guardian's language?

## 10. Languages requested (owner, 10 December 2026)

The owner asked for the five most spoken languages in the USA and all Native American languages.

**Wave 1: the top five** (by home language, US Census American Community Survey; recheck the figures when work starts):

| Language | Tag | Note |
|---|---|---|
| English | `en` | Base and fallback |
| Spanish | `es` | First to ship; `es-MX` and `es-US` use `es` until a variant is needed |
| Chinese | `zh-Hans`, `zh-Hant` | Two written forms; spoken Mandarin and Cantonese need the same written text but a family may want audio later |
| Tagalog (Filipino) | `tl` | Use `fil` if the district prefers the national standard (assumed `tl`) |
| Vietnamese | `vi` | Needs a font with full diacritic support |

**Wave 2: Native American languages.** About 170 Indigenous languages are still spoken in the United States. They cannot be delivered "all at once", and not by me or by machine translation:

- Many have few speakers, no single standard spelling, or are mainly oral. Machine translation is unreliable for them and is not offered for safety text.
- Each tribe or nation is a sovereign government that decides how its language is written, translated and used. Translation must be led by, reviewed by and credited to the community, with its consent recorded.
- The catalogue mechanism supports any language by its ISO 639-3 or BCP-47 tag, so none needs new code. Adding one is a content step: a reviewed catalogue file plus its status.
- Suggested order, by speakers and by tools available (**assumed**, for the owner to change): Navajo (`nv`), Cherokee (`chr`, a syllabary, needs Unicode font checks), Yupik and Inupiaq (Alaska), Dakota and Lakota (`dak`, `lkt`), Ojibwe (`oj`), Choctaw (`cho`), Apache languages. Start with the languages of tribes that serve the district's schools, at that tribe's request.
- Several languages use special letters or syllabics; the app needs a tested font and a right layout for each before it is marked `complete`.

**Rules for every language:**

- Status per language: `complete` (reviewed by a named speaker), `partial`, or `draft`. Only `complete` text is used for safety and emergency messages; a `draft` falls back to English for those.
- No outside translation service sees family text. A drafting aid, if used, runs on text that holds no student or family data (the fixed UI strings and fixed safety wording).
- Credit and consent for each community reviewer are recorded in the catalogue's header.
- A language with no reviewer is not offered, however complete the file looks.

**Questions for the owner (new):**

1. Which tribes and nations do your schools serve, so wave 2 starts with the right languages?
2. Who in the district or community can review each language?
3. Should Chinese start with Simplified, Traditional, or both?
4. Is audio needed for languages that are mainly spoken?
