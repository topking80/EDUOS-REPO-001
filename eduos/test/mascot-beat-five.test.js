import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../scripts/verify-mascot-preview.js", import.meta.url));
const scene = readFileSync(new URL("../scripts/mascot-beat-five.json", import.meta.url), "utf8");
const select = (beat, input = scene) => spawnSync(process.execPath, [cli, "--frame", String(beat)],
  { input, encoding: "utf8", timeout: 10000 });

test("MSW-25 the printed beat sequence matches the visible counter and accessible poses", () => {
  const sheet = readFileSync(new URL("../scripts/lesson-media/mascot-beat-five.md", import.meta.url), "utf8");
  const counters = [...sheet.matchAll(/\*\*(Beat \d+ \/ \d+)\*\*/g)].map(m => m[1]);
  assert.deepEqual(counters, ["Beat 1 / 4", "Beat 2 / 4", "Beat 3 / 4", "Beat 4 / 4"]);
  const poses = [
    "A: Neutral. B: Silly pose.", "A: Comic surprise. B: Silly pose.",
    "A: Comic surprise. B: Neutral.", "A: Neutral. B: Neutral.",
  ];
  for (const [i, counter] of counters.entries()) {
    const { status, stdout, stderr } = select(i + 1);
    assert.equal(status, 0, stderr);
    assert.ok(stdout.includes(`>${counter}</text>`));
    assert.ok(stdout.includes(`Beat ${i + 1} of 4</title>`));
    assert.ok(stdout.match(/<desc[^>]*>(.*?)<\/desc>/)?.[1].includes(poses[i]));
    assert.equal(stdout.match(/data-prop="none"/g)?.length, 2);
  }
});

test("MSW-25 no fifth drawing, embedded reader cue or unfinished aside", () => {
  const embedded = JSON.parse(scene);
  embedded.beats[0].caption = "Synthetic line";
  const incomplete = JSON.parse(scene);
  incomplete.beats.pop();
  for (const result of [select(5), select(1, JSON.stringify(embedded)), select(1, JSON.stringify(incomplete))]) {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /invalid Rule 00/);
  }
});
