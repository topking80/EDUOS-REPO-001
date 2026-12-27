import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const scene = readFileSync(new URL("../scripts/mascot-one-star-late.json", import.meta.url));
const preview = "verify-mascot-preview.js";

function run(script, input, ...args) {
  const path = fileURLToPath(new URL("../scripts/" + script, import.meta.url));
  return spawnSync(process.execPath, [path, ...args], { input, encoding: "utf8", timeout: 5000 });
}

function output(script, ...args) {
  const result = run(script, scene, ...args);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test("MSW-04 One Star Late: the quick mimic leads after the neutral pause", () => {
  const receipt = JSON.parse(output(preview));
  assert.equal(receipt.beatCount, 12);
  assert.equal(receipt.mediaSafetyVerified, false);
  assert.equal(receipt.publicationAuthorized, false);
  const { leo, anna } = JSON.parse(output("mascot-review-notes.js"));
  const holds = actor => leo.studies.filter(s => s.actor === actor)
    .map(s => [s.expression, s.startsAt, s.neutralAt]);
  assert.deepEqual(holds("mascot-a"), [["comic-surprise", 2, 3], ["silly-pose", 4, 5], ["silly-pose", 7, 11]]);
  assert.deepEqual(holds("mascot-b"), [["silly-pose", 1, 6], ["comic-surprise", 8, 9], ["confetti-burst", 10, 12]]);
  assert.deepEqual(anna.cues.filter(c => !c.stillInPose.length).map(c => c.beat), [6, 12]);
});

test("MSW-04 One Star Late: static descriptions follow each performer through recovery", () => {
  for (const [beat, description] of [
    [3, "A: Neutral. B: Silly pose with paper star."],
    [4, "A: Silly pose. B: Silly pose with paper star."],
    [6, "A: Neutral. B: Neutral."],
    [8, "A: Silly pose. B: Comic surprise."],
    [11, "A: Neutral. B: Confetti burst."],
    [12, "A: Neutral. B: Neutral."]
  ]) {
    const svg = output(preview, "--frame", String(beat));
    assert.ok(svg.includes(description), description);
    assert.doesNotMatch(svg, /<animate|<set\b|<script|<audio|<video|@keyframes/i);
  }
});

test("MSW-04 One Star Late: a missing final recovery blocks even the opening pose", () => {
  const cut = JSON.parse(scene);
  cut.beats.pop();
  const result = run(preview, JSON.stringify(cut), "--frame", "1");
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
});
