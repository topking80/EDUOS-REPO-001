import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { verifyMascotPreview } from "../scripts/verify-mascot-preview.js";

const generator = fileURLToPath(new URL("../scripts/lesson-media/mascot-double-take.js", import.meta.url));
const preview = fileURLToPath(new URL("../scripts/verify-mascot-preview.js", import.meta.url));
const run = (args, input = "") => spawnSync(process.execPath, args, { input, encoding: "utf8", timeout: 10000 });

test("MSW-26 four repeatable openings converge in pairs and clear both props", () => {
  const openings = ["A: Silly pose with paper star. B: Neutral.", "A: Neutral. B: Comic surprise.",
    "A: Neutral. B: Silly pose with paper star.", "A: Comic surprise. B: Neutral."];
  const orderedScenes = [];
  for (const [seed, opening] of openings.entries()) {
    const args = [generator, String(seed)];
    const { status, stdout, stderr } = run(args);
    assert.equal(status, 0, stderr);
    assert.equal(run(args).stdout, stdout);
    assert.deepEqual(verifyMascotPreview(stdout), {
      version: 1, structureValid: true, beatCount: 6, mediaSafetyVerified: false, publicationAuthorized: false,
    });
    const { beats } = JSON.parse(stdout);
    orderedScenes.push([beats[seed % 2], beats[1 - seed % 2], ...beats.slice(2)]);
    const first = run([preview, "--frame", "1"], stdout);
    assert.equal(first.status, 0, first.stderr);
    assert.ok(first.stdout.includes(opening));
    const lead = seed < 2 ? "mascot-a" : "mascot-b";
    const partner = seed < 2 ? "mascot-b" : "mascot-a";
    assert.deepEqual(beats.slice(2).map(b => [b.actor, b.effect]), [
      [partner, "recover"], [partner, "confetti-burst"], [lead, "recover"], [partner, "recover"],
    ]);
    const end = run([preview, "--frame", "6"], stdout);
    assert.equal(end.status, 0, end.stderr);
    assert.match(end.stdout, /A: Neutral\. B: Neutral\./);
    assert.equal(end.stdout.match(/data-prop="none"/g)?.length, 2);
  }
  assert.deepEqual(orderedScenes[0], orderedScenes[1]);
  assert.deepEqual(orderedScenes[2], orderedScenes[3]);
});

test("MSW-26 invalid seed selections emit no scene", () => {
  for (const args of [[], [""], ["-1"], ["4"], ["01"], ["1.0"], [" 2"], ["words"], ["0", "1"]]) {
    const result = run([generator, ...args]);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Choose one seed/);
  }
});
