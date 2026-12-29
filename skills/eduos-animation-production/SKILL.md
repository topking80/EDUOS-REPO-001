---
name: eduos-animation-production
description: Plan and author original local animated lesson stories, fictional mascot sequences and pitch-video drafts with shot contracts, reusable assets, continuity, captions and review gates. No runtime rendering or provider integration.
---

# EdOS animation production

Read root [AGENTS.md](../../AGENTS.md), [prompt playbook](../PROMPT-PLAYBOOK.md) (SP-03 and SP-04), the [lesson media intake](../../eduos/scripts/lesson-media/README.md) and [PR backlog](../../eduos/docs/MASTER-ROADMAP-PR-BACKLOG.md) (APP-03, MSW-09/31/32/34/35). Work toward an independently reviewed draft, not a published clip or an installed tool. Use only an existing approved local pipeline. The [animation verification skill](../eduos-animation-verification/SKILL.md) reviews the exact exported candidate separately.

## 1. Brief and script

Choose one audience, objective, age band, medium, maximum duration and delivery context. For lessons, a teacher owns the text and objective in every subject; subject reviewers validate explanations, notation, examples and learning alternatives. For fictional Mascot Wars, Leo owns art, Plato checks approved mascot identity and Anna checks display context. Follow Rule 00: nobody dies, no permanent injury, blood or gore; full recovery, fictional props, comedy over harm; preserve official scores. For a pitch/video, verify factual product claims against the current repo and label conceptual artwork separately from demonstrated features.

Keep a script revision, ordered scene IDs and a shot sheet. Reuse the existing Lesson Studio storyboard instead of creating another runtime editor. Break a complex action into distinct teaching or narrative beats. For each shot record: stable ID; objective/action, character and location IDs; prop IDs; framing; start/end pose; seconds and frame range (end exclusive); readable caption; matching transcript/still alternative; review status. Set intended tempo, aspect ratio, frame rate, palette and camera before rendering. Do not make decorative motion a prerequisite to understand the story.

## 2. Reusable asset bible

Give every character, setting and prop a stable name and revision. Record immutable original/rights reference, palette, shape proportions, front/side/back references or equivalent, expressions/poses, costume and prop alignment; document changes as new variants rather than overwriting the default look. Use an original style and fictional, non-identifying cast. Never copy protected character designs, reference art without rights, or real student, staff, family or school-identifying media. Use the existing local rights and asset manifest rules; link-only resources remain links.

## 3. Local shot workflow

- Start with a small storyboard or silent animatic; approve timing, sequence, captions and asset references before rendering. Reuse canonical approved assets; preserve eye-line, screen direction, relative scale, lighting, pose and prop placement across cuts, including planned hand-offs between shots.
- Work in private staging. Keep editable originals and each shot revision separate, record tool/version and inputs, and checkpoint prior accepted shots. Render one shot or bounded take at a time using existing local tools; revise only the failed shot, then recheck neighboring cuts. No new dependency, paid provider call, remote upload, voice or music generation, or private source sharing is authorized.
- Rendered video and interactive rigs are different deliverables. For a silent rendered lesson sample, reuse the existing offline motion export and its captions/transcript path; no promise of a universal renderer. For a Rive interactive avatar, use the [Rive authoring checklist](../../eduos/docs/RIVE-AUTHORING-CHECKLIST.md); preserve existing artboard/state/action contracts and verify runtime and reduced-motion behavior separately. The 3D static GLB preflight is not an animation validator.
- Prepare captions, written/print equivalent and static still from the exact candidate. Use high-contrast, legible timing; no autoplay or flashing/prolonged distracting effects. Do not use motion to obscure urgent information or imply accessibility parity without testing. If a human subject/teacher reviewer or tool is unavailable, the result remains a draft.

- For original non-combat Mascot Wars or lesson effect candidates, use the [pixel effects local sprite-sheet practice](../../eduos/docs/CREATIVE-PRACTICE-LABS.md#pixel-effects-add-on). Record frame dimensions/count, actual PNG and JSON placement metadata, original artwork rights and independent review; Unity import and Rive runtime behavior remain separately unverified.

## Optional authoring references (not installed)

Choose the style for the original teaching objective, rather than importing a celebrity/studio likeness or copied character. The default is still the existing local Manim/FFmpeg or approved Rive pipeline. These upstream repositories are research links only; use an already-approved tool or obtain separate dependency, licence and hardware approval before installation.

| Reference | Appropriate offline authoring benefit |
|---|---|
| [Motion Canvas](https://github.com/motion-canvas/motion-canvas) | Code-driven explanatory motion and timed walkthroughs; compare one original shot against the existing storyboard and media export. |
| [OpenToonz](https://github.com/opentoonz/opentoonz) | Drawn 2D cartoon production; export a local clip/still, not an application runtime. |
| [Three.js](https://github.com/mrdoob/three.js) and [glTF Transform](https://github.com/donmccurdy/glTF-Transform) | Preview fictional scenes and inspect/optimize a local model; no external URLs, extensions, animation or skinning in the accepted static GLB. Re-run the existing visual preflight and compare the matching still after export. |
| [Anime.js](https://github.com/juliangarnier/anime) and [Rive Flutter](https://github.com/rive-app/rive-flutter) | Study easing and interactive character state transitions; preserve existing Rive artboard/state contracts and reduced-motion alternative. Do not add duplicate runtime libraries. |
| [LivePortrait](https://github.com/KlingAIResearch/LivePortrait) and [EchoMimic](https://github.com/antgroup/echomimic) | Deferred experimental fictional portrait animation; research links only pending separate model/code/weight rights, resource and offline isolation review. No person likeness, microphone, school imagery, provider or runtime adapter. |

Use [Manim Community](https://github.com/ManimCommunity/manim) for the existing local curriculum authoring workflow. Record actual tool/version, shot and media hashes, delivery size, frame/timing consistency and fallback before selecting any alternative. Do not add an external service, loosen the GLB preflight or claim a device, runtime, legal or release pass from this comparison.

## Handoff

Return script and shot-sheet revisions, asset IDs/rights/hashes, actual duration/frame ranges, caption/transcript and still, local tool/version and render status, failed or unverified checks, independent verification evidence and the next human approval. No student assignment, public display, purchasing, production deployment or external sharing by this skill.

Workflow inspiration only: [Higgsfield Anime Studio overview](https://higgsfield.ai/blog/meet-higgsfield-anime-studio) and [production guide](https://higgsfield.ai/blog/how-to-make-anime-videos) describe organizing scripts, reusable designs and individual scenes; this original EdOS workflow adapts the production concepts without installing their service, copying prompts, assets, or code, or claiming a free vendor API.
