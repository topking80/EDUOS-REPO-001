# Discipline and medication (OPS-13, APP-07, ENG-04 brief)

Status: **owner decisions recorded (6 December); open questions below have recommended answers waiting for the owner. Nothing here is built.**

## 1. Problem

The roadmap lists two items that were held for requirements: discipline and behaviour records (OPS-13, no `discipline` route on `main`) and medication handling (APP-07; "medication" is only a visit reason today). Both involve children's most sensitive records, so the process and who may see what come first.

## 2. Owner decisions (6 December)

1. **Both run through the school's administration with district oversight.** The school's principal or vice principal (session role `principal`) runs the process; the district can see and review it. Nobody else starts or closes it.
2. **A teacher-visible marker exists only for major medical conditions** that need everyone to monitor, such as diabetes or major allergies that could result in serious complications. Other conditions get no marker.
3. **A marker becomes visible to teachers only after approval from all three: the parent, the school administration and the district administration.**

## 3. What exists today

- Health Office care plans and action cards (`db/193`, `db/194`, `docs/HEALTH-OFFICE-ARCHITECTURE.md`): a card (plain condition name, what to do, where the medicine is, who to call) is readable by teachers of the learner's active courses, the principal and vice principal, a break-glass grant, guardians and the school's nurses.
- Plan types today: `allergy`, `asthma`, `diabetes`, `seizure`, `cardiac`, `other`.
- The only gate before staff see a card is the guardian's approval, and the district setting for that defaults to required. Changing the card clears the approval. Every read is logged.
- No discipline module and no medication-administration record exist.

## 4. Gaps against the decisions

| Decision | Gap |
|---|---|
| Marker only for major conditions | Cards can be created for any plan type, including `other`; a card for a minor condition would be teacher-visible once a guardian approves. |
| Approval by parent, school administration and district administration | Only the guardian approves today. No school-administration or district approval step exists. |
| Process run by school administration with district oversight | Nurses write plans; the district has no review queue. |
| Discipline | Nothing built. |

## 5. Proposed shape (for the owner to confirm)

**Medical markers (builds on HO-02, a later slice):**
- A care plan's card reaches teachers only when it is active, its type is on the district's list of major conditions, and three approvals are on record for the current card text: guardian, school administration (principal or vice principal) and district administration. Changing the card clears all three.
- The teacher sees the card only (condition name, what to do, medicine location, who to call), never the clinical text. Every read stays logged. The break-glass emergency path is unchanged.
- Notifications about a marker carry no condition names.

**Discipline (a later slice, after the questions below):**
- Records are created, edited and closed by school administration only; the district reads and reviews them. The record keeps who did what and when; nothing is deleted.
- No scoring, prediction or profiling of children, ever (a blocked capability).

## 6. Open questions, with recommended answers

1. **Which conditions count as major?** Recommended: a district-managed list that starts with diabetes and severe allergy (anaphylaxis risk); the district may add seizure, asthma or cardiac. `other` is never a marker.
2. **Who is the "district administrator" who approves?** Recommended: the superintendent, or a district health lead the superintendent designates. The IT administrator never approves health markers.
3. **What does the teacher see after approval?** Recommended: the card only, no diagnosis text.
4. **How long does an approval last?** Recommended: until the card text changes or the plan's review date passes, whichever is first; a yearly review is required.
5. **Discipline: what may a teacher see?** Recommended: nothing from the record itself; school administration may share a plain, generic notice (for example, "see the office") through the normal notification path, with no sensitive words.
6. **Discipline: do parents see the record?** Recommended: yes, a parent sees their own child's record once school administration has entered it, and may respond; the district can read it.
7. **Medication administration records:** recommended as a separate slice after markers; the nurse records, school administration and the district read.

## 7. Safety and governance

- Forced RLS, tenant and school isolation, no deletes, column-level grants, audit events with IDs and counts only.
- No marker, card or discipline text in notifications, logs or search.
- No facial recognition, no behavioural threat-scoring or profiling of minors.
- The chief of staff, IT administrator and any AI feature cannot read these records.
- Every signing in this flow (guardian approval) uses the SIGN-01 user verification once that lands.

## 8. Next step

Owner confirms or changes the recommended answers in section 6. The first build slice is then the three-party marker approval on existing care plans.
