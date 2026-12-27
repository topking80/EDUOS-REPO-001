# Double take

MSW-26 · Local procedural comedy study · Human review pending

Can a reaction give away a trick? Compare seeds 0 and 1. The first
picture changes, but by the second picture the two takes look alike.
Try 2 and 3 to swap the performers without moving their places.

## Paper or spoken cues

Round A stands on the left and square B on the right. Print this sheet
or read one cue at a time. Both begin at rest. Hold each pose until
that performer relaxes.

| Seed | Beat 1 | Beat 2 |
| --- | --- | --- |
| 0 | A winks and lifts a paper star | B looks surprised |
| 1 | B looks surprised | A winks and lifts a paper star |
| 2 | B winks and lifts a paper star | A looks surprised |
| 3 | A looks surprised | B winks and lifts a paper star |

3. The surprised partner relaxes. The star stays up.
4. Confetti appears around the partner. The other performer still winks.
5. The star goes away and its holder rests. The confetti stays.
6. The partner relaxes and the confetti clears. Both are at rest.

Cover beat 2. Which opening makes the star feel like an explanation?
No screen, recording or performed movement is needed.

## Inspect locally

From `eduos/`, use one digit from 0 through 3. The first command prints
editable scene JSON. The second selects a single SVG on stdout.

```sh
node scripts/lesson-media/mascot-double-take.js 1
node scripts/lesson-media/mascot-double-take.js 1 | node scripts/verify-mascot-preview.js --frame 4
```

Select beats 1 through 6 manually. Structural validation does not grant
media safety, rights, exhibition or playback approval.
