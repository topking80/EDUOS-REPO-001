import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scene = readFileSync(new URL("../scripts/mascot-six-for-one.json", import.meta.url), "utf8");
const cli = fileURLToPath(new URL("../scripts/verify-mascot-preview.js", import.meta.url));
const scrub = (frame, input = scene) => spawnSync(process.execPath,
  [cli, "--scrub", String(frame), "2,4,1,3,1,2"], { input, encoding: "utf8", timeout: 10000 });

test("MSW-22 keeps the model visible through the mix-up and retry, then clears each star", () => {
  const star = 'data-pose="silly-pose" data-prop="paper-star"';
  const strips = 'data-pose="confetti-burst" data-prop="confetti"';
  const rest = 'data-pose="neutral" data-prop="none"';
  const stills = new Map();
  for (const [frame, a, b] of [
    [1, rest, star], [3, strips, star], [6, strips, star], [7, rest, star],
    [8, star, star], [11, star, rest], [13, rest, rest],
  ]) {
    const { status, stdout, stderr } = scrub(frame);
    assert.equal(status, 0, stderr);
    assert.ok(stdout.includes(`data-actor="mascot-a" ${a}`));
    assert.ok(stdout.includes(`data-actor="mascot-b" ${b}`));
    stills.set(frame, stdout);
  }
  assert.equal(stills.get(3), stills.get(6));
  assert.equal(scrub(3).stdout, stills.get(3));
});

test("MSW-22 refuses overrun and invalid later recoveries before showing the opening", () => {
  const wrongActor = JSON.parse(scene);
  wrongActor.beats[4].actor = "mascot-a";
  const uncleared = JSON.parse(scene);
  uncleared.beats[5].prop = "paper-star";
  for (const result of [scrub(14), scrub(1, JSON.stringify(wrongActor)), scrub(1, JSON.stringify(uncleared))]) {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /invalid Rule 00/);
  }
});
