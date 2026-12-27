# Who gets the last look?

MSW-11 · Career and technical education · Production lab · 30 minutes

A director wants the audience to remember the paper star. An editor thinks
the surprised face makes a better ending. Make two cuts of the same shot,
change only the order of recovery, and give a reviewer enough evidence to
reconstruct either choice from local history.

## Block the shot

Keep the camera still. Round A stays left and square B stays right. Start
with B raising a paper star and winking. A reacts in surprise. Cut before
the original confetti ending. In **star**, A relaxes first. In **reaction**,
B lowers the star first. At beat four both are neutral and the prop is gone.

Before running anything, ask the editor to predict which performer will
still be in pose at beat three. A reviewer can use the spoken description
or printed cues alone and mark the two recovery orders on paper. No motion,
accounts, names, grading or uploads are needed.

## Make two sibling revisions

Teacher preparation in a trusted offline checkout with Bash, Git 2.28+ and
Node 24. From the repository root run this block once. It prints the path
of a new temporary folder. Only a copy of the [fictional source](../mascot-preview-fixture.json)
enters the disposable repository. Keep the folder local.

```bash
env -i PATH="$PATH" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null bash <<'LAB'
set -eu
tools="$PWD/eduos/scripts"
lab=$(mktemp -d)
echo "$lab"
cd "$lab"
git init -q --template= -b source
git config user.name "Practice Crew"
git config user.email crew@example.invalid
cp "$tools/mascot-preview-fixture.json" scene.json
git add scene.json
git commit -qm "Keep the original six beats"

for take in star reaction
do
  git switch -qc "$take" source
  node - "$take" <<'EDIT'
const fs = require("node:fs");
const scene = JSON.parse(fs.readFileSync("scene.json", "utf8"));
const [surprise, wink, resetA, resetB] = scene.beats;
const ending = process.argv[2] === "star" ? [resetA, resetB] : [resetB, resetA];
scene.beats = [wink, surprise, ...ending];
fs.writeFileSync("scene.json", JSON.stringify(scene, null, 2) + "\n");
EDIT
  node "$tools/verify-mascot-preview.js" < scene.json
  git commit -qm "Last look at the $take" -- scene.json
done
git switch -q source
git --no-pager diff star reaction -- scene.json
LAB
```

## Hand off a cut

Read the diff together. The first two beats must match. Pick a branch for
review. From the repository root set `lab` to the printed absolute path
and choose `star` or `reaction`. Run the block again for the other take.

```bash
lab=/replace/with/printed/path
take=star
(
  set -eu
  rev=$(git -C "$lab" rev-parse --verify "refs/heads/$take^{commit}")
  echo "$take $rev"
  git -C "$lab" show "$rev:scene.json" | node eduos/scripts/mascot-review-notes.js
)
```

Record the take, full commit ID, `sourceSha256`, the actor in
`anna.cues[2].stillInPose` and one reason for the choice. Mark the slip
**draft awaiting human review**. Trade roles at the same workstation.
The reviewer reruns the block with the `rev=$(...)` line replaced by
`rev=` followed by the recorded commit ID. Check both draft digests,
the remaining performer at three and the empty pose list at four. Stop on any mismatch or command failure.
A branch can move. Why does the recorded commit still identify the cut?

For a single optional still, use that same pipeline with
`verify-mascot-preview.js --frame 3` in place of `mascot-review-notes.js`.
The [original credit receipt](../../docs/MSW-06-FRAME-CREDIT.md) does not
cover edited takes. No merge, publication, playback or rights clearance
follows from the exercise. Teacher and independent review remain open.
