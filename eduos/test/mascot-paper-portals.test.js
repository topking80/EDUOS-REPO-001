import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const path = fileURLToPath(new URL("../scripts/lesson-media/mascot-paper-portals.js", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [path, ...args], { encoding: "utf8", timeout: 10000 });

test("MSW-23 keeps six ordered panels outside the gap and restores the opening", () => {
  const frames = [];
  for (let frame = 0; frame <= 12; frame++) {
    const { status, stdout, stderr } = run(String(frame));
    assert.equal(status, 0, stderr);
    assert.doesNotMatch(stdout, /<script|<animate|<image|href=/i);
    const left = [6, 5, 4, 3, 2, 1, 0, 1, 2, 3, 4, 5, 6][frame];
    assert.ok(stdout.includes(`${left} on the left · ${6 - left} on the right`));
    const panels = [...stdout.matchAll(/translate\((\d+) 132\)">\s*<rect width="36"[^>]+>\s*<text[^>]+>(\d+)<\/text>/g)];
    assert.deepEqual(panels.map(m => Number(m[2])), [1, 2, 3, 4, 5, 6]);
    const positions = panels.map(m => Number(m[1]));
    assert.equal(positions.filter(x => x + 36 <= 248).length, left);
    assert.equal(positions.filter(x => x >= 392).length, 6 - left);
    assert.ok(positions[0] >= 32 && positions[5] <= 572);
    for (let i = 1; i < 6; i++) assert.equal(positions[i] - positions[i - 1], i === left ? 180 : 36);
    frames.push(stdout);
  }
  assert.equal(run("3").stdout, frames[3]);
  for (let i = 0; i < 6; i++) {
    assert.equal(frames[12 - i].replaceAll(`Frame ${12 - i} `, `Frame ${i} `), frames[i]);
  }
});

test("MSW-23 refuses missing, malformed, extra and out-of-range selections without a still", () => {
  for (const args of [[], ["-1"], ["13"], ["03"], ["1.5"], ["3", "4"], ["<svg>"]]) {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /whole frame/);
  }
});
