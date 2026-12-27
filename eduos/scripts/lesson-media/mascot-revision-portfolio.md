# The missing star

MSW-14 · Fictional portfolio entry · Local practice draft

## Learner copy

**Intent.** I wanted the audience to spot something the performers missed.
I kept the camera still and changed when the paper star appears.

**Before.** In [Early applause](../mascot-early-applause.json), round A
celebrates with confetti and relaxes as it clears. Square B winks with
a star at beat 3. A looks surprised at 4. B puts the star away and rests
at 5. A relaxes at 6. I could read A's surprise as a reaction to the star.

**After.** In [The missing star](../mascot-delayed-star.json), B winks
empty-handed at 3. A still looks surprised at 4. Both recover in the same
order. Only after both rest does B repeat the wink with the star at 7.
A stays relaxed. At 8 B lowers the star, opens both eyes and rests too.

**Why keep this revision?** Now A seems to notice a missing prop. The
repeated wink lets the audience solve the puzzle. The extra ending costs
two beats and might make the first wink look like a mistake.

**Next experiment.** Read the two versions aloud separately, or use a
paper star and two shapes at your own pace. No moving image is needed.
Pause after beat 4 each time. What could A have noticed? Point, dictate
or write one sentence for each version. Decide whether to keep the extra
ending. Support your choice with a specific beat.

## Local preparation for the teacher

Use only the learner section for the exercise. Keep any teaching notes
separate. No names, accounts, feedback records, scores or submissions.
The files model a revision on paper or offline. Do not add them to a
learner history, assignment or public display.

From the checkout root, check the parent first, then the revision. The
SHA-256 values cover the exact UTF-8 files including final newlines.
They identify the examples and cannot establish authorship or approval.

```bash
(
  set -eu
  cd eduos/scripts
  sha256sum -c <<'PAIR'
6697eebebb26605b629f7ade5628971b150c10bf633beaea604265220fa18337  mascot-early-applause.json
bba0e423efb2b9ef00226c36cacc39b1e171eacf876919e5e05bedfde0fa7ffe  mascot-delayed-star.json
PAIR
  for scene in mascot-early-applause.json mascot-delayed-star.json
  do
    node verify-mascot-preview.js < "$scene"
    node mascot-review-notes.js < "$scene"
  done
)
```

Compare the draft cue lists with the descriptions. For an optional still
from the root use `node eduos/scripts/verify-mascot-preview.js --frame 7 < eduos/scripts/mascot-delayed-star.json`.
The CLI emits one SVG. Review each recovery independently. Stop if a
digest differs, a check fails, any effect causes harm, or a performer or
prop fails to reset. Keep the parent unchanged. For a further fictional
revision, copy the after file locally and record its current digest as
the next parent. Pair the new digest with a reason, a cue and one tradeoff.

Teacher and independent review remain open. No playback or rights clearance.
