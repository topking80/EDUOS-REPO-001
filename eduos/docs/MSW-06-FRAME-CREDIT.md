# MSW-06 · Draft credit for a fictional frame

From the root of a trusted local checkout, compare a single preview with its credit receipt.

```sh
scene=eduos/scripts/mascot-preview-fixture.json
node eduos/scripts/mascot-review-notes.js --frame-credit 3 < "$scene"
node eduos/scripts/verify-mascot-preview.js --frame 3 < "$scene" | sha256sum
```

Match the complete digest from the second command to `svgSha256`. The digest includes the final newline. Compare `sourceSha256` with the ordinary [review notes](MSW-02-REVIEW-NOTES.md). Each receipt invokes the existing local renderer once. It reads no supplied SVG, accepts no credit text and saves no file.

The proposed credit points to the [scene source](https://github.com/topking80/EDUOS-REPO-001/pull/1041) and [geometric preview](https://github.com/topking80/EDUOS-REPO-001/pull/1113). A different input, even a whitespace edit, requires a separate provenance review. Never transfer this credit to another scene or an edited frame. Recheck after renderer changes.

A matching digest identifies bytes only. A human still needs to establish authorship, rights, attribution and safety. This draft cannot serve as a review reference or a [lesson staging manifest](../scripts/lesson-media/README.md). SVG and scene JSON remain outside that verifier’s accepted media formats. No school approval, publication or public playback is enabled. Rule 00, MSW-51 and all applicable release gates remain in force.
