import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { storyboardCopy, validateStoryboard } from "../public/app/lesson-storyboard.js";
import { verifyLessonAssetManifest } from "./verify-lesson-asset-manifest.js";
import { fixture as quarters } from "./lesson-media/quarters.js";

const budget = 200 * 1024;
const fps = 12, width = 480, height = 270;
const hash = data => createHash("sha256").update(data).digest("hex");
const json = data => JSON.stringify(data, null, 2) + "\n";
const timestamp = seconds => new Date(seconds * 1000).toISOString().slice(11, 23);

// Draw the same bar twice, then bisect each quarter in the lower bar.
function render(root, { scenes, totalFrames, videoPath }) {
  const filters = [];
  function box(x, y, w, color, frame) {
    filters.push(`drawbox=x=${x}:y=${y}:w=${w}:h=56:c=${color}:t=fill:enable='gte(n,${frame})'`);
  }
  for (const [i, scene] of scenes.entries()) {
    const y = 42 + i * 88;
    box(48, y, 384, "0xd5e2ed", scene.startFrame);
    for (let j = 0; j < 3; j++)
      box(48 + j * 96, y, 96, "0x12665e", scene.startFrame + (i ? 0 : (j + 1) * 8));
    for (let j = 1; j < 4; j++) box(46 + j * 96, y, 4, "white", scene.startFrame);
    if (i) for (let j = 0; j < 4; j++) box(94 + j * 96, y, 4, "white", scene.startFrame + (j + 1) * 6);
  }
  const run = (...args) => execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-n", "-f", "lavfi",
    "-i", `color=white:s=${width}x${height}:r=${fps}`, ...args], { cwd: root, timeout: 30000 });
  const bars = filters.join(",");
  run("-vf", bars, "-frames:v", String(totalFrames), "-an", "-c:v", "libx264", "-threads", "1",
    "-pix_fmt", "yuv420p", "-movflags", "+faststart", videoPath);
  for (const scene of scenes)
    run("-vf", bars + `,select='eq(n,${scene.endFrame - 1})'`, "-frames:v", "1", "-threads", "1", scene.stillPath);
}

export function exportLessonMotion(root, fixture = quarters, sizeBudgetBytes = budget) {
  if (fixture.fixtureId !== quarters.fixtureId || fixture.audioMode !== "silent" ||
      Object.keys(fixture).some(k => !["fixtureId", "audioMode", "scenes"].includes(k)))
    throw new Error("Only the silent quarters fixture is supported");
  if (!Number.isSafeInteger(sizeBudgetBytes) || sizeBudgetBytes < 1 || sizeBudgetBytes > budget)
    throw new Error("Invalid size budget");
  const clean = validateStoryboard(fixture.scenes);
  if (clean?.length !== 2 || fixture.scenes.some(s => Object.keys(s).some(k => !Object.hasOwn(clean[0], k))))
    throw new Error("Expected two valid storyboard scenes without extra fields");
  if (resolve(root) !== root || realpathSync(root) !== root || readdirSync(root).length)
    throw new Error("Use an empty canonical output directory without symlinks");

  const stage = mkdtempSync(join(root, ".motion-"));
  try {
    build(stage, clean, sizeBudgetBytes);
    for (const name of readdirSync(stage)) renameSync(join(stage, name), join(root, name));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

function build(root, clean, sizeBudgetBytes) {
  let totalDurationSeconds = 0;
  const scenes = clean.map(({ title, caption, narration, seconds }, i) => {
    const startSeconds = totalDurationSeconds;
    totalDurationSeconds += Number(seconds);
    const endSeconds = totalDurationSeconds;
    return { startSeconds, endSeconds, startFrame: startSeconds * fps, endFrame: endSeconds * fps,
      title, caption, narration, stillPath: `stills/scene-0${i + 1}.png` };
  });
  const timing = scenes.map(s => [s.startSeconds, s.endSeconds, s.startFrame, s.endFrame]);
  const motion = { version: 1, fixtureId: quarters.fixtureId, fps, width, height, audioMode: "silent",
    totalDurationSeconds, totalFrames: totalDurationSeconds * fps, scenes,
    captionsPath: "captions.vtt", transcriptPath: "transcript.txt", videoPath: "quarters.mp4",
    sizeBudgetBytes, timingSha256: hash(JSON.stringify(timing)) };
  const cues = scenes.map(s => {
    const text = s.caption.replace(/\s+/g, " ").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    return `${timestamp(s.startSeconds)} --> ${timestamp(s.endSeconds)}\n${text}\n`;
  });
  const write = (name, data) => writeFileSync(join(root, name), data, { flag: "wx" });
  mkdirSync(join(root, "stills"));
  render(root, motion);
  write("motion-manifest.json", json(motion));
  write(motion.captionsPath, "WEBVTT\n\n" + cues.join("\n"));
  write(motion.transcriptPath, storyboardCopy(clean, false));
  const files = ["motion-manifest.json", motion.captionsPath, motion.transcriptPath, motion.videoPath,
    ...scenes.map(s => s.stillPath)];
  const assets = files.map(path => ({
    id: path.split("/").pop().split(".")[0], path, sha256: hash(readFileSync(join(root, path))),
    rights: "original", sourceUrl: null, attribution: "Original EduOS fraction lesson and diagrams",
    reviewReference: "APP-03 · scripts/lesson-media/quarters.js (teacher review pending)"
  }));
  const manifest = { version: 1, assets };
  const { totalBytes } = verifyLessonAssetManifest(root, manifest);
  if (totalBytes + Buffer.byteLength(json(manifest)) > sizeBudgetBytes) throw new Error("Motion sample exceeds size budget");
  write("asset-manifest.json", json(manifest));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error("Usage: node export-lesson-motion.js /empty/output/directory");
  exportLessonMotion(process.argv[2]);
}
