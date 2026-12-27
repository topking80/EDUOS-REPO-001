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

test("MSW-01 CLI emits one static frame with independent actor recovery", t => {
  const cwd = mkdtempSync(join(tmpdir(), "mascot-frame-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const script = fileURLToPath(new URL("../scripts/verify-mascot-preview.js", import.meta.url));
  const run = (beat, input = sample, ...args) => spawnSync(process.execPath, [script, "--frame", beat, ...args],
    { cwd, input, encoding: "utf8", timeout: 5000 });
  const frame = (beat, input) => {
    const result = run(beat, input);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.match(result.stdout, /^<svg .*role="img".*aria-labelledby="title desc"/);
    assert.equal(result.stdout.match(/<svg/g).length, 1);
    assert.doesNotMatch(result.stdout.replace("http://www.w3.org/2000/svg", ""),
      /script|href|https?:|url\(|<image|<animate|<set\b|foreignObject|\son\w+=/i);
    return result.stdout;
  };
  assert.match(frame("2"), /A: Comic surprise.*B: Silly pose with paper star/);
  const recovered = frame("3");
  assert.match(recovered, /A: Neutral.*B: Silly pose with paper star/);
  assert.match(recovered, /rotate\(-16\)/);
  assert.match(recovered, /Safety unverified · Publication not authorized/);
  assert.equal(frame("3"), recovered);
  assert.match(frame("5"), /A: Confetti burst.*B: Neutral/);
  const end = frame("6");
  assert.match(end, /A: Neutral.*B: Neutral/);
  assert.doesNotMatch(end, /rotate\(-16\)|paper star|Confetti burst/);
  const reversed = fixture();
  reversed.beats[1].prop = "none";
  [reversed.beats[2], reversed.beats[3]] = [reversed.beats[3], reversed.beats[2]];
  assert.match(frame("3", JSON.stringify(reversed)), /A: Comic surprise.*B: Neutral/);
  assert.deepEqual(readdirSync(cwd), []);
});

test("MSW-01 frame refuses invalid selection or unsafe later beats before any output", () => {
  const script = fileURLToPath(new URL("../scripts/verify-mascot-preview.js", import.meta.url));
  const rejectFrame = (args, input = sample) => {
    const r = spawnSync(process.execPath, [script, "--frame", ...args], { input, encoding: "utf8", timeout: 5000 });
    assert.equal(r.status, 1);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr, "Mascot preview refused: invalid Rule 00 fictional fixture\n");
  };
  for (const args of [[], ["0"], ["-1"], ["01"], ["1.5"], ["7"], ["1", "--override"]]) rejectFrame(args);
  for (const input of ["{", Buffer.from([255]), " ".repeat(8193) + sample,
    JSON.stringify({ ...fixture(), beats: fixture().beats.slice(0, -1) })]) rejectFrame(["1"], input);
  for (const extra of [{ effect: "injury" }, { override: true }, { schoolId: "private" }, { media: "remote" }]) {
    const scene = fixture();
    Object.assign(scene.beats.at(-1), extra);
    rejectFrame(["1"], JSON.stringify(scene));
  }
});

const early = readFileSync(new URL("../scripts/mascot-early-applause.json", import.meta.url));
const longWait = "6,16,6,6,6,8";
const lateReaction = "6,6,6,6,16,8";
function preview(args, input = early) {
  const script = fileURLToPath(new URL("../scripts/verify-mascot-preview.js", import.meta.url));
  return spawnSync(process.execPath, [script, ...args], { input, encoding: "utf8", timeout: 5000 });
}

test("MSW-17 manual seeks match static beats across holds, reverse seeks and restart", () => {
  const stills = Array.from({ length: 6 }, (_, i) => {
    const result = preview(["--frame", String(i + 1)]);
    assert.equal(result.status, 0);
    return result.stdout;
  });
  for (const [frame, beat] of [[1, 1], [6, 1], [7, 2], [13, 2], [22, 2], [23, 3], [29, 4],
    [35, 5], [40, 5], [41, 6], [48, 6], [34, 4], [1, 1]]) {
    const result = preview(["--scrub", String(frame), longWait]);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, stills[beat - 1]);
  }
  assert.equal(preview(["--scrub", "13", lateReaction]).stdout, stills[2]);
  assert.match(stills[4], /A: Comic surprise\. B: Neutral/);
  assert.match(stills[5], /A: Neutral\. B: Neutral/);
});

test("MSW-17 refuses malformed timing and incomplete later recovery before output", () => {
  function rejectSeek(args, input) {
    const result = preview(["--scrub", ...args], input);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
  }
  for (const frame of ["0", "-1", "01", "1.5", "49", "100000"]) rejectSeek([frame, longWait]);
  for (const holds of ["6,16", longWait + ",1", "1,1,1,1,1,", "1,1,1,1,1,0",
    "1,1,1,1,1,01", "1,1,1,1,1,1.5", "1,1,1,1,1,1000"]) rejectSeek(["1", holds]);
  rejectSeek(["1"]);
  rejectSeek(["1", longWait, "--play"]);
  const broken = JSON.parse(early);
  broken.beats.at(-1).actor = "mascot-b";
  rejectSeek(["1", longWait], JSON.stringify(broken));
});

test("MSW-17 last possible exposure resolves without wrapping", () => {
  const beats = Array.from({ length: 16 }, () => fixture().beats.slice(-2)).flat();
  const input = JSON.stringify({ ...fixture(), beats });
  const holds = Array(32).fill("999").join(",");
  const end = preview(["--scrub", "31968", holds], input);
  assert.equal(end.status, 0);
  assert.match(end.stdout, /Beat 32 of 32/);
  assert.match(end.stdout, /A: Neutral\. B: Neutral/);
  const beyond = preview(["--scrub", "31969", holds], input);
  assert.equal(beyond.status, 1);
  assert.equal(beyond.stdout, "");
});
