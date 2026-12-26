import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { verifyMascotPreview } from "../scripts/verify-mascot-preview.js";

const sample = readFileSync(new URL("../scripts/mascot-preview-fixture.json", import.meta.url), "utf8");
const fixture = () => JSON.parse(sample);
const check = scene => verifyMascotPreview(JSON.stringify(scene));
const reject = scene => assert.throws(() => check(scene), /Invalid Rule 00 fictional preview/);
const expected = { version: 1, structureValid: true, beatCount: 6,
  mediaSafetyVerified: false, publicationAuthorized: false };

test("MSW-01 original fictional fixture passes deterministically, with no media or release claim", () => {
  assert.deepEqual(verifyMascotPreview(sample), expected);
  assert.deepEqual(verifyMascotPreview(sample), expected);
  assert.deepEqual(check(fixture()), expected);
});

test("MSW-01 unknown, missing, malformed and excessive inputs fail closed", () => {
  for (const bad of [null, [], {}, 1, { ...fixture(), version: 2 }, { ...fixture(), version: "1" },
    { ...fixture(), scope: "live" }, { ...fixture(), beats: [] }, { ...fixture(), beats: [null] },
    { ...fixture(), beats: Array.from({ length: 36 }, () => fixture().beats[0]) }]) reject(bad);
  for (const field of ["actor", "effect", "prop"]) {
    const scene = fixture(); delete scene.beats[0][field]; reject(scene);
  }
  assert.throws(() => verifyMascotPreview("{"));
  assert.throws(() => verifyMascotPreview(" ".repeat(8193) + sample));
  assert.throws(() => verifyMascotPreview(sample.replace('"effect": "comic-surprise"', '"effect": "death", "effect": "comic-surprise"')));
});

test("MSW-01 unsafe and unrecognized effects or props cannot enter the preview vocabulary", () => {
  for (const effect of ["death", "permanent-injury", "blood", "gore", "realistic-violence", "unknown", "RECOVER", null, {}]) {
    const scene = fixture(); scene.beats[0].effect = effect; reject(scene);
  }
  for (const prop of ["realistic-weapon", "gun", "knife", "unknown", "http://example.test/prop.png", null]) {
    const scene = fixture(); scene.beats[0].prop = prop; reject(scene);
  }
  const mismatch = fixture(); mismatch.beats[0].prop = "confetti"; reject(mismatch);
});

test("MSW-01 each temporary comic effect requires its own actor's recovery before another effect or end", () => {
  const missing = fixture(); missing.beats.pop(); reject(missing);
  const wrong = fixture(); wrong.beats[2].actor = "mascot-b"; reject(wrong);
  const double = fixture(); double.beats.splice(1, 0, { ...double.beats[0] }); reject(double);
  const spurious = fixture(); spurious.beats.unshift({ actor: "mascot-a", effect: "recover", prop: "none" }); reject(spurious);
});

test("MSW-01 no identity, target, media, override or publication fields can be added", () => {
  for (const key of ["override", "administratorOverride", "agentOverride", "teacherApproved", "publish", "assetUrl", "studentId", "studentName", "schoolId"]) {
    reject({ ...fixture(), [key]: true });
    const scene = fixture(); scene.beats[0][key] = true; reject(scene);
  }
  for (const actor of ["student-1", "school-team", "third-mascot", null]) {
    const scene = fixture(); scene.beats[0].actor = actor; reject(scene);
  }
  const target = fixture(); target.beats[0].target = "mascot-b"; reject(target);
});

test("MSW-01 CLI accepts only bounded local stdin; refuses overrides without publishing or modifying files", () => {
  const script = fileURLToPath(new URL("../scripts/verify-mascot-preview.js", import.meta.url));
  const cwd = mkdtempSync(join(tmpdir(), "mascot-preview-test-"));
  try {
    const marker = join(cwd, "untouched.txt");
    writeFileSync(marker, "synthetic");
    const run = (input, args = []) => spawnSync(process.execPath, [script, ...args], { cwd, input, encoding: "utf8", timeout: 5000 });
    const valid = run(sample);
    assert.equal(valid.status, 0, valid.stderr);
    assert.deepEqual(JSON.parse(valid.stdout), expected);
    assert.equal(valid.stderr, "");
    assert.equal(run(sample).stdout, valid.stdout);
    const privateValue = "SYNTHETIC_PRIVATE_FIELD";
    for (const result of [run(sample, ["--override"]), run(JSON.stringify({ ...fixture(), note: privateValue })),
      run(" ".repeat(10000)), run(Buffer.from([0xff, 0xfe]))]) {
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.equal(result.stderr, "Mascot preview refused: invalid Rule 00 fictional fixture\n");
      assert.ok(!result.stderr.includes(privateValue));
    }
    assert.deepEqual(readdirSync(cwd), ["untouched.txt"]);
    assert.equal(readFileSync(marker, "utf8"), "synthetic");
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
