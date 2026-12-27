import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { sample } from "../scripts/lesson-media/mascot-hang-time.js";

const script = fileURLToPath(new URL("../scripts/lesson-media/mascot-hang-time.js", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", timeout: 5000 });

test("MSW-18 every delay preserves the motion and restores the resting pose", () => {
  const descent = [192, 190, 184, 174, 160, 142, 120, 94, 64, 36, 16, 4, 0];
  for (let delay = 0; delay <= 12; delay++) {
    const frames = Array.from({ length: 25 + delay }, (_, i) => sample(i, delay));
    assert.deepEqual(frames[0], { phase: "Rest", height: 0 });
    assert.deepEqual(frames.at(-1), frames[0]);
    assert.deepEqual(frames.map(f => f.height), [
      ...descent.slice(1).reverse(), ...Array(delay).fill(192), ...descent,
    ]);
    assert.equal(frames.filter(f => f.phase === "Apex").length, delay + 1);
    assert.throws(() => sample(25 + delay, delay), RangeError);
  }
});

test("MSW-18 CLI gives one deterministic static still with a text equivalent", () => {
  const apex = run("16", "4");
  assert.equal(apex.status, 0);
  assert.equal(apex.stdout, run("16", "4").stdout);
  assert.equal(apex.stdout.match(/<svg /g).length, 1);
  assert.match(apex.stdout, /<desc id="desc">Apex\. The star is 192 units/);
  assert.match(apex.stdout, /translate\(270 152\)/);
  assert.doesNotMatch(apex.stdout, /<script|<animate|href=|<image|onload=/i);
  assert.match(run("16", "0").stdout, /Descent\. The star is 160 units/);
  assert.match(run("36", "12").stdout, /Rest\. The star is 0 units/);
});

test("MSW-18 malformed, out-of-range and extra controls emit no still", () => {
  for (const args of [[], ["0"], ["-1", "0"], ["01", "0"], ["2.5", "1"], ["0", "-1"],
    ["0", "13"], ["25", "0"], ["37", "12"], ["0", "0", "--play"]]) {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
  }
});
