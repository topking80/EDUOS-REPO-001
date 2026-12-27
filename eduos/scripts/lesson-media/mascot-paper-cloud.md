# One cloud, three shapes

MSW-19 · Offline squash and stretch study · Teacher review draft

Use the [editable paper cloud](mascot-paper-cloud.js) to explore how a
cutout can change shape while keeping its area. Its flat base stays on
the same line. No actor, collision, sound or timed playback is involved.

Run one command at a time from the checkout root with Node 24. Each prints
one static SVG. Save the output to a fresh local SVG file to inspect or
print it. The single argument is a whole frame number from 0 through 24.

```sh
node eduos/scripts/lesson-media/mascot-paper-cloud.js 6
node eduos/scripts/lesson-media/mascot-paper-cloud.js 18
node eduos/scripts/lesson-media/mascot-paper-cloud.js 24
```

**Spoken or paper alternative.** Trace a resting outline on a grid with
its base centered. At 6 the cloud is half again as wide and two thirds
as tall. At 12 it rests. At 18 it is two thirds as wide and half again
as tall. At 24 it exactly matches the starting outline. Describe or draw
where the little gold glint moves relative to the base.

**Check the illusion.** Plan a width of 125 percent at frame 3. What
height keeps the area constant? Compare the printed height with your
prediction. The vertical multiplier is the reciprocal of the horizontal
one. Multiply the two to check the area of the filled silhouette. Use the
unrounded factors for calculations. Text labels round to one decimal place.

Run `node --test eduos/test/mascot-paper-cloud.test.js` to check all poses.
Keep this local prop outside runtime and media intake. Independent review,
rights checks and exhibition gates remain open.
