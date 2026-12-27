import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../scripts/verify-mascot-preview.js", import.meta.url));
const scene = readFileSync(new URL("../scripts/mascot-wink-duet.json", import.meta.url), "utf8");
const holds = "1,1,1,1,5,1,1,1,1,1,1,1";
const select = (count, input = scene) => spawnSync(process.execPath, [cli, "--scrub", String(count), holds],
  { input, encoding: "utf8", timeout: 10000 });

test("MSW-27 the double wink and long wink retain their solo timing in the duet", () => {
  const performers = [
    { actor: "mascot-a", shape: 'rx="58" fill="#f1b15b"', winks: [1, 3, 12, 14] },
    { actor: "mascot-b", shape: 'rx="32" fill="#77d5c9"', winks: [5, 6, 7, 8, 9, 11, 12, 13, 14, 15] },
  ];
  for (let count = 1; count <= 16; count++) {
    const { status, stdout, stderr } = select(count);
    assert.equal(status, 0, stderr);
    const groups = stdout.split('<g data-actor="').slice(1);
    assert.equal(groups.length, 2);
    for (const [i, { actor, shape, winks }] of performers.entries()) {
      const wink = winks.includes(count);
      const pose = wink ? "silly-pose" : "neutral";
      assert.ok(groups[i].startsWith(`${actor}" data-pose="${pose}" data-prop="none"`), `${actor} at ${count}`);
      assert.ok(groups[i].includes(shape));
      assert.ok(groups[i].includes(wink ? "rotate(-16)" : "rotate(0)"));
      assert.equal(groups[i].includes('d="M13 -7q7 -10 14 0"'), wink);
    }
  }
});

test("MSW-27 rejects a count past the duet and an opening with the wrong final recovery", () => {
  const wrong = JSON.parse(scene);
  wrong.beats.at(-1).actor = "mascot-a";
  for (const result of [select(17), select(1, JSON.stringify(wrong))]) {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /invalid Rule 00/);
  }
});
