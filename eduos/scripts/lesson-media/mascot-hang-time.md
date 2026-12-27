# The star that forgot to come down

MSW-18 · Offline timing study · Teacher review draft

Can a pause suggest that a paper star has changed its mind? Compare one
instant with and without delayed gravity. Only the prop moves. This study
has no actors, scene input, automatic playback or publishing path.

From the checkout root with Node 24, inspect one still at a time. The
first number is the frame boundary and the second is the extra pause.
The commands print SVG. To inspect or print a still, save the output to
a fresh local SVG file and open it offline.

```sh
node eduos/scripts/lesson-media/mascot-hang-time.js 16 0
node eduos/scripts/lesson-media/mascot-hang-time.js 16 4
node eduos/scripts/lesson-media/mascot-hang-time.js 28 4
```

Use whole numbers. Delay ranges from 0 to 12 intervals. The star starts
at rest at 0, rises to 192 units at 12, waits through 12 plus the delay,
then returns to rest at 24 plus the delay. The center dot marks height.
At 24 frames per second, six extra intervals add a quarter second.

**Paper or spoken comparison.** At frame 16 the first star has descended
32 units. The second still hangs at the top. At 28 the second is back at
zero. Mark the heights on paper or read them aloud. Ask which version
feels more playful. Try a different delay and predict the resting frame.

**Edit the curve.** In a local copy of the [source](mascot-hang-time.js),
trace the distance below the peak after release. It grows as twice the
square of elapsed intervals through interval 8. The last four intervals
slow the star to rest. Both pieces meet at 128 units with speed 32 units
per interval. Sketch a longer pause without changing that join or the
resting height. The rise uses the same curve in reverse.

Check the supplied example with `node --test eduos/test/mascot-hang-time.test.js`.
Keep it outside runtime and media intake. Existing scene validation,
independent review, rights and exhibition gates remain in force.
