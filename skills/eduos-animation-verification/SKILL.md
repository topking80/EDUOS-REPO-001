---
name: eduos-animation-verification
description: Independently verify an EdOS local animation draft against frozen shot timing, original asset identity, continuity, captions, accessibility and reviewer approval. Distinguish rendered media from interactive Rive exports.
---

# EdOS animation verification

Read root [AGENTS.md](../../AGENTS.md), the [production skill](../eduos-animation-production/SKILL.md), [lesson-media intake](../../eduos/scripts/lesson-media/README.md), and [verification playbook](../../.agent/skills/verification/SKILL.md). Review in a private isolated workspace with exact source and candidate revision, never an unreviewed public upload or live student material. The author's contract is evidence of intent, not a passing result.

| Gate | Independently verify |
|---|---|
| Origin and scope | Every scene and asset references its immutable original or authorized rights evidence, including the matching local manifest/hash. Check no personal data, credentials, unauthorized third-party material or live provider use. |
| Story and educational accuracy | Compare each ordered shot to its script, objective, or evidence-linked pitch claim; check no omitted step or incorrect fact. Subject expert/teacher review and age-appropriate language remain human gates; mascot display obeys Rule 00, official scores and school authorization. |
| Continuity | Compare actual first/last frames across adjacent shots and representative intermediate frames: character proportions, costume, props, left/right direction, eye-line, palette and location. Flag unplanned discontinuities, wrong asset revisions, clipping or deforming artifacts. |
| Motion | Verify exact frame rate, duration/frame ranges (exclusive end), scene ordering, planned pose/action, and complete actual playback; check timing/cuts and captions together. Distinguish technical byte/metadata checks from visual judgment. |
| Access and delivery | Captions/transcript and readable still/print alternative convey the same information. Test no unwanted sound/autoplay; avoid flashes and disruptive transitions. For interactive Rive, verify named states/actions, transitions/interruptions, fallback and reduced motion in the actual target player using the existing [Rive checklist](../../eduos/docs/RIVE-AUTHORING-CHECKLIST.md). A rendered clip is not an interactive runtime test. |

## Existing executable gates

Use approved canonical paths and the existing local lesson-media preflight, from the repository root on Node 24:

```sh
node eduos/scripts/verify-lesson-asset-manifest.js /canonical/staging /canonical/staging/asset-manifest.json
node --test eduos/test/lesson-asset-manifest.test.js eduos/test/lesson-motion-export.test.js
```

The current offline lesson-motion fixture is a silent, bounded sample; follow its README for the local FFmpeg export/verification tools. Manifest and sample-test success proves only the checked byte/fixture contract, not arbitrary video playback quality, rights or target-device behavior. Never use the static GLB mode to accept animated geometry. Use a reviewed isolated decoder/renderer with no external network or credentials to inspect an actual file; if unavailable, mark visual/decoder evidence unverified. Do not install a new renderer, alter validators to pass a failed file, or publish to obtain a preview.

## Negative review and receipt

Try synthetic cases of wrong character revision, reversed direction, missing scene or caption, stale manifest hash, inconsistent start/end frame, unsupported asset, and reduced-motion/fallback failure where applicable. Record which checks were executable and which required visual or human review, with the exact observed failure and smallest correction. A changed candidate invalidates prior verification.

Return revisions/hashes, commands and actual results, frame/shot evidence, continuity and teaching findings, accessibility and device/player checks, teacher/subject and authorized mascot/display or pitch review status, and outstanding blockers. Report structural pass, visual pass and approval separately. No automatic publication, assignment, external generation, deployment or claim of a completed runtime feature.
