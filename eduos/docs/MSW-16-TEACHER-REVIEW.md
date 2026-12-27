# Six stills for teacher review

MSW-16 · Fictional rehearsal · **Draft awaiting human review · Exhibition HOLD**

Use this packet only for the [original six-beat scene](../scripts/mascot-preview-fixture.json).
It pairs a spoken alternative with one specific set of [draft notes](MSW-02-REVIEW-NOTES.md)
and [frame credits](MSW-06-FRAME-CREDIT.md). Even with the same scene file,
a renderer change can leave old stills beside new notes.

## Check the whole set before inspection

From a trusted checkout root, run this block locally with Node 24 and a
shell that supports here documents. It compares the exact scene bytes,
combined notes and six ordered credit receipts, including final newlines.
Each receipt binds its beat to the generated SVG bytes. The check reads
no saved previews and writes no files. Use freshly generated stills only.

```sh
node --input-type=module <<'CHECK'
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const input = readFileSync("eduos/scripts/mascot-preview-fixture.json");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const notes = (...args) => execFileSync(process.execPath,
  ["eduos/scripts/mascot-review-notes.js", ...args], { input, timeout: 10000 });

assert.equal(hash(input), "aab55f2e7fbc690bcfab62a103f5c8986fa7ec12e8049fa65771717ea100f069", "scene changed");
assert.equal(hash(notes()), "0d7d5a24a4d9e20b399c0a330b93d29fbfa1828fd5ae6be8b885c84e8b3cbc40", "notes changed");
const receipts = [
  "13a8aa45bd15ce19eef1b4ddac7a137a7d0ff6de0237c1529b1cea87f821d9db",
  "9e0875e9d67eef4ea001f7be808b11f3c738a8c156bda4a7b11342dfad3a47f5",
  "a1d32b7e30bc83245a0031f084c3fa472b3f7d915deeeaa93f5d96e27d32e605",
  "b79686709db44b3a1c0243c7e04350410769e7b852e04cfad48e7060f385157f",
  "35e76210b9d2550a9740c02236cc7b25d92aa6cdd2973b3689265f4198e56bc3",
  "41264f2617289d751e68006946c5c6bbd474a3f776b86313e41f21fa7b6f8e51",
];
assert.equal(receipts.length, JSON.parse(input).beats.length);
for (const [i, expected] of receipts.entries()) {
  assert.equal(hash(notes("--frame-credit", String(i + 1))), expected, "check beat " + (i + 1));
}
console.log("Six receipts match. Draft awaiting human review. Exhibition HOLD.");
CHECK
```

On error, set this packet aside. Identify the changed evidence and start a
fresh review. Do not replace digests just to clear a mismatch.

## Read aloud or compare one still at a time

Use the [single-frame command](MSW-06-FRAME-CREDIT.md) for each beat,
changing both beat numbers together. Compare the visible state with the
description at your own pace. A is round on the left. B is a rounded
square on the right. No color recognition or timed response is needed.

1. A looks surprised with one arm up. B rests.
2. A stays surprised. B tilts and winks with a raised paper star.
3. A relaxes. B still holds the wink and star.
4. B stands upright, eyes open, star gone. Both rest.
5. Confetti appears around A alone. B stays at rest.
6. The paper clears. Both rest again.

## Teacher and independent reviewer

Check separately on paper. Compare observations by beat number without
names or student work. Leave any uncertain item open.

- [ ] Rule 00. Inspect all six stills for harm or targeting. Confirm A
      recovers at 3 without resetting B, B at 4 and A again at 6.
- [ ] Access. Compare the spoken sequence with the stills and their text
      descriptions. Flag missing cues, unclear labels or reliance on motion.
- [ ] Attribution. Check the proposed scene and renderer sources against
      the credit for each beat. Record missing authorship or rights evidence
      separately. The digests establish byte agreement only.
- [ ] Return discrepancies for revision. Recheck the full set after changes.

This exercise grants no approval or display authority. School lesson approval
and classroom exchange decisions do not clear exhibition. Independent review,
rights, identity, accessibility, consent, privacy, district and emergency
preemption gates remain open. No publication or playback before MSW-51 and
all applicable gates.
