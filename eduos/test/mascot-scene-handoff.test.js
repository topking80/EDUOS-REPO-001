import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const script = name => fileURLToPath(new URL("../scripts/" + name, import.meta.url));
const preview = script("verify-mascot-preview.js");
const notes = script("mascot-review-notes.js");
const run = (input, ...args) => spawnSync(process.execPath, args, { input, encoding: "utf8", timeout: 10000 });

for (const [guide, name] of [
  ["revision-portfolio", "early-applause"],
  ["revision-portfolio", "delayed-star"],
  ["double-cue", "double-cue"],
]) {
  test(`MSW-28 ${name} binds the printed handoff to one complete scene`, () => {
    const file = `mascot-${name}.json`;
    const input = readFileSync(script(file));
    const digest = createHash("sha256").update(input).digest("hex");
    const instructions = readFileSync(script(`lesson-media/mascot-${guide}.md`), "utf8");
    assert.ok(instructions.includes(`${digest}  ${file}`), "Check the guide's scene checksum");

    const scene = JSON.parse(input);
    const receipt = run(input, preview);
    const still = run(input, preview, "--frame", "1");
    const drafts = run(input, notes);
    for (const result of [receipt, still, drafts]) assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(receipt.stdout), {
      version: 1, structureValid: true, beatCount: scene.beats.length,
      mediaSafetyVerified: false, publicationAuthorized: false,
    });
    assert.ok(still.stdout.includes(`data-source-sha256="${digest}"`));
    const { leo, anna } = JSON.parse(drafts.stdout);
    for (const draft of [leo, anna]) {
      assert.equal(draft.sourceSha256, digest);
      assert.equal(draft.status, "draft-awaiting-human-review");
    }
    assert.equal(anna.cues.length, scene.beats.length);
    assert.deepEqual(anna.cues.at(-1).stillInPose, []);

    // Preserve the length and valid opening, but give the closing cue to the wrong performer.
    const last = scene.beats.at(-1);
    assert.equal(last.effect, "recover");
    last.actor = last.actor === "mascot-a" ? "mascot-b" : "mascot-a";
    const broken = JSON.stringify(scene);
    for (const result of [run(broken, preview), run(broken, preview, "--frame", "1"), run(broken, notes)]) {
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, /Rule 00/);
    }
  });
}
