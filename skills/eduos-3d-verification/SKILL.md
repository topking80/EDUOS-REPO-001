---
name: eduos-3d-verification
description: Independently verify an exact EdOS static 3D candidate and its matching teaching still against measurable geometry, immutable rights and hashes, safe asset limits, isolated rendering, accessible alternatives and teacher approval.
---

# EdOS 3D verification

Read root [AGENTS.md](../../AGENTS.md), [lesson-media intake](../../eduos/scripts/lesson-media/README.md), and the [verification playbook](../../.agent/skills/verification/SKILL.md). The [authoring skill](../eduos-3d-authoring/SKILL.md) supplies the contract, not the verdict. Review first-party or authorized public original materials only, with no student data, unrestricted external agents, live models, credentials or production store. Freeze exact source revision, candidate bytes, manifest, reviewer scope and expected dimensions; changes invalidate prior evidence.

## Independent verification sequence

| Check | Evidence required | Failure handling |
|---|---|---|
| Identity and origin | Stable ID, explicit source/rights, separate SHA-256 for GLB and matching `-still`, immutable original and review reference; teacher/subject review where appropriate | Reject stale, missing, unreviewed or mismatched files; rights metadata is a claim, not legal proof. |
| Geometry | Compare independently measured units, bounding dimensions, named part placement and intended topology against the authored contract. For a closed solid, check surface orientation and manifold/watertight behavior; check volume, intersections, tolerances and declared contact or clearance where relevant. | Missing or ambiguous evidence is unverified. Do not accept a rounded measurement that hides a tolerance failure, automatic repair or a renderer's apparent plausibility. |
| Visual structure | Run the existing manifest verifier in visual mode against a private canonical immutable staging path. Verify the manifest paths and exact file hashes rather than using guessed filenames. | Refuse any error. Never weaken/fork the verifier to accept an unsupported export. |
| Independent decode/render | Use an already-reviewed isolated full-format validator and rasterizer/renderer with no network, restricted read/write paths, no credentials and bounded time/RAM/output. Inspect all intended views, materials, axes, labels and the matching still. | If no qualified validator/renderer exists, report structural-only check and stop before claiming render safety. Do not parse arbitrary submitted models in the application. |
| Accessible teaching equivalent | Independently compare model, labeled still and written/printable alternative for the same objective, accurate scale/labels, plain language and readable monochrome; optional view controls must be keyboard accessible and reduced-motion compatible in a later app slice. | Unreadable, misleading or missing alternative blocks teacher-review handoff; no claim of web or Flutter parity without real tests. |
| Delivery | Independent reviewer records exact head and tool/version, commands and outcomes; teacher confirms intended lesson, and authorized school staff confirm mascot/display context. | Missing approval, unknown outcome or changed version blocks publishing. Retain private draft only; no release or student assignment by this skill. |

## Existing executable gates

From the repository root on Node 24, with an approved canonical absolute private staging directory and its reviewed manifest. Use the existing local implementation, not an untrusted skill or fetched executable.

```sh
node eduos/scripts/verify-lesson-asset-manifest.js --visual /canonical/staging /canonical/manifest.json
node --test eduos/test/lesson-asset-manifest.test.js eduos/test/visual-asset-preflight.test.js
```

The current `eduos/scripts/inspect-visual-asset.js` accepts static GLB ≤5 MiB, ≤5,000 triangles including instances, ≤128 nodes, one embedded binary buffer, up to eight embedded textures and 4 Mi total pixels; each PNG/JPEG still/texture ≤2 MiB, 4,096 pixels per axis and 4 Mi pixels. It rejects URIs, extensions, custom extras, animations, skinning and morph targets. Verify current code before relying on limits; structure alone does not prove safe full decoding, geometric correctness, visual equivalence, mobile performance or rights.

Use a synthetic benign test candidate with known dimensions (e.g. two rectangular learning blocks described in the authoring skill). In independent scratch fixtures, check mismatched unit scale, wrong contact/overlap, wrong named part, stale hash, absent matching still, external resource, over-budget triangles and unapproved metadata. State which failures are checked by geometry measurements versus the existing verifier. Never change original files or fabricate a passing run. No additional engine, dependency, remote MCP, runtime endpoint or license is authorized.

## Evidence record

Report: exact commit/asset hashes; model contract and expected units/tolerances; the actual independent measurements and method; original/rights review; preflight command/result; full validator and isolated renderer result; still/text comparison; mobile/a11y/print evidence or unverified status; teacher review; concrete blockers and next check. Separate structural pass, visual/geometry pass and publication readiness. An unrun test is unverified, not pass.
