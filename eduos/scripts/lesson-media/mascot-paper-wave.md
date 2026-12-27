# A wave around a paper star

MSW-12 · College animation · 35 minutes · Teacher review draft

Direct a two-second close-up within beat 3 of the [fictional scene](../mascot-preview-fixture.json).
A has relaxed. B holds the paper star. Its five points fold toward the
viewer in clockwise order, then settle in the same order. Cut back only
after the star is flat. At beat 4 B puts it away and both actors rest.

## Sample one instant

Use the [editable OpenSCAD study](mascot-paper-wave.scad) locally. Set
`sample` to an integer from 0 to 48 and preview once. Start above the XY
plane, then tilt the view to judge depth. Alternatively run this from the
lesson folder with OpenSCAD 2021.01. Read the five angles and tip heights
in the terminal. Change 20 to inspect another instant.

```sh
out=$(mktemp -d) && openscad -o "$out/star.stl" -D 'sample=20' mascot-paper-wave.scad
```

These are 49 boundaries of 48 intervals at 24 fps. The last boundary checks
recovery without adding an extra frame. Each point is a rigid triangle
beside a fixed pentagon. A small clearance stands in for a crease. This
study models motion only, with no skin, material simulation or playback.

## Direct the overlap

Number the top point 0 and count clockwise to 4. Point i starts after
4i intervals. It rises for 12, holds at 60 degrees for 8 and returns over
12. Keep the camera fixed. Before sampling, predict when the last point
starts to rise and when the first starts to fall.

For a static or spoken critique, use these angle lists in point order.

- At 0 all five lie flat.
- At 20 the angles are 60, 60, 60, 47.41 and 12.59 degrees.
- At 36 they are 0, 0, 12.59, 47.41 and 60 degrees.
- At 48 all five lie flat again.

Ask which instant best conveys a traveling wave. In a copy, change the
delay from four intervals to three. Predict the new final settling time
and check the extra still time before the cut.

## Defend the curve

For normalized rise time u, the angle is 60 times
`6u^5 - 15u^4 + 10u^3`. Reverse u on descent. Differentiate twice.
The first derivative of the polynomial is `30u²(1-u)²`. Both velocity
and acceleration vanish at the joins with rest and hold. Contrast this
with `3u² - 2u³`. Which derivative jumps at the hold? Explain why the
midpoint alone cannot distinguish these curves.

Check the geometry independently. The hinge is 18 cos(36°) units from the
center. Tip height equals the remaining length out to radius 40 times
the sine of the fold angle. At 60 degrees expect about 22.03 units.
Check every point returns to zero before accepting a revision for critique.

Keep this local study outside the static GLB intake. Teacher, independent
and rights reviews remain open. No assignment, distribution or public display.
