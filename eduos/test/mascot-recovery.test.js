import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../scripts/verify-mascot-preview.js", import.meta.url));
const a = "mascot-a", b = "mascot-b";
const recover = actor => ({ actor, effect: "recover", prop: "none" });
const surprise = actor => ({ actor, effect: "comic-surprise", prop: "none" });

function select(beats, frame) {
  const input = JSON.stringify({ version: 1, scope: "fictional-preview", beats });
  return spawnSync(process.execPath, [cli, "--frame", String(frame)], { input, encoding: "utf8", timeout: 10000 });
}

function drawing(beats, frame) {
  const { status, stdout, stderr } = select(beats, frame);
  assert.equal(status, 0, stderr);
  // Keep the entire nested drawing through its caption, excluding the scene digest and beat counter.
  const groups = [...stdout.matchAll(/<g data-actor="([^"]+)"[\s\S]*?<\/text>\s*<\/g>/g)];
  assert.deepEqual(groups.map(m => m[1]), [a, b]);
  return Object.fromEntries(groups.map(m => [m[1], m[0]]));
}

test("MSW-24 each recovery restores the untouched drawing and leaves the other performer alone", () => {
  const neutral = {
    [a]: drawing([surprise(b), recover(b)], 1)[a],
    [b]: drawing([surprise(a), recover(a)], 1)[b],
  };
  const cues = [
    ["comic-surprise", "none"], ["silly-pose", "none"],
    ["silly-pose", "paper-star"], ["confetti-burst", "confetti"],
  ];
  for (const [i, [effect, prop]] of cues.entries()) {
    const [otherEffect, otherProp] = cues[(i + 1) % cues.length];
    const pair = [{ actor: a, effect, prop }, { actor: b, effect: otherEffect, prop: otherProp }];
    for (const [first, last] of [[a, b], [b, a]]) {
      const beats = [...pair, recover(first), recover(last)];
      const opening = drawing(beats, 1);
      assert.equal(opening[b], neutral[b]);
      assert.deepEqual(drawing(beats, 4), neutral);
      const active = drawing(beats, 2);
      assert.equal(active[a], opening[a]);
      for (const cue of pair) {
        assert.ok(active[cue.actor].includes(`data-pose="${cue.effect}" data-prop="${cue.prop}"`));
      }
      assert.deepEqual(drawing(beats, 3), { [first]: neutral[first], [last]: active[last] });
      assert.deepEqual(drawing(beats, 1), opening);
    }
  }
});

test("MSW-24 a bad second recovery blocks even the first drawing for either order", () => {
  for (const [first, last] of [[a, b], [b, a]]) {
    const prefix = [surprise(a), surprise(b), recover(first)];
    for (const tail of [[], [recover(first)], [{ ...recover(last), prop: "paper-star" }]]) {
      const result = select([...prefix, ...tail], 1);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, /invalid Rule 00/);
    }
  }
});
