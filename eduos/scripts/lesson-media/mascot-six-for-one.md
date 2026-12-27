# Six for one

MSW-22 · Fictional paper trick · Local review draft

“Can you make one just like mine?” Square B gives round A a model.
The paper trick gets the quantity and the shape wrong. Keep B perfectly
still through the retry so the viewer can spot both mistakes.

## Paper or spoken version

Draw two columns on paper, A on the left and B on the right. Use two
paper stars and six strips, or read each line aloud and pause. No screen,
movement or recording required.

1. B winks and raises one star. A rests. “One like this.”
2. A grins under six little strips. B still holds one star. “Six like these?”
3. Clear A’s strips. A rests. B holds the same star. “Just one.”
4. A winks and raises one star. Both hold a star. “Twins!”
5. B puts the star away and rests. A still has one. “Now there’s one.”
6. A puts the last star away. Both rest with empty hands. “And now, none.”

Pause at line 3. Which detail tells you what A is trying to make?
Try covering B’s column on paper and compare how the joke reads.

## Inspect one still

From `eduos/`, select one exposure at a time in the existing preview.

```sh
node scripts/verify-mascot-preview.js --scrub 3 2,4,1,3,1,2 < scripts/mascot-six-for-one.json
```

Exposure 3 starts the mix-up. Choose 7 for the reset, 8 for the matching
pair, 11 for A alone or 13 for the empty finish. The output is a single
SVG on stdout. Review all six beats before reuse. No playback, safety,
rights or publication approval is granted.
