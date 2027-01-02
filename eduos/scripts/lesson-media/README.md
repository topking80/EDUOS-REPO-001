# Lesson Studio bundled media

Maintainer-only authoring, with Python 3.12, FFmpeg and the platform libraries
required by [Manim Community](https://docs.manim.community/en/stable/installation.html).
No renderer, Python package, vendor account or external service is needed by the
web app or in production. All content here is original EduOS instructional
material: one silent vector scene, two synthesized tones, and analysis of those
tones. No downloaded artwork, audio, recordings or student data. Output files
are distributed under this repository's code/content terms; library licenses
apply to the authoring tools, not to a third-party clip or audio sample.

From the repository root, activate a clean virtual environment and run:

```sh
python -m pip install -r eduos/scripts/lesson-media/requirements.txt
python -m manim --renderer=cairo -r 960,540 --fps 24 --disable_caching \
  --media_dir /tmp/eduos-fractions -o equivalent-fractions \
  eduos/scripts/lesson-media/fractions.py EquivalentFractions
video=$(find /tmp/eduos-fractions/videos -name equivalent-fractions.mp4 -print -quit)
ffmpeg -y -i "$video" -an -c:v libx264 -pix_fmt yuv420p -crf 24 \
  -movflags +faststart eduos/public/app/lesson-media/equivalent-fractions.mp4
python eduos/scripts/lesson-media/harmonics.py eduos/public/app/lesson-media
cd eduos && node --test test/lesson-media.test.js
```

The WAVs are 1-second, 16 kHz mono PCM with a ramp at both ends. librosa
measures the steady-state frequency amplitudes, normalized to each sample's
440 Hz base. The richer synthetic sample adds harmonics at 880, 1320, and 1760 Hz.
The script verifies them against the authored amplitudes before emitting the
bundled table. Fonts/encoders may affect video bytes across computers; verify
its content and duration, not exact video bytes.

The assets are intentionally nonsensitive static files. Only the teacher-only
Lesson Studio page exposes the controls; the files contain no tenant data.
The matching fractions or 440 Hz preset shows an optional player in preview.
Nothing autoplays. Text in the player and the existing printable alternative
cover the same concepts. Media is not included in text downloads, assigned to
classes, cached for offline browsing, or published to a third-party host.

## Review a local media staging manifest (dry run only)

Before copying new public or original learning assets into the repository, a
maintainer can check an isolated local staging directory against a materialized
review manifest. Do not use this on student, staff, or district recordings,
untrusted live directories or production file stores. The manifest has the
following shape (the hash is a placeholder: replace it with the SHA-256 of the
reviewed bytes):

```json
{
  "version": 1,
  "assets": [
    {
      "id": "sample",
      "path": "media/sample.png",
      "sha256": "REPLACE_WITH_64_LOWERCASE_HEX_CHARACTERS",
      "rights": "original",
      "sourceUrl": null,
      "attribution": "Original EduOS illustration",
      "reviewReference": "Maintainer review ticket or evidence reference"
    }
  ]
}
```

For externally authored assets the source must be a credential-free HTTPS URL,
and the recorded rights must be `public-domain`, `CC0-1.0`, `CC-BY-4.0` or
`CC-BY-SA-4.0`. This deliberately narrow policy is for a draft staging check,
not a finding that the particular content can legally be distributed. Keep
specific license evidence and attribution separately, and obtain independent
review before copying or publishing. Link-only resources must stay links,
rather than being placed in this file manifest.

```sh
node eduos/scripts/verify-lesson-asset-manifest.js /canonical/path/to/staging /canonical/path/to/manifest.json
node --test eduos/test/lesson-asset-manifest.test.js
```

The command reads only explicitly listed, bounded regular files (20 MiB each,
128 MiB total, 100 files maximum); refuses duplicate IDs/paths, traversal,
symlinks (including ancestor aliases), hard-linked files, unsupported media extensions, missing rights metadata and changed
hashes; emits nothing to stdout on failure. It does not fetch sources, modify
or delete files, decode media, detect malicious payloads, approve a license,
create catalog records or authorize publication. Any success is byte-integrity
evidence only. Use canonical absolute paths and keep the staging directory immutable during review. The checks do not provide isolation against concurrent filesystem mutation. The existing
district catalog, content controls and authorization remain authoritative.

## Offline motion sample

From the repository root, use Node 24 and local FFmpeg with libx264. Use a
private, empty staging directory with no concurrent writers.

```sh
out=$(mktemp -d)
node eduos/scripts/export-lesson-motion.js "$out"
node eduos/scripts/verify-lesson-asset-manifest.js "$out" "$out/asset-manifest.json"
sample=eduos/public/app/lesson-media/motion-sample
node eduos/scripts/verify-lesson-asset-manifest.js "$sample" "$sample/asset-manifest.json"
node --test eduos/test/lesson-motion-export.test.js
```

The quarters fixture adds private teacher cues to the shared lesson text.
The silent preview uses 12 frames per second. End frames are exclusive.
The timing hash covers compact JSON rows of start and end seconds followed
by start and end frames. The 200 KiB limit includes both manifests. The
verifier accepts three additional root files for this export, named
`motion-manifest.json`, `captions.vtt` and `transcript.txt`. Teacher review
is pending. The export does not publish or assign the lesson.

## Local lesson shot planning (APP-03, draft only)

The developer-only `scripts/plan-lesson-shots.js` complements the existing
storyboard and offline exporter. It does not render, write, fetch, upload,
publish, assign, approve or grant access. Use a private immutable staging
directory with only original fictional assets and independently reviewed
local evidence; never supply learner, staff, district or school records.
The existing manifest verifier checks actual listed bytes and rights metadata
(not rights or visual quality). The existing storyboard validates up to
eight scenes, with caption, narration and whole-second duration.

Provide a bounded JSON document (maximum 128 KiB) on stdin, with exactly
`manifest` (the asset manifest above), `draft` and `receipts`:
- Draft version 1: `project` (local slug), `rendererRevision` (SHA-256
  of the exact local renderer version/settings/source contract), `fps`
  (12, 24 or 30), `shots` (1–8).
- Each shot: `id`, `scene` (title, cue, narration, caption, seconds),
  `assets` (1–16 ordered original manifest IDs), `dependsOn` (ordered
  IDs of preceding shots; no forward edges).
- Receipts: at most one per shot. Every receipt has `shotId`, `inputKey`
  (from the current plan), `status` (rendered or failed) and `attempts`
  (1–2). A rendered hint also has a distinct `outputId` of a local MP4
  manifest entry and `outputSha256` matching its observed bytes.
  A failed hint does not include an output. Start with `receipts: []`.

```sh
node eduos/scripts/plan-lesson-shots.js /canonical/path/to/stage < draft-input.json
node --test eduos/test/lesson-shot-plan.test.js
```

The plan reports frame ranges (exclusive end), per-shot input keys and
render-required, blocked-by-dependency, retry-required, manual-review or
reuse-candidate. Changed input or upstream artifact digest requires a new
candidate; independent shots can retain reusable candidates. A missing or
mismatched output requires manual review; a tampered listed asset refuses the
whole plan. The two-attempt limit is a local planning hint for the same input,
not an automatic job scheduler or enforceable retry budget. Receipts are
unsigned operator hints, never render or approval proof. Recheck actual
decoded clips, continuity, captions/transcript, still/print alternatives,
rights and teacher review before publication; exact approved assets and
authorized app access remain separate. No new API, runtime engine or service.
The local CLI emits no teacher-only cue text in the plan. No unattended
generation or cross-school reuse is authorized.

Workflow inspiration: [Huobao Drama](https://github.com/chatfire-AI/huobao-drama)
and [Huobao Canvas](https://github.com/chatfire-AI/huobao-canvas) describe
shot-by-shot and connected production workflows. Both restrict commercial
reuse; this original local companion does not import their code, assets,
prompts or services.

## Offline 3D + original artwork intake (APP-03 / MSW-17, MSW-29–32)

Leo can prepare one candidate at a time in a private **local** authoring
workspace: original concept art → static three-dimensional model → optimized
GLB → matching PNG/JPEG still → source/rights and teacher review → preflight.
Plato checks official school mascot identity; Anna checks display context.
Science/CTE objects additionally need subject-matter and accessibility review.
For Mascot Wars, original fictional cartoon artwork only and the Rule 00
safety/release gates in the master PR backlog remain controlling. No model
or still is published by this tool, nor does it grant student access.

[Meshy](https://docs.meshy.ai/en/webapp/guides/use-cases/game-assets) is an
optional authoring reference for image-to-3D, retopology, texture and rigging.
Blender or another local authoring tool can produce the same accepted format.
Do not send private EdOS artwork, school identity, student or staff imagery,
district data, credentials or source code to a third party. Work from original,
non-identifying concepts. Meshy's [community policy](https://help.meshy.ai/en/articles/10225410-what-are-the-community-guidelines-for-meshy)
distinguishes publicly shared 3D outputs (CC0) from uploaded images
(CC BY-NC); verify an individual asset's origin, restrictions and attribution,
rather than assuming that a community post or its illustration is reusable.
[Free generation](https://help.meshy.ai/en/articles/15696428-what-is-included-on-the-free-plan)
has restricted downloads and no API access. Do not buy a plan or add an API
dependency for this workflow. Meshy's [ownership guidance](https://help.meshy.ai/en/articles/10137554-what-is-the-ownership-of-the-generated-models)
describes the attribution requirement for free-plan output.

Use the existing reviewed manifest (above). Each GLB asset must have a
separate PNG or JPEG still whose ID equals the model ID followed by
`-still`. Both have their own checksum, rights, attribution and review
reference; only the matching IDs are checked automatically. The human
reviewer must compare teaching information/mascot identity in the model and
still, write equivalent text and verify print readability. Independently
review original or properly licensed still-only artwork in the same way.

```sh
node eduos/scripts/verify-lesson-asset-manifest.js --visual /canonical/staging /canonical/manifest.json
node --test eduos/test/lesson-asset-manifest.test.js eduos/test/visual-asset-preflight.test.js
```

Visual mode is deliberately narrow: 5 MiB per static GLB, one basic scene,
5,000 triangles (including instances), 128 nodes, one embedded binary buffer,
8 embedded PNG/JPEG textures with at most 4 Mi pixels total. Each still or
texture is at most 2 MiB, 4,096 pixels per axis and 4 Mi pixels. No external
or data URIs, extensions, custom extras, animation, skinning, morph targets,
unknown PNG chunks or JPEG application metadata outside a basic JFIF header.
Use the [glTF 2.0 specification](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html)
and [PNG specification](https://www.w3.org/TR/png/) for full format requirements.
Re-export assets that are outside this initial subset; do not relax the gate.
The default manifest mode is unchanged.

This is a structural size/resource preflight, not complete glTF schema
validation, image decoding, CRC/entropy validation, malicious-payload
recognition, copyright determination, mobile performance testing, a
renderer or a permission check. A success does not establish that a model
can safely render or that the still is equivalent. Use a subsequent isolated
full validator/render and measured low-end-device/keyboard/reduced-motion
and print checks before any app integration. No renderer, model uploader,
hosted embed, student-facing gallery, vendor credential, rigging or animation
integration is added by this slice.

## Mascot Wars Rule 00 (MSW-01, local fixture and static review)

A first, deliberately limited scripted preview uses two fictional placeholders,
`mascot-a` and `mascot-b`, not school or person identities. Its only effects
are a comic surprise, a silly pose or confetti; its only props are an original
cartoon paper star, confetti or none. Every temporary comic state requires an
explicit recovery beat for the same performer before another effect and before
the preview ends. There is no target, injury, death, blood, gore, realistic
weapon, text, media input, or administrator/agent override in this vocabulary.
Rule 00 and the school release gates in the master backlog remain controlling.

```sh
node eduos/scripts/verify-mascot-preview.js < eduos/scripts/mascot-preview-fixture.json
node eduos/scripts/verify-mascot-preview.js --frame 3 < eduos/scripts/mascot-preview-fixture.json
node --test eduos/test/mascot-preview-rule00.test.js
```

Without arguments the CLI returns its JSON receipt. For a single editable SVG
on stdout, pass `--frame N` with a one-based beat number. The entire scene
must pass before any frame is emitted. Beat 3 shows A back at neutral while
B keeps the paper star. Beat 6 shows both neutral. Inspect locally only.
These geometric placeholders carry no official mascot or school identity.

The verifier accepts only the version 1 fictional-preview JSON structure,
2–32 beats, 8 KiB maximum, exact field names and listed values (no duplicate
keys or escaped alternate tokens). It reads bounded stdin, does not access
assets, create files, send data, animate, score or publish. The JSON receipt explicitly
marks media safety and publication authorization as false. This is not content
moderation, proof of original artwork, or a launch guarantee. Any production
renderer must map these tokens to reviewed original artwork and enforce Rule
00 independently; teacher, district, rights, privacy, accessibility, emergency
preemption and MSW-51 public-playback gates remain separate and unchanged.
No gameplay or public playback is enabled.

### MSW-21 · Look up a prop

The [printable prop reference](mascot-props.json) pairs existing IDs with
allowed effects and spoken descriptions. Beat numbers refer only to the
[original scene](../mascot-preview-fixture.json). The test reads only the two
fixed local worksheets and checks their exact SHA-256 digests. No catalog
value is used as a file path.

- `none` means empty hands for one performer. At beat 1 A is still surprised.
- `paper-star` appears with B at 2, stays through A's recovery at 3 and
  clears at 4. See the separate [drawing sheet](mascot-star.svg).
- `confetti` appears around A at 5 and clears at 6. See the separate
  [drawing sheet](mascot-confetti.svg) and [activity](mascot-confetti.md).

From the checkout root, check the reference and inspect one still locally.
Use 1, 3 or 5 for the examples and 4 or 6 to check the resets.

```sh
node --test eduos/test/mascot-props.test.js
node eduos/scripts/verify-mascot-preview.js --frame 3 < eduos/scripts/mascot-preview-fixture.json
```

The [credit receipt](../../docs/MSW-06-FRAME-CREDIT.md) applies only to
the exact generated frame. Worksheet hashes identify bytes only. They
do not establish authorship or clear rights.
All entries await human review. No playback or publication is authorized.

### One Star Late (MSW-04)

In this [editable fictional scene](../mascot-one-star-late.json), A is a curious
mimic and B is a patient show-off. B can hold a wink and a paper star long
enough for A to try the same pose empty-handed. After a shared pause, A tries
again, this time before B can start. B drops the act in surprise and celebrates
with confetti. Neither character needs a new prop, identity or action.

```sh
scene=eduos/scripts/mascot-one-star-late.json
node eduos/scripts/verify-mascot-preview.js < "$scene"
node eduos/scripts/mascot-review-notes.js < "$scene"
node eduos/scripts/verify-mascot-preview.js --frame 4 < "$scene"
```

Compare A's brief imitation at beat 4 with the longer hold from 7 through 10.
At 11, A has relaxed while B still has confetti. Both return to neutral at 6
and 12. Use the text cues alone or request one static frame at a time, at
your own pace. Beat numbers describe order, with no scheduled playback.
The same Rule 00 and release gates apply.

## MSW-07 · A star for a wink

Teacher review draft for Pre-K and kindergarten, about five minutes. Open
[A star for a wink](mascot-star.svg) offline or print in grayscale, portrait,
fit to page on Letter or A4. Offer chunky crayons. Explore how a dot and a
curve can suggest an expression.

1. **Look.** “Our smiling square holds up a big paper star. One eye is
   round and the other makes a little rainbow. Can you find the wink?”
2. **Make.** “What would a wink look like inside the star?” Try a dot and
   a curved line on scrap paper. Let children choose their own marks. They
   can point, describe a choice for an adult to draw, or just listen.
3. **Rest.** “The star comes down. Both eyes open. Our square rests with
   arms down. Both friends are relaxed again.”

Keep the picture still. No reading, movement, names, scoring or collection
required. The editable line drawing interprets fictional B at beat 3 of
[the preview scene](../mascot-preview-fixture.json). The spoken ending
follows beat 4, when B recovers and A remains neutral. This standalone
activity awaits teacher, independent and rights review before distribution.

### APP-03 · Composite volume (offline draft, HOLD)

Base revision `8013c5c5c3a4ba8fe3848da6f66b1f2860220a6a`.
Recipe and check revision `2a7b1d59c0e109d991b0898ef46b38a03af101fb`.
The existing fractions and quarters clips teach equivalence. ART-046 covers
pixel effects and the SCAD props support mascot scenes. No tracked Blender
scene, bpy recipe or GLB was identified for additive volume. This uses the
3D authoring skill's example dimensions and the existing #926 intake after
#857. No new Batch E number, runtime viewer or external assets.

**Print alternative and reading script (ages 10–12).** How much space do
both blocks fill? A rectangular base measures 100 by 60 by 20 millimetres.
A second block measures 40 by 30 by 20 millimetres and sits in the middle
of the base. They touch without overlapping. Multiply length by width by
height for each block. Why can you add the results?

**Reviewer key.** Base 120,000 plus top 24,000 gives 144,000 cubic
millimetres. In Blender use metres, Z up, both centred on X and Y, base
from 0 to 20 mm, top from 20 to 40 mm. Expect eight corners per solid,
outward faces, ±0.1 mm per coordinate and ±1 mm³ per signed volume.
Check the shared plane separately. The still uses one fixed isometric
view, positional labels and no sound or motion. No captions needed.

**Single job.** In an isolated offline workspace use approved Blender
4.3.2 with bundled glTF, Cycles CPU and built-in font, plus Node 24.
From the root, substitute a fresh absolute private path under an existing
directory. Run in order and stop on error. Set the same paths manually
on non-POSIX hosts. Only reimport this job's own trusted export.

```sh
set -e
out=/tmp/eduos-volume-01
src=eduos/scripts/lesson-media
blender -b -t 2 --factory-startup --disable-autoexec --python-exit-code 1 -P "$src/volume.py" -- "$out"
node eduos/scripts/verify-lesson-asset-manifest.js --visual "$out" "$out/asset-manifest.json"
blender -b -t 2 --factory-startup --disable-autoexec --python-exit-code 1 -P "$src/check-volume.py" -- "$out/volume.glb"
node --test eduos/test/lesson-asset-manifest.test.js eduos/test/visual-asset-preflight.test.js eduos/test/lesson-motion-export.test.js
```

**Cloud draft receipt.** Original procedural shapes and labels. Preserve
each output directory and its asset-manifest.json separately. New bytes
need fresh review. The generated review reference records pending status.

| Output | Bytes | SHA-256 |
|---|---:|---|
| volume.glb | 3776 | `4c171a96a91ba0cd2ab317a87dc0c1acd470efd583597bf2f749eb402223819d` |
| volume-still.png | 813431 | `ec33cb9201fb28d1e8f390732d67fe8e4cab58a0eccc7c6ddfdab64cc1e219ef` |

Preflight counted 24 triangles. Fresh Blender import measured 120000.009
and 24000.002 mm³ with shared Z 19.99999955 mm. Edge checks join normal
seams on a measurement copy only. The 960 px square source render showed
both blocks and readable labels. It does not verify an independent GLB
renderer. Before integration require full glTF validation, independent
view and print comparison, rights and teacher/subject approval, low-end
mobile budget, keyboard, reduced motion and fallback tests. No assignment,
publication or deployment.
