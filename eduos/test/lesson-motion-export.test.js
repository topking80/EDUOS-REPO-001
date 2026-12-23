import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { storyboardCopy } from "../public/app/lesson-storyboard.js";
import { exportLessonMotion } from "../scripts/export-lesson-motion.js";
import { fixture } from "../scripts/lesson-media/quarters.js";
import { verifyLessonAssetManifest } from "../scripts/verify-lesson-asset-manifest.js";

const bundled = fileURLToPath(new URL("../public/app/lesson-media/motion-sample", import.meta.url));
const skip = spawnSync("ffmpeg", ["-version"]).error?.code === "ENOENT" && "FFmpeg unavailable";
function temporary(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "lesson-motion-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function check(root) {
  const read = path => readFileSync(join(root, path));
  const manifest = JSON.parse(read("asset-manifest.json"));
  const { totalBytes } = verifyLessonAssetManifest(root, manifest);
  const motion = JSON.parse(read("motion-manifest.json"));
  const paths = manifest.assets.map(a => a.path);
  assert.deepEqual(paths, ["motion-manifest.json", "captions.vtt", "transcript.txt", "quarters.mp4",
    "stills/scene-01.png", "stills/scene-02.png"]);
  assert.ok(manifest.assets.every(a => a.rights === "original" && a.sourceUrl === null));
  assert.ok(totalBytes + read("asset-manifest.json").length <= motion.sizeBudgetBytes);
  assert.ok(motion.sizeBudgetBytes < 250 * 1024);
  assert.equal(motion.audioMode, "silent");
  assert.equal(motion.totalFrames, 132);
  assert.equal(motion.totalDurationSeconds, 11);
  const table = motion.scenes.map(s => [s.startSeconds, s.endSeconds, s.startFrame, s.endFrame]);
  assert.deepEqual(table, [[0, 5, 0, 60], [5, 11, 60, 132]]);
  assert.equal(motion.timingSha256, createHash("sha256").update(JSON.stringify(table)).digest("hex"));
  const captions = read(motion.captionsPath).toString();
  assert.equal(captions, "WEBVTT\n\n00:00:00.000 --> 00:00:05.000\n" + fixture.scenes[0].caption +
    "\n\n00:00:05.000 --> 00:00:11.000\n" + fixture.scenes[1].caption + "\n");
  assert.equal(read(motion.transcriptPath).toString(), storyboardCopy(fixture.scenes, false));
  for (const { cue } of fixture.scenes)
    for (const path of paths) assert.ok(!read(path).includes(cue));
  for (const scene of motion.scenes) {
    const png = read(scene.stillPath);
    assert.equal(png.toString("hex", 0, 8), "89504e470d0a1a0a");
    assert.equal(png.readUInt32BE(16), motion.width);
    assert.equal(png.readUInt32BE(20), motion.height);
  }
  assert.equal(read(motion.videoPath).toString("ascii", 4, 8), "ftyp");
}

test("bundled motion sample has verified original assets and timed student alternatives", () => check(bundled));

test("two independent renders match the bundled timing, captions and transcript", { skip }, t => {
  const a = temporary(t), b = temporary(t);
  for (const root of [a, b]) {
    exportLessonMotion(root);
    check(root);
    for (const path of ["motion-manifest.json", "captions.vtt", "transcript.txt"])
      assert.deepEqual(readFileSync(join(root, path)), readFileSync(join(bundled, path)));
  }
  for (const path of ["stills/scene-01.png", "stills/scene-02.png"])
    assert.deepEqual(readFileSync(join(a, path)), readFileSync(join(b, path)));
});

test("invalid scenes and audio inputs fail before creating any files", t => {
  const root = temporary(t);
  const [first, second] = fixture.scenes;
  for (const change of [{ seconds: 2 }, { seconds: 61 }, { seconds: 3.5 }, { caption: "" },
    { title: "" }, { narration: "x".repeat(601) }, { audioUrl: "https://example.invalid/audio" }])
    assert.throws(() => exportLessonMotion(root, { ...fixture, scenes: [{ ...first, ...change }, second] }), /storyboard/);
  for (const change of [{ scenes: Array(9).fill(first) }, { audioMode: "clone" },
    { voiceClone: true }, { audioUrl: "https://example.invalid/audio" }, { fixtureId: "../quarters" }])
    assert.throws(() => exportLessonMotion(root, { ...fixture, ...change }), /storyboard|silent/);
  assert.deepEqual(readdirSync(root), []);
});

test("output must be empty and canonical, including all parents", t => {
  const root = temporary(t), target = temporary(t);
  symlinkSync(target, join(root, "alias"), "dir");
  for (const path of [root, root + "/alias", target + "/../" + basename(target)])
    assert.throws(() => exportLessonMotion(path), /canonical/);
  assert.deepEqual(readdirSync(target), []);
});

test("an over-budget render leaves no partial export", { skip }, t => {
  const root = temporary(t);
  assert.throws(() => exportLessonMotion(root, fixture, 1024), /size budget/);
  assert.deepEqual(readdirSync(root), []);
});
