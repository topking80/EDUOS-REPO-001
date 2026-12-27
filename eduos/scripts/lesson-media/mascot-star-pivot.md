# Keep the star upright

MSW-10 · Grades 9–12 · 25 minutes · Teacher review draft

How can a paper star point straight up while its holder leans and raises
an arm? Study fictional B alone in this [editable OpenSCAD model](mascot-star-pivot.scad).
The [reference scene](../mascot-preview-fixture.json) has A at rest through
beats 3 and 4. B holds the star at 3 and recovers at 4.

## Model and pose

Use a local copy in OpenSCAD (tested with 2021.01). Select Top looking
down +Z and preview one pose at a time with F5. Orbit to see the depth.
The face starts as a 52-unit square with a 32-unit outward round offset.
Predict its width, then check against the 116-unit silhouette. In a working
copy change the 32-unit **extrusion height** to 24 and move the eye and
mouth plane from Z=16 to Z=12. Why must those changes travel together?

1. Start with `pose = "rest"`. Both eyes are open and the arms slope down.
2. Set `pose = "wink"`. B leans 16 degrees and raises both arms. The star
   stays upright on the viewer's right. Try `lift` at 35, 45 and 55 degrees.
   Predict the top point's path before each preview.
3. Set `pose = "recover"`. The star disappears, the eye opens, both arms
   lower and the body straightens. Compare with rest at the same dimensions.

## Check the hierarchy on paper

Use this text alone for a static or read-aloud exercise. Draw or describe
the chain from the body center to the shoulder, wrist and paper star. The
shoulder sits 50 units along the tilted body axis. The arm extends 44 more
units at the combined angle. At a 45-degree lift, the wrist turns back
61 degrees. Cover the wrist rotation line on paper and predict the error.

With angles in degrees, the wrist is at
`x = 50 cos(16) + 44 cos(16 + lift)` and
`y = 50 sin(16) + 44 sin(16 + lift)`. The upright star tip sits 39 units
above it (16 offset plus 23 radius). At 45 degrees the tip is near
(69.395, 91.265). Explain why its X coordinate matches the wrist's.

## Optional local geometry check

From this folder, use a fresh scratch directory for each run.

```sh
out=$(mktemp -d) && openscad -o "$out/wink.stl" -D 'pose="wink"' -D 'lift=45' mascot-star-pivot.scad
```

STL flattens the hierarchy and loses preview colors. Keep the SCAD source.
These are rigid transforms with a pose-specific eye and prop. No skinning,
playback or automatic assignment. Keep the study outside lesson manifests
and public displays. Teacher, independent and rights review remain open.
