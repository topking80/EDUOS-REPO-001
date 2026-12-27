# Early applause

MSW-09 · Grades 6–8 · 20 minutes · Teacher review draft

Can you make a joke land differently without changing a drawing? Round A
celebrates **before** square B reveals the big act. Decide whether the
audience should wait for the reveal or linger on A's reaction.

## Storyboard one shot

Use six slips of paper and a pencil. Keep A on the left and B on the right.
Mark the same floor line on each slip. Sketch one key pose per slip, tracing
unchanged shapes against a window if useful. Leave a space for a hold count.
Read these cues aloud or print just this section in black and white.

1. A smiles under a burst of confetti. B waits at rest.
2. The confetti clears. Both rest. What is A waiting for?
3. B tilts, winks and raises a paper star. A stays relaxed.
4. A raises one arm and makes a round surprised mouth. Keep B's pose.
5. B puts the star away and rests. A is **still surprised**.
6. A lowers the arm and relaxes. Both are back to neutral, props gone.

## Retime the same drawings

A hold repeats a drawing for several frames. Use this editable exposure sheet
to plan four seconds at 12 frames per second. The numbers are frame counts,
not speeds for turning cards. Start at frame 1.

| Drawing | 1 | 2 | 3 | 4 | 5 | 6 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Long wait | 6 | 16 | 6 | 6 | 6 | 8 |
| Late reaction | 6 | 6 | 6 | 6 | 16 | 8 |

Stack the slips in order. Reveal one at a time, marking the first and last
frame of each hold. For example, in the first cut B raises the star on
frame 23. In the second, the star appears on frame 13. Where did those ten
frames go? Ask a partner which pause made the early celebration clearer.

Try your own cut. Move four frames between holds, keep every count positive
and check that the total stays 48. Keep both recoveries. For a fully static
or nonvisual version, use only the numbered descriptions and dictate counts
to a partner. No timed movement, screen, names or submissions needed.

## Optional local preparation for teacher review

From the repository root, validate the [editable scene](../mascot-early-applause.json).
In a shell supporting noclobber, save one still to a fresh filename.

```sh
scene=eduos/scripts/mascot-early-applause.json
node eduos/scripts/verify-mascot-preview.js < "$scene"
(set -C; node eduos/scripts/verify-mascot-preview.js --frame 4 < "$scene" > early-4.svg)
```

Open the local SVG as a still. Change both 4s for another drawing (1–6).
The scene stores pose changes only. For manual exposure review (MSW-17),
pass a one-based frame and one positive hold per drawing, in order. Each
hold is 1–999 frames. Compare frame 13 in the two cuts, one still at a time.

```sh
scene=eduos/scripts/mascot-early-applause.json
node eduos/scripts/verify-mascot-preview.js --scrub 13 6,16,6,6,6,8 < "$scene"
node eduos/scripts/verify-mascot-preview.js --scrub 13 6,6,6,6,16,8 < "$scene"
```

Long wait shows both at rest. Late reaction shows B raising the star.
Seek backward or restart at frame 1 by changing the frame number. Frame 48
ends both cuts at rest. Frame 49 is refused. Each request emits the same
static SVG as the corresponding `--frame` beat. Keep the counts with your
notes because the SVG identifies the scene and beat only. No playback,
clock or saved position is involved. Structural validation grants no media
clearance or publication rights. Teacher, independent and rights review
remain open. No public display.
