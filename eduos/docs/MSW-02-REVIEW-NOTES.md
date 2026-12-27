# MSW-02 · Fictional scene review notes

A teacher reviewing expression and a stage operator checking continuity need to compare the same scene. Run this local command from the repository root.

```sh
node eduos/scripts/mascot-review-notes.js < eduos/scripts/mascot-preview-fixture.json
node --test eduos/test/mascot-review-notes.test.js eduos/test/mascot-preview-rule00.test.js
```

Compare the two SHA-256 values with the original file before reviewing. Regenerate both notes if any byte changes. The digest identifies the input only. Both sections await human review.

- **Leo · arts learning.** Use the questions to discuss expression, sequence and overlapping poses. Compare each start with the same performer's return to neutral. Teachers retain control of [lesson drafts](LEO-EDISON.md). This command never calls the gateway or creates, approves or grades a lesson.
- **Anna · manual preview.** Follow the numbered cues on paper. At beat 3 in the sample, A recovers and B keeps the paper star. At beat 6 neither holds a pose. Anna's proposed display, band and cheer responsibilities confer no runtime authority. There is no display lease or on-air command.

## MSW-03 · Check fictional identity across frames

Run `node eduos/scripts/verify-mascot-preview.js --frame 3 < eduos/scripts/mascot-preview-fixture.json` with the same input as the notes. Use the short scene label to find a frame, then compare the SVG’s full `data-source-sha256` with both notes before review. Regenerate mismatched frames. The digest covers input bytes only and cannot authenticate edited artwork.

For Plato’s identity review, compare each group’s `data-actor`, `data-pose` and `data-prop` with the cues. A stays round and amber, B stays a rounded teal square. Neither wears a costume. The star is a temporary prop. At beat 3 only B keeps a pose. At beat 6 both are neutral. These fictional references confer no school identity, rights or approval.

## Acceptance and limits

The [existing Rule 00 validator](../scripts/verify-mascot-preview.js) must accept the entire bounded scene before stdout receives either note. The same bytes yield the same JSON. Reversing the recovery order must change the matching performer’s recovery beat. Reject malformed, unsafe, incomplete or extended scenes with no notes. Use only synthetic input. The command reads stdin and writes no files.

These notes cannot establish visual safety or official identity. Plato's identity responsibilities remain separate. No agent invocation, scoring, playback or emergency action occurs. Public playback remains blocked until MSW-51 and all applicable teacher, owner, district, rights, identity, privacy, tenant isolation, accessibility and emergency preemption gates pass.
