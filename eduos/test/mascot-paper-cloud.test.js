import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { proportions } from "../scripts/lesson-media/mascot-paper-cloud.js";

const script = fileURLToPath(new URL("../scripts/lesson-media/mascot-paper-cloud.js", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", timeout: 5000 });

test("MSW-19 fixed base and positive unit-area scale throughout both pulses", () => {
  for (let i = 0; i <= 24; i++) {
    const [x, y] = proportions(i);
    assert.ok(Math.min(x, y) >= 2 / 3 && Math.max(x, y) <= 1.5);
    assert.ok(Math.abs(x * y - 1) < 1e-12);
    const result = run(String(i));
    assert.equal(result.status, 0);
    assert.ok(result.stdout.includes(`translate(270 305) scale(${x} ${y})`));
    assert.doesNotMatch(result.stdout, /<script|<animate|href=|<image|onload=/i);
  }
  assert.deepEqual(proportions(3), [1.25, 0.8]);
  assert.deepEqual(proportions(6), [1.5, 2 / 3]);
  assert.deepEqual(proportions(18), [2 / 3, 1.5]);
});

test("MSW-19 returns to identical resting geometry and describes each still", () => {
  const geometry = svg => svg.match(/<g transform=[\s\S]*?<\/g>/)[0];
  const rest = run("0").stdout;
  for (const i of [0, 12, 24]) {
    assert.deepEqual(proportions(i), [1, 1]);
    assert.equal(geometry(run(String(i)).stdout), geometry(rest));
  }
  const wide = run("6").stdout;
  assert.equal(wide, run("6").stdout);
  assert.match(wide, /<desc id="desc">Width 150\.0% · Height 66\.7%/);
  assert.match(run("18").stdout, /Width 66\.7% · Height 150\.0%/);
});

test("MSW-19 invalid controls produce no still", () => {
  for (const frame of [-1, 25, NaN, Infinity, 1.5, "6"]) assert.throws(() => proportions(frame), RangeError);
  for (const args of [[], ["-1"], ["25"], ["06"], ["1.5"], ["3", "--play"]]) {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
  }
});
