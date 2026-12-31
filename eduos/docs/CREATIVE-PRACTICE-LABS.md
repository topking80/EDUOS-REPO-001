# APP-03 — Optional Creative Practice Labs

## Outcome and boundaries (ENG-04)

Students should be able to choose an independent practice environment, set it up themselves, complete a separate lesson, inspect their work and reset. Teachers decide whether and when to assign or share a lab. The first release gives grades 7–12 four browser-only concept labs, with teacher-approved native-editor instructions as a separate optional extension. Younger students can use the paper alternatives with teacher guidance. The current Lesson Studio is teacher-only and already has a reviewed curriculum-draft handoff; do not create a second curriculum system.

No third-party account creation, student credentials, vendor API, cloud synchronization, school data, camera, upload, grading, code execution, automatic software installation, native renderer or publishing in this slice. The lab page is a nonsensitive static exercise, not a protected student record or a new authenticated route. It has no API, server storage or automatic persistence; separate tabs are independent, and leaving or resetting discards work. The effects lab offers explicit local PNG and JSON downloads, not school record storage. Teachers can review the static link and share it via existing approved curriculum workflow. No grade or student identity is recorded, and school assignment authorization is unchanged.

## Separate 45-minute lessons

| Lab | Objective | Setup and practice | Demonstrate completion |
|---|---|---|---|
| Animation timeline | Use one frame clock for visuals and captions. | Choose 2, 5, 3 seconds at 24 fps. Build a local timeline and scrub an original fraction demonstration. | Verify frame 48 starts middle scene, frame 168 starts final scene, frame 239 is last frame. Explain exclusive end frames. |
| Rive concepts | Understand animation poses, event conditions, and state transitions. | Design a fictional robot's Idle, Greet and Explain states; choose destinations for Wave, Ask and Finish and build the graph. | Trace Idle → Greet → Explain → Idle, test an out-of-order event, record the unchanged state. |
| Unity concepts | Understand position, rotation and scale. | Set up the virtual exhibit and build a fictional block at position (2, 1, -1), Y rotation 90°, scale (2, 1, 1). Move it to (-2, 2, 1), then restore target. | Correct target readback, explanation of the three transform components, and reset. |
| Pixel effects | Understand frame-by-frame pixel art and sprite rectangles. | Use an independent four-frame 8 × 8 workspace, choose an original palette, place pixels, scrub manually, export a PNG strip and JSON. | Confirm 32 × 8 PNG, offsets 0/8/16/24, top-left origin, frame rate and end-exclusive ranges. |

For each lesson use 5 minutes to explore, 10 to plan the workspace, 20 to build/test, and 10 to verify and reflect. Each includes a paper equivalent. No account, installation or permission is needed for the concept labs. The browser exercises are not substitutes for native Unity or Rive editor proficiency.

## Native add-ons — independently configured student projects

Native tools are optional and are not installed or provisioned by EduOS. District IT and the teacher approve the tool, license, workstation, network controls, classroom policies, and account/age eligibility. Do not create accounts or share credentials for minors. Use school-approved installations rather than asking students for administrator rights. Keep local project copies separate and avoid school identifiers in sample asset names.

### Rive

- References: [intro](https://rive.app/docs/getting-started/introduction), [state machines](https://rive.app/docs/editor/state-machine/state-machine), [data binding](https://rive.app/docs/editor/data-binding/overview), [CLI setup](https://rive.app/docs/cli/getting-started).
- With approved editor access, start your own project from blank. Use original simple geometric art; create Idle, Greet, Explain animations. Build Entry → Idle and the three event-based transitions using data binding for new work. Use distinct poses, labels and preview reset.
- Preview all three events and one out-of-order event; save only in the approved environment. Student submits a diagram, teacher-approved screenshot or approved local draft through normal class workflow.
- No automatic publishing/share, purchase, upload of personal imagery, or push-quota consumption; a native file and rendered illustration are not equivalent. Review [Rive pricing](https://rive.app/pricing) for free-plan and education eligibility rather than assuming all learners have accounts.

### Unity

- References: [Explore Unity Hub](https://learn.unity.com/tutorial/explore-the-unity-hub?version=6.0), [Transform](https://docs.unity3d.com/6000.0/Documentation/Manual/class-Transform.html), [Creating scenes](https://docs.unity3d.com/6000.0/Documentation/Manual/CreatingScenes.html), [Unity Educator](https://unity.com/products/unity-educator).
- In the school-approved, licensed Editor on an appropriate desktop, create a new local plain 3D project in a separate learner workspace, save scene Exhibit, and create a cube named ExhibitBlock. Set the position, rotation and scale from the exercise. Move and restore the block; save and reopen to verify the Inspector values. Write a reflection.
- No externally shared project, marketplace import, deployment, online play, real machine/device connection or code required. Tablet/Chromebook and unsupported environments use the browser or paper lab. Do not claim Unity Web builds work on every school device; review licensing, hardware and performance before adoption.

### Native timeline authoring

- Reuse the [offline authoring pipeline](../scripts/lesson-media/README.md) and [production skill](../../skills/eduos-animation-production/SKILL.md). A teacher-approved maintainer can render an original explainer with Manim/FFmpeg. The existing exporter supports only the known silent fractions fixture; do not claim arbitrary video export from the browser lab.
- Use a personal local project with script, three scenes, cue/frame sheet, original visuals, captions, transcript and still. Render only after teacher approval and record actual output. Optional HyperFrames evaluation remains behind the measured-gap/dependency review. Never copy Keyframes proprietary packs, purchase tools or transfer student material to external renderers.

## Verification and sequencing (ENG-05)

1. **APP-03 concept labs (this PR):** public/app/creative-practice-lab.html, creative-practice-model.js, creative-practice-lab.js, creative-practice-lab.css; links from teacher-only src/lesson-studio.html. Unit tests exercise valid and invalid transitions, independent state graphs, transform bounds and timeline frame edges. Browser smoke exercises static pages, keyboard setup, two tabs, reset, positive/negative checks, dark/light/forced colors at phone and desktop sizes, axe if available, and no API requests. Verify existing signed-in teacher route remains unchanged. Not native editor tests.
2. **APP-03 native starter project pack:** after acceptance of concept labs, prepare original Rive and Unity templates in separate local workspaces. Pin tool/asset versions and licenses, validate on one district-approved workstation and a low-resource target. Native project export and school approval are separate gates; no push/publish, credential changes or licensed account provisioning in the browser lesson. Independent author/reviewer readback of actual project state and native playback.
3. **LRN-04 course assignment integration:** after owner approves role/data lifecycle and school approves tools, reuse existing course/unit draft and review contracts. Prove student access to only assigned material, teacher authorization, district/school separation with runtime PostgreSQL role, accessible web/Flutter paths, and explicit opt-in to native tools. Include a static alternative for unsupported devices. No automatic grade or publication.
4. **APP-03 authored animation and immersive lesson pilot:** after approved native templates, compare one reviewed local timeline rendering and one native scene with documented captions, still/print alternative, rights, target performance, runtime compatibility, and reversible rollback. Do not combine unrelated dependencies or change global permissions.

No migration, role grant, secret, service, provider or deployment changes in first slice. Revert static asset/link changes to roll back. Browser CI, exact target devices, native tests, teacher review, accessibility and school procurement/account policy are explicit gates. No live school system is verified by this document or the code alone.

## Pixel effects add-on

Choose Sparkle ring, a named ring color and Wide or Tight. Save edits first. Loading replaces all four frames. Scrub Wide one frame at a time, then compare Tight, which holds frames 2 and 3. Edit just frame 3 and explain how that changes the pause. On four paper grids or aloud, track the paired sparks from the central four cells in each compass direction. Count outward 0, 1, 2, 3 squares for Wide and 0, 1, 1, 2 for Tight.

The fixed palette uses color names and the selected coordinate is described in text. Controls have native keyboard operation; the frame slider is manual even under reduced motion. The model refuses invalid coordinates, frame indexes, palette names and frame rates. The acceptance fixture checks independence, reset, exact PNG pixels and alpha, JSON offsets and no network writes. Browser and native tool verification remain separate from the passing model tests.

All artwork is original, non-combat and local. Use school-approved file handling for the two optional downloads (fixed names, no identity, account, remote upload or publishing); leave both together and re-export after edits. Teacher/developer workflow inspiration only: [OpenFX](https://github.com/selimagirel/OpenFX), [MIT code license](https://github.com/selimagirel/OpenFX/blob/main/LICENSE), [credits](https://github.com/selimagirel/OpenFX/blob/main/CREDITS.md). Preview artwork is separately copyrighted; no upstream art or code is imported. Review the PNG and coordinates in a separately approved native Unity editor; Rive requires its own original state machine. These outputs are neither native project files nor a confirmed runtime import. No battle runtime changes or combat presets.

## APP-03 · Animation Studio practice

Share the existing Animation timeline lab link. Learners choose **Animation Studio** in the lab navigation, then **Start workspace**. No installation or account is needed. Use fictional captions without personal details.

1. Plan one action with room ahead of the circle. Pick a destination and 1–5 seconds for each of three shots.
2. Scrub with the arrow keys. Check the last frame of each shot against the next first frame. Keep the position continuous and hold long enough to read each caption. The still and text description share the same 24 fps clock. There is no automatic playback.
3. Download **EduOS-scenes.json** to an approved local folder before reset or navigation. Version 1 stores fps and three scenes with inclusive startFrame, exclusive endFrame, horizontal from/to coordinates on a 240-unit stage and plain captions. No import, video rendering, grading or submission. On paper, sketch the three poses and annotate frame ranges instead.

Practice adapts the [production](../../skills/eduos-animation-production/SKILL.md) and [verification](../../skills/eduos-animation-verification/SKILL.md) guidance. A downloaded plan does not establish approval or verification.
