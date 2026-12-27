import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { verifyMascotPreview } from "../scripts/verify-mascot-preview.js";

const read = name => readFileSync(new URL("../scripts/" + name, import.meta.url));
const catalog = JSON.parse(read("lesson-media/mascot-props.json"));
const input = read("mascot-preview-fixture.json");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");

test("MSW-21 catalog pairs agree with the Rule 00 validator", () => {
  assert.deepEqual(Object.keys(catalog.props).sort(), ["confetti", "none", "paper-star"]);
  const actor = "mascot-a";
  const reset = { actor, effect: "recover", prop: "none" };
  const start = { actor, effect: "comic-surprise", prop: "none" };
  for (const [prop, entry] of Object.entries(catalog.props)) {
    const allowed = [];
    for (const effect of ["comic-surprise", "silly-pose", "recover", "confetti-burst"]) {
      const cue = { actor, effect, prop };
      const beats = effect === "recover" ? [start, cue] : [cue, reset];
      const check = () => verifyMascotPreview(JSON.stringify({ version: 1, scope: "fictional-preview", beats }));
      if (entry.effects.includes(effect)) {
        assert.equal(check().structureValid, true);
        allowed.push(effect);
      } else assert.throws(check, /Invalid Rule 00/);
    }
    assert.deepEqual(entry.effects, allowed);
    assert.ok(entry.description.trim());
  }
});

test("MSW-21 worksheet references bind two fixed local originals only", () => {
  assert.equal(catalog.props.none.worksheet, undefined);
  for (const [prop, source, attribution] of [
    ["paper-star", "mascot-star.svg", "A star for a wink (MSW-07, #1127)"],
    ["confetti", "mascot-confetti.svg", "Confetti close-up (MSW-08, #1129)"],
  ]) {
    const sha256 = hash(read("lesson-media/" + source));
    assert.deepEqual(catalog.props[prop].worksheet, { source, attribution, sha256 });
  }
});

function run(script, ...args) {
  const path = fileURLToPath(new URL("../scripts/" + script, import.meta.url));
  const result = spawnSync(process.execPath, [path, ...args], { input, timeout: 10000 });
  assert.equal(result.status, 0, result.stderr.toString());
  return result.stdout;
}

test("MSW-21 examples match credited stills and clear only at the performer's recovery", () => {
  assert.equal(catalog.sourceSha256, hash(input));
  assert.equal(catalog.status, "draft-awaiting-human-review");
  const { beats } = JSON.parse(input);
  for (const [prop, entry] of Object.entries(catalog.props)) {
    assert.ok(Number.isInteger(entry.exampleBeat));
    const beat = String(entry.exampleBeat);
    const frame = run("verify-mascot-preview.js", "--frame", beat);
    const credit = JSON.parse(run("mascot-review-notes.js", "--frame-credit", beat));
    assert.equal(credit.sourceSha256, catalog.sourceSha256);
    assert.equal(credit.svgSha256, hash(frame));
    for (const field of ["rightsVerified", "mediaSafetyVerified", "publicationAuthorized"]) {
      assert.equal(catalog[field], false);
      assert.equal(credit[field], false);
    }
    if (prop === "none") {
      assert.match(frame.toString(), /data-pose="comic-surprise" data-prop="none"/);
      assert.equal(entry.clearBeat, undefined);
      continue;
    }
    const start = beats.findIndex(cue => cue.prop === prop);
    assert.ok(start >= 0);
    const actor = beats[start].actor;
    const end = beats.findIndex((cue, i) => i > start && cue.actor === actor && cue.effect === "recover");
    assert.ok(start < entry.exampleBeat && entry.exampleBeat <= end);
    assert.equal(entry.clearBeat, end + 1);
    assert.ok(frame.includes(`data-actor="${actor}" data-pose="${beats[start].effect}" data-prop="${prop}"`));
    const cleared = run("verify-mascot-preview.js", "--frame", String(entry.clearBeat));
    assert.ok(cleared.includes(`data-actor="${actor}" data-pose="neutral" data-prop="none"`));
  }
});
